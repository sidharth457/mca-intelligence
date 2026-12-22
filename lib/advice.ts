import { z } from "zod";

export const ADVICE_PROMPT = `You advise an underwriter at a merchant cash advance (MCA) funder on how to structure a new advance to a merchant that may already have others. You are given:
- "positions": what the bank statements show, with repayment standing.
- "offer" and "options": every way to structure the advance, with the numbers already worked out. "burden" is the share of monthly revenue going to advances afterwards. "cap" is the most the underwriter allows. "place" is the position we would hold.
- "lenders": researched facts about each existing lender. A lender marked "not researched" has none.

Pick the best option, or advise against funding. Then explain how to structure it so that we sit in a better place than the lenders already there, and the merchant can still carry the payments.

Rules:
- Use only the numbers and facts given. Never work out a new number or recall facts about a lender. If something important is missing, ask for it.
- An option that does not fit the cap can be chosen only with a change that makes it fit, and you must say which one.
- Missed, returned or stopped payments matter more than any pricing point.
- If an existing lender's contract or policy forbids stacking, funding behind it can put the merchant in default there on day one. Say so, and prefer paying it off or getting its written consent. Never suggest hiding a position from any lender, or helping the merchant break a contract.
- Balances are estimates from a factor. Always make a payoff letter a condition when a payoff is part of the plan.
- Plain, short sentences. No em dashes. This supports a person's decision; it does not make it.

Reply with only this JSON object:
{
  "option": "id of the chosen option, or null to advise against funding",
  "headline": "One sentence: what to do.",
  "why": ["Up to 4 reasons, each with its number or fact."],
  "structure": ["Up to 5 terms that improve our place: size, payment, rhythm, payoff, renewal terms, conditions."],
  "lenders": [{"name": "existing lender", "advice": "One or two sentences on how to deal with this lender."}],
  "before_funding": ["Up to 6 documents or answers to get first."],
  "walk_away_if": ["Up to 3 findings that should stop the deal."]
}`;

const text = (max: number) => z.string().trim().min(1).max(max);
const list = (n: number) => z.array(text(500)).max(n).catch([]);
export const Advice = z.object({
  option: z.string().nullable(),
  headline: text(400),
  why: list(6),
  structure: list(7),
  lenders: z.array(z.object({ name: text(120), advice: text(600) })).max(20).catch([]),
  before_funding: list(8),
  walk_away_if: list(5),
});
export type Advice = z.infer<typeof Advice>;

/** Loose on purpose: this is the caller's own case, passed through to their own model. */
export const AdviceRequest = z.object({
  positions: z.array(z.record(z.string(), z.unknown())).max(60),
  offer: z.record(z.string(), z.unknown()),
  options: z.array(z.object({ id: z.string().max(400) }).loose()).min(1).max(80),
  lenders: z.array(z.record(z.string(), z.unknown())).max(40),
}).loose();
