import { ask } from "@/lib/claude";
import { askRoute } from "@/lib/http";
import { IDENTIFY_PROMPT, IdentifyRequest, identifyRequestText, readIdentified } from "@/lib/identify";

export const maxDuration = 300;

/** Says which payees are lenders. Takes summaries of payees, not transactions. */
export const POST = askRoute("identify", IdentifyRequest, async ({ payees }, caller) => {
  const { json } = await ask(caller.keys.anthropic, {
    system: IDENTIFY_PROMPT, user: identifyRequestText(payees), effort: "low", timeoutMs: 240_000,
  });
  return readIdentified(json, payees);
});
