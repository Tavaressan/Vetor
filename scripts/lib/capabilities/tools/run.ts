/** Result of a bounded, non-interactive process run. */
export type RunResult =
  | { kind: "exited"; code: number; stdout: string; stderr: string }
  | { kind: "timeout" }
  | { kind: "error"; message: string };

export type Runner = (
  executable: string,
  args: readonly string[],
  timeoutMs: number,
) => Promise<RunResult>;

const MAX_OUTPUT_CHARS = 64 * 1024;

async function readCapped(stream: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stream) {
    if (text.length < MAX_OUTPUT_CHARS) text += decoder.decode(chunk, { stream: true });
  }
  return text.slice(0, MAX_OUTPUT_CHARS);
}

/**
 * Runs `executable` with no stdin, no shell and a hard timeout. On timeout the child is killed
 * and the result returns at once, even if a grandchild still holds the output pipes open.
 * Output is decoded and truncated. Never throws.
 */
export const runBounded: Runner = async (executable, args, timeoutMs) => {
  let child: Deno.ChildProcess;
  try {
    child = new Deno.Command(executable, {
      args: [...args],
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    }).spawn();
  } catch (error) {
    return { kind: "error", message: error instanceof Error ? error.message : String(error) };
  }

  const stdout = readCapped(child.stdout).catch(() => "");
  const stderr = readCapped(child.stderr).catch(() => "");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  try {
    const outcome = await Promise.race([child.status, expired]);
    if (outcome === "timeout") {
      try {
        child.kill("SIGKILL");
      } catch {
        // Already exited between the race and the kill.
      }
      // Do not await the pipes: a grandchild may keep them open.
      return { kind: "timeout" };
    }
    const [out, err] = await Promise.race([
      Promise.all([stdout, stderr]),
      expired.then(() => ["", ""] as const),
    ]);
    return { kind: "exited", code: outcome.code, stdout: out, stderr: err };
  } catch (error) {
    return { kind: "error", message: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
};
