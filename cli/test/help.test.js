'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const binPath = path.join(__dirname, '..', 'bin', 'vetor.js');

test('vetor --help lista os comandos disponíveis', () => {
  const output = execFileSync(process.execPath, [binPath, '--help'], { encoding: 'utf8' });
  assert.match(output, /install/);
  assert.match(output, /update/);
  assert.match(output, /status/);
  assert.match(output, /doctor/);
  assert.match(output, /uninstall/);
});

test('vetor sem argumentos também lista os comandos', () => {
  const output = execFileSync(process.execPath, [binPath], { encoding: 'utf8' });
  assert.match(output, /install/);
  assert.match(output, /update/);
  assert.match(output, /status/);
  assert.match(output, /doctor/);
  assert.match(output, /uninstall/);
});

test('vetor --help lista as opções globais incluindo --version e -v', () => {
  const output = execFileSync(process.execPath, [binPath, '--help'], { encoding: 'utf8' });
  assert.match(output, /--version/);
  assert.match(output, /-v/);
});

// Issue #753: the help text added by #710/#716 follows the English-only policy.
test('vetor context --help and vetor session --help describe the commands in English', () => {
  const context = execFileSync(process.execPath, [binPath, 'context', '--help'], { encoding: 'utf8' });
  assert.match(context, /Measures the session's fixed context per source and recommends a profile/);
  assert.match(context, /--json\s+Prints the result as JSON/);

  const session = execFileSync(process.execPath, [binPath, 'session', '--help'], { encoding: 'utf8' });
  assert.match(session, /Starts Claude Code with only what the profile allows/);
  assert.match(session, /--profile\s+Context profile/);
  assert.match(session, /--keep-plugin\s+Keeps a plugin for this session only/);
  assert.match(session, /--dry-run\s+Shows the command and the files without running them/);
  assert.doesNotMatch(context + session, /Mede|Emite|Abre o Claude|Perfil de contexto|Mantém|Mostra o comando/);
});

