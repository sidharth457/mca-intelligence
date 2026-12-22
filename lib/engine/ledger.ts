import type { Txn } from "./types";

/** Splits CSV text into rows, honouring quotes and line breaks inside them. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (src[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length > 0) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export function cents(raw: string | undefined): number | null {
  const s = (raw ?? "").trim().replace(/\u2212/g, "-").replace(/^'/, "");
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s) || /^-|-$/.test(s) || /\bDR\b/i.test(s);
  const digits = s.replace(/[^\d.]/g, "");
  if (!/^\d*\.?\d*$/.test(digits) || !/\d/.test(digits)) return null;
  const value = Math.round(Number(digits) * 100);
  return negative ? -value : value;
}

export function isoDate(raw: string | undefined): string | null {
  const s = (raw ?? "").trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  const us = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})$/.exec(s);
  const [y, m = "", d = ""] = iso ? [iso[1], iso[2], iso[3]] : us ? [us[3].length === 2 ? `20${us[3]}` : us[3], us[1], us[2]] : [];
  if (!y) return null;
  const out = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const parsed = new Date(`${out}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(out) ? out : null;
}

export type Row = Omit<Txn, "id">;
export class LedgerError extends Error {}

export function readLedger(text: string): { rows: Row[]; skipped: number } {
  const [head = [], ...body] = parseCsv(text);
  const names = head.map((h) => h.trim().toLowerCase().replace(/[^a-z]+/g, "_").replace(/^_|_$/g, ""));
  const col = (...options: string[]) => names.findIndex((n) => options.includes(n));
  const date = col("date", "transaction_date", "posted_date", "posting_date", "post_date");
  const description = col("description", "memo", "details", "transaction_description", "name");
  const amount = col("amount", "transaction_amount");
  const debit = col("debit", "debits", "withdrawal", "withdrawals", "money_out");
  const credit = col("credit", "credits", "deposit", "deposits", "money_in");
  const direction = col("direction", "type", "transaction_type");
  const account = col("account", "account_number", "account_name", "account_id");
  if (date < 0 || description < 0 || (amount < 0 && debit < 0 && credit < 0)) {
    throw new LedgerError("This CSV needs a date column, a description column, and an amount column (or debit and credit).");
  }
  let skipped = 0;
  const rows: Row[] = [];
  for (const r of body) {
    const when = isoDate(r[date]);
    let value = amount >= 0 ? cents(r[amount]) : null;
    if (amount < 0) {
      const out = cents(r[debit]);
      const into = cents(r[credit]);
      value = out ? -Math.abs(out) : into === null ? null : Math.abs(into);
    } else if (value !== null && direction >= 0) {
      const way = (r[direction] ?? "").trim().toLowerCase();
      if (/^(debit|dr|out|outflow|withdrawal)$/.test(way)) value = -Math.abs(value);
      if (/^(credit|cr|in|inflow|deposit)$/.test(way)) value = Math.abs(value);
    }
    if (!when || !value) { skipped++; continue; }
    rows.push({ date: when, description: (r[description] ?? "").trim(), amount: value, account: (r[account] ?? "").trim() });
  }
  if (rows.length === 0) throw new LedgerError("No usable rows were found in this CSV.");
  return { rows, skipped };
}

const keyOf = (r: Row) => `${r.account}|${r.date}|${r.amount}|${r.description.toLowerCase().replace(/\s+/g, " ")}`;

/**
 * Joins several files. A row that appears in two files is one transaction seen
 * twice; a row repeated inside one file really happened twice.
 */
export function mergeFiles(files: Row[][]): { txns: Txn[]; duplicates: number } {
  const most = new Map<string, Row[]>();
  let total = 0;
  for (const file of files) {
    const here = new Map<string, Row[]>();
    for (const row of file) {
      total++;
      const key = keyOf(row);
      here.set(key, [...(here.get(key) ?? []), row]);
    }
    for (const [key, rows] of here) if (rows.length > (most.get(key)?.length ?? 0)) most.set(key, rows);
  }
  const txns = [...most.values()].flat()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((row, i) => ({ ...row, id: `t${i}` }));
  return { txns, duplicates: total - txns.length };
}
