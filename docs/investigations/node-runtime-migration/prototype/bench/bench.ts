// Prototype for issue #692: cold start per hook call, Deno vs Node routes.
//
//   node bench.ts <variants.json> <payload.json> <cwd> [runs=40]
//
// variants.json: [{ "name": "...", "cmd": "deno", "args": [...], "env": {...} }, ...]
// Every variant receives the same payload on stdin from the same cwd, as the harness would
// send it. Runs are interleaved round-robin (after 3 warm-up rounds) so drift on the host hits
// every variant alike. Prints median, p90 and mean wall time per call in milliseconds.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import process from "node:process";

interface Variant {
  name: string;
  cmd: string;
  args: string[];
  env?: Record<string, string>;
}

const [variantsFile, payloadFile, cwd, runsArg] = process.argv.slice(2);
const variants: Variant[] = JSON.parse(fs.readFileSync(variantsFile, "utf8"));
const payload = fs.readFileSync(payloadFile, "utf8");
const runs = Number(runsArg ?? 40);
const samples = new Map<string, number[]>(variants.map((v) => [v.name, []]));

function once(v: Variant): number {
  const start = performance.now();
  const r = spawnSync(v.cmd, v.args, { cwd, input: payload, env: { ...process.env, ...v.env } });
  const ms = performance.now() - start;
  if (r.status !== 0 && r.status !== 2) {
    throw new Error(`${v.name} exited ${r.status}: ${r.stderr?.toString().slice(0, 400)}`);
  }
  return ms;
}

for (let round = 0; round < runs + 3; round++) {
  for (const v of variants) {
    const ms = once(v);
    if (round >= 3) samples.get(v.name)!.push(ms);
  }
}

const pct = (xs: number[], q: number) => xs[Math.min(xs.length - 1, Math.floor(q * xs.length))];
console.info(`runs=${runs}\tvariant\tmedian_ms\tp90_ms\tmean_ms`);
for (const v of variants) {
  const xs = samples.get(v.name)!.sort((a, b) => a - b);
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  console.info(`\t${v.name}\t${pct(xs, 0.5).toFixed(1)}\t${pct(xs, 0.9).toFixed(1)}\t${mean.toFixed(1)}`);
}
