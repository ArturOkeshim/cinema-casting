"""
Site helpers that used to live in dev_server.py: LLM proxy, STT config, eos log.
Mounted on the same FastAPI app as auth so we run one process.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from urllib import error, request as urllib_request

from fastapi import APIRouter, HTTPException, Request, Response

from yandexSttRelay import browser_ws_path

router = APIRouter()

PROJECT_ROOT = Path(__file__).resolve().parents[2]
EOS_LOG_DIR = PROJECT_ROOT / "logs"
EOS_LOG_FILE = EOS_LOG_DIR / "eos-debug.jsonl"
MAX_EOS_LOG_BODY = 128 * 1024
MAX_EOS_LOG_EVENTS = 10


@router.get("/api/config")
def api_config():
    return {
        "stt_provider": "yandex",
        "stt_ws_path": browser_ws_path(),
    }


@router.post("/api/llm")
async def api_llm(request: Request):
    # Same behaviour as the old dev_server.py LLM proxy.
    raw_body = await request.body()
    try:
        body = json.loads(raw_body.decode("utf-8") if raw_body else "{}")
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Invalid JSON body")

    prompt = (body.get("prompt") or "").strip()
    if not prompt:
        raise HTTPException(status_code=400, detail="Missing prompt")

    api_key = os.getenv("VSEGPT_API_KEY", "").strip()
    if not api_key:
        raise HTTPException(status_code=500, detail="VSEGPT_API_KEY is not set in .env")

    base_url = os.getenv("VSEGPT_BASE_URL", "https://api.vsegpt.ru/v1").rstrip("/")
    model = os.getenv("VSEGPT_MODEL", "anthropic/claude-3-haiku")
    app_title = os.getenv("APP_TITLE", "Cinema Casting")

    try:
        temperature = float(os.getenv("VSEGPT_TEMPERATURE", "0.2"))
    except ValueError:
        temperature = 0.2
    try:
        max_tokens = int(os.getenv("VSEGPT_MAX_TOKENS", "3000"))
    except ValueError:
        max_tokens = 3000

    payload = {
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": temperature,
        "n": 1,
        "max_tokens": max_tokens,
    }
    api_request = urllib_request.Request(
        url=f"{base_url}/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
            "X-Title": app_title,
        },
        method="POST",
    )

    try:
        with urllib_request.urlopen(api_request, timeout=60) as response:
            api_data = json.loads(response.read().decode("utf-8"))
    except error.HTTPError as exc:
        details = exc.read().decode("utf-8", errors="replace")
        raise HTTPException(status_code=502, detail=f"Upstream HTTPError: {details}") from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Upstream request failed: {exc}") from exc

    content = (
        api_data.get("choices", [{}])[0]
        .get("message", {})
        .get("content", "")
    )
    if not content:
        raise HTTPException(status_code=502, detail="LLM returned empty content")

    print("\n--- RAW LLM RESPONSE ---")
    print(content)
    print("--- END RAW ---\n")
    return {"content": content}


@router.post("/api/eos-log")
async def api_eos_log(request: Request):
    # Debug log for auto-EOS; keep it simple (jsonl only) in the unified server.
    raw_body = await request.body()
    if len(raw_body) > MAX_EOS_LOG_BODY:
        raise HTTPException(status_code=413, detail="Payload too large")

    try:
        body = json.loads(raw_body.decode("utf-8") if raw_body else "{}")
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Invalid JSON body")

    events = body.get("events")
    if not isinstance(events, list) or not events:
        raise HTTPException(status_code=400, detail="Missing or empty events array")
    if len(events) > MAX_EOS_LOG_EVENTS:
        raise HTTPException(
            status_code=400,
            detail=f"Too many events (max {MAX_EOS_LOG_EVENTS})",
        )
    for event in events:
        if not isinstance(event, dict):
            raise HTTPException(status_code=400, detail="Each event must be an object")

    EOS_LOG_DIR.mkdir(parents=True, exist_ok=True)
    with EOS_LOG_FILE.open("a", encoding="utf-8") as log_file:
        for event in events:
            log_file.write(json.dumps(event, ensure_ascii=False) + "\n")

    return Response(status_code=204)
