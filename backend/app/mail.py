"""Send short emails (OTP) through Gmail SMTP.

Needs in the project .env:
  GMAIL_ADDRESS=you@gmail.com
  GMAIL_APP_PASSWORD=xxxx xxxx xxxx xxxx

If those are missing, we print the OTP to the server console so local
testing still works while you look up the keys.
"""

import smtplib
from email.message import EmailMessage

from app.config import settings


def send_otp_email(to_email: str, code: str, purpose: str = "verify") -> None:
    if purpose == "reset":
        subject = f"{settings.app_title}: сброс пароля"
        body = (
            f"Код для сброса пароля: {code}\n\n"
            f"Код действует несколько минут. Если вы не просили сброс пароля "
            f"в {settings.app_title}, просто игнорируйте это письмо.\n"
        )
    else:
        subject = f"{settings.app_title}: код подтверждения"
        body = (
            f"Ваш код подтверждения: {code}\n\n"
            f"Код действует несколько минут. Если вы не регистрировались "
            f"в {settings.app_title}, просто игнорируйте это письмо.\n"
        )

    gmail_address = (settings.gmail_address or "").strip()
    gmail_app_password = (settings.gmail_app_password or "").strip()

    if not gmail_address or not gmail_app_password:
        # LEARNING NOTE: without SMTP secrets we still let registration finish.
        # Look for this line in the uvicorn / start_dev terminal.
        print(f"[otp-dev] email={to_email} code={code}", flush=True)
        return

    message = EmailMessage()
    message["From"] = gmail_address
    message["To"] = to_email
    message["Subject"] = subject
    message.set_content(body)

    # Gmail SMTP over TLS on port 587 is the usual "app password" path.
    with smtplib.SMTP("smtp.gmail.com", 587, timeout=20) as smtp:
        smtp.starttls()
        smtp.login(gmail_address, gmail_app_password)
        smtp.send_message(message)
