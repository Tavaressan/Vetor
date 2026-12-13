'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { session } = require('../lib/commands/session.js');
const { run } = require('../lib/router.js');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'vetor-session-test-'));
}

/** home falso com o plugin Vetor instalado a partir deste repositório + `claude` falso no PATH. */
function sandbox({ withClaude = true } = {}) {
  const home = tmp();
  const cwd = tmp();
  const bin = tmp();
  fs.mkdirSync(path.join(home, '.claude', 'plugins'), { recursive: true });
  fs.writeFileSync(
    path.join(home, '.claude', 'plugins', 'installed_plugins.json'),
    JSON.stringify({
      version: 2,
      plugins: {
        'vetor@vetor': [{ installPath: REPO_ROOT, lastUpdated: '2026-12-01' }],
        'other@market': [{ installPath: tmp(), lastUpdated: '2026-12-01' }],
      },
    }),
  );
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'vetor@vetor': true } }));
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: {} }));
  fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.json'), '{}');
  fs.writeFileSync(path.join(cwd, '.mcp.json'), '{"mcpServers":{}}');
  const claude = path.join(bin, 'claude');
  if (withClaude) fs.writeFileSync(claude, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  return { home, cwd, bin, claude, env: { PATH: bin } };
}

function hashAll(files) {
  const h = crypto.createHash('sha256');
  for (const f of files) h.update(`${f}\0${fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''}\0`);
  return h.digest('hex');
}

function capture() {
  const out = [];
  const err = [];
  return { out, err, log: (s, level) => (level === 'error' ? err : out).push(s) };
}

test('blueprint: o MCP gerado contém os servidores do plugin Vetor e roda o claude do PATH', () => {
  const sb = sandbox();
  const calls = [];
  let mcpFile;
  let settingsFile;
  const c = capture();
  const spawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    settingsFile = args[args.indexOf('--settings') + 1];
    mcpFile = args[args.indexOf('--mcp-config') + 1];
    return { status: 0, mcp: JSON.parse(fs.readFileSync(mcpFile, 'utf8')), settings: JSON.parse(fs.readFileSync(settingsFile, 'utf8')) };
  };
  let seen;
  session(sb.cwd, {
    profile: 'blueprint',
    home: sb.home,
    env: sb.env,
    log: c.log,
    passthrough: ['--model', 'x'],
    spawn: (...a) => {
      seen = spawn(...a);
      return seen;
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, sb.claude);
  assert.deepEqual(calls[0].args.slice(0, 2), ['--settings', settingsFile]);
  assert.ok(calls[0].args.includes('--strict-mcp-config'));
  assert.deepEqual(calls[0].args.slice(-2), ['--model', 'x']);
  assert.equal(calls[0].opts.env.ENABLE_CLAUDEAI_MCP_SERVERS, 'false');
  assert.deepEqual(Object.keys(seen.mcp.mcpServers).sort(), ['chrome-devtools', 'context7', 'docker']);
  assert.ok(JSON.stringify(seen.mcp).includes(REPO_ROOT), '${CLAUDE_PLUGIN_ROOT} expandido');
  assert.equal(seen.settings.disableClaudeAiConnectors, true);
  assert.deepEqual(seen.settings.enabledPlugins, { 'other@market': false });
  assert.equal(fs.existsSync(settingsFile), false, 'temporários apagados');
  assert.equal(fs.existsSync(path.dirname(mcpFile)), false);
});

test('arquivos de configuração do usuário e do projeto mantêm o mesmo hash', () => {
  const sb = sandbox();
  const files = [
    path.join(sb.cwd, '.claude', 'settings.json'),
    path.join(sb.cwd, '.mcp.json'),
    path.join(sb.home, '.claude', 'settings.json'),
    path.join(sb.home, '.claude.json'),
    path.join(sb.home, '.claude', 'plugins', 'installed_plugins.json'),
  ];
  const before = hashAll(files);
  session(sb.cwd, { profile: 'blueprint', home: sb.home, env: sb.env, log: capture().log, spawn: () => ({ status: 0 }) });
  session(sb.cwd, { profile: 'dev', dryRun: true, home: sb.home, env: sb.env, log: capture().log });
  assert.equal(hashAll(files), before);
});

test('--dry-run imprime comando e arquivos sem executar', () => {
  const sb = sandbox();
  const c = capture();
  let ran = false;
  session(sb.cwd, { profile: 'blueprint', dryRun: true, home: sb.home, env: sb.env, log: c.log, spawn: () => ((ran = true), { status: 0 }) });
  assert.equal(ran, false);
  const text = c.out.join('\n');
  assert.match(text, /--strict-mcp-config/);
  assert.match(text, /disableClaudeAiConnectors/);
  assert.match(text, /"context7"/);
});

test('sem claude no PATH: sai com instrução de instalação', () => {
  const sb = sandbox({ withClaude: false });
  const c = capture();
  const prev = process.exitCode;
  const r = session(sb.cwd, { profile: 'blueprint', home: sb.home, env: sb.env, log: c.log, spawn: () => assert.fail('não deve rodar') });
  process.exitCode = prev;
  assert.equal(r.ok, false);
  assert.match(c.err.join('\n'), /claude not found on PATH.*Install/);
});

test('perfil inexistente lista os disponíveis e sai com código de uso incorreto', () => {
  const sb = sandbox();
  const c = capture();
  const prev = process.exitCode;
  const r = session(sb.cwd, { profile: 'nope', home: sb.home, env: sb.env, log: c.log });
  process.exitCode = prev;
  assert.equal(r.exitCode, 2);
  assert.match(c.err.join('\n'), /Available profiles: blueprint, dev, full/);
});

test('--keep-plugin mantém o plugin só nesta sessão', () => {
  const sb = sandbox();
  const c = capture();
  const r = session(sb.cwd, { profile: 'blueprint', keepPlugin: ['other@market'], dryRun: true, home: sb.home, env: sb.env, log: c.log });
  assert.equal(r.settings.enabledPlugins, undefined);
});

test('falha ao apagar temporários só avisa', () => {
  const sb = sandbox();
  const c = capture();
  const orig = fs.rmSync;
  fs.rmSync = () => {
    throw new Error('boom');
  };
  try {
    const r = session(sb.cwd, { profile: 'blueprint', home: sb.home, env: sb.env, log: c.log, spawn: () => ({ status: 0 }) });
    assert.equal(r.ok, true);
  } finally {
    fs.rmSync = orig;
  }
  assert.match(c.err.join('\n'), /could not delete temporary files/);
});

test('router: separa -- e aceita --keep-plugin repetido', async () => {
  const sb = sandbox();
  const c = capture();
  await run(['session', '--profile', 'blueprint', '--keep-plugin', 'other@market', '--keep-plugin', 'x@y', '--dry-run', '--', '--resume'], {
    cwd: sb.cwd,
    home: sb.home,
    env: sb.env,
    log: c.log,
  });
  const text = c.out.join('\n');
  assert.match(text, /--resume/);
  assert.doesNotMatch(text, /other@market/);
  assert.match(c.err.join('\n'), /"x@y" is not installed/);
});
