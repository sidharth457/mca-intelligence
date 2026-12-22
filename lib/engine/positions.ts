import { addDays, addMonths, daysBetween, isBankDay, nextBankDay } from "./dates";
import { cadenceOf, median, NSF_FEE, payeeKey, RETURN_WORDS } from "./payees";
import type { Analysis, Cadence, Position, Roles, Txn, UnmatchedFunding } from "./types";

const GAP: Record<Cadence, number> = { daily: 1, weekly: 7, biweekly: 14, monthly: 30 };
export const PER_MONTH: Record<Cadence, number> = { daily: 21, weekly: 52 / 12, biweekly: 26 / 12, monthly: 1 };
/** Expected payments that may pass in silence before a position counts as stopped. */
const SILENCE: Record<Cadence, number> = { daily: 5, weekly: 2, biweekly: 2, monthly: 2 };
const SAME_AMOUNT = 0.015;
const MIN_FUNDING = 50_000;
/** Longest usual wait between funding and the first payment. */
const FUNDING_WINDOW = 45;
/** A single debit this many times the usual payment is a payoff, not a payment. */
const PAYOFF_MULTIPLE = 5;
/** Paid back this much of the advance, a silent position is taken as finished. */
const REPAID = 1.1;

/** Next date a payment is due. Weekend and holiday dates post the next bank day. */
export function nextDue(from: string, cadence: Cadence): string {
  if (cadence === "daily") return nextBankDay(from);
  const due = cadence === "monthly" ? addMonths(from, 1) : addDays(from, GAP[cadence]);
  return isBankDay(due) ? due : nextBankDay(due);
}

interface Stream {
  rows: Txn[];
  variable: boolean;
}

const usual = (rows: Txn[]) => median(rows.map((r) => -r.amount));

/** Groups one lender's debits into runs of the same amount. */
function toStreams(debits: Txn[]): { streams: Stream[]; loose: Txn[] } {
  const clusters: Txn[][] = [];
  for (const debit of debits) {
    const home = clusters.find((c) => Math.abs(-debit.amount - usual(c)) <= usual(c) * SAME_AMOUNT);
    if (home) home.push(debit);
    else clusters.push([debit]);
  }
  // Two payments make a pattern only at a monthly pace.
  const steady = clusters.filter((c) => c.length >= 3 || (c.length === 2 && cadenceOf(c.map((r) => r.date)) === "monthly"));
  const rest = clusters.filter((c) => !steady.includes(c)).flat().sort((a, b) => a.date.localeCompare(b.date));
  // Many different amounts at a steady pace: the lender takes a share of sales.
  const typical = usual(rest);
  const flowing = rest.filter((r) => -r.amount < typical * PAYOFF_MULTIPLE);
  if (flowing.length >= 5 && flowing.length > debits.length / 2 && cadenceOf(flowing.map((r) => r.date))) {
    return { streams: [{ rows: flowing, variable: true }], loose: debits.filter((r) => !flowing.includes(r)) };
  }
  return { streams: steady.map((rows) => ({ rows, variable: false })), loose: rest };
}

interface Draft {
  rows: Txn[];
  /** One per payment amount, in order. The rhythm can change along with the amount. */
  segments: Txn[][];
  variable: boolean;
  changes: Position["changes"];
}

/** Joins runs that are one position whose payment changed. New funding in between starts a new one. */
function toDrafts(streams: Stream[], fundings: Txn[]): Draft[] {
  const drafts: Draft[] = [];
  for (const stream of [...streams].sort((a, b) => a.rows[0].date.localeCompare(b.rows[0].date))) {
    const start = stream.rows[0].date;
    const earlier = drafts.find((d) => {
      const last = d.rows[d.rows.length - 1].date;
      const cadence = cadenceOf(d.segments[d.segments.length - 1].map((r) => r.date));
      const gap = daysBetween(last, start);
      return gap > 0 && gap <= (cadence ? GAP[cadence] * 3 : 0) + 7 && !fundings.some((f) => f.date > d.rows[0].date && f.date <= start);
    });
    if (earlier) {
      earlier.changes.push({ date: start, from: Math.round(usual(earlier.segments[earlier.segments.length - 1])), to: Math.round(usual(stream.rows)) });
      earlier.rows.push(...stream.rows);
      earlier.segments.push(stream.rows);
    } else {
      drafts.push({ rows: [...stream.rows], segments: [stream.rows], variable: stream.variable, changes: [] });
    }
  }
  return drafts;
}

const datesOf = (rows: Txn[]) => [...new Set(rows.map((r) => r.date))].sort();

/** Missed dates across a whole position, each stretch judged by its own rhythm. */
function allMissed(segments: Txn[][]): string[] {
  return segments.flatMap((rows, i) => {
    const dates = datesOf(rows);
    const cadence = cadenceOf(dates);
    if (!cadence) return [];
    const next = segments[i + 1]?.[0].date;
    const between = next ? dueAfter(dates[dates.length - 1], cadence, next).filter((d) => daysBetween(d, next) > GAP[cadence] / 2) : [];
    return [...missedDates(dates, cadence), ...between];
  });
}

/** Due dates between the first and last payment on which nothing arrived. */
function missedDates(dates: string[], cadence: Cadence): string[] {
  if (cadence === "daily") {
    const paid = new Set(dates);
    const missed: string[] = [];
    for (let d = dates[0]; d < dates[dates.length - 1]; d = nextBankDay(d)) if (!paid.has(d) && isBankDay(d)) missed.push(d);
    return missed;
  }
  return dates.slice(1).flatMap((date, i) => {
    const gap = daysBetween(dates[i], date);
    const skipped = gap >= GAP[cadence] * 1.6 ? Math.round(gap / GAP[cadence]) - 1 : 0;
    return Array.from({ length: skipped }, (_, k) => addDays(dates[i], GAP[cadence] * (k + 1)));
  });
}

function dueAfter(last: string, cadence: Cadence, end: string): string[] {
  const due: string[] = [];
  for (let d = nextDue(last, cadence); d <= end; d = nextDue(d, cadence)) due.push(d);
  return due;
}

export function analyze(txns: Txn[], roles: Roles, confirmedFunding: Record<string, string> = {}): Analysis {
  const start = txns[0]?.date ?? "";
  const end = txns[txns.length - 1]?.date ?? "";
  const roleOf = (t: Txn) => roles[payeeKey(t.description)];
  const byLender = new Map<string, Txn[]>();
  for (const t of txns) {
    const role = roleOf(t);
    if (role?.role === "lender" && role.lender) byLender.set(role.lender, [...(byLender.get(role.lender) ?? []), t]);
  }

  const positions: Position[] = [];
  const unmatched: UnmatchedFunding[] = [];
  const loose: Analysis["loose"] = [];
  const nsfFees = txns.filter((t) => t.amount < 0 && NSF_FEE.test(t.description));
  const claimed = new Set(Object.values(confirmedFunding));

  for (const [lender, rows] of byLender) {
    const debits = rows.filter((r) => r.amount < 0 && !NSF_FEE.test(r.description));
    // A bounced payment comes back as a credit for the same amount within days.
    const returned = new Set<string>();
    // Banks word it their own way, so other payees count when they say "returned".
    const credits: Txn[] = [];
    const comingBack = txns.filter((t) => t.amount > 0 && !rows.includes(t) && RETURN_WORDS.test(t.description));
    for (const credit of [...rows.filter((r) => r.amount > 0), ...comingBack]) {
      const debit = debits.findLast((d) =>
        !returned.has(d.id) && -d.amount === credit.amount && d.date <= credit.date && daysBetween(d.date, credit.date) <= 7);
      if (debit && (RETURN_WORDS.test(credit.description) || credit.amount < MIN_FUNDING)) returned.add(debit.id);
      else if (credit.amount >= MIN_FUNDING && !RETURN_WORDS.test(credit.description)) credits.push(credit);
    }

    const { streams, loose: extras } = toStreams(debits);
    const drafts = toDrafts(streams, credits);

    // Each deposit goes to the position that starts soonest after it.
    const fundingOf = new Map<Draft, Txn>();
    for (const credit of [...credits].reverse()) {
      const next = drafts
        .filter((d) => !fundingOf.has(d))
        .filter((d) => { const wait = daysBetween(credit.date, d.rows[0].date); return wait >= 0 && wait <= FUNDING_WINDOW; })
        .sort((a, b) => a.rows[0].date.localeCompare(b.rows[0].date))[0];
      if (next) fundingOf.set(next, credit);
      else unmatched.push({ lender, date: credit.date, amount: credit.amount, recent: daysBetween(credit.date, end) <= 14 });
    }

    const payoffOf = new Map<Draft, Txn>();
    for (const extra of extras) {
      const home = drafts.find((d) => {
        const last = d.rows[d.rows.length - 1].date;
        return !payoffOf.has(d) && -extra.amount >= usual(d.rows) * PAYOFF_MULTIPLE && extra.date >= last && daysBetween(last, extra.date) <= 45;
      });
      if (home) payoffOf.set(home, extra);
      else loose.push({ lender, date: extra.date, amount: -extra.amount, description: extra.description });
    }

    for (const [n, draft] of drafts.entries()) {
      const id = `${lender}#${n + 1}`;
      const dates = datesOf(draft.rows);
      const first = dates[0];
      const last = dates[dates.length - 1];
      const cadence = cadenceOf(datesOf(draft.segments[draft.segments.length - 1]));
      const payoffTxn = payoffOf.get(draft);
      const confirmed = txns.find((t) => t.id === confirmedFunding[id]);
      const fundingTxn = fundingOf.get(draft) ?? confirmed;
      const bounced = draft.rows.filter((r) => returned.has(r.id));
      const paid = draft.rows.filter((r) => !returned.has(r.id)).reduce((sum, r) => sum - r.amount, 0) - (payoffTxn?.amount ?? 0);
      const latest = draft.segments[draft.segments.length - 1];

      const missed = allMissed(draft.segments);
      const silentDates = cadence ? dueAfter(last, cadence, end) : [];
      const troubled = [...missed, ...silentDates];
      const fees = nsfFees.filter((f) => troubled.some((d) => Math.abs(daysBetween(d, f.date)) <= 2) || bounced.some((b) => Math.abs(daysBetween(b.date, f.date)) <= 3));

      const quiet = cadence !== null && silentDates.length >= SILENCE[cadence];
      const renewed = drafts.some((other) => {
        const f = other !== draft && fundingOf.get(other);
        return f && Math.abs(daysBetween(last, f.date)) <= 14 && other.rows[0].date > first;
      });
      const repaid = fundingTxn ? paid >= fundingTxn.amount * REPAID : false;
      const closed: Position["closed"] =
        payoffTxn ? "paid_off" : !quiet ? null : renewed ? "refinanced" : repaid ? "paid_off" : "stopped";
      const bouncedLate = bounced.some((b) => daysBetween(b.date, last) <= 10);
      const standing: Position["standing"] =
        !cadence || dates.length < 3 ? "too_few"
        : closed === "stopped" ? (bouncedLate || fees.some((f) => f.date >= addDays(last, -3)) ? "defaulted" : "stopped")
        : bounced.length > 0 || missed.length / (dates.length + missed.length) > 0.1 || (missed.length > 0 && fees.length > 0) ? "missed"
        : "on_schedule";

      positions.push({
        id, lender, status: closed ? "closed" : "active", closed, cadence, variable: draft.variable,
        payment: Math.round(usual(latest)), paid, first, last,
        payments: draft.rows.map((r) => ({ date: r.date, amount: -r.amount, returned: returned.has(r.id) })),
        funding: fundingTxn ? { date: fundingTxn.date, amount: fundingTxn.amount } : null,
        possibleFunding: fundingTxn ? null : possibleFunding(txns, roleOf, first, start, usual(draft.rows), claimed),
        changes: draft.changes,
        payoff: payoffTxn ? { date: payoffTxn.date, amount: -payoffTxn.amount } : null,
        expected: dates.length + missed.length, missed, silent: closed === "stopped" || !closed ? silentDates.length : 0,
        returned: bounced.length, nsf: fees.length, standing,
        evidence: [
          ...missed.map((date) => ({ date, type: "missed" as const, note: "No payment on a due date" })),
          ...bounced.map((b) => ({ date: b.date, type: "returned" as const, note: "Payment returned by the bank", amount: -b.amount })),
          ...fees.map((f) => ({ date: f.date, type: "nsf" as const, note: "Bank fee for insufficient funds or an overdraft", amount: -f.amount })),
        ].sort((a, b) => a.date.localeCompare(b.date)),
      });
    }
  }

  positions.sort((a, b) => a.first.localeCompare(b.first) || a.id.localeCompare(b.id));
  const months = Math.max(1, (daysBetween(start, end) + 1) / 30.4375);
  const funded = new Set([...claimed]);
  const revenue = txns
    .filter((t) => t.amount > 0 && !funded.has(t.id) && !RETURN_WORDS.test(t.description) && !["lender", "transfer"].includes(roleOf(t)?.role ?? ""))
    .reduce((sum, t) => sum + t.amount, 0);
  return {
    start, end, transactions: txns.length, positions,
    unmatched: unmatched.sort((a, b) => a.date.localeCompare(b.date)), loose,
    monthlyRevenue: Math.round(revenue / months),
    monthlyDebt: Math.round(positions.filter((p) => p.status === "active").reduce((sum, p) => sum + monthlyCost(p), 0)),
  };
}

export const monthlyCost = (p: Pick<Position, "payment" | "cadence">) => (p.cadence ? p.payment * PER_MONTH[p.cadence] : p.payment);

/** The biggest unexplained deposit shortly before payments began, if it stands out. */
function possibleFunding(
  txns: Txn[], roleOf: (t: Txn) => { role: string } | undefined, first: string, start: string, payment: number, taken: Set<string>,
): Position["possibleFunding"] {
  if (daysBetween(start, first) < 2) return null; // the advance predates the statements
  const credits = txns.filter((t) => t.amount > 0);
  const normal = median(credits.map((c) => c.amount));
  const best = credits
    .filter((c) => {
      const wait = daysBetween(c.date, first);
      return wait >= 1 && wait <= 14 && c.amount >= payment * 15 && c.amount >= normal * 3 && !roleOf(c) && !taken.has(c.id);
    })
    .sort((a, b) => b.amount - a.amount)[0];
  return best ? { txnId: best.id, date: best.date, amount: best.amount, description: best.description } : null;
}
