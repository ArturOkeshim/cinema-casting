"""
Compatibility entrypoint: starts the same single FastAPI process as start_dev.py.

Old systemd units called `python dev_server.py`. They keep working — we just
hand off to uvicorn (HTML + STT + LLM + auth in one process).
"""

import os
import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
BACKEND_DIR = PROJECT_ROOT / "backend"


def main() -> None:
    host = os.getenv("BIND_HOST", "127.0.0.1")
    port = os.getenv("PORT", "8000")
    print(f"Cinema Casting → uvicorn on http://{host}:{port}", flush=True)
    raise SystemExit(
        subprocess.call(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                host,
                "--port",
                str(port),
            ],
            cwd=str(BACKEND_DIR),
        )
    )


if __name__ == "__main__":
    main()
