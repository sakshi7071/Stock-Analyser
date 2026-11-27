from __future__ import annotations

import csv
import io
import math
import os
import re
import textwrap
from datetime import date
from typing import Literal

import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field, field_validator

app = FastAPI(title="Stock Portfolio Risk Analyzer", version="1.0.0")

frontend_origins = [
    origin.strip().rstrip("/")
    for origin in os.getenv(
        "FRONTEND_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000",
    ).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=frontend_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class HoldingInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    symbol: str = Field(min_length=1, max_length=12)
    company_name: str = Field(min_length=1, max_length=100)
    quantity: float = Field(gt=0, le=1_000_000_000)
    purchase_price: float = Field(gt=0, le=1_000_000_000)
    current_price: float = Field(gt=0, le=1_000_000_000)

    @field_validator("symbol")
    @classmethod
    def normalize_symbol(cls, value: str) -> str:
        normalized = value.upper()
        if not re.fullmatch(r"[A-Z0-9.&-]{1,12}", normalized):
            raise ValueError("Use 1-12 letters, numbers, dots, ampersands, or hyphens.")
        return normalized


class HoldingUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    company_name: str = Field(min_length=1, max_length=100)
    quantity: float = Field(gt=0, le=1_000_000_000)
    purchase_price: float = Field(gt=0, le=1_000_000_000)
    current_price: float = Field(gt=0, le=1_000_000_000)


def _holding(
    symbol: str,
    company_name: str,
    quantity: float,
    purchase_price: float,
    current_price: float,
) -> dict[str, str | float]:
    return {
        "symbol": symbol,
        "company_name": company_name,
        "sector": _sectors.get(symbol, "Other"),
        "quantity": quantity,
        "purchase_price": purchase_price,
        "current_price": current_price,
        "investment": quantity * purchase_price,
        "current_value": quantity * current_price,
        "profit_loss": quantity * (current_price - purchase_price),
        "profit_loss_percentage": ((current_price / purchase_price) - 1) * 100,
    }


_sectors = {
    "TCS": "Information Technology",
    "INFY": "Information Technology",
    "RELIANCE": "Energy",
    "HDFCBANK": "Financial Services",
    "ICICIBANK": "Financial Services",
    "ITC": "Consumer Goods",
    "WIPRO": "Information Technology",
    "BHARTIARTL": "Telecommunications",
}

# Starting holdings retain the sample values from the original dashboard.
_holdings: dict[str, dict[str, str | float]] = {
    item["symbol"]: item
    for item in [
        _holding("TCS", "Tata Consultancy Services", 10, 5_000, 5_500),
        _holding("INFY", "Infosys", 20, 2_000, 2_100),
        _holding("RELIANCE", "Reliance Industries", 20, 2_400, 2_650),
    ]
}


def _holding_list() -> list[dict[str, str | float]]:
    return list(_holdings.values())


def _portfolio_totals() -> dict[str, float]:
    holdings = _holding_list()
    investment = sum(float(item["investment"]) for item in holdings)
    value = sum(float(item["current_value"]) for item in holdings)
    profit_loss = value - investment
    return {
        "investment": investment,
        "portfolio_value": value,
        "profit_loss": profit_loss,
        "profit_loss_percentage": (profit_loss / investment * 100) if investment else 0,
    }


def _sample_returns() -> tuple[pd.DataFrame, pd.DataFrame]:
    symbols = list(_holdings)
    if not symbols:
        raise HTTPException(status_code=422, detail="Add at least one holding to analyze.")

    seed = sum((index + 1) * ord(character) for index, symbol in enumerate(symbols) for character in symbol)
    rng = np.random.default_rng(seed)
    common = rng.normal(0.00025, 0.008, size=252)
    independent = rng.normal(0, 0.009, size=(252, len(symbols)))
    daily_returns = 0.35 * common[:, None] + 0.65 * independent
    offsets = np.array([(sum(ord(char) for char in symbol) % 7 - 3) * 0.000025 for symbol in symbols])
    daily_returns += offsets
    dates = pd.bdate_range(end=pd.Timestamp.today().normalize(), periods=252)
    returns = pd.DataFrame(daily_returns, index=dates, columns=symbols)
    prices = (1 + returns).cumprod()
    return returns, prices


def _portfolio_weights() -> np.ndarray:
    holdings = _holding_list()
    values = np.array([float(item["current_value"]) for item in holdings])
    return values / values.sum() if values.sum() else np.full(len(holdings), 1 / len(holdings))


def _risk_metrics() -> dict[str, object]:
    returns, _ = _sample_returns()
    holdings = _holding_list()
    symbols = [str(item["symbol"]) for item in holdings]
    weights = _portfolio_weights()
    daily_covariance = returns.cov().to_numpy()
    annual_covariance = daily_covariance * 252
    portfolio_daily_returns = returns.to_numpy() @ weights
    daily_volatility = float(np.std(portfolio_daily_returns, ddof=1))
    annual_volatility = daily_volatility * math.sqrt(252)
    daily_var = max(0.0, -float(np.quantile(portfolio_daily_returns, 0.05)))
    portfolio_value = _portfolio_totals()["portfolio_value"]

    return {
        "symbols": symbols,
        "covariance": annual_covariance.tolist(),
        "correlation": returns.corr().to_numpy().tolist(),
        "portfolio_variance": float(weights @ annual_covariance @ weights),
        "standard_deviation": annual_volatility,
        "volatility": annual_volatility,
        "daily_volatility": daily_volatility,
        "value_at_risk": {
            "confidence": 0.95,
            "daily_percentage": daily_var * 100,
            "daily_amount": portfolio_value * daily_var,
            "method": "Historical 5th percentile of 252 simulated daily returns",
        },
        "interpretation": (
            "Annualized volatility is elevated relative to a broadly diversified portfolio."
            if annual_volatility >= 0.25
            else "Annualized volatility is moderate for this sample portfolio."
        ),
        "data_notice": "Risk statistics use deterministic simulated daily returns, not live market history.",
    }


def _performance_frame() -> tuple[pd.DataFrame, pd.DataFrame]:
    returns, prices = _sample_returns()
    weights = _portfolio_weights()
    portfolio_returns = returns.to_numpy() @ weights
    portfolio = pd.Series((1 + portfolio_returns).cumprod() * 100, index=returns.index, name="Portfolio")
    stocks = prices.mul(100 / prices.iloc[0], axis=1)
    return portfolio.to_frame(), stocks


def _periodic_series(period: str) -> tuple[pd.DataFrame, pd.DataFrame, str]:
    portfolio, stocks = _performance_frame()
    if period == "daily":
        portfolio, stocks = portfolio.tail(30), stocks.tail(30)
        frequency = "Daily"
    elif period == "weekly":
        portfolio, stocks = portfolio.tail(60).iloc[::5], stocks.tail(60).iloc[::5]
        frequency = "Weekly"
    elif period == "monthly":
        portfolio, stocks = portfolio.tail(252).iloc[::21], stocks.tail(252).iloc[::21]
        frequency = "Monthly"
    else:
        portfolio, stocks = portfolio.iloc[::63], stocks.iloc[::63]
        frequency = "Quarterly · 1Y"
    if len(portfolio) == 0:
        raise HTTPException(status_code=422, detail="No performance history is available.")
    return portfolio, stocks, frequency


@app.get("/")
def home() -> dict[str, str]:
    return {"message": "Stock Portfolio Risk Analyzer API is running!"}


@app.get("/portfolio")
def portfolio() -> dict[str, object]:
    totals = _portfolio_totals()
    return {
        "stocks": list(_holdings),
        "holdings": _holding_list(),
        **totals,
        "data_notice": "TCS, INFY, and RELIANCE are illustrative sample holdings. Changes are held in memory.",
    }


@app.post("/portfolio", status_code=201)
def add_holding(holding: HoldingInput) -> dict[str, str | float]:
    if holding.symbol in _holdings:
        raise HTTPException(status_code=409, detail=f"{holding.symbol} is already in the portfolio.")
    if len(_holdings) >= 100:
        raise HTTPException(status_code=422, detail="A portfolio can contain at most 100 holdings.")
    result = _holding(**holding.model_dump())
    _holdings[holding.symbol] = result
    return result


@app.put("/portfolio/{symbol}")
def update_holding(symbol: str, holding: HoldingUpdate) -> dict[str, str | float]:
    normalized_symbol = symbol.upper()
    if normalized_symbol not in _holdings:
        raise HTTPException(status_code=404, detail=f"{normalized_symbol} was not found.")
    result = _holding(normalized_symbol, **holding.model_dump())
    _holdings[normalized_symbol] = result
    return result


@app.delete("/portfolio/{symbol}")
def delete_holding(symbol: str) -> dict[str, str]:
    normalized_symbol = symbol.upper()
    if normalized_symbol not in _holdings:
        raise HTTPException(status_code=404, detail=f"{normalized_symbol} was not found.")
    del _holdings[normalized_symbol]
    return {"deleted": normalized_symbol}


@app.get("/analytics/performance")
def performance(period: Literal["daily", "weekly", "monthly", "yearly"] = "monthly") -> dict[str, object]:
    portfolio, stocks, frequency = _periodic_series(period)
    dates = [timestamp.strftime("%b %d") for timestamp in portfolio.index]
    stock_performance = []
    for symbol in stocks.columns:
        values = stocks[symbol].to_numpy()
        stock_performance.append(
            {
                "symbol": symbol,
                "values": [float(value) for value in values],
                "return_percentage": float((values[-1] / values[0] - 1) * 100),
            }
        )
    portfolio_values = portfolio["Portfolio"].to_numpy()
    ranked = sorted(stock_performance, key=lambda item: float(item["return_percentage"]))
    return {
        "period": period,
        "frequency": frequency,
        "dates": dates,
        "portfolio_values": [float(value) for value in portfolio_values],
        "portfolio_return_percentage": float((portfolio_values[-1] / portfolio_values[0] - 1) * 100),
        "stocks": stock_performance,
        "best_performer": ranked[-1] if ranked else None,
        "worst_performer": ranked[0] if ranked else None,
        "data_notice": "Simulated, illustrative historical returns; no live market prices are connected.",
    }


@app.get("/analytics/allocation")
def allocation() -> dict[str, object]:
    holdings = _holding_list()
    total = sum(float(item["current_value"]) for item in holdings)
    sectors: dict[str, float] = {}
    enriched = []
    for item in holdings:
        value = float(item["current_value"])
        sector = str(item["sector"])
        sectors[sector] = sectors.get(sector, 0) + value
        enriched.append({**item, "allocation_percentage": value / total * 100 if total else 0})
    return {
        "total_value": total,
        "holdings": enriched,
        "sectors": [
            {"sector": sector, "value": value, "allocation_percentage": value / total * 100 if total else 0}
            for sector, value in sectors.items()
        ],
        "data_notice": "Allocation is calculated from current holding values; prices are sample inputs, not live quotes.",
    }


@app.get("/analytics/risk")
def risk_analysis() -> dict[str, object]:
    return _risk_metrics()


@app.get("/analytics/eigenvalues")
def eigenvalues() -> dict[str, object]:
    metrics = _risk_metrics()
    covariance = np.asarray(metrics["covariance"], dtype=float)
    values, vectors = np.linalg.eigh(covariance)
    order = np.argsort(values)[::-1]
    values = values[order]
    vectors = vectors[:, order]
    total = float(values.sum())
    return {
        "symbols": metrics["symbols"],
        "covariance": metrics["covariance"],
        "eigenvalues": [float(value) for value in values],
        "eigenvectors": vectors.T.tolist(),
        "explained_variance": [float(value / total) if total else 0 for value in values],
        "data_notice": "Eigenvectors are principal-component directions of the sample annualized covariance matrix.",
    }


@app.get("/analytics/optimization")
def optimization() -> dict[str, object]:
    returns, _ = _sample_returns()
    covariance = returns.cov().to_numpy() * 252
    expected_returns = returns.mean().to_numpy() * 252
    symbols = list(returns.columns)
    sample_count = min(12_000, max(4_000, len(symbols) * 800))
    rng = np.random.default_rng(42 + len(symbols))
    weights = rng.dirichlet(np.ones(len(symbols)), size=sample_count)
    weights = np.vstack([weights, np.eye(len(symbols)), np.full((1, len(symbols)), 1 / len(symbols))])
    annual_returns = weights @ expected_returns
    annual_volatility = np.sqrt(np.maximum(np.einsum("ij,jk,ik->i", weights, covariance, weights), 0))
    sharpe = np.divide(annual_returns, annual_volatility, out=np.zeros_like(annual_returns), where=annual_volatility > 0)
    minimum_index = int(np.argmin(annual_volatility))
    maximum_index = int(np.argmax(sharpe))

    def describe(index: int) -> dict[str, object]:
        return {
            "expected_annual_return": float(annual_returns[index]),
            "annual_volatility": float(annual_volatility[index]),
            "sharpe_ratio": float(sharpe[index]),
            "weights": [
                {"symbol": symbol, "weight": float(weight)}
                for symbol, weight in zip(symbols, weights[index], strict=True)
            ],
        }

    sorted_indexes = np.argsort(annual_volatility)
    frontier_indexes: list[int] = []
    highest_return = -np.inf
    for candidate in sorted_indexes:
        candidate_return = annual_returns[candidate]
        if candidate_return > highest_return:
            frontier_indexes.append(int(candidate))
            highest_return = candidate_return
    frontier_indexes = np.asarray(frontier_indexes, dtype=int)
    if len(frontier_indexes) > 120:
        frontier_indexes = frontier_indexes[
            np.linspace(0, len(frontier_indexes) - 1, 120, dtype=int)
        ]
    sampled_indexes = np.linspace(0, len(weights) - 1, min(160, len(weights)), dtype=int)

    def chart_points(indexes: np.ndarray) -> list[dict[str, float]]:
        return [
            {"volatility": float(annual_volatility[index]), "return": float(annual_returns[index])}
            for index in indexes
        ]

    return {
        "minimum_volatility": describe(minimum_index),
        "maximum_sharpe": describe(maximum_index),
        "efficient_frontier": chart_points(frontier_indexes),
        "sampled_portfolios": chart_points(sampled_indexes),
        "data_notice": "Long-only weights use a deterministic Monte Carlo search over simulated returns; results are estimates, not advice.",
    }


def _report_lines() -> list[str]:
    totals = _portfolio_totals()
    risk = _risk_metrics()
    lines = [
        "StockAnalyzer portfolio report",
        f"Generated: {date.today().isoformat()}",
        "Sample prices and simulated history; not live market data or investment advice.",
        "",
        f"Portfolio value: INR {totals['portfolio_value']:,.2f}",
        f"Total investment: INR {totals['investment']:,.2f}",
        f"Profit / loss: INR {totals['profit_loss']:,.2f} ({totals['profit_loss_percentage']:.2f}%)",
        f"Annualized volatility: {float(risk['volatility']) * 100:.2f}%",
        f"Historical daily VaR (95%): INR {float(risk['value_at_risk']['daily_amount']):,.2f}",
        "",
        "Holdings",
    ]
    for item in _holding_list():
        lines.append(
            f"{item['symbol']} | {item['company_name']} | Qty {float(item['quantity']):g} | "
            f"Invested INR {float(item['investment']):,.2f} | Value INR {float(item['current_value']):,.2f}"
        )
    return lines


def _make_pdf(lines: list[str]) -> bytes:
    wrapped_lines = [
        wrapped
        for line in lines
        for wrapped in (textwrap.wrap(line, width=92) or [""])
    ]
    pages = [wrapped_lines[index : index + 48] for index in range(0, len(wrapped_lines), 48)] or [[]]
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids ["
        + b" ".join(f"{4 + 2 * index} 0 R".encode("ascii") for index in range(len(pages)))
        + f"] /Count {len(pages)} >>".encode("ascii"),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    for index, page_lines in enumerate(pages):
        page_number = 4 + 2 * index
        content_number = page_number + 1
        commands = ["BT", "/F1 10 Tf", "48 760 Td", "14 TL"]
        for line_index, line in enumerate(page_lines):
            escaped = line.encode("ascii", "replace").decode("ascii").replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            if line_index:
                commands.append("T*")
            commands.append(f"({escaped}) Tj")
        commands.append("ET")
        stream = "\n".join(commands).encode("ascii")
        objects.extend(
            [
                f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {content_number} 0 R >>".encode("ascii"),
                b"<< /Length " + str(len(stream)).encode("ascii") + b" >>\nstream\n" + stream + b"\nendstream",
            ]
        )
    pdf = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for index, obj in enumerate(objects, start=1):
        offsets.append(len(pdf))
        pdf.extend(f"{index} 0 obj\n".encode("ascii") + obj + b"\nendobj\n")
    xref_offset = len(pdf)
    pdf.extend(f"xref\n0 {len(offsets)}\n".encode("ascii"))
    pdf.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        pdf.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
    pdf.extend(
        f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF".encode("ascii")
    )
    return bytes(pdf)


@app.get("/reports/summary")
def summary_report() -> dict[str, object]:
    totals = _portfolio_totals()
    return {
        **totals,
        "holding_count": len(_holdings),
        "holdings": _holding_list(),
        "risk": _risk_metrics(),
        "generated_at": date.today().isoformat(),
        "data_notice": "Report reflects sample holdings and simulated history; edits are in-memory only.",
    }


@app.get("/reports/performance")
def performance_report() -> dict[str, object]:
    return performance("monthly")


@app.get("/reports/risk")
def risk_report() -> dict[str, object]:
    return _risk_metrics()


@app.get("/reports/holdings.csv")
def holdings_csv() -> Response:
    output = io.StringIO()
    writer = csv.DictWriter(
        output,
        fieldnames=[
            "symbol",
            "company_name",
            "sector",
            "quantity",
            "purchase_price",
            "current_price",
            "investment",
            "current_value",
            "profit_loss",
            "profit_loss_percentage",
        ],
    )
    writer.writeheader()
    writer.writerows(_holding_list())
    return Response(
        content=output.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="stockanalyzer-holdings.csv"'},
    )


@app.get("/reports/summary.pdf")
def summary_pdf() -> Response:
    pdf = _make_pdf(_report_lines())
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="stockanalyzer-report.pdf"'},
    )
