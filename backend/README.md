# Backend authentication

## Database migration

Back up `backend/stockanalyzer.db` before deploying this version. On startup, the
backend creates the `users` and `auth_sessions` tables and applies a transactional
SQLite migration to add ownership columns. Existing holdings and purchases are
preserved with a `NULL` owner so they cannot be exposed to the first account that
registers. New accounts receive their own sample holdings. Assign legacy rows to
an account only through an explicitly reviewed migration; there is no automatic
claim or transfer endpoint.

The migration supports SQLite. Startup fails explicitly for an existing legacy
non-SQLite schema; migrate that database separately before upgrading.

## Session and CSRF configuration

- Set `APP_ENV=production` (or `AUTH_COOKIE_SECURE=true`) when serving over HTTPS.
- `AUTH_COOKIE_SAMESITE` defaults to `lax`. `none` requires secure cookies and
  should only be used when the frontend and API are genuinely cross-site.
- `FRONTEND_ORIGINS` must contain the exact browser origins allowed to call the
  API. It defaults to localhost and 127.0.0.1 on port 3000.
- For local HTTP development, the frontend keeps loopback API requests on the
  same hostname used in the browser (`localhost` or `127.0.0.1`). This is
  necessary for the browser to send the host-only `SameSite=Lax` CSRF cookie.
- `AUTH_SESSION_TTL_SECONDS` defaults to 604800 seconds (7 days).

Before any `POST`, `PUT`, `PATCH`, or `DELETE`, browser clients must call
`GET /auth/csrf`, include credentials on API requests, and echo the returned
`csrf_token` in the `X-CSRF-Token` header. The API also validates the request
`Origin`. Session cookies are HttpOnly; the CSRF cookie is readable by the
frontend by design. Do not expose API session cookies to JavaScript.

The frontend sign-in flow uses credentialed requests and the CSRF token endpoint
before state-changing API calls.

## Render deployment

Attach a Render persistent disk to the backend service at `/var/data`, then set:

```text
DATABASE_URL=sqlite:////var/data/stockanalyzer.db
APP_ENV=production
AUTH_COOKIE_SECURE=true
AUTH_COOKIE_SAMESITE=none
FRONTEND_ORIGINS=https://your-production-frontend.vercel.app
```

Vercel and Render use different sites by default, so `SameSite=None` must be
paired with HTTPS and secure cookies. Keep `FRONTEND_ORIGINS` to the exact
production Vercel origin; use comma-separated exact origins only if multiple
frontends need access. Set `NEXT_PUBLIC_API_BASE_URL` in Vercel to the HTTPS
Render API URL.

The backend creates the parent directory for a file-backed SQLite
`DATABASE_URL` before opening the database. If `DATABASE_URL` is unset, local
development continues to use `backend/stockanalyzer.db`.

From the repository root, use this Render build command:

```sh
pip install -r backend/requirements.txt
```

Start the service with:

```sh
uvicorn backend.main:app --host 0.0.0.0 --port $PORT
```

Startup creates missing tables and applies the existing additive SQLite
migration; it does not discard holdings or purchase transactions. To retain an
existing local database on Render, back it up and restore it to
`/var/data/stockanalyzer.db` on the mounted disk before the first production
start. Changing `DATABASE_URL` alone does not copy data between files.

Set deployment values and any secrets through Render/Vercel environment
settings. Do not commit `.env` files.
