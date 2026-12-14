import os
from pathlib import Path

from dotenv import load_dotenv

# Root .env = Yandex / VseGPT; backend/.env = DATABASE_URL / SECRET_KEY / Gmail.
# backend values win when the same key exists in both files.
_BACKEND_DIR = Path(__file__).resolve().parents[1]
_PROJECT_ROOT = _BACKEND_DIR.parent
load_dotenv(_PROJECT_ROOT / ".env")
load_dotenv(_BACKEND_DIR / ".env", override=True)


def _env_int(name: str, default: int) -> int:
    # We use a helper so a missing/empty env var does not crash startup with int(None).
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    return int(raw)


class Settings:
    database_url: str = os.getenv("DATABASE_URL")
    secret_key: str = os.getenv("SECRET_KEY")
    algorithm: str = os.getenv("ALGORITHM", "HS256")
    access_token_expire_minutes: int = _env_int("ACCESS_TOKEN_EXPIRE_MINUTES", 30)
    login_attempt_limit: int = _env_int("LOGIN_ATTEMPT_LIMIT", 5)
    login_window_minutes: int = _env_int("LOGIN_WINDOW_MINUTES", 10)
    cors_allow_origins: str = os.getenv("CORS_ALLOW_ORIGINS", "*")
    # Speechmatics temporary token lifetime (seconds)
    ttl_seconds: int = _env_int("TTL_SECONDS", 600)
    speechmatics_api_key: str = os.getenv("SPEECHMATICS_API_KEY", "")
    # VseGPT (used when LLM moves fully into this backend)
    vse_gpt_api_key: str = os.getenv("VSEGPT_API_KEY", "")
    vse_gpt_base_url: str = os.getenv("VSEGPT_BASE_URL", "https://api.vsegpt.ru/v1")
    vse_gpt_model: str = os.getenv("VSEGPT_MODEL", "anthropic/claude-3-haiku")
    vse_gpt_temperature: float = float(os.getenv("VSEGPT_TEMPERATURE") or "0.2")
    vse_gpt_max_tokens: int = _env_int("VSEGPT_MAX_TOKENS", 3000)
    app_title: str = os.getenv("APP_TITLE", "Cinema Casting")
    # Gmail SMTP for OTP (use an App Password, not your normal Gmail password)
    gmail_address: str = os.getenv("GMAIL_ADDRESS", "")
    gmail_app_password: str = os.getenv("GMAIL_APP_PASSWORD", "")
    otp_expire_minutes: int = _env_int("OTP_EXPIRE_MINUTES", 10)
    otp_resend_seconds: int = _env_int("OTP_RESEND_SECONDS", 60)
    # Folder for saved rehearsal audio (default: <project>/data)
    rehearsal_data_dir: str = os.getenv("REHEARSAL_DATA_DIR", "")
    # Soft product limits for saved rehearsals per user
    max_rehearsals_per_user: int = _env_int("MAX_REHEARSALS_PER_USER", 3)
    # Total audio across ALL rehearsals of one user (seconds)
    max_audio_seconds_per_user: int = _env_int("MAX_AUDIO_SECONDS_PER_USER", 900)


settings = Settings()