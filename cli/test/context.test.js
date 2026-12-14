'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { parseContextResult, parseTokens, staticEstimate } = require('../lib/context/parse.js');
const { loadProfile, listProfiles, BUILTIN_PROFILES, profileSettings, validateProfile, installedPlugins, enabledPlugins } = require('../lib/context/profiles.js');
const { runProbe } = require('../lib/context/probe.js');
const { context } = require('../lib/commands/context.js');

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'context-result.json'), 'utf8'));

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'vetor-ctx-'));
}

test('parseTokens entende sufixo k e inteiros', () => {
  assert.equal(parseTokens('3.2k'), 3200);
  assert.equal(parseTokens('10k'), 10000);
  assert.equal(parseTokens('8'), 8);
  assert.equal(parseTokens('abc'), null);
});

test('parseContextResult le o JSON gravado de /context', () => {
  const r = parseContextResult(fixture);
  assert.equal(r.ok, true);
  assert.equal(r.total, 16800);
  const cat = Object.fromEntries(r.categories.map((c) => [c.name, c.tokens]));
  assert.equal(cat['System tools'], 8700);
  assert.equal(cat['MCP server instructions'], 3300);
  assert.equal(cat.Skills, 10000);
  assert.equal(r.mcpByServer['claude.ai Slack'], 400);
  assert.equal(r.skillsByOrigin.Plugin, 220);
  assert.equal(r.skillsByOrigin.User, 50);
});

test('parseContextResult rejeita custo/turnos diferentes de zero e tabela desconhecida', () => {
  assert.equal(parseContextResult({ ...fixture, num_turns: 1 }).ok, false);
  assert.equal(parseContextResult({ ...fixture, total_cost_usd: 0.02 }).ok, false);
  assert.equal(parseContextResult({ ...fixture, result: 'nada util' }).ok, false);
  assert.equal(parseContextResult(null).ok, false);
});

test('staticEstimate usa caracteres / 4 sobre CLAUDE.md', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), 'a'.repeat(400));
  const r = staticEstimate({ cwd: dir, home: tmp() });
  assert.equal(r.static, true);
  const mem = r.categories.find((c) => c.name === 'Memory files');
  assert.equal(mem.tokens, 100);
  assert.equal(r.total, 100);
});

test('perfis embutidos: blueprint, dev e full', () => {
  assert.deepEqual(Object.keys(BUILTIN_PROFILES).sort(), ['blueprint', 'dev', 'full']);
  const s = profileSettings(BUILTIN_PROFILES.blueprint);
  assert.equal(s.disableClaudeAiConnectors, true);
  assert.equal(s.syncClaudeAiSkills, false);
  assert.equal(s.disableBundledSkills, true);
  assert.deepEqual(profileSettings(BUILTIN_PROFILES.full), {});
});

test('perfil de projeto tem precedencia sobre usuario e embutido', () => {
  const cwd = tmp();
  const home = tmp();
  fs.mkdirSync(path.join(cwd, '.claude/vetor/profiles'), { recursive: true });
  fs.mkdirSync(path.join(home, '.config/vetor/profiles'), { recursive: true });
  fs.writeFileSync(path.join(home, '.config/vetor/profiles/dev.json'), JSON.stringify({ name: 'dev', plugins: ['user@x'] }));
  assert.deepEqual(loadProfile('dev', { cwd, home }).plugins, ['user@x']);
  fs.writeFileSync(path.join(cwd, '.claude/vetor/profiles/dev.json'), JSON.stringify({ name: 'dev', plugins: ['proj@x'] }));
  assert.deepEqual(loadProfile('dev', { cwd, home }).plugins, ['proj@x']);
  assert.equal(loadProfile('blueprint', { cwd, home }).name, 'blueprint');
  assert.equal(loadProfile('nope', { cwd, home }), null);
  assert.ok(listProfiles({ cwd, home }).includes('blueprint'));
});

test('perfil com servidor ou plugin inexistente gera aviso, nao erro', () => {
  const warnings = validateProfile(
    { name: 'x', mcpServers: ['ghost'], plugins: ['ghostplugin@m', 'vetor@vetor'] },
    { servers: ['real'], plugins: ['vetor@vetor'] },
  );
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /ghost/);
  assert.match(warnings[1], /ghostplugin@m/);
});

test('runProbe exporta VETOR_CONTEXT_PROBE=1 em todo claude -p', () => {
  const calls = [];
  const spawn = (cmd, args, opts) => {
    calls.push({ cmd, args, env: opts.env });
    return { status: 0, stdout: JSON.stringify(fixture), stderr: '' };
  };
  const r = runProbe({ cwd: tmp(), spawn, env: { PATH: '/x' }, profile: BUILTIN_PROFILES.blueprint });
  assert.equal(r.ok, true);
  assert.equal(calls[0].cmd, 'claude');
  assert.ok(calls[0].args.includes('--strict-mcp-config'));
  assert.ok(calls[0].args.includes('-p'));
  for (const c of calls) assert.equal(c.env.VETOR_CONTEXT_PROBE, '1');
});

test('context --json mede, calcula removivel, recomenda, cacheia e nao altera configs', async () => {
  const cwd = tmp();
  const home = tmp();
  fs.writeFileSync(path.join(home, '.claude.json'), '{"mcpServers":{}}');
  const before = fs.readFileSync(path.join(home, '.claude.json'), 'utf8');
  const floor = {
    ...fixture,
    result: fixture.result
      .replace('16.8k / 200k', '12k / 200k')
      .replace('| MCP server instructions | 3.3k', '| MCP server instructions | 0.1k'),
  };
  const envs = [];
  const spawn = (cmd, args, opts) => {
    envs.push(opts.env);
    if (args.includes('--version')) return { status: 0, stdout: '2.1.0 (Claude Code)\n', stderr: '' };
    const lean = args.includes('--settings');
    return { status: 0, stdout: JSON.stringify(lean ? floor : fixture), stderr: '' };
  };
  const out = [];
  await context(cwd, { json: true, spawn, home, env: {}, log: (s) => out.push(s) });
  const data = JSON.parse(out.join('\n'));
  assert.equal(data.total, 16800);
  assert.equal(data.floor, 12000);
  assert.equal(data.removable, 4800);
  assert.equal(data.recommendedProfile, 'blueprint');
  assert.equal(data.static, false);
  assert.match(data.warnings.join(' '), /deferred tool names/);
  for (const e of envs) assert.equal(e.VETOR_CONTEXT_PROBE, '1');
  const cache = JSON.parse(fs.readFileSync(path.join(cwd, '.claude/vetor/cache/context.json'), 'utf8'));
  assert.equal(cache.claudeVersion, '2.1.0 (Claude Code)');
  assert.ok(cache.configHash);
  assert.equal(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'), before);
});

test('context cai para estimativa estatica e avisa no cabecalho', async () => {
  const cwd = tmp();
  fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), 'a'.repeat(800));
  const spawn = () => ({ status: 1, stdout: '', stderr: 'boom' });
  const out = [];
  await context(cwd, { spawn, home: tmp(), env: {}, log: (s) => out.push(s) });
  const text = out.join('\n');
  assert.match(text, /static estimate/i);
  assert.match(text, /deferred tool names/);
  assert.match(text, /Recommended profile/);
});

test('parseTokens nao troca "1,234" por 1.234', () => {
  assert.equal(parseTokens('1,234'), 1234);
  assert.equal(parseTokens('1,5k'), 1500);
});

test('profileSettings desliga plugins instalados fora do perfil (inclui @synced)', () => {
  const installed = ['vetor@vetor', 'other@m', 'slack@synced'];
  const s = profileSettings(BUILTIN_PROFILES.blueprint, { installed });
  assert.deepEqual(s.enabledPlugins, { 'other@m': false, 'slack@synced': false });
  assert.equal(profileSettings(BUILTIN_PROFILES.full, { installed }).enabledPlugins, undefined);
});

test('runProbe com perfil grava enabledPlugins no settings temporario sem tocar configs do usuario', () => {
  const home = tmp();
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const userSettings = path.join(home, '.claude', 'settings.json');
  fs.writeFileSync(userSettings, JSON.stringify({ enabledPlugins: { 'vetor@vetor': true, 'x@m': true } }));
  const before = fs.readFileSync(userSettings, 'utf8');
  let written;
  const spawn = (cmd, args) => {
    written = JSON.parse(fs.readFileSync(args[args.indexOf('--settings') + 1], 'utf8'));
    return { status: 0, stdout: JSON.stringify(fixture), stderr: '' };
  };
  runProbe({ cwd: tmp(), home, spawn, env: {}, profile: BUILTIN_PROFILES.blueprint });
  assert.deepEqual(written.enabledPlugins, { 'x@m': false });
  assert.equal(fs.readFileSync(userSettings, 'utf8'), before);
});

test('context mostra tabela por fonte, separa Messages e calcula removivel por fonte', async () => {
  const cwd = tmp();
  const floor = {
    ...fixture,
    result: fixture.result
      .replace('16.8k / 200k', '12k / 200k')
      .replace('| mcp__claude_ai_Slack__send | claude.ai Slack | 0.4k |\n', ''),
  };
  const spawn = (cmd, args) => {
    if (args.includes('--version')) return { status: 0, stdout: '2.1.0\n', stderr: '' };
    return { status: 0, stdout: JSON.stringify(args.includes('--settings') ? floor : fixture), stderr: '' };
  };
  const out = [];
  await context(cwd, { json: true, spawn, home: tmp(), env: {}, log: (s) => out.push(s) });
  const data = JSON.parse(out.join('\n'));
  const by = Object.fromEntries(data.sources.map((s) => [`${s.kind}:${s.name}`, s]));
  assert.equal(by['connector:claude.ai Slack'].tokens, 400);
  assert.equal(by['connector:claude.ai Slack'].removable, 400);
  assert.equal(by['plugin:plugin:vetor:context7'].tokens, 300);
  assert.equal(by['plugin:plugin:vetor:context7'].removable, 0);
  assert.equal(by['plugin:skills: Plugin'].tokens, 220);
  assert.equal(by['skill:skills: User'].tokens, 50);
  assert.equal(by['memory:Memory files'].tokens, 1200);
  assert.ok(!data.sources.some((s) => /messages|autocompact/i.test(s.name)));
  assert.ok(data.excluded.some((c) => /messages/i.test(c.name)));
  const text = [];
  await context(cwd, { spawn, home: tmp(), env: {}, log: (s) => text.push(s) });
  assert.match(text.join('\n'), /connector\s+claude\.ai Slack/);
});

test('perfis embutidos nao geram aviso de plugin ausente; perfil de usuario gera', async () => {
  const cwd = tmp();
  fs.mkdirSync(path.join(cwd, '.claude/vetor/profiles'), { recursive: true });
  fs.writeFileSync(path.join(cwd, '.claude/vetor/profiles/mine.json'), JSON.stringify({ plugins: ['ghost@m'] }));
  fs.writeFileSync(path.join(cwd, '.claude/vetor/profiles/broken.json'), '{nope');
  const spawn = () => ({ status: 0, stdout: JSON.stringify(fixture), stderr: '' });
  const out = [];
  const data = await context(cwd, { json: true, spawn, home: tmp(), env: {}, log: (s) => out.push(s) });
  const w = data.warnings.join('\n');
  assert.doesNotMatch(w, /vetor@vetor|context7@|chrome-devtools-mcp@/);
  assert.match(w, /ghost@m/);
  assert.match(w, /broken/);
});

test('falha ao gravar o cache nao derruba o comando', async () => {
  const cwd = tmp();
  fs.writeFileSync(path.join(cwd, '.claude'), 'arquivo, nao diretorio');
  const spawn = () => ({ status: 0, stdout: JSON.stringify(fixture), stderr: '' });
  const out = [];
  const data = await context(cwd, { json: true, spawn, home: tmp(), env: {}, log: (s) => out.push(s) });
  assert.match(data.warnings.join(' '), /cache/i);
});

const realFixture = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'fixtures', 'context-result-real.json'), 'utf8'),
);

test('parseTokens aceita o prefixo "~" da saida real', () => {
  assert.equal(parseTokens('~80'), 80);
});

test('parseContextResult le uma saida real gravada do /context (anonimizada, claude 2.1.341)', () => {
  const r = parseContextResult(realFixture);
  assert.equal(r.ok, true);
  assert.equal(r.total, 16800);
  const cat = Object.fromEntries(r.categories.map((c) => [c.name, c.tokens]));
  assert.equal(cat['MCP tools (deferred)'], 147100);
  assert.equal(cat['MCP server instructions'], 3300);
  assert.ok(r.mcpByServer.claude_ai_ServiceA > 0);
  assert.ok(r.mcpByServer['plugin_chrome-devtools-mcp_chrome-devtools'] > 0);
  assert.equal(r.skillsByOrigin['Plugin (chrome-devtools-mcp)'], 670);
});

test('installedPlugins inclui enabledPlugins de settings.json e settings.local.json do projeto', () => {
  const cwd = tmp();
  const home = tmp();
  fs.mkdirSync(path.join(cwd, '.claude'));
  fs.writeFileSync(path.join(cwd, '.claude/settings.json'), JSON.stringify({ enabledPlugins: { 'a@x': true } }));
  fs.writeFileSync(path.join(cwd, '.claude/settings.local.json'), JSON.stringify({ enabledPlugins: { 'b@x': true } }));
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude/settings.json'), JSON.stringify({ enabledPlugins: { 'u@x': true } }));
  assert.deepEqual(installedPlugins({ home, cwd }).sort(), ['a@x', 'b@x', 'u@x']);
  assert.deepEqual(installedPlugins({ home }), ['u@x']);
});

test('cache de context e reaproveitado e invalidado quando configHash ou versao do claude mudam', async () => {
  const cwd = tmp();
  const home = tmp();
  const calls = { n: 0 };
  const spawnFor = (version) => (cmd, args) => {
    if (args.includes('--version')) return { status: 0, stdout: `${version} (Claude Code)\n`, stderr: '' };
    calls.n++;
    return { status: 0, stdout: JSON.stringify(fixture), stderr: '' };
  };
  const run = (version) => context(cwd, { json: true, spawn: spawnFor(version), home, env: {}, log: () => {} });
  await run('2.1.0');
  const first = calls.n;
  assert.ok(first > 0);
  await run('2.1.0');
  assert.equal(calls.n, first, 'mesmo hash e versao: nao mede de novo');
  await run('2.2.0');
  assert.equal(calls.n, first * 2, 'versao mudou: mede de novo');
  const after = calls.n;
  fs.writeFileSync(path.join(cwd, '.claude/settings.json'), '{"enabledPlugins":{"z@x":true}}');
  await run('2.2.0');
  assert.equal(calls.n, after + first, 'configHash mudou: mede de novo');
});

test('context with the real output separates loaded from deferred tokens, and removable sums only the loaded part', async () => {
  const spawn = (cmd, args) => {
    if (args.includes('--version')) return { status: 0, stdout: '2.1.341\n', stderr: '' };
    return { status: 0, stdout: JSON.stringify(realFixture), stderr: '' };
  };
  const out = [];
  const data = await context(tmp(), { json: true, spawn, home: tmp(), env: {}, log: (s) => out.push(s) });
  const by = Object.fromEntries([...data.sources, ...data.categories].map((s) => [s.name, s]));
  assert.equal(by.claude_ai_ServiceB.tokens, 0);
  assert.equal(by.claude_ai_ServiceB.deferred, 29626);
  assert.equal(by.claude_ai_ServiceB.removable, 0);
  assert.equal(by['MCP tools'], undefined, 'loaded MCP tools are inside the per-server table; not counted twice');
  assert.equal(by['MCP server instructions'].tokens, 3300);
  assert.equal(by['System tools'].deferred, 15400);
  assert.ok(!data.categories.some((c) => /deferred/i.test(c.name)));
  assert.equal(data.total, 16800);
  // The category is authoritative: 147.1k (MCP tools) + 15.4k (System tools); the table covers only part.
  assert.equal(by['MCP tools (deferred, not itemized)'].deferred, 147100 - 48670);
  assert.equal(data.deferred, 147100 + 15400);
  assert.equal(data.removable, 0);
  assert.equal([...data.sources, ...data.categories].reduce((a, r) => a + r.removable, 0), data.removable);
  for (const r of [...data.sources, ...data.categories]) assert.equal(typeof r.deferred, 'number');

  const text = [];
  await context(tmp(), { spawn, home: tmp(), env: {}, log: (s) => text.push(s) });
  const joined = text.join('\n');
  assert.match(joined, /Tokens\s+Deferred\s+Removable/);
  assert.match(joined, /connector\s+claude_ai_ServiceB\s+0\s+29626\s+0/);
  assert.match(joined, /Deferred: 162500 tokens load only on demand/);
  assert.match(joined, /does not separate loaded from deferred/);
});

test('blueprint e dev declaram quais servidores MCP dos plugins mantidos preservam', () => {
  assert.deepEqual(BUILTIN_PROFILES.blueprint.pluginMcpServers, []);
  assert.deepEqual(BUILTIN_PROFILES.dev.pluginMcpServers, ['context7', 'chrome-devtools']);
});

test('enabledPlugins: projeto sobrescreve usuario e so conta true', () => {
  const cwd = tmp();
  const home = tmp();
  fs.mkdirSync(path.join(cwd, '.claude'));
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude/settings.json'), JSON.stringify({ enabledPlugins: { 'a@x': true, 'b@x': true, 'c@x': false } }));
  fs.writeFileSync(path.join(cwd, '.claude/settings.local.json'), JSON.stringify({ enabledPlugins: { 'b@x': false, 'd@x': true } }));
  assert.deepEqual(enabledPlugins({ home, cwd }).sort(), ['a@x', 'd@x']);
});
