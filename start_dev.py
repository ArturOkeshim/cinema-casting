"""
One command to run frontend + backend for local development.

Usage (from project root, with venv activated):
    python start_dev.py

Frontend:  http://127.0.0.1:5500
Backend:   http://127.0.0.1:8000
Stop both: Ctrl+C
"""

import subprocess
import sys
import threading
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
BACKEND_DIR = PROJECT_ROOT / "backend"


def _pipe_output(prefix: str, process: subprocess.Popen) -> None:
    # LEARNING NOTE: each server prints to its own stdout. We read line by line
    # in a background thread and add [front]/[back] so you see both in one window.
    assert process.stdout is not None
    for raw_line in process.stdout:
        line = raw_line.decode("utf-8", errors="replace").rstrip()
        print(f"{prefix} {line}", flush=True)


def _backend_python() -> str:
    # Prefer backend/.backend_venv if you keep API deps there; else use current Python.
    if sys.platform == "win32":
        candidate = BACKEND_DIR / ".backend_venv" / "Scripts" / "python.exe"
    else:
        candidate = BACKEND_DIR / ".backend_venv" / "bin" / "python"
    if candidate.is_file():
        return str(candidate)
    return sys.executable


def main() -> None:
    frontend_python = sys.executable
    backend_python = _backend_python()

    frontend = subprocess.Popen(
        [frontend_python, str(PROJECT_ROOT / "dev_server.py")],
        cwd=str(PROJECT_ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    backend = subprocess.Popen(
        [
            backend_python,
            "-m",
            "uvicorn",
            "app.main:app",
            "--reload",
            "--host",
            "127.0.0.1",
            "--port",
            "8000",
        ],
        cwd=str(BACKEND_DIR),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )

    print("Starting local Cinema Casting…", flush=True)
    print("  Frontend http://127.0.0.1:5500", flush=True)
    print("  Backend  http://127.0.0.1:8000", flush=True)
    print("Press Ctrl+C to stop both.\n", flush=True)

    front_thread = threading.Thread(target=_pipe_output, args=("[front]", frontend), daemon=True)
    back_thread = threading.Thread(target=_pipe_output, args=("[back] ", backend), daemon=True)
    front_thread.start()
    back_thread.start()

    try:
        # Wait until either process exits (crash) or user hits Ctrl+C.
        while True:
            front_code = frontend.poll()
            back_code = backend.poll()
            if front_code is not None:
                print(f"[front] exited with code {front_code}", flush=True)
                break
            if back_code is not None:
                print(f"[back]  exited with code {back_code}", flush=True)
                break
            front_thread.join(timeout=0.3)
            back_thread.join(timeout=0.3)
    except KeyboardInterrupt:
        print("\nStopping…", flush=True)
    finally:
        for process in (frontend, backend):
            if process.poll() is None:
                process.terminate()
        for process in (frontend, backend):
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()


if __name__ == "__main__":
    main()
