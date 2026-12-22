"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { advise, errorText, identify, MAX_BYTES, parsePdf, research as startResearch } from "@/components/client";
import { compact, count, fullDay, pct, usd } from "@/components/format";
import { Forecast } from "@/components/forecast";
import { KeysDialog } from "@/components/keys";
import { STANDING } from "@/components/labels";
import { Lenders, type Research } from "@/components/lenders";
import { Positions } from "@/components/positions";
import { Review } from "@/components/review";
import { adviceRequest, type AdviceState, Stack } from "@/components/stack";
import { mergeFiles, readLedger, type Row } from "@/lib/engine/ledger";
import { lenderCandidates } from "@/lib/engine/payees";
import { analyze } from "@/lib/engine/positions";
import { type Factors, forecast, type Offer, planStack } from "@/lib/engine/stack";
import type { Roles, Txn } from "@/lib/engine/types";
import type { LenderReport } from "@/lib/lender-profile";
import type { AiKeys } from "@/lib/models";
import { SAMPLE_ROLES, SAMPLE_UNSURE, sampleLedger } from "@/lib/sample";
import sampleReports from "@/lib/sample-reports.json";

const KEYS = "ai-keys";
/** Reports are public facts about lenders, so they are kept for the next merchant. */
const REPORTS = "lender-reports";
const TITLE = "MCA Intelligence";
const PDFS_AT_ONCE = 3;
const TABS = { positions: "Positions", lenders: "Lender research", stack: "Stack plan", forecast: "Forecast", review: "Review" } as const;
type Tab = keyof typeof TABS;

interface Case {
  txns: Txn[];
  roles: Roles;
  unsure: string[];
  notes: string[];
  sample: boolean;
}
interface FileProgress { name: string; note: string; state: "waiting" | "active" | "done" | "failed" }
type View = { name: "start" } | { name: "working"; files: FileProgress[]; naming: boolean } | { name: "case" };

const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
const isCsv = (f: File) => /csv/.test(f.type) || /\.csv$/i.test(f.name);
const load = <T,>(store: Storage, key: string, fallback: T): T => {
  try { return (JSON.parse(store.getItem(key) ?? "null") as T) ?? fallback; } catch { return fallback; }
};

export default function Home() {
  const [keys, setKeys] = useState<AiKeys | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [auto, setAuto] = useState(true);
  const [view, setView] = useState<View>({ name: "start" });
  const [current, setCurrent] = useState<Case | null>(null);
  const [tab, setTab] = useState<Tab>("positions");
  const [confirmed, setConfirmed] = useState<Record<string, string>>({});
  const [research, setResearch] = useState<Record<string, Research | undefined>>({});
  const [chosen, setChosen] = useState("");
  const [offer, setOffer] = useState<Offer>({ advance: 50_000_00, factor: 1.3, months: 9, cadence: "weekly", cap: 0.25 });
  const [ownFactors, setOwnFactors] = useState<Record<string, number>>({});
  const [advice, setAdvice] = useState<AdviceState>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  /** Raised when the case changes, so answers for an old one are ignored. */
  const caseId = useRef(0);
  const inputs = useRef("");

  useEffect(() => { setKeys(load<AiKeys | null>(sessionStorage, KEYS, null)); }, []);

  const analysis = useMemo(() => (current ? analyze(current.txns, current.roles, confirmed) : null), [current, confirmed]);
  const groups = useMemo(() => (current ? lenderCandidates(current.txns) : []), [current]);
  const lenders = useMemo(
    () => [...new Set([...(analysis?.positions.map((p) => p.lender) ?? []), ...(analysis?.unmatched.map((u) => u.lender) ?? [])])],
    [analysis],
  );
  const factors = useMemo(() => {
    const out: Factors = {};
    for (const l of lenders) {
      const r = research[l];
      const found = r?.state === "done" ? r.report.factor : null;
      if (ownFactors[l]) out[l] = { low: ownFactors[l], high: ownFactors[l], source: "you" };
      else if (found) out[l] = { low: found.low, high: found.high, source: found.basis };
    }
    return out;
  }, [lenders, research, ownFactors]);
  const plan = useMemo(() => (analysis ? planStack(analysis, factors, offer) : null), [analysis, factors, offer]);
  const picked = lenders.includes(chosen) ? chosen : (lenders[0] ?? "");

  // Advice belongs to the exact numbers it was given.
  const reports = Object.fromEntries(Object.entries(research).flatMap(([l, r]) => (r?.state === "done" ? [[l, slim(r.report)]] : [])));
  const request = analysis && plan ? adviceRequest(analysis, plan, offer, factors, reports) : null;
  const signature = request ? JSON.stringify(request) : "";
  const shownAdvice: AdviceState = advice?.state === "done" ? { ...advice, stale: inputs.current !== signature } : advice;

  const busy = view.name === "working" || Object.values(research).some((r) => r?.state === "running") || advice?.state === "running";
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  function saveKeys(next: AiKeys | null) {
    if (next) sessionStorage.setItem(KEYS, JSON.stringify(next));
    else sessionStorage.removeItem(KEYS);
    setKeys(next);
    dialog.current?.close();
  }

  function choose(list: FileList | null) {
    const next = [...(list ?? [])];
    if (next.length === 0) return;
    const bad = next.find((f) => !isPdf(f) && !isCsv(f));
    const big = next.find((f) => f.size > MAX_BYTES);
    if (bad || big) return setError(bad ? `${bad.name} is not a PDF or CSV.` : `${big!.name} is over 20 MB.`);
    setError(null);
    setFiles((had) => [...had, ...next.filter((f) => !had.some((h) => h.name === f.name && h.size === f.size))]);
  }

  function open(next: Case, known: Record<string, Research | undefined>) {
    caseId.current++;
    setCurrent(next); setConfirmed({}); setOwnFactors({}); setAdvice(null); setChosen(""); setResearch(known);
    setTab("positions"); setView({ name: "case" });
    window.scrollTo(0, 0);
  }

  function openSample() {
    setError(null);
    const done = Object.fromEntries((sampleReports as LenderReport[]).map((report) => [report.name, { state: "done" as const, report }]));
    open({ txns: sampleLedger(), roles: SAMPLE_ROLES, unsure: SAMPLE_UNSURE, notes: [], sample: true }, done);
  }

  async function run() {
    if (!keys) return dialog.current?.showModal();
    setError(null);
    const progress: FileProgress[] = files.map((f) => ({ name: f.name, note: isPdf(f) ? "Waiting" : "Ready", state: "waiting" }));
    const show = (i: number, change: Partial<FileProgress>, naming = false) => {
      progress[i] = { ...progress[i], ...change };
      setView({ name: "working", files: [...progress], naming });
    };
    setView({ name: "working", files: progress, naming: false });
    const notes: string[] = [];
    const ledgers: Row[][] = files.map(() => []);

    const readOne = async (i: number) => {
      const file = files[i];
      show(i, { state: "active", note: isPdf(file) ? "Uploading" : "Reading" });
      try {
        if (isCsv(file)) {
          const { rows, skipped } = readLedger(await file.text());
          ledgers[i] = rows;
          if (skipped) notes.push(`${file.name}: ${count(skipped, "row")} skipped for a missing date or amount.`);
        } else {
          const result = await parsePdf(file, keys, (events) => {
            // A second read starts the count again.
            const last = events.map((e) => e.type).lastIndexOf("reading");
            const rows = events.slice(last).reduce((n, e) => n + (e.type === "rows" ? e.rows.length : 0), 0);
            show(i, { note: rows ? `${count(rows, "transaction")} read` : last >= 0 ? "Reading" : "Opening" });
          });
          let undated = 0;
          for (const account of result.accounts) {
            if (account.reconciliation && !account.reconciliation.passed) notes.push(`${file.name}: the balances do not add up (${account.reconciliation.reason}), so a transaction may be missing or misread.`);
            for (const t of account.transactions) {
              if (!t.date || !/^\d{4}-\d\d-\d\d$/.test(t.date) || t.amount === null) { undated++; continue; }
              ledgers[i].push({ date: t.date, description: t.description, amount: Math.round(t.amount * 100), account: account.number ?? account.name ?? "" });
            }
          }
          if (undated) notes.push(`${file.name}: ${count(undated, "transaction")} left out for a missing date or amount.`);
          for (const s of result.authenticity) notes.push(`${file.name}: ${s.detail}`);
        }
        show(i, { state: "done", note: count(ledgers[i].length, "transaction") });
      } catch (e) {
        show(i, { state: "failed", note: errorText(e) });
        throw e;
      }
    };

    try {
      let next = 0;
      const worker = async () => { while (next < files.length) await readOne(next++); };
      const results = await Promise.allSettled(Array.from({ length: PDFS_AT_ONCE }, worker));
      const failed = progress.filter((p) => p.state === "failed");
      // A missing month would look like missed payments, so never carry on without one.
      if (failed.length > 0 || results.some((r) => r.status === "rejected")) {
        throw new Error(failed.map((f) => `${f.name}: ${f.note}`).join(" ") || "A file could not be read.");
      }
      const { txns, duplicates } = mergeFiles(ledgers);
      if (txns.length === 0) throw new Error("No transactions were found in these files.");
      if (duplicates) notes.push(`${count(duplicates, "transaction")} appeared in more than one file and ${duplicates === 1 ? "was" : "were"} counted once.`);
      setView({ name: "working", files: [...progress], naming: true });
      const payees = lenderCandidates(txns);
      const { roles, unsure } = payees.length > 0 ? await identify(payees, keys) : { roles: {}, unsure: [] };

      const saved = load<Record<string, LenderReport>>(localStorage, REPORTS, {});
      const found = [...new Set(Object.values(roles).flatMap((r) => (r.role === "lender" && r.lender ? [r.lender] : [])))];
      const known = Object.fromEntries(found.flatMap((l) => (saved[l] ? [[l, { state: "done" as const, report: saved[l] }]] : [])));
      open({ txns, roles, unsure, notes, sample: false }, known);
      if (auto) look(found.filter((l) => !known[l]), keys);
    } catch (e) {
      setError(errorText(e));
      setView({ name: "start" });
    }
  }

  function look(names: string[], withKeys = keys) {
    if (!withKeys) return void dialog.current?.showModal();
    const id = caseId.current;
    const put = (lender: string, r: Research) => { if (caseId.current === id) setResearch((had) => ({ ...had, [lender]: r })); };
    for (const lender of names) {
      put(lender, { state: "running", events: [] });
      startResearch(lender, withKeys, (events) => put(lender, { state: "running", events })).then(
        (report) => {
          put(lender, { state: "done", report });
          try { localStorage.setItem(REPORTS, JSON.stringify({ ...load(localStorage, REPORTS, {}), [lender]: report })); } catch { /* storage is full or off */ }
        },
        (e) => put(lender, { state: "failed", message: errorText(e) }),
      );
    }
  }

  async function getAdvice() {
    if (!keys) return dialog.current?.showModal();
    const id = caseId.current;
    const sent = signature;
    setAdvice({ state: "running" });
    try {
      const answer = await advise(JSON.parse(sent), keys);
      if (caseId.current !== id) return;
      inputs.current = sent;
      setAdvice({ state: "done", advice: answer, stale: false });
    } catch (e) {
      if (caseId.current === id) setAdvice({ state: "failed", message: errorText(e) });
    }
  }

  const active = analysis?.positions.filter((p) => p.status === "active") ?? [];
  const trouble = analysis?.positions.filter((p) => ["missed", "stopped", "defaulted"].includes(p.standing)) ?? [];
  const checks = current ? current.unsure.length + current.notes.length + (analysis?.unmatched.length ?? 0) : 0;

  return (
    <main>
      <header className="top">
        <h1>{TITLE}</h1>
        <div className="actions">
          {view.name === "case" && <button className="quiet" type="button" onClick={() => { caseId.current++; setFiles([]); setCurrent(null); setView({ name: "start" }); }}>New merchant</button>}
          <button className="quiet" type="button" onClick={() => dialog.current?.showModal()}>{keys ? "API keys added" : "Add API keys"}</button>
        </div>
      </header>

      {view.name === "start" && (
        <section className="upload">
          <div className="intro">
            <h2>See every advance a merchant is carrying</h2>
            <p>Add bank statements. This finds each lender, checks how repayment is going, researches the lenders on the web, and works out how a new advance could fit.</p>
          </div>
          <label
            className={dragging ? "drop over" : "drop"}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); choose(e.dataTransfer.files); }}
          >
            <input className="sr" type="file" multiple accept="application/pdf,.csv,text/csv" onChange={(e) => { choose(e.target.files); e.target.value = ""; }} />
            <strong>{files.length > 0 ? "Add more files" : "Drop bank statements here"}</strong>
            <span className="muted">PDF statements or a CSV of transactions. Three months or more works best.</span>
          </label>
          {files.length > 0 && (
            <ul className="files">{files.map((f) => <li key={f.name + f.size}><span>{f.name}</span><button className="link" type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((x) => x !== f))}>Remove</button></li>)}</ul>
          )}
          {error && <p className="bad" role="alert">{error}</p>}
          <label className="check"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /><span>Research every lender on the web as soon as it is found. This uses your Anthropic credit.</span></label>
          <div className="go">
            <button type="button" disabled={files.length === 0} onClick={run}>Analyze</button>
            <button className="quiet" type="button" onClick={openSample}>Open an example</button>
          </div>
        </section>
      )}

      {view.name === "working" && (
        <section className="working" aria-label="Progress">
          <h2>{view.naming ? "Working out who the lenders are" : "Reading the statements"}</h2>
          <ul>
            {view.files.map((f) => <li key={f.name} className={f.state}><i /><b>{f.name}</b><span>{f.note}</span></li>)}
            <li className={view.naming ? "active" : "waiting"}><i /><b>Name the lenders</b><span>{view.naming ? "Checking who each payee is" : "Next"}</span></li>
          </ul>
          <p className="muted small">Scanned statements can take several minutes. Keep this tab open.</p>
        </section>
      )}

      {view.name === "case" && analysis && plan && (
        <>
          {current!.sample && <p className="banner">This is an example. The merchant and its transactions are invented. The lenders are real, and their reports were researched on December 23, 2026.</p>}
          <section className="glance" aria-label="At a glance">
            <div className="main-fact">
              <span>Share of revenue going to advances</span>
              <b>{pct(plan.now.burden)}</b>
              <small>{usd(analysis.monthlyDebt)} of {compact(analysis.monthlyRevenue)} a month</small>
            </div>
            <div><span>Active advances</span><b>{active.length}</b><small>{analysis.positions.length - active.length} closed</small></div>
            <div><span>Repayment trouble</span><b>{trouble.length}</b><small>{trouble.length > 0 ? trouble.map((p) => `${p.lender}: ${STANDING[p.standing].label.toLowerCase()}`).slice(0, 2).join(", ") : "None seen"}</small></div>
            <div><span>Due in the next 6 months</span><b>{compact(forecast(analysis, factors).total)}</b><small>Current advances only</small></div>
          </section>
          <div className="tabs" role="tablist" aria-label="Sections">
            {(Object.keys(TABS) as Tab[]).map((t) => (
              <button key={t} role="tab" type="button" id={`tab-${t}`} aria-selected={t === tab} aria-controls="section" onClick={() => setTab(t)}>
                {TABS[t]}{t === "review" && checks > 0 && <em>{checks}</em>}{t === "lenders" && Object.values(research).some((r) => r?.state === "running") && <em className="live">live</em>}
              </button>
            ))}
          </div>
          <div className="section" id="section" role="tabpanel" aria-labelledby={`tab-${tab}`}>
            {tab === "positions" && <Positions analysis={analysis} lenders={lenders} factors={factors} onConfirmFunding={(p, t) => setConfirmed({ ...confirmed, [p]: t })} onOpenLender={(l) => { setChosen(l); setTab("lenders"); }} />}
            {tab === "lenders" && <Lenders lenders={lenders} positions={analysis.positions} research={research} chosen={picked} onChoose={setChosen} onResearch={look} />}
            {tab === "stack" && (
              <Stack
                analysis={analysis} plan={plan} offer={offer} factors={factors} advice={shownAdvice}
                researched={{ done: lenders.filter((l) => research[l]?.state === "done").length, all: lenders.length }}
                onOffer={setOffer} onAdvise={getAdvice}
                onFactor={(l, f) => setOwnFactors((had) => { const { [l]: _, ...rest } = had; return f ? { ...rest, [l]: f } : rest; })}
              />
            )}
            {tab === "forecast" && <Forecast analysis={analysis} factors={factors} lenders={lenders} />}
            {tab === "review" && (
              <Review
                analysis={analysis} groups={groups} roles={current!.roles} unsure={current!.unsure} notes={current!.notes}
                onRole={(key, role) => setCurrent({ ...current!, roles: { ...current!.roles, [key]: role }, unsure: current!.unsure.filter((u) => u !== key) })}
              />
            )}
          </div>
          <p className="muted small foot">{analysis.transactions.toLocaleString("en-US")} transactions, {fullDay(analysis.start)} to {fullDay(analysis.end)}. Closing this tab clears them from this page.{!current!.sample && " Payee names and deal figures are sent to Claude. Results read from PDFs stay on the server, readable only with your key, until they expire."}</p>
        </>
      )}
      <KeysDialog ref={dialog} keys={keys} onSave={saveKeys} />
    </main>
  );
}

/** Drops what the advice does not need, such as links. */
const slim = ({ name, kind, on_stacking, summary, facts, funding_behind_them, not_found }: LenderReport) => ({
  name, kind, on_stacking, summary, funding_behind_them, not_found,
  facts: facts.map(({ topic, claim, basis, as_of }) => ({ topic, claim, basis, as_of })),
});
