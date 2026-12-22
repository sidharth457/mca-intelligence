import { useState } from "react";
import type { Factors } from "@/lib/engine/stack";
import { forecast, FORECAST_MONTHS } from "@/lib/engine/stack";
import type { Analysis } from "@/lib/engine/types";
import { compact, fullDay, month, pct, usd } from "./format";
import { hue } from "./labels";

/** What was paid, then what is already committed, on one scale. */
export function Forecast({ analysis, factors, lenders }: { analysis: Analysis; factors: Factors; lenders: string[] }) {
  const [hover, setHover] = useState<string | null>(null);
  const plan = forecast(analysis, factors);
  const lenderOf = new Map(analysis.positions.map((p) => [p.id, p.lender]));
  const cells = new Map<string, { paid: Record<string, number>; due: Record<string, number> }>();
  const cell = (m: string) => { if (!cells.has(m)) cells.set(m, { paid: {}, due: {} }); return cells.get(m)!; };
  const add = (to: Record<string, number>, lender: string, n: number) => { to[lender] = (to[lender] ?? 0) + n; };
  for (const p of analysis.positions) for (const q of p.payments) if (!q.returned) add(cell(q.date.slice(0, 7)).paid, p.lender, q.amount);
  for (const m of plan.months) for (const [id, n] of Object.entries(m.byPosition)) add(cell(m.month).due, lenderOf.get(id)!, n);
  const months = [...cells].sort(([a], [b]) => a.localeCompare(b));
  if (months.length === 0) return <p className="empty">No payments to forecast.</p>;

  const total = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
  const most = Math.max(...months.map(([, c]) => total(c.paid) + total(c.due)));
  const names = lenders.filter((l) => analysis.positions.some((p) => p.lender === l));
  const next = months.filter(([, c]) => total(c.due) > 0);
  return (
    <>
      <div className="panel">
        <div className="panel-head">
          <div><h2>{usd(plan.total)} already committed over the next {FORECAST_MONTHS} months</h2>
            <p className="muted">Current positions only, at the pace on {fullDay(analysis.end)}. Your own advance is not included.</p></div>
          <ul className="key">{names.map((l) => <li key={l}><i style={{ background: hue(lenders, l) }} />{l}</li>)}<li><i className="due" />Still to come</li></ul>
        </div>
        <div className="bars" onPointerLeave={() => setHover(null)}>
          {months.map(([m, c]) => (
            <div key={m} className="bar" onPointerEnter={() => setHover(m)}>
              <span className="bar-total">{compact(total(c.paid) + total(c.due))}</span>
              <div className="stackbar" style={{ height: `${((total(c.paid) + total(c.due)) / most) * 100}%` }}>
                {(["due", "paid"] as const).flatMap((kind) => names.filter((l) => c[kind][l]).map((l) => (
                  <i key={kind + l} className={kind} style={{ flexGrow: c[kind][l], ["--c" as string]: hue(lenders, l) }} />
                )))}
              </div>
              <span>{month(m)}</span>
              {hover === m && (
                <div className="tip">
                  {(["paid", "due"] as const).flatMap((kind) => names.filter((l) => c[kind][l]).map((l) => <div key={kind + l}><b>{usd(c[kind][l])}</b> {l}{kind === "due" ? ", to come" : ""}</div>))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <table>
        <thead><tr><th>Month</th>{names.map((l) => <th className="num" key={l}>{l}</th>)}<th className="num">Total due</th><th className="num">Share of revenue</th></tr></thead>
        <tbody>{next.map(([m, c]) => (
          <tr key={m}><td>{month(m)} {m.slice(0, 4)}</td>{names.map((l) => <td className="num" key={l}>{c.due[l] ? usd(c.due[l]) : "0"}</td>)}<td className="num">{usd(total(c.due))}</td><td className="num">{analysis.monthlyRevenue > 0 ? pct(total(c.due) / analysis.monthlyRevenue) : "Unknown"}</td></tr>
        ))}</tbody>
      </table>
      <p className="muted small">Uses the higher balance estimate. A position whose advance was not seen has no known end, so it runs for the full {FORECAST_MONTHS} months. Assumes revenue stays at its average.</p>
    </>
  );
}
