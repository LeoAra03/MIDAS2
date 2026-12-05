"""Cliente LLM de MIDAS: Gemini oficial primero, respaldo entre modelos vigentes y autodescubrimiento.

No envía datos de prospectos a proxies keyless de terceros salvo que el operador
configure explícitamente LLM_BASE_URL + LLM_API_KEY.
"""

from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

TIMEOUT = float(os.environ.get("LLM_TIMEOUT", "12"))
MAX_TRY = max(1, int(os.environ.get("LLM_MAX_TRY", "1")))
COOLDOWN = int(os.environ.get("LLM_COOLDOWN", "300"))
GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta"
# Sin IDs fijos inventados: cuando GEMINI_MODEL/GEMINI_FALLBACK están vacíos se autodescubren vía /v1beta/models.
DEFAULT_FALLBACKS: list[str] = []

_bad_until: dict[str, float] = {}
_discovered: list[str] = []
_discovered_at = 0.0
last_model = ""
last_error = ""
_disabled_key = ""


def gemini_key() -> str:
    return (os.environ.get("GEMINI_API_KEY") or os.environ.get("GEMINI_KEY") or "").strip()


def model_chain() -> list[str]:
    global _disabled_key
    key = gemini_key()
    if _disabled_key and _disabled_key != key:
        _disabled_key = ""
    primary = (os.environ.get("GEMINI_MODEL") or "").strip()
    raw_fb = os.environ.get("GEMINI_FALLBACK")
    fb_list = [m.strip() for m in raw_fb.split(",") if m.strip()] if raw_fb and raw_fb.strip() else list(DEFAULT_FALLBACKS)
    if not primary and not _discovered:
        discover_models()
    ordered = [primary, *fb_list, *_discovered]
    out: list[str] = []
    for m in ordered:
        m = m.removeprefix("models/")
        if m and m not in out:
            out.append(m)
    return out


def enabled() -> bool:
    return bool((gemini_key() and gemini_key() != _disabled_key) or (os.environ.get("LLM_BASE_URL") and os.environ.get("LLM_API_KEY")))


def _request(url: str, *, headers: dict[str, str], payload: dict[str, Any] | None = None, timeout: float = TIMEOUT) -> dict[str, Any]:
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, data=data, headers={"User-Agent": "MIDAS-Agent/2.0", **headers}, method="POST" if data else "GET")
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return json.loads(res.read().decode("utf-8", "replace"))


def _rank_discovered(name: str) -> tuple[int, int, int, int, str]:
    short = name.removeprefix("models/")
    m = re.match(r"^gemini-(\d+)(?:\.(\d+))?", short)
    major = int(m.group(1)) if m else 0
    minor = int(m.group(2)) if m and m.group(2) else 0
    preview_penalty = 1 if ("preview" in short or "exp" in short) else 0
    flash_penalty = 0 if "flash" in short else 1
    lite_penalty = 1 if "lite" in short else 0
    return (preview_penalty, flash_penalty, -major, -minor, f"{lite_penalty}:{short}")


def discover_models(force: bool = False) -> list[str]:
    """Consulta /v1beta/models con la clave para recuperarse sola si un modelo se retira (404)."""
    global _discovered, _discovered_at
    key = gemini_key()
    if not key:
        return []
    if not force and _discovered_at and time.time() - _discovered_at < 3600:
        return _discovered
    try:
        url = f"{GEMINI_BASE}/models?{urllib.parse.urlencode({'pageSize': 100})}"
        data = _request(url, headers={"x-goog-api-key": key}, timeout=min(TIMEOUT, 6))
        names = [
            str(m.get("name", ""))
            for m in data.get("models", [])
            if "generateContent" in (m.get("supportedGenerationMethods") or [])
            and "gemini-" in str(m.get("name", ""))
            and not any(x in str(m.get("name", "")).lower() for x in ("embedding", "imagen", "image", "tts", "audio", "robotics"))
        ]
        names.sort(key=_rank_discovered)
        _discovered = [n.removeprefix("models/") for n in names][:6]
        _discovered_at = time.time()
    except Exception:
        _discovered_at = time.time() if _discovered else 0.0
    return _discovered


def _to_gemini_payload(msgs: list[dict[str, str]], max_tokens: int, temperature: float, json_mode: bool) -> dict[str, Any]:
    system_parts: list[str] = []
    contents: list[dict[str, Any]] = []
    for msg in msgs:
        role = str(msg.get("role", "user"))
        text = str(msg.get("content", "")).strip()
        if not text:
            continue
        if role == "system":
            system_parts.append(text)
            continue
        g_role = "model" if role in ("assistant", "model") else "user"
        if contents and contents[-1]["role"] == g_role:
            contents[-1]["parts"].append({"text": text})
        else:
            contents.append({"role": g_role, "parts": [{"text": text}]})
    if not contents:
        contents = [{"role": "user", "parts": [{"text": "Responde de forma breve."}]}]
    if contents[0]["role"] != "user":
        contents.insert(0, {"role": "user", "parts": [{"text": "Continúa."}]})

    gen_cfg: dict[str, Any] = {"maxOutputTokens": max(32, int(max_tokens)), "temperature": float(temperature)}
    if json_mode:
        gen_cfg["responseMimeType"] = "application/json"
    payload: dict[str, Any] = {"contents": contents, "generationConfig": gen_cfg}
    if system_parts:
        payload["systemInstruction"] = {"parts": [{"text": "\n\n".join(system_parts)}]}
    return payload


def _extract_text(data: dict[str, Any]) -> str:
    candidates = data.get("candidates") or []
    if not candidates:
        return ""
    parts = ((candidates[0].get("content") or {}).get("parts")) or []
    return "".join(str(p.get("text", "")) for p in parts if "text" in p).strip()


def _gemini_once(model: str, msgs: list[dict[str, str]], max_tokens: int, temperature: float, json_mode: bool, timeout: float) -> str:
    global _disabled_key
    key = gemini_key()
    url = f"{GEMINI_BASE}/models/{urllib.parse.quote(model)}:generateContent"
    payload = _to_gemini_payload(msgs, max_tokens, temperature, json_mode)
    try:
        data = _request(url, headers={"x-goog-api-key": key, "Content-Type": "application/json"}, payload=payload, timeout=timeout)
        return _extract_text(data)
    except urllib.error.HTTPError as exc:
        body = ""
        try:
            body = exc.read(400).decode("utf-8", "replace")
        except Exception:
            pass
        if exc.code == 404:
            discover_models(force=True)
        if exc.code in (400, 401, 403) and "API_KEY_INVALID" in body:
            _disabled_key = key
        raise RuntimeError(f"gemini HTTP {exc.code}: {body[:180]}") from exc


def _openai_compat(msgs: list[dict[str, str]], max_tokens: int, temperature: float, json_mode: bool, timeout: float) -> str:
    base = (os.environ.get("LLM_BASE_URL") or "").strip().rstrip("/")
    key = (os.environ.get("LLM_API_KEY") or "").strip()
    if not base or not key:
        return ""
    model = (os.environ.get("LLM_MODEL") or "").strip() or "auto"
    body: dict[str, Any] = {"model": model, "messages": msgs, "temperature": temperature, "max_tokens": max_tokens}
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    data = _request(
        f"{base}/chat/completions",
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        payload=body,
        timeout=timeout,
    )
    return str(((data.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()


def chat(
    msgs: list[dict[str, str]],
    max_tokens: int = 700,
    temperature: float = 0.5,
    *,
    json_mode: bool = False,
    timeout: float | None = None,
) -> str:
    """Devuelve texto del primer modelo sano; registra last_model y last_error para observabilidad."""
    global last_model, last_error
    last_error = ""
    budget = float(timeout if timeout is not None else TIMEOUT)
    key = gemini_key()
    now = time.time()
    if key and key != _disabled_key:
        models = [m for m in model_chain() if _bad_until.get(m, 0) <= now]
        if not models:
            models = model_chain()[:1]
        for model in models:
            for _attempt in range(MAX_TRY):
                try:
                    txt = _gemini_once(model, msgs, max_tokens, temperature, json_mode, budget)
                    if txt:
                        last_model = f"gemini:{model}"
                        return txt
                    last_error = f"gemini:{model} respuesta vacía (posible filtro de seguridad)"
                    break
                except Exception as exc:
                    last_error = str(exc)[:200]
                    if "HTTP 400" in last_error or "HTTP 401" in last_error or "HTTP 403" in last_error:
                        _bad_until[model] = time.time() + 60
                        break
                    _bad_until[model] = time.time() + (COOLDOWN if "429" in last_error else 30)
            if _disabled_key:
                break

    if os.environ.get("LLM_BASE_URL") and os.environ.get("LLM_API_KEY"):
        try:
            txt = _openai_compat(msgs, max_tokens, temperature, json_mode, budget)
            if txt:
                last_model = f"openai:{os.environ.get('LLM_MODEL', 'auto')}"
                return txt
        except Exception as exc:
            last_error = str(exc)[:200]
    return ""


def _cut(text: str, open_ch: str, close_ch: str) -> Any:
    if not text:
        return None
    clean = text.strip()
    if clean.startswith("```"):
        clean = clean.strip("`")
        if clean.lower().startswith("json"):
            clean = clean[4:].strip()
    i, j = clean.find(open_ch), clean.rfind(close_ch)
    if i < 0 or j < i:
        return None
    try:
        return json.loads(clean[i : j + 1])
    except (ValueError, TypeError):
        return None


def json_obj(text: str) -> dict[str, Any] | None:
    val = _cut(text, "{", "}")
    return val if isinstance(val, dict) else None


def json_list(text: str) -> list[Any] | None:
    val = _cut(text, "[", "]")
    if val is None:
        obj = json_obj(text)
        if isinstance(obj, dict):
            for v in obj.values():
                if isinstance(v, list):
                    return v
        return None
    return val if isinstance(val, list) else None


def healthcheck(timeout: float = 5.0) -> dict[str, Any]:
    key = gemini_key()
    if not key:
        return {"ok": False, "configured": False, "error": "GEMINI_API_KEY no configurada"}
    if key == _disabled_key:
        return {"ok": False, "configured": True, "error": "clave rechazada por Google (API_KEY_INVALID)"}
    model = model_chain()[0]
    t0 = time.time()
    try:
        url = f"{GEMINI_BASE}/models/{urllib.parse.quote(model)}"
        _request(url, headers={"x-goog-api-key": key}, timeout=timeout)
        return {"ok": True, "configured": True, "model": model, "ms": int((time.time() - t0) * 1000)}
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            found = discover_models(force=True)
            if found:
                return {"ok": True, "configured": True, "model": found[0], "note": f"{model} no disponible; usando {found[0]}"}
        return {"ok": False, "configured": True, "model": model, "error": f"HTTP {exc.code}"}
    except Exception as exc:
        return {"ok": False, "configured": True, "model": model, "error": type(exc).__name__}
