"use client";

import { useMemo, useState } from "react";

export interface ChartDetailRow {
  label: string;
  value: string;
  tone?: "neutral" | "good" | "bad";
}

export interface HoverLinePoint {
  tMs: number;
  value: number | null;
  details?: ChartDetailRow[];
}

export interface HoverBarPoint {
  tMs: number;
  value: number | null;
  color?: string;
  opacity?: number;
  details?: ChartDetailRow[];
}

const clamp = (n: number, min: number, max: number) =>
  Math.min(max, Math.max(min, n));

const dateLabel = (tMs: number) =>
  new Date(tMs).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

const toneColor = (tone: ChartDetailRow["tone"]) =>
  tone === "good"
    ? "var(--win)"
    : tone === "bad"
      ? "var(--loss)"
      : "var(--ink)";

function AxisLabels({ times }: { times: number[] }) {
  if (times.length < 2) return null;
  const middle = times[Math.floor(times.length / 2)]!;
  return (
    <div
      className="num mt-1 grid grid-cols-3 text-[10px]"
      style={{ color: "var(--ink-2)" }}
    >
      <span>{dateLabel(times[0]!)}</span>
      <span className="text-center">{dateLabel(middle)}</span>
      <span className="text-right">{dateLabel(times[times.length - 1]!)}</span>
    </div>
  );
}

function Tooltip({
  leftPct,
  title,
  value,
  details,
}: {
  leftPct: number;
  title: string;
  value: string;
  details?: ChartDetailRow[];
}) {
  return (
    <div
      className="pointer-events-none absolute top-2 z-10 min-w-40 rounded-[var(--radius-btn)] border px-3 py-2 text-xs shadow-[0_12px_30px_rgba(31,30,29,0.12)]"
      style={{
        left: `${clamp(leftPct, 14, 86)}%`,
        transform: "translateX(-50%)",
        background: "var(--surface)",
        borderColor: "var(--border)",
      }}
    >
      <p className="num text-[10px]" style={{ color: "var(--ink-2)" }}>
        {title}
      </p>
      <p className="num mt-1 text-sm">{value}</p>
      {details && details.length > 0 && (
        <div
          className="mt-2 grid gap-1 border-t pt-2"
          style={{ borderColor: "var(--border)" }}
        >
          {details.map((row) => (
            <div
              key={row.label}
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-3"
            >
              <span className="truncate" style={{ color: "var(--ink-2)" }}>
                {row.label}
              </span>
              <span className="num" style={{ color: toneColor(row.tone) }}>
                {row.value}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function HoverLineChart({
  points,
  formatValue,
  tone = "var(--accent)",
  ariaLabel,
  heightClass = "h-28",
  zeroBaseline = true,
}: {
  points: HoverLinePoint[];
  formatValue: (value: number) => string;
  tone?: string;
  ariaLabel: string;
  heightClass?: string;
  zeroBaseline?: boolean;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const data = useMemo(
    () =>
      points
        .filter(
          (p): p is HoverLinePoint & { value: number } =>
            Number.isFinite(p.tMs) && Number.isFinite(p.value ?? NaN),
        )
        .slice()
        .sort((a, b) => a.tMs - b.tMs),
    [points],
  );

  const model = useMemo(() => {
    if (data.length < 2) return null;
    const values = data.map((p) => p.value);
    const min = zeroBaseline ? Math.min(0, ...values) : Math.min(...values);
    const max = zeroBaseline ? Math.max(0, ...values) : Math.max(...values);
    const span = max - min || 1;
    const start = data[0]!.tMs;
    const end = data[data.length - 1]!.tMs;
    const timeSpan = end - start || 1;
    const coords = data.map((p, i) => {
      const x = data.length === 1 ? 50 : ((p.tMs - start) / timeSpan) * 100;
      const y = 92 - ((p.value - min) / span) * 78;
      return { ...p, xPct: x, yPct: y, i };
    });
    const zeroYPct =
      min < 0 && max > 0 ? 92 - ((0 - min) / span) * 78 : null;
    return {
      coords,
      zeroYPct,
      polyline: coords
        .map((p) => `${p.xPct.toFixed(2)},${p.yPct.toFixed(2)}`)
        .join(" "),
    };
  }, [data, zeroBaseline]);

  if (!model) return <div className={`skeleton ${heightClass}`} aria-hidden />;

  const active = activeIndex === null ? null : model.coords[activeIndex] ?? null;
  const onPointerMove = (clientX: number, width: number, left: number) => {
    const xPct = clamp(((clientX - left) / Math.max(1, width)) * 100, 0, 100);
    let best = 0;
    let bestDistance = Infinity;
    model.coords.forEach((point, i) => {
      const distance = Math.abs(point.xPct - xPct);
      if (distance < bestDistance) {
        best = i;
        bestDistance = distance;
      }
    });
    setActiveIndex(best);
  };

  return (
    <div className="relative select-none">
      {active && (
        <Tooltip
          leftPct={active.xPct}
          title={dateLabel(active.tMs)}
          value={formatValue(active.value)}
          details={active.details}
        />
      )}
      <svg
        viewBox="0 0 100 100"
        className={`${heightClass} w-full touch-none`}
        preserveAspectRatio="none"
        aria-label={ariaLabel}
        role="img"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const rect = e.currentTarget.getBoundingClientRect();
          onPointerMove(e.clientX, rect.width, rect.left);
        }}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          onPointerMove(e.clientX, rect.width, rect.left);
        }}
        onPointerLeave={() => setActiveIndex(null)}
      >
        {model.zeroYPct !== null && (
          <line
            x1="0"
            y1={model.zeroYPct}
            x2="100"
            y2={model.zeroYPct}
            stroke="var(--border)"
            strokeWidth="1"
          />
        )}
        <polyline
          points={model.polyline}
          fill="none"
          stroke={tone}
          strokeWidth="1.8"
          vectorEffect="non-scaling-stroke"
        />
        {active && (
          <>
            <line
              x1={active.xPct}
              y1="6"
              x2={active.xPct}
              y2="96"
              stroke="var(--border)"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
            <circle
              cx={active.xPct}
              cy={active.yPct}
              r="2.3"
              fill="var(--surface)"
              stroke={tone}
              strokeWidth="1.4"
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}
      </svg>
      <AxisLabels times={data.map((p) => p.tMs)} />
    </div>
  );
}

export function HoverBarChart({
  points,
  formatValue,
  ariaLabel,
  heightClass = "h-24",
}: {
  points: HoverBarPoint[];
  formatValue: (value: number) => string;
  ariaLabel: string;
  heightClass?: string;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const data = useMemo(
    () =>
      points.filter(
        (p): p is HoverBarPoint & { value: number } =>
          Number.isFinite(p.tMs) && Number.isFinite(p.value ?? NaN),
      ),
    [points],
  );

  const model = useMemo(() => {
    if (data.length === 0) return null;
    const values = data.map((p) => p.value);
    const min = Math.min(0, ...values);
    const max = Math.max(0, ...values);
    const span = max - min || 1;
    const zeroY = 92 - ((0 - min) / span) * 78;
    const slot = 100 / data.length;
    const bars = data.map((p, i) => {
      const y = 92 - ((p.value - min) / span) * 78;
      return {
        ...p,
        i,
        xPct: i * slot + slot / 2,
        rectX: i * slot + slot * 0.14,
        rectWidth: Math.max(0.7, slot * 0.72),
        rectY: Math.min(y, zeroY),
        rectHeight: Math.max(2, Math.abs(zeroY - y)),
      };
    });
    return { bars, zeroY };
  }, [data]);

  if (!model) return <div className={`skeleton ${heightClass}`} aria-hidden />;

  const active = activeIndex === null ? null : model.bars[activeIndex] ?? null;
  const onPointerMove = (clientX: number, width: number, left: number) => {
    const xPct = clamp(((clientX - left) / Math.max(1, width)) * 100, 0, 100);
    let best = 0;
    let bestDistance = Infinity;
    model.bars.forEach((bar, i) => {
      const distance = Math.abs(bar.xPct - xPct);
      if (distance < bestDistance) {
        best = i;
        bestDistance = distance;
      }
    });
    setActiveIndex(best);
  };

  return (
    <div className="relative select-none">
      {active && (
        <Tooltip
          leftPct={active.xPct}
          title={dateLabel(active.tMs)}
          value={formatValue(active.value)}
          details={active.details}
        />
      )}
      <svg
        viewBox="0 0 100 100"
        className={`${heightClass} w-full touch-none`}
        preserveAspectRatio="none"
        aria-label={ariaLabel}
        role="img"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const rect = e.currentTarget.getBoundingClientRect();
          onPointerMove(e.clientX, rect.width, rect.left);
        }}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          onPointerMove(e.clientX, rect.width, rect.left);
        }}
        onPointerLeave={() => setActiveIndex(null)}
      >
        <line
          x1="0"
          y1={model.zeroY}
          x2="100"
          y2={model.zeroY}
          stroke="var(--border)"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
        {model.bars.map((bar) => (
          <rect
            key={`${bar.tMs}:${bar.i}`}
            x={bar.rectX}
            y={bar.rectY}
            width={bar.rectWidth}
            height={bar.rectHeight}
            rx="0.8"
            fill={bar.color ?? "var(--accent)"}
            opacity={bar.opacity ?? 0.85}
          />
        ))}
        {active && (
          <line
            x1={active.xPct}
            y1="6"
            x2={active.xPct}
            y2="96"
            stroke="var(--border)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <AxisLabels times={data.map((p) => p.tMs)} />
    </div>
  );
}
