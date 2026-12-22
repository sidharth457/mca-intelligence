import { getWritable } from "workflow";
import type { Findings, LenderReport, Source, WriteUp } from "@/lib/lender-profile";
import type { ResearchEvent } from "@/lib/research-progress";
import type { Pass } from "@/lib/research-prompt";
import type { ErrorCode } from "@/lib/types";

export type ResearchError = ErrorCode | "LENDER_NOT_FOUND" | "RESEARCH_FAILED";
export type ResearchOutcome = { ok: true; result: LenderReport } | { ok: false; error: ResearchError };
type StepResult<T> = { ok: true; value: T } | { ok: false; error: ResearchError };
interface PassResult { findings: Findings; sources: Source[]; dropped: number }

/** Only the lender's name goes to the web. Nothing about the merchant does. */
export async function researchLender(name: string, jobKey: string, sealedKeys: string): Promise<ResearchOutcome> {
  "use workflow";
  const failed = (): StepResult<PassResult> => ({ ok: false, error: "RESEARCH_FAILED" });
  const passes = await Promise.all((["terms", "risk"] as const).map((pass) => investigate(name, pass, jobKey, sealedKeys).catch(failed)));
  const done = passes.flatMap((p) => (p.ok ? [p.value] : []));
  if (done.length === 0) return passes[0] as { ok: false; error: ResearchError };
  return writeUp(name, done, passes.length - done.length, jobKey, sealedKeys).catch(() => ({ ok: false as const, error: "RESEARCH_FAILED" as const }));
}

/** For the person watching. A failed update must never fail the research. */
async function report(event: ResearchEvent) {
  try {
    const writer = getWritable<ResearchEvent>().getWriter();
    try {
      await writer.write(event);
    } finally {
      writer.releaseLock();
    }
  } catch {
    console.warn("progress update skipped");
  }
}

async function investigate(name: string, pass: Pass, jobKey: string, sealedKeys: string): Promise<StepResult<PassResult>> {
  "use step";
  const { openKeys } = await import("@/lib/auth");
  const { ask } = await import("@/lib/claude");
  const { checkSources, Findings } = await import("@/lib/lender-profile");
  const { researchPrompt, researchRequest } = await import("@/lib/research-prompt");
  let sending = Promise.resolve();
  try {
    const { json, seen } = await ask(openKeys(sealedKeys, jobKey).anthropic, {
      system: researchPrompt(pass),
      user: researchRequest(name, new Date().toISOString().slice(0, 10)),
      effort: "medium",
      web: { searches: 6, pages: 6, onEvent: (event) => { sending = sending.then(() => report(event)); } },
      timeoutMs: 280_000,
    });
    await sending;
    const parsed = Findings.safeParse(json);
    if (!parsed.success) return { ok: false, error: "RESEARCH_FAILED" };
    return { ok: true, value: checkSources(parsed.data, seen) };
  } catch (error) {
    await sending;
    return stop(error);
  }
}
investigate.maxRetries = 1;

async function writeUp(name: string, passes: PassResult[], lost: number, jobKey: string, sealedKeys: string): Promise<ResearchOutcome> {
  "use step";
  const { openKeys } = await import("@/lib/auth");
  const { ask } = await import("@/lib/claude");
  const { mergeFindings, WriteUp } = await import("@/lib/lender-profile");
  const { WRITE_UP_PROMPT } = await import("@/lib/research-prompt");
  const { RESEARCH_MODEL } = await import("@/lib/models");

  const findings = mergeFindings(passes.map((p) => p.findings));
  if (!findings.found) return { ok: false, error: "LENDER_NOT_FOUND" };
  if (lost > 0) findings.not_found.push("Half of the research did not finish, so this report is incomplete. Run it again for the rest.");
  await report({ type: "writing", facts: findings.facts.length });
  try {
    const { json } = await ask(openKeys(sealedKeys, jobKey).anthropic, {
      system: WRITE_UP_PROMPT,
      user: JSON.stringify({ funder: name, kind: findings.kind, facts: findings.facts, not_found: findings.not_found }),
      effort: "medium",
      timeoutMs: 200_000,
    });
    const text: WriteUp = WriteUp.parse(json);
    const sources = [...new Map(passes.flatMap((p) => p.sources).map((s) => [s.url, s])).values()];
    return {
      ok: true,
      result: {
        name, ...findings, ...text,
        // A stance with no evidence behind it is not a stance.
        on_stacking: findings.facts.some((f) => f.topic === "stacking") ? text.on_stacking : "unknown",
        sources, dropped: passes.reduce((n, p) => n + p.dropped, 0),
        researchedOn: new Date().toISOString().slice(0, 10), model: RESEARCH_MODEL,
      },
    };
  } catch (error) {
    return stop(error);
  }
}
writeUp.maxRetries = 1;

/** Problems a retry cannot fix end the job. Anything else is thrown so the step runs again. */
async function stop(error: unknown): Promise<{ ok: false; error: ResearchError }> {
  const { accountProblem, UnusableReplyError } = await import("@/lib/model");
  const problem = accountProblem(error);
  if (problem) return { ok: false, error: problem };
  if (error instanceof UnusableReplyError) return { ok: false, error: "RESEARCH_FAILED" };
  // Provider errors can quote the request, so only the type is kept.
  throw new Error(`model call failed: ${error instanceof Error ? error.name : "unknown"}`);
}
