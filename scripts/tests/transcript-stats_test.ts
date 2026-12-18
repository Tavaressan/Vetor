import { assertEquals } from "@std/assert";
import { readMetrics } from "../../docs/investigations/vetor-overhead-and-cycle-length/transcript-stats.ts";

const use = (id: string, name: string, input: Record<string, unknown>) =>
  JSON.stringify({
    type: "assistant",
    message: { id: `m-${id}`, content: [{ type: "tool_use", id, name, input }] },
  });
const result = (id: string, text: string) =>
  JSON.stringify({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] },
  });

Deno.test("readMetrics counts read tokens, full/ranged, unchanged re-reads and saved outputs", () => {
  const jsonl = [
    use("a", "Read", { file_path: "/r/a.ts" }),
    result("a", "x".repeat(400)),
    use("b", "Read", { file_path: "/r/a.ts" }), // re-read, unchanged
    result("b", "x".repeat(400)),
    use("c", "Edit", { file_path: "/r/a.ts" }),
    use("d", "Read", { file_path: "/r/a.ts", offset: 1, limit: 10 }), // after edit: not a re-read
    result("d", "x".repeat(40)),
    use("e", "Read", { file_path: "/s/tool-results/out.txt" }),
    result("e", "x".repeat(80)),
  ].join("\n");
  assertEquals(readMetrics(jsonl), {
    readResultTokens: 230,
    fullReads: 3,
    rangedReads: 1,
    unchangedRereads: 1,
    unchangedRereadTokens: 100,
    savedOutputReads: 1,
  });
});
