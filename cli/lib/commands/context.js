'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { staticEstimate, readIfExists } = require('../context/parse.js');
const { BUILTIN_PROFILES, listProfiles, loadProfile, validateProfile } = require('../context/profiles.js');
const { runProbe, claudeVersion, defaultSpawn } = require('../context/probe.js');

const DEFAULT_LIMIT = 3000;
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

/** Hash dos arquivos de configuração lidos (somente leitura). */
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

/** Fontes por origem (conector, MCP, plugin, skill, memória); o que não tem fonte fica em `categories`. */
function sourceRows(m) {
  const rows = [];
  for (const [name, tokens] of Object.entries(m.mcpByServer ?? {})) {
    const kind = /^claude[._ ]ai/i.test(name) ? 'connector' : /^plugin[:_]/i.test(name) ? 'plugin' : 'mcp';
    rows.push({ kind, name, tokens });
  }
  for (const [name, tokens] of Object.entries(m.skillsByOrigin ?? {})) {
    rows.push({ kind: /^plugin/i.test(name) ? 'plugin' : 'skill', name: `skills: ${name}`, tokens });
  }
  const hasServers = rows.some((r) => r.kind !== 'skill' && !r.name.startsWith('skills:'));
  const hasSkills = Object.keys(m.skillsByOrigin ?? {}).length > 0;
  const rest = [];
  const excluded = [];
  for (const c of m.categories) {
    if (EXCLUDED.test(c.name)) excluded.push(c);
    else if (/^memory/i.test(c.name)) rows.push({ kind: 'memory', name: c.name, tokens: c.tokens });
    else if (/^mcp tools/i.test(c.name) && hasServers) continue;
    else if (/^mcp tools/i.test(c.name)) rows.push({ kind: 'mcp', name: c.name, tokens: c.tokens });
    else if (/^skills$/i.test(c.name) && hasSkills) continue;
    else rest.push(c);
  }
  return { rows, rest, excluded };
}

function buildReport({ measured, floor }) {
  const cur = sourceRows(measured);
  const fl = floor ? sourceRows(floor) : null;
  const key = (r) => `${r.kind ?? 'category'}:${r.name}`;
  const floorTokens = new Map(fl ? [...fl.rows, ...fl.rest].map((r) => [key(r), r.tokens]) : []);
  const withRemovable = (r) => ({
    ...r,
    removable: floor ? Math.max(0, r.tokens - (floorTokens.get(key(r)) ?? 0)) : 0,
  });
  const sources = cur.rows.map(withRemovable).sort((a, b) => b.tokens - a.tokens);
  const categories = cur.rest.map(withRemovable).sort((a, b) => b.tokens - a.tokens);
  if (!floor) {
    for (const s of sources) if (s.kind === 'connector' || s.kind === 'mcp') s.removable = s.tokens;
  }
  const floorTotal = floor ? floor.total : null;
  const removable = floor
    ? Math.max(0, measured.total - floor.total)
    : sources.filter((s) => s.kind === 'mcp' || s.kind === 'connector').reduce((a, s) => a + s.tokens, 0);
  return { sources, categories, excluded: cur.excluded, floor: floorTotal, removable };
}

/**
 * Comando `context` (issue #710, RF-01/RF-02): mede o contexto fixo da sessão por fonte sem custo
 * de tokens e recomenda um perfil. Só lê configuração; grava apenas
 * `.claude/vetor/cache/context.json`. `spawn`, `home`, `env` e `log` são injetáveis para testes.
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
  // Medição real em cache só vale com o mesmo configHash e a mesma versão do Claude Code.
  const cached = readJson(cacheFile);
  const hit = cached.static === false && version !== null && cached.configHash === hash && cached.claudeVersion === version;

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
  const { sources, categories, excluded, floor: floorTotal, removable } = built;
  if (hit) measured = { static: false, total: cached.total };
  const limit = readLimit(cwd);
  const recommendedProfile = removable > limit ? 'blueprint' : 'full';

  const known = knownSources(cwd, home);
  for (const name of listProfiles({ cwd, home })) {
    const profile = loadProfile(name, { cwd, home, warnings });
    // Perfis embutidos citam plugins que talvez não estejam instalados: só validamos os do usuário/projeto.
    if (profile && profile !== BUILTIN_PROFILES[name]) warnings.push(...validateProfile(profile, known));
  }

  const report = {
    static: measured.static,
    ...(fallbackReason ? { fallbackReason } : {}),
    total: measured.total,
    floor: floorTotal,
    removable,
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
          { ...report, configHash: hash, claudeVersion: version, measuredAt: new Date().toISOString() },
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
  const row = (kind, name, tokens, removable) =>
    `${kind.padEnd(10)} ${name.padEnd(30)} ${String(tokens).padStart(8)} ${String(removable).padStart(10)}`;
  log(row('Kind', 'Source', 'Tokens', 'Removable'));
  for (const s of sources) log(row(s.kind, s.name, s.tokens, s.removable));
  for (const c of categories) log(row('other', c.name, c.tokens, c.removable));
  if (excluded.length > 0) {
    log('');
    log(`Not removable sources: ${excluded.map((c) => `${c.name} ${c.tokens}`).join(', ')}`);
  }
  log('');
  log(`Total: ${report.total} tokens`);
  log(`Removable: ${report.removable} tokens${floorTotal === null ? ' (estimate)' : ` (floor ${floorTotal})`}`);
  log(`Recommended profile: ${recommendedProfile}`);
  for (const w of warnings) log(`Warning: ${w}`);
  return report;
}

module.exports = { context };
