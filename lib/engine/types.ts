export interface Txn {
  id: string;
  date: string;
  description: string;
  /** Signed cents: money in is positive. */
  amount: number;
  account: string;
}

export type Cadence = "daily" | "weekly" | "biweekly" | "monthly";

/** What a payee is, as decided by the AI or corrected by the user. */
export interface PayeeRole {
  role: "lender" | "transfer" | "other";
  /** Shared by every payee that is the same lender. */
  lender?: string;
}
export type Roles = Record<string, PayeeRole>;

export type Standing = "on_schedule" | "missed" | "stopped" | "defaulted" | "too_few";

export interface Evidence {
  date: string;
  type: "missed" | "returned" | "nsf";
  note: string;
  amount?: number;
}

export interface Position {
  id: string;
  lender: string;
  status: "active" | "closed";
  closed: "paid_off" | "refinanced" | "stopped" | null;
  cadence: Cadence | null;
  /** Payments move with sales instead of repeating one amount. */
  variable: boolean;
  /** Latest usual payment, in cents, as a positive number. */
  payment: number;
  paid: number;
  payments: { date: string; amount: number; returned: boolean }[];
  first: string;
  last: string;
  funding: { date: string; amount: number } | null;
  /** A deposit that may be the funding, for a person to confirm. */
  possibleFunding: { txnId: string; date: string; amount: number; description: string } | null;
  changes: { date: string; from: number; to: number }[];
  payoff: { date: string; amount: number } | null;
  expected: number;
  missed: string[];
  silent: number;
  returned: number;
  nsf: number;
  standing: Standing;
  evidence: Evidence[];
}

export interface UnmatchedFunding {
  lender: string;
  date: string;
  amount: number;
  /** Too close to the end of the statements for payments to have started. */
  recent: boolean;
}

export interface Analysis {
  start: string;
  end: string;
  transactions: number;
  positions: Position[];
  unmatched: UnmatchedFunding[];
  /** Lender debits that fit no position. */
  loose: { lender: string; date: string; amount: number; description: string }[];
  /** Average monthly deposits after removing funding, transfers and returns. */
  monthlyRevenue: number;
  /** Average monthly cost of the active positions. */
  monthlyDebt: number;
}
