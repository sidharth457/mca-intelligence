import Anthropic from "@anthropic-ai/sdk";
import { RESEARCH_MODEL } from "./models";
import { UnusableReplyError } from "./model";
import type { Source } from "./lender-profile";
import type { ResearchEvent } from "./research-progress";

type Block = Anthropic.Beta.Messages.BetaContentBlock;

interface Ask {
  system: string;
  user: string;
  effort: "low" | "medium";
  /** Web pages it may search for and open. Leave out for no web access. */
  web?: { searches: number; pages: number; onEvent: (event: ResearchEvent) => void };
  timeoutMs: number;
}

export interface Answer {
  json: unknown;
  /** Every page the model was shown. */
  seen: Source[];
}

/** One question to the research model, on the caller's key. The answer is a JSON object. */
export async function ask(apiKey: string, { system, user, effort, web, timeoutMs }: Ask): Promise<Answer> {
  // The key is always passed in. Without it the SDK would fall back to the server's own environment.
  const client = new Anthropic({ apiKey, authToken: null, maxRetries: 0 });
  const signal = AbortSignal.timeout(timeoutMs);
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: "user", content: user }];
  const seen: Source[] = [];

  for (let turn = 0; turn < 6; turn++) {
    const reply = await client.beta.messages
      .stream(
        {
          model: RESEARCH_MODEL,
          max_tokens: 32_000,
          // If the model declines by mistake, the provider retries on another one.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: { effort },
          system: [{ type: "text", text: system }],
          cache_control: { type: "ephemeral" },
          messages,
          ...(web && {
            tools: [
              // Called directly, so every page it sees is visible here and can be checked.
              { type: "web_search_20260318" as const, name: "web_search" as const, max_uses: web.searches, allowed_callers: ["direct" as const] },
              { type: "web_fetch_20260318" as const, name: "web_fetch" as const, max_uses: web.pages, max_content_tokens: 12_000, allowed_callers: ["direct" as const] },
            ],
          }),
        },
        { signal },
      )
      .on("contentBlock", (block) => web && watch(block, seen, web.onEvent))
      .finalMessage();
    if (reply.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: reply.content });
      continue;
    }
    if (reply.stop_reason !== "end_turn") throw new UnusableReplyError(`stopped early: ${reply.stop_reason}`);
    return { json: readJson(reply.content), seen };
  }
  throw new UnusableReplyError("did not finish");
}

function watch(block: Block, seen: Source[], onEvent: (event: ResearchEvent) => void) {
  if (block.type === "server_tool_use") {
    const input = block.input as { query?: unknown; url?: unknown };
    if (block.name === "web_search" && typeof input.query === "string") onEvent({ type: "search", query: input.query.slice(0, 200) });
    if (block.name === "web_fetch" && typeof input.url === "string") onEvent({ type: "open", url: input.url.slice(0, 500) });
  } else if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
    const sources = block.content.map(({ url, title }) => ({ url, title: title || url }));
    seen.push(...sources);
    onEvent({ type: "sources", sources });
  } else if (block.type === "web_fetch_tool_result" && block.content.type === "web_fetch_result") {
    const { url, content } = block.content;
    if (!seen.some((s) => s.url === url)) seen.push({ url, title: content.title || url });
  }
}

/** The last thing it wrote. Notes between searches are dropped. */
function readJson(content: Block[]): unknown {
  let text = "";
  for (const block of content) {
    if (block.type === "text") text += block.text;
    else if (block.type.endsWith("_tool_result")) text = "";
  }
  try {
    return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  } catch {
    throw new UnusableReplyError("reply was not valid JSON");
  }
}
