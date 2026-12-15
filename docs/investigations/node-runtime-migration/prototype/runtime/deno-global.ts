// Prototype for issue #692, suite experiment only: preloaded with `node --import`, it exposes
// runtime.ts as `globalThis.Deno` so production code that has not been through the API codemod
// still runs, and it retargets the `deno run`/`deno eval` children that tests spawn to Node.
// A real migration would not ship this file: the API codemod removes every `Deno.*` call site.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import * as rt from "./runtime.ts";
import { test } from "./testing.ts";

const SELF = import.meta.url;

function skipFlags(rest: string[]): number {
  let i = 0;
  while (i < rest.length && rest[i].startsWith("-")) i++;
  return i;
}

const toPath = (value: string) => value.startsWith("file:") ? fileURLToPath(value) : value;

rt.commandHooks.rewrite = (cmd, args) => {
  if (cmd !== "deno" && cmd !== process.execPath) return [cmd, args];
  const [sub, ...rest] = args;
  const i = skipFlags(rest);
  if (sub === "run" && i < rest.length) {
    return [process.execPath, ["--import", SELF, toPath(rest[i]), ...rest.slice(i + 1)]];
  }
  if (sub === "eval" && i < rest.length) {
    // `deno eval --ext=ts <code> ...args`: Node's -e shifts process.argv, so run a temp file.
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vetor-eval-")), "eval.ts");
    fs.writeFileSync(file, rest[i]);
    return [process.execPath, ["--import", SELF, file, ...rest.slice(i + 1)]];
  }
  return [cmd, args];
};

Object.defineProperty(globalThis, "Deno", {
  value: { ...rt, test, version: { deno: "node-shim", v8: process.versions.v8 } },
  configurable: true,
});
