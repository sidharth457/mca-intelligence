import { z } from "zod";

export const TOPICS = {
  products: "What they fund",
  pricing: "Pricing",
  amounts: "Advance size",
  term: "Term",
  payment: "How they collect",
  requirements: "Who they fund",
  early_payoff: "Early payoff",
  stacking: "Stacking",
  renewals: "Renewals and add-ons",
  security: "Liens and guarantees",
  default: "Default and collections",
  legal: "Lawsuits and regulators",
  ownership: "Ownership",
} as const;
export type Topic = keyof typeof TOPICS;

/** Who is saying it. Decides how much weight a reader should give it. */
export const BASES = {
  contract: "Its contract",
  lender: "The lender",
  official: "Official record",
  review: "Independent review",
  interested: "Party with a stake",
} as const;

const line = (max: number) => z.string().trim().min(1).max(max);
const Factor = z
  .object({ low: z.number().positive(), high: z.number().positive(), source: z.string(), basis: z.enum(["published", "contract"]).catch("contract") })
  .refine((r) => r.low <= r.high)
  .nullable()
  .catch(null);
const Term = z.object({ low: z.number().positive().nullish().transform((v) => v ?? null), high: z.number().positive(), source: z.string() }).nullable().catch(null);

const Fact = z.object({
  topic: z.enum(Object.keys(TOPICS) as [Topic, ...Topic[]]),
  claim: line(600),
  basis: z.enum(Object.keys(BASES) as [keyof typeof BASES, ...(keyof typeof BASES)[]]),
  sources: z.array(z.string()).min(1).max(5),
  as_of: z.string().nullish().catch(null).transform((v) => v?.slice(0, 60) || null),
});

const optional = (max: number) => z.string().max(max).nullish().catch(null).transform((v) => v || null);

/** What one research pass returns. */
export const Findings = z.object({
  found: z.boolean().catch(true),
  legal_name: optional(200),
  website: optional(300),
  kind: z.enum(["mca_funder", "loan_lender", "both", "marketplace", "unknown"]).catch("unknown"),
  factor: Factor,
  term_months: Term,
  // One malformed fact should not cost the reader the others.
  facts: z.array(z.unknown()).transform((all) =>
    all.flatMap((f) => {
      const fact = Fact.safeParse(f);
      return fact.success ? [fact.data] : [];
    }),
  ),
  not_found: z.array(line(300)).max(10).catch([]),
});
export type Findings = z.infer<typeof Findings>;

export const WriteUp = z.object({
  summary: line(1200),
  on_stacking: z.enum(["prohibits", "restricts", "discourages", "allows", "unknown"]).catch("unknown"),
  pattern: z.array(line(500)).max(6).catch([]),
  funding_behind_them: z.array(line(500)).max(6).catch([]),
});
export type WriteUp = z.infer<typeof WriteUp>;

export interface Source {
  url: string;
  title: string;
}
export interface LenderReport extends Findings, WriteUp {
  name: string;
  sources: Source[];
  /** Claims removed because they cited a page the research never saw. */
  dropped: number;
  researchedOn: string;
  model: string;
}

const canonical = (url: string) => {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/$/, "") + u.search : null;
  } catch {
    return null;
  }
};

/** Keeps only what is backed by a page the research actually saw. */
export function checkSources(findings: Findings, seen: Source[]) {
  const known = new Map(seen.flatMap((s) => {
    const key = canonical(s.url);
    return key ? [[key, s] as const] : [];
  }));
  const used = new Map<string, Source>();
  const find = (url: string) => {
    const hit = known.get(canonical(url) ?? "");
    if (hit) used.set(hit.url, hit);
    return hit?.url;
  };
  const facts = findings.facts.flatMap((fact) => {
    const sources = [...new Set(fact.sources.map(find).filter((u) => u !== undefined))];
    return sources.length > 0 ? [{ ...fact, sources }] : [];
  });
  const range = <R extends { low: number | null; high: number; source: string }>(r: R | null, min: number, max: number): R | null => {
    const source = r && (r.low ?? r.high) >= min && r.high <= max ? find(r.source) : undefined;
    return r && source ? { ...r, source } : null;
  };
  return {
    findings: {
      ...findings,
      facts,
      factor: range(findings.factor, 1, 2),
      term_months: range(findings.term_months, 0.5, 120),
      website: findings.website && canonical(findings.website) ? findings.website : null,
    },
    sources: [...used.values()],
    dropped: findings.facts.length - facts.length,
  };
}

/** Joins the passes. The first one to name something wins. */
export function mergeFindings(all: Findings[]): Findings {
  const first = <K extends keyof Findings>(key: K) => all.find((f) => f[key])?.[key] ?? null;
  return {
    found: all.some((f) => f.found && f.facts.length > 0),
    legal_name: first("legal_name"),
    website: first("website"),
    kind: all.find((f) => f.kind !== "unknown")?.kind ?? "unknown",
    factor: first("factor"),
    term_months: first("term_months"),
    facts: all.flatMap((f) => f.facts),
    not_found: all.flatMap((f) => f.not_found),
  };
}
