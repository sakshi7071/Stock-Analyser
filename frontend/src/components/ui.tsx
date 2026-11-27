"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/api";

export function useApiData<T>(path: string, refreshKey = 0) {
  const [retry, setRetry] = useState(0);
  const [resource, setResource] = useState<{ key: string; data: T | null; error: string }>({
    key: "",
    data: null,
    error: "",
  });
  const requestKey = `${path}\u0000${refreshKey}\u0000${retry}`;

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<T>(path, { signal: controller.signal })
      .then((data) => setResource({ key: requestKey, data, error: "" }))
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setResource({
          key: requestKey,
          data: null,
          error: cause instanceof Error ? cause.message : "Unable to load data.",
        });
      });

    return () => controller.abort();
  }, [path, requestKey]);

  const current = resource.key === requestKey;
  return {
    data: current ? resource.data : null,
    loading: !current,
    error: current ? resource.error : "",
    reload: () => setRetry((value) => value + 1),
  };
}

export function PageTitle({ eyebrow, title, action }: { eyebrow?: string; title: string; action?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        {eyebrow && <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-blue-600">{eyebrow}</p>}
        <h2 className="text-lg font-semibold tracking-tight text-slate-900">{title}</h2>
      </div>
      {action}
    </div>
  );
}

export function Panel({ title, subtitle, action, children, className = "" }: {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_8px_rgba(15,23,42,0.025)] sm:p-6 ${className}`}>
      {(title || subtitle || action) && (
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title && <h3 className="text-sm font-semibold text-slate-800">{title}</h3>}
            {subtitle && <p className="mt-1 text-xs leading-relaxed text-slate-400">{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function StatCard({ label, value, detail, tone = "neutral", icon }: {
  label: string;
  value: string;
  detail?: string;
  tone?: "neutral" | "positive" | "negative" | "blue";
  icon?: string;
}) {
  const color = tone === "positive" ? "text-emerald-600" : tone === "negative" ? "text-rose-600" : tone === "blue" ? "text-blue-600" : "text-slate-900";
  return (
    <article className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_8px_rgba(15,23,42,0.025)]">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[12px] font-medium text-slate-500">{label}</p>
        {icon && <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-[10px] font-bold text-blue-600">{icon}</span>}
      </div>
      <p className={`mt-4 text-[21px] font-semibold tracking-tight sm:text-[24px] ${color}`}>{value}</p>
      {detail && <p className="mt-1.5 text-[11px] text-slate-400">{detail}</p>}
    </article>
  );
}

export function StateMessage({ loading, error, onRetry }: { loading: boolean; error: string; onRetry: () => void }) {
  if (loading) {
    return <div className="rounded-xl border border-slate-200 bg-white px-5 py-8 text-center text-sm text-slate-500">Loading portfolio analytics…</div>;
  }
  if (error) {
    return (
      <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800">
        <p>{error}</p>
        <button type="button" onClick={onRetry} className="mt-3 rounded-md border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium hover:bg-rose-100">Try again</button>
      </div>
    );
  }
  return null;
}

export function Notice({ children, tone = "blue" }: { children: React.ReactNode; tone?: "blue" | "amber" }) {
  return (
    <div className={`rounded-lg border px-4 py-3 text-xs leading-relaxed ${tone === "amber" ? "border-amber-200 bg-amber-50 text-amber-800" : "border-blue-100 bg-blue-50/70 text-blue-800"}`}>
      {children}
    </div>
  );
}

export function LineChart({ dates, series, height = 260 }: {
  dates: string[];
  series: { name: string; values: number[]; color: string }[];
  height?: number;
}) {
  const width = 720;
  const left = 48;
  const right = 12;
  const top = 14;
  const bottom = 34;
  const values = series.flatMap((item) => item.values).filter(Number.isFinite);
  if (!values.length) return <p className="py-12 text-center text-sm text-slate-400">No chart data available.</p>;
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const padding = Math.max((maximum - minimum) * 0.12, Math.abs(maximum) * 0.01, 0.5);
  const low = minimum - padding;
  const high = maximum + padding;
  const x = (index: number, length: number) => left + (length < 2 ? 0 : (index / (length - 1)) * (width - left - right));
  const y = (value: number) => top + ((high - value) / (high - low)) * (height - top - bottom);
  const labels = [0, Math.round((dates.length - 1) / 2), dates.length - 1].filter((value, index, list) => list.indexOf(value) === index);

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full overflow-visible" role="img" aria-label="Portfolio performance line chart">
        {[0, 1, 2, 3].map((step) => {
          const value = high - ((high - low) * step) / 3;
          const yPos = y(value);
          return (
            <g key={step}>
              <line x1={left} x2={width - right} y1={yPos} y2={yPos} stroke="#e9eef5" strokeDasharray="4 5" />
              <text x={left - 8} y={yPos + 3} textAnchor="end" className="fill-slate-400 text-[10px]">{value.toFixed(0)}</text>
            </g>
          );
        })}
        {series.map((item) => {
          const points = item.values.map((value, index) => `${x(index, item.values.length)},${y(value)}`).join(" ");
          return <polyline key={item.name} points={points} fill="none" stroke={item.color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />;
        })}
        {labels.map((index) => (
          <text key={index} x={x(index, dates.length)} y={height - 7} textAnchor="middle" className="fill-slate-400 text-[10px]">{dates[index]}</text>
        ))}
      </svg>
      <div className="mt-1 flex flex-wrap gap-x-5 gap-y-2">
        {series.map((item) => (
          <span key={item.name} className="inline-flex items-center gap-2 text-[11px] text-slate-500">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />{item.name}
          </span>
        ))}
      </div>
    </div>
  );
}

export function DonutChart({ items }: { items: { name: string; value: number; color: string }[] }) {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  if (!total) return <p className="py-10 text-center text-sm text-slate-400">No holdings to display.</p>;
  return (
    <div className="relative mx-auto h-52 w-52">
      <svg viewBox="0 0 200 200" className="h-full w-full -rotate-90" role="img" aria-label="Portfolio allocation donut chart">
        <circle cx="100" cy="100" r="72" fill="none" stroke="#edf1f6" strokeWidth="28" />
        {items.map((item, index) => {
          const fraction = item.value / total;
          const offset = items.slice(0, index).reduce((sum, slice) => sum + slice.value / total, 0);
          return <circle key={item.name} cx="100" cy="100" r="72" fill="none" stroke={item.color} strokeWidth="28" strokeDasharray={`${fraction * 452.39} 452.39`} strokeDashoffset={-offset * 452.39} />;
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[10px] font-medium uppercase tracking-wide text-slate-400">Holdings</span>
        <span className="mt-1 text-2xl font-semibold text-slate-900">{items.length}</span>
      </div>
    </div>
  );
}

export function MatrixTable({ symbols, values, percentage = false }: { symbols: string[]; values: number[][]; percentage?: boolean }) {
  return (
    <div className="max-w-full overflow-auto rounded-lg border border-slate-100">
      <table className="w-full min-w-max border-collapse text-right text-[11px]">
        <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
          <tr><th className="sticky left-0 bg-slate-50 px-3 py-2 text-left">Symbol</th>{symbols.map((symbol) => <th key={symbol} className="px-3 py-2">{symbol}</th>)}</tr>
        </thead>
        <tbody>
          {symbols.map((symbol, row) => (
            <tr key={symbol} className="border-t border-slate-100">
              <th className="sticky left-0 bg-white px-3 py-2 text-left font-semibold text-slate-700">{symbol}</th>
              {symbols.map((column, col) => {
                const value = values[row]?.[col] ?? 0;
                const shade = percentage ? Math.max(0, Math.min(0.35, Math.abs(value) * 0.25)) : Math.max(0, Math.min(0.35, Math.abs(value) * 0.8));
                const background = percentage
                  ? value >= 0 ? `rgba(16, 185, 129, ${shade})` : `rgba(244, 63, 94, ${shade})`
                  : `rgba(37, 99, 235, ${shade})`;
                return <td key={column} className="px-3 py-2 tabular-nums text-slate-600" style={{ backgroundColor: background }}>{percentage ? `${(value * 100).toFixed(0)}%` : value.toFixed(4)}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ActionButton({ children, onClick, disabled, variant = "primary", type = "button" }: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: "primary" | "secondary" | "danger";
  type?: "button" | "submit";
}) {
  const classes = variant === "primary"
    ? "border-blue-600 bg-blue-600 text-white hover:bg-blue-700"
    : variant === "danger"
      ? "border-rose-200 bg-white text-rose-600 hover:bg-rose-50"
      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50";
  return <button type={type} onClick={onClick} disabled={disabled} className={`inline-flex items-center justify-center rounded-lg border px-3.5 py-2 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${classes}`}>{children}</button>;
}
