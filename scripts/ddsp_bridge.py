#!/usr/bin/env python3
"""ECHO · DDSP VST bridge (local helper).

Bridges the ECHO web app to Magenta's DDSP-VST Audio Unit on macOS.

Why a local bridge? Browsers cannot host native VST/AU plugins. This tiny
loopback-only HTTP service receives a captured WAV from the open ECHO tab,
renders it through "DDSP Effect" in real time (see ddsp-host.swift for why
real-time matters), and streams the transformed WAV back for download.

Usage:
    python3 scripts/ddsp_bridge.py            # http://127.0.0.1:8721
    python3 scripts/ddsp_bridge.py --port 9000

Requirements:
    - macOS with Xcode Command Line Tools (swiftc)
    - Magenta DDSP-VST installed (Audio Unit "DDSP Effect" in
      ~/Library/Audio/Plug-Ins/Components or /Library/Audio/Plug-Ins/Components)
    - Python 3.9+ (stdlib only)
"""

from __future__ import annotations

import argparse
import base64
import binascii
import json
import os
import plistlib
import re
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SERVICE_NAME = "echo-ddsp-bridge"
SERVICE_VERSION = "1.1.0"

ROOT = Path(__file__).resolve().parent
HELPER_SOURCE = ROOT / "ddsp-host.swift"
HELPER_BIN = ROOT / "bin" / "ddsp-host"

ALLOWED_PARAMS = {
    "reverb_wet",
    "output_gain",
    "noise",
    "reverb_size",
    "input_pitch",
    "input_gain",
    "pitch_shift",
    "reverb_damp",
    "harmonics",
    "attack",
    "decay",
    "sustain",
    "release",
}
MAX_BODY_BYTES = 80 * 1024 * 1024  # 80 MB of base64 WAV (~60 MB raw)
MAX_TAIL_SECONDS = 8.0

_render_lock = threading.Lock()
_plugin_cache: dict | None = None
_plugin_cache_error: str | None = None


def cors_headers() -> dict[str, str]:
    return {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Private-Network": "true",
        "Access-Control-Max-Age": "600",
        "Cache-Control": "no-store",
    }


def ensure_helper() -> None:
    """Compile the Swift host helper on first run (or when its source changes)."""
    if sys.platform != "darwin":
        raise RuntimeError(
            "The DDSP VST bridge currently supports macOS Audio Units only. "
            "Install Magenta DDSP-VST and run this bridge on macOS."
        )
    needs_build = not HELPER_BIN.exists()
    if not needs_build and HELPER_SOURCE.exists():
        needs_build = HELPER_SOURCE.stat().st_mtime > HELPER_BIN.stat().st_mtime
    if not needs_build:
        return
    if not HELPER_SOURCE.exists():
        raise RuntimeError(f"Helper source not found: {HELPER_SOURCE}")
    HELPER_BIN.parent.mkdir(parents=True, exist_ok=True)
    print(f"[ddsp] Building helper: {HELPER_BIN.name} …", flush=True)
    result = subprocess.run(
        ["swiftc", "-O", str(HELPER_SOURCE), "-o", str(HELPER_BIN)],
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "").strip()
        raise RuntimeError(
            "Could not compile ddsp-host.swift. Is Xcode Command Line Tools installed? "
            f"(xcode-select --install)\n{detail}"
        )


def plugin_info(force: bool = False) -> dict:
    """Return cached `ddsp-host list` output."""
    global _plugin_cache, _plugin_cache_error
    if _plugin_cache is not None and not force:
        return _plugin_cache
    try:
        out = subprocess.run(
            [str(HELPER_BIN), "list"],
            capture_output=True,
            text=True,
            timeout=30,
        )
        if out.returncode != 0:
            raise RuntimeError((out.stderr or out.stdout or "list failed").strip())
        info = json.loads(out.stdout.strip().splitlines()[-1])
        if not info.get("ok"):
            raise RuntimeError(info.get("error", "list failed"))
        _plugin_cache = info
        _plugin_cache_error = None
        return info
    except Exception as exc:  # noqa: BLE001 - surfaced through /health
        _plugin_cache_error = str(exc)
        return {"ok": False, "error": str(exc), "plugin": {"installed": False}, "models": []}


USER_MODELS_DIR = Path.home() / "Documents" / "Magenta" / "DDSP" / "Models"
VST3_DIRS = [
    Path("/Library/Audio/Plug-Ins/VST3"),
    Path.home() / "Library" / "Audio" / "Plug-Ins" / "VST3",
]


def _read_model_timestamp(path: Path) -> str | None:
    """Read `export_time` from a DDSP-VST .tflite model (zip or raw flatbuffer)."""
    try:
        with zipfile.ZipFile(path) as zf:
            for name in zf.namelist():
                if name.endswith("metadata.json"):
                    data = json.loads(zf.read(name).decode("utf-8", "replace"))
                    ts = data.get("export_time")
                    if isinstance(ts, str) and ts.strip():
                        return ts.strip()
    except Exception:  # noqa: BLE001 - fall back to byte scan below
        pass
    try:
        raw = path.read_bytes()
        match = re.search(rb'"export_time"\s*:\s*"([^"]+)"', raw)
        if match:
            return match.group(1).decode("ascii", "replace")
    except Exception:  # noqa: BLE001
        pass
    return None


def scan_user_models() -> list[dict]:
    """Auto-detect user-trained DDSP models dropped into the plugin's Models folder."""
    models: list[dict] = []
    if not USER_MODELS_DIR.is_dir():
        return models
    for path in sorted(USER_MODELS_DIR.glob("*.tflite")):
        if not path.is_file():
            continue
        ts = _read_model_timestamp(path)
        if ts:
            models.append({"name": path.stem, "timestamp": ts, "source": "user"})
    return models


def _vst3_display_name(bundle: Path) -> str:
    plist = bundle / "Contents" / "Info.plist"
    if plist.is_file():
        try:
            with plist.open("rb") as fh:
                info = plistlib.load(fh)
            for key in ("CFBundleDisplayName", "CFBundleName"):
                name = info.get(key)
                if isinstance(name, str) and name.strip():
                    return name.strip()
        except Exception:  # noqa: BLE001
            pass
    return bundle.stem


def scan_vst3() -> list[dict]:
    """Auto-detect installed VST3 bundles in the standard macOS plugin folders."""
    found: list[dict] = []
    seen: set[str] = set()
    for directory in VST3_DIRS:
        if not directory.is_dir():
            continue
        try:
            entries = sorted(directory.iterdir(), key=lambda p: p.name.lower())
        except OSError:
            continue
        for entry in entries:
            if entry.suffix.lower() != ".vst3" or not entry.is_dir():
                continue
            name = _vst3_display_name(entry)
            key = name.lower()
            if key in seen:
                continue
            seen.add(key)
            found.append({
                "name": name,
                "path": str(entry),
                "ddsp": "ddsp" in name.lower() or "ddsp" in entry.stem.lower(),
            })
    return found


def merged_models(info: dict) -> list[dict]:
    models: list[dict] = []
    seen: set[tuple[str, str]] = set()
    for m in info.get("models", []):
        if not isinstance(m, dict) or not m.get("name") or not m.get("timestamp"):
            continue
        key = (m["name"], m["timestamp"])
        if key in seen:
            continue
        seen.add(key)
        models.append({
            "name": m["name"],
            "timestamp": m["timestamp"],
            "source": m.get("source", "embedded"),
        })
    for m in scan_user_models():
        key = (m["name"], m["timestamp"])
        if key in seen:
            continue
        seen.add(key)
        models.append(m)
    return models


def merged_engines(info: dict) -> list[dict]:
    engines = [e for e in info.get("engines", []) if isinstance(e, dict) and e.get("name")]
    if not engines:
        plugin = info.get("plugin") or {}
        if plugin.get("installed"):
            engines.append({
                "name": plugin.get("name", "DDSP Effect"),
                "manufacturer": plugin.get("manufacturer", "Magenta"),
                "version": plugin.get("version", "?"),
                "kind": "effect",
                "ddsp": True,
            })
    return engines


def health_payload() -> dict:
    info = plugin_info()
    helper_error = _plugin_cache_error
    engines = merged_engines(info)
    models = merged_models(info)
    vst3 = scan_vst3()
    au_instruments = [e for e in engines if e.get("kind") == "instrument"]
    au_instrument_names = {a.get("name", "").lower() for a in au_instruments}
    vst3_instruments = [
        v["name"] for v in vst3
        if v["name"].lower() in au_instrument_names or v.get("ddsp")
    ]
    return {
        "ok": bool(info.get("ok")),
        "service": SERVICE_NAME,
        "version": SERVICE_VERSION,
        "platform": "macos" if sys.platform == "darwin" else sys.platform,
        "busy": _render_lock.locked(),
        "plugin": info.get("plugin", {}),
        "models": models,
        "engines": engines,
        "detected": {
            "auInstruments": au_instruments,
            "auInstrumentCount": len(au_instruments),
            "vst3": vst3,
            "vst3Count": len(vst3),
            "vst3Instruments": vst3_instruments,
        },
        "error": helper_error,
    }


def sanitize_render_request(payload: dict, engines: list[dict], models: list[dict]) -> dict:
    engine_in = payload.get("engine") or "DDSP Effect"
    if not isinstance(engine_in, str):
        raise ValueError("engine must be a string")
    engine = next(
        (e for e in engines if str(e.get("name", "")).lower() == engine_in.strip().lower()),
        None,
    )
    if engine is None:
        raise ValueError(f"Unknown engine: {engine_in}")
    engine_name = str(engine["name"])
    kind = engine.get("kind", "effect")
    is_ddsp = bool(engine.get("ddsp"))

    model_name: str | None = None
    model_timestamp: str | None = None
    if is_ddsp:
        model_in = payload.get("model")
        if not isinstance(model_in, str) or not model_in.strip():
            if not models:
                raise ValueError("No DDSP models are available")
            model_name = models[0]["name"]
            model_timestamp = models[0]["timestamp"]
        else:
            model_name = model_in.strip()
            match = next((m for m in models if m["name"].lower() == model_name.lower()), None)
            if match is None:
                raise ValueError(f"Unknown DDSP model: {model_name}")
            model_name = match["name"]
            model_timestamp = match["timestamp"]
        override = payload.get("modelTimestamp")
        if isinstance(override, str) and override.strip():
            model_timestamp = override.strip()
            if not re.fullmatch(r"[A-Za-z0-9:._-]+", model_timestamp):
                raise ValueError("Invalid modelTimestamp")

    params_in = payload.get("params") or {}
    if not isinstance(params_in, dict):
        raise ValueError("params must be an object")
    params: dict[str, float] = {}
    for key, value in params_in.items():
        if key not in ALLOWED_PARAMS:
            raise ValueError(f"Unsupported parameter: {key}")
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"Parameter {key} must be numeric")
        params[key] = max(0.0, min(1.0, float(value)))

    tail_in = payload.get("tail", 1.5)
    if isinstance(tail_in, bool) or not isinstance(tail_in, (int, float)):
        raise ValueError("tail must be numeric")
    tail = max(0.0, min(MAX_TAIL_SECONDS, float(tail_in)))

    wav_bytes: bytes | None = None
    if kind == "effect":
        raw_wav = payload.get("wav")
        if not isinstance(raw_wav, str) or len(raw_wav) < 64:
            raise ValueError("Request is missing a WAV payload")
        if raw_wav.startswith("data:"):
            comma = raw_wav.find(",")
            if comma == -1:
                raise ValueError("Invalid data URL")
            raw_wav = raw_wav[comma + 1 :]
        try:
            wav_bytes = base64.b64decode(raw_wav, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("WAV payload is not valid base64") from exc
        if len(wav_bytes) < 44 or wav_bytes[:4] != b"RIFF" or wav_bytes[8:12] != b"WAVE":
            raise ValueError("Payload is not a RIFF/WAVE file")

    duration: float | None = None
    if kind == "instrument":
        dur_in = payload.get("duration", payload.get("seconds", 5))
        if isinstance(dur_in, bool) or not isinstance(dur_in, (int, float)):
            raise ValueError("duration must be numeric")
        duration = max(1.0, min(120.0, float(dur_in)))

    return {
        "engine": engine_name,
        "kind": kind,
        "is_ddsp": is_ddsp,
        "model_name": model_name,
        "model_timestamp": model_timestamp,
        "params": params,
        "tail": tail,
        "wav_bytes": wav_bytes,
        "duration": duration,
    }


class BridgeHandler(BaseHTTPRequestHandler):
    server_version = "EchoDDSPBridge/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:  # noqa: A003
        stamp = time.strftime("%H:%M:%S")
        sys.stderr.write(f"[ddsp {stamp}] {self.address_string()} {fmt % args}\n")

    def _send(self, status: int, body: bytes, content_type: str, extra: dict[str, str] | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        for key, value in cors_headers().items():
            self.send_header(key, value)
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        try:
            self.wfile.write(body)
        except BrokenPipeError:
            pass

    def _send_json(self, status: int, obj: dict) -> None:
        self._send(status, json.dumps(obj).encode("utf-8"), "application/json; charset=utf-8")

    def do_OPTIONS(self) -> None:  # noqa: N802
        self._send(204, b"", "text/plain")

    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path in ("/", "/health"):
            payload = health_payload()
            if path == "/":
                payload["endpoints"] = {
                    "GET /health": "bridge + plugin status",
                    "POST /render": "render a base64 WAV through DDSP Effect",
                }
            self._send_json(200, payload)
            return
        self._send_json(404, {"ok": False, "error": "Not found"})

    def do_POST(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path != "/render":
            self._send_json(404, {"ok": False, "error": "Not found"})
            return

        length_header = self.headers.get("Content-Length")
        if not length_header:
            self._send_json(411, {"ok": False, "error": "Content-Length required"})
            return
        try:
            length = int(length_header)
        except ValueError:
            self._send_json(400, {"ok": False, "error": "Invalid Content-Length"})
            return
        if length <= 0 or length > MAX_BODY_BYTES:
            self._send_json(413, {"ok": False, "error": "Payload too large"})
            return

        body = self.rfile.read(length)
        try:
            payload = json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(400, {"ok": False, "error": "Body must be JSON"})
            return
        if not isinstance(payload, dict):
            self._send_json(400, {"ok": False, "error": "Body must be a JSON object"})
            return

        info = plugin_info()
        engines = merged_engines(info)
        if not info.get("ok") or not engines:
            self._send_json(503, {
                "ok": False,
                "error": _plugin_cache_error or "No supported VST / Audio Unit plugins detected",
            })
            return
        models = merged_models(info)

        try:
            req = sanitize_render_request(payload, engines, models)
        except ValueError as exc:
            self._send_json(400, {"ok": False, "error": str(exc)})
            return

        if not _render_lock.acquire(blocking=False):
            self._send_json(409, {"ok": False, "error": "A DDSP render is already running"})
            return

        started = time.time()
        try:
            with tempfile.TemporaryDirectory(prefix="echo-ddsp-") as tmp:
                in_path = Path(tmp) / "input.wav"
                out_path = Path(tmp) / "output.wav"
                if req["wav_bytes"] is not None:
                    in_path.write_bytes(req["wav_bytes"])
                cmd = [
                    str(HELPER_BIN),
                    "render",
                    "--out", str(out_path),
                    "--plugin", req["engine"],
                    "--tail", f"{req['tail']:.2f}",
                ]
                if req["kind"] == "instrument":
                    cmd += ["--duration", f"{req['duration']:.2f}"]
                else:
                    cmd += ["--in", str(in_path)]
                if req["model_name"]:
                    cmd += ["--model", req["model_name"]]
                if req["model_timestamp"]:
                    cmd += ["--model-timestamp", req["model_timestamp"]]
                for key, value in sorted(req["params"].items()):
                    cmd += ["--set", f"{key}={value:.6f}"]
                try:
                    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
                except subprocess.TimeoutExpired:
                    self._send_json(504, {"ok": False, "error": "DDSP render timed out"})
                    return
                if proc.returncode != 0:
                    detail = ""
                    for line in reversed((proc.stderr or "").strip().splitlines()):
                        try:
                            parsed = json.loads(line)
                            if parsed.get("error"):
                                detail = parsed["error"]
                                break
                        except json.JSONDecodeError:
                            detail = detail or line.strip()
                    self._send_json(500, {"ok": False, "error": detail or "DDSP render failed"})
                    return
                try:
                    result = json.loads(proc.stdout.strip().splitlines()[-1])
                except (json.JSONDecodeError, IndexError):
                    result = {}
                if not out_path.exists() or out_path.stat().st_size <= 44:
                    self._send_json(500, {"ok": False, "error": "DDSP render produced no audio"})
                    return
                rendered = out_path.read_bytes()
                model_header = str(req["model_name"] or result.get("model", ""))
                self._send(
                    200,
                    rendered,
                    "audio/wav",
                    {
                        "Content-Disposition": 'attachment; filename="echo-ddsp.wav"',
                        "X-ECHO-DDSP-Engine": req["engine"],
                        "X-ECHO-DDSP-Kind": req["kind"],
                        "X-ECHO-DDSP-Model": model_header,
                        "X-ECHO-DDSP-Duration": f"{float(result.get('outputDuration', 0.0)):.3f}",
                        "X-ECHO-DDSP-Input-Duration": f"{float(result.get('inputDuration', 0.0)):.3f}",
                        "X-ECHO-DDSP-Elapsed": f"{time.time() - started:.3f}",
                        "X-ECHO-DDSP-RMS": f"{float(result.get('rms', 0.0)):.5f}",
                        "X-ECHO-DDSP-Peak": f"{float(result.get('peak', 0.0)):.5f}",
                        "X-ECHO-DDSP-Silent": "true" if result.get("silent") else "false",
                        "Access-Control-Expose-Headers": "X-ECHO-DDSP-Engine, X-ECHO-DDSP-Kind, X-ECHO-DDSP-Model, X-ECHO-DDSP-Duration, X-ECHO-DDSP-Input-Duration, X-ECHO-DDSP-Elapsed, X-ECHO-DDSP-RMS, X-ECHO-DDSP-Peak, X-ECHO-DDSP-Silent",
                    },
                )
        finally:
            _render_lock.release()


def main() -> None:
    parser = argparse.ArgumentParser(description="ECHO · DDSP VST bridge")
    parser.add_argument("--host", default="127.0.0.1", help="bind address (loopback only by default)")
    parser.add_argument("--port", type=int, default=8721)
    args = parser.parse_args()

    try:
        ensure_helper()
    except Exception as exc:  # noqa: BLE001
        print(f"[ddsp] Fatal: {exc}", file=sys.stderr)
        sys.exit(1)

    info = plugin_info(force=True)
    if info.get("ok") and info.get("plugin", {}).get("installed"):
        plugin = info["plugin"]
        health = health_payload()
        print(
            f"[ddsp] Found {plugin.get('name')} v{plugin.get('version', '?')} · "
            f"{len(health.get('models', []))} models · "
            f"{len(health.get('engines', []))} engines · "
            f"{health.get('detected', {}).get('auInstrumentCount', 0)} AU instruments · "
            f"{health.get('detected', {}).get('vst3Count', 0)} VST3 bundles",
            flush=True,
        )
    else:
        print(
            "[ddsp] WARNING: DDSP Effect Audio Unit not found. Install Magenta DDSP-VST "
            "and copy DDSP Effect.component to ~/Library/Audio/Plug-Ins/Components.",
            file=sys.stderr,
            flush=True,
        )

    server = ThreadingHTTPServer((args.host, args.port), BridgeHandler)
    server.daemon_threads = True
    print(f"[ddsp] ECHO DDSP bridge listening on http://{args.host}:{args.port}", flush=True)
    print("[ddsp] Open ECHO → Info (?) → DDSP tab. Press Ctrl+C to stop.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[ddsp] Stopped.", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
