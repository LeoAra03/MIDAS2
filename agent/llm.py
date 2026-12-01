import json
import os
import urllib.request

BASE = os.environ.get("LLM_BASE_URL", "https://api.venice.ai/api/v1").rstrip("/")
KEY = os.environ.get("LLM_API_KEY", "").strip()
MODEL = os.environ.get("LLM_MODEL", "venice-uncensored")

def enabled():
    return bool(KEY)

def chat(messages, max_tokens=700, temperature=0.6):
    if not KEY:
        return ""
    body = {"model": MODEL, "messages": messages, "temperature": temperature, "max_tokens": max_tokens}
    req = urllib.request.Request(BASE + "/chat/completions", data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + KEY})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.load(r)["choices"][0]["message"].get("content") or ""
    except Exception:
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
