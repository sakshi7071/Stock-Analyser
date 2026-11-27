"use client";

import { DashboardShell } from "@/components/DashboardShell";
import { MatrixTable, Notice, Panel, PageTitle, StateMessage, useApiData } from "@/components/ui";
import type { EigenAnalysis } from "@/lib/api";
import { percent } from "@/lib/api";

function EigenContent() {
  const { data, loading, error, reload } = useApiData<EigenAnalysis>("/analytics/eigenvalues");
  return (
    <div className="space-y-6">
      <StateMessage loading={loading} error={error} onRetry={reload} />
      {data && (
        <>
          <Panel title="Covariance matrix" subtitle="Annualized covariance · input to principal component analysis">
            <MatrixTable symbols={data.symbols} values={data.covariance} />
          </Panel>
          <Panel title="Principal components" subtitle="Eigenvalues are ordered from largest to smallest">
            <div className="space-y-4">
              {data.eigenvalues.map((value, index) => {
                const share = data.explained_variance[index] ?? 0;
                return <div key={`${data.symbols[index]}-${index}`}>
                  <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-700">PC {index + 1}</span>
                    <span className="tabular-nums text-slate-500">Eigenvalue {value.toFixed(6)} · {percent(share * 100, 1)} variance explained</span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-blue-500" style={{ width: `${Math.min(100, share * 100)}%` }} /></div>
                </div>;
              })}
            </div>
            <div className="mt-6 overflow-x-auto">
              <table className="w-full min-w-[500px] text-left text-xs">
                <thead><tr className="border-b border-slate-100 text-[10px] uppercase tracking-wide text-slate-400"><th className="pb-3 font-medium">Component</th>{data.symbols.map((symbol) => <th key={symbol} className="pb-3 text-right font-medium">{symbol}</th>)}</tr></thead>
                <tbody>{data.eigenvectors.map((vector, index) => <tr key={index} className="border-b border-slate-50 last:border-0"><th className="py-2.5 font-semibold text-slate-700">PC {index + 1}</th>{vector.map((coefficient, column) => <td key={`${index}-${column}`} className="py-2.5 text-right tabular-nums text-slate-600">{coefficient.toFixed(4)}</td>)}</tr>)}</tbody>
              </table>
            </div>
          </Panel>
          <Panel title="What the components tell you" subtitle="Reading principal component analysis">
            <div className="grid gap-4 text-xs leading-relaxed text-slate-600 md:grid-cols-3">
              <div className="rounded-lg bg-slate-50 p-4"><p className="font-semibold text-slate-800">Eigenvalues</p><p className="mt-2">Measure the amount of variance captured by each independent risk direction. Larger values indicate more portfolio variability.</p></div>
              <div className="rounded-lg bg-slate-50 p-4"><p className="font-semibold text-slate-800">Eigenvectors</p><p className="mt-2">Show each stock&apos;s signed contribution to a principal component. Their sign can flip without changing the component.</p></div>
              <div className="rounded-lg bg-slate-50 p-4"><p className="font-semibold text-slate-800">Explained variance</p><p className="mt-2">The first components often summarize shared movements, revealing whether risk is concentrated in a small number of factors.</p></div>
            </div>
          </Panel>
          <Notice tone="amber">{data.data_notice}</Notice>
        </>
      )}
    </div>
  );
}

export default function EigenvaluesPage() {
  return <DashboardShell><PageTitle eyebrow="Principal components" title="Eigenvalues & eigenvectors" /><EigenContent /></DashboardShell>;
}
