import type { LenderReport } from "@/lib/lender-profile";
import { BASES, TOPICS, type Topic } from "@/lib/lender-profile";
import type { ResearchEvent } from "@/lib/research-progress";
import type { Position } from "@/lib/engine/types";
import { count, fullDay, host, usd } from "./format";
import { CADENCE, hue, KIND, STANCE, Tag } from "./labels";

export type Research =
  | { state: "running"; events: ResearchEvent[] }
  | { state: "done"; report: LenderReport }
  | { state: "failed"; message: string };

export function Lenders({ lenders, positions, research, chosen, onChoose, onResearch }: {
  lenders: string[];
  positions: Position[];
  research: Record<string, Research | undefined>;
  chosen: string;
  onChoose: (lender: string) => void;
  onResearch: (lenders: string[]) => void;
}) {
  const waiting = lenders.filter((l) => !research[l] || research[l]!.state === "failed");
  if (lenders.length === 0) return <p className="empty">No lenders to research yet.</p>;
  const item = research[chosen];
  return (
    <div className="lenders">
      <nav aria-label="Lenders">
        {lenders.map((l) => {
          const r = research[l];
          return (
            <button key={l} type="button" aria-current={l === chosen} onClick={() => onChoose(l)}>
              <i style={{ background: hue(lenders, l) }} />
              <span><b>{l}</b><small>{!r ? "Not researched" : r.state === "running" ? "Researching now" : r.state === "failed" ? "Did not finish" : STANCE[r.report.on_stacking].label}</small></span>
            </button>
          );
        })}
        {waiting.length > 1 && <button className="quiet all" type="button" onClick={() => onResearch(waiting)}>Research all {waiting.length}</button>}
      </nav>
      <div className="report">
        {item?.state === "done" ? <Report report={item.report} seen={positions.filter((p) => p.lender === chosen)} onAgain={() => onResearch([chosen])} />
          : item?.state === "running" ? <Searching name={chosen} events={item.events} />
          : (
            <div className="invite">
              <h2>{chosen}</h2>
              <p>Find out how this lender prices, collects, renews, treats stacking and acts on default. Every point comes with its source.</p>
              {item?.state === "failed" && <p className="bad" role="alert">{item.message}</p>}
              <button type="button" onClick={() => onResearch([chosen])}>{item ? "Try again" : `Research ${chosen}`}</button>
              <p className="muted small">Takes a few minutes and up to 12 web searches, billed to your Anthropic account. Only the lender’s name is searched, nothing about the merchant.</p>
            </div>
          )}
      </div>
    </div>
  );
}

function Searching({ name, events }: { name: string; events: ResearchEvent[] }) {
  const steps = events.filter((e) => e.type !== "sources").slice(-7);
  const sites = [...new Set(events.flatMap((e) => (e.type === "sources" ? e.sources.map((s) => host(s.url)) : e.type === "open" ? [host(e.url)] : [])))];
  const writing = events.some((e) => e.type === "writing");
  return (
    <div className="searching">
      <h2>{writing ? `Writing up ${name}` : `Researching ${name}`}</h2>
      <p className="muted" aria-live="polite">{sites.length > 0 ? `${count(sites.length, "site")} found so far. You can use the other tabs while this runs.` : "Starting the search. You can use the other tabs while this runs."}</p>
      <ol>
        {steps.map((e, i) => (
          <li key={events.indexOf(e)} className={i === steps.length - 1 ? "now" : ""}>
            {e.type === "search" ? <><span>Search</span><b>{e.query}</b></>
              : e.type === "open" ? <><span>Open</span><b>{host(e.url)}</b></>
              : e.type === "writing" ? <><span>Write</span><b>Turning {count(e.facts, "sourced fact")} into a brief</b></> : null}
          </li>
        ))}
        {steps.length === 0 && <li className="now"><span>Start</span><b>Planning what to look for</b></li>}
      </ol>
      <p className="sites">{sites.slice(-18).map((s) => <span key={s}>{s}</span>)}</p>
    </div>
  );
}

function Report({ report: r, seen, onAgain }: { report: LenderReport; seen: Position[]; onAgain: () => void }) {
  const topics = (Object.keys(TOPICS) as Topic[]).filter((t) => r.facts.some((f) => f.topic === t));
  const number = new Map(r.sources.map((s, i) => [s.url, i + 1]));
  const stance = STANCE[r.on_stacking];
  const term = r.term_months;
  return (
    <>
      <div className="report-head">
        <div>
          <h2>{r.name}</h2>
          <p className="muted">{[r.legal_name, KIND[r.kind]].filter(Boolean).join(" / ")}{r.website && <> / <a href={r.website} target="_blank" rel="noreferrer">{host(r.website)}</a></>}</p>
        </div>
        <Tag tone={stance.tone}>{stance.label}</Tag>
      </div>
      <p className="lead">{r.summary}</p>
      <dl className="facts">
        <div><dt>Factor</dt><dd>{r.factor ? (r.factor.low === r.factor.high ? r.factor.low : `${r.factor.low} to ${r.factor.high}`) : "Not found"}</dd><small>{r.factor ? (r.factor.basis === "contract" ? "From one contract, not a price list" : "Published range") : "See pricing below"}</small></div>
        <div><dt>Term</dt><dd>{term ? (term.low && term.low < term.high ? `${term.low} to ${term.high} months` : `Up to ${term.high} months`) : "Not found"}</dd></div>
        {seen.slice(0, 2).map((p) => (
          <div key={p.id}><dt>On these statements</dt><dd>{p.funding ? usd(p.funding.amount) : usd(p.payment, true)}</dd><small>{p.funding ? "paid back at " : ""}{p.funding ? `${usd(p.payment, true)} ` : ""}{p.cadence ? CADENCE[p.cadence] : ""}</small></div>
        ))}
      </dl>
      <div className="two">
        {r.pattern.length > 0 && <section><h3>Their pattern</h3><ul>{r.pattern.map((t) => <li key={t}>{t}</li>)}</ul></section>}
        {r.funding_behind_them.length > 0 && <section><h3>If you fund the same merchant</h3><ul>{r.funding_behind_them.map((t) => <li key={t}>{t}</li>)}</ul></section>}
      </div>
      <h3>What the sources say</h3>
      <div className="claims">
        {topics.map((t) => (
          <section key={t}>
            <h4>{TOPICS[t]}</h4>
            <ul>
              {r.facts.filter((f) => f.topic === t).map((f, i) => (
                <li key={i}>
                  {f.claim}{" "}
                  <span className={f.basis === "interested" ? "basis weak" : "basis"}>{BASES[f.basis]}{f.as_of ? `, ${f.as_of}` : ""}</span>
                  {f.sources.map((u) => <a className="cite" key={u} href={u} target="_blank" rel="noreferrer" title={r.sources[number.get(u)! - 1]?.title}>{number.get(u)}</a>)}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {r.not_found.length > 0 && <section className="notice"><strong>Not found, so ask</strong><ul>{r.not_found.map((t) => <li key={t}>{t}</li>)}</ul></section>}
      <details className="sources">
        <summary>{count(r.sources.length, "source")}</summary>
        <ol>{r.sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.title}</a> <span className="muted">{host(s.url)}</span></li>)}</ol>
      </details>
      <p className="muted small">
        Researched {fullDay(r.researchedOn)} with {r.model}.{r.dropped > 0 && ` ${count(r.dropped, "claim")} removed for citing a page the research never saw.`} AI can misread a page, so open the source before relying on a point.{" "}
        <button className="link" type="button" onClick={onAgain}>Research again</button>
      </p>
    </>
  );
}
