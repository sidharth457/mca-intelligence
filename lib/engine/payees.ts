import { daysBetween } from "./dates";
import type { Cadence, Txn } from "./types";

/** Words banks add around a name. They say nothing about who was paid. */
const NOISE = new Set(
  ("ELECTRONIC WITHDRAWAL DEPOSIT EXTERNAL INTERNAL ACH ACHPAYMENT WIRE CREDIT DEBIT PAYMENT PAYMENTS PMTS PMT PYMT " +
    "RECURRING PURCHASE PREAUTH PREAUTHORIZED REF TO FROM ORIG NAME NBR DESCR DESC ENTRY SEC CCD PPD WEB TEL POS COLL EFT " +
    "ONLINE BANKING LLC INC CORP LTD CO LP THE ID DAILY WEEKLY RETURNED RETURN ITEM REVERSAL REJECTED INCOMING OUTGOING IND TRN " +
    "COMPANY DATE TRACE").split(" "),
);

/** A short, stable name for who is on the other side of a transaction. */
export function payeeKey(description: string): string {
  const tokens = description
    .toUpperCase()
    .replace(/[A-Z0-9]*\d[A-Z0-9]*/g, " ")
    .replace(/[^A-Z& ]/g, " ")
    .split(/\s+/)
    .map((t) => (/.{4,}(CCD|PPD)$/.test(t) ? t.slice(0, -3) : t))
    .filter((t) => t && t !== "&" && !NOISE.has(t) && !/X{3}/.test(t));
  const unique = tokens.filter((t, i) => tokens.indexOf(t) === i);
  return unique.slice(0, 4).join(" ") || "UNNAMED";
}

export const RETURN_WORDS = /\b(return(ed)?|reject(ed)?|revers(al|ed)|bounced?|nsf|insufficient|uncollected)\b/i;
export const NSF_FEE = /\b(nsf|insufficient\s+funds?|returned?\s+item|uncollected\s+funds|overdraft|od\s+fee)\b/i;

export const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length === 0 ? 0 : sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const RHYTHMS: [Cadence, number, number][] = [["daily", 1, 4], ["weekly", 5, 9], ["biweekly", 12, 17], ["monthly", 26, 35]];

/** Reads the rhythm from the usual gap between payment dates. */
export function cadenceOf(dates: string[]): Cadence | null {
  const days = [...new Set(dates)].sort();
  if (days.length < 2) return null;
  const gaps = days.slice(1).map((d, i) => daysBetween(days[i], d));
  const gap = median(gaps);
  const rhythm = RHYTHMS.find(([, low, high]) => gap >= low && gap <= high);
  // An average can land in range by accident, so most gaps must be in it too.
  if (!rhythm || gaps.filter((g) => g >= rhythm[1] && g <= rhythm[2]).length * 2 < gaps.length) return null;
  return rhythm[0] === "daily" && days.length < 3 ? null : rhythm[0];
}

export interface PayeeGroup {
  key: string;
  example: string;
  debits: number;
  usualDebit: number;
  cadence: Cadence | null;
  credits: number;
  largestCredit: number;
}

const FUNDER_WORDS = /\b(capital|fund(ing|ers?|s)?|advance|financ\w*|lend\w*|loans?|credit|merchant|servic\w*|mca|kapital)\b/i;
/** Enough for a busy year of statements, small enough for one question. */
const MAX_GROUPS = 150;

/** Payees that could be a lender, most likely first. The rest never leave the browser. */
export function lenderCandidates(txns: Txn[]): PayeeGroup[] {
  const byKey = new Map<string, Txn[]>();
  for (const t of txns) {
    if (t.amount < 0 && NSF_FEE.test(t.description)) continue;
    const key = payeeKey(t.description);
    byKey.set(key, [...(byKey.get(key) ?? []), t]);
  }
  const scored = [...byKey].map(([key, rows]) => {
    const debits = rows.filter((r) => r.amount < 0);
    const credits = rows.filter((r) => r.amount > 0);
    const group: PayeeGroup = {
      key,
      example: rows[0].description.slice(0, 120),
      debits: debits.length,
      usualDebit: median(debits.map((d) => -d.amount)),
      cadence: cadenceOf(debits.map((d) => d.date)),
      credits: credits.length,
      largestCredit: Math.max(0, ...credits.map((c) => c.amount)),
    };
    const named = FUNDER_WORDS.test(key);
    const score =
      (named ? 4 : 0) +
      (group.cadence && debits.length >= 3 ? (group.cadence === "daily" || group.cadence === "weekly" ? 3 : 1) : 0) +
      (debits.length > 0 && credits.length > 0 ? 1 : 0) +
      (group.largestCredit >= 250_000 ? 1 : 0);
    return { group, score };
  });
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || b.group.debits - a.group.debits)
    .slice(0, MAX_GROUPS)
    .map((s) => s.group);
}
