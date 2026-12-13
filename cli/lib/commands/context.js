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

function buildReport({ measured, floor }) {
  const floorByName = Object.fromEntries((floor?.categories ?? []).map((c) => [c.name, c.tokens]));
  const sources = measured.categories
    .map((c) => ({
      name: c.name,
      tokens: c.tokens,
      removable: floor ? Math.max(0, c.tokens - (floorByName[c.name] ?? 0)) : 0,
    }))
    .sort((a, b) => b.tokens - a.tokens);
  const floorTotal = floor ? floor.total : null;
  const removable = floor
    ? Math.max(0, measured.total - floor.total)
    : sources.filter((s) => /^mcp/i.test(s.name)).reduce((a, s) => a + s.tokens, 0);
  return { sources, floor: floorTotal, removable };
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

  let measured = runProbe({ cwd, spawn, env });
  let floor = null;
  let fallbackReason = null;
  if (measured.ok) {
    const f = runProbe({ cwd, spawn, env, profile: BUILTIN_PROFILES.blueprint });
    if (f.ok) floor = f;
    else warnings.push(`Floor measurement failed (${f.reason}); removable part is estimated.`);
  } else {
    fallbackReason = measured.reason;
    measured = staticEstimate({ cwd, home });
  }

  const { sources, floor: floorTotal, removable } = buildReport({ measured, floor });
  const limit = readLimit(cwd);
  const recommendedProfile = removable > limit ? 'blueprint' : 'full';

  const known = knownSources(cwd, home);
  for (const name of listProfiles({ cwd, home })) {
    const profile = loadProfile(name, { cwd, home });
    if (profile) warnings.push(...validateProfile(profile, known));
  }

  const report = {
    static: measured.static,
    ...(fallbackReason ? { fallbackReason } : {}),
    total: measured.total,
    floor: floorTotal,
    removable,
    limit,
    sources,
    recommendedProfile,
    warnings,
  };

  const cacheFile = path.join(cwd, '.claude', 'vetor', 'cache', 'context.json');
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  fs.writeFileSync(
    cacheFile,
    JSON.stringify(
      {
        ...report,
        configHash: configHash(cwd, home),
        claudeVersion: claudeVersion({ cwd, spawn, env }),
        measuredAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );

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
  log(`${'Source'.padEnd(28)} ${'Tokens'.padStart(8)} ${'Removable'.padStart(10)}`);
  for (const s of sources) log(`${s.name.padEnd(28)} ${String(s.tokens).padStart(8)} ${String(s.removable).padStart(10)}`);
  log('');
  log(`Total: ${report.total} tokens`);
  log(`Removable: ${report.removable} tokens${floorTotal === null ? ' (estimate)' : ` (floor ${floorTotal})`}`);
  log(`Recommended profile: ${recommendedProfile}`);
  for (const w of warnings) log(`Warning: ${w}`);
  return report;
}

module.exports = { context };
