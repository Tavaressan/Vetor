'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Perfis de contexto prontos (spec lean-session-context-profiles, RF-02). Um perfil é uma
 * allowlist do que a sessão carrega. Medição: conectores claude.ai são o maior ganho; desligar
 * só algumas skills não reduz o total enquanto a lista estiver no teto (~10k).
 */
const BUILTIN_PROFILES = {
  blueprint: {
    name: 'blueprint',
    mcpServers: [],
    plugins: ['vetor@vetor'],
    pluginMcpServers: [],
    claudeAiConnectors: false,
    claudeAiSyncedSkills: false,
    claudeAiSyncedPlugins: false,
    bundledSkills: false,
    skillOverrides: {},
  },
  dev: {
    name: 'dev',
    mcpServers: [],
    plugins: ['vetor@vetor', 'context7@claude-plugins-official', 'chrome-devtools-mcp@claude-plugins-official'],
    pluginMcpServers: ['context7', 'chrome-devtools'],
    claudeAiConnectors: false,
    claudeAiSyncedSkills: false,
    claudeAiSyncedPlugins: false,
    bundledSkills: true,
    skillOverrides: {},
  },
  full: {
    name: 'full',
    mcpServers: null,
    plugins: null,
    claudeAiConnectors: true,
    claudeAiSyncedSkills: true,
    claudeAiSyncedPlugins: true,
    bundledSkills: true,
    skillOverrides: {},
  },
};

function profileDirs({ cwd, home }) {
  return [path.join(cwd, '.claude', 'vetor', 'profiles'), path.join(home, '.config', 'vetor', 'profiles')];
}

/** Projeto > usuário > embutido. */
function loadProfile(name, { cwd, home, warnings }) {
  if (!/^[\w.-]+$/.test(name)) return null;
  for (const dir of profileDirs({ cwd, home })) {
    const file = path.join(dir, `${name}.json`);
    if (!fs.existsSync(file)) continue;
    try {
      return { name, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
    } catch {
      if (warnings) warnings.push(`Profile "${name}": invalid JSON in ${file}; ignoring it`);
      continue;
    }
  }
  return Object.hasOwn(BUILTIN_PROFILES, name) ? BUILTIN_PROFILES[name] : null;
}

function listProfiles({ cwd, home }) {
  const names = new Set(Object.keys(BUILTIN_PROFILES));
  for (const dir of profileDirs({ cwd, home })) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.json')) names.add(f.slice(0, -5));
  }
  return [...names].sort();
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

/**
 * Plugins instalados/habilitados (somente leitura): `enabledPlugins` do usuário e, com `cwd`,
 * de `.claude/settings.json` e `.claude/settings.local.json` do projeto + installed_plugins.json.
 */
function installedPlugins({ home, cwd }) {
  const projectFiles = cwd ? ['settings.json', 'settings.local.json'] : [];
  const names = new Set([
    ...projectFiles.flatMap((f) => Object.keys(readJson(path.join(cwd, '.claude', f)).enabledPlugins ?? {})),
    ...Object.keys(readJson(path.join(home, '.claude', 'settings.json')).enabledPlugins ?? {}),
    ...Object.keys(readJson(path.join(home, '.claude', 'plugins', 'installed_plugins.json')).plugins ?? {}),
  ]);
  return [...names];
}

/**
 * Plugins effectively enabled for the project (read-only): the user's `enabledPlugins`, overridden
 * by `.claude/settings.json` and `.claude/settings.local.json`; only `true` counts. Managed
 * settings, `CLAUDE_CONFIG_DIR` and `--settings` are not read, so this can miss an enabled plugin
 * (false negative) but never reports one that is not enabled.
 */
function enabledPlugins({ home, cwd }) {
  const files = [
    path.join(home, '.claude', 'settings.json'),
    ...(cwd ? [path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json')] : []),
  ];
  const state = {};
  for (const f of files) Object.assign(state, readJson(f).enabledPlugins ?? {});
  return Object.keys(state).filter((id) => state[id] === true);
}

/** Definições de servidores MCP (.mcp.json do projeto, ~/.claude.json) mantidos pelo perfil. */
function profileMcpServers(profile, { cwd, home }) {
  if (!Array.isArray(profile.mcpServers)) return null;
  const defs = {
    ...(readJson(path.join(home, '.claude.json')).mcpServers ?? {}),
    ...(readJson(path.join(cwd, '.mcp.json')).mcpServers ?? {}),
  };
  return Object.fromEntries(profile.mcpServers.filter((n) => Object.hasOwn(defs, n)).map((n) => [n, defs[n]]));
}

/** Settings do processo lançado (`--settings`); `full` não desliga nada. */
function profileSettings(profile, { installed = [] } = {}) {
  const s = {};
  if (Array.isArray(profile.plugins)) {
    const off = installed.filter((p) => !profile.plugins.includes(p));
    if (off.length > 0) s.enabledPlugins = Object.fromEntries(off.map((p) => [p, false]));
  }
  if (profile.claudeAiConnectors === false) s.disableClaudeAiConnectors = true;
  if (profile.claudeAiSyncedSkills === false) s.syncClaudeAiSkills = false;
  if (profile.claudeAiSyncedPlugins === false) s.syncClaudeAiPlugins = false;
  if (profile.bundledSkills === false) s.disableBundledSkills = true;
  if (profile.skillOverrides && Object.keys(profile.skillOverrides).length > 0) {
    s.skillOverrides = profile.skillOverrides;
  }
  return s;
}

/** Avisos (nunca erro) para servidores/plugins citados que não existem. */
function validateProfile(profile, { servers = [], plugins = [] }) {
  const warnings = [];
  for (const s of profile.mcpServers ?? []) {
    if (!servers.includes(s)) warnings.push(`Profile "${profile.name}": MCP server "${s}" not found`);
  }
  for (const p of profile.plugins ?? []) {
    if (!plugins.includes(p)) warnings.push(`Profile "${profile.name}": plugin "${p}" not found`);
  }
  return warnings;
}

module.exports = { BUILTIN_PROFILES, loadProfile, listProfiles, profileSettings, validateProfile, installedPlugins, enabledPlugins, profileMcpServers };
