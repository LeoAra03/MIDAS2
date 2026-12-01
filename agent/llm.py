"""Cliente LLM con cadena de respaldos OpenAI-compatibles. Degrada a plantilla."""
import json
import os
import random
import time
import urllib.request

TIMEOUT = int(os.environ.get("LLM_TIMEOUT", "60"))
COOLDOWN = int(os.environ.get("LLM_COOLDOWN", "900"))
MAX_TRY = int(os.environ.get("LLM_MAX_TRY", "2"))

CADENA_POR_DEFECTO = (
    "https://text.pollinations.ai/openai|openai-fast|,"
    "https://g4f.space/api/groq|openai/gpt-oss-120b|,"
    "https://g4f.space/api/auto|auto|,"
    "https://g4f.space/api/gemini|models/gemini-3.5-flash-lite|,"
    "https://g4f.space/api/pollinations|auto|,"
    "https://api.airforce/v1|gpt-oss-20b|"
)

def _cargar():
    out = []
    for item in os.environ.get("LLM_CHAIN", CADENA_POR_DEFECTO).split(","):
        if not item.strip():
            continue
        p = (item.split("|") + ["", ""])[:3]
        out.append((p[0].rstrip("/"), p[1] or "auto", p[2]))
    if os.environ.get("LLM_API_KEY") and os.environ.get("LLM_BASE_URL"):
        out.insert(0, (os.environ["LLM_BASE_URL"].rstrip("/"),
                       os.environ.get("LLM_MODEL", "auto"), os.environ["LLM_API_KEY"]))
    return out

CADENA = _cargar()
_bad = {}

def enabled():
    return bool(CADENA)

def _vivo(base):
    return _bad.get(base, 0) < time.time()

def _llamar(base, model, key, messages, max_tokens, temperature):
    body = {"model": model, "messages": messages,
            "temperature": temperature, "max_tokens": max_tokens}
    if "gpt-oss" in model:
        body["reasoning_effort"] = "low"
    h = {"Content-Type": "application/json", "User-Agent": "MIDAS-Agent/1.0"}
    if key:
        h["Authorization"] = "Bearer " + key
    req = urllib.request.Request(base + "/chat/completions",
                                 data=json.dumps(body).encode(), headers=h)
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        d = json.load(r)
    return (d["choices"][0]["message"].get("content") or "").strip()

def chat(messages, max_tokens=900, temperature=0.6):
    vivos = [p for p in CADENA if _vivo(p[0])]
    if not vivos:
        return ""
    random.shuffle(vivos)
    for base, model, key in vivos[:MAX_TRY]:
        try:
            texto = _llamar(base, model, key, messages, max_tokens, temperature)
            if texto:
                return texto
        except Exception:
            _bad[base] = time.time() + COOLDOWN
    return ""

def json_obj(text):
    if not text:
        return None
    a, b = text.find("{"), text.rfind("}")
    if a < 0 or b < a:
        return None
    try:
        return json.loads(text[a:b + 1])
    except Exception:
        return None

def json_list(text):
    if not text:
        return None
    a, b = text.find("["), text.rfind("]")
    if a < 0 or b < a:
        return None
    try:
        v = json.loads(text[a:b + 1])
        return v if isinstance(v, list) else None
    except Exception:
        return None
