'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { parseContextResult } = require('./parse.js');
const { profileSettings, installedPlugins, profileMcpServers } = require('./profiles.js');

function defaultSpawn(cmd, args, opts) {
  return spawnSync(cmd, args, { encoding: 'utf8', timeout: 30000, ...opts });
}

/** Todo `claude` iniciado pela sonda leva VETOR_CONTEXT_PROBE=1 (guarda do hook, DEC-06). */
function probeEnv(env) {
  return { ...env, VETOR_CONTEXT_PROBE: '1' };
}

function claudeVersion({ cwd, spawn = defaultSpawn, env = process.env }) {
  const r = spawn('claude', ['--version'], { cwd, env: probeEnv(env) });
  return r && r.status === 0 ? String(r.stdout).trim() : null;
}

/**
 * Roda `claude -p "/context" --output-format json`. Com `profile`, usa um settings/mcp
 * temporários (apagados ao final) com `--strict-mcp-config`; nenhum arquivo de configuração
 * do usuário ou do projeto é tocado.
 */
function runProbe({ cwd, profile, home = os.homedir(), spawn = defaultSpawn, env = process.env }) {
  let tmpDir;
  const args = [];
  try {
    if (profile) {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetor-probe-'));
      const settings = path.join(tmpDir, 'settings.json');
      const mcp = path.join(tmpDir, 'mcp.json');
      fs.writeFileSync(settings, JSON.stringify(profileSettings(profile, { installed: installedPlugins({ home, cwd }) })));
      fs.writeFileSync(mcp, JSON.stringify({ mcpServers: profileMcpServers(profile, { cwd, home }) ?? {} }));
      args.push('--settings', settings, '--strict-mcp-config', '--mcp-config', mcp);
    }
    args.push('-p', '/context', '--output-format', 'json');
    const childEnv = probeEnv(env);
    if (profile && profile.claudeAiConnectors === false) childEnv.ENABLE_CLAUDEAI_MCP_SERVERS = 'false';
    const r = spawn('claude', args, { cwd, env: childEnv });
    if (!r || r.status !== 0) return { ok: false, reason: `claude saiu com ${r && r.status}` };
    let json;
    try {
      json = JSON.parse(r.stdout);
    } catch {
      return { ok: false, reason: 'saída não é JSON' };
    }
    return parseContextResult(json);
  } finally {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

module.exports = { runProbe, claudeVersion, probeEnv, defaultSpawn };
