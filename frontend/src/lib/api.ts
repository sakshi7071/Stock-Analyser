export type Holding = {
  symbol: string;
  company_name: string;
  sector: string;
  quantity: number;
  purchase_price: number;
  current_price: number;
  investment: number;
  current_value: number;
  profit_loss: number;
  profit_loss_percentage: number;
  allocation_percentage?: number;
};

export type PurchaseTransaction = {
  id: number;
  symbol: string;
  quantity: number;
  purchase_price: number;
  purchase_date: string | null;
  transaction_value: number;
  is_opening_balance: boolean;
};

export type Portfolio = {
  stocks: string[];
  holdings: Holding[];
  investment: number;
  portfolio_value: number;
  profit_loss: number;
  profit_loss_percentage: number;
  data_notice: string;
};

export type Performance = {
  period: string;
  frequency: string;
  dates: string[];
  portfolio_values: number[];
  portfolio_return_percentage: number;
  stocks: { symbol: string; values: number[]; return_percentage: number }[];
  best_performer: { symbol: string; return_percentage: number } | null;
  worst_performer: { symbol: string; return_percentage: number } | null;
  data_notice: string;
};

export type Allocation = {
  total_value: number;
  holdings: Holding[];
  sectors: { sector: string; value: number; allocation_percentage: number }[];
  data_notice: string;
};

export type RiskAnalysis = {
  symbols: string[];
  covariance: number[][];
  correlation: number[][];
  portfolio_variance: number;
  standard_deviation: number;
  volatility: number;
  daily_volatility: number;
  value_at_risk: {
    confidence: number;
    daily_percentage: number;
    daily_amount: number;
    method: string;
  };
  interpretation: string;
  data_notice: string;
};

export type EigenAnalysis = {
  symbols: string[];
  covariance: number[][];
  eigenvalues: number[];
  eigenvectors: number[][];
  explained_variance: number[];
  data_notice: string;
};

export type OptimizedPortfolio = {
  expected_annual_return: number;
  annual_volatility: number;
  sharpe_ratio: number;
  weights: { symbol: string; weight: number }[];
};

export type Optimization = {
  minimum_volatility: OptimizedPortfolio;
  maximum_sharpe: OptimizedPortfolio;
  efficient_frontier: { volatility: number; return: number }[];
  sampled_portfolios: { volatility: number; return: number }[];
  data_notice: string;
};

export type ReportSummary = Portfolio & {
  holding_count: number;
  risk: RiskAnalysis;
  generated_at: string;
};

export type User = {
  id: number;
  name: string;
  email: string;
  created_at: string;
  updated_at: string;
};

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function getApiBase() {
  const configuredBase = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  const apiUrl = new URL(configuredBase || "http://127.0.0.1:8000");
  const frontendHost = typeof window === "undefined" ? "" : window.location.hostname;
  if (LOCAL_HOSTS.has(frontendHost) && LOCAL_HOSTS.has(apiUrl.hostname)) {
    apiUrl.hostname = frontendHost;
  }
  return apiUrl.toString().replace(/\/$/, "");
}

export const AUTH_UNAUTHORIZED_EVENT = "stockanalyzer:unauthorized";

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

function detailMessage(detail: unknown): string | undefined {
  if (typeof detail === "string" && detail.trim()) return detail;
  if (!Array.isArray(detail)) return undefined;

  const messages = detail.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null || !("msg" in item)) return [];
    return typeof item.msg === "string" ? [item.msg] : [];
  });
  return messages.length ? messages.join(" ") : undefined;
}

async function responseError(response: Response, action: string): Promise<ApiError> {
  let message = `${action} (${response.status}).`;
  try {
    const body = (await response.json()) as { detail?: unknown };
    message = detailMessage(body.detail) ?? message;
  } catch {
    // Keep the HTTP status message when the server does not return JSON.
  }
  return new ApiError(message, response.status);
}

async function fetchCsrfToken(signal?: AbortSignal): Promise<string> {
  const response = await fetch(`${getApiBase()}/auth/csrf`, {
    cache: "no-store",
    credentials: "include",
    signal,
  });
  if (!response.ok) throw await responseError(response, "Unable to initialize request security");

  const body = (await response.json()) as { csrf_token?: unknown };
  if (typeof body.csrf_token !== "string" || !body.csrf_token) {
    throw new Error("The API did not return a CSRF token.");
  }
  return body.csrf_token;
}

async function requestResponse(path: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    headers.set("X-CSRF-Token", await fetchCsrfToken(init.signal ?? undefined));
  }

  const response = await fetch(`${getApiBase()}${path}`, {
    ...init,
    cache: "no-store",
    credentials: "include",
    headers,
  });

  if (!response.ok) {
    const error = await responseError(response, "Request failed");
    if (
      response.status === 401 &&
      !path.startsWith("/auth/login") &&
      !path.startsWith("/auth/register") &&
      typeof window !== "undefined"
    ) {
      window.dispatchEvent(new Event(AUTH_UNAUTHORIZED_EVENT));
    }
    throw error;
  }

  return response;
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await requestResponse(path, init);
  return response.json() as Promise<T>;
}

export async function downloadReport(path: string, filename: string): Promise<void> {
  const response = await requestResponse(path);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const money = (amount: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);

export const percent = (value: number, digits = 2) => `${value.toFixed(digits)}%`;
