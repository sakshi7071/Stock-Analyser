from __future__ import annotations

import csv
import io
import logging
import math
import re
import secrets
import textwrap
from contextlib import asynccontextmanager
from collections.abc import AsyncIterator
from datetime import date, datetime, timedelta
from typing import Literal

import numpy as np
import pandas as pd
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator
from sqlalchemy import URL, func, select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from .database import Base, build_engine, get_db
from .migrations import migrate_legacy_schema
from .models import AppSetting, AuthSession, Holding, PurchaseTransaction, User, utc_now
from .security import (
    FRONTEND_ORIGINS,
    SESSION_COOKIE_NAME,
    SESSION_TTL_SECONDS,
    clear_auth_cookies,
    get_current_user,
    hash_password,
    hash_session_token,
    issue_csrf_cookie,
    needs_password_rehash,
    set_session_cookie,
    utc_now as auth_utc_now,
    verify_csrf,
    verify_login_password,
)

logger = logging.getLogger(__name__)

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


class PurchaseInput(BaseModel):
    quantity: float = Field(gt=0, le=1_000_000_000)
    purchase_price: float = Field(gt=0, le=1_000_000_000)
    purchase_date: date


class RegistrationInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=100)
    email: EmailStr
    password: str = Field(min_length=12, max_length=1024)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value: object) -> object:
        return value.strip().casefold() if isinstance(value, str) else value


class LoginInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    email: EmailStr
    password: str = Field(min_length=1, max_length=1024)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value: object) -> object:
        return value.strip().casefold() if isinstance(value, str) else value


class AccountUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=1, max_length=100)
    email: EmailStr | None = None

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value: object) -> object:
        return value.strip().casefold() if isinstance(value, str) else value

    @model_validator(mode="after")
    def require_profile_change(self) -> AccountUpdate:
        if self.name is None and self.email is None:
            raise ValueError("Provide a name or email to update.")
        return self


class UserResponse(BaseModel):
    id: int
    name: str
    email: str
    created_at: datetime
    updated_at: datetime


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

_SAMPLE_HOLDINGS = (
    ("TCS", "Tata Consultancy Services", 10, 5_000, 5_500),
    ("INFY", "Infosys", 20, 2_000, 2_100),
    ("RELIANCE", "Reliance Industries", 20, 2_400, 2_650),
)
_SAMPLE_SEED_KEY = "sample_holdings_seeded_v1"
_PURCHASE_HISTORY_BACKFILL_KEY = "purchase_history_backfill_v1"
public_router = APIRouter()
auth_router = APIRouter(dependencies=[Depends(verify_csrf)])
account_router = APIRouter(dependencies=[Depends(verify_csrf), Depends(get_current_user)])
router = APIRouter(dependencies=[Depends(verify_csrf), Depends(get_current_user)])


def _serialize_holding(holding: Holding) -> dict[str, str | float]:
    investment = holding.quantity * holding.purchase_price
    current_value = holding.quantity * holding.current_price
    return {
        "symbol": holding.symbol,
        "company_name": holding.company_name,
        "sector": holding.sector,
        "quantity": holding.quantity,
        "purchase_price": holding.purchase_price,
        "current_price": holding.current_price,
        "investment": investment,
        "current_value": current_value,
        "profit_loss": current_value - investment,
        "profit_loss_percentage": ((holding.current_price / holding.purchase_price) - 1) * 100,
    }


def _serialize_purchase(transaction: PurchaseTransaction) -> dict[str, int | str | float | bool | None]:
    return {
        "id": transaction.id,
        "symbol": transaction.symbol,
        "quantity": transaction.quantity,
        "purchase_price": transaction.purchase_price,
        "purchase_date": transaction.purchase_date.isoformat() if transaction.purchase_date else None,
        "transaction_value": transaction.transaction_value,
        "is_opening_balance": transaction.is_opening_balance,
    }


def _serialize_user(user: User) -> dict[str, int | str | datetime]:
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "created_at": user.created_at,
        "updated_at": user.updated_at,
    }


def _holding_list(db: Session, user_id: int) -> list[dict[str, str | float]]:
    records = db.scalars(
        select(Holding)
        .where(Holding.user_id == user_id)
        .order_by(Holding.created_at, Holding.symbol)
    ).all()
    return [_serialize_holding(record) for record in records]


def _portfolio_totals(db: Session, user_id: int) -> dict[str, float]:
    holdings = _holding_list(db, user_id)
    investment = sum(float(item["investment"]) for item in holdings)
    value = sum(float(item["current_value"]) for item in holdings)
    profit_loss = value - investment
    return {
        "investment": investment,
        "portfolio_value": value,
        "profit_loss": profit_loss,
        "profit_loss_percentage": (profit_loss / investment * 100) if investment else 0,
    }


def _seed_sample_holdings(db: Session, user_id: int) -> None:
    seed_key = f"{_SAMPLE_SEED_KEY}:{user_id}"
    if db.get(AppSetting, seed_key) is not None:
        return

    for symbol, company_name, quantity, purchase_price, current_price in _SAMPLE_HOLDINGS:
        existing = db.scalar(
            select(Holding.id).where(Holding.user_id == user_id, Holding.symbol == symbol)
        )
        if existing is None:
            db.add(Holding(
                user_id=user_id,
                symbol=symbol,
                company_name=company_name,
                sector=_sectors.get(symbol, "Other"),
                quantity=quantity,
                purchase_price=purchase_price,
                current_price=current_price,
            ))
            db.add(PurchaseTransaction(
                user_id=user_id,
                symbol=symbol,
                quantity=quantity,
                purchase_price=purchase_price,
                purchase_date=None,
                transaction_value=quantity * purchase_price,
                is_opening_balance=True,
            ))
    db.add(AppSetting(key=seed_key, value="true"))


def _backfill_purchase_history(db: Session) -> None:
    if db.get(AppSetting, _PURCHASE_HISTORY_BACKFILL_KEY) is not None:
        return

    holdings = db.scalars(select(Holding)).all()
    for holding in holdings:
        owner_condition = (
            PurchaseTransaction.user_id.is_(None)
            if holding.user_id is None
            else PurchaseTransaction.user_id == holding.user_id
        )
        existing_purchase = db.scalar(select(PurchaseTransaction.id).where(
            PurchaseTransaction.symbol == holding.symbol,
            owner_condition,
        ).limit(1))
        if existing_purchase is None:
            db.add(PurchaseTransaction(
                user_id=holding.user_id,
                symbol=holding.symbol,
                quantity=holding.quantity,
                purchase_price=holding.purchase_price,
                purchase_date=None,
                transaction_value=holding.quantity * holding.purchase_price,
                is_opening_balance=True,
            ))
    db.add(AppSetting(key=_PURCHASE_HISTORY_BACKFILL_KEY, value="true"))
    db.commit()


def create_app(database_url: str | URL | None = None) -> FastAPI:
    engine = build_engine(database_url)
    session_factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        application.state.session_factory = session_factory
        try:
            Base.metadata.create_all(bind=engine)
            migrate_legacy_schema(engine)
            with session_factory() as db:
                _backfill_purchase_history(db)
        except SQLAlchemyError:
            logger.exception("Unable to initialize the portfolio database.")
            raise
        yield
        engine.dispose()

    application = FastAPI(
        title="Stock Portfolio Risk Analyzer",
        version="1.0.0",
        lifespan=lifespan,
    )
    application.state.session_factory = session_factory
    application.state.engine = engine
    application.add_middleware(
        CORSMiddleware,
        allow_origins=list(FRONTEND_ORIGINS),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    application.include_router(public_router)
    application.include_router(auth_router)
    application.include_router(account_router)
    application.include_router(router)

    @application.exception_handler(SQLAlchemyError)
    async def database_exception_handler(request: Request, exc: SQLAlchemyError) -> JSONResponse:
        logger.error(
            "Database request failed: %s",
            exc,
            exc_info=(type(exc), exc, exc.__traceback__),
        )
        return JSONResponse(status_code=503, content={"detail": "Database operation failed."})

    return application


def _sample_returns(db: Session, user_id: int) -> tuple[pd.DataFrame, pd.DataFrame]:
    holdings = db.scalars(
        select(Holding)
        .where(Holding.user_id == user_id)
        .order_by(Holding.created_at, Holding.symbol)
    ).all()
    symbols = [holding.symbol for holding in holdings]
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


def _portfolio_weights(holdings: list[dict[str, str | float]]) -> np.ndarray:
    values = np.array([float(item["current_value"]) for item in holdings])
    return values / values.sum() if values.sum() else np.full(len(holdings), 1 / len(holdings))


def _risk_metrics(db: Session, user_id: int) -> dict[str, object]:
    returns, _ = _sample_returns(db, user_id)
    holdings = _holding_list(db, user_id)
    symbols = [str(item["symbol"]) for item in holdings]
    weights = _portfolio_weights(holdings)
    daily_covariance = returns.cov().to_numpy()
    annual_covariance = daily_covariance * 252
    portfolio_daily_returns = returns.to_numpy() @ weights
    daily_volatility = float(np.std(portfolio_daily_returns, ddof=1))
    annual_volatility = daily_volatility * math.sqrt(252)
    daily_var = max(0.0, -float(np.quantile(portfolio_daily_returns, 0.05)))
    portfolio_value = _portfolio_totals(db, user_id)["portfolio_value"]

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


def _performance_frame(db: Session, user_id: int) -> tuple[pd.DataFrame, pd.DataFrame]:
    returns, prices = _sample_returns(db, user_id)
    weights = _portfolio_weights(_holding_list(db, user_id))
    portfolio_returns = returns.to_numpy() @ weights
    portfolio = pd.Series((1 + portfolio_returns).cumprod() * 100, index=returns.index, name="Portfolio")
    stocks = prices.mul(100 / prices.iloc[0], axis=1)
    return portfolio.to_frame(), stocks


def _periodic_series(
    period: str,
    db: Session,
    user_id: int,
) -> tuple[pd.DataFrame, pd.DataFrame, str]:
    portfolio, stocks = _performance_frame(db, user_id)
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


@public_router.get("/")
def home() -> dict[str, str]:
    return {"message": "Stock Portfolio Risk Analyzer API is running!"}


@auth_router.get("/auth/csrf")
def csrf_token(response: Response) -> dict[str, str]:
    response.headers["Cache-Control"] = "no-store"
    return {"csrf_token": issue_csrf_cookie(response)}


@auth_router.post("/auth/register", status_code=201, response_model=UserResponse)
def register(payload: RegistrationInput, db: Session = Depends(get_db)) -> dict[str, object]:
    user = User(
        name=payload.name,
        email=str(payload.email),
        password_hash=hash_password(payload.password),
    )
    db.add(user)
    try:
        db.flush()
        _seed_sample_holdings(db, user.id)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="An account with this email already exists.") from exc
    db.refresh(user)
    return _serialize_user(user)


@auth_router.post("/auth/login", response_model=UserResponse)
def login(
    payload: LoginInput,
    response: Response,
    db: Session = Depends(get_db),
) -> dict[str, object]:
    user = db.scalar(select(User).where(User.email == str(payload.email)))
    if user is None:
        verify_login_password(payload.password, None)
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password.",
            headers={"WWW-Authenticate": "Session"},
        )
    if not verify_login_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password.",
            headers={"WWW-Authenticate": "Session"},
        )

    now = auth_utc_now()
    if needs_password_rehash(user.password_hash):
        user.password_hash = hash_password(payload.password)
    token = secrets.token_urlsafe(32)
    db.add(AuthSession(
        user_id=user.id,
        token_hash=hash_session_token(token),
        expires_at=now + timedelta(seconds=SESSION_TTL_SECONDS),
    ))
    db.commit()
    response.headers["Cache-Control"] = "no-store"
    set_session_cookie(response, token)
    return _serialize_user(user)


@auth_router.post("/auth/logout")
def logout(
    response: Response,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if token:
        session = db.scalar(
            select(AuthSession).where(
                AuthSession.token_hash == hash_session_token(token),
                AuthSession.revoked_at.is_(None),
            )
        )
        if session is not None:
            session.revoked_at = auth_utc_now()
            db.commit()
    clear_auth_cookies(response)
    response.headers["Cache-Control"] = "no-store"
    return {"logged_out": True}


@account_router.get("/account/me", response_model=UserResponse)
def account_me(user: User = Depends(get_current_user)) -> dict[str, object]:
    return _serialize_user(user)


@account_router.patch("/account/me", response_model=UserResponse)
def update_account(
    payload: AccountUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, object]:
    if payload.name is not None:
        user.name = payload.name
    if payload.email is not None:
        user.email = str(payload.email)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="An account with this email already exists.") from exc
    db.refresh(user)
    return _serialize_user(user)


@router.get("/portfolio")
def portfolio(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, object]:
    holdings = _holding_list(db, user.id)
    totals = _portfolio_totals(db, user.id)
    return {
        "stocks": [str(item["symbol"]) for item in holdings],
        "holdings": holdings,
        **totals,
        "data_notice": "TCS, INFY, and RELIANCE are illustrative sample holdings. Portfolio changes are stored in SQLite.",
    }


@router.post("/portfolio", status_code=201)
def add_holding(
    holding: HoldingInput,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, str | float]:
    existing = db.scalar(
        select(Holding.id).where(Holding.user_id == user.id, Holding.symbol == holding.symbol)
    )
    if existing is not None:
        raise HTTPException(status_code=409, detail=f"{holding.symbol} is already in the portfolio.")
    holding_count = db.scalar(
        select(func.count()).select_from(Holding).where(Holding.user_id == user.id)
    ) or 0
    if holding_count >= 100:
        raise HTTPException(status_code=422, detail="A portfolio can contain at most 100 holdings.")
    record = Holding(
        user_id=user.id,
        symbol=holding.symbol,
        company_name=holding.company_name,
        sector=_sectors.get(holding.symbol, "Other"),
        quantity=holding.quantity,
        purchase_price=holding.purchase_price,
        current_price=holding.current_price,
    )
    initial_purchase = PurchaseTransaction(
        user_id=user.id,
        symbol=holding.symbol,
        quantity=holding.quantity,
        purchase_price=holding.purchase_price,
        purchase_date=date.today(),
        transaction_value=holding.quantity * holding.purchase_price,
    )
    db.add(record)
    db.add(initial_purchase)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=f"{holding.symbol} is already in the portfolio.") from exc
    db.refresh(record)
    return _serialize_holding(record)


@router.put("/portfolio/{symbol}")
def update_holding(
    symbol: str,
    holding: HoldingUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, str | float]:
    normalized_symbol = symbol.upper()
    record = db.scalar(
        select(Holding).where(Holding.user_id == user.id, Holding.symbol == normalized_symbol)
    )
    if record is None:
        raise HTTPException(status_code=404, detail=f"{normalized_symbol} was not found.")
    record.company_name = holding.company_name
    record.sector = _sectors.get(normalized_symbol, "Other")
    record.quantity = holding.quantity
    record.purchase_price = holding.purchase_price
    record.current_price = holding.current_price
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="The holding could not be updated.") from exc
    db.refresh(record)
    return _serialize_holding(record)


@router.delete("/portfolio/{symbol}")
def delete_holding(
    symbol: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, str]:
    normalized_symbol = symbol.upper()
    record = db.scalar(
        select(Holding).where(Holding.user_id == user.id, Holding.symbol == normalized_symbol)
    )
    if record is None:
        raise HTTPException(status_code=404, detail=f"{normalized_symbol} was not found.")
    db.delete(record)
    db.commit()
    return {"deleted": normalized_symbol}


@router.post("/portfolio/{symbol}/purchases", status_code=201)
def buy_more_shares(
    symbol: str,
    purchase: PurchaseInput,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, int | str | float | bool | None]:
    normalized_symbol = symbol.upper()
    transaction = PurchaseTransaction(
        user_id=user.id,
        symbol=normalized_symbol,
        quantity=purchase.quantity,
        purchase_price=purchase.purchase_price,
        purchase_date=purchase.purchase_date,
        transaction_value=purchase.quantity * purchase.purchase_price,
    )

    try:
        result = db.execute(
            update(Holding)
            .where(Holding.user_id == user.id, Holding.symbol == normalized_symbol)
            .values(
                quantity=Holding.quantity + purchase.quantity,
                purchase_price=(
                    Holding.quantity * Holding.purchase_price
                    + purchase.quantity * purchase.purchase_price
                )
                / (Holding.quantity + purchase.quantity),
                updated_at=utc_now(),
            )
        )
        if result.rowcount != 1:
            raise HTTPException(
                status_code=404,
                detail=f"{normalized_symbol} was not found.",
            )
        db.add(transaction)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="The purchase could not be recorded.",
        ) from exc

    return _serialize_purchase(transaction)


@router.get("/portfolio/purchases")
def purchase_history(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[dict[str, int | str | float | bool | None]]:
    transactions = db.scalars(
        select(PurchaseTransaction)
        .where(PurchaseTransaction.user_id == user.id)
        .order_by(
            PurchaseTransaction.is_opening_balance.desc(),
            PurchaseTransaction.purchase_date,
            PurchaseTransaction.created_at,
            PurchaseTransaction.id,
        )
    ).all()
    return [_serialize_purchase(transaction) for transaction in transactions]


@router.get("/portfolio/{symbol}/purchases")
def holding_purchase_history(
    symbol: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[dict[str, int | str | float | bool | None]]:
    transactions = db.scalars(
        select(PurchaseTransaction)
        .where(
            PurchaseTransaction.user_id == user.id,
            PurchaseTransaction.symbol == symbol.upper(),
        )
        .order_by(
            PurchaseTransaction.is_opening_balance.desc(),
            PurchaseTransaction.purchase_date,
            PurchaseTransaction.created_at,
            PurchaseTransaction.id,
        )
    ).all()
    return [_serialize_purchase(transaction) for transaction in transactions]


@router.get("/analytics/performance")
def performance(
    period: Literal["daily", "weekly", "monthly", "yearly"] = "monthly",
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, object]:
    portfolio, stocks, frequency = _periodic_series(period, db, user.id)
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


@router.get("/analytics/allocation")
def allocation(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, object]:
    holdings = _holding_list(db, user.id)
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


@router.get("/analytics/risk")
def risk_analysis(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, object]:
    return _risk_metrics(db, user.id)


@router.get("/analytics/eigenvalues")
def eigenvalues(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, object]:
    metrics = _risk_metrics(db, user.id)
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


@router.get("/analytics/optimization")
def optimization(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, object]:
    returns, _ = _sample_returns(db, user.id)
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


def _report_lines(db: Session, user_id: int) -> list[str]:
    totals = _portfolio_totals(db, user_id)
    risk = _risk_metrics(db, user_id)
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
    for item in _holding_list(db, user_id):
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


@router.get("/reports/summary")
def summary_report(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, object]:
    holdings = _holding_list(db, user.id)
    totals = _portfolio_totals(db, user.id)
    return {
        **totals,
        "holding_count": len(holdings),
        "holdings": holdings,
        "risk": _risk_metrics(db, user.id),
        "generated_at": date.today().isoformat(),
        "data_notice": "Report reflects sample holdings and simulated history; portfolio changes are stored in SQLite.",
    }


@router.get("/reports/performance")
def performance_report(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, object]:
    return performance("monthly", db, user)


@router.get("/reports/risk")
def risk_report(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, object]:
    return _risk_metrics(db, user.id)


@router.get("/reports/holdings.csv")
def holdings_csv(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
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
    writer.writerows(_holding_list(db, user.id))
    return Response(
        content=output.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="stockanalyzer-holdings.csv"'},
    )


@router.get("/reports/summary.pdf")
def summary_pdf(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    pdf = _make_pdf(_report_lines(db, user.id))
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="stockanalyzer-report.pdf"'},
    )


app = create_app()
