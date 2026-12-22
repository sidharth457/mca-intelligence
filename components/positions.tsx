import { type Factors, balanceOf } from "@/lib/engine/stack";
import type { Analysis } from "@/lib/engine/types";
import { count, day, fullDay, usd } from "./format";
import { CADENCE, closedText, hue, STANDING, Tag } from "./labels";
import { Timeline, TimelineKey } from "./timeline";

export function Positions({ analysis, lenders, factors, onConfirmFunding, onOpenLender }: {
  analysis: Analysis;
  lenders: string[];
  factors: Factors;
  onConfirmFunding: (positionId: string, txnId: string) => void;
  onOpenLender: (lender: string) => void;
}) {
  if (analysis.positions.length === 0) {
    return <p className="empty">No advances were found in these statements. If a lender was missed, name it under Review.</p>;
  }
  return (
    <>
      <div className="panel">
        <div className="panel-head"><h2>Every payment, {day(analysis.start)} to {fullDay(analysis.end)}</h2><TimelineKey /></div>
        <Timeline analysis={analysis} lenders={lenders} />
      </div>
      <div className="positions">
        {analysis.positions.map((p) => {
          const balance = balanceOf(p, analysis.end, factors);
          const standing = STANDING[p.standing];
          const change = p.changes.at(-1);
          return (
            <article key={p.id}>
              <header>
                <h3><i style={{ background: hue(lenders, p.lender) }} />{p.lender}</h3>
                <Tag tone={standing.tone}>{standing.label}</Tag>
                <span className="muted">{closedText(p)}</span>
                <button className="link" type="button" onClick={() => onOpenLender(p.lender)}>About this lender</button>
              </header>
              <dl className="facts">
                <div><dt>Advance</dt><dd>{p.funding ? usd(p.funding.amount) : "Not seen"}</dd><small>{p.funding ? fullDay(p.funding.date) : "Before these statements, or not matched"}</small></div>
                <div><dt>{p.variable ? "Usual payment" : "Payment"}</dt><dd>{usd(p.payment, true)}</dd><small>{p.cadence ? CADENCE[p.cadence] : "No clear rhythm"}{p.variable && ", moves with sales"}</small></div>
                <div><dt>Paid so far</dt><dd>{usd(p.paid)}</dd><small>{count(p.payments.length - p.returned, "payment")}</small></div>
                <div>
                  <dt>Still owed</dt>
                  <dd>{p.status === "closed" ? "None" : !balance ? "Unknown" : balance.low === balance.high ? `~${usd(balance.high)}` : `${usd(balance.low)} to ${usd(balance.high)}`}</dd>
                  <small>{p.status === "closed" ? closedText(p) : balance ? `Estimate at ${factorText(balance.factor)}` : "The advance amount is needed"}</small>
                </div>
              </dl>
              {change && <p>The payment went from {usd(change.from, true)} to {usd(change.to, true)} on {fullDay(change.date)}.</p>}
              {p.silent > 0 && <p>{count(p.silent, "payment")} due since {fullDay(p.last)} did not appear.</p>}
              {p.possibleFunding && (
                <p className="ask">
                  <span>{usd(p.possibleFunding.amount)} arrived on {fullDay(p.possibleFunding.date)} as “{p.possibleFunding.description}”. Is that this advance?</span>
                  <button className="quiet small-button" type="button" onClick={() => onConfirmFunding(p.id, p.possibleFunding!.txnId)}>Yes, use it</button>
                </p>
              )}
              {p.evidence.length > 0 && (
                <details>
                  <summary>{count(p.evidence.length, "warning sign")}</summary>
                  <ul>{p.evidence.map((e, i) => <li key={i}><time>{fullDay(e.date)}</time>{e.note}{e.amount ? `, ${usd(e.amount, true)}` : ""}</li>)}</ul>
                </details>
              )}
            </article>
          );
        })}
      </div>
    </>
  );
}

export function factorText(f: { low: number; high: number; source: string | null }) {
  const value = f.low === f.high ? `${f.low}` : `${f.low} to ${f.high}`;
  return `${value} factor, ${f.source === "published" ? "from research" : f.source === "contract" ? "from one contract" : f.source === "you" ? "set by you" : "our assumption"}`;
}
