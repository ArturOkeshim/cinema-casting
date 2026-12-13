from pydantic import BaseModel, EmailStr, field_validator


class RegisterBody(BaseModel):
    email: EmailStr
    password: str

    @field_validator("password")
    @classmethod
    def validate_password(cls, value: str) -> str:
        if len(value) < 8:
            raise ValueError("Password must be at least 8 characters")
        if not any(ch.isdigit() for ch in value):
            raise ValueError("Password must contain at least one digit")
        return value


class LoginBody(BaseModel):
    email: EmailStr
    password: str


class VerifyOtpBody(BaseModel):
    email: EmailStr
    code: str

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) != 6 or not cleaned.isdigit():
            raise ValueError("Code must be 6 digits")
        return cleaned


class ResendOtpBody(BaseModel):
    email: EmailStr


class RehearsalCreateBody(BaseModel):
    """JSON create without files (audio can be empty — partial save is OK)."""

    title: str = ""
    session_json: dict
