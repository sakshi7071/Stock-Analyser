from __future__ import annotations

from collections.abc import Iterator
from datetime import datetime, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import URL, create_engine, func, inspect, select

from backend.main import create_app
from backend.models import Holding, PurchaseTransaction


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    database_url = URL.create("sqlite", database=str(tmp_path / "portfolio.sqlite"))
    application = create_app(database_url)
    with TestClient(application) as test_client:
        _prepare_csrf(test_client)
        registration = test_client.post(
            "/auth/register",
            json={
                "name": "Portfolio Tester",
                "email": "portfolio@example.com",
                "password": "portfolio-test-password",
            },
        )
        assert registration.status_code == 201
        login = test_client.post(
            "/auth/login",
            json={"email": "PORTFOLIO@example.com", "password": "portfolio-test-password"},
        )
        assert login.status_code == 200
        yield test_client


def _prepare_csrf(client: TestClient) -> None:
    response = client.get("/auth/csrf")
    assert response.status_code == 200
    client.headers.update({
        "Origin": "http://127.0.0.1:3000",
        "X-CSRF-Token": response.json()["csrf_token"],
    })


def test_seeded_holdings_and_crud_calculations(client: TestClient) -> None:
    response = client.get("/portfolio")
    assert response.status_code == 200
    data = response.json()
    assert data["stocks"] == ["TCS", "INFY", "RELIANCE"]
    assert data["investment"] == pytest.approx(138_000)
    assert data["portfolio_value"] == pytest.approx(150_000)
    assert data["profit_loss"] == pytest.approx(12_000)

    created = client.post(
        "/portfolio",
        json={
            "symbol": "DEMO",
            "company_name": "Demo Industries",
            "quantity": 4,
            "purchase_price": 10,
            "current_price": 12,
        },
    )
    assert created.status_code == 201
    assert created.json()["investment"] == pytest.approx(40)
    assert created.json()["current_value"] == pytest.approx(48)
    assert created.json()["profit_loss"] == pytest.approx(8)
    assert "created_at" not in created.json()

    user_id = client.get("/account/me").json()["id"]
    updated = client.put(
        "/portfolio/DEMO",
        json={
            "company_name": "Demo Updated",
            "quantity": 5,
            "purchase_price": 10,
            "current_price": 13,
        },
    )
    assert updated.status_code == 200
    assert updated.json()["current_value"] == pytest.approx(65)
    assert updated.json()["profit_loss"] == pytest.approx(15)

    with client.app.state.session_factory() as session:
        record = session.scalar(
            select(Holding).where(Holding.user_id == user_id, Holding.symbol == "DEMO")
        )
        assert record is not None
        assert record.created_at is not None
        assert record.updated_at is not None
        original_updated_at = record.updated_at
        assert inspect(client.app.state.engine).has_table("holdings")
        assert inspect(client.app.state.engine).has_table("app_settings")

    updated = client.put(
        "/portfolio/DEMO",
        json={
            "company_name": "Demo Updated Again",
            "quantity": 5,
            "purchase_price": 10,
            "current_price": 14,
        },
    )
    assert updated.status_code == 200
    with client.app.state.session_factory() as session:
        record = session.scalar(
            select(Holding).where(Holding.user_id == user_id, Holding.symbol == "DEMO")
        )
        assert record is not None and record.updated_at is not None
        assert record.updated_at >= original_updated_at

    deleted = client.delete("/portfolio/DEMO")
    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": "DEMO"}
    assert "DEMO" not in client.get("/portfolio").json()["stocks"]


def test_changes_and_sample_seed_survive_app_restart(tmp_path: Path) -> None:
    database_path = tmp_path / "persistent-portfolio.sqlite"
    database_url = URL.create("sqlite", database=str(database_path))

    first_app = create_app(database_url)
    email = "restart@example.com"
    password = "restart-test-password"
    with TestClient(first_app) as first_client:
        _prepare_csrf(first_client)
        assert first_client.post(
            "/auth/register",
            json={"name": "Restart Tester", "email": email, "password": password},
        ).status_code == 201
        assert first_client.post(
            "/auth/login",
            json={"email": email, "password": password},
        ).status_code == 200
        assert len(first_client.get("/portfolio").json()["holdings"]) == 3
        assert first_client.post(
            "/portfolio",
            json={
                "symbol": "PERSIST",
                "company_name": "Persistent Holdings",
                "quantity": 2,
                "purchase_price": 25,
                "current_price": 30,
            },
        ).status_code == 201
        assert first_client.delete("/portfolio/INFY").status_code == 200

    second_app = create_app(database_url)
    with TestClient(second_app) as second_client:
        _prepare_csrf(second_client)
        assert second_client.post(
            "/auth/login",
            json={"email": email, "password": password},
        ).status_code == 200
        data = second_client.get("/portfolio").json()
        symbols = data["stocks"]
        assert symbols.count("TCS") == 1
        assert symbols.count("RELIANCE") == 1
        assert "INFY" not in symbols
        assert "PERSIST" in symbols
        persisted = next(item for item in data["holdings"] if item["symbol"] == "PERSIST")
        assert persisted["current_value"] == pytest.approx(60)

        with second_client.app.state.session_factory() as session:
            user_id = second_client.get("/account/me").json()["id"]
            assert session.scalar(
                select(Holding).where(
                    Holding.user_id == user_id,
                    Holding.symbol == "PERSIST",
                )
            ) is not None

        allocation = second_client.get("/analytics/allocation").json()
        assert {item["symbol"] for item in allocation["holdings"]} == set(symbols)
        assert "PERSIST" in second_client.get("/analytics/risk").json()["symbols"]
        assert "PERSIST" in second_client.get("/analytics/eigenvalues").json()["symbols"]
        optimization = second_client.get("/analytics/optimization").json()
        assert "PERSIST" in {
            item["symbol"] for item in optimization["maximum_sharpe"]["weights"]
        }
        assert "PERSIST" in {
            item["symbol"]
            for item in second_client.get("/analytics/performance").json()["stocks"]
        }
        assert second_client.get("/reports/summary").status_code == 200
        assert second_client.get("/reports/performance").status_code == 200
        assert second_client.get("/reports/risk").status_code == 200
        assert second_client.get("/reports/holdings.csv").headers["content-type"].startswith("text/csv")
        assert second_client.get("/reports/summary.pdf").content.startswith(b"%PDF-1.4")


def test_repeated_purchases_update_weighted_average_and_preserve_history(client: TestClient) -> None:
    first = client.post(
        "/portfolio/TCS/purchases",
        json={"quantity": 2, "purchase_price": 6_000, "purchase_date": "2025-01-15"},
    )
    second = client.post(
        "/portfolio/TCS/purchases",
        json={"quantity": 3, "purchase_price": 4_000, "purchase_date": "2025-02-20"},
    )
    assert first.status_code == 201
    assert first.json()["transaction_value"] == pytest.approx(12_000)
    assert first.json()["purchase_date"] == "2025-01-15"
    assert second.status_code == 201
    assert second.json()["transaction_value"] == pytest.approx(12_000)

    portfolio = client.get("/portfolio").json()
    tcs = next(item for item in portfolio["holdings"] if item["symbol"] == "TCS")
    assert tcs["quantity"] == pytest.approx(15)
    assert tcs["purchase_price"] == pytest.approx(74_000 / 15)
    assert tcs["investment"] == pytest.approx(74_000)
    assert tcs["current_value"] == pytest.approx(82_500)
    assert tcs["profit_loss"] == pytest.approx(8_500)
    assert portfolio["investment"] == pytest.approx(162_000)
    assert portfolio["portfolio_value"] == pytest.approx(177_500)
    assert portfolio["profit_loss"] == pytest.approx(15_500)

    history = client.get("/portfolio/TCS/purchases")
    assert history.status_code == 200
    purchases = history.json()
    assert len(purchases) == 3
    assert purchases[0]["is_opening_balance"] is True
    assert [purchase["purchase_date"] for purchase in purchases[1:]] == [
        "2025-01-15",
        "2025-02-20",
    ]
    assert all(purchase["symbol"] == "TCS" for purchase in purchases)
    assert len(client.get("/portfolio/purchases").json()) == 5


def test_purchase_history_backfill_and_purchases_survive_app_restart(tmp_path: Path) -> None:
    database_url = URL.create("sqlite", database=str(tmp_path / "purchase-history.sqlite"))
    first_app = create_app(database_url)
    with TestClient(first_app) as first_client:
        _prepare_csrf(first_client)
        assert first_client.post(
            "/auth/register",
            json={
                "name": "Purchase Tester",
                "email": "purchase@example.com",
                "password": "purchase-test-password",
            },
        ).status_code == 201
        assert first_client.post(
            "/auth/login",
            json={"email": "purchase@example.com", "password": "purchase-test-password"},
        ).status_code == 200
        assert first_client.post(
            "/portfolio/INFY/purchases",
            json={"quantity": 1, "purchase_price": 2_500, "purchase_date": "2025-03-01"},
        ).status_code == 201
        initial_history = first_client.get("/portfolio/INFY/purchases").json()
        assert len(initial_history) == 2

    second_app = create_app(database_url)
    with TestClient(second_app) as second_client:
        _prepare_csrf(second_client)
        assert second_client.post(
            "/auth/login",
            json={"email": "purchase@example.com", "password": "purchase-test-password"},
        ).status_code == 200
        assert second_client.get("/portfolio/INFY/purchases").json() == initial_history
        infy = next(item for item in second_client.get("/portfolio").json()["holdings"] if item["symbol"] == "INFY")
        assert infy["quantity"] == pytest.approx(21)
        assert infy["purchase_price"] == pytest.approx(42_500 / 21)
        with second_client.app.state.session_factory() as session:
            assert session.scalar(
                select(PurchaseTransaction.id).where(
                    PurchaseTransaction.symbol == "RELIANCE",
                    PurchaseTransaction.is_opening_balance.is_(True),
                )
            ) is not None


def test_existing_holdings_receive_one_opening_balance_transaction(tmp_path: Path) -> None:
    database_path = tmp_path / "legacy-portfolio.sqlite"
    database_url = URL.create("sqlite", database=str(database_path))
    legacy_engine = create_engine(database_url)
    with legacy_engine.begin() as connection:
        connection.exec_driver_sql(
            """
            CREATE TABLE holdings (
                symbol VARCHAR(12) PRIMARY KEY,
                company_name VARCHAR(100) NOT NULL,
                sector VARCHAR(100) NOT NULL,
                quantity FLOAT NOT NULL,
                purchase_price FLOAT NOT NULL,
                current_price FLOAT NOT NULL,
                created_at DATETIME NOT NULL,
                updated_at DATETIME NOT NULL
            )
            """
        )
        connection.exec_driver_sql(
            """
            CREATE TABLE app_settings (
                "key" VARCHAR(100) PRIMARY KEY,
                value VARCHAR(255) NOT NULL
            )
            """
        )
        connection.exec_driver_sql(
            """
            CREATE TABLE purchase_transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                symbol VARCHAR(12) NOT NULL,
                quantity FLOAT NOT NULL,
                purchase_price FLOAT NOT NULL,
                purchase_date DATE,
                transaction_value FLOAT NOT NULL,
                is_opening_balance BOOLEAN NOT NULL,
                created_at DATETIME NOT NULL
            )
            """
        )
        now = datetime.now(timezone.utc).isoformat()
        connection.exec_driver_sql(
            """
            INSERT INTO holdings
                (symbol, company_name, sector, quantity, purchase_price, current_price, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            ("LEGACY", "Legacy Company", "Other", 7, 12, 15, now, now),
        )
        connection.exec_driver_sql(
            """
            INSERT INTO purchase_transactions
                (symbol, quantity, purchase_price, purchase_date, transaction_value,
                 is_opening_balance, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            ("LEGACY", 7, 12, None, 84, True, now),
        )
        connection.exec_driver_sql(
            'INSERT INTO app_settings ("key", value) VALUES (?, ?)',
            ("sample_holdings_seeded_v1", "true"),
        )
    legacy_engine.dispose()

    app = create_app(database_url)
    with TestClient(app) as client:
        _prepare_csrf(client)
        assert client.post(
            "/auth/register",
            json={
                "name": "Legacy Tester",
                "email": "legacy@example.com",
                "password": "legacy-test-password",
            },
        ).status_code == 201
        assert client.post(
            "/auth/login",
            json={"email": "legacy@example.com", "password": "legacy-test-password"},
        ).status_code == 200
        assert client.get("/portfolio/LEGACY/purchases").json() == []
        assert "LEGACY" not in client.get("/portfolio").json()["stocks"]
        with client.app.state.session_factory() as session:
            legacy = session.scalar(select(Holding).where(Holding.symbol == "LEGACY"))
            assert legacy is not None and legacy.user_id is None
            legacy_purchase = session.scalar(
                select(PurchaseTransaction).where(
                    PurchaseTransaction.symbol == "LEGACY",
                    PurchaseTransaction.user_id.is_(None),
                )
            )
            assert legacy_purchase is not None
            assert legacy_purchase.transaction_value == pytest.approx(84)
            assert legacy_purchase.id == 1

    restarted_app = create_app(database_url)
    with TestClient(restarted_app) as client:
        with client.app.state.session_factory() as session:
            legacy = session.scalar(select(Holding).where(Holding.symbol == "LEGACY"))
            assert legacy is not None and legacy.user_id is None
            count = session.scalar(
                select(func.count()).select_from(PurchaseTransaction).where(
                    PurchaseTransaction.symbol == "LEGACY",
                    PurchaseTransaction.user_id.is_(None),
                )
            )
            assert count == 1


def test_failed_purchase_does_not_change_holdings_or_history(client: TestClient) -> None:
    before = client.get("/portfolio/TCS/purchases").json()
    missing = client.post(
        "/portfolio/UNKNOWN/purchases",
        json={"quantity": 1, "purchase_price": 100, "purchase_date": "2025-01-01"},
    )
    assert missing.status_code == 404
    assert client.get("/portfolio/TCS/purchases").json() == before
    tcs = next(item for item in client.get("/portfolio").json()["holdings"] if item["symbol"] == "TCS")
    assert tcs["quantity"] == pytest.approx(10)

    invalid = client.post(
        "/portfolio/TCS/purchases",
        json={"quantity": 0, "purchase_price": 100, "purchase_date": "2025-01-01"},
    )
    assert invalid.status_code == 422
    assert client.get("/portfolio/TCS/purchases").json() == before


def test_crud_errors_and_validation_are_preserved(client: TestClient) -> None:
    payload = {
        "symbol": "TCS",
        "company_name": "Duplicate",
        "quantity": 1,
        "purchase_price": 1,
        "current_price": 1,
    }
    assert client.post("/portfolio", json=payload).status_code == 409
    assert client.put(
        "/portfolio/MISSING",
        json={
            "company_name": "Missing",
            "quantity": 1,
            "purchase_price": 1,
            "current_price": 1,
        },
    ).status_code == 404
    assert client.delete("/portfolio/MISSING").status_code == 404
    payload["symbol"] = "INVALID"
    payload["quantity"] = -1
    assert client.post("/portfolio", json=payload).status_code == 422
