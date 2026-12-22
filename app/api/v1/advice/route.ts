import { Advice, ADVICE_PROMPT, AdviceRequest } from "@/lib/advice";
import { ask } from "@/lib/claude";
import { askRoute } from "@/lib/http";
import { UnusableReplyError } from "@/lib/model";

export const maxDuration = 300;

/** Chooses between structures whose numbers are already worked out. */
export const POST = askRoute("advice", AdviceRequest, async (request, caller) => {
  const { json } = await ask(caller.keys.anthropic, {
    system: ADVICE_PROMPT, user: JSON.stringify(request), effort: "medium", timeoutMs: 280_000,
  });
  const advice = Advice.safeParse(json);
  if (!advice.success) throw new UnusableReplyError("reply did not match the expected shape");
  if (advice.data.option !== null && !request.options.some((o) => o.id === advice.data.option)) {
    throw new UnusableReplyError("chose an option that was not offered");
  }
  return advice.data;
});
