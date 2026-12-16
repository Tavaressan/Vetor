import { assertEquals, assertRejects } from "@std/assert";
import { assess, disableConnectors, keyState, parseReport } from "../connectors-off.ts";

const report = (removables: number[], limit = 3000) => ({
  limit,
  sources: [
    ...removables.map((removable) => ({ kind: "connector", removable })),
    { kind: "mcp", removable: 9999 },
  ],
});

Deno.test("assess: not applicable with no connectors or a cost below the limit", () => {
  assertEquals(assess(report([]), "absent").state, "not applicable");
  assertEquals(assess(report([1000, 1999]), "absent").state, "not applicable");
});

Deno.test("assess: offers at or above the limit, ignoring non-connector sources", () => {
  const r = assess(report([2000, 1000]), "absent");
  assertEquals(r.state, "offer");
  assertEquals(r.tokens, 3000);
});

Deno.test("assess: an existing key with any value is already configured", () => {
  assertEquals(assess(report([5000]), "present").state, "already configured");
});

Deno.test("disableConnectors: adds only the key and keeps the rest of settings.local.json", async () => {
  const dir = await Deno.makeTempDir();
  await Deno.mkdir(`${dir}/.claude`);
  const local = `${dir}/.claude/settings.local.json`;
  const shared = `${dir}/.claude/settings.json`;
  await Deno.writeTextFile(local, JSON.stringify({ permissions: { allow: ["Bash(ls)"] } }));
  await Deno.writeTextFile(shared, '{"a":1}');
  assertEquals(await disableConnectors(dir), "written");
  assertEquals(JSON.parse(await Deno.readTextFile(local)), {
    permissions: { allow: ["Bash(ls)"] },
    disableClaudeAiConnectors: true,
  });
  assertEquals(await Deno.readTextFile(shared), '{"a":1}');
});

Deno.test("disableConnectors: creates settings.local.json, never settings.json", async () => {
  const dir = await Deno.makeTempDir();
  assertEquals(await disableConnectors(dir), "written");
  assertEquals(JSON.parse(await Deno.readTextFile(`${dir}/.claude/settings.local.json`)), {
    disableClaudeAiConnectors: true,
  });
  await assertRejects(() => Deno.stat(`${dir}/.claude/settings.json`));
});

Deno.test("disableConnectors: an existing key with any value changes nothing", async () => {
  const dir = await Deno.makeTempDir();
  await Deno.mkdir(`${dir}/.claude`);
  const local = `${dir}/.claude/settings.local.json`;
  const text = '{"disableClaudeAiConnectors": false}';
  await Deno.writeTextFile(local, text);
  assertEquals(await disableConnectors(dir), "already configured");
  assertEquals(await Deno.readTextFile(local), text);
});

Deno.test("disableConnectors: an unreadable settings.local.json is left untouched", async () => {
  const dir = await Deno.makeTempDir();
  await Deno.mkdir(`${dir}/.claude`);
  const local = `${dir}/.claude/settings.local.json`;
  await Deno.writeTextFile(local, "{ not json");
  assertEquals(await disableConnectors(dir), "invalid");
  assertEquals(await Deno.readTextFile(local), "{ not json");
});

for (const text of ["[1]", "null", '"x"', "7", "{ // jsonc\n}"]) {
  Deno.test(`disableConnectors: root ${JSON.stringify(text)} is invalid and left untouched`, async () => {
    const dir = await Deno.makeTempDir();
    await Deno.mkdir(`${dir}/.claude`);
    const local = `${dir}/.claude/settings.local.json`;
    await Deno.writeTextFile(local, text);
    assertEquals(await keyState(dir), "invalid");
    assertEquals(await disableConnectors(dir), "invalid");
    assertEquals(await Deno.readTextFile(local), text);
  });
}

Deno.test("disableConnectors: an empty file is invalid and left untouched", async () => {
  const dir = await Deno.makeTempDir();
  await Deno.mkdir(`${dir}/.claude`);
  await Deno.writeTextFile(`${dir}/.claude/settings.local.json`, "");
  assertEquals(await disableConnectors(dir), "invalid");
  assertEquals(await Deno.readTextFile(`${dir}/.claude/settings.local.json`), "");
});

Deno.test("assess: invalid settings gets its own state", () => {
  assertEquals(assess(report([5000]), "invalid").state, "invalid");
});

Deno.test("assess: a malformed report is not applicable instead of throwing", () => {
  assertEquals(assess(undefined, "absent").state, "not applicable");
  assertEquals(assess({ limit: "3000", sources: [] }, "absent").state, "not applicable");
  assertEquals(assess({ limit: 3000, sources: {} }, "absent").state, "not applicable");
  assertEquals(assess({ limit: NaN, sources: [] }, "absent").state, "not applicable");
});

Deno.test("parseReport: empty or invalid stdin yields undefined", () => {
  assertEquals(parseReport(""), undefined);
  assertEquals(parseReport("not json"), undefined);
  assertEquals(parseReport('{"limit":1,"sources":[]}')?.limit, 1);
});
