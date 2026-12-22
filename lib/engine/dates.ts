/** Dates are ISO strings outside this file and whole UTC days inside it. */
const DAY = 86_400_000;
export const toDay = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);
export const toIso = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => toDay(b) - toDay(a);
export const addDays = (iso: string, n: number) => toIso(toDay(iso) + n);
const weekday = (day: number) => new Date(day * DAY).getUTCDay();

const holidays = new Map<number, Set<number>>();
/** Federal Reserve holidays. Banks do not post ACH debits on these. */
function holidaysIn(year: number): Set<number> {
  const cached = holidays.get(year);
  if (cached) return cached;
  const at = (month: number, date: number) => Math.round(Date.UTC(year, month - 1, date) / DAY);
  const nth = (month: number, dow: number, n: number) => {
    const first = at(month, 1);
    return first + ((dow - weekday(first) + 7) % 7) + (n - 1) * 7;
  };
  const lastMonday = (month: number) => {
    const last = at(month + 1, 1) - 1;
    return last - ((weekday(last) + 6) % 7);
  };
  // The Fed observes Sunday holidays on Monday and does not move Saturday ones.
  const fixed = [at(1, 1), at(6, 19), at(7, 4), at(11, 11), at(12, 25)].map((d) => (weekday(d) === 0 ? d + 1 : d));
  const all = new Set([
    ...fixed, nth(1, 1, 3), nth(2, 1, 3), lastMonday(5), nth(9, 1, 1), nth(10, 1, 2), nth(11, 4, 4),
  ]);
  holidays.set(year, all);
  return all;
}

export function isBankDay(iso: string): boolean {
  const day = toDay(iso);
  const dow = weekday(day);
  return dow !== 0 && dow !== 6 && !holidaysIn(Number(iso.slice(0, 4))).has(day);
}

export function nextBankDay(iso: string): string {
  let next = addDays(iso, 1);
  while (!isBankDay(next)) next = addDays(next, 1);
  return next;
}

/** Same date `n` months later, held to the end of shorter months. */
export function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
