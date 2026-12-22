import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { metricInfo } from "@/lib/platform/metrics";
import { cn } from "@/lib/utils";

export type Pt = { t: string; avg: number; min: number; max: number };
type Row = { x: number; avg: number; min: number; max: number };
type Mode = "overlay" | "stacked";

const MIN = 60_000;
const STEPS = [MIN, 5 * MIN, 15 * MIN, 30 * MIN, 60 * MIN, 3 * 60 * MIN, 6 * 60 * MIN, 12 * 60 * MIN, 24 * 60 * MIN, 2 * 24 * 60 * MIN, 7 * 24 * 60 * MIN, 30 * 24 * 60 * MIN];
const PAD = { l: 56, r: 16, t: 22, b: 38 };

/** The color of a variable: one of eight fixed hues, chosen by the variable's place in the station's list so it never changes when others are added or removed. */
export const seriesColor = (index: number) => `var(--series-${(index % 8) + 1})`;

function niceTicks(lo: number, hi: number, count = 4): number[] {
  if (!(hi > lo)) {
    const d = Math.abs(lo) > 1 ? Math.abs(lo) * 0.05 : 0.5;
    lo -= d;
    hi += d;
  }
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  const step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.999; v += step) out.push(Math.round(v / step) * step);
  return out;
}

const fmt = (v: number) => (Math.abs(v) >= 1000 ? Math.round(v).toString() : String(Math.round(v * 100) / 100));
const dayLabel = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });

function timeTicks(a: number, b: number, width: number) {
  const want = Math.max(2, Math.floor(width / 120));
  const step = STEPS.find((s) => (b - a) / s <= want) ?? STEPS[STEPS.length - 1];
  const off = -new Date(a).getTimezoneOffset() * MIN;
  const out: { t: number; major: boolean }[] = [];
  let prevDay = "";
  for (let t = Math.ceil((a + off) / step) * step - off; t <= b; t += step) {
    const day = new Date(t).toDateString();
    out.push({ t, major: day !== prevDay });
    prevDay = day;
  }
  return { step, ticks: out };
}

/** Index of the point nearest in time (rows are sorted). */
function nearest(rows: Row[], x: number): number {
  let lo = 0;
  let hi = rows.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (rows[m].x < x) lo = m;
    else hi = m;
  }
  return rows.length && Math.abs(rows[lo].x - x) <= Math.abs(rows[hi].x - x) ? lo : hi;
}

/** A line broken wherever the data has a gap (the station was off), so the chart never draws data that isn't there. */
function pathOf(rows: Row[], sx: (x: number) => number, sy: (v: number) => number): string {
  if (!rows.length) return "";
  const gaps = rows.slice(1).map((r, i) => r.x - rows[i].x).sort((p, q) => p - q);
  const limit = Math.max((gaps[Math.floor(gaps.length / 2)] ?? 0) * 4, 10 * MIN);
  let d = "";
  rows.forEach((r, i) => {
    d += `${i === 0 || r.x - rows[i - 1].x > limit ? "M" : "L"}${sx(r.x).toFixed(1)},${sy(r.avg).toFixed(1)}`;
  });
  return d;
}

export function MultiChart({
  data,
  order,
  colorOf,
  hours,
  onDropMetric,
}: {
  data: Record<string, Pt[]>;
  order: string[];
  colorOf: (key: string) => string;
  hours: number;
  onDropMetric?: (key: string) => void;
}) {
  const [mode, setMode] = useState<Mode>("overlay");
  const [table, setTable] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const [hover, setHover] = useState<{ x: number; px: number; py: number } | null>(null);
  const [over, setOver] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [outer, setOuter] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(760);
  // The chart is as wide as the card it sits in. The card is measured, not the chart's own box: the box takes the width of the chart
  // inside it, so a width measured once would stay for good after the window got wider.
  useEffect(() => {
    // The card is only in the page once there are readings, so measure when it appears, not once at the start.
    const el = outer;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const inner = el.clientWidth - parseFloat(cs.paddingLeft || "0") - parseFloat(cs.paddingRight || "0");
      setWidth(Math.max(320, Math.floor(inner)));
    };
    measure();
    window.addEventListener("resize", measure);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => {
      window.removeEventListener("resize", measure);
      ro?.disconnect();
    };
  }, [outer]);

  const rows = useMemo(() => {
    const out: Record<string, Row[]> = {};
    for (const k of order) out[k] = (data[k] ?? []).map((p) => ({ x: new Date(p.t).getTime(), avg: +p.avg, min: +p.min, max: +p.max }));
    return out;
  }, [data, order]);

  // The whole span of the loaded data. The window the reader looks at sits inside it.
  const span = useMemo<[number, number]>(() => {
    let a = Infinity;
    let b = -Infinity;
    for (const k of order) for (const r of rows[k] ?? []) { a = Math.min(a, r.x); b = Math.max(b, r.x); }
    if (!isFinite(a)) { b = Date.now(); a = b - hours * 3600_000; }
    if (b - a < 10 * MIN) a = b - 10 * MIN;
    return [a, b];
  }, [rows, order, hours]);

  // The window moves smoothly: `target` is where the reader dragged it, `view` is eased toward it every frame.
  const [view, setView] = useState<[number, number]>(span);
  const target = useRef<[number, number]>(span);
  const viewRef = useRef<[number, number]>(span);
  const raf = useRef(0);
  const spanKey = `${hours}`;
  const lastSpan = useRef(spanKey);
  const following = useRef(true);
  const resetFrom = useRef<string | null>(null);
  const prevSig = useRef(`${span[0]}-${span[1]}`);
  useEffect(() => {
    const sig = `${span[0]}-${span[1]}`;
    // Picking another range: its data arrives a moment later, so keep showing everything until it does.
    if (lastSpan.current !== spanKey) {
      lastSpan.current = spanKey;
      resetFrom.current = prevSig.current;
    }
    if (resetFrom.current !== null) {
      following.current = true;
      target.current = span;
      if (sig !== resetFrom.current) resetFrom.current = null;
    } else {
      // A refresh of the same range keeps the window where the reader left it (and keeps following "now" if it was at the end).
      const [a, b] = target.current;
      target.current = following.current ? [Math.max(span[0], a), span[1]] : [Math.max(span[0], a), Math.min(span[1], Math.max(b, a + 10 * MIN))];
    }
    prevSig.current = sig;
    animate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [span[0], span[1], spanKey]);
  const animate = useCallback(() => {
    cancelAnimationFrame(raf.current);
    const tick = () => {
      const v = viewRef.current;
      const [t0, t1] = target.current;
      const n0 = v[0] + (t0 - v[0]) * 0.22;
      const n1 = v[1] + (t1 - v[1]) * 0.22;
      const done = Math.abs(n0 - t0) < 500 && Math.abs(n1 - t1) < 500;
      viewRef.current = done ? [t0, t1] : [n0, n1];
      setView(viewRef.current);
      if (!done) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }, []);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const setWindow = (a: number, b: number) => {
    const minW = Math.max(5 * MIN, (span[1] - span[0]) * 0.01);
    a = Math.max(span[0], Math.min(a, span[1] - minW));
    b = Math.min(span[1], Math.max(b, a + minW));
    target.current = [a, b];
    following.current = b >= span[1] - 1;
    animate();
  };

  const [v0, v1] = view;
  const plotW = width - PAD.l - PAD.r;
  const sx = (x: number) => PAD.l + ((x - v0) / (v1 - v0)) * plotW;
  const xAt = (px: number) => v0 + ((px - PAD.l) / plotW) * (v1 - v0);
  const { step, ticks } = timeTicks(v0, v1, plotW);

  // Per variable: its real range inside the window, rounded to tidy axis numbers.
  const scales = useMemo(() => {
    const out: Record<string, { ticks: number[]; lo: number; hi: number }> = {};
    // Variables with the same unit (e.g. three air temperatures in °C) share ONE range, so a higher value is always drawn higher.
    const groupOf = (k: string) => metricInfo(k).unit || `own:${k}`;
    const range: Record<string, { lo: number; hi: number }> = {};
    for (const k of order) {
      const inside = (rows[k] ?? []).filter((r) => r.x >= v0 - (v1 - v0) * 0.02 && r.x <= v1 + (v1 - v0) * 0.02);
      const vals = inside.length ? inside : rows[k] ?? [];
      const lo = Math.min(...vals.map((r) => r.min));
      const hi = Math.max(...vals.map((r) => r.max));
      if (!isFinite(lo) || !isFinite(hi)) continue;
      const g = groupOf(k);
      const cur = range[g];
      range[g] = cur ? { lo: Math.min(cur.lo, lo), hi: Math.max(cur.hi, hi) } : { lo, hi };
    }
    for (const k of order) {
      const r = range[groupOf(k)] ?? { lo: 0, hi: 1 };
      const t = niceTicks(r.lo, r.hi);
      out[k] = { ticks: t, lo: t[0], hi: t[t.length - 1] };
    }
    return out;
  }, [rows, order, Math.round(v0 / 1000), Math.round(v1 / 1000)]);

  const focusKey = focus && order.includes(focus) ? focus : order[0];
  const PH = 112;
  const GAP = 34;
  const overlayH = 260;
  const svgH = mode === "overlay" ? overlayH : PAD.t + order.length * PH + (order.length - 1) * GAP + PAD.b;

  const hoverRows = hover ? order.map((k) => ({ k, i: nearest(rows[k] ?? [], hover.x) })).filter(({ k, i }) => rows[k]?.[i]) : [];

  function move(e: React.PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    if (px < PAD.l || px > width - PAD.r) return setHover(null);
    setHover({ x: xAt(px), px, py: e.clientY - rect.top });
  }

  const noData = order.every((k) => !(rows[k]?.length));
  if (noData) return <p className="rounded-2xl border border-line bg-card p-6 text-sm text-muted">No readings in this time range yet.</p>;

  /** One panel: the plot area for one or more variables. */
  function renderPanel({ keys, y0, h, bottom }: { keys: string[]; y0: number; h: number; bottom: boolean }) {
    const solo = keys.length === 1;
    const axisKey = solo ? keys[0] : focusKey;
    const ax = scales[axisKey];
    const yOf = (k: string) => {
      const s = scales[k];
      return (v: number) => y0 + h - ((v - s.lo) / (s.hi - s.lo || 1)) * h;
    };
    const info = metricInfo(axisKey);
    return (
      <g key={keys.join()}>
        {ax.ticks.map((t) => {
          const y = yOf(axisKey)(t);
          return (
            <g key={t}>
              <line x1={PAD.l} x2={width - PAD.r} y1={y} y2={y} stroke="var(--color-line)" strokeWidth={1} opacity={0.7} />
              <text x={PAD.l - 8} y={y + 4} textAnchor="end" className="fill-muted text-[11px] tabular-nums">{fmt(t)}</text>
            </g>
          );
        })}
        <text x={PAD.l - 8} y={y0 - 8} textAnchor="end" className="fill-muted text-[10px]">{info.unit || info.label}</text>
        {ticks.map((t) => (
          <line key={t.t} x1={sx(t.t)} x2={sx(t.t)} y1={y0} y2={y0 + h} stroke="var(--color-line)" strokeWidth={1} opacity={t.major ? 0.9 : 0.4} />
        ))}
        {bottom
          ? ticks.map((t) => (
              <g key={`l${t.t}`}>
                <text x={sx(t.t)} y={y0 + h + 15} textAnchor="middle" className="fill-muted text-[11px] tabular-nums">
                  {step >= 24 * 60 * MIN ? new Date(t.t).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : clock(t.t)}
                </text>
                {step < 24 * 60 * MIN && t.major ? (
                  <text x={sx(t.t)} y={y0 + h + 29} textAnchor="middle" className="fill-ink text-[11px] font-medium">{dayLabel(t.t)}</text>
                ) : null}
              </g>
            ))
          : null}
        {keys.map((k) => {
          const r = rows[k] ?? [];
          const s = scales[k];
          const y = yOf(k);
          const dim = !solo && focusKey !== k;
          // Same-unit variables share one range (so heights are comparable); different units each get their own range, and the left numbers are the focused one's.
          return (
            <g key={k} opacity={dim ? 0.85 : 1}>
              {solo || focusKey === k ? (
                <path
                  d={`${r.map((p, i) => `${i ? "L" : "M"}${sx(p.x).toFixed(1)},${y(p.max).toFixed(1)}`).join("")}${[...r].reverse().map((p) => `L${sx(p.x).toFixed(1)},${y(p.min).toFixed(1)}`).join("")}Z`}
                  fill={colorOf(k)}
                  opacity={0.12}
                  clipPath="url(#plot-clip)"
                />
              ) : null}
              <path d={pathOf(r, sx, y)} fill="none" stroke={colorOf(k)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" clipPath="url(#plot-clip)" />
              {hover && r.length ? (() => {
                const p = r[nearest(r, hover.x)];
                return <circle cx={sx(p.x)} cy={y(p.avg)} r={4.5} fill={colorOf(k)} stroke="var(--color-card)" strokeWidth={2} />;
              })() : null}
              <title>{`${metricInfo(k).label}: ${fmt(s.lo)}–${fmt(s.hi)}`}</title>
            </g>
          );
        })}
      </g>
    );
  }

  const tip = hover && hoverRows.length ? hoverRows : null;
  const tipRow = tip ? rows[tip[0].k][tip[0].i] : null;

  return (
    <div
      ref={setOuter}
      className={cn("rounded-2xl border bg-card p-3 transition-colors", over ? "border-kelp ring-2 ring-kelp/30" : "border-line")}
      onDragOver={(e) => {
        if (onDropMetric && e.dataTransfer.types.includes("text/x-metric")) { e.preventDefault(); setOver(true); }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const k = e.dataTransfer.getData("text/x-metric");
        if (k && onDropMetric) { e.preventDefault(); onDropMetric(k); }
      }}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="Legend">
          {order.map((k) => {
            const last = rows[k]?.[rows[k].length - 1];
            return (
              <li key={k}>
                <button
                  type="button"
                  onClick={() => setFocus(k)}
                  title={mode === "overlay" ? "Show this variable's numbers on the left axis" : undefined}
                  className={cn("inline-flex min-h-8 items-center gap-2 rounded-full px-2 hover:bg-paper-deep", focusKey === k && mode === "overlay" ? "bg-paper-deep" : "")}
                >
                  <span className="h-1 w-5 rounded-full" style={{ background: colorOf(k) }} aria-hidden />
                  <span>{metricInfo(k).label}</span>
                  {last ? <span className="tabular-nums text-muted">{fmt(last.avg)} {metricInfo(k).unit}</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex gap-1" role="group" aria-label="Chart layout">
          {(["overlay", "stacked"] as Mode[]).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={!table && mode === m}
              onClick={() => { setMode(m); setTable(false); }}
              className={cn("min-h-8 rounded-full px-3 text-xs", !table && mode === m ? "bg-kelp text-paper" : "border border-line bg-card")}
            >
              {m === "overlay" ? "On one chart" : "Side by side"}
            </button>
          ))}
          <button type="button" aria-pressed={table} onClick={() => setTable(!table)} className={cn("min-h-8 rounded-full px-3 text-xs", table ? "bg-kelp text-paper" : "border border-line bg-card")}>
            Table
          </button>
        </div>
      </div>

      {mode === "overlay" && order.length > 1 && !table ? (
        <p className="mb-1 text-xs text-muted">
          Each variable is stretched to the height of the chart so their shapes can be compared. The numbers on the left are for{" "}
          <strong className="font-medium text-ink">{metricInfo(focusKey).label}</strong>; click another name above to switch them.
        </p>
      ) : null}

      {table ? (
        <div className="max-h-80 overflow-auto rounded-xl border border-line">
          <table className="w-full text-left text-sm tabular-nums">
            <thead className="sticky top-0 bg-paper-deep text-xs text-muted">
              <tr>
                <th className="p-2">Time</th>
                {order.map((k) => <th key={k} className="p-2">{metricInfo(k).label} {metricInfo(k).unit}</th>)}
              </tr>
            </thead>
            <tbody>
              {[...(rows[order[0]] ?? [])].filter((r) => r.x >= v0 && r.x <= v1).reverse().slice(0, 200).map((r) => (
                <tr key={r.x} className="border-t border-line">
                  <td className="p-2">{dayLabel(r.x)} {clock(r.x)}</td>
                  {order.map((k) => {
                    const o = rows[k]?.[nearest(rows[k] ?? [], r.x)];
                    return <td key={k} className="p-2">{o && Math.abs(o.x - r.x) < 30 * MIN ? fmt(o.avg) : "–"}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={box} className="relative">
          <svg
            width={width}
            height={svgH}
            viewBox={`0 0 ${width} ${svgH}`}
            className="block touch-pan-y select-none"
            role="img"
            aria-label={`Chart of ${order.map((k) => metricInfo(k).label).join(", ")} over time`}
            onPointerMove={move}
            onPointerLeave={() => setHover(null)}
          >
            <defs>
              <clipPath id="plot-clip"><rect x={PAD.l} y={0} width={plotW} height={svgH} /></clipPath>
            </defs>
            {mode === "overlay" ? (
              renderPanel({ keys: order, y0: PAD.t, h: overlayH - PAD.t - PAD.b, bottom: true })
            ) : (
              order.map((k, i) => renderPanel({ keys: [k], y0: PAD.t + i * (PH + GAP), h: PH, bottom: i === order.length - 1 }))
            )}
            {hover ? <line x1={sx(hover.x)} x2={sx(hover.x)} y1={PAD.t} y2={svgH - PAD.b} stroke="var(--color-muted)" strokeWidth={1} strokeDasharray="3 3" /> : null}
          </svg>
          {tip && tipRow && hover ? (
            <div
              className="pointer-events-none absolute z-10 rounded-xl border border-line bg-card px-3 py-2 text-xs shadow-lg"
              style={{ left: Math.min(Math.max(hover.px + 14, 8), width - 190), top: Math.max(hover.py - 20, 0) }}
            >
              <p className="font-medium">{dayLabel(tipRow.x)} · {clock(tipRow.x)}</p>
              <ul className="mt-1 space-y-0.5">
                {tip.map(({ k, i }) => (
                  <li key={k} className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full" style={{ background: colorOf(k) }} aria-hidden />
                    <span className="text-muted">{metricInfo(k).label}</span>
                    <span className="ml-auto pl-3 tabular-nums">{fmt(rows[k][i].avg)} {metricInfo(k).unit}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}

      <Scrubber rows={rows} order={order} colorOf={colorOf} span={span} view={target.current} shown={view} width={width} onWindow={setWindow} />
    </div>
  );
}

/**
 * The strip under the chart: the whole span of the data, with the window being looked at. Drag the middle to move it, the left edge to
 * start later, or the right edge (the arrow handle) to widen or narrow it. The chart above follows smoothly.
 */
function Scrubber({
  rows,
  order,
  colorOf,
  span,
  view,
  shown,
  width,
  onWindow,
}: {
  rows: Record<string, Row[]>;
  order: string[];
  colorOf: (k: string) => string;
  span: [number, number];
  view: [number, number];
  shown: [number, number];
  width: number;
  onWindow: (a: number, b: number) => void;
}) {
  const H = 52;
  const L = PAD.l;
  const W = width - PAD.l - PAD.r;
  const total = span[1] - span[0];
  const px = (t: number) => L + ((t - span[0]) / total) * W;
  const drag = useRef<{ kind: "move" | "left" | "right"; x0: number; a: number; b: number } | null>(null);
  const [active, setActive] = useState<string | null>(null);

  const mini = useMemo(
    () =>
      order.map((k) => {
        const r = rows[k] ?? [];
        const lo = Math.min(...r.map((p) => p.avg));
        const hi = Math.max(...r.map((p) => p.avg));
        const d = r.map((p, i) => `${i ? "L" : "M"}${px(p.x).toFixed(1)},${(H - 8 - ((p.avg - lo) / (hi - lo || 1)) * (H - 16)).toFixed(1)}`).join("");
        return { k, d };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, order, width, span[0], span[1]],
  );

  const start = (kind: "move" | "left" | "right") => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { kind, x0: e.clientX, a: view[0], b: view[1] };
    setActive(kind);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dt = ((e.clientX - d.x0) / W) * total;
    if (d.kind === "move") {
      const w = d.b - d.a;
      const a = Math.min(Math.max(span[0], d.a + dt), span[1] - w);
      onWindow(a, a + w);
    } else if (d.kind === "left") onWindow(d.a + dt, d.b);
    else onWindow(d.a, d.b + dt);
  };
  const end = () => {
    drag.current = null;
    setActive(null);
  };
  const key = (kind: "left" | "right") => (e: React.KeyboardEvent) => {
    const s = total * 0.05 * (e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0);
    if (!s) return;
    e.preventDefault();
    if (kind === "right") onWindow(view[0], view[1] + s);
    else onWindow(view[0] + s, view[1]);
  };

  // However small the window gets, the two handles are drawn at least MIN_GAP apart (centred on the real window), so the
  // right one never sits on top of the left one and both can always be grabbed. Dragging uses distances, not these positions.
  const MIN_GAP = 44;
  const realA = Math.min(Math.max(px(shown[0]), L), L + W);
  const realB = Math.min(Math.max(px(shown[1]), realA), L + W);
  const gap = Math.max(MIN_GAP, realB - realA);
  const x0 = Math.min(Math.max((realA + realB) / 2 - gap / 2, L), Math.max(L, L + W - gap));
  const x1 = Math.min(x0 + gap, L + W);
  const full = view[1] - view[0] >= total * 0.995;
  return (
    <div className="mt-2">
      <svg width={width} height={H + 6} className="block select-none" onPointerMove={onMove} onPointerUp={end} onPointerCancel={end} aria-label="Zoom bar: drag the arrow handle to widen or narrow the time window">
        <rect x={L} y={3} width={W} height={H} rx={10} fill="var(--color-paper-deep)" />
        {mini.map(({ k, d }) => (
          <path key={k} d={d} transform="translate(0 3)" fill="none" stroke={colorOf(k)} strokeWidth={1.25} opacity={0.7} />
        ))}
        {/* what is outside the window is dimmed */}
        <rect x={L} y={3} width={Math.max(0, x0 - L)} height={H} rx={10} fill="var(--color-card)" opacity={0.6} />
        <rect x={x1} y={3} width={Math.max(0, L + W - x1)} height={H} rx={10} fill="var(--color-card)" opacity={0.6} />
        <rect
          x={x0}
          y={3}
          width={Math.max(8, x1 - x0)}
          height={H}
          rx={10}
          fill="var(--color-kelp)"
          fillOpacity={active ? 0.16 : 0.08}
          stroke="var(--color-kelp)"
          strokeWidth={1.5}
          className={cn(full ? "cursor-default" : "cursor-grab", active === "move" && "cursor-grabbing")}
          onPointerDown={full ? undefined : start("move")}
        />
        {/* left edge */}
        <g role="slider" tabIndex={0} aria-label="Start of the window" aria-valuenow={Math.round(view[0])} onKeyDown={key("left")} onPointerDown={start("left")} className="cursor-ew-resize outline-none">
          <rect x={x0 - 8} y={3} width={16} height={H} fill="transparent" />
          <rect x={x0 - 5} y={H / 2 - 10} width={10} height={26} rx={5} fill="var(--color-kelp)" stroke="var(--color-card)" strokeWidth={2} />
          <path d={`M${x0 - 1.5},${H / 2 - 3} v12 M${x0 + 1.5},${H / 2 - 3} v12`} stroke="var(--color-card)" strokeWidth={1.2} strokeLinecap="round" pointerEvents="none" />
        </g>
        {/* right edge: the two-way arrow. Hold it and drag right to widen the chart's time axis, left to narrow it. */}
        <g role="slider" tabIndex={0} aria-label="End of the window: drag to widen or narrow" aria-valuenow={Math.round(view[1])} onKeyDown={key("right")} onPointerDown={start("right")} className="cursor-ew-resize outline-none">
          <rect x={x1 - 16} y={3} width={32} height={H} fill="transparent" />
          <rect x={x1 - 14} y={H / 2 - 9} width={28} height={24} rx={12} fill="var(--color-kelp)" stroke="var(--color-card)" strokeWidth={2} className={cn("transition-transform", active === "right" && "scale-110")} style={{ transformOrigin: `${x1}px ${H / 2 + 3}px` }} />
          <path d={`M${x1 - 8},${H / 2 + 3} l4,-4 v3 h8 v-3 l4,4 l-4,4 v-3 h-8 v3 z`} fill="var(--color-card)" pointerEvents="none" />
        </g>
      </svg>
      <p className="mt-1 flex flex-wrap justify-between gap-2 text-xs text-muted">
        <span>{dayLabel(view[0])} {clock(view[0])} → {dayLabel(view[1])} {clock(view[1])}</span>
        <span>Hold the arrow handle and drag right to widen, left to narrow. Drag the middle to move.</span>
      </p>
    </div>
  );
}
