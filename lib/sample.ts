import { addDays, isBankDay } from "./engine/dates";
import { mergeFiles, type Row } from "./engine/ledger";
import type { Roles } from "./engine/types";

/** An invented merchant. The lenders are real, but these transactions never happened. */
const START = "2026-06-01";
const END = "2026-11-30";
export const SAMPLE_ROLES: Roles = {
  "ONDECK CAPITAL": { role: "lender", lender: "OnDeck" },
  "FORWARD FINANCING": { role: "lender", lender: "Forward Financing" },
  "TRANSFER SAVINGS SWEEP": { role: "transfer" },
};
export const SAMPLE_UNSURE = ["NORTHGATE CAPITAL"];

export function sampleLedger() {
  const rows: Row[] = [];
  const add = (date: string, description: string, dollars: number) =>
    rows.push({ date, description, amount: Math.round(dollars * 100), account: "Example 0001" });
  // Repeatable noise, so the example is the same for everyone.
  let seed = 7;
  const wobble = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

  let bankDay = 0;
  for (let d = START; d <= END; d = addDays(d, 1)) {
    if (!isBankDay(d)) continue;
    bankDay++;
    const slump = d >= "2026-10-12" && d <= "2026-11-06" ? 0.62 : 1;
    add(d, `CARD SETTLEMENT DEP ${4000 + bankDay}`, 3900 * slump * (1 + 0.28 * wobble()));
    if (bankDay % 5 === 2) add(d, "FOOD WHOLESALE SUPPLY", -(5200 + 700 * wobble()));
    if (bankDay % 10 === 4) add(d, "PAYROLL SERVICE BATCH", -(14800 + 900 * wobble()));
    if (d.endsWith("-02") || (d.endsWith("-04") && !isBankDay(addDays(d, -2)))) add(d, "MAIN STREET PROPERTIES RENT", -6400);
    if (/-(15|16|17)$/.test(d) && isBankDay(d) && !rows.some((r) => r.date.slice(0, 7) === d.slice(0, 7) && r.description.startsWith("NORTHGATE"))) add(d, "NORTHGATE CAPITAL ACH", -845);
    if (bankDay % 30 === 12) add(d, "ONLINE TRANSFER SAVINGS SWEEP", 2500);
  }
  const weekly = (from: string, to: string, description: string, dollars: number, skip: string[] = []) => {
    for (let due = from; due <= to; due = addDays(due, 7)) {
      let d = due;
      while (!isBankDay(d)) d = addDays(d, 1);
      if (!skip.includes(due)) add(d, description, -dollars);
    }
  };
  add("2026-06-16", "ONDECK CAPITAL ACH CREDIT", 60000);
  weekly("2026-06-24", END, "ONDECK CAPITAL ACH PMT", 1450);
  add("2026-09-09", "FORWARD FINANCING ACH CREDIT", 48500);
  weekly("2026-09-16", "2026-10-21", "FORWARD FINANCING ACH", 1737.5);
  add("2026-10-22", "RETURNED ITEM FORWARD FINANCING ACH", 1737.5);
  add("2026-10-22", "INSUFFICIENT FUNDS FEE", -36);
  add("2026-10-28", "INSUFFICIENT FUNDS FEE", -36);
  for (let d = "2026-11-02"; d <= END; d = addDays(d, 1)) if (isBankDay(d)) add(d, "FORWARD FINANCING ACH", -347.5);
  return mergeFiles([rows]).txns;
}
