import type { Cadence, Position, Standing } from "@/lib/engine/types";

export const STANDING: Record<Standing, { label: string; tone: "good" | "warn" | "bad" | "quiet" }> = {
  on_schedule: { label: "On schedule", tone: "good" },
  missed: { label: "Missed payments", tone: "warn" },
  stopped: { label: "Payments stopped", tone: "warn" },
  defaulted: { label: "Likely default", tone: "bad" },
  too_few: { label: "Too few payments to judge", tone: "quiet" },
};
export const CADENCE: Record<Cadence, string> = { daily: "a day", weekly: "a week", biweekly: "every two weeks", monthly: "a month" };
export const STANCE = {
  prohibits: { label: "Forbids stacking", tone: "bad" },
  restricts: { label: "Restricts stacking", tone: "warn" },
  discourages: { label: "Speaks against stacking", tone: "warn" },
  allows: { label: "Accepts stacking", tone: "good" },
  unknown: { label: "Stacking stance not found", tone: "quiet" },
} as const;
export const KIND = {
  mca_funder: "Buys receivables (MCA)", loan_lender: "Makes loans, not MCAs", both: "MCAs and loans", marketplace: "Marketplace", unknown: "Type not found",
} as const;

const PATHS = { good: "M5 10.5l3 3 7-7.5", warn: "M10 5v6M10 14.4v.2", bad: "M6 6l8 8M14 6l-8 8", quiet: "M5 10h10" };
/** Shape and words carry the meaning, so colour is never the only signal. */
export function Tag({ tone, children }: { tone: keyof typeof PATHS; children: React.ReactNode }) {
  return (
    <span className={`tag ${tone}`}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d={PATHS[tone]} /></svg>
      {children}
    </span>
  );
}

export function closedText(p: Position): string {
  return p.closed === "paid_off" ? "Paid off" : p.closed === "refinanced" ? "Renewed into a new advance" : p.closed === "stopped" ? "Stopped" : "Active";
}

/** Fixed order, so a lender keeps its colour everywhere. Past five, they share grey. */
export const hue = (lenders: string[], lender: string) => {
  const i = lenders.indexOf(lender);
  return i >= 0 && i < 5 ? `var(--s${i + 1})` : "var(--s-other)";
};
