# Backend Auth MVP

## Run (local)

**One command** (from project root, venv on):

```powershell
python start_dev.py
```

That starts frontend (`http://127.0.0.1:5500`) and backend (`http://127.0.0.1:8000`). Stop both with `Ctrl+C`.

First-time / after pull:

1. Activate venv in project root
2. `pip install -r requirements.txt` (one file for frontend + backend)
3. Put secrets in `backend/.env` (see below)
4. From `backend`: `alembic upgrade head` (or `python upgrade_db.py`)
5. From project root: `python start_dev.py`

You can still start the two servers separately if you prefer (frontend: `python dev_server.py`, backend: `cd backend` then `python -m uvicorn app.main:app --reload`).

## Environment (`backend/.env`)

Required for auth:

- `DATABASE_URL` — example: `postgresql+psycopg://user:pass@localhost:5432/cinema-casting-db`
- `SECRET_KEY`

Optional:

- `ALGORITHM` (default `HS256`)
- `ACCESS_TOKEN_EXPIRE_MINUTES` (default `30`; for long sessions use e.g. `10080` = 7 days)
- `LOGIN_ATTEMPT_LIMIT` (default `5`)
- `LOGIN_WINDOW_MINUTES` (default `10`)
- `CORS_ALLOW_ORIGINS` (default `*` for local dev)
- `SPEECHMATICS_API_KEY`, `TTL_SECONDS`
- `VSEGPT_API_KEY`, `VSEGPT_BASE_URL`, `VSEGPT_MODEL`, `VSEGPT_TEMPERATURE`, `VSEGPT_MAX_TOKENS`
- `GMAIL_ADDRESS` — Gmail, с которого шлём OTP
- `GMAIL_APP_PASSWORD` — [пароль приложения](https://myaccount.google.com/apppasswords), не обычный пароль от почты
- `OTP_EXPIRE_MINUTES` (default `10`)
- `OTP_RESEND_SECONDS` (default `60`)

If `GMAIL_ADDRESS` / `GMAIL_APP_PASSWORD` are empty, the API still works: the OTP is printed in the server log as `[otp-dev] email=... code=...`.

Alembic reads **the same** `DATABASE_URL`. Do not put DB passwords in `alembic.ini`.

## Migrations on a new Postgres (laptop, test, or prod)

**One set of migration files** in `alembic/versions/` for every environment.
Test vs prod is **not** separate Alembic chains — only a different `DATABASE_URL`
in that copy of the project's `backend/.env`.

| Environment | Folder on server (example) | `DATABASE_URL` ends with |
| --- | --- | --- |
| Local laptop | your clone | `.../cinema-casting-db` |
| Test | `/var/www/fastroles-test/backend/.env` | `.../cinema_casting_test` |
| Prod | `/var/www/fastroles/backend/.env` | `.../cinema_casting_prod` |

Postgres itself must already exist (empty database + user with rights). Then
from **that** environment's `backend` folder:

```bash
cd backend
python upgrade_db.py
```

(`upgrade_db.py` prints host + database name, then runs `alembic upgrade head`
and `alembic current`. You can still call `alembic upgrade head` by hand.)

`upgrade head` creates / updates:

- table `users` (email, password_hash, registration_datetime, email_verified_at)
- table `email_otps` (one-time codes for email confirmation)
- table `rehearsals` (saved sessions per user: title, session_json, storage path)
- table `rehearsal_audio` (metadata for audio files on disk)
- table `alembic_version` (Alembic remembers which migration ran last)

You do **not** create `users` by hand with SQL.

Useful checks:

- `alembic current` — which revision is applied
- `alembic history` — full chain of migrations

## Endpoints

- `POST /register` -> create user + send OTP (`needs_verification: true`). Unverified retry resends the code (not 409).
- `POST /verify-otp` -> `{ email, code }` -> mark verified + JWT
- `POST /resend-otp` -> `{ email }` -> send a new code
- `POST /forgot-password` -> `{ email }` always `200`
- `POST /reset-password` -> `{ email, code, new_password }` -> JWT
- `POST /login` -> JWT if verified; `403` + `email_not_verified` if not
- `GET /me` -> protected, returns current user (+ `email_verified`)
- `POST /logout` -> protected, client-side logout acknowledgment
- `GET /rehearsals` -> list + `limits` (3 probes, 15 min audio total by default)
- `POST /rehearsals` -> create (multipart: `session_json`, optional `files`, `title`, `durations_json`)
- `PUT /rehearsals/{id}` -> replace / re-save same probe
- `DELETE /rehearsals/{id}` -> delete probe + audio files
- `GET /rehearsals/{id}` -> one rehearsal + audio metadata
- `GET /rehearsals/{id}/audio/{file_name}` -> download one audio file

Limits (env overrides): `MAX_REHEARSALS_PER_USER=3`, `MAX_AUDIO_SECONDS_PER_USER=900`.

Frontend cabinet: `account.html` («Мои пробы»). Save updates the last opened/created probe; otherwise creates a new one.

## Frontend <-> Backend

- On localhost the frontend (`:5500`) calls API at `http://127.0.0.1:8000`.
- On the real site it uses the same origin (`/register`, `/login`, …) so nginx must proxy those paths to FastAPI.
- Optional override: `localStorage.setItem('AUTH_API_BASE', 'http://127.0.0.1:8000')` then reload.

- `POST /forgot-password` -> `{ email }` always `200` (sends OTP if the user exists)
- `POST /reset-password` -> `{ email, code, new_password }` -> new password + JWT

## Quick Test Checklist

1. Register new email -> `200` + `needs_verification`
2. Read OTP from email or `[otp-dev]` in server log
3. `POST /verify-otp` with code -> `200` + `access_token`
4. Register same email -> `409`
5. Login verified user -> `200` + `access_token`
6. Login unverified user (correct password) -> `403` `email_not_verified`
7. Login wrong password -> `401`
8. `/me` without token -> `401`
9. `/me` with token -> `200`
10. 6th failed login inside window -> `429`
