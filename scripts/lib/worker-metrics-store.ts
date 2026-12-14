// I/O side of the worker metrics (#695): reads the transcript, appends one JSONL record per worker.
// Everything here is best effort: a metrics failure must never change a worker's outcome.

import { buildRecord, summarizeTranscript, type WorkerRecord } from "./worker-metrics.ts";

export function metricsPath(root: string): string {
  return `${root}/.claude/vetor/metrics/workers.jsonl`;
}

export interface RecordWorkerInput {
  root: string;
  branch: string;
  statusText: string;
  harness: string;
  agentId?: string | null;
  agentType?: string | null;
  profile?: string | null;
  transcriptPath?: string | null;
}

/** Builds and appends a record. Returns it, or null when anything went wrong. */
export function recordWorker(input: RecordWorkerInput): WorkerRecord | null {
  try {
    let transcript = null;
    if (input.transcriptPath) {
      try {
        transcript = summarizeTranscript(Deno.readTextFileSync(input.transcriptPath));
      } catch {
        transcript = null; // missing or unreadable transcript: keep the status-only record
      }
    }
    const record = buildRecord({
      harness: input.harness,
      branch: input.branch,
      statusText: input.statusText,
      agentId: input.agentId,
      agentType: input.agentType,
      profile: input.profile,
      transcript,
    });
    const path = metricsPath(input.root);
    Deno.mkdirSync(`${input.root}/.claude/vetor/metrics`, { recursive: true });
    Deno.writeTextFileSync(path, JSON.stringify(record) + "\n", { append: true });
    return record;
  } catch {
    return null;
  }
}
