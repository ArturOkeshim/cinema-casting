from datetime import timedelta, datetime, timezone
import secrets
import shutil
import sys
import time
import json
from pathlib import Path
from urllib import request
from urllib.parse import unquote

from fastapi import FastAPI, HTTPException, Depends, Request, File, Form, UploadFile, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.security import OAuth2PasswordBearer
from fastapi.staticfiles import StaticFiles

from passlib.context import CryptContext
from sqlalchemy import select, text, func
from jose import jwt, JWTError

from app.db import SessionLocal, engine
from app.models import User, EmailOtp, Rehearsal, RehearsalAudio
from app.config import settings
from app.schemas import (
    RegisterBody,
    LoginBody,
    VerifyOtpBody,
    ResendOtpBody,
    ForgotPasswordBody,
    ResetPasswordBody,
)
from app.mail import send_otp_email
from app import storage as rehearsal_storage

# Project root has yandexSttRelay.py / yandex_stt/ — add it so one uvicorn process can STT.
PROJECT_ROOT = Path(__file__).resolve().parents[2]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from yandexSttRelay import handle_stt_websocket  # noqa: E402
from app.site_routes import router as site_router  # noqa: E402

app = FastAPI()
app.include_router(site_router)

# Do not let StaticFiles serve secrets / venv / git.
_FORBIDDEN_PATH_SEGMENTS = frozenset({
    ".env",
    ".git",
    ".svn",
    ".hg",
    ".ssh",
    "venv",
    ".venv",
    ".backend_venv",
    "__pycache__",
    "logs",
    "proto",
    "yandex_stt",
    "backend",
    "deploy",
    "data",
})
_FORBIDDEN_FILE_NAMES = frozenset({
    "id_rsa",
    "id_ecdsa",
    "id_ed25519",
    "credentials.json",
    "secrets.json",
})
_FORBIDDEN_SUFFIXES = (".pem",)


def _is_forbidden_static_path(raw_path: str) -> bool:
    path_only = unquote(raw_path.split("?", 1)[0])
    if ".." in path_only:
        return True
    segments = [s for s in path_only.split("/") if s]
    for seg in segments:
        low = seg.lower()
        if seg in _FORBIDDEN_PATH_SEGMENTS or low in _FORBIDDEN_PATH_SEGMENTS:
            return True
        if seg.startswith(".env") or low.startswith(".env"):
            return True
        if low in _FORBIDDEN_FILE_NAMES:
            return True
        if any(low.endswith(sfx) for sfx in _FORBIDDEN_SUFFIXES):
            return True
    return False


class SafeStaticFiles(StaticFiles):
    async def get_response(self, path: str, scope):
        if _is_forbidden_static_path(path):
            return PlainTextResponse("Forbidden", status_code=403)
        return await super().get_response(path, scope)


@app.websocket("/api/stt")
async def stt_socket(websocket: WebSocket):
    await handle_stt_websocket(websocket)

cors_origins = [origin.strip() for origin in settings.cors_allow_origins.split(",") if origin.strip()]
allow_all_origins = "*" in cors_origins
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if allow_all_origins else cors_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/login")

# Simple in-memory login rate limiter.
LOGIN_ATTEMPT_LIMIT = settings.login_attempt_limit
LOGIN_WINDOW = timedelta(minutes=settings.login_window_minutes)
failed_login_attempts: dict[str, list[datetime]] = {}


def _login_rate_key(email: str, request: Request) -> str:
    client_ip = request.client.host if request.client else "unknown"
    return f"{email.lower().strip()}|{client_ip}"


def _ensure_login_allowed(key: str) -> None:
    now = datetime.now(timezone.utc)
    attempts = failed_login_attempts.get(key, [])
    attempts = [ts for ts in attempts if now - ts < LOGIN_WINDOW]
    failed_login_attempts[key] = attempts
    if len(attempts) >= LOGIN_ATTEMPT_LIMIT:
        raise HTTPException(
            status_code=429,
            detail="Too many failed login attempts. Try again later.",
        )


def _register_failed_login(key: str) -> None:
    now = datetime.now(timezone.utc)
    attempts = failed_login_attempts.get(key, [])
    attempts.append(now)
    failed_login_attempts[key] = [ts for ts in attempts if now - ts < LOGIN_WINDOW]


def _clear_failed_logins(key: str) -> None:
    failed_login_attempts.pop(key, None)


def _normalize_email(email: str) -> str:
    return email.strip().lower()


def _create_speechmatics_rt_token(api_key: str) -> str:
    req = request.Request(
        url="https://mp.speechmatics.com/v1/api_keys?type=rt",
        data=json.dumps({"ttl": 600}).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    with request.urlopen(req, timeout=20) as response:
        payload = json.loads(response.read().decode("utf-8"))
    token = (payload.get("key_value") or "").strip()
    if not token:
        raise RuntimeError("Speechmatics returned empty temporary token")
    return token


def create_access_token(data: dict, expires_delta: timedelta | None = None) -> str:
    to_encode = data.copy()

    if expires_delta:
        expire = datetime.now(timezone.utc) + expires_delta
    else:
        expire = datetime.now(timezone.utc) + timedelta(minutes=settings.access_token_expire_minutes)

    to_encode.update({"exp": expire})
    encoded_jwt = jwt.encode(to_encode, settings.secret_key, algorithm=settings.algorithm)
    return encoded_jwt


def get_current_user_id(token: str = Depends(oauth2_scheme)) -> int:
    credentials_exception = HTTPException(
        status_code=401,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, settings.secret_key, algorithms=[settings.algorithm])
        sub = payload.get("sub")
        if sub is None:
            raise credentials_exception
        return int(sub)
    except (JWTError, ValueError):
        raise credentials_exception


def get_verified_user(current_user_id: int = Depends(get_current_user_id)) -> User:
    """Load the user and require a confirmed email (needed for cloud saves)."""
    db = SessionLocal()
    try:
        user = db.get(User, current_user_id)
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
        if user.email_verified_at is None:
            raise HTTPException(status_code=403, detail="Email is not verified")
        # Detach basics we need after db.close by copying fields onto a simple hold.
        # LEARNING NOTE: after db.close(), ORM objects may expire; we only use id/email below.
        db.expunge(user)
        return user
    finally:
        db.close()


def _make_otp_code() -> str:
    # 6 digits, including leading zeros (secrets is safer than random for codes).
    return f"{secrets.randbelow(1_000_000):06d}"


def _issue_otp_for_user(db, user: User, purpose: str = "verify") -> str:
    """Create a fresh OTP row, invalidate older unused ones, send email."""
    now = datetime.now(timezone.utc)
    latest = db.execute(
        select(EmailOtp)
        .where(EmailOtp.user_id == user.id, EmailOtp.used_at.is_(None))
        .order_by(EmailOtp.created_at.desc())
    ).scalars().first()

    # Soft rate limit: do not spam Gmail / console.
    if latest is not None:
        seconds_since = (now - latest.created_at).total_seconds()
        if seconds_since < settings.otp_resend_seconds:
            wait_for = int(settings.otp_resend_seconds - seconds_since) + 1
            raise HTTPException(
                status_code=429,
                detail=f"Wait {wait_for} seconds before requesting a new code.",
            )

    # Mark previous unused codes as used so only the newest matters.
    unused = db.execute(
        select(EmailOtp).where(EmailOtp.user_id == user.id, EmailOtp.used_at.is_(None))
    ).scalars().all()
    for row in unused:
        row.used_at = now

    code = _make_otp_code()
    otp = EmailOtp(
        user_id=user.id,
        code=code,
        expires_at=now + timedelta(minutes=settings.otp_expire_minutes),
    )
    db.add(otp)
    db.commit()

    try:
        send_otp_email(user.email, code, purpose=purpose)
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Failed to send email: {exc}",
        ) from exc

    return code


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/db-check")
def db_check():
    with engine.connect() as connection:
        value = connection.execute(text("SELECT 1")).scalar()
    return {"database_ok": value == 1}


def _register_otp_response(user: User, email_send_failed: bool, resent: bool) -> dict:
    if email_send_failed:
        message = (
            "Аккаунт есть, но письмо с кодом не ушло. "
            "Нажмите «Отправить код ещё раз»."
        )
    elif resent:
        message = "Этот email ещё не подтверждён. Мы отправили код повторно."
    else:
        message = "Registration ok. Enter the code from your email."
    return {
        "id": user.id,
        "email": user.email,
        "needs_verification": True,
        "email_send_failed": email_send_failed,
        "message": message,
    }


def _try_issue_otp(db, user: User, purpose: str = "verify") -> bool:
    """Return True if email/log send worked. 429 counts as 'already sent'."""
    try:
        _issue_otp_for_user(db, user, purpose=purpose)
        return True
    except HTTPException as exc:
        if exc.status_code == 429:
            return True
        if exc.status_code == 502:
            return False
        raise


@app.post("/register")
def register(body: RegisterBody):
    normalized_email = _normalize_email(body.email)
    db = SessionLocal()
    try:
        existing_user = db.execute(
            select(User).where(User.email == normalized_email)
        ).scalar_one_or_none()

        if existing_user:
            if existing_user.email_verified_at is not None:
                raise HTTPException(status_code=409, detail="Email already registered")
            # Same email, still unverified: keep the latest password they just typed.
            existing_user.password_hash = pwd_context.hash(body.password)
            db.commit()
            sent_ok = _try_issue_otp(db, existing_user, purpose="verify")
            return _register_otp_response(existing_user, email_send_failed=not sent_ok, resent=True)

        user = User(
            email=normalized_email,
            password_hash=pwd_context.hash(body.password),
            email_verified_at=None,
        )

        db.add(user)
        db.commit()
        db.refresh(user)

        sent_ok = _try_issue_otp(db, user, purpose="verify")
        return _register_otp_response(user, email_send_failed=not sent_ok, resent=False)
    finally:
        db.close()


@app.post("/login")
def login(body: LoginBody, request: Request):
    normalized_email = _normalize_email(body.email)
    rate_limit_key = _login_rate_key(normalized_email, request)
    _ensure_login_allowed(rate_limit_key)
    db = SessionLocal()
    try:
        user = db.execute(
            select(User).where(User.email == normalized_email)
        ).scalar_one_or_none()

        if not user:
            _register_failed_login(rate_limit_key)
            raise HTTPException(status_code=401, detail="Invalid email or password")

        if not pwd_context.verify(body.password, user.password_hash):
            _register_failed_login(rate_limit_key)
            raise HTTPException(status_code=401, detail="Invalid email or password")

        if user.email_verified_at is None:
            # Password is correct, but email is not confirmed yet.
            try:
                _issue_otp_for_user(db, user)
            except HTTPException as exc:
                # 429 on resend is fine — still tell the client to open OTP UI.
                if exc.status_code != 429:
                    raise
            raise HTTPException(
                status_code=403,
                detail={
                    "code": "email_not_verified",
                    "message": "Email is not verified. Enter the code from your email.",
                    "email": user.email,
                },
            )

        _clear_failed_logins(rate_limit_key)
        access_token = create_access_token(data={"sub": str(user.id)})
        return {"access_token": access_token, "token_type": "bearer"}
    finally:
        db.close()


@app.post("/verify-otp")
def verify_otp(body: VerifyOtpBody):
    normalized_email = _normalize_email(body.email)
    db = SessionLocal()
    try:
        user = db.execute(
            select(User).where(User.email == normalized_email)
        ).scalar_one_or_none()
        if not user:
            raise HTTPException(status_code=404, detail="User not found")

        if user.email_verified_at is not None:
            access_token = create_access_token(data={"sub": str(user.id)})
            return {
                "ok": True,
                "already_verified": True,
                "access_token": access_token,
                "token_type": "bearer",
                "email": user.email,
            }

        now = datetime.now(timezone.utc)
        otp = db.execute(
            select(EmailOtp)
            .where(
                EmailOtp.user_id == user.id,
                EmailOtp.used_at.is_(None),
                EmailOtp.code == body.code,
            )
            .order_by(EmailOtp.created_at.desc())
        ).scalars().first()

        if not otp:
            raise HTTPException(status_code=400, detail="Invalid code")
        if otp.expires_at < now:
            raise HTTPException(status_code=400, detail="Code expired")

        otp.used_at = now
        user.email_verified_at = now
        db.commit()

        access_token = create_access_token(data={"sub": str(user.id)})
        return {
            "ok": True,
            "access_token": access_token,
            "token_type": "bearer",
            "email": user.email,
        }
    finally:
        db.close()


@app.post("/forgot-password")
def forgot_password(body: ForgotPasswordBody):
    """Always 200 so we do not tell strangers whether an email is registered."""
    normalized_email = _normalize_email(body.email)
    db = SessionLocal()
    try:
        user = db.execute(
            select(User).where(User.email == normalized_email)
        ).scalar_one_or_none()
        if user:
            _try_issue_otp(db, user, purpose="reset")
        return {
            "ok": True,
            "message": "If this email is registered, we sent a reset code.",
        }
    finally:
        db.close()


@app.post("/reset-password")
def reset_password(body: ResetPasswordBody):
    normalized_email = _normalize_email(body.email)
    db = SessionLocal()
    try:
        user = db.execute(
            select(User).where(User.email == normalized_email)
        ).scalar_one_or_none()
        if not user:
            raise HTTPException(status_code=400, detail="Invalid code")

        now = datetime.now(timezone.utc)
        otp = db.execute(
            select(EmailOtp)
            .where(
                EmailOtp.user_id == user.id,
                EmailOtp.used_at.is_(None),
                EmailOtp.code == body.code,
            )
            .order_by(EmailOtp.created_at.desc())
        ).scalars().first()

        if not otp:
            raise HTTPException(status_code=400, detail="Invalid code")
        if otp.expires_at < now:
            raise HTTPException(status_code=400, detail="Code expired")

        otp.used_at = now
        user.password_hash = pwd_context.hash(body.new_password)
        # Proving the mailbox also confirms the email.
        if user.email_verified_at is None:
            user.email_verified_at = now
        db.commit()

        access_token = create_access_token(data={"sub": str(user.id)})
        return {
            "ok": True,
            "access_token": access_token,
            "token_type": "bearer",
            "email": user.email,
        }
    finally:
        db.close()


@app.post("/resend-otp")
def resend_otp(body: ResendOtpBody):
    normalized_email = _normalize_email(body.email)
    db = SessionLocal()
    try:
        user = db.execute(
            select(User).where(User.email == normalized_email)
        ).scalar_one_or_none()
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
        if user.email_verified_at is not None:
            return {"ok": True, "message": "Email already verified"}

        _issue_otp_for_user(db, user)
        return {"ok": True, "message": "Code sent"}
    finally:
        db.close()


@app.get("/me")
def me(current_user_id: int = Depends(get_current_user_id)):
    db = SessionLocal()
    try:
        user = db.get(User, current_user_id)
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
        return {
            "id": user.id,
            "email": user.email,
            "email_verified": user.email_verified_at is not None,
        }
    finally:
        db.close()


@app.post("/logout")
def logout(_: int = Depends(get_current_user_id)):
    return {"ok": True, "message": "Logged out"}


def _default_rehearsal_title(session_json: dict) -> str:
    # Prefer selected role from the same keys the frontend stores in localStorage.
    role = ""
    if isinstance(session_json, dict):
        role = str(session_json.get("cinemaCasting.selectedRole") or "").strip()
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M")
    if role:
        return f"{role} · {stamp}"
    return f"Проба · {stamp}"


def _require_verified_user_row(db, user_id: int) -> User:
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.email_verified_at is None:
        raise HTTPException(status_code=403, detail="Email is not verified")
    return user


def _count_user_rehearsals(db, user_id: int) -> int:
    return int(
        db.execute(
            select(func.count()).select_from(Rehearsal).where(Rehearsal.user_id == user_id)
        ).scalar_one()
    )


def _sum_user_audio_ms(db, user_id: int, exclude_rehearsal_id: int | None = None) -> int:
    query = (
        select(func.coalesce(func.sum(RehearsalAudio.duration_ms), 0))
        .join(Rehearsal, Rehearsal.id == RehearsalAudio.rehearsal_id)
        .where(Rehearsal.user_id == user_id)
    )
    if exclude_rehearsal_id is not None:
        query = query.where(Rehearsal.id != exclude_rehearsal_id)
    return int(db.execute(query).scalar_one())


def _parse_durations_ms(durations_json: str) -> dict[str, int]:
    """Browser sends {clip_key: seconds}; we store milliseconds."""
    try:
        raw = json.loads(durations_json or "{}")
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="durations_json must be JSON") from exc
    if not isinstance(raw, dict):
        raise HTTPException(status_code=400, detail="durations_json must be an object")
    out: dict[str, int] = {}
    for key, value in raw.items():
        clip_key = rehearsal_storage.safe_clip_key(str(key))
        if not clip_key:
            continue
        try:
            seconds = float(value)
        except (TypeError, ValueError):
            continue
        if seconds < 0:
            seconds = 0
        out[clip_key] = int(round(seconds * 1000))
    return out


def _incoming_audio_ms(files: list[UploadFile] | None, durations_ms: dict[str, int]) -> int:
    total = 0
    for upload in files or []:
        file_name = rehearsal_storage.safe_file_name(upload.filename or "")
        if not file_name:
            continue
        clip_key = file_name.rsplit(".", 1)[0]
        if not rehearsal_storage.safe_clip_key(clip_key):
            continue
        total += int(durations_ms.get(clip_key, 0))
    return total


def _clear_rehearsal_audio_rows_and_files(db, rehearsal: Rehearsal) -> None:
    rows = db.execute(
        select(RehearsalAudio).where(RehearsalAudio.rehearsal_id == rehearsal.id)
    ).scalars().all()
    for row in rows:
        db.delete(row)
    folder = rehearsal_storage.data_root() / rehearsal.storage_relpath
    if folder.is_dir():
        for path in folder.iterdir():
            if path.is_file():
                path.unlink()


async def _write_uploaded_audio(
    db,
    rehearsal: Rehearsal,
    files: list[UploadFile] | None,
    durations_ms: dict[str, int],
) -> int:
    folder = rehearsal_storage.rehearsal_dir(rehearsal.user_id, rehearsal.id)
    saved = 0
    for upload in files or []:
        file_name = rehearsal_storage.safe_file_name(upload.filename or "")
        if not file_name:
            continue
        clip_key = file_name.rsplit(".", 1)[0]
        if not rehearsal_storage.safe_clip_key(clip_key):
            continue
        content = await upload.read()
        if not content:
            continue
        dest = folder / file_name
        dest.write_bytes(content)
        mime = (upload.content_type or "application/octet-stream").strip()
        db.add(
            RehearsalAudio(
                rehearsal_id=rehearsal.id,
                clip_key=clip_key,
                file_name=file_name,
                mime_type=mime,
                size_bytes=len(content),
                duration_ms=int(durations_ms.get(clip_key, 0)),
            )
        )
        saved += 1
    return saved


def _limits_payload(db, user_id: int) -> dict:
    used_audio_ms = _sum_user_audio_ms(db, user_id)
    return {
        "max_rehearsals": settings.max_rehearsals_per_user,
        "used_rehearsals": _count_user_rehearsals(db, user_id),
        "max_audio_seconds": settings.max_audio_seconds_per_user,
        "used_audio_seconds": round(used_audio_ms / 1000, 1),
    }


@app.get("/rehearsals")
def list_rehearsals(current_user_id: int = Depends(get_current_user_id)):
    db = SessionLocal()
    try:
        _require_verified_user_row(db, current_user_id)

        rows = db.execute(
            select(Rehearsal)
            .where(Rehearsal.user_id == current_user_id)
            .order_by(Rehearsal.updated_at.desc())
        ).scalars().all()

        items = []
        for row in rows:
            audio_rows = db.execute(
                select(RehearsalAudio).where(RehearsalAudio.rehearsal_id == row.id)
            ).scalars().all()
            duration_ms = sum(int(a.duration_ms or 0) for a in audio_rows)
            items.append(
                {
                    "id": row.id,
                    "title": row.title,
                    "created_at": row.created_at.isoformat() if row.created_at else None,
                    "updated_at": row.updated_at.isoformat() if row.updated_at else None,
                    "audio_count": len(audio_rows),
                    "audio_seconds": round(duration_ms / 1000, 1),
                }
            )
        return {"items": items, "limits": _limits_payload(db, current_user_id)}
    finally:
        db.close()


@app.post("/rehearsals")
async def create_rehearsal(
    session_json: str = Form(...),
    title: str = Form(""),
    durations_json: str = Form("{}"),
    files: list[UploadFile] | None = File(None),
    current_user_id: int = Depends(get_current_user_id),
):
    """Create a new saved snapshot. Partial sessions are OK."""
    db = SessionLocal()
    try:
        _require_verified_user_row(db, current_user_id)

        if _count_user_rehearsals(db, current_user_id) >= settings.max_rehearsals_per_user:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Можно хранить не больше {settings.max_rehearsals_per_user} проб. "
                    "Удалите одну в «Мои пробы» или пересохраните существующую."
                ),
            )

        try:
            flow = json.loads(session_json)
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail="session_json must be JSON") from exc
        if not isinstance(flow, dict):
            raise HTTPException(status_code=400, detail="session_json must be an object")

        durations_ms = _parse_durations_ms(durations_json)
        incoming_ms = _incoming_audio_ms(files, durations_ms)
        already_ms = _sum_user_audio_ms(db, current_user_id)
        max_ms = settings.max_audio_seconds_per_user * 1000
        if already_ms + incoming_ms > max_ms:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Лимит аудио: не больше {settings.max_audio_seconds_per_user // 60} минут "
                    "на все пробы вместе. Укоротите запись или удалите другую пробу."
                ),
            )

        clean_title = (title or "").strip() or _default_rehearsal_title(flow)
        rehearsal = Rehearsal(
            user_id=current_user_id,
            title=clean_title,
            session_json=flow,
            storage_relpath="",
        )
        db.add(rehearsal)
        db.commit()
        db.refresh(rehearsal)

        rehearsal.storage_relpath = rehearsal_storage.relpath_for(current_user_id, rehearsal.id)
        rehearsal.updated_at = datetime.now(timezone.utc)
        db.add(rehearsal)
        saved_audio = await _write_uploaded_audio(db, rehearsal, files, durations_ms)
        db.commit()
        db.refresh(rehearsal)
        return {
            "id": rehearsal.id,
            "title": rehearsal.title,
            "audio_count": saved_audio,
            "updated_at": rehearsal.updated_at.isoformat() if rehearsal.updated_at else None,
            "limits": _limits_payload(db, current_user_id),
        }
    finally:
        db.close()


@app.put("/rehearsals/{rehearsal_id}")
async def update_rehearsal(
    rehearsal_id: int,
    session_json: str = Form(...),
    title: str = Form(""),
    durations_json: str = Form("{}"),
    files: list[UploadFile] | None = File(None),
    current_user_id: int = Depends(get_current_user_id),
):
    """Replace an existing rehearsal with a new snapshot (re-save)."""
    db = SessionLocal()
    try:
        _require_verified_user_row(db, current_user_id)
        rehearsal = db.get(Rehearsal, rehearsal_id)
        if not rehearsal or rehearsal.user_id != current_user_id:
            raise HTTPException(status_code=404, detail="Rehearsal not found")

        try:
            flow = json.loads(session_json)
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail="session_json must be JSON") from exc
        if not isinstance(flow, dict):
            raise HTTPException(status_code=400, detail="session_json must be an object")

        durations_ms = _parse_durations_ms(durations_json)
        incoming_ms = _incoming_audio_ms(files, durations_ms)
        already_ms = _sum_user_audio_ms(db, current_user_id, exclude_rehearsal_id=rehearsal.id)
        max_ms = settings.max_audio_seconds_per_user * 1000
        if already_ms + incoming_ms > max_ms:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Лимит аудио: не больше {settings.max_audio_seconds_per_user // 60} минут "
                    "на все пробы вместе. Укоротите запись или удалите другую пробу."
                ),
            )

        clean_title = (title or "").strip() or rehearsal.title or _default_rehearsal_title(flow)
        rehearsal.title = clean_title
        rehearsal.session_json = flow
        rehearsal.updated_at = datetime.now(timezone.utc)
        if not rehearsal.storage_relpath:
            rehearsal.storage_relpath = rehearsal_storage.relpath_for(current_user_id, rehearsal.id)

        _clear_rehearsal_audio_rows_and_files(db, rehearsal)
        saved_audio = await _write_uploaded_audio(db, rehearsal, files, durations_ms)
        db.add(rehearsal)
        db.commit()
        db.refresh(rehearsal)
        return {
            "id": rehearsal.id,
            "title": rehearsal.title,
            "audio_count": saved_audio,
            "updated_at": rehearsal.updated_at.isoformat() if rehearsal.updated_at else None,
            "limits": _limits_payload(db, current_user_id),
        }
    finally:
        db.close()


@app.delete("/rehearsals/{rehearsal_id}")
def delete_rehearsal(rehearsal_id: int, current_user_id: int = Depends(get_current_user_id)):
    db = SessionLocal()
    try:
        _require_verified_user_row(db, current_user_id)
        rehearsal = db.get(Rehearsal, rehearsal_id)
        if not rehearsal or rehearsal.user_id != current_user_id:
            raise HTTPException(status_code=404, detail="Rehearsal not found")

        _clear_rehearsal_audio_rows_and_files(db, rehearsal)
        folder = rehearsal_storage.data_root() / rehearsal.storage_relpath
        db.delete(rehearsal)
        db.commit()
        if folder.is_dir():
            shutil.rmtree(folder, ignore_errors=True)
        return {"ok": True, "limits": _limits_payload(db, current_user_id)}
    finally:
        db.close()


@app.get("/rehearsals/{rehearsal_id}")
def get_rehearsal(rehearsal_id: int, current_user_id: int = Depends(get_current_user_id)):
    db = SessionLocal()
    try:
        _require_verified_user_row(db, current_user_id)

        rehearsal = db.get(Rehearsal, rehearsal_id)
        if not rehearsal or rehearsal.user_id != current_user_id:
            raise HTTPException(status_code=404, detail="Rehearsal not found")

        audio_rows = db.execute(
            select(RehearsalAudio).where(RehearsalAudio.rehearsal_id == rehearsal.id)
        ).scalars().all()

        return {
            "id": rehearsal.id,
            "title": rehearsal.title,
            "session_json": rehearsal.session_json,
            "created_at": rehearsal.created_at.isoformat() if rehearsal.created_at else None,
            "updated_at": rehearsal.updated_at.isoformat() if rehearsal.updated_at else None,
            "audio": [
                {
                    "clip_key": a.clip_key,
                    "file_name": a.file_name,
                    "mime_type": a.mime_type,
                    "size_bytes": a.size_bytes,
                    "duration_ms": a.duration_ms,
                }
                for a in audio_rows
            ],
        }
    finally:
        db.close()


@app.get("/rehearsals/{rehearsal_id}/audio/{file_name}")
def get_rehearsal_audio_file(
    rehearsal_id: int,
    file_name: str,
    current_user_id: int = Depends(get_current_user_id),
):
    safe_name = rehearsal_storage.safe_file_name(file_name)
    if not safe_name:
        raise HTTPException(status_code=400, detail="Invalid file name")

    db = SessionLocal()
    try:
        rehearsal = db.get(Rehearsal, rehearsal_id)
        if not rehearsal or rehearsal.user_id != current_user_id:
            raise HTTPException(status_code=404, detail="Rehearsal not found")

        audio = db.execute(
            select(RehearsalAudio).where(
                RehearsalAudio.rehearsal_id == rehearsal.id,
                RehearsalAudio.file_name == safe_name,
            )
        ).scalar_one_or_none()
        if not audio:
            raise HTTPException(status_code=404, detail="Audio not found")

        path = rehearsal_storage.data_root() / rehearsal.storage_relpath / safe_name
        if not path.is_file():
            raise HTTPException(status_code=404, detail="Audio file missing on disk")

        return FileResponse(
            path=str(path),
            media_type=audio.mime_type or "application/octet-stream",
            filename=safe_name,
        )
    finally:
        db.close()


@app.get("/api/sm-token")
def sm_token():
    api_key = settings.speechmatics_api_key
    if not api_key:
        raise HTTPException(status_code=500, detail="No speechmatics key")
    try:
        token = _create_speechmatics_rt_token(api_key)
    except Exception:
        raise HTTPException(status_code=502, detail="Failed to create speechmatics JWT token")
    ttl_seconds = settings.ttl_seconds
    return {
        "token": token,
        "ttl_seconds": ttl_seconds,
        "expires_at_ms": int((time.time() + ttl_seconds) * 1000),
    }


# HTML/JS/CSS from the project root. Must stay AFTER API + WebSocket routes.
app.mount("/", SafeStaticFiles(directory=str(PROJECT_ROOT), html=True), name="frontend")
