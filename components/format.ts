/** Cents to dollars. Whole dollars unless the cents matter. */
export function usd(cents: number, exact = false): string {
  const digits = exact && cents % 100 !== 0 ? 2 : 0;
  return (cents / 100)
    .toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits })
    .replace("-", "\u2212");
}
export const compact = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
export const pct = (share: number) => (Number.isFinite(share) ? `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%` : "Unknown");
export const count = (n: number, word: string, many = `${word}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? word : many}`;

const at = (iso: string) => new Date(`${iso.length === 7 ? `${iso}-01` : iso}T00:00:00Z`);
export const day = (iso: string) => at(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
export const fullDay = (iso: string) => at(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
export const month = (iso: string) => at(iso).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
export const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
