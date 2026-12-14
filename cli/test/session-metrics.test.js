'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('node:child_process');

const { session } = require('../lib/commands/session.js');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'vetor-session-metrics-'));
}

function sandbox() {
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
  fs.writeFileSync(claude, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  return { home, cwd, bin, claude, env: { PATH: bin } };
}

function hashAll(files) {
  const h = crypto.createHash('sha256');
  for (const f of files) h.update(`${f}\0${fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''}\0`);
  return h.digest('hex');
}

function fakeChild() {
  const ee = new EventEmitter();
  ee.kill = () => {};
  setImmediate(() => ee.emit('exit', 0, null));
  return ee;
}

function capture() {
  const out = [];
  const err = [];
  return { out, err, log: (s, level) => (level === 'error' ? err : out).push(s) };
}

test('--print-alias: the alias, run in a shell, launches the same configuration as --dry-run', async () => {
  const sb = sandbox();
  const dump = path.join(tmp(), 'dump.json');
  fs.writeFileSync(
    sb.claude,
    `#!/bin/sh\n"${process.execPath}" -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({args: process.argv.slice(2), env: process.env.ENABLE_CLAUDEAI_MCP_SERVERS ?? null}))' "${dump}" "$@"\n`,
    { mode: 0o755 },
  );
  for (const profile of ['blueprint', 'dev']) {
    const dry = await session(sb.cwd, { profile, dryRun: true, home: sb.home, env: sb.env, log: capture().log });
    const c = capture();
    const r = await session(sb.cwd, {
      profile,
      printAlias: true,
      home: sb.home,
      env: sb.env,
      log: c.log,
      spawn: () => assert.fail('must not launch'),
    });
    assert.equal(r.ok, true);
    assert.match(c.out.join('\n'), new RegExp(`^alias vetor-${profile}='`, 'm'));
    const ran = spawnSync('sh', ['-c', r.alias], { env: { PATH: `${sb.bin}:/usr/bin:/bin` } });
    assert.equal(ran.status, 0, String(ran.stderr));
    const got = JSON.parse(fs.readFileSync(dump, 'utf8'));
    const val = (flag) => JSON.parse(got.args[got.args.indexOf(flag) + 1]);
    assert.deepEqual(val('--settings'), dry.settings);
    // --dry-run masks env/headers values (display only); mask the real ones the same way.
    const mcp = val('--mcp-config');
    for (const def of Object.values(mcp.mcpServers)) {
      for (const k of ['env', 'headers']) if (def[k]) def[k] = Object.fromEntries(Object.keys(def[k]).map((x) => [x, '***']));
    }
    assert.deepEqual(mcp, dry.mcp);
    assert.ok(got.args.includes('--strict-mcp-config'));
    assert.equal(got.env, 'false', 'connectors off through the environment, as in the launcher');
  }
});

test('--print-alias prints the equivalent environment variables and touches no file', async () => {
  const sb = sandbox();
  const files = [path.join(sb.cwd, '.claude', 'settings.json'), path.join(sb.home, '.claude.json')];
  const before = hashAll(files);
  const c = capture();
  await session(sb.cwd, { profile: 'blueprint', printAlias: true, home: sb.home, env: sb.env, log: c.log });
  assert.match(c.out.join('\n'), /^export ENABLE_CLAUDEAI_MCP_SERVERS=false$/m);
  assert.equal(hashAll(files), before);
});

test('a finished session records its metrics with the profile name and the transcript path of its session id', async () => {
  const sb = sandbox();
  const recorded = [];
  let args;
  await session(sb.cwd, {
    profile: 'blueprint',
    home: sb.home,
    env: sb.env,
    log: capture().log,
    spawn: (cmd, a) => ((args = a), fakeChild()),
    recordMetrics: (r) => recorded.push(r),
  });
  const id = args[args.indexOf('--session-id') + 1];
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].profile, 'blueprint');
  assert.equal(
    recorded[0].transcript,
    path.join(sb.home, '.claude', 'projects', sb.cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`),
  );
});

test('resuming a session does not generate a session id', async () => {
  const sb = sandbox();
  let args;
  const recorded = [];
  const r = await session(sb.cwd, {
    profile: 'blueprint',
    home: sb.home,
    env: sb.env,
    log: capture().log,
    passthrough: ['--resume', 'abc'],
    spawn: (cmd, a) => ((args = a), fakeChild()),
    recordMetrics: (x) => recorded.push(x),
  });
  assert.equal(args.includes('--session-id'), false);
  assert.equal(recorded[0].transcript, null);
  assert.equal(r.ok, true);
});
