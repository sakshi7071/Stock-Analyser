"use client";

import { useMemo, useState, type FormEvent } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { ActionButton, Notice, Panel, PageTitle, StateMessage, useApiData } from "@/components/ui";
import type { Holding, Portfolio, PurchaseTransaction } from "@/lib/api";
import { apiRequest, money, percent } from "@/lib/api";

type HoldingForm = {
  symbol: string;
  company_name: string;
  quantity: string;
  purchase_price: string;
  current_price: string;
};

const emptyForm: HoldingForm = { symbol: "", company_name: "", quantity: "", purchase_price: "", current_price: "" };

function todayInputDate() {
  const today = new Date();
  const localDate = new Date(today.getTime() - today.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 10);
}

function StockManagementContent() {
  const [refresh, setRefresh] = useState(0);
  const { data, loading, error, reload } = useApiData<Portfolio>("/portfolio", refresh);
  const {
    data: purchaseHistory,
    loading: historyLoading,
    error: historyError,
    reload: reloadHistory,
  } = useApiData<PurchaseTransaction[]>("/portfolio/purchases", refresh);
  const [form, setForm] = useState<HoldingForm>(emptyForm);
  const [editing, setEditing] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [purchaseTarget, setPurchaseTarget] = useState<Holding | null>(null);
  const [purchaseQuantity, setPurchaseQuantity] = useState("");
  const [purchasePrice, setPurchasePrice] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(todayInputDate);
  const [purchaseError, setPurchaseError] = useState("");
  const [purchaseBusy, setPurchaseBusy] = useState(false);

  const holdings = useMemo(() => (data?.holdings ?? []).filter((holding) => {
    const query = search.trim().toLowerCase();
    return !query || holding.symbol.toLowerCase().includes(query) || holding.company_name.toLowerCase().includes(query);
  }), [data, search]);

  function beginEdit(holding: Holding) {
    setEditing(holding.symbol);
    setForm({
      symbol: holding.symbol,
      company_name: holding.company_name,
      quantity: String(holding.quantity),
      purchase_price: String(holding.purchase_price),
      current_price: String(holding.current_price),
    });
    setFormError("");
    setMessage("");
  }

  function resetForm() {
    setEditing(null);
    setForm(emptyForm);
    setFormError("");
  }

  function beginPurchase(holding: Holding) {
    setPurchaseTarget(holding);
    setPurchaseQuantity("");
    setPurchasePrice("");
    setPurchaseDate(todayInputDate());
    setPurchaseError("");
  }

  async function submitPurchase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!purchaseTarget) return;
    const quantity = Number(purchaseQuantity);
    const price = Number(purchasePrice);
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(price) || price <= 0 || !purchaseDate) {
      setPurchaseError("Enter a purchase date and positive quantity and price.");
      return;
    }

    setPurchaseBusy(true);
    setPurchaseError("");
    try {
      await apiRequest<PurchaseTransaction>(
        `/portfolio/${encodeURIComponent(purchaseTarget.symbol)}/purchases`,
        {
          method: "POST",
          body: JSON.stringify({ quantity, purchase_price: price, purchase_date: purchaseDate }),
        },
      );
      setMessage(`Purchase added to ${purchaseTarget.symbol}.`);
      setPurchaseTarget(null);
      setRefresh((current) => current + 1);
    } catch (cause) {
      setPurchaseError(cause instanceof Error ? cause.message : "The purchase could not be recorded.");
    } finally {
      setPurchaseBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    setMessage("");
    const quantity = Number(form.quantity);
    const purchasePrice = Number(form.purchase_price);
    const currentPrice = Number(form.current_price);
    if (!form.company_name.trim() || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(purchasePrice) || purchasePrice <= 0 || !Number.isFinite(currentPrice) || currentPrice <= 0) {
      setFormError("Enter a company name and positive numeric values for quantity and both prices.");
      return;
    }
    if (!editing && !/^[A-Za-z0-9.&-]{1,12}$/.test(form.symbol.trim())) {
      setFormError("Enter a symbol containing 1–12 letters, numbers, dots, ampersands, or hyphens.");
      return;
    }

    const payload = {
      company_name: form.company_name.trim(),
      quantity,
      purchase_price: purchasePrice,
      current_price: currentPrice,
    };
    setBusy(true);
    try {
      if (editing) {
        await apiRequest<Holding>(`/portfolio/${encodeURIComponent(editing)}`, { method: "PUT", body: JSON.stringify(payload) });
        setMessage(`${editing} was updated.`);
      } else {
        await apiRequest<Holding>("/portfolio", { method: "POST", body: JSON.stringify({ ...payload, symbol: form.symbol.trim().toUpperCase() }) });
        setMessage(`${form.symbol.trim().toUpperCase()} was added.`);
      }
      resetForm();
      setRefresh((current) => current + 1);
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : "The holding could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function removeHolding(symbol: string) {
    if (!window.confirm(`Delete ${symbol} from this portfolio?`)) return;
    setMessage("");
    setFormError("");
    setBusy(true);
    try {
      await apiRequest<{ deleted: string }>(`/portfolio/${encodeURIComponent(symbol)}`, { method: "DELETE" });
      if (editing === symbol) resetForm();
      setMessage(`${symbol} was deleted.`);
      setRefresh((current) => current + 1);
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : "The holding could not be deleted.");
    } finally {
      setBusy(false);
    }
  }

  const fields: { key: keyof HoldingForm; label: string; type: string; step?: string; min?: string }[] = [
    { key: "symbol", label: "Stock symbol", type: "text" },
    { key: "company_name", label: "Company name", type: "text" },
    { key: "quantity", label: "Quantity", type: "number", step: "any", min: "0.000001" },
    { key: "purchase_price", label: "Purchase price (₹)", type: "number", step: "any", min: "0.01" },
    { key: "current_price", label: "Current price (₹)", type: "number", step: "any", min: "0.01" },
  ];

  return (
    <div className="space-y-6">
      <StateMessage loading={loading} error={error} onRetry={reload} />
      {data && (
        <>
          <div className="grid gap-5 xl:grid-cols-[0.85fr_1.5fr]">
            <Panel title={editing ? `Edit ${editing}` : "Add a holding"} subtitle="Investment, value, and profit/loss are calculated automatically.">
              <form className="space-y-3.5" onSubmit={submit}>
                {fields.map((field) => (
                  <label key={field.key} className="block text-[11px] font-medium text-slate-600">
                    {field.label}
                    <input
                      type={field.type}
                      required
                      min={field.min}
                      step={field.step}
                      maxLength={field.type === "text" ? (field.key === "symbol" ? 12 : 100) : undefined}
                      disabled={busy || (editing !== null && field.key === "symbol")}
                      value={form[field.key]}
                      onChange={(event) => setForm((current) => ({ ...current, [field.key]: event.target.value }))}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-800 outline-none transition placeholder:text-slate-300 focus:border-blue-400 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50"
                      placeholder={field.key === "symbol" ? "e.g. TCS" : field.key === "company_name" ? "Company name" : "0"}
                    />
                  </label>
                ))}
                {formError && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{formError}</p>}
                {message && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{message}</p>}
                <div className="flex flex-wrap gap-2 pt-1">
                  <ActionButton type="submit" disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Add stock"}</ActionButton>
                  {editing && <ActionButton variant="secondary" onClick={resetForm} disabled={busy}>Cancel edit</ActionButton>}
                </div>
              </form>
            </Panel>
            <Panel title="Portfolio holdings" subtitle={`${data.holdings.length} positions · persisted in SQLite`}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search symbol or company…" className="w-full max-w-xs rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
                <span className="text-[11px] text-slate-400">{holdings.length} results</span>
              </div>
              {holdings.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[780px] text-left text-[11px]">
                    <thead><tr className="border-b border-slate-100 text-[9px] uppercase tracking-wide text-slate-400"><th className="pb-3 font-medium">Stock</th><th className="pb-3 text-right font-medium">Qty</th><th className="pb-3 text-right font-medium">Avg. purchase</th><th className="pb-3 text-right font-medium">Current</th><th className="pb-3 text-right font-medium">Investment</th><th className="pb-3 text-right font-medium">P/L</th><th className="pb-3 text-right font-medium">Actions</th></tr></thead>
                    <tbody>{holdings.map((holding) => <tr key={holding.symbol} className="border-b border-slate-50 last:border-0">
                      <td className="py-3"><span className="font-semibold text-slate-700">{holding.symbol}</span><span className="mt-0.5 block max-w-32 truncate text-[9px] text-slate-400">{holding.company_name}</span></td>
                      <td className="py-3 text-right tabular-nums text-slate-600">{holding.quantity.toLocaleString("en-IN")}</td>
                      <td className="py-3 text-right tabular-nums text-slate-600">{money(holding.purchase_price)}</td>
                      <td className="py-3 text-right tabular-nums text-slate-600">{money(holding.current_price)}</td>
                      <td className="py-3 text-right tabular-nums text-slate-600">{money(holding.investment)}</td>
                      <td className={`py-3 text-right font-medium tabular-nums ${holding.profit_loss >= 0 ? "text-emerald-600" : "text-rose-600"}`}>{money(holding.profit_loss)}<span className="mt-0.5 block text-[9px]">{percent(holding.profit_loss_percentage)}</span></td>
                      <td className="py-3 text-right"><div className="inline-flex gap-1"><button type="button" disabled={busy || purchaseBusy} onClick={() => beginPurchase(holding)} className="rounded-md border border-blue-100 px-2 py-1 text-[10px] text-blue-700 hover:bg-blue-50 disabled:opacity-50">Buy more</button><button type="button" disabled={busy || purchaseBusy} onClick={() => beginEdit(holding)} className="rounded-md border border-slate-200 px-2 py-1 text-[10px] text-slate-600 hover:bg-slate-50 disabled:opacity-50">Edit</button><button type="button" disabled={busy || purchaseBusy} onClick={() => void removeHolding(holding.symbol)} className="rounded-md border border-rose-100 px-2 py-1 text-[10px] text-rose-600 hover:bg-rose-50 disabled:opacity-50">Delete</button></div></td>
                    </tr>)}</tbody>
                  </table>
                </div>
              ) : <p className="py-12 text-center text-xs text-slate-400">No holdings match this search.</p>}
            </Panel>
          </div>
          <Panel title="Purchase history" subtitle="Individual purchases are retained, including after a holding is deleted.">
            <StateMessage loading={historyLoading} error={historyError} onRetry={reloadHistory} />
            {purchaseHistory && (purchaseHistory.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left text-[11px]">
                  <thead><tr className="border-b border-slate-100 text-[9px] uppercase tracking-wide text-slate-400"><th className="pb-3 font-medium">Stock</th><th className="pb-3 font-medium">Type</th><th className="pb-3 text-right font-medium">Date</th><th className="pb-3 text-right font-medium">Quantity</th><th className="pb-3 text-right font-medium">Price / share</th><th className="pb-3 text-right font-medium">Transaction value</th></tr></thead>
                  <tbody>{purchaseHistory.map((transaction) => (
                    <tr key={transaction.id} className="border-b border-slate-50 last:border-0">
                      <td className="py-3 font-semibold text-slate-700">{transaction.symbol}</td>
                      <td className="py-3 text-slate-500">{transaction.is_opening_balance ? "Opening balance" : "Purchase"}</td>
                      <td className="py-3 text-right text-slate-500">{transaction.purchase_date ?? "Date not recorded"}</td>
                      <td className="py-3 text-right tabular-nums text-slate-600">{transaction.quantity.toLocaleString("en-IN")}</td>
                      <td className="py-3 text-right tabular-nums text-slate-600">{money(transaction.purchase_price)}</td>
                      <td className="py-3 text-right tabular-nums text-slate-600">{money(transaction.transaction_value)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : <p className="py-8 text-center text-xs text-slate-400">No purchase transactions are recorded.</p>)}
          </Panel>
          <Notice tone="amber">{data.data_notice} Symbols not in the built-in sector map are categorized as “Other”.</Notice>
        </>
      )}
      {purchaseTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="presentation">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="purchase-dialog-title"
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
          >
            <h2 id="purchase-dialog-title" className="text-base font-semibold text-slate-900">Buy more {purchaseTarget.symbol}</h2>
            <p className="mt-1 text-xs text-slate-500">
              Current position: {purchaseTarget.quantity.toLocaleString("en-IN")} shares at {money(purchaseTarget.purchase_price)} average.
            </p>
            <form className="mt-5 space-y-3.5" onSubmit={submitPurchase}>
              <label className="block text-[11px] font-medium text-slate-600">
                Additional quantity
                <input
                  type="number"
                  required
                  min="0.000001"
                  step="any"
                  value={purchaseQuantity}
                  onChange={(event) => setPurchaseQuantity(event.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                />
              </label>
              <label className="block text-[11px] font-medium text-slate-600">
                Purchase price per share (₹)
                <input
                  type="number"
                  required
                  min="0.01"
                  step="any"
                  value={purchasePrice}
                  onChange={(event) => setPurchasePrice(event.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                />
              </label>
              <label className="block text-[11px] font-medium text-slate-600">
                Purchase date
                <input
                  type="date"
                  required
                  max={todayInputDate()}
                  value={purchaseDate}
                  onChange={(event) => setPurchaseDate(event.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                />
              </label>
              {purchaseError && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{purchaseError}</p>}
              <div className="flex justify-end gap-2 pt-1">
                <ActionButton type="button" variant="secondary" disabled={purchaseBusy} onClick={() => setPurchaseTarget(null)}>Cancel</ActionButton>
                <ActionButton type="submit" disabled={purchaseBusy}>{purchaseBusy ? "Recording…" : "Confirm purchase"}</ActionButton>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

export default function StockManagementPage() {
  return <DashboardShell><PageTitle eyebrow="Holdings" title="Stock management" /><StockManagementContent /></DashboardShell>;
}
