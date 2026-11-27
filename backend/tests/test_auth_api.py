from __future__ import annotations

from collections.abc import Iterator
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import URL, select

from backend.main import create_app
from backend.models import AuthSession, User
from backend.security import SESSION_COOKIE_NAME, hash_session_token, utc_now

TEST_ORIGIN = "http://127.0.0.1:3000"
TEST_PASSWORD = "a-secure-test-password"


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    application = create_app(URL.create("sqlite", database=str(tmp_path / "auth.sqlite")))
    with TestClient(application) as test_client:
        response = test_client.get("/auth/csrf")
        assert response.status_code == 200
        test_client.headers.update({
            "Origin": TEST_ORIGIN,
            "X-CSRF-Token": response.json()["csrf_token"],
        })
        yield test_client


def register(client: TestClient, email: str = "user@example.com") -> dict[str, object]:
    response = client.post(
        "/auth/register",
        json={"name": "Test User", "email": email, "password": TEST_PASSWORD},
    )
    assert response.status_code == 201
    return response.json()


def login(client: TestClient, email: str = "user@example.com") -> TestClient:
    response = client.post("/auth/login", json={"email": email, "password": TEST_PASSWORD})
    assert response.status_code == 200
    return client


def test_registration_normalizes_email_and_stores_only_argon2id_hash(client: TestClient) -> None:
    response = client.post(
        "/auth/register",
        json={
            "name": "Test User",
            "email": "  USER@Example.Com ",
            "password": TEST_PASSWORD,
        },
    )

    assert response.status_code == 201
    assert response.json()["email"] == "user@example.com"
    assert "password" not in response.json()
    assert "password_hash" not in response.json()
    with client.app.state.session_factory() as session:
        user = session.scalar(select(User).where(User.email == "user@example.com"))
        assert user is not None
        assert user.password_hash.startswith("$argon2id$")
        assert user.password_hash != TEST_PASSWORD


def test_registration_validation_and_duplicate_email(client: TestClient) -> None:
    register(client)
    duplicate = client.post(
        "/auth/register",
        json={
            "name": "Other User",
            "email": "USER@example.com",
            "password": TEST_PASSWORD,
        },
    )
    short_password = client.post(
        "/auth/register",
        json={"name": "Other User", "email": "other@example.com", "password": "short"},
    )
    invalid_email = client.post(
        "/auth/register",
        json={"name": "Other User", "email": "not-an-email", "password": TEST_PASSWORD},
    )

    assert duplicate.status_code == 409
    assert short_password.status_code == 422
    assert invalid_email.status_code == 422


def test_login_sets_http_only_cookie_and_only_stores_token_hash(client: TestClient) -> None:
    register(client)
    wrong_password = client.post(
        "/auth/login",
        json={"email": "user@example.com", "password": "wrong-password"},
    )
    assert wrong_password.status_code == 401

    response = client.post(
        "/auth/login",
        json={"email": "USER@example.com", "password": TEST_PASSWORD},
    )

    assert response.status_code == 200
    assert "password_hash" not in response.json()
    session_token = client.cookies.get(SESSION_COOKIE_NAME)
    assert session_token
    cookie_header = response.headers["set-cookie"].lower()
    assert "httponly" in cookie_header
    assert "samesite=lax" in cookie_header
    with client.app.state.session_factory() as session:
        auth_session = session.scalar(select(AuthSession))
        assert auth_session is not None
        assert auth_session.token_hash == hash_session_token(session_token)
        assert session_token not in auth_session.token_hash

    account = client.get("/account/me")
    assert account.status_code == 200
    assert account.json()["email"] == "user@example.com"


def test_logout_revokes_session_and_clears_cookie(client: TestClient) -> None:
    register(client)
    login(client)
    session_token = client.cookies.get(SESSION_COOKIE_NAME)

    response = client.post("/auth/logout")

    assert response.status_code == 200
    assert client.get("/account/me").status_code == 401
    with client.app.state.session_factory() as session:
        auth_session = session.scalar(
            select(AuthSession).where(AuthSession.token_hash == hash_session_token(session_token))
        )
        assert auth_session is not None
        assert auth_session.revoked_at is not None


def test_expired_session_is_unauthorized(client: TestClient) -> None:
    register(client)
    login(client)
    token = client.cookies.get(SESSION_COOKIE_NAME)
    with client.app.state.session_factory() as session:
        auth_session = session.scalar(
            select(AuthSession).where(AuthSession.token_hash == hash_session_token(token))
        )
        assert auth_session is not None
        auth_session.expires_at = utc_now() - timedelta(seconds=1)
        session.commit()

    assert client.get("/account/me").status_code == 401


def test_csrf_required_for_state_changing_auth_requests(client: TestClient) -> None:
    response = client.post(
        "/auth/register",
        headers={"X-CSRF-Token": "invalid"},
        json={
            "name": "Test User",
            "email": "user@example.com",
            "password": TEST_PASSWORD,
        },
    )
    assert response.status_code == 403


def test_all_portfolio_analytics_and_report_routes_require_authentication(
    tmp_path: Path,
) -> None:
    application = create_app(URL.create("sqlite", database=str(tmp_path / "protected.sqlite")))
    protected_paths = [
        "/portfolio",
        "/portfolio/purchases",
        "/portfolio/TCS/purchases",
        "/analytics/performance",
        "/analytics/allocation",
        "/analytics/risk",
        "/analytics/eigenvalues",
        "/analytics/optimization",
        "/reports/summary",
        "/reports/performance",
        "/reports/risk",
        "/reports/holdings.csv",
        "/reports/summary.pdf",
    ]
    with TestClient(application) as unauthenticated:
        for path in protected_paths:
            assert unauthenticated.get(path).status_code == 401, path
        assert unauthenticated.get("/").status_code == 200


def test_portfolio_and_purchase_data_are_isolated_between_users(client: TestClient) -> None:
    register(client)
    login(client)
    created = client.post(
        "/portfolio",
        json={
            "symbol": "OWN",
            "company_name": "First User Holding",
            "quantity": 2,
            "purchase_price": 10,
            "current_price": 12,
        },
    )
    assert created.status_code == 201

    with TestClient(client.app) as second_client:
        response = second_client.get("/auth/csrf")
        second_client.headers.update({
            "Origin": TEST_ORIGIN,
            "X-CSRF-Token": response.json()["csrf_token"],
        })
        register(second_client, "second@example.com")
        login(second_client, "second@example.com")
        second_portfolio = second_client.get("/portfolio").json()
        assert "OWN" not in second_portfolio["stocks"]
        assert second_client.get("/portfolio/OWN/purchases").json() == []
        assert "OWN" not in {
            holding["symbol"]
            for holding in second_client.get("/analytics/allocation").json()["holdings"]
        }
        assert "OWN" not in second_client.get("/analytics/risk").json()["symbols"]
        assert "OWN" not in {
            holding["symbol"]
            for holding in second_client.get("/reports/summary").json()["holdings"]
        }
        optimized = second_client.get("/analytics/optimization").json()
        assert "OWN" not in {
            holding["symbol"] for holding in optimized["maximum_sharpe"]["weights"]
        }
        assert second_client.put(
            "/portfolio/OWN",
            json={
                "company_name": "Not Owned",
                "quantity": 1,
                "purchase_price": 10,
                "current_price": 10,
            },
        ).status_code == 404
        assert second_client.post(
            "/portfolio/OWN/purchases",
            json={
                "quantity": 1,
                "purchase_price": 10,
                "purchase_date": "2025-01-01",
            },
        ).status_code == 404

    first_portfolio = client.get("/portfolio").json()
    assert "OWN" in first_portfolio["stocks"]
    assert any(item["symbol"] == "OWN" for item in client.get("/portfolio/purchases").json())


def test_account_profile_update_and_duplicate_email_handling(client: TestClient) -> None:
    register(client, "first@example.com")
    login(client, "first@example.com")
    register(client, "second@example.com")
    login(client, "second@example.com")

    changed = client.patch("/account/me", json={"name": "Updated Name"})
    duplicate_email = client.patch("/account/me", json={"email": "FIRST@example.com"})

    assert changed.status_code == 200
    assert changed.json()["name"] == "Updated Name"
    assert duplicate_email.status_code == 409
