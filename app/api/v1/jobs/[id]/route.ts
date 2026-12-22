import { getRun, type Run } from "workflow/api";
import { fromJobId } from "@/lib/auth";
import { fail, json, withKeys } from "@/lib/http";

/** Both kinds of job, reading a statement and researching a lender, end this way. */
type Outcome = { ok: true; result: unknown } | { ok: false; error: string };

/** Progress events from position `after` on, without waiting for new ones. */
async function eventsAfter(run: Run<Outcome>, after: number): Promise<unknown[]> {
  const stream = run.getReadable<unknown>({ startIndex: after });
  const last = await stream.getTailIndex();
  const reader = stream.getReader();
  const events: unknown[] = [];
  try {
    while (after + events.length <= last) {
      const { done, value } = await reader.read();
      if (done) break;
      events.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return events;
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withKeys(request, { name: "jobs", perMinute: 400, verify: false }, async (caller) => {
    const runId = fromJobId(caller, id);
    const run = runId ? getRun<Outcome>(runId) : null;
    if (!run || !(await run.exists)) return fail(404, "JOB_NOT_FOUND", "No such job.");

    const status = await run.status;
    if (status === "pending" || status === "running") {
      const after = new URL(request.url).searchParams.get("after");
      const events =
        after && /^\d{1,6}$/.test(after) ? await eventsAfter(run, Number(after)).catch(() => []) : undefined;
      return json({ jobId: id, status: "processing", events });
    }
    if (status !== "completed") return json({ jobId: id, status: "failed", error: "JOB_FAILED" });

    const outcome = await run.returnValue.catch(() => null);
    if (!outcome) return fail(410, "RESULT_EXPIRED", "This result is no longer available.");
    return outcome.ok
      ? json({ jobId: id, status: "completed", result: outcome.result })
      : json({ jobId: id, status: "failed", error: outcome.error });
  });
}
