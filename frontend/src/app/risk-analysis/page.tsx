"use client";

import { DashboardShell } from "@/components/DashboardShell";
import { MatrixTable, Notice, Panel, PageTitle, StateMessage, StatCard, useApiData } from "@/components/ui";
import type { RiskAnalysis } from "@/lib/api";
import { money, percent } from "@/lib/api";

function RiskContent() {
  const { data, loading, error, reload } = useApiData<RiskAnalysis>("/analytics/risk");
  return (
    <div className="space-y-6">
      <StateMessage loading={loading} error={error} onRetry={reload} />
      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Portfolio variance" value={data.portfolio_variance.toFixed(5)} detail="Annualized covariance estimate" icon="σ²" tone="blue" />
            <StatCard label="Standard deviation" value={percent(data.standard_deviation * 100)} detail="Annualized portfolio returns" icon="SD" />
            <StatCard label="Annualized volatility" value={percent(data.volatility * 100)} detail="Standard deviation × √252" icon="VOL" />
            <StatCard label="Daily 95% VaR" value={money(data.value_at_risk.daily_amount)} detail={`${percent(data.value_at_risk.daily_percentage)} of current value`} icon="VaR" tone="negative" />
          </div>
          <Panel title="Risk interpretation" subtitle="A statistical summary, not a forecast">
            <div className="space-y-3">
              <p className="text-sm leading-relaxed text-slate-700">{data.interpretation}</p>
              <p className="text-xs leading-relaxed text-slate-500">The historical Value at Risk estimates a one-day loss threshold from the 5th percentile of simulated returns. Losses can exceed this amount; VaR is not a maximum-loss guarantee.</p>
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-500">Calculation method: {data.value_at_risk.method}</p>
            </div>
          </Panel>
          <div className="grid gap-5 xl:grid-cols-2">
            <Panel title="Annualized covariance matrix" subtitle="Pairwise covariance of sample daily returns × 252">
              <MatrixTable symbols={data.symbols} values={data.covariance} />
            </Panel>
            <Panel title="Correlation matrix" subtitle="Linear co-movement · values range from −1 to +1">
              <MatrixTable symbols={data.symbols} values={data.correlation} percentage />
            </Panel>
          </div>
          <Notice tone="amber">{data.data_notice}</Notice>
        </>
      )}
    </div>
  );
}

export default function RiskAnalysisPage() {
  return <DashboardShell><PageTitle eyebrow="Portfolio exposure" title="Risk analysis" /><RiskContent /></DashboardShell>;
}
