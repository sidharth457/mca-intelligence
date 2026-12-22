import { addMonths, daysBetween } from "./dates";
import { monthlyCost, nextDue, PER_MONTH } from "./positions";
import type { Analysis, Cadence, Position } from "./types";

/** Used when research found no factor. Always shown as an assumption. */
const ASSUMED: FactorGuess = { low: 1.2, high: 1.5, source: null };
export const FORECAST_MONTHS = 6;

export interface FactorGuess {
  low: number;
  high: number;
  /** Where the figure came from. Null when it is our assumption. */
  source: "published" | "contract" | "you" | null;
}
export type Factors = Record<string, FactorGuess | undefined>;

export interface Balance {
  low: number;
  high: number;
  factor: FactorGuess;
  /** When the higher balance would be paid at the current pace. */
  clears: string | null;
}

/** What is still owed. Unknown unless the funding deposit was seen, because the total is then a guess. */
export function balanceOf(p: Position, end: string, factors: Factors): Balance | null {
  if (!p.funding || p.status === "closed") return null;
  const factor = factors[p.lender] ?? ASSUMED;
  const owed = (f: number) => Math.max(0, Math.round(p.funding!.amount * f) - p.paid);
  const high = owed(factor.high);
  let clears: string | null = null;
  if (p.cadence && p.payment > 0) {
    clears = end;
    for (let left = high; left > 0; left -= p.payment) clears = nextDue(clears, p.cadence);
  }
  return { low: owed(factor.low), high, factor, clears };
}

export interface Forecast {
  months: { month: string; total: number; byPosition: Record<string, number> }[];
  total: number;
}

/** Money already committed to current positions, month by month. */
export function forecast(a: Analysis, factors: Factors): Forecast {
  const until = addMonths(a.end, FORECAST_MONTHS);
  const months = new Map<string, Record<string, number>>();
  for (let i = 0; i <= FORECAST_MONTHS; i++) months.set(addMonths(`${a.end.slice(0, 7)}-01`, i).slice(0, 7), {});
  for (const p of a.positions) {
    if (p.status !== "active" || !p.cadence) continue;
    let left = balanceOf(p, a.end, factors)?.high ?? Infinity;
    for (let d = nextDue(p.last, p.cadence); d <= until && left > 0; d = nextDue(d, p.cadence)) {
      if (d <= a.end) continue;
      const pay = Math.min(p.payment, left);
      left -= pay;
      const month = months.get(d.slice(0, 7))!;
      month[p.id] = (month[p.id] ?? 0) + pay;
    }
  }
  const list = [...months].map(([month, byPosition]) => ({
    month, byPosition, total: Object.values(byPosition).reduce((x, y) => x + y, 0),
  }));
  return { months: list.filter((m, i) => m.total > 0 || i < list.length - 1), total: list.reduce((sum, m) => sum + m.total, 0) };
}

export interface Offer {
  /** Cents. */
  advance: number;
  factor: number;
  months: number;
  cadence: Cadence;
  /** Highest share of revenue that may go to advances, as a fraction. */
  cap: number;
}

export interface StackOption {
  id: string;
  kind: "add" | "wait" | "replace";
  title: string;
  /** Lenders paid off or waited for. */
  lenders: string[];
  payment: number;
  /** Position our advance would hold among active ones. */
  place: number;
  /** Share of revenue going to advances afterwards. */
  burden: number;
  fits: boolean;
  /** Cash the merchant keeps after any payoffs. */
  net: number;
  start: string | null;
  note: string;
}

export interface StackPlan {
  now: { burden: number; positions: number };
  payment: number;
  options: StackOption[];
  /** Largest advance on these terms that stays under the cap without paying anyone off. */
  room: number;
  /** Active positions whose balance is unknown, so a payoff cannot be sized. */
  unknown: string[];
}

export function planStack(a: Analysis, factors: Factors, offer: Offer): StackPlan {
  const active = a.positions.filter((p) => p.status === "active");
  const revenue = a.monthlyRevenue;
  const share = (monthly: number) => (revenue > 0 ? monthly / revenue : Infinity);
  const perMonth = PER_MONTH[offer.cadence];
  const payment = Math.round((offer.advance * offer.factor) / (offer.months * perMonth));
  const ours = payment * perMonth;
  const balances = new Map(active.map((p) => [p, balanceOf(p, a.end, factors)]));
  const option = (o: Omit<StackOption, "fits" | "payment">): StackOption => ({ ...o, payment, fits: o.burden <= offer.cap && o.net > 0 });
  const names = (ps: Position[]) => [...new Set(ps.map((p) => p.lender))];

  const options: StackOption[] = [];
  if (active.length === 0) {
    options.push(option({ id: "add", kind: "add", title: "Fund in first position", lenders: [], place: 1, burden: share(ours), net: offer.advance, start: null, note: "No active advances were found." }));
  } else {
    options.push(option({
      id: "add", kind: "add", title: `Fund now, behind ${active.length === 1 ? active[0].lender : `${active.length} positions`}`, lenders: names(active),
      place: active.length + 1, burden: share(a.monthlyDebt + ours), net: offer.advance, start: null, note: "Every current payment keeps running.",
    }));
    const clearing = active
      .flatMap((p) => { const clears = balances.get(p)?.clears; return clears ? [{ p, clears }] : []; })
      .sort((x, y) => x.clears.localeCompare(y.clears));
    let running = a.monthlyDebt;
    for (const [i, { p, clears }] of clearing.entries()) {
      running -= monthlyCost(p);
      const lenders = names(clearing.slice(0, i + 1).map((c) => c.p));
      options.push(option({
        id: `wait:${p.id}`, kind: "wait", title: `Wait until ${p.lender} clears`, lenders,
        place: active.length - i, burden: share(running + ours), net: offer.advance, start: clears,
        note: `About ${Math.max(1, Math.round(daysBetween(a.end, clears) / 30))} months at the current pace, using the higher balance.`,
      }));
      if (running + ours <= revenue * offer.cap) break; // waiting longer buys nothing more
    }
    const known = active.filter((p) => balances.get(p));
    const replace = (ps: Position[]) => {
      const cost = ps.reduce((sum, p) => sum + balances.get(p)!.high, 0);
      const freed = ps.reduce((sum, p) => sum + monthlyCost(p), 0);
      options.push(option({
        id: `replace:${ps.map((p) => p.id).join("+")}`, kind: "replace",
        title: ps.length === active.length && ps.length > 1 ? "Pay off everyone and take first position" : `Pay off ${names(ps).join(" and ")}`,
        lenders: names(ps), place: active.length - ps.length + 1, burden: share(a.monthlyDebt - freed + ours),
        net: offer.advance - cost, start: null,
        note: "Uses the higher balance. Get a payoff letter before funding.",
      }));
    };
    for (const p of known) replace([p]);
    if (known.length > 1 && known.length === active.length) replace(known);
  }
  const spare = Math.max(0, revenue * offer.cap - a.monthlyDebt);
  return {
    now: { burden: share(a.monthlyDebt), positions: active.length },
    payment, options,
    room: Math.floor((spare * offer.months) / offer.factor / 100_00) * 100_00,
    unknown: names(active.filter((p) => !balances.get(p))),
  };
}
