import { assertEquals } from "@std/assert";

async function run(args: string[]) {
  const out = await new Deno.Command("deno", {
    args: ["run", "-A", "scripts/plan-ownership.ts", ...args],
    stdout: "piped",
    stderr: "piped",
  }).output();
  return {
    code: out.code,
    stdout: new TextDecoder().decode(out.stdout),
    stderr: new TextDecoder().decode(out.stderr),
  };
}

const MAP =
  "| Prefixo do path | Módulo |\n|---|---|\n| `scripts/` | scripts |\n| `cli/` | cli |\n| `./` | root |\n";

Deno.test("CLI: exit 2 sem argumentos", async () => {
  assertEquals((await run([])).code, 2);
});

Deno.test("CLI: exit 0 sem overlap e 1 com overlap", async () => {
  const dir = await Deno.makeTempDir();
  const map = `${dir}/map.md`;
  await Deno.writeTextFile(map, MAP);
  const mk = async (name: string, files: [string, string]) => {
    const p = `${dir}/${name}.json`;
    await Deno.writeTextFile(
      p,
      JSON.stringify({
        groups: [
          { slug: "a", wave: 1, issues: [{ number: 1, title: "a", body: `\`${files[0]}\`` }] },
          { slug: "b", wave: 1, issues: [{ number: 2, title: "b", body: `\`${files[1]}\`` }] },
        ],
      }),
    );
    return p;
  };
  const ok = await run([
    "--plan",
    await mk("ok", ["scripts/a.ts", "cli/b.js"]),
    "--module-test-map",
    map,
  ]);
  assertEquals(ok.code, 0);
  const bad = await run([
    "--plan",
    await mk("bad", ["scripts/a.ts", "scripts/a.ts"]),
    "--module-test-map",
    map,
  ]);
  assertEquals(bad.code, 1);
  assertEquals(Object.keys(JSON.parse(bad.stdout)), ["groups", "overlaps", "resolution"]);
});

Deno.test("CLI: plano com formato inválido sai com 2 e uso no stderr", async () => {
  const dir = await Deno.makeTempDir();
  const map = `${dir}/map.md`;
  await Deno.writeTextFile(map, MAP);
  const bads = [
    { groups: [{ slug: "a" }] },
    { groups: [{ slug: 1, wave: 1, issues: [] }] },
    { groups: [{ slug: "a", wave: 1, issues: [{ number: 1 }] }] },
    { groups: [null] },
  ];
  for (const [i, plan] of bads.entries()) {
    const p = `${dir}/bad${i}.json`;
    await Deno.writeTextFile(p, JSON.stringify(plan));
    const r = await run(["--plan", p, "--module-test-map", map]);
    assertEquals(r.code, 2, JSON.stringify(plan));
    assertEquals(r.stderr.includes("usage:"), true);
  }
});

Deno.test("CLI: plano sem wave não produz NaN", async () => {
  const dir = await Deno.makeTempDir();
  const map = `${dir}/map.md`;
  await Deno.writeTextFile(map, MAP);
  const p = `${dir}/nowave.json`;
  await Deno.writeTextFile(
    p,
    JSON.stringify({
      groups: [{ slug: "a", issues: [{ number: 1, title: "a", body: "`cli/a.js`" }] }],
    }),
  );
  const r = await run(["--plan", p, "--module-test-map", map]);
  assertEquals(r.code, 2);
});
