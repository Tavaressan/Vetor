'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { staticEstimate, readIfExists } = require('../context/parse.js');
const { BUILTIN_PROFILES, listProfiles, loadProfile, validateProfile } = require('../context/profiles.js');
const { runProbe, claudeVersion, defaultSpawn } = require('../context/probe.js');

const DEFAULT_LIMIT = 3000;
// 2: per-source rows separate `tokens` (loaded) from `deferred`.
const CACHE_SCHEMA = 2;
const DEFERRED_WARNING =
  'The list of deferred tool names injected in the first message is not measured by /context.';

function configFiles(cwd, home) {
  return [
    path.join(cwd, '.claude', 'settings.json'),
    path.join(cwd, '.claude', 'settings.local.json'),
    path.join(cwd, '.mcp.json'),
    path.join(home, '.claude', 'settings.json'),
    path.join(home, '.claude.json'),
  ];
}

/** Hash of the configuration files read (read-only). */
function configHash(cwd, home) {
  const h = crypto.createHash('sha256');
  for (const f of configFiles(cwd, home)) h.update(`${f}\0${readIfExists(f)}\0`);
  return h.digest('hex');
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function knownSources(cwd, home) {
  const servers = [
    ...Object.keys(readJson(path.join(cwd, '.mcp.json')).mcpServers ?? {}),
    ...Object.keys(readJson(path.join(home, '.claude.json')).mcpServers ?? {}),
  ];
  const plugins = [
    ...Object.keys(readJson(path.join(home, '.claude', 'settings.json')).enabledPlugins ?? {}),
    ...Object.keys(readJson(path.join(home, '.claude', 'plugins', 'installed_plugins.json')).plugins ?? {}),
  ];
  return { servers, plugins };
}

function readLimit(cwd) {
  const v = readJson(path.join(cwd, '.claude', 'vetor', 'config.json')).contextBudget?.warnAboveRemovableTokens;
  return Number.isFinite(v) ? v : DEFAULT_LIMIT;
}

const EXCLUDED = /^(messages|autocompact buffer)/i;

const DEFERRED_SUFFIX = /\s*\(deferred\)$/i;

/**
 * Sources by origin (connector, MCP, plugin, skill, memory); whatever has no source stays in `categories`.
 * `tokens` is what goes out every turn; `deferred` is what only loads on demand (tool search).
 * With deferred MCP tools the per-server table cannot tell loaded tools from deferred ones, so each
 * server row is shown as deferred and the loaded `MCP tools` category is not counted again; the
 * `MCP tools (deferred)` category is authoritative and any part the table does not itemize becomes a
 * residual row.
 */
function sourceRows(m) {
  const rows = [];
  const deferredTools = m.mcpDeferred === true;
  for (const [name, t] of Object.entries(m.mcpByServer ?? {})) {
    const kind = /^claude[._ ]ai/i.test(name) ? 'connector' : /^plugin[:_]/i.test(name) ? 'plugin' : 'mcp';
    rows.push({ kind, name, tokens: deferredTools ? 0 : t, deferred: deferredTools ? t : 0 });
  }
  for (const [name, tokens] of Object.entries(m.skillsByOrigin ?? {})) {
    rows.push({ kind: /^plugin/i.test(name) ? 'plugin' : 'skill', name: `skills: ${name}`, tokens, deferred: 0 });
  }
  const hasServers = rows.some((r) => r.kind !== 'skill' && !r.name.startsWith('skills:'));
  const hasSkills = Object.keys(m.skillsByOrigin ?? {}).length > 0;
  const rest = [];
  const excluded = [];
  const addRest = (name, tokens, deferred) => {
    const found = rest.find((r) => r.name === name);
    if (found) {
      found.tokens += tokens;
      found.deferred += deferred;
    } else rest.push({ name, tokens, deferred });
  };
  for (const c of m.categories) {
    const isDeferred = DEFERRED_SUFFIX.test(c.name);
    const base = c.name.replace(DEFERRED_SUFFIX, '');
    if (EXCLUDED.test(c.name)) excluded.push(c);
    else if (/^memory/i.test(c.name)) rows.push({ kind: 'memory', name: c.name, tokens: c.tokens, deferred: 0 });
    // Already itemized per server above; the category is authoritative, so keep the part the table misses.
    else if (isDeferred && /^mcp tools$/i.test(base) && hasServers) {
      const itemized = rows.reduce((a, r) => a + (r.kind === 'skill' || r.name.startsWith('skills:') ? 0 : r.deferred), 0);
      const residual = Math.max(0, c.tokens - itemized);
      if (residual > 0) rows.push({ kind: 'mcp', name: 'MCP tools (deferred, not itemized)', tokens: 0, deferred: residual });
    } else if (/^mcp tools$/i.test(c.name) && hasServers) continue;
    else if (/^mcp tools$/i.test(c.name) && !hasServers) rows.push({ kind: 'mcp', name: c.name, tokens: c.tokens, deferred: 0 });
    else if (/^skills$/i.test(c.name) && hasSkills) continue;
    else addRest(base, isDeferred ? 0 : c.tokens, isDeferred ? c.tokens : 0);
  }
  return { rows, rest, excluded };
}

function buildReport({ measured, floor }) {
  const cur = sourceRows(measured);
  const fl = floor ? sourceRows(floor) : null;
  const key = (r) => `${r.kind ?? 'category'}:${r.name}`;
  const floorTokens = new Map(fl ? [...fl.rows, ...fl.rest].map((r) => [key(r), r.tokens]) : []);
  // Only what is loaded every turn is removable; deferred tokens stay out of the count.
  const withRemovable = (r) => ({
    ...r,
    removable: floor ? Math.max(0, r.tokens - (floorTokens.get(key(r)) ?? 0)) : 0,
  });
  const bySize = (a, b) => b.tokens - a.tokens || b.deferred - a.deferred;
  const sources = cur.rows.map(withRemovable).sort(bySize);
  const categories = cur.rest.map(withRemovable).sort(bySize);
  if (!floor) {
    for (const s of sources) if (s.kind === 'connector' || s.kind === 'mcp') s.removable = s.tokens;
  }
  const floorTotal = floor ? floor.total : null;
  const removable = floor
    ? Math.max(0, measured.total - floor.total)
    : sources.filter((s) => s.kind === 'mcp' || s.kind === 'connector').reduce((a, s) => a + s.tokens, 0);
  const deferred = [...sources, ...categories].reduce((a, r) => a + r.deferred, 0);
  return { sources, categories, excluded: cur.excluded, floor: floorTotal, removable, deferred };
}

/**
 * `context` command (issue #710, RF-01/RF-02): measures the session's fixed context per source
 * at no token cost and recommends a profile. Only reads configuration; writes only
 * `.claude/vetor/cache/context.json`. `spawn`, `home`, `env` and `log` are injectable for tests.
 */
async function context(cwd = process.cwd(), options = {}) {
  const spawn = options.spawn ?? defaultSpawn;
  const home = options.home ?? os.homedir();
  const env = options.env ?? process.env;
  const log = options.log ?? ((s) => console.info(s));
  const warnings = [DEFERRED_WARNING];

  const cacheFile = path.join(cwd, '.claude', 'vetor', 'cache', 'context.json');
  const hash = configHash(cwd, home);
  const version = claudeVersion({ cwd, spawn, env });
  // A cached real measurement is valid only with the same configHash and Claude Code version.
  const cached = readJson(cacheFile);
  const hit = cached.schema === CACHE_SCHEMA && cached.static === false && version !== null && cached.configHash === hash && cached.claudeVersion === version;

  let measured = { static: false, total: 0 };
  let floor = null;
  let fallbackReason = null;
  if (!hit) {
    measured = runProbe({ cwd, home, spawn, env });
    if (measured.ok) {
      const f = runProbe({ cwd, home, spawn, env, profile: BUILTIN_PROFILES.blueprint });
      if (f.ok) floor = f;
      else warnings.push(`Floor measurement failed (${f.reason}); removable part is estimated.`);
    } else {
      fallbackReason = measured.reason;
      measured = staticEstimate({ cwd, home });
    }
  }

  const built = hit ? cached : buildReport({ measured, floor });
  const { sources, categories, excluded, floor: floorTotal, removable, deferred = 0 } = built;
  if (hit) measured = { static: false, total: cached.total };
  const limit = readLimit(cwd);
  const recommendedProfile = removable > limit ? 'blueprint' : 'full';

  const known = knownSources(cwd, home);
  for (const name of listProfiles({ cwd, home })) {
    const profile = loadProfile(name, { cwd, home, warnings });
    // Built-in profiles name plugins that may not be installed: only user/project profiles are validated.
    if (profile && profile !== BUILTIN_PROFILES[name]) warnings.push(...validateProfile(profile, known));
  }

  const report = {
    static: measured.static,
    ...(fallbackReason ? { fallbackReason } : {}),
    total: measured.total,
    floor: floorTotal,
    removable,
    deferred,
    limit,
    sources,
    categories,
    excluded,
    recommendedProfile,
    warnings,
  };

  try {
    if (!hit) {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(
        cacheFile,
        JSON.stringify(
          { ...report, schema: CACHE_SCHEMA, configHash: hash, claudeVersion: version, measuredAt: new Date().toISOString() },
          null,
          2,
        ),
      );
    }
  } catch (err) {
    warnings.push(`Could not write the context cache: ${err.message}`);
  }

  if (options.json) {
    log(JSON.stringify(report, null, 2));
    return report;
  }

  log(
    measured.static
      ? `Static estimate (characters / 4) — real measurement unavailable${fallbackReason ? `: ${fallbackReason}` : ''}`
      : 'Measured with claude -p "/context" (no token cost)',
  );
  log('');
  const row = (kind, name, tokens, deferredTokens, removableTokens) =>
    `${kind.padEnd(10)} ${name.padEnd(30)} ${String(tokens).padStart(8)} ${String(deferredTokens).padStart(9)} ${String(removableTokens).padStart(10)}`;
  log(row('Kind', 'Source', 'Tokens', 'Deferred', 'Removable'));
  for (const s of sources) log(row(s.kind, s.name, s.tokens, s.deferred, s.removable));
  for (const c of categories) log(row('other', c.name, c.tokens, c.deferred, c.removable));
  if (excluded.length > 0) {
    log('');
    log(`Not removable sources: ${excluded.map((c) => `${c.name} ${c.tokens}`).join(', ')}`);
  }
  log('');
  log(`Total: ${report.total} tokens`);
  log(`Removable: ${report.removable} tokens${floorTotal === null ? ' (estimate)' : ` (floor ${floorTotal})`}`);
  const rowsRemovable = [...sources, ...categories].reduce((a, r) => a + r.removable, 0);
  if (rowsRemovable !== report.removable) {
    log(`Note: the Removable column sums to ${rowsRemovable}; the line above is measured against the floor (rows without a floor counterpart are not itemized).`);
  }
  if (report.deferred > 0) {
    log(`Deferred: ${report.deferred} tokens load only on demand (tool search) and are not part of the total or of Removable.`);
    if (sources.some((s) => s.deferred > 0 && (s.kind === 'mcp' || s.kind === 'connector' || s.kind === 'plugin'))) {
      log('Note: the per-server MCP table does not separate loaded from deferred tools, so server rows are shown as deferred.');
    }
  }
  log(`Recommended profile: ${recommendedProfile}`);
  for (const w of warnings) log(`Warning: ${w}`);
  return report;
}

module.exports = { context };
