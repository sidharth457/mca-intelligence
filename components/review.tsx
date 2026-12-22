import type { PayeeGroup } from "@/lib/engine/payees";
import type { Analysis, PayeeRole, Roles } from "@/lib/engine/types";
import { count, fullDay, usd } from "./format";

/** The AI's reading of each payee, open to correction. Every change updates the whole page. */
export function Review({ analysis, groups, roles, unsure, notes, onRole }: {
  analysis: Analysis;
  groups: PayeeGroup[];
  roles: Roles;
  unsure: string[];
  notes: string[];
  onRole: (key: string, role: PayeeRole) => void;
}) {
  const rank = (g: PayeeGroup) => (unsure.includes(g.key) ? 0 : roles[g.key]?.role === "lender" ? 1 : 2);
  const sorted = [...groups].sort((a, b) => rank(a) - rank(b));
  return (
    <>
      {(notes.length > 0 || analysis.unmatched.length > 0 || analysis.loose.length > 0) && (
        <section className="notice">
          <strong>Worth checking</strong>
          <ul>
            {notes.map((n) => <li key={n}>{n}</li>)}
            {analysis.unmatched.map((u) => (
              <li key={u.lender + u.date}>{u.lender} deposited {usd(u.amount)} on {fullDay(u.date)}{u.recent ? ". It is recent, so payments may not have started." : " and no payments followed. Payments may leave from another account."}</li>
            ))}
            {analysis.loose.map((l, i) => <li key={i}>{usd(l.amount, true)} to {l.lender} on {fullDay(l.date)} fits no payment pattern.</li>)}
          </ul>
        </section>
      )}
      <h2>Who is who</h2>
      <p className="muted">Correct anything that looks wrong. To treat two payees as one lender, give them the same name.</p>
      <div className="scroll">
        <table className="payees">
          <thead><tr><th>Payee</th><th>Seen as</th><th>Treat as</th><th>Lender name</th></tr></thead>
          <tbody>
            {sorted.map((g) => {
              const role = roles[g.key] ?? { role: "other" as const };
              return (
                <tr key={g.key} className={unsure.includes(g.key) ? "unsure" : ""}>
                  <td><b>{g.key}</b>{unsure.includes(g.key) && <small>Not sure, please check</small>}</td>
                  <td className="muted">{[g.debits > 0 && `${count(g.debits, "payment")} of ${usd(g.usualDebit)}${g.cadence ? `, ${g.cadence}` : ""}`, g.credits > 0 && `${count(g.credits, "deposit")} up to ${usd(g.largestCredit)}`].filter(Boolean).join("; ")}</td>
                  <td>
                    <select aria-label={`Treat ${g.key} as`} value={role.role} onChange={(e) => onRole(g.key, e.target.value === "lender" ? { role: "lender", lender: role.lender ?? titleCase(g.key) } : { role: e.target.value as "transfer" | "other" })}>
                      <option value="lender">Lender</option><option value="transfer">Own transfer</option><option value="other">Not a lender</option>
                    </select>
                  </td>
                  <td>{role.role === "lender" && <input aria-label={`Lender name for ${g.key}`} key={role.lender} defaultValue={role.lender} onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== role.lender) onRole(g.key, { role: "lender", lender: name }); }} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

const titleCase = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
