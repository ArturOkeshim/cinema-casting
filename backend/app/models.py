import datetime
from sqlalchemy import String, DateTime, ForeignKey, Integer, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    registration_datetime: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    # None means "not verified yet" (after registration, before OTP).
    email_verified_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, default=None
    )


class EmailOtp(Base):
    __tablename__ = "email_otps"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    # 6-digit code as text; short lifetime, so plain storage is OK for this MVP.
    code: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    expires_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    used_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, default=None
    )


class Rehearsal(Base):
    """One saved casting session for a user (like the ZIP backup, but on the server)."""

    __tablename__ = "rehearsals"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    # Short label in "My rehearsals" list. Can be empty at first.
    title: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    # Same idea as session.json "flow": script, blocks, role, cursor keys.
    # LEARNING NOTE: JSONB is Postgres JSON that you can query later if needed.
    session_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    # Relative folder on disk, e.g. "rehearsals/3/42" under a data root.
    # Audio files will live there in the next step; DB only stores the path.
    storage_relpath: Mapped[str] = mapped_column(String(512), nullable=False, default="")
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class RehearsalAudio(Base):
    """One audio clip that belongs to a saved rehearsal (file on disk + metadata)."""

    __tablename__ = "rehearsal_audio"

    id: Mapped[int] = mapped_column(primary_key=True)
    rehearsal_id: Mapped[int] = mapped_column(
        ForeignKey("rehearsals.id"), nullable=False, index=True
    )
    # Same key as in the browser IndexedDB / ZIP audio folder name.
    clip_key: Mapped[str] = mapped_column(String(255), nullable=False)
    # File name inside storage_relpath, e.g. "partner_line_3.webm"
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(128), nullable=False, default="application/octet-stream")
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Length of this clip in milliseconds (browser measures it before upload).
    duration_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
