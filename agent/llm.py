import urllib.request
import os
"""LLM con cadena de respaldos OpenAI-compatibles; degrada a plantilla."""
import json, os, random, time, urllib.request
TIMEOUT=int(os.environ.get("LLM_TIMEOUT","12"))
MAX_TRY=int(os.environ.get("LLM_MAX_TRY","1"))
COOL=int(os.environ.get("LLM_COOLDOWN","900"))
DEF=("https://text.pollinations.ai/openai|openai-fast|,"
"https://g4f.space/api/groq|openai/gpt-oss-120b|,"
"https://g4f.space/api/auto|auto|,"
"https://g4f.space/api/gemini|models/gemini-3.5-flash-lite|,"
"https://api.airforce/v1|gpt-oss-20b|")
def _load():
    out=[]
    for it in os.environ.get("LLM_CHAIN",DEF).split(","):
        if not it.strip(): continue
        p=(it.split("|")+["",""])[:3]
        out.append((p[0].rstrip("/"),p[1] or "auto",p[2]))
    k=os.environ.get("LLM_API_KEY","").strip(); b=os.environ.get("LLM_BASE_URL","").strip()
    if k and b: out.insert(0,(b.rstrip("/"),os.environ.get("LLM_MODEL","auto"),k))
    return out
CADENA=_load(); _bad={}
def enabled(): return bool(CADENA)
def _alive(b): return _bad.get(b,0)<time.time()


def _call(b,m,k,msgs,mt,t):
    if b == "gemini":
        body = {"contents": [{"role": "user" if x["role"] == "user" else "model",
                              "parts": [{"text": x["content"]}]} for x in msgs]}
        if mt:
            body["generationConfig"] = {"maxOutputTokens": mt}
        for mm in [m, os.environ.get("GEMINI_FALLBACK", "gemini-3.5-flash-lite")]:
            try:
                r = req.post(f"{URL[b]}/models/{mm}:generateContent", json=body,
                             headers={"x-goog-api-key": k}, timeout=t)
                if r.status_code == 200:
                    return (r.json()["candidates"][0]["content"]["parts"][0]["text"] or "").strip()
            except Exception:
                pass
        return ""

    body={"model":m,"messages":msgs,"temperature":t,"max_tokens":mt}
    if "gpt-oss" in m: body["reasoning_effort"]="low"
    h={"Content-Type":"application/json","User-Agent":"MIDAS-Agent/1.0"}
    if k: h["Authorization"]="Bearer "+k
    r=urllib.request.Request(b+"/chat/completions",data=json.dumps(body).encode(),headers=h)
    with urllib.request.urlopen(r,timeout=TIMEOUT) as x: d=json.load(x)
    return (d["choices"][0]["message"].get("content") or "").strip()
def chat(msgs,max_tokens=900,temperature=0.6):
    v=[p for p in CADENA if _alive(p[0])]
    if not v: return ""
    random.shuffle(v)
    for b,m,k in v[:MAX_TRY]:
        try:
            t=_call(b,m,k,msgs,max_tokens,temperature)
            if t: return t
            _bad[b]=time.time()+COOL
        except Exception: _bad[b]=time.time()+COOL
    return ""
def _cut(t,a,b):
    i,j=t.find(a),t.rfind(b)
    if i<0 or j<i: return None
    try: return json.loads(t[i:j+1])
    except Exception: return None
def json_obj(t): return _cut(t,"{","}") if t else None
def json_list(t):
    v=_cut(t,"[","]") if t else None
    return v if isinstance(v,list) else None


for _n, _d in (("KEY", {}), ("URL", {}), ("MODEL", {}), ("ORDER", [])):
    if _n not in globals():
        globals()[_n] = _d
KEY.setdefault("gemini", os.environ.get("GEMINI_KEY", ""))
URL.setdefault("gemini", "https://generativelanguage.googleapis.com/v1beta")
MODEL.setdefault("gemini", os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite"))
if "gemini" not in ORDER:
    ORDER.insert(0, "gemini")


_real_chat = chat
def chat(msgs, mt=15, *a, **kw):
    gk = os.environ.get("GEMINI_KEY", "")
    if gk:
        try:
            txt = msgs[-1]["content"] if isinstance(msgs, list) else str(msgs)
            body = json.dumps({"contents": [{"role": "user", "parts": [{"text": txt}]}]}).encode()
            mod = os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite")
            u = f"https://generativelanguage.googleapis.com/v1beta/models/{mod}:generateContent?key={gk}"
            req = urllib.request.Request(u, data=body, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=mt) as r:
                d = json.loads(r.read().decode())
            out = d["candidates"][0]["content"]["parts"][0]["text"].strip()
            if out:
                return out
        except Exception:
            pass
    return _real_chat(msgs, mt, *a, **kw)
