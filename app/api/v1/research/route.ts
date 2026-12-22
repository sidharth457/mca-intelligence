import { randomUUID } from "node:crypto";
import { start } from "workflow/api";
import { z } from "zod";
import { sealKeys, toJobId } from "@/lib/auth";
import { fail, json, withKeys } from "@/lib/http";
import { researchLender } from "@/workflows/research-lender";

const Body = z.object({ lender: z.string().trim().min(2).max(120) });

/** Starts web research on one lender. Returns a job to poll. */
export function POST(request: Request) {
  return withKeys(request, { name: "research", perMinute: 20, verify: true }, async (caller) => {
    const body = Body.safeParse(await request.json().catch(() => null));
    if (!body.success) return fail(400, "INVALID_BODY", "Send JSON with the lender's name.");
    const jobKey = randomUUID();
    const run = await start(researchLender, [body.data.lender, jobKey, sealKeys(caller.keys, jobKey)]);
    return json({ jobId: toJobId(caller, run.runId), status: "processing" }, 202);
  });
}
