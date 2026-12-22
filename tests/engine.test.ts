import { describe, expect, it } from "vitest";
import { addDays, isBankDay, nextBankDay } from "@/lib/engine/dates";
import { cents, isoDate, mergeFiles, readLedger, type Row } from "@/lib/engine/ledger";
import { cadenceOf, lenderCandidates, payeeKey } from "@/lib/engine/payees";
import { analyze } from "@/lib/engine/positions";
import { balanceOf, forecast, planStack } from "@/lib/engine/stack";
import type { Roles } from "@/lib/engine/types";
import { readIdentified } from "@/lib/identify";
import { checkSources, Findings, mergeFindings } from "@/lib/lender-profile";
import { SAMPLE_ROLES, sampleLedger } from "@/lib/sample";
import sampleReports from "@/lib/sample-reports.json";

const row = (date: string, description: string, dollars: number): Row => ({ date, description, amount: Math.round(dollars * 100), account: "" });
const roles: Roles = { "ALPHA FUNDING": { role: "lender", lender: "Alpha" }, "BETA CAPITAL": { role: "lender", lender: "Beta" } };
const repeat = (from: string, n: number, step: number | "bank", description: string, dollars: number | ((i: number) => number)) => {
  const rows: Row[] = [];
  for (let i = 0, d = from; i < n; i++, d = step === "bank" ? nextBankDay(d) : addDays(d, step)) {
    rows.push(row(d, description, -(typeof dollars === "number" ? dollars : dollars(i))));
  }
  return rows;
};
const edges = (from: string, to: string) => [row(from, "CARD DEPOSIT", 100), row(to, "CARD DEPOSIT", 100)];
const run = (rows: Row[], confirmed = {}) => analyze(mergeFiles([rows]).txns, roles, confirmed);

describe("reading ledgers", () => {
  it("reads common money and date formats", () => {
    expect(["1,234.50", "$5", "(20.10)", "-3", "\u22124.00", "'-7", "12.00-", "abc", ""].map(cents)).toEqual([123450, 500, -2010, -300, -400, -700, -1200, null, null]);
    expect(["2026-01-05", "1/5/2026", "01/05/26", "2026-02-30", "soon"].map(isoDate)).toEqual(["2026-01-05", "2026-01-05", "2026-01-05", null, null]);
  });
  it("accepts signed, debit and credit, and direction columns", () => {
    expect(readLedger('Date,Description,Amount\n2026-01-05,"A, ""B""",-5').rows[0]).toMatchObject({ description: 'A, "B"', amount: -500 });
    expect(readLedger("Date,Description,Debit,Credit\n1/5/2026,x,5,\n1/6/2026,y,,7").rows.map((r) => r.amount)).toEqual([-500, 700]);
    expect(readLedger("date,description,amount,direction\n2026-01-05,x,5,DEBIT").rows[0].amount).toBe(-500);
    expect(readLedger("date,description,amount\n2026-01-05,x,5\nbad,y,1").skipped).toBe(1);
    expect(() => readLedger("a,b\n1,2")).toThrow(/date column/);
  });
  it("counts overlapping files once but keeps real repeats", () => {
    const twice = [row("2026-01-05", "FEE", -5), row("2026-01-05", "FEE", -5)];
    const merged = mergeFiles([twice, [twice[0], row("2026-01-06", "FEE", -5)]]);
    expect(merged.txns).toHaveLength(3);
    expect(merged.duplicates).toBe(1);
  });
});

describe("payees", () => {
  it("strips bank noise but keeps the name", () => {
    expect(payeeKey("ACH DEBIT ALPHA FUNDING LLC 0012345 CCD")).toBe("ALPHA FUNDING");
    expect(payeeKey("Returned Item ALPHA FUNDING Ref 9")).toBe("ALPHA FUNDING");
    expect(payeeKey("12345")).toBe("UNNAMED");
  });
  it("reads rhythm", () => {
    expect(cadenceOf(["2026-01-05", "2026-01-06", "2026-01-07"])).toBe("daily");
    expect(cadenceOf(["2026-01-05", "2026-01-12", "2026-01-20"])).toBe("weekly");
    expect(cadenceOf(["2026-01-05", "2026-02-05"])).toBe("monthly");
    expect(cadenceOf(["2026-01-05", "2026-03-05", "2026-03-15"])).toBeNull();
  });
  it("knows bank holidays", () => {
    expect(isBankDay("2026-11-26")).toBe(false);
    expect(isBankDay("2026-07-03")).toBe(true); // a Saturday holiday does not move
    expect(isBankDay("2027-07-05")).toBe(false); // Sunday the 4th is observed on Monday
    expect(nextBankDay("2026-12-24")).toBe("2026-12-28");
  });
  it("offers likely lenders first and leaves plain spending out", () => {
    const groups = lenderCandidates(mergeFiles([[...repeat("2026-01-05", 10, "bank", "ALPHA FUNDING", 200), row("2026-01-08", "HARDWARE STORE", -40)]]).txns);
    expect(groups.map((g) => g.key)).toEqual(["ALPHA FUNDING"]);
  });
});

describe("positions", () => {
  it("links funding to the payments that follow", () => {
    const { positions } = run([row("2026-01-02", "ALPHA FUNDING", 20000), ...repeat("2026-01-05", 30, "bank", "ALPHA FUNDING", 200)]);
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({ cadence: "daily", payment: 20000, paid: 600000, funding: { amount: 2000000 }, missed: [], standing: "on_schedule", status: "active" });
  });
  it("treats a renewal as a new position", () => {
    const { positions } = run([
      ...repeat("2026-01-05", 8, 7, "ALPHA FUNDING", 500), row("2026-02-25", "ALPHA FUNDING", 30000), ...repeat("2026-03-04", 8, 7, "ALPHA FUNDING", 900),
    ]);
    expect(positions.map((p) => [p.status, p.closed, p.payment])).toEqual([["closed", "refinanced", 50000], ["active", null, 90000]]);
  });
  it("treats a new amount without new funding as the same position", () => {
    const { positions } = run([...repeat("2026-01-05", 6, 7, "ALPHA FUNDING", 500), ...repeat("2026-02-17", 20, "bank", "ALPHA FUNDING", 100)]);
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({ cadence: "daily", payment: 10000, missed: [], changes: [{ from: 50000, to: 10000 }] });
  });
  it("separates two advances that run at the same time", () => {
    const { positions } = run([...repeat("2026-01-05", 12, 7, "ALPHA FUNDING", 500), ...repeat("2026-01-06", 12, 7, "ALPHA FUNDING", 820)]);
    expect(positions.map((p) => p.payment).sort()).toEqual([50000, 82000]);
  });
  it("reads payments that move with sales as one position", () => {
    const { positions } = run(repeat("2026-01-05", 30, "bank", "ALPHA FUNDING", (i) => 100 + ((i * 37) % 60)));
    expect(positions).toHaveLength(1);
    expect(positions[0].variable).toBe(true);
  });
  it("spots a payoff", () => {
    const { positions } = run([...repeat("2026-01-05", 8, 7, "ALPHA FUNDING", 500), row("2026-03-02", "ALPHA FUNDING", -9000), ...edges("2026-01-02", "2026-05-29")]);
    expect(positions[0]).toMatchObject({ status: "closed", closed: "paid_off", payoff: { amount: 900000 }, paid: 1300000, standing: "on_schedule" });
  });
  it("tells a default from payments that only stopped", () => {
    const payments = repeat("2026-01-05", 15, "bank", "ALPHA FUNDING", 200);
    expect(run([...payments, ...edges("2026-01-02", "2026-03-31")]).positions[0].standing).toBe("stopped");
    const last = payments[payments.length - 1].date;
    const bounced = run([...payments, row(nextBankDay(last), "RETURNED ITEM XYZ", 200), row(nextBankDay(last), "NSF FEE", -35), ...edges("2026-01-02", "2026-03-31")]).positions[0];
    expect(bounced).toMatchObject({ standing: "defaulted", returned: 1, paid: 280000 });
  });
  it("does not call silence at the end of the statements a problem too soon", () => {
    expect(run([...repeat("2026-01-05", 6, 7, "ALPHA FUNDING", 500), ...edges("2026-01-02", "2026-02-17")]).positions[0].status).toBe("active");
  });
  it("counts a skipped week once", () => {
    const rows = repeat("2026-01-05", 8, 7, "ALPHA FUNDING", 500).filter((r) => r.date !== "2026-02-02");
    expect(run(rows).positions[0]).toMatchObject({ missed: ["2026-02-02"], standing: "missed" });
  });
  it("suggests a likely deposit but never assumes it", () => {
    const rows = [
      ...repeat("2026-01-02", 20, "bank", "CARD SALES", 0).map((r) => ({ ...r, amount: 90000 })),
      row("2026-01-12", "INCOMING WIRE 55", 25000), ...repeat("2026-01-14", 10, 7, "ALPHA FUNDING", 900),
    ];
    const first = run(rows);
    expect(first.positions[0]).toMatchObject({ funding: null, possibleFunding: { amount: 2500000 } });
    const { txnId } = first.positions[0].possibleFunding!;
    const second = run(rows, { [first.positions[0].id]: txnId });
    expect(second.positions[0].funding).toMatchObject({ amount: 2500000 });
    expect(second.monthlyRevenue).toBeLessThan(first.monthlyRevenue);
  });
  it("reports funding with no payments", () => {
    const { unmatched } = run([row("2026-01-05", "BETA CAPITAL", 10000), row("2026-03-25", "BETA CAPITAL", 8000), ...edges("2026-01-02", "2026-03-31")]);
    expect(unmatched.map((u) => u.recent)).toEqual([false, true]);
  });
  it("copes with nothing to find", () => {
    expect(run(edges("2026-01-02", "2026-02-02"))).toMatchObject({ positions: [], monthlyDebt: 0 });
  });
});

describe("the example", () => {
  const a = analyze(sampleLedger(), SAMPLE_ROLES);
  const factors = { "Forward Financing": { low: 1.39, high: 1.39, source: "contract" as const } };
  it("shows one healthy and one struggling advance", () => {
    expect(a.positions.map((p) => [p.lender, p.standing, p.returned, p.missed, p.changes.length])).toEqual([
      ["OnDeck", "on_schedule", 0, [], 0], ["Forward Financing", "missed", 1, ["2026-10-28"], 1],
    ]);
  });
  it("cites a listed source for every claim", () => {
    for (const r of sampleReports) {
      const urls = new Set(r.sources.map((s) => s.url));
      for (const f of r.facts) expect(f.sources.every((u) => urls.has(u)), f.claim).toBe(true);
      expect(Findings.parse(r).facts).toHaveLength(r.facts.length);
    }
  });
  it("plans the stack with sums that hold", () => {
    const offer = { advance: 50_000_00, factor: 1.3, months: 9, cadence: "weekly" as const, cap: 0.25 };
    const plan = planStack(a, factors, offer);
    const add = plan.options.find((o) => o.kind === "add")!;
    expect(add).toMatchObject({ place: 3, fits: false });
    expect(add.burden).toBeCloseTo((a.monthlyDebt + (plan.payment * 52) / 12) / a.monthlyRevenue, 6);
    const forward = a.positions[1];
    const owed = balanceOf(forward, a.end, factors)!;
    expect(owed.high).toBe(Math.round(48_500_00 * 1.39) - forward.paid);
    expect(plan.options.find((o) => o.id === `replace:${forward.id}`)!.net).toBe(offer.advance - owed.high);
    // The suggested size really does fit, and is not needlessly small.
    expect(planStack(a, factors, { ...offer, advance: plan.room }).options[0].fits).toBe(true);
    expect(planStack(a, factors, { ...offer, advance: plan.room + 500_00 }).options[0].fits).toBe(false);
  });
  it("never forecasts more than is owed", () => {
    const f = forecast(a, factors);
    for (const p of a.positions) {
      const due = f.months.reduce((n, m) => n + (m.byPosition[p.id] ?? 0), 0);
      expect(due).toBeGreaterThan(0);
      expect(due).toBeLessThanOrEqual(balanceOf(p, a.end, factors)!.high);
    }
    expect(f.months.reduce((n, m) => n + m.total, 0)).toBe(f.total);
  });
});

describe("what the AI returns", () => {
  const findings = (over: object) => Findings.parse({
    found: true, facts: [
      { topic: "stacking", claim: "Forbids it.", basis: "contract", sources: ["https://www.example.com/a/"] },
      { topic: "pricing", claim: "Invented.", basis: "lender", sources: ["https://never-seen.example/x"] },
      { topic: "nonsense", claim: "Bad shape", sources: [] },
    ], ...over,
  });
  it("drops claims whose page was never seen", () => {
    const out = checkSources(findings({ factor: { low: 1.2, high: 1.4, source: "https://never-seen.example/x", basis: "published" } }), [{ url: "https://example.com/a", title: "A" }]);
    expect(out.findings.facts.map((f) => f.claim)).toEqual(["Forbids it."]);
    expect(out).toMatchObject({ dropped: 1, sources: [{ url: "https://example.com/a" }], findings: { factor: null } });
  });
  it("rejects an APR given as a factor and unsafe links", () => {
    const seen = [{ url: "https://example.com/a", title: "A" }];
    const out = checkSources(findings({ factor: { low: 35, high: 60, source: "https://example.com/a" }, website: "javascript:alert(1)" }), seen);
    expect(out.findings).toMatchObject({ factor: null, website: null });
  });
  it("joins passes", () => {
    const merged = mergeFindings([findings({ kind: "unknown" }), findings({ kind: "mca_funder", legal_name: "A LLC" })]);
    expect(merged).toMatchObject({ kind: "mca_funder", legal_name: "A LLC" });
    expect(merged.facts).toHaveLength(4);
  });
  it("flags payees the model skipped or doubted, and ignores ones it made up", () => {
    const group = (key: string) => ({ key, example: key, debits: 3, usualDebit: 1, cadence: null, credits: 0, largestCredit: 0 });
    const out = readIdentified({ payees: [{ key: "A", role: "lender", lender: "Alpha", sure: true }, { key: "B", role: "other", sure: false }, { key: "Z", role: "lender" }] }, ["A", "B", "C"].map(group));
    expect(out).toEqual({ roles: { A: { role: "lender", lender: "Alpha" }, B: { role: "other" } }, unsure: ["B", "C"] });
  });
});
