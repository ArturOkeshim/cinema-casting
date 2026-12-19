"""
Apply Alembic migrations to whatever DATABASE_URL is in the project .env.

Same migration files for test and prod. The difference is only which
database name (and password) you put in that copy's .env.

Usage (from the backend folder, venv on):
    python upgrade_db.py

On the server:
  - test folder  → .env points at cinema_casting_test  → run here
  - prod folder  → .env points at cinema_casting_prod  → run there
"""

import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_DIR.parent


def main() -> None:
    # One .env for the whole project, in the folder above backend/.
    load_dotenv(PROJECT_ROOT / ".env")

    database_url = os.getenv("DATABASE_URL", "").strip()
    if not database_url:
        print("DATABASE_URL is missing in .env — stop.")
        sys.exit(1)

    # Hide password: we only show host + database name so you can double-check.
    parsed = urlparse(database_url)
    db_host = parsed.hostname or "(unknown host)"
    db_name = (parsed.path or "").lstrip("/") or "(unknown database)"
    print(f"About to migrate:")
    print(f"  host:     {db_host}")
    print(f"  database: {db_name}")
    print()

    # LEARNING NOTE: alembic reads the same DATABASE_URL via alembic/env.py.
    # We just call the official command; we do not invent a second migration path.
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=str(BACKEND_DIR),
    )
    if result.returncode != 0:
        sys.exit(result.returncode)

    # Show which revision is now applied (handy after first deploy).
    subprocess.run(
        [sys.executable, "-m", "alembic", "current"],
        cwd=str(BACKEND_DIR),
    )


if __name__ == "__main__":
    main()
