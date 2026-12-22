/** What a research job reports while it runs, in order. */
export type ResearchEvent =
  | { type: "search"; query: string }
  | { type: "open"; url: string }
  | { type: "sources"; sources: { url: string; title: string }[] }
  | { type: "writing"; facts: number };
