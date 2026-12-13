'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const {
  loadProfile,
  listProfiles,
  profileSettings,
  installedPlugins,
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

/** Primeiro `claude` executável no PATH (respeita wrappers do sistema). */
function findClaude(env) {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of String(env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const file = path.join(dir, `claude${ext}`);
      try {
        if (!fs.statSync(file).isFile()) continue;
        fs.accessSync(file, fs.constants.X_OK);
        return file;
      } catch {
        // próximo candidato
      }
    }
  }
  return null;
}

/** Instalações do plugin (`<nome>@<marketplace>`), da mais recente para a mais antiga. */
function installPaths(id, home) {
  const entries = readJson(path.join(home, '.claude', 'plugins', 'installed_plugins.json'))?.plugins?.[id];
  if (!Array.isArray(entries)) return [];
  return entries
    .filter((e) => e && typeof e.installPath === 'string')
    .sort((a, b) => String(b.lastUpdated ?? '').localeCompare(String(a.lastUpdated ?? '')))
    .map((e) => e.installPath);
}

/** Servidores MCP declarados no manifesto do plugin (inline, caminho ou `.mcp.json`). */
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

function keptPluginServers(plugins, home, warnings) {
  const out = {};
  for (const id of plugins) {
    const root = installPaths(id, home).find((p) => fs.existsSync(p));
    if (!root) {
      warnings.push(`Plugin "${id}" is not installed; its MCP servers were not added`);
      continue;
    }
    Object.assign(out, pluginMcpServers(root));
  }
  return out;
}

/**
 * Comando `session` (issue #716, RF-03/RNF-01): abre o Claude Code só com o que o perfil permite,
 * gerando settings e MCP temporários; nenhum arquivo de configuração do usuário/projeto é tocado.
 * `spawn`, `home`, `env` e `log` são injetáveis para testes.
 */
function session(cwd = process.cwd(), options = {}) {
  const spawn = options.spawn ?? ((cmd, args, opts) => spawnSync(cmd, args, opts));
  const home = options.home ?? os.homedir();
  const env = options.env ?? process.env;
  const log = options.log ?? ((s, level) => (level === 'error' ? console.error(s) : console.info(s)));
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

  const claude = findClaude(env);
  if (!claude && !options.dryRun) {
    log(`claude not found on PATH. ${INSTALL_HINT}`, 'error');
    process.exitCode = 1;
    return { ok: false, exitCode: 1 };
  }

  const keep = [options.keepPlugin ?? []].flat().flatMap((v) => String(v).split(',')).filter(Boolean);
  const effective = Array.isArray(profile.plugins)
    ? { ...profile, plugins: [...new Set([...profile.plugins, ...keep])] }
    : profile;

  const settingsObj = profileSettings(effective, { installed: installedPlugins({ home }) });
  const mcpObj = {
    mcpServers: {
      ...(profileMcpServers(effective, { cwd, home }) ?? {}),
      ...keptPluginServers(Array.isArray(effective.plugins) ? effective.plugins : [], home, warnings),
    },
  };
  const childEnv = { ...env };
  if (effective.claudeAiConnectors === false) childEnv.ENABLE_CLAUDEAI_MCP_SERVERS = 'false';

  const passthrough = options.passthrough ?? [];
  let tmpDir;
  try {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetor-session-'));
    const settings = path.join(tmpDir, 'settings.json');
    const mcp = path.join(tmpDir, 'mcp.json');
    fs.writeFileSync(settings, JSON.stringify(settingsObj, null, 2));
    fs.writeFileSync(mcp, JSON.stringify(mcpObj, null, 2));
    const args = ['--settings', settings, '--strict-mcp-config', '--mcp-config', mcp, ...passthrough];

    for (const w of warnings) log(`Warning: ${w}`, 'error');

    if (options.dryRun) {
      const envNote = childEnv.ENABLE_CLAUDEAI_MCP_SERVERS === 'false' ? 'ENABLE_CLAUDEAI_MCP_SERVERS=false ' : '';
      log(`${envNote}${claude ?? 'claude'} ${args.join(' ')}`);
      log(`--- ${settings}`);
      log(JSON.stringify(settingsObj, null, 2));
      log(`--- ${mcp}`);
      log(JSON.stringify(mcpObj, null, 2));
      return { ok: true, dryRun: true, settings: settingsObj, mcp: mcpObj };
    }

    const r = spawn(claude, args, { cwd, env: childEnv, stdio: 'inherit' });
    const exitCode = r && typeof r.status === 'number' ? r.status : 1;
    if (exitCode !== 0) process.exitCode = exitCode;
    return { ok: exitCode === 0, exitCode };
  } finally {
    if (tmpDir) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch (err) {
        log(`Warning: could not delete temporary files in ${tmpDir}: ${err.message}`, 'error');
      }
    }
  }
}

module.exports = { session, findClaude, pluginMcpServers };
