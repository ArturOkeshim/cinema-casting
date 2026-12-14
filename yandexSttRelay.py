"""
Yandex SpeechKit STT relay for the browser.

Flow:
  1) Browser opens WebSocket to our server: /api/stt
  2) Browser sends {"type":"start","sampleRate":16000}
  3) Our server opens gRPC RecognizeStreaming to SpeechKit (key stays in .env)
  4) Browser sends binary PCM; server forwards chunks and returns JSON events
     (partial / final / eou_update)

LEARNING NOTE: the browser cannot put an Api-Key on a WebSocket to Yandex.
We keep the secret on the server and only expose a same-origin /api/stt path.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import os
import queue
import struct
import threading
from urllib.parse import urlparse

import grpc

from yandex_stt import stt_pb2, stt_pb2_grpc


DEFAULT_STT_HOST = "stt.api.cloud.yandex.net:443"
DEFAULT_BROWSER_WS_PATH = "/api/stt"
# Sentinel object: generator stops when this is put into the audio queue.
_END = object()


def browser_ws_path() -> str:
    return (os.getenv("YANDEX_BROWSER_WS_PATH") or DEFAULT_BROWSER_WS_PATH).strip() or DEFAULT_BROWSER_WS_PATH


def stt_host_from_env() -> str:
    return (os.getenv("YANDEX_STT_HOST") or DEFAULT_STT_HOST).strip() or DEFAULT_STT_HOST


def _ws_accept_key(sec_key: str) -> str:
    guid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
    digest = hashlib.sha1((sec_key + guid).encode("utf-8")).digest()
    return base64.b64encode(digest).decode("ascii")


def _read_exact(sock, n: int) -> bytes:
    chunks = []
    got = 0
    while got < n:
        part = sock.recv(n - got)
        if not part:
            raise ConnectionError("client socket closed")
        chunks.append(part)
        got += len(part)
    return b"".join(chunks)


def _recv_browser_frame(sock) -> tuple[int, bytes]:
    """One masked WebSocket frame from the browser → (opcode, payload)."""
    header = _read_exact(sock, 2)
    b0, b1 = header[0], header[1]
    opcode = b0 & 0x0F
    masked = (b1 & 0x80) != 0
    length = b1 & 0x7F
    if length == 126:
        length = struct.unpack("!H", _read_exact(sock, 2))[0]
    elif length == 127:
        length = struct.unpack("!Q", _read_exact(sock, 8))[0]
    mask = _read_exact(sock, 4) if masked else b""
    payload = _read_exact(sock, length) if length else b""
    if masked:
        payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
    return opcode, payload


def _send_browser_frame(sock, opcode: int, payload: bytes) -> None:
    """One unmasked WebSocket frame to the browser."""
    fin_op = 0x80 | (opcode & 0x0F)
    n = len(payload)
    if n < 126:
        header = struct.pack("!BB", fin_op, n)
    elif n < 65536:
        header = struct.pack("!BBH", fin_op, 126, n)
    else:
        header = struct.pack("!BBQ", fin_op, 127, n)
    sock.sendall(header + payload)


def _send_json(sock, payload: dict) -> None:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    _send_browser_frame(sock, 0x1, body)


def _session_options(sample_rate: int) -> stt_pb2.StreamingRequest:
    """First gRPC message: model, PCM format, Russian, realtime + EOU."""
    return stt_pb2.StreamingRequest(
        session_options=stt_pb2.StreamingOptions(
            recognition_model=stt_pb2.RecognitionModelOptions(
                model="general",
                audio_format=stt_pb2.AudioFormatOptions(
                    raw_audio=stt_pb2.RawAudio(
                        audio_encoding=stt_pb2.RawAudio.LINEAR16_PCM,
                        sample_rate_hertz=sample_rate,
                        audio_channel_count=1,
                    )
                ),
                text_normalization=stt_pb2.TextNormalizationOptions(
                    text_normalization=stt_pb2.TextNormalizationOptions.TEXT_NORMALIZATION_ENABLED,
                    profanity_filter=True,
                    literature_text=False,
                ),
                language_restriction=stt_pb2.LanguageRestrictionOptions(
                    restriction_type=stt_pb2.LanguageRestrictionOptions.WHITELIST,
                    language_code=["ru-RU"],
                ),
                audio_processing_type=stt_pb2.RecognitionModelOptions.REAL_TIME,
            ),
            eou_classifier=stt_pb2.EouClassifierOptions(
                default_classifier=stt_pb2.DefaultEouClassifier(
                    type=stt_pb2.DefaultEouClassifier.HIGH,
                    max_pause_between_words_hint_ms=500,
                )
            ),
        )
    )


def _first_text(update) -> str:
    if not update or not update.alternatives:
        return ""
    return (update.alternatives[0].text or "").strip()


def _event_from_response(response) -> dict | None:
    """Map SpeechKit StreamingResponse → small JSON for the browser."""
    event_type = response.WhichOneof("Event")
    if event_type == "partial":
        text = _first_text(response.partial)
        if not text:
            return None
        return {"type": "partial", "text": text}
    if event_type == "final":
        text = _first_text(response.final)
        if not text:
            return None
        return {"type": "final", "text": text}
    if event_type == "eou_update":
        return {"type": "eou_update"}
    if event_type == "status_code":
        code = response.status_code.code_type
        if code == stt_pb2.WORKING:
            return None
        return {
            "type": "status_code",
            "code": stt_pb2.CodeType.Name(code),
            "message": response.status_code.message or "",
        }
    # final_refinement ignored for now (plan: finals are enough for scoring)
    return None


def _bridge_session(api_key: str, send_event, receive_loop) -> None:
    """
    Shared SpeechKit bridge.

    send_event(dict) — deliver one JSON event to the browser
    receive_loop(on_start, on_stop, on_pcm, should_stop) — read browser messages
      until the socket closes; call the callbacks for start / stop / PCM
    """
    host = stt_host_from_env()
    folder_id = (os.getenv("YANDEX_FOLDER_ID") or "").strip()
    print(f"[stt] browser connected → SpeechKit {host}")

    audio_queue: queue.Queue = queue.Queue()
    sample_rate_holder = {"hz": 16000}
    started = False
    stop = threading.Event()
    grpc_call = None
    # Keep the channel alive for the whole bridge (otherwise GC can close it).
    grpc_channel = None

    def request_iter():
        # First message must be session options, then audio chunks until _END.
        yield _session_options(sample_rate_holder["hz"])
        while True:
            item = audio_queue.get()
            if item is _END:
                break
            yield stt_pb2.StreamingRequest(chunk=stt_pb2.AudioChunk(data=item))

    def yandex_to_browser():
        nonlocal grpc_call
        try:
            for response in grpc_call:
                if stop.is_set():
                    break
                event = _event_from_response(response)
                if event:
                    send_event(event)
        except Exception as exc:  # noqa: BLE001
            if not stop.is_set():
                print(f"[stt] gRPC stream error: {exc}")
                try:
                    send_event({"type": "error", "message": str(exc)})
                except Exception:
                    pass
        finally:
            stop.set()
            try:
                send_event({"type": "closed"})
            except Exception:
                pass

    def begin_grpc():
        nonlocal grpc_call, grpc_channel, started
        if started:
            return
        started = True
        metadata = [("authorization", f"Api-Key {api_key}")]
        if folder_id:
            metadata.append(("x-folder-id", folder_id))
        cred = grpc.ssl_channel_credentials()
        grpc_channel = grpc.secure_channel(host, cred)
        stub = stt_pb2_grpc.RecognizerStub(grpc_channel)
        print(f"[stt] RecognizeStreaming {host}, {sample_rate_holder['hz']} Hz")
        grpc_call = stub.RecognizeStreaming(request_iter(), metadata=metadata)
        send_event({"type": "ready", "host": host, "sampleRate": sample_rate_holder["hz"]})
        threading.Thread(target=yandex_to_browser, daemon=True).start()

    def on_start(rate: int) -> None:
        sample_rate_holder["hz"] = rate if rate in (8000, 16000, 48000) else 16000
        begin_grpc()

    def on_stop() -> None:
        audio_queue.put(_END)

    def on_pcm(payload: bytes) -> None:
        if started and not stop.is_set():
            audio_queue.put(payload)

    try:
        receive_loop(on_start, on_stop, on_pcm, stop.is_set)
    except Exception as exc:  # noqa: BLE001
        print(f"[stt] browser socket error: {exc}")
    finally:
        stop.set()
        audio_queue.put(_END)
        if grpc_call is not None:
            try:
                grpc_call.cancel()
            except Exception:
                pass
        if grpc_channel is not None:
            try:
                grpc_channel.close()
            except Exception:
                pass
        print("[stt] bridge down")


def handle_stt_upgrade(handler) -> None:
    """
    Old HTTP-server path (dev_server.py). Prefer FastAPI WebSocket in production.
    Finish WebSocket handshake with the browser, then bridge to SpeechKit gRPC.
    """
    parsed = urlparse(handler.path)
    if parsed.path.rstrip("/") != browser_ws_path().rstrip("/"):
        handler.send_error(404, "Not found")
        return

    upgrade = (handler.headers.get("Upgrade") or "").lower()
    connection = (handler.headers.get("Connection") or "").lower()
    sec_key = handler.headers.get("Sec-WebSocket-Key")
    if upgrade != "websocket" or "upgrade" not in connection or not sec_key:
        handler.send_error(400, "Expected WebSocket upgrade")
        return

    api_key = (os.getenv("YANDEX_API_KEY") or "").strip()
    if not api_key:
        handler.send_error(500, "YANDEX_API_KEY is not set in .env")
        return

    handler.protocol_version = "HTTP/1.1"
    handler.send_response(101, "Switching Protocols")
    handler.send_header("Upgrade", "websocket")
    handler.send_header("Connection", "Upgrade")
    handler.send_header("Sec-WebSocket-Accept", _ws_accept_key(sec_key))
    handler.end_headers()

    client_sock = handler.connection

    def send_event(payload: dict) -> None:
        _send_json(client_sock, payload)

    def receive_loop(on_start, on_stop, on_pcm, should_stop) -> None:
        while not should_stop():
            opcode, payload = _recv_browser_frame(client_sock)
            if opcode == 0x8:  # close
                break
            if opcode == 0x9:  # ping → pong
                _send_browser_frame(client_sock, 0xA, payload)
                continue
            if opcode == 0xA:  # pong
                continue
            if opcode == 0x1:  # text JSON control
                try:
                    message = json.loads(payload.decode("utf-8"))
                except Exception:
                    continue
                msg_type = message.get("type")
                if msg_type == "start":
                    rate = int(message.get("sampleRate") or 16000)
                    on_start(rate)
                elif msg_type == "stop":
                    on_stop()
            elif opcode == 0x2:  # binary PCM
                on_pcm(payload)

    try:
        _bridge_session(api_key, send_event, receive_loop)
    finally:
        try:
            client_sock.close()
        except Exception:
            pass


async def handle_stt_websocket(websocket) -> None:
    """
    FastAPI / Starlette WebSocket at /api/stt.
    Same browser protocol as the old raw-socket relay.
    """
    api_key = (os.getenv("YANDEX_API_KEY") or "").strip()
    await websocket.accept()
    if not api_key:
        await websocket.send_json({"type": "error", "message": "YANDEX_API_KEY is not set"})
        await websocket.close(code=1011)
        return

    loop = asyncio.get_running_loop()
    # Browser messages land here; the bridge thread reads them (avoids asyncio deadlocks).
    incoming: queue.Queue = queue.Queue()

    async def pump_ws_to_queue() -> None:
        try:
            while True:
                message = await websocket.receive()
                if message.get("type") == "websocket.disconnect":
                    break
                text = message.get("text")
                data = message.get("bytes")
                if text is not None:
                    incoming.put(("text", text))
                elif data is not None:
                    incoming.put(("bytes", data))
        except Exception as exc:  # noqa: BLE001
            print(f"[stt] websocket receive error: {exc}")
        finally:
            incoming.put(None)

    pump_task = asyncio.create_task(pump_ws_to_queue())

    def send_event(payload: dict) -> None:
        # Always called from worker threads → schedule onto the asyncio loop.
        future = asyncio.run_coroutine_threadsafe(websocket.send_json(payload), loop)
        try:
            future.result(timeout=15)
        except Exception:
            pass

    def receive_loop(on_start, on_stop, on_pcm, should_stop) -> None:
        while not should_stop():
            item = incoming.get()
            if item is None:
                break
            kind, payload = item
            if kind == "text":
                try:
                    parsed = json.loads(payload)
                except Exception:
                    continue
                if parsed.get("type") == "start":
                    rate = int(parsed.get("sampleRate") or 16000)
                    on_start(rate)
                elif parsed.get("type") == "stop":
                    on_stop()
            elif kind == "bytes":
                on_pcm(payload)

    try:
        # Bridge blocks on gRPC — keep it off the asyncio loop.
        await asyncio.to_thread(_bridge_session, api_key, send_event, receive_loop)
    finally:
        pump_task.cancel()
        try:
            await pump_task
        except asyncio.CancelledError:
            pass
