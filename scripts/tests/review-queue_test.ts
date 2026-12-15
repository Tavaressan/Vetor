import { assertEquals, assertStringIncludes } from "@std/assert";
import {
  computeReviewQueue,
  evaluateReviewLimit,
  isVetorPr,
  parseMaxPendingReview,
  parseStatusFile,
  renderReviewLimit,
  renderReviewQueue,
  type StatusItem,
} from "../lib/review-queue.ts";

const NOW = Date.parse("2026-12-13T00:00:00Z");
const day = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

const MARKED = {
  number: 10,
  headRefName: "feat/10-a",
  body: "x\n<!-- vetor:pr -->",
  createdAt: day(3),
};
const LEGACY = {
  number: 11,
  headRefName: "fix/11-b",
  body: "## Módulos testados\n- ok",
  createdAt: day(5),
};
const OTHER = { number: 12, headRefName: "feat/12-c", body: "manual PR", createdAt: day(9) };

Deno.test("isVetorPr: marcador, legado (branch + Módulos testados) e PR alheio", () => {
  assertEquals(isVetorPr(MARKED), true);
  assertEquals(isVetorPr(LEGACY), true);
  assertEquals(isVetorPr(OTHER), false);
  assertEquals(isVetorPr({ ...LEGACY, headRefName: "wip" }), false);
});

Deno.test("isVetorPr: accepts the English '## Tested modules' heading during the transition (issue #753)", () => {
  const english = { ...LEGACY, body: "## Tested modules\n- ok" };
  assertEquals(isVetorPr(english), true);
  assertEquals(isVetorPr({ ...english, headRefName: "wip" }), false);
});

Deno.test("fila conta PR com marcador, PR legado e ignora PR que não é do Vetor", () => {
  const q = computeReviewQueue({ prs: [MARKED, LEGACY, OTHER], statuses: [], now: NOW });
  assertEquals(q.count, 2);
  assertEquals(q.items.map((i) => i.label), ["#11", "#10"]); // mais antigo primeiro
  assertEquals(q.items.map((i) => i.ageDays), [5, 3]);
  assertEquals(q.incomplete, false);
});

Deno.test("PR_STAGED com PR aberto conta uma vez só", () => {
  const st: StatusItem[] = [
    { branch: "feat/10-a", status: "PR_STAGED", pr: 10, updatedAt: day(3) },
    { branch: "feat/20-z", status: "GREEN", updatedAt: day(1) },
    { branch: "feat/30-m", status: "PR_STAGED", pr: 30, updatedAt: day(2) }, // PR mergeado/fechado
    { branch: "feat/40-r", status: "RUNNING", updatedAt: day(1) },
  ];
  const q = computeReviewQueue({ prs: [MARKED], statuses: st, now: NOW });
  assertEquals(q.count, 2);
  assertEquals(q.items.map((i) => i.label), ["#10", "feat/20-z"]);
});

Deno.test("sem gh: só status files contam e a fila é marcada como incompleta", () => {
  const st: StatusItem[] = [{ branch: "feat/20-z", status: "GREEN", updatedAt: day(1) }];
  const q = computeReviewQueue({ prs: null, statuses: st, now: NOW });
  assertEquals(q.count, 1);
  assertEquals(q.incomplete, true);
  assertStringIncludes(renderReviewQueue(q), "incomplet");
});

Deno.test("lista no máximo 10 itens", () => {
  const prs = Array.from({ length: 12 }, (_, i) => ({
    number: 100 + i,
    headRefName: `feat/${100 + i}-x`,
    body: "<!-- vetor:pr -->",
    createdAt: day(i),
  }));
  const q = computeReviewQueue({ prs, statuses: [], now: NOW });
  assertEquals(q.count, 12);
  const out = renderReviewQueue(q);
  assertStringIncludes(out, "Review queue: 12");
  assertEquals(out.split("\n").filter((l) => l.startsWith("- ")).length, 10);
});

Deno.test("falha do gh pr list registra aviso sem parar", () => {
  const q = computeReviewQueue({ prs: "error", statuses: [], now: NOW });
  assertStringIncludes(renderReviewQueue(q), "⚠️ review queue unavailable");
});

Deno.test("parseStatusFile lê branch, status, PR e data", () => {
  const s = parseStatusFile(
    "# Agent Status — feat/10-a\nUpdated: 2026-12-10T00:00:00Z\nStatus: PR_STAGED\nPR: #10 (https://x/pull/10)\n",
  );
  assertEquals(s, {
    branch: "feat/10-a",
    status: "PR_STAGED",
    pr: 10,
    updatedAt: "2026-12-10T00:00:00Z",
  });
});

Deno.test("PR aberto que não é do Vetor com status GREEN no mesmo branch não entra na fila", () => {
  const st: StatusItem[] = [{ branch: OTHER.headRefName, status: "GREEN", updatedAt: day(1) }];
  const q = computeReviewQueue({ prs: [OTHER], statuses: st, now: NOW });
  assertEquals(q.count, 0);
});

Deno.test("review-queue.ts: --prs-file inválido sai com 2 e mensagem de uso, sem exceção", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const file = `${dir}/prs.json`;
    await Deno.writeTextFile(file, "{não é json");
    const out = await new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", "scripts/review-queue.ts", `--prs-file=${file}`, `--status-dir=${dir}`],
      stdout: "piped",
      stderr: "piped",
    }).output();
    assertEquals(out.code, 2);
    const err = new TextDecoder().decode(out.stderr);
    assertStringIncludes(err, "--prs-file");
    assertEquals(/^\s+at /m.test(err), false, "sem stack trace");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

const queueOf = (count: number) => ({ count, items: [], incomplete: false, unavailable: false });

Deno.test("parseMaxPendingReview: missing and 0 mean no limit, invalid warns", () => {
  assertEquals(parseMaxPendingReview(undefined), { limit: null });
  assertEquals(parseMaxPendingReview(0), { limit: null });
  assertEquals(parseMaxPendingReview(5), { limit: 5 });
  for (const bad of [-1, 1.5, "5", null, true]) {
    const r = parseMaxPendingReview(bad);
    assertEquals(r.limit, null);
    assertStringIncludes(r.warning ?? "", "maxPendingReview ignored");
  }
});

Deno.test("evaluateReviewLimit: below, at and above the limit", () => {
  assertEquals(evaluateReviewLimit(queueOf(4), 5), "below");
  assertEquals(evaluateReviewLimit(queueOf(5), 5), "reached");
  assertEquals(evaluateReviewLimit(queueOf(7), 5), "reached");
});

Deno.test("evaluateReviewLimit: no key behaves as #709, unavailable queue never blocks", () => {
  assertEquals(evaluateReviewLimit(queueOf(99), null), "no-limit");
  const unavailable = { ...queueOf(0), unavailable: true };
  assertEquals(evaluateReviewLimit(unavailable, 5), "unknown");
  assertEquals(renderReviewLimit(queueOf(3), null, "no-limit"), renderReviewQueue(queueOf(3)));
});

Deno.test("renderReviewLimit: shows / limit and records the proceed-anyway choice", () => {
  const q = queueOf(5);
  assertEquals(renderReviewLimit(queueOf(4), 5, "below"), "Review queue: 4 / 5");
  assertStringIncludes(renderReviewLimit(q, 5, "reached"), "Review queue: 5 / 5");
  assertStringIncludes(renderReviewLimit(q, 5, "reached"), "do not dispatch");
  assertEquals(evaluateReviewLimit(q, 5, true), "bypassed");
  assertStringIncludes(renderReviewLimit(q, 5, "bypassed"), "proceeding anyway this session");
});
