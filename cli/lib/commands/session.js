'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn: nodeSpawn, spawnSync } = require('node:child_process');

const {
  loadProfile,
  listProfiles,
  profileSettings,
  installedPlugins,
  enabledPlugins,
  profileMcpServers,
} = require('../context/profiles.js');

const EXIT_USAGE = 2;
const INSTALL_HINT = 'Install Claude Code: https://docs.claude.com/en/docs/claude-code/setup';

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** First executable `claude` on PATH (honors system wrappers). */
function findClaude(env, platform = process.platform) {
  const exts = platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of String(env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const file = path.join(dir, `claude${ext}`);
      try {
        if (!fs.statSync(file).isFile()) continue;
        fs.accessSync(file, fs.constants.X_OK);
        return file;
      } catch {
        // next candidate
      }
    }
  }
  return null;
}

/**
 * Minimum Claude Code version that recognizes each generated setting ([major, minor, patch]).
 * Confirmed by inspecting the published npm packages of `@anthropic-ai/claude-code` (the official
 * CHANGELOG does not record when either was introduced):
 * - `disableClaudeAiConnectors`: the string appears in the native binary (`@anthropic-ai/claude-code-linux-x64`)
 *   from 2.1.182 on and does not exist in 2.1.181.
 * - `enabledPlugins`: the CHANGELOG records the plugin system launch in 2.0.12. The key exists in
 *   earlier packages (since 1.0.81, in another format), but only from then on does the
 *   `plugin@marketplace` -> boolean format generated here take effect.
 * `options.settingMinVersion` injects another table in tests.
 */
const SETTING_MIN_VERSION = {
  disableClaudeAiConnectors: [2, 1, 182],
  enabledPlugins: [2, 0, 12],
};
const SETTING_CONSEQUENCE = {
  disableClaudeAiConnectors: 'claude.ai connectors may stay on, so the session will carry more context than requested',
  enabledPlugins: 'plugins outside the profile may stay on, so the session will carry more context than requested',
};

function parseVersion(text) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(text ?? ''));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function olderThan(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

/** claude version from `claude --version`; null when it cannot be found out (never blocks). */
function detectClaudeVersion(claude, env) {
  try {
    const r = spawnSync(claude, ['--version'], { env, encoding: 'utf8', timeout: 5000 });
    return parseVersion(r.stdout);
  } catch {
    return null;
  }
}

/** Warnings for generated settings that the installed version does not recognize. */
function unrecognizedSettingWarnings(settingsObj, version, table = SETTING_MIN_VERSION, covered = []) {
  const v = Array.isArray(version) ? version : parseVersion(version);
  if (!v) return [];
  return Object.keys(table)
    .filter((k) => k in settingsObj && !covered.includes(k) && olderThan(v, table[k]))
    .map(
      (k) =>
        `Claude Code ${v.join('.')} does not recognize the setting "${k}" (needs ${table[k].join('.')}+); ${SETTING_CONSEQUENCE[k]}. Continuing anyway`,
    );
}

/** Installs of the plugin (`<name>@<marketplace>`), newest first. */
function installPaths(id, home) {
  const entries = readJson(path.join(home, '.claude', 'plugins', 'installed_plugins.json'))?.plugins?.[id];
  if (!Array.isArray(entries)) return [];
  return entries
    .filter((e) => e && typeof e.installPath === 'string')
    .sort((a, b) => String(b.lastUpdated ?? '').localeCompare(String(a.lastUpdated ?? '')))
    .map((e) => e.installPath);
}

/** MCP servers declared in the plugin manifest (inline, path or `.mcp.json`). */
function pluginMcpServers(root) {
  const manifest = readJson(path.join(root, '.claude-plugin', 'plugin.json')) ?? {};
  let servers = manifest.mcpServers;
  if (typeof servers === 'string') servers = readJson(path.resolve(root, servers));
  if (!servers || typeof servers !== 'object') servers = readJson(path.join(root, '.mcp.json'));
  if (servers && typeof servers.mcpServers === 'object') servers = servers.mcpServers;
  if (!servers || typeof servers !== 'object') return {};
  const expand = (v) => {
    if (typeof v === 'string') return v.split('${CLAUDE_PLUGIN_ROOT}').join(root);
    if (Array.isArray(v)) return v.map(expand);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, expand(x)]));
    return v;
  };
  return expand(servers);
}

/**
 * MCP servers of the kept plugins, per plugin (order preserves precedence: the last one wins).
 * Only plugins enabled for the project contribute (a normal session would not load the others);
 * `allowed` is the profile's `pluginMcpServers` list (absent = every server of the plugin). The
 * filter matches by server name across all kept plugins; a listed name that no kept plugin
 * declares produces a warning.
 */
function keptPluginServers(plugins, home, warnings, { enabled, allowed }) {
  const out = [];
  const declared = new Set();
  for (const id of plugins) {
    const root = installPaths(id, home).find((p) => fs.existsSync(p));
    if (!root) {
      warnings.push(`Plugin "${id}" is not installed; its MCP servers were not added`);
      continue;
    }
    if (!enabled.includes(id)) {
      warnings.push(`Plugin "${id}" is not enabled for this project; its MCP servers were not added`);
      continue;
    }
    const servers = pluginMcpServers(root);
    for (const k of Object.keys(servers)) declared.add(k);
    out.push([
      id,
      Array.isArray(allowed) ? Object.fromEntries(Object.entries(servers).filter(([k]) => allowed.includes(k))) : servers,
    ]);
  }
  if (Array.isArray(allowed) && out.length > 0) {
    for (const name of allowed) {
      if (!declared.has(name)) warnings.push(`pluginMcpServers lists "${name}" but no kept plugin declares an MCP server with that name`);
    }
  }
  return out;
}

/**
 * Merges profile and plugin MCP servers. Decision: names stay plain (no plugin prefix), so the
 * last one overrides and a plugin server beats the user's; the collision produces a warning.
 * Consequence: tools become `mcp__context7__*` instead of `mcp__plugin_vetor_context7__*`.
 */
function mergeServers(profileServers, pluginServers, warnings) {
  const merged = {};
  const owner = {};
  const sources = {};
  const add = (label, servers, source) => {
    for (const [key, def] of Object.entries(servers)) {
      if (Object.hasOwn(merged, key)) {
        warnings.push(`MCP server "${key}" defined by both ${owner[key]} and ${label}; ${label} wins`);
      }
      merged[key] = def;
      owner[key] = label;
      sources[key] = source;
    }
  };
  add('the profile/user config', profileServers ?? {}, 'user config');
  for (const [id, servers] of pluginServers) add(`plugin ${id}`, servers, `plugin ${id}`);
  return { merged, sources };
}

/** Masks env/headers VALUES (secrets) while keeping keys and structure; display only. */
function maskMcp(mcpObj) {
  const mask = (o) => (o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).map((k) => [k, '***'])) : o);
  const servers = Object.fromEntries(
    Object.entries(mcpObj.mcpServers).map(([k, def]) => {
      if (!def || typeof def !== 'object') return [k, def];
      const copy = { ...def };
      if ('env' in copy) copy.env = mask(copy.env);
      if ('headers' in copy) copy.headers = mask(copy.headers);
      return [k, copy];
    }),
  );
  return { ...mcpObj, mcpServers: servers };
}

/** POSIX single-quote quoting: safe to paste into any sh-compatible shell. */
function shQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/** Flags that make Claude Code pick the session id itself (a generated --session-id would clash). */
const SESSION_ID_CONFLICTS = new Set(['--resume', '-r', '--continue', '-c', '--session-id', '--fork-session']);

/** Where Claude Code writes the transcript of a session: ~/.claude/projects/<cwd, non-alphanumerics as "-">/<id>.jsonl. */
function transcriptPath(home, cwd, sessionId) {
  return path.join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`);
}

/**
 * Appends a metrics record (profile name included) for the finished session, in the format of
 * `scripts/worker-metrics.ts`. Best effort (RNF-03): it needs Deno and the script next to the CLI
 * (not shipped in every install), and any failure is silent so it never changes the session's exit code.
 */
function recordSessionMetrics({ cwd, profile, transcript, env }) {
  try {
    const script = path.resolve(__dirname, '..', '..', '..', 'scripts', 'worker-metrics.ts');
    if (!fs.existsSync(script)) return;
    const args = ['run', '-A', script, 'record', '--harness', 'claude-code', '--agent-type', 'session', '--profile', profile, '--outcome', 'SESSION'];
    if (transcript && fs.existsSync(transcript)) args.push('--transcript', transcript);
    spawnSync('deno', args, { cwd, env, stdio: 'ignore', timeout: 15000 });
  } catch {
    // metrics must never break a session
  }
}

/**
 * `session` command (issue #716, RF-03/RNF-01): starts Claude Code with only what the profile
 * allows, generating temporary settings and MCP files (0600, in a 0700 directory); no user or
 * project configuration file is touched. The temporary files are deleted at the end and also on
 * SIGINT/SIGTERM/SIGHUP. `spawn`, `home`, `env`, `log` and `proc` are injectable for tests.
 */
async function session(cwd = process.cwd(), options = {}) {
  const spawn = options.spawn ?? nodeSpawn;
  const proc = options.proc ?? process;
  const home = options.home ?? os.homedir();
  const env = options.env ?? process.env;
  const log =
    options.log ?? ((s, level) => (level === 'error' ? process.stderr.write(`${s}\n`) : process.stdout.write(`${s}\n`)));
  const warnings = [];

  const name = options.profile;
  const profile = name ? loadProfile(name, { cwd, home, warnings }) : null;
  if (!profile) {
    const available = listProfiles({ cwd, home }).join(', ');
    const head = name ? `Profile "${name}" does not exist.` : 'Missing --profile <name>.';
    log(`${head} Available profiles: ${available}`, 'error');
    process.exitCode = EXIT_USAGE;
    return { ok: false, exitCode: EXIT_USAGE };
  }

  const platform = options.platform ?? process.platform;
  const claude = findClaude(env, platform);
  if (!claude && !options.dryRun) {
    log(`claude not found on PATH. ${INSTALL_HINT}`, 'error');
    process.exitCode = 1;
    return { ok: false, exitCode: 1 };
  }

  // Recent Node does not run .cmd/.bat without a shell (EINVAL), and a shell with user arguments
  // opens command injection: fail early with the explanation.
  if (claude && platform === 'win32' && /\.(cmd|bat)$/i.test(claude)) {
    const msg = `Found ${claude}, but .cmd/.bat files cannot be started safely without a shell on Windows (Node.js refuses them with EINVAL). Put a claude.exe earlier on PATH (for example the native installer). ${INSTALL_HINT}`;
    if (!options.dryRun) {
      log(msg, 'error');
      process.exitCode = 1;
      return { ok: false, exitCode: 1 };
    }
    warnings.push(msg);
  }

  const keep = [options.keepPlugin ?? []].flat().flatMap((v) => String(v).split(',')).filter(Boolean);
  const effective = Array.isArray(profile.plugins)
    ? { ...profile, plugins: [...new Set([...profile.plugins, ...keep])] }
    : profile;

  const settingsObj = profileSettings(effective, { installed: installedPlugins({ home, cwd }) });
  const profileServers = profileMcpServers(effective, { cwd, home });
  const { merged, sources: serverSources } = mergeServers(
    profileServers,
    keptPluginServers(Array.isArray(effective.plugins) ? effective.plugins : [], home, warnings, {
      enabled: enabledPlugins({ home, cwd }),
      allowed: effective.pluginMcpServers,
    }),
    warnings,
  );
  const mcpObj = { mcpServers: merged };

  // A profile versioned in the repository that passes servers from the project's .mcp.json
  // without Claude Code's project MCP approval prompt.
  if (fs.existsSync(path.join(cwd, '.claude', 'vetor', 'profiles', `${name}.json`)) && profileServers) {
    const projectDefs = readJson(path.join(cwd, '.mcp.json'))?.mcpServers ?? {};
    const fromProject = Object.keys(profileServers).filter((k) => Object.hasOwn(projectDefs, k));
    if (fromProject.length > 0) {
      warnings.push(
        `Profile "${name}" comes from this repository and passes project MCP servers (${fromProject.join(', ')}) via --mcp-config without Claude Code's project MCP approval prompt; review ${path.join(cwd, '.mcp.json')} before continuing`,
      );
    }
  }

  const childEnv = { ...env };
  if (effective.claudeAiConnectors === false) childEnv.ENABLE_CLAUDEAI_MCP_SERVERS = 'false';

  const passthrough = options.passthrough ?? [];
  let tmpDir;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned || !tmpDir) return;
    cleaned = true;
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (err) {
      log(`Warning: could not delete temporary files in ${tmpDir}: ${err.message}`, 'error');
    }
  };
  try {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetor-session-'));
    const settings = path.join(tmpDir, 'settings.json');
    const mcp = path.join(tmpDir, 'mcp.json');
    fs.writeFileSync(settings, JSON.stringify(settingsObj, null, 2), { mode: 0o600 });
    fs.writeFileSync(mcp, JSON.stringify(mcpObj, null, 2), { mode: 0o600 });
    const sessionId = passthrough.some((a) => SESSION_ID_CONFLICTS.has(a)) ? null : crypto.randomUUID();
    const args = [
      '--settings', settings, '--strict-mcp-config', '--mcp-config', mcp,
      ...(sessionId ? ['--session-id', sessionId] : []),
      ...passthrough,
    ];

    if (claude) {
      const version = options.claudeVersion !== undefined ? options.claudeVersion : detectClaudeVersion(claude, env);
      // ENABLE_CLAUDEAI_MCP_SERVERS=false already applies the intent, so this warning would be a false positive.
      const covered = childEnv.ENABLE_CLAUDEAI_MCP_SERVERS === 'false' ? ['disableClaudeAiConnectors'] : [];
      warnings.push(
        ...unrecognizedSettingWarnings(settingsObj, version, options.settingMinVersion ?? SETTING_MIN_VERSION, covered),
      );
    }

    for (const w of warnings) log(`Warning: ${w}`, 'error');

    if (options.printAlias) {
      // Same configuration as the launcher, inline (no temporary files to outlive): settings and MCP
      // as JSON arguments, connectors off through the environment variable.
      const envVars = childEnv.ENABLE_CLAUDEAI_MCP_SERVERS === 'false' ? ['ENABLE_CLAUDEAI_MCP_SERVERS=false'] : [];
      const aliasArgs = ['--settings', JSON.stringify(settingsObj), '--strict-mcp-config', '--mcp-config', JSON.stringify(mcpObj)];
      const body = [...envVars, 'claude', ...aliasArgs.map(shQuote)].join(' ');
      const hasSecrets = Object.values(merged).some((d) => d && typeof d === 'object' && (d.env || d.headers));
      if (hasSecrets) {
        log('Warning: the printed alias embeds the env/headers of the kept MCP servers, which may include secrets; do not share it', 'error');
      }
      log('# Environment variables');
      if (envVars.length === 0) log('# (none)');
      for (const v of envVars) log(`export ${v}`);
      log('# Alias (note: it records no session metrics; use `vetor session` for that)');
      log(`alias vetor-${name}=${shQuote(body)}`);
      return { ok: true, printAlias: true, alias: body, env: envVars };
    }

    if (options.dryRun) {
      const masked = maskMcp(mcpObj);
      const envNote = childEnv.ENABLE_CLAUDEAI_MCP_SERVERS === 'false' ? 'ENABLE_CLAUDEAI_MCP_SERVERS=false ' : '';
      log(`${envNote}${claude ?? 'claude'} ${args.join(' ')}`);
      log(`--- ${settings}`);
      log(JSON.stringify(settingsObj, null, 2));
      log(`--- ${mcp} (env/headers values masked)`);
      log(JSON.stringify(masked, null, 2));
      const servers = Object.keys(merged).map((n) => ({ name: n, source: serverSources[n] }));
      log('--- Kept MCP servers');
      if (servers.length === 0) log('(none)');
      for (const s of servers) log(`${s.name} (${s.source})`);
      return { ok: true, dryRun: true, settings: settingsObj, mcp: masked, servers };
    }

    const result = await new Promise((resolve) => {
      const killTimeoutMs = options.killTimeoutMs ?? 5000;
      const SIGKILL_NUM = 9;
      const SIGNALS = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 };
      const handlers = {};
      let child;
      let settled = false;
      let timer;
      const finish = (exitCode) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        for (const [sig, h] of Object.entries(handlers)) proc.removeListener(sig, h);
        cleanup();
        if (exitCode !== 0) process.exitCode = exitCode;
        resolve({ ok: exitCode === 0, exitCode });
      };
      for (const [sig, num] of Object.entries(SIGNALS)) {
        handlers[sig] = () => {
          // No child yet: nothing to wait for.
          if (!child) {
            finish(128 + num);
            return;
          }
          // SIGINT (Ctrl-C on the tty) already reaches the child through the foreground group: the
          // parent just ignores it so it is not delivered twice (double Ctrl-C = exit in claude).
          if (sig !== 'SIGINT') {
            try {
              child.kill(sig);
            } catch {
              // child already exited
            }
          }
          // The child's `exit` calls finish; the timer guarantees cleanup if it does not respond.
          if (!timer) {
            timer = setTimeout(() => {
              try {
                child.kill('SIGKILL');
              } catch {
                // child already exited
              }
              finish(128 + SIGKILL_NUM);
            }, killTimeoutMs);
            timer.unref?.();
          }
        };
        proc.on(sig, handlers[sig]);
      }
      try {
        child = spawn(claude, args, { cwd, env: childEnv, stdio: 'inherit' });
      } catch (err) {
        log(`Could not start claude (${claude}): ${err.message}. ${INSTALL_HINT}`, 'error');
        finish(1);
        return;
      }
      child.on('error', (err) => {
        log(`Could not start claude (${claude}): ${err.code ?? ''} ${err.message}. ${INSTALL_HINT}`, 'error');
        finish(1);
      });
      child.on('exit', (code, signal) => {
        if (typeof code === 'number') finish(code);
        else finish(128 + (os.constants.signals[signal] ?? 1));
      });
    });
    const record = options.recordMetrics ?? recordSessionMetrics;
    record({
      cwd,
      profile: name,
      transcript: sessionId ? transcriptPath(home, cwd, sessionId) : null,
      env,
    });
    return result;
  } finally {
    cleanup();
  }
}

module.exports = { session, findClaude, pluginMcpServers };
