import { useEffect, useRef, useState } from "react";
import { addMonths, daysBetween } from "@/lib/engine/dates";
import type { Analysis, Position } from "@/lib/engine/types";
import { day, month, usd } from "./format";
import { hue } from "./labels";

const ROW = 74;
const TOP = 30;
const BASE = 48;

/** Every payment as a mark. Rhythm, gaps and new money show without reading a number. */
export function Timeline({ analysis, lenders }: { analysis: Analysis; lenders: string[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<{ p: number; x: number; date: string; text: string } | null>(null);
  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => entry.contentRect.width > 0 && setWidth(entry.contentRect.width));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  const { start, end, positions } = analysis;
  const span = Math.max(1, daysBetween(start, end));
  const pad = 8;
  const x = (date: string) => pad + (Math.min(span, Math.max(0, daysBetween(start, date))) / span) * (width - pad * 2);
  const months: string[] = [];
  for (let m = `${start.slice(0, 7)}-01`; m <= end; m = addMonths(m, 1)) months.push(m);
  const height = TOP + positions.length * ROW;

  function move(event: React.PointerEvent) {
    const rect = box.current!.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const p = Math.floor((event.clientY - rect.top - TOP) / ROW);
    const position = positions[p];
    if (!position) return setHover(null);
    const marks = marksOf(position);
    const near = marks.reduce((a, b) => (Math.abs(x(b.date) - px) < Math.abs(x(a.date) - px) ? b : a));
    setHover(Math.abs(x(near.date) - px) <= 24 ? { p, x: x(near.date), ...near } : null);
  }

  return (
    <div className="timeline" ref={box} style={{ height }} onPointerMove={move} onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg className="wipe" width={width} height={height} role="img" aria-label="Timeline of advances and every repayment. The list below has the same information.">
          {months.map((m) => (
            <g key={m}>
              {m >= start && <line className="grid" x1={x(m)} x2={x(m)} y1={TOP - 8} y2={height} />}
              <text className="axis" x={x(m < start ? start : m) + 4} y={12}>{month(m)}</text>
            </g>
          ))}
          {positions.map((p, i) => {
            const y = TOP + i * ROW + BASE;
            const color = hue(lenders, p.lender);
            const from = p.funding ? x(p.funding.date) : x(p.first);
            const biggest = Math.max(...p.payments.map((q) => q.amount));
            return (
              <g key={p.id}>
                <text className="lane" x={Math.max(0, Math.min(from - 6, width - 265))} y={y - 34}>
                  {p.lender}
                  <tspan className="lane-note" dx="8">{p.funding ? `${usd(p.funding.amount)} on ${day(p.funding.date)}` : "funded before these statements"}</tspan>
                </text>
                <line x1={from} x2={x(p.last)} y1={y} y2={y} stroke={color} strokeWidth="2" strokeOpacity=".45" />
                {!p.funding && <line x1={0} x2={from} y1={y} y2={y} stroke={color} strokeWidth="2" strokeDasharray="2 5" strokeOpacity=".6" />}
                {p.payments.map((q, n) => (
                  <line
                    key={n} className="pay" x1={x(q.date)} x2={x(q.date)} y1={y}
                    y2={y - 8 - 14 * (q.amount / biggest)} stroke={q.returned ? "var(--bad)" : color}
                  />
                ))}
                {p.funding && <path d={`M${from - 7} ${y + 1}h14l-7 11z`} fill={color} />}
                {[...p.missed.map((d) => ({ date: d, r: false })), ...p.payments.filter((q) => q.returned).map((q) => ({ date: q.date, r: true }))].map((m, n) => (
                  <path key={n} className="miss" d={`M${x(m.date) - 4} ${y + 6}l8 8m0 -8l-8 8`} />
                ))}
                {p.payoff && <circle cx={x(p.payoff.date)} cy={y} r="6" fill={color} stroke="var(--panel)" strokeWidth="2" />}
              </g>
            );
          })}
          {hover && <line className="cross" x1={hover.x} x2={hover.x} y1={TOP + hover.p * ROW + 18} y2={TOP + hover.p * ROW + BASE + 14} />}
        </svg>
      )}
      {hover && (
        <div className="tip" style={{ left: Math.min(Math.max(hover.x, 80), width - 80), top: TOP + hover.p * ROW + BASE + 18 }}>
          <b>{hover.text}</b> {day(hover.date)}
        </div>
      )}
    </div>
  );
}

function marksOf(p: Position) {
  return [
    ...(p.funding ? [{ date: p.funding.date, text: `${usd(p.funding.amount)} funded` }] : []),
    ...p.payments.map((q) => ({ date: q.date, text: `${usd(q.amount, true)} ${q.returned ? "returned" : "paid"}` })),
    ...p.missed.map((date) => ({ date, text: "Missed payment" })),
    ...(p.payoff ? [{ date: p.payoff.date, text: `${usd(p.payoff.amount)} payoff` }] : []),
  ];
}

export function TimelineKey() {
  return (
    <ul className="key">
      <li><svg viewBox="0 0 16 16"><path d="M1 3h14l-7 10z" fill="currentColor" /></svg>Money in</li>
      <li><svg viewBox="0 0 16 16"><path d="M3 14V4M8 14V4M13 14V4" stroke="currentColor" strokeWidth="2" /></svg>Payment</li>
      <li className="bad"><svg viewBox="0 0 16 16"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="2" /></svg>Missed or returned</li>
    </ul>
  );
}
