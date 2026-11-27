"use client";

import { DashboardShell } from "@/components/DashboardShell";
import { Notice, Panel, PageTitle, StateMessage, StatCard, useApiData } from "@/components/ui";
import type { Optimization, OptimizedPortfolio } from "@/lib/api";
import { percent } from "@/lib/api";

function FrontierChart({ candidates, frontier, minimum, maximum }: { candidates: Optimization["sampled_portfolios"]; frontier: Optimization["efficient_frontier"]; minimum: OptimizedPortfolio; maximum: OptimizedPortfolio }) {
  const width = 680;
  const height = 270;
  const pad = { left: 52, right: 20, top: 16, bottom: 42 };
  const all = [...candidates, ...frontier, { volatility: minimum.annual_volatility, return: minimum.expected_annual_return }, { volatility: maximum.annual_volatility, return: maximum.expected_annual_return }];
  const minX = Math.min(...all.map((point) => point.volatility));
  const maxX = Math.max(...all.map((point) => point.volatility));
  const minY = Math.min(...all.map((point) => point.return));
  const maxY = Math.max(...all.map((point) => point.return));
  const scaleX = (value: number) => pad.left + ((value - minX) / (maxX - minX || 1)) * (width - pad.left - pad.right);
  const scaleY = (value: number) => height - pad.bottom - ((value - minY) / (maxY - minY || 1)) * (height - pad.top - pad.bottom);
  const frontierLine = frontier.map((point) => `${scaleX(point.volatility)},${scaleY(point.return)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label="Estimated efficient frontier chart">
      {[0, 1, 2, 3].map((step) => {
        const val = minY + ((maxY - minY) * step) / 3;
        const y = scaleY(val);
        return <g key={step}><line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="#e9eef5" strokeDasharray="4 5" /><text x={pad.left - 8} y={y + 3} textAnchor="end" className="fill-slate-400 text-[10px]">{percent(val * 100, 0)}</text></g>;
      })}
      {candidates.map((point, index) => <circle key={index} cx={scaleX(point.volatility)} cy={scaleY(point.return)} r="2.6" fill="#93b9f4" opacity="0.52" />)}
      <polyline points={frontierLine} fill="none" stroke="#1d4ed8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={scaleX(minimum.annual_volatility)} cy={scaleY(minimum.expected_annual_return)} r="6" fill="#24a38a" stroke="white" strokeWidth="2" />
      <circle cx={scaleX(maximum.annual_volatility)} cy={scaleY(maximum.expected_annual_return)} r="6" fill="#3978e8" stroke="white" strokeWidth="2" />
      <text x={width / 2} y={height - 8} textAnchor="middle" className="fill-slate-500 text-[10px]">Annualized volatility</text>
      <text x="12" y="15" className="fill-slate-500 text-[10px]">Annual return</text>
    </svg>
  );
}

function PortfolioWeights({ portfolio }: { portfolio: OptimizedPortfolio }) {
  return <div className="mt-4 space-y-3">{portfolio.weights.map((item) => <div key={item.symbol}>
    <div className="mb-1 flex justify-between text-[11px]"><span className="font-medium text-slate-600">{item.symbol}</span><span className="tabular-nums text-slate-500">{percent(item.weight * 100, 1)}</span></div>
    <div className="h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-blue-500" style={{ width: `${item.weight * 100}%` }} /></div>
  </div>)}</div>;
}

function OptimizationContent() {
  const { data, loading, error, reload } = useApiData<Optimization>("/analytics/optimization");
  return (
    <div className="space-y-6">
      <StateMessage loading={loading} error={error} onRetry={reload} />
      {data && (
        <>
          <div className="grid gap-5 xl:grid-cols-2">
            {[{ label: "Minimum volatility", data: data.minimum_volatility, tone: "emerald" }, { label: "Maximum Sharpe ratio", data: data.maximum_sharpe, tone: "blue" }].map(({ label, data: result, tone }) => (
              <Panel key={label} title={label} subtitle="Estimated long-only portfolio weights">
                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-lg bg-slate-50 p-3"><p className="text-[10px] text-slate-400">Expected return</p><p className="mt-1 text-sm font-semibold text-slate-800">{percent(result.expected_annual_return * 100)}</p></div>
                  <div className="rounded-lg bg-slate-50 p-3"><p className="text-[10px] text-slate-400">Volatility</p><p className="mt-1 text-sm font-semibold text-slate-800">{percent(result.annual_volatility * 100)}</p></div>
                  <div className="rounded-lg bg-slate-50 p-3"><p className="text-[10px] text-slate-400">Sharpe ratio</p><p className="mt-1 text-sm font-semibold text-slate-800">{result.sharpe_ratio.toFixed(2)}</p></div>
                </div>
                <PortfolioWeights portfolio={result} />
                <p className={`mt-4 border-t border-slate-100 pt-3 text-[10px] ${tone === "emerald" ? "text-emerald-700" : "text-blue-700"}`}>{label === "Minimum volatility" ? "Lowest estimated annualized standard deviation in the candidate set." : "Highest estimated return-to-volatility ratio in the candidate set."}</p>
              </Panel>
            ))}
          </div>
          <Panel title="Estimated efficient frontier" subtitle="Non-dominated return/volatility envelope from long-only Monte Carlo candidates">
            <FrontierChart candidates={data.sampled_portfolios} frontier={data.efficient_frontier} minimum={data.minimum_volatility} maximum={data.maximum_sharpe} />
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-[10px] text-slate-500"><span className="inline-flex items-center gap-2"><i className="h-0.5 w-3 bg-blue-700" />Efficient frontier</span><span className="inline-flex items-center gap-2"><i className="h-2 w-2 rounded-full bg-emerald-500" />Minimum volatility</span><span className="inline-flex items-center gap-2"><i className="h-2 w-2 rounded-full bg-blue-600" />Maximum Sharpe</span><span className="inline-flex items-center gap-2"><i className="h-2 w-2 rounded-full bg-blue-200" />Sampled candidates</span></div>
          </Panel>
          <div className="grid gap-4 sm:grid-cols-2">
            <StatCard label="Optimization method" value="Monte Carlo" detail="12,000 or fewer long-only candidates" icon="MC" tone="blue" />
            <StatCard label="Risk-free rate assumption" value="0%" detail="Sharpe ratio calculated using a zero risk-free rate" icon="RF" />
          </div>
          <Notice tone="amber">{data.data_notice} Expected returns and risk are estimated from simulated history. Optimization results are not investment advice.</Notice>
        </>
      )}
    </div>
  );
}

export default function OptimizationPage() {
  return <DashboardShell><PageTitle eyebrow="Portfolio modeling" title="Portfolio optimization" /><OptimizationContent /></DashboardShell>;
}
