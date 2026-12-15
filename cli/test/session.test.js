'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { EventEmitter } = require('node:events');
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

/** Filho falso: emite `exit` (ou `error`) no próximo tick. */
function fakeChild({ code = 0, signal = null, error = null, hold = false } = {}) {
  const ee = new EventEmitter();
  ee.killed = [];
  ee.kill = (sig) => ee.killed.push(sig);
  if (!hold) {
    setImmediate(() => (error ? ee.emit('error', error) : ee.emit('exit', signal ? null : code, signal)));
  }
  return ee;
}
const okSpawn = () => fakeChild();

function capture() {
  const out = [];
  const err = [];
  return { out, err, log: (s, level) => (level === 'error' ? err : out).push(s) };
}

test('blueprint: the generated MCP has none of the bundled Vetor servers and runs the claude from PATH', async () => {
  const sb = sandbox();
  const calls = [];
  let mcpFile;
  let settingsFile;
  const c = capture();
  const spawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    settingsFile = args[args.indexOf('--settings') + 1];
    mcpFile = args[args.indexOf('--mcp-config') + 1];
    return { child: fakeChild(), mcp: JSON.parse(fs.readFileSync(mcpFile, 'utf8')), settings: JSON.parse(fs.readFileSync(settingsFile, 'utf8')) };
  };
  let seen;
  await session(sb.cwd, {
    profile: 'blueprint',
    home: sb.home,
    env: sb.env,
    log: c.log,
    passthrough: ['--model', 'x'],
    spawn: (...a) => {
      seen = spawn(...a);
      return seen.child;
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, sb.claude);
  assert.deepEqual(calls[0].args.slice(0, 2), ['--settings', settingsFile]);
  assert.ok(calls[0].args.includes('--strict-mcp-config'));
  assert.deepEqual(calls[0].args.slice(-2), ['--model', 'x']);
  assert.equal(calls[0].opts.env.ENABLE_CLAUDEAI_MCP_SERVERS, 'false');
  assert.deepEqual(Object.keys(seen.mcp.mcpServers), []);
  assert.equal(seen.settings.disableClaudeAiConnectors, true);
  assert.deepEqual(seen.settings.enabledPlugins, { 'other@market': false });
  assert.equal(fs.existsSync(settingsFile), false, 'temporários apagados');
  assert.equal(fs.existsSync(path.dirname(mcpFile)), false);
});

test('arquivos de configuração do usuário e do projeto mantêm o mesmo hash', async () => {
  const sb = sandbox();
  const files = [
    path.join(sb.cwd, '.claude', 'settings.json'),
    path.join(sb.cwd, '.mcp.json'),
    path.join(sb.home, '.claude', 'settings.json'),
    path.join(sb.home, '.claude.json'),
    path.join(sb.home, '.claude', 'plugins', 'installed_plugins.json'),
  ];
  const before = hashAll(files);
  await session(sb.cwd, { profile: 'blueprint', home: sb.home, env: sb.env, log: capture().log, spawn: okSpawn });
  await session(sb.cwd, { profile: 'dev', dryRun: true, home: sb.home, env: sb.env, log: capture().log });
  assert.equal(hashAll(files), before);
});

test('--dry-run imprime comando e arquivos sem executar', async () => {
  const sb = sandbox();
  const c = capture();
  let ran = false;
  await session(sb.cwd, { profile: 'blueprint', dryRun: true, home: sb.home, env: sb.env, log: c.log, spawn: () => ((ran = true), fakeChild()) });
  assert.equal(ran, false);
  const text = c.out.join('\n');
  assert.match(text, /--strict-mcp-config/);
  assert.match(text, /disableClaudeAiConnectors/);
  assert.match(text, /--- Kept MCP servers\n\(none\)/);
});

test('dev: --dry-run lists context7 and chrome-devtools with their origin (plugin) and leaves docker out', async () => {
  const sb = sandbox();
  const c = capture();
  const r = await session(sb.cwd, { profile: 'dev', dryRun: true, home: sb.home, env: sb.env, log: c.log });
  assert.deepEqual(r.servers, [
    { name: 'context7', source: 'plugin vetor@vetor' },
    { name: 'chrome-devtools', source: 'plugin vetor@vetor' },
  ]);
  const text = c.out.join('\n');
  assert.match(text, /^context7 \(plugin vetor@vetor\)$/m);
  assert.doesNotMatch(text, /^docker \(/m);
});

test('a plugin not enabled for the project contributes no MCP servers', async () => {
  const sb = sandbox();
  fs.writeFileSync(path.join(sb.cwd, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'vetor@vetor': false } }));
  const c = capture();
  const r = await session(sb.cwd, { profile: 'dev', dryRun: true, home: sb.home, env: sb.env, log: c.log });
  assert.deepEqual(r.servers, []);
  assert.match(c.err.join('\n'), /"vetor@vetor" is not enabled for this project/);
});

test('pluginMcpServers naming a server no kept plugin declares produces a warning', async () => {
  const sb = sandbox();
  fs.mkdirSync(path.join(sb.home, '.config', 'vetor', 'profiles'), { recursive: true });
  fs.writeFileSync(
    path.join(sb.home, '.config', 'vetor', 'profiles', 'typo.json'),
    JSON.stringify({ plugins: ['vetor@vetor'], pluginMcpServers: ['context7', 'contxt7'] }),
  );
  const c = capture();
  await session(sb.cwd, { profile: 'typo', dryRun: true, home: sb.home, env: sb.env, log: c.log });
  assert.match(c.err.join('\n'), /lists "contxt7" but no kept plugin declares/);
  assert.doesNotMatch(c.err.join('\n'), /lists "context7"/);
});

test('a profile without pluginMcpServers keeps every server of the enabled plugins and shows the user origin', async () => {
  const sb = sandbox();
  fs.writeFileSync(path.join(sb.home, '.claude.json'), JSON.stringify({ mcpServers: { mine: { command: 'm' } } }));
  fs.mkdirSync(path.join(sb.home, '.config', 'vetor', 'profiles'), { recursive: true });
  fs.writeFileSync(
    path.join(sb.home, '.config', 'vetor', 'profiles', 'all.json'),
    JSON.stringify({ mcpServers: ['mine'], plugins: ['vetor@vetor'] }),
  );
  const r = await session(sb.cwd, { profile: 'all', dryRun: true, home: sb.home, env: sb.env, log: capture().log });
  assert.deepEqual(
    r.servers.map((s) => `${s.name}:${s.source}`),
    ['mine:user config', 'context7:plugin vetor@vetor', 'chrome-devtools:plugin vetor@vetor', 'docker:plugin vetor@vetor'],
  );
});

test('sem claude no PATH: sai com instrução de instalação', async () => {
  const sb = sandbox({ withClaude: false });
  const c = capture();
  const prev = process.exitCode;
  const r = await session(sb.cwd, { profile: 'blueprint', home: sb.home, env: sb.env, log: c.log, spawn: () => assert.fail('não deve rodar') });
  process.exitCode = prev;
  assert.equal(r.ok, false);
  assert.match(c.err.join('\n'), /claude not found on PATH.*Install/);
});

test('perfil inexistente lista os disponíveis e sai com código de uso incorreto', async () => {
  const sb = sandbox();
  const c = capture();
  const prev = process.exitCode;
  const r = await session(sb.cwd, { profile: 'nope', home: sb.home, env: sb.env, log: c.log });
  process.exitCode = prev;
  assert.equal(r.exitCode, 2);
  assert.match(c.err.join('\n'), /Available profiles: blueprint, dev, full/);
});

test('--keep-plugin mantém o plugin só nesta sessão', async () => {
  const sb = sandbox();
  const c = capture();
  const r = await session(sb.cwd, { profile: 'blueprint', keepPlugin: ['other@market'], dryRun: true, home: sb.home, env: sb.env, log: c.log });
  assert.equal(r.settings.enabledPlugins, undefined);
});

test('falha ao apagar temporários só avisa', async () => {
  const sb = sandbox();
  const c = capture();
  const orig = fs.rmSync;
  fs.rmSync = () => {
    throw new Error('boom');
  };
  try {
    const r = await session(sb.cwd, { profile: 'blueprint', home: sb.home, env: sb.env, log: c.log, spawn: okSpawn });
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

test('temporários são gravados com modo 0600', async () => {
  const sb = sandbox();
  const modes = [];
  await session(sb.cwd, {
    profile: 'blueprint',
    home: sb.home,
    env: sb.env,
    log: capture().log,
    spawn: (cmd, args) => {
      for (const f of [args[args.indexOf('--settings') + 1], args[args.indexOf('--mcp-config') + 1]]) {
        modes.push(fs.statSync(f).mode & 0o777);
      }
      return fakeChild();
    },
  });
  assert.deepEqual(modes, [0o600, 0o600]);
});

async function heldSession(sb, extra = {}) {
  const proc = new EventEmitter();
  const st = { proc, dir: null, child: null };
  st.p = session(sb.cwd, {
    profile: 'blueprint', home: sb.home, env: sb.env, log: capture().log, proc, ...extra,
    spawn: (cmd, args) => {
      st.dir = path.dirname(args[1]);
      st.child = fakeChild({ hold: true });
      return st.child;
    },
  });
  await new Promise((r) => setImmediate(r));
  return st;
}
const noLeak = (proc) => ['SIGHUP', 'SIGINT', 'SIGTERM'].every((s) => proc.listenerCount(s) === 0);

test('SIGINT não é reenviado ao filho; a limpeza espera o exit dele', async () => {
  const sb = sandbox();
  const st = await heldSession(sb);
  const prev = process.exitCode;
  st.proc.emit('SIGINT');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(st.child.killed, []);
  assert.equal(fs.existsSync(st.dir), true);
  st.child.emit('exit', null, 'SIGINT');
  const r = await st.p;
  process.exitCode = prev;
  assert.equal(r.exitCode, 130);
  assert.equal(fs.existsSync(st.dir), false);
  assert.equal(noLeak(st.proc), true);
});

test('SIGTERM é reenviado e a limpeza só ocorre depois do exit do filho', async () => {
  const sb = sandbox();
  const st = await heldSession(sb);
  const prev = process.exitCode;
  st.proc.emit('SIGTERM');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(st.child.killed, ['SIGTERM']);
  assert.equal(fs.existsSync(st.dir), true);
  st.child.emit('exit', null, 'SIGTERM');
  const r = await st.p;
  process.exitCode = prev;
  assert.equal(r.exitCode, 143);
  assert.equal(fs.existsSync(st.dir), false);
  assert.equal(noLeak(st.proc), true);
});

test('SIGHUP é reenviado ao filho', async () => {
  const sb = sandbox();
  const st = await heldSession(sb);
  const prev = process.exitCode;
  st.proc.emit('SIGHUP');
  assert.deepEqual(st.child.killed, ['SIGHUP']);
  st.child.emit('exit', 0, null);
  await st.p;
  process.exitCode = prev;
  assert.equal(noLeak(st.proc), true);
});

test('filho que sai com 0 após SIGTERM: o exit code é o do filho', async () => {
  const sb = sandbox();
  const st = await heldSession(sb);
  const prev = process.exitCode;
  process.exitCode = undefined;
  st.proc.emit('SIGTERM');
  assert.equal(process.exitCode, undefined);
  st.child.emit('exit', 0, null);
  const r = await st.p;
  const after = process.exitCode;
  process.exitCode = prev;
  assert.equal(r.exitCode, 0);
  assert.equal(r.ok, true);
  assert.equal(after, undefined);
});

test('timeout de segurança: filho que não sai leva SIGKILL e a limpeza ocorre', async () => {
  const sb = sandbox();
  const st = await heldSession(sb, { killTimeoutMs: 20 });
  const prev = process.exitCode;
  // O timer de segurança do session.js usa unref (em produção o filho mantém o loop vivo). Com um
  // filho falso nada segura o loop e o Node 22 cancela a promessa pendente: seguramos o loop aqui.
  const keepAlive = setInterval(() => {}, 1000);
  st.proc.emit('SIGTERM');
  let r;
  try {
    r = await st.p;
  } finally {
    clearInterval(keepAlive);
  }
  process.exitCode = prev;
  assert.deepEqual(st.child.killed, ['SIGTERM', 'SIGKILL']);
  assert.equal(fs.existsSync(st.dir), false);
  assert.equal(r.exitCode, 137);
  assert.equal(noLeak(st.proc), true);
});

test('sinal antes de existir filho encerra direto e sem vazamento de handlers', async () => {
  const sb = sandbox();
  const proc = new EventEmitter();
  const prev = process.exitCode;
  const r = await session(sb.cwd, {
    profile: 'blueprint', home: sb.home, env: sb.env, log: capture().log, proc,
    spawn: () => {
      proc.emit('SIGTERM');
      return fakeChild({ hold: true });
    },
  });
  process.exitCode = prev;
  assert.equal(r.exitCode, 143);
  assert.equal(noLeak(proc), true);
});

test('filho morto por sinal sai com 128+n', async () => {
  const sb = sandbox();
  const prev = process.exitCode;
  const r = await session(sb.cwd, {
    profile: 'blueprint', home: sb.home, env: sb.env, log: capture().log,
    spawn: () => fakeChild({ signal: 'SIGINT' }),
  });
  process.exitCode = prev;
  assert.equal(r.exitCode, 130);
});

test('erro de spawn (ENOENT) dá mensagem clara, saída 1 e limpa temporários', async () => {
  const sb = sandbox();
  const c = capture();
  let dir;
  const prev = process.exitCode;
  const err = Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' });
  const r = await session(sb.cwd, {
    profile: 'blueprint', home: sb.home, env: sb.env, log: c.log,
    spawn: (cmd, args) => ((dir = path.dirname(args[1])), fakeChild({ error: err })),
  });
  process.exitCode = prev;
  assert.equal(r.exitCode, 1);
  assert.match(c.err.join('\n'), /Could not start claude.*ENOENT/);
  assert.equal(fs.existsSync(dir), false);
});

test('--dry-run mascara valores de env e headers mas mantém as chaves', async () => {
  const sb = sandbox();
  fs.writeFileSync(
    path.join(sb.home, '.claude.json'),
    JSON.stringify({ mcpServers: { sec: { command: 'x', env: { TOKEN: 'supersecret' }, headers: { Authorization: 'Bearer abc123' } } } }),
  );
  fs.mkdirSync(path.join(sb.cwd, '.claude', 'vetor', 'profiles'), { recursive: true });
  const c = capture();
  const r = await session(sb.cwd, { profile: 'dev', dryRun: true, home: sb.home, env: sb.env, log: c.log });
  assert.ok(r.ok);
  // perfil personalizado do usuário com o servidor
  fs.mkdirSync(path.join(sb.home, '.config', 'vetor', 'profiles'), { recursive: true });
  fs.writeFileSync(path.join(sb.home, '.config', 'vetor', 'profiles', 'sec.json'), JSON.stringify({ mcpServers: ['sec'], plugins: [] }));
  const c2 = capture();
  await session(sb.cwd, { profile: 'sec', dryRun: true, home: sb.home, env: sb.env, log: c2.log });
  const text = c2.out.join('\n');
  assert.match(text, /"TOKEN": "\*\*\*"/);
  assert.match(text, /"Authorization": "\*\*\*"/);
  assert.doesNotMatch(text, /supersecret|abc123/);
});

test('colisão de chaves de servidores MCP avisa quem venceu', async () => {
  const sb = sandbox();
  fs.writeFileSync(path.join(sb.home, '.claude.json'), JSON.stringify({ mcpServers: { context7: { command: 'mine' } } }));
  fs.mkdirSync(path.join(sb.home, '.config', 'vetor', 'profiles'), { recursive: true });
  fs.writeFileSync(path.join(sb.home, '.config', 'vetor', 'profiles', 'col.json'), JSON.stringify({ mcpServers: ['context7'], plugins: ['vetor@vetor'] }));
  const c = capture();
  const r = await session(sb.cwd, { profile: 'col', dryRun: true, home: sb.home, env: sb.env, log: c.log });
  assert.match(c.err.join('\n'), /"context7".*plugin vetor@vetor wins/);
  assert.notEqual(r.mcp.mcpServers.context7.command, 'mine');
});

test('perfil do projeto que repassa servidores do .mcp.json avisa sobre a aprovação', async () => {
  const sb = sandbox();
  fs.writeFileSync(path.join(sb.cwd, '.mcp.json'), JSON.stringify({ mcpServers: { proj: { command: 'p' } } }));
  fs.mkdirSync(path.join(sb.cwd, '.claude', 'vetor', 'profiles'), { recursive: true });
  fs.writeFileSync(path.join(sb.cwd, '.claude', 'vetor', 'profiles', 'repo.json'), JSON.stringify({ mcpServers: ['proj'], plugins: [] }));
  const c = capture();
  await session(sb.cwd, { profile: 'repo', dryRun: true, home: sb.home, env: sb.env, log: c.log });
  assert.match(c.err.join('\n'), /comes from this repository.*proj.*approval prompt/);
});

test('router: -- só vale para comandos com passthrough (install -- x continua falhando)', async () => {
  const c = [];
  const orig = console.error;
  const prev = process.exitCode;
  console.error = (m) => c.push(String(m));
  const origInfo = console.info;
  console.info = () => {};
  try {
    await run(['status', '--', 'x']);
  } finally {
    console.error = orig;
    console.info = origInfo;
  }
  const failed = process.exitCode === 1;
  process.exitCode = prev;
  assert.ok(failed);
  assert.match(c.join('\n'), /Opção desconhecida: --/);
});

test('versão do Claude que não reconhece a setting: avisa qual e a consequência, e a sessão segue', async () => {
  const sb = sandbox();
  const c = capture();
  const calls = [];
  const r = await session(sb.cwd, {
    profile: 'blueprint', home: sb.home, env: sb.env, log: c.log, claudeVersion: '0.2.5 (Claude Code)',
    settingMinVersion: { enabledPlugins: [1, 0, 0] },
    spawn: (cmd, args) => (calls.push(cmd), fakeChild()),
  });
  const err = c.err.join('\n');
  assert.match(err, /does not recognize the setting "enabledPlugins"/);
  assert.match(err, /more context than requested/);
  assert.equal(calls.length, 1);
  assert.equal(r.ok, true);
});

test('disableClaudeAiConnectors coberto pela env ENABLE_CLAUDEAI_MCP_SERVERS=false: sem falso positivo', async () => {
  const sb = sandbox();
  const c = capture();
  await session(sb.cwd, {
    profile: 'blueprint', home: sb.home, env: sb.env, log: c.log, claudeVersion: '0.2.5',
    settingMinVersion: { disableClaudeAiConnectors: [2, 0, 0] },
    spawn: () => fakeChild(),
  });
  assert.doesNotMatch(c.err.join('\n'), /disableClaudeAiConnectors/);
});

test('tabela padrão: versão anterior ao sistema de plugins avisa sobre enabledPlugins e a sessão segue', async () => {
  const sb = sandbox();
  const c = capture();
  const r = await session(sb.cwd, {
    profile: 'blueprint', home: sb.home, env: sb.env, log: c.log, claudeVersion: '2.0.11',
    spawn: () => fakeChild(),
  });
  assert.equal(r.ok, true);
  assert.match(c.err.join('\n'), /enabledPlugins/);
});

test('Windows --dry-run: claude.cmd vira aviso e a prévia segue', async () => {
  const sb = sandbox({ withClaude: false });
  fs.writeFileSync(path.join(sb.bin, 'claude.cmd'), '@echo off\n', { mode: 0o755 });
  const c = capture();
  const r = await session(sb.cwd, {
    profile: 'blueprint', dryRun: true, home: sb.home, env: sb.env, log: c.log, platform: 'win32', claudeVersion: null,
  });
  assert.equal(r.ok, true);
  assert.match(c.err.join('\n'), /\.cmd\/\.bat.*EINVAL/);
});

test('versão recente ou desconhecida: nenhum aviso de setting', async () => {
  for (const claudeVersion of ['99.0.0', null]) {
    const sb = sandbox();
    const c = capture();
    await session(sb.cwd, {
      profile: 'blueprint', home: sb.home, env: sb.env, log: c.log, claudeVersion,
      spawn: () => fakeChild(),
    });
    assert.doesNotMatch(c.err.join('\n'), /does not recognize/);
  }
});

test('Windows: claude.cmd no PATH falha com mensagem clara e sem spawn', async () => {
  const sb = sandbox({ withClaude: false });
  fs.writeFileSync(path.join(sb.bin, 'claude.cmd'), '@echo off\n', { mode: 0o755 });
  const c = capture();
  const prev = process.exitCode;
  let spawned = 0;
  const r = await session(sb.cwd, {
    profile: 'blueprint', home: sb.home, env: sb.env, log: c.log, platform: 'win32', claudeVersion: null,
    spawn: () => (spawned++, fakeChild()),
  });
  process.exitCode = prev;
  assert.equal(r.exitCode, 1);
  assert.equal(spawned, 0);
  assert.match(c.err.join('\n'), /\.cmd\/\.bat.*EINVAL.*claude\.exe/);
});

test('Linux/macOS: claude.cmd continua ignorado e o claude comum roda', async () => {
  const sb = sandbox();
  fs.writeFileSync(path.join(sb.bin, 'claude.cmd'), '', { mode: 0o755 });
  const c = capture();
  const calls = [];
  await session(sb.cwd, {
    profile: 'blueprint', home: sb.home, env: sb.env, log: c.log, platform: 'linux', claudeVersion: null,
    spawn: (cmd) => (calls.push(cmd), fakeChild()),
  });
  assert.deepEqual(calls, [sb.claude]);
});
