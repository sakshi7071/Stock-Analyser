"use client";

import { useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { ActionButton, Notice, Panel, PageTitle, StateMessage, StatCard, useApiData } from "@/components/ui";
import type { Performance, ReportSummary, RiskAnalysis } from "@/lib/api";
import { downloadReport, money, percent } from "@/lib/api";

function ReportsContent() {
  const [refresh, setRefresh] = useState(0);
  const summary = useApiData<ReportSummary>("/reports/summary", refresh);
  const performance = useApiData<Performance>("/reports/performance", refresh);
  const risk = useApiData<RiskAnalysis>("/reports/risk", refresh);
  const [downloading, setDownloading] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const [downloadMessage, setDownloadMessage] = useState("");

  async function download(path: string, filename: string, label: string) {
    setDownloading(label);
    setDownloadError("");
    setDownloadMessage("");
    try {
      await downloadReport(path, filename);
      setDownloadMessage(`${label} downloaded.`);
    } catch (cause) {
      setDownloadError(cause instanceof Error ? cause.message : "The download failed.");
    } finally {
      setDownloading("");
    }
  }

  const firstError = summary.error || performance.error || risk.error;
  const loading = summary.loading || performance.loading || risk.loading;

  return (
    <div className="space-y-6">
      <StateMessage loading={loading} error={firstError} onRetry={() => setRefresh((current) => current + 1)} />
      {downloadError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">{downloadError}</p>}
      {downloadMessage && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-700">{downloadMessage}</p>}
      {summary.data && (
        <>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div><p className="text-sm font-semibold text-slate-800">Portfolio report</p><p className="mt-1 text-xs text-slate-400">Generated {summary.data.generated_at} · {summary.data.holding_count} holdings</p></div>
            <div className="flex flex-wrap gap-2">
              <ActionButton disabled={Boolean(downloading)} onClick={() => void download("/reports/summary.pdf", "stockanalyzer-report.pdf", "PDF report")}>{downloading === "PDF report" ? "Preparing PDF…" : "Download PDF report"}</ActionButton>
              <ActionButton variant="secondary" disabled={Boolean(downloading)} onClick={() => void download("/reports/holdings.csv", "stockanalyzer-holdings.csv", "Holdings CSV")}>{downloading === "Holdings CSV" ? "Preparing CSV…" : "Export holdings CSV"}</ActionButton>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Portfolio value" value={money(summary.data.portfolio_value)} detail="Based on sample prices" tone="blue" icon="PV" />
            <StatCard label="Total investment" value={money(summary.data.investment)} detail="Original purchase basis" icon="IN" />
            <StatCard label="Total profit / loss" value={money(summary.data.profit_loss)} detail={percent(summary.data.profit_loss_percentage)} tone={summary.data.profit_loss >= 0 ? "positive" : "negative"} icon="P/L" />
            <StatCard label="Daily 95% VaR" value={money(summary.data.risk.value_at_risk.daily_amount)} detail="Historical sample estimate" tone="negative" icon="VaR" />
          </div>
          <div className="grid gap-5 xl:grid-cols-2">
            <Panel title="Performance report" subtitle="Sample historical performance summary">
              {performance.data ? <div className="space-y-3">
                <div className="flex justify-between border-b border-slate-100 pb-3 text-xs"><span className="text-slate-500">Portfolio return</span><span className={`font-semibold ${performance.data.portfolio_return_percentage >= 0 ? "text-emerald-600" : "text-rose-600"}`}>{percent(performance.data.portfolio_return_percentage)}</span></div>
                <div className="flex justify-between border-b border-slate-100 pb-3 text-xs"><span className="text-slate-500">Best performer</span><span className="font-semibold text-slate-700">{performance.data.best_performer?.symbol ?? "—"} {performance.data.best_performer ? `(${percent(performance.data.best_performer.return_percentage)})` : ""}</span></div>
                <div className="flex justify-between text-xs"><span className="text-slate-500">Worst performer</span><span className="font-semibold text-slate-700">{performance.data.worst_performer?.symbol ?? "—"} {performance.data.worst_performer ? `(${percent(performance.data.worst_performer.return_percentage)})` : ""}</span></div>
              </div> : <p className="text-xs text-slate-400">{performance.error || "Loading…"}</p>}
            </Panel>
            <Panel title="Risk analysis report" subtitle="Annualized sample portfolio risk">
              {risk.data ? <div className="space-y-3">
                <div className="flex justify-between border-b border-slate-100 pb-3 text-xs"><span className="text-slate-500">Annualized volatility</span><span className="font-semibold text-slate-700">{percent(risk.data.volatility * 100)}</span></div>
                <div className="flex justify-between border-b border-slate-100 pb-3 text-xs"><span className="text-slate-500">Portfolio variance</span><span className="font-semibold tabular-nums text-slate-700">{risk.data.portfolio_variance.toFixed(5)}</span></div>
                <div className="flex justify-between text-xs"><span className="text-slate-500">Standard deviation</span><span className="font-semibold text-slate-700">{percent(risk.data.standard_deviation * 100)}</span></div>
              </div> : <p className="text-xs text-slate-400">{risk.error || "Loading…"}</p>}
            </Panel>
          </div>
          <Panel title="Holdings summary" subtitle="Current positions and calculated profit/loss">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px] text-left text-xs">
                <thead><tr className="border-b border-slate-100 text-[10px] uppercase tracking-wide text-slate-400"><th className="pb-3 font-medium">Stock</th><th className="pb-3 text-right font-medium">Quantity</th><th className="pb-3 text-right font-medium">Investment</th><th className="pb-3 text-right font-medium">Current value</th><th className="pb-3 text-right font-medium">Profit / loss</th></tr></thead>
                <tbody>{summary.data.holdings.map((holding) => <tr key={holding.symbol} className="border-b border-slate-50 last:border-0"><td className="py-3 font-semibold text-slate-700">{holding.symbol}<span className="mt-0.5 block text-[10px] font-normal text-slate-400">{holding.company_name}</span></td><td className="py-3 text-right tabular-nums text-slate-600">{holding.quantity.toLocaleString("en-IN")}</td><td className="py-3 text-right tabular-nums text-slate-600">{money(holding.investment)}</td><td className="py-3 text-right tabular-nums text-slate-600">{money(holding.current_value)}</td><td className={`py-3 text-right font-medium tabular-nums ${holding.profit_loss >= 0 ? "text-emerald-600" : "text-rose-600"}`}>{money(holding.profit_loss)}</td></tr>)}</tbody>
              </table>
            </div>
          </Panel>
          <Notice tone="amber">{summary.data.data_notice}</Notice>
        </>
      )}
    </div>
  );
}

export default function ReportsPage() {
  return <DashboardShell><PageTitle eyebrow="Exports & summaries" title="Portfolio reports" /><ReportsContent /></DashboardShell>;
}
