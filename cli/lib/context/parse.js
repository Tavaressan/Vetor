'use strict';

const fs = require('node:fs');
const path = require('node:path');

/** "3.2k" -> 3200, "8" -> 8; null se não reconhecido. */
function parseTokens(text) {
  const m = /^\s*~?\s*([\d.,]+)\s*([kKmM]?)\s*$/.exec(String(text));
  if (!m) return null;
  const raw = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(m[1]) ? m[1].replace(/,/g, '') : m[1].replace(',', '.');
  const n = Number.parseFloat(raw);
  if (Number.isNaN(n)) return null;
  const mult = { '': 1, k: 1000, m: 1000000 }[m[2].toLowerCase()];
  return Math.round(n * mult);
}

function tableRows(lines, startIdx) {
  const rows = [];
  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('|')) {
      if (rows.length > 0) break;
      continue;
    }
    const cells = line.slice(1, line.endsWith('|') ? -1 : undefined).split('|').map((c) => c.trim());
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    rows.push(cells);
  }
  return rows.slice(1); // descarta o cabeçalho
}

function sectionRows(lines, headingRe) {
  const idx = lines.findIndex((l) => headingRe.test(l));
  return idx === -1 ? [] : tableRows(lines, idx + 1);
}

/**
 * Lê o JSON de `claude -p "/context" --output-format json`. Só aceita se `num_turns` e
 * `total_cost_usd` forem 0 e a tabela de categorias for reconhecida; senão `{ ok: false, reason }`.
 */
function parseContextResult(json) {
  if (!json || typeof json !== 'object') return { ok: false, reason: 'resposta vazia' };
  if (json.num_turns !== 0) return { ok: false, reason: `num_turns=${json.num_turns}` };
  if (json.total_cost_usd !== 0) return { ok: false, reason: `total_cost_usd=${json.total_cost_usd}` };
  if (typeof json.result !== 'string') return { ok: false, reason: 'campo result ausente' };

  const lines = json.result.split('\n');
  const categories = [];
  for (const [name, tokens] of sectionRows(lines, /^#+\s*Estimated usage by category/i)) {
    const t = parseTokens(tokens);
    if (t !== null) categories.push({ name, tokens: t });
  }
  if (categories.length === 0) return { ok: false, reason: 'tabela de categorias não reconhecida' };

  const mcpByServer = {};
  for (const [, server, tokens] of sectionRows(lines, /^#+\s*MCP Tools/i)) {
    const t = parseTokens(tokens);
    if (t !== null) mcpByServer[server] = (mcpByServer[server] ?? 0) + t;
  }
  const skillsByOrigin = {};
  for (const [, source, tokens] of sectionRows(lines, /^#+\s*Skills/i)) {
    const t = parseTokens(tokens);
    if (t !== null) skillsByOrigin[source] = (skillsByOrigin[source] ?? 0) + t;
  }

  const totalMatch = /\*\*Tokens:\*\*\s*([\d.,]+k?)/i.exec(json.result);
  const total = (totalMatch && parseTokens(totalMatch[1])) ?? null;
  const ignored = /^(free space|messages|autocompact buffer)/i;
  const sum = categories.filter((c) => !ignored.test(c.name)).reduce((a, c) => a + c.tokens, 0);
  return {
    ok: true,
    static: false,
    total: total ?? sum,
    categories: categories.filter((c) => !/^free space/i.test(c.name)),
    mcpByServer,
    // Com ferramentas MCP adiadas, a tabela por servidor lista schemas que não vão a cada turno.
    mcpDeferred: categories.some((c) => /^mcp tools \(deferred\)/i.test(c.name)),
    skillsByOrigin,
  };
}

function readIfExists(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** Estimativa estática (caracteres / 4, como skill-budget.ts) quando a medição real falha. */
function staticEstimate({ cwd, home }) {
  const est = (text) => Math.ceil(text.length / 4);
  const memory = [path.join(cwd, 'CLAUDE.md'), path.join(home, '.claude', 'CLAUDE.md')]
    .map(readIfExists)
    .reduce((a, t) => a + est(t), 0);
  const mcp = [path.join(cwd, '.mcp.json')].map(readIfExists).reduce((a, t) => a + est(t), 0);
  const categories = [
    { name: 'Memory files', tokens: memory },
    { name: 'MCP tools', tokens: mcp },
  ].filter((c) => c.tokens > 0);
  return {
    ok: true,
    static: true,
    total: categories.reduce((a, c) => a + c.tokens, 0),
    categories,
    mcpByServer: {},
    skillsByOrigin: {},
  };
}

module.exports = { parseTokens, parseContextResult, staticEstimate, readIfExists };
