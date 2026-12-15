import { assertEquals } from "@std/assert";
import { detectRuntimes } from "../detect-delegation.ts";

Deno.test("detectRuntimes: reports only binaries the resolver finds, in fixed order", () => {
  const found = new Set(["kiro-cli", "codex", "agy", "copilot"]);
  assertEquals(detectRuntimes((n) => found.has(n) ? `/bin/${n}` : undefined), [
    "agy",
    "codex",
    "copilot",
    "kiro-cli",
  ]);
  assertEquals(detectRuntimes(() => undefined), []);
});
