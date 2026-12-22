import type { Advice } from "@/lib/advice";
import type { Factors, Offer, StackOption, StackPlan } from "@/lib/engine/stack";
import { balanceOf } from "@/lib/engine/stack";
import type { Analysis, Cadence } from "@/lib/engine/types";
import { compact, fullDay, pct, usd } from "./format";
import { CADENCE, STANDING, Tag } from "./labels";
import { factorText } from "./positions";

export type AdviceState = { state: "running" } | { state: "failed"; message: string } | { state: "done"; advice: Advice; stale: boolean } | null;

export function Stack({ analysis, plan, offer, factors, advice, researched, onOffer, onFactor, onAdvise }: {
  analysis: Analysis;
  plan: StackPlan;
  offer: Offer;
  factors: Factors;
  advice: AdviceState;
  researched: { done: number; all: number };
  onOffer: (offer: Offer) => void;
  onFactor: (lender: string, factor: number | null) => void;
  onAdvise: () => void;
}) {
  const active = analysis.positions.filter((p) => p.status === "active");
  const owed = [...new Set(active.map((p) => p.lender))];
  const trouble = [...new Set(analysis.positions.filter((p) => ["missed", "stopped", "defaulted"].includes(p.standing)).map((p) => `${p.lender} (${STANDING[p.standing].label.toLowerCase()})`))];
  const pick = advice?.state === "done" && !advice.stale ? advice.advice.option : null;
  const set = (key: keyof Offer, scale = 1) => (event: React.ChangeEvent<HTMLInputElement>) => {
    const value = event.target.valueAsNumber * scale;
    if (Number.isFinite(value) && value > 0) onOffer({ ...offer, [key]: value });
  };
  const top = Math.max(offer.cap * 1.6, ...plan.options.map((o) => (Number.isFinite(o.burden) ? o.burden : 0))) * 1.05;
  return (
    <>
      <form className="offer panel" onSubmit={(e) => e.preventDefault()}>
        <h2>Your offer</h2>
        <label>Advance ($)<input type="number" min={1000} step={1000} key={`a${offer.advance}`} defaultValue={offer.advance / 100} onBlur={set("advance", 100)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /></label>
        <label>Factor<input type="number" min={1.01} max={2} step={0.01} defaultValue={offer.factor} onChange={set("factor")} /></label>
        <label>Term (months)<input type="number" min={1} max={36} step={1} defaultValue={offer.months} onChange={set("months")} /></label>
        <label>Payments
          <select value={offer.cadence} onChange={(e) => onOffer({ ...offer, cadence: e.target.value as Cadence })}>
            <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="biweekly">Every two weeks</option><option value="monthly">Monthly</option>
          </select>
        </label>
        <label>Most of revenue (%)<input type="number" min={1} max={100} step={1} defaultValue={Math.round(offer.cap * 100)} onChange={set("cap", 0.01)} /></label>
        <p>Your payment would be <b>{usd(plan.payment)}</b> {CADENCE[offer.cadence]}. Existing advances already take <b>{pct(plan.now.burden)}</b> of {compact(analysis.monthlyRevenue)} monthly revenue.</p>
      </form>

      <section className="options" aria-label="Ways to structure the advance">
        <div className="panel-head">
          <h2>Ways to structure it</h2>
          <p className="muted">Share of monthly revenue going to advances. The line is your {pct(offer.cap)} limit.</p>
        </div>
        {trouble.length > 0 && <p className="notice">“Fits” only compares payments with revenue. This merchant has repayment trouble: {trouble.join(", ")}.</p>}
        {plan.options.map((o) => <Option key={o.id} option={o} cap={offer.cap} top={top} now={o.kind === "add" ? plan.now.burden : null} chosen={pick === o.id} />)}
        {plan.room > 0 ? (
          <p className="room">On these terms, up to <b>{usd(plan.room)}</b> fits under your limit with every current position still running.
            {plan.room !== offer.advance && <> <button className="link" type="button" onClick={() => onOffer({ ...offer, advance: plan.room })}>Use this size</button></>}
          </p>
        ) : <p className="room">Current positions already use up your limit, so nothing fits behind them on these terms.</p>}
        {plan.unknown.length > 0 && <p className="muted small">No payoff option for {plan.unknown.join(", ")}: the advance was not seen, so its balance is unknown.</p>}
      </section>

      {owed.length > 0 && (
        <section className="balances">
          <h2>What the estimates assume</h2>
          <table>
            <thead><tr><th>Lender</th><th>Factor used</th><th className="num">Still owed</th><th className="num">Clears by</th></tr></thead>
            <tbody>
              {active.map((p) => {
                const b = balanceOf(p, analysis.end, factors);
                return (
                  <tr key={p.id}>
                    <td>{p.lender}</td>
                    <td>{b ? <label className="factor"><input aria-label={`Factor for ${p.lender}`} type="number" min={1} max={2} step={0.01} placeholder="Set" key={factors[p.lender]?.source} defaultValue={b.factor.source === "you" ? b.factor.low : ""} onBlur={(e) => onFactor(p.lender, e.target.valueAsNumber >= 1 && e.target.valueAsNumber <= 2 ? e.target.valueAsNumber : null)} /> {factorText(b.factor)}</label> : "Advance not seen"}</td>
                    <td className="num">{!b ? "Unknown" : b.low === b.high ? usd(b.high) : `${usd(b.low)} to ${usd(b.high)}`}</td>
                    <td className="num">{b?.clears ? fullDay(b.clears) : "Unknown"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      <section className="advice">
        <div className="panel-head">
          <div>
            <h2>How to structure this deal</h2>
            <p className="muted">Claude weighs the options above against the repayment record and what research found about each lender.</p>
          </div>
          <button type="button" disabled={advice?.state === "running"} onClick={onAdvise}>{advice?.state === "running" ? "Weighing the options" : advice?.state === "done" ? "Advise again" : "Get advice"}</button>
        </div>
        {researched.done < researched.all && <p className="muted small">{researched.done} of {researched.all} lenders researched. Advice is better once all of them are.</p>}
        {advice?.state === "failed" && <p className="bad" role="alert">{advice.message}</p>}
        {advice?.state === "done" && <AdviceView advice={advice.advice} stale={advice.stale} />}
      </section>
    </>
  );
}

function Option({ option: o, cap, top, now, chosen }: { option: StackOption; cap: number; top: number; now: number | null; chosen: boolean }) {
  const wide = (share: number) => `${Math.min(100, (Math.min(share, top) / top) * 100)}%`;
  return (
    <div className={chosen ? "option chosen" : "option"}>
      <div>
        <h3>{o.title}</h3>
        <p className="muted small">{o.net < 0 ? `Your advance falls ${usd(-o.net)} short of the payoff.` : o.kind === "replace" ? `Leaves the merchant ${usd(o.net)}. ${o.note}` : o.note}</p>
      </div>
      <div className="meter" title={`${pct(o.burden)} of revenue`}>
        <span className={o.burden <= cap ? "" : "over"} style={{ width: wide(o.burden) }}>{now !== null && Number.isFinite(now) && <i style={{ width: `${Math.min(100, (now / o.burden) * 100)}%` }} />}</span>
        <em style={{ left: wide(cap) }} />
      </div>
      <b className="num">{pct(o.burden)}</b>
      <span className="place">{ordinal(o.place)} position{o.start && <small>from {fullDay(o.start)}</small>}</span>
      <Tag tone={o.fits ? "good" : "bad"}>{o.fits ? "Fits" : o.net < 0 ? "Too small" : "Over limit"}</Tag>
    </div>
  );
}

const ordinal = (n: number) => ["Zero", "First", "Second", "Third", "Fourth", "Fifth", "Sixth"][n] ?? `${n}th`;

function AdviceView({ advice: a, stale }: { advice: Advice; stale: boolean }) {
  const block = (title: string, items: string[]) => items.length > 0 && <section><h3>{title}</h3><ul>{items.map((t) => <li key={t}>{t}</li>)}</ul></section>;
  return (
    <div className={stale ? "advice-body stale" : "advice-body"}>
      {stale && <p className="notice">Something changed since this was written. Ask again for advice that matches.</p>}
      <p className="headline" role="status">{a.headline}</p>
      <div className="two">
        {block("Why", a.why)}
        {block("Structure it like this", a.structure)}
        {a.lenders.length > 0 && <section><h3>With each lender</h3><ul>{a.lenders.map((l) => <li key={l.name}><b>{l.name}.</b> {l.advice}</li>)}</ul></section>}
        {block("Get before funding", a.before_funding)}
        {block("Walk away if", a.walk_away_if)}
      </div>
      <p className="muted small">AI advice to support your decision, not legal advice.</p>
    </div>
  );
}

/** What the advice call is given: positions, options and research, with no merchant name. */
export const adviceRequest = (analysis: Analysis, plan: StackPlan, offer: Offer, factors: Factors, reports: Record<string, unknown>) => ({
  positions: analysis.positions.map((p) => {
    const b = balanceOf(p, analysis.end, factors);
    return {
      lender: p.lender, status: p.status, closed: p.closed, standing: STANDING[p.standing].label, payment: usd(p.payment, true), rhythm: p.cadence,
      advance: p.funding ? `${usd(p.funding.amount)} on ${p.funding.date}` : "not seen", paid: usd(p.paid), missed: p.missed.length, returned: p.returned, bank_fees_near_misses: p.nsf,
      payment_changes: p.changes.map((c) => `${usd(c.from, true)} to ${usd(c.to, true)} on ${c.date}`),
      still_owed: b ? `${usd(b.low)} to ${usd(b.high)} (${factorText(b.factor)})` : "unknown", clears: b?.clears ?? "unknown",
    };
  }),
  monthly_revenue: usd(analysis.monthlyRevenue), statements: `${analysis.start} to ${analysis.end}`,
  offer: { advance: usd(offer.advance), factor: offer.factor, months: offer.months, rhythm: offer.cadence, payment: usd(plan.payment), cap: pct(offer.cap) },
  largest_advance_that_fits_now: usd(plan.room),
  options: plan.options.map((o) => ({ id: o.id, title: o.title, place: o.place, burden: pct(o.burden), fits: o.fits, merchant_keeps: usd(o.net), starts: o.start, note: o.note })),
  lenders: [...new Set(analysis.positions.map((p) => p.lender))].map((name) => (reports[name] as Record<string, unknown> | undefined) ?? { name, research: "not researched" }),
});
