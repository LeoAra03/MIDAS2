import json
import re
import urllib.parse
import urllib.request

UA = {"User-Agent": "Mozilla/5.0 (compatible; MIDAS-Agent/1.0)"}
OV = "https://overpass-api.de/api/interpreter"
EMAIL = re.compile(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}")
BAD = ("sentry", "wixpress", "wix.com", ".png", ".jpg", ".jpeg", ".webp", ".svg", "example.", "domain.com", "godaddy")
TAGS = {"dentista": ("amenity", "dentist"), "clinica": ("amenity", "clinic"),
        "contador": ("office", "accountant"), "abogado": ("office", "lawyer"),
        "inmobiliaria": ("office", "estate_agent")}
AREAS = {"madrid": "40.33,-3.84,40.52,-3.55", "cdmx": "19.30,-99.25,19.50,-99.03",
         "bogota": "4.56,-74.15,4.78,-74.00", "buenosaires": "-34.68,-58.51,-34.53,-58.33",
         "santiago": "-33.52,-70.74,-33.36,-70.56", "lima": "-12.15,-77.10,-11.98,-76.92"}

def _get(url, timeout=8):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(160000).decode("utf-8", "ignore")

def search(vertical, area, limit=40):
    tag = TAGS.get(vertical)
    bbox = AREAS.get(area)
    if not tag or not bbox:
        return []
    query = f'[out:json][timeout:40];node["{tag[0]}"="{tag[1]}"]({bbox});out tags 80;'
    try:
        data = json.loads(_get(OV + "?data=" + urllib.parse.quote(query), 50))
    except Exception:
        return []
    out = []
    for el in data.get("elements", [])[:limit]:
        t = el.get("tags", {})
        web = t.get("website") or t.get("contact:website") or ""
        name = t.get("name")
        if not name or not web:
            continue
        dom = urllib.parse.urlparse(web if web.startswith("http") else "https://" + web).netloc.lower()
        if not dom or "." not in dom:
            continue
        out.append({"name": name, "domain": dom, "website": web, "city": area,
                    "vertical": vertical, "country": "", "email": None})
    return out

def emails_from(web):
    base = web if web.startswith("http") else "https://" + web
    for path in ("", "/contacto", "/contact", "/contact-us"):
        try:
            html = _get(base.rstrip("/") + path)
        except Exception:
            continue
        found = [e.lower() for e in EMAIL.findall(html)
                 if not any(b in e.lower() for b in BAD)]
        if found:
            return found[0]
    return None
