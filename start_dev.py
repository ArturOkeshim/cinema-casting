"""
One command: single FastAPI process (HTML + STT + LLM + auth + rehearsals).

Usage (from project root, with venv on):
    python start_dev.py

Open: http://127.0.0.1:8000
Stop: Ctrl+C
"""

import os
import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
BACKEND_DIR = PROJECT_ROOT / "backend"


def _python() -> str:
    # Prefer project venv if the user started outside it.
    if sys.platform == "win32":
        candidates = [
            PROJECT_ROOT / "venv" / "Scripts" / "python.exe",
            BACKEND_DIR / ".backend_venv" / "Scripts" / "python.exe",
        ]
    else:
        candidates = [
            PROJECT_ROOT / "venv" / "bin" / "python",
            BACKEND_DIR / ".backend_venv" / "bin" / "python",
        ]
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    return sys.executable


def main() -> None:
    host = os.getenv("BIND_HOST", "127.0.0.1")
    port = os.getenv("PORT", "8000")
    python_bin = _python()

    print("Starting Cinema Casting (one process)…", flush=True)
    print(f"  http://{host}:{port}", flush=True)
    print("Press Ctrl+C to stop.\n", flush=True)

    # LEARNING NOTE: one uvicorn serves pages, /api/stt, /api/llm, and /login.
    raise SystemExit(
        subprocess.call(
            [
                python_bin,
                "-m",
                "uvicorn",
                "app.main:app",
                "--reload",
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
