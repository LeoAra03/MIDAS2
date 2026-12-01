import json, random, re, urllib.parse, urllib.request

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36", "Accept": "*/*"}
MIRRORS = ["https://maps.mail.ru/osm/tools/overpass/api/interpreter", "https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://overpass.private.coffee/api/interpreter"]
EMAIL = re.compile(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}")
BAD = ("sentry", "wixpress", "wix.com", ".png", ".jpg", ".jpeg", ".webp", ".svg", ".css", ".js", "example.", "domain.com", "godaddy")
TAGS = {"dentista": ("amenity", "dentist"), "clinica": ("amenity", "clinic"), "contador": ("office", "accountant"), "abogado": ("office", "lawyer"), "inmobiliaria": ("office", "estate_agent")}
AREAS = {"madrid": "40.33,-3.84,40.52,-3.55", "cdmx": "19.30,-99.25,19.50,-99.03", "bogota": "4.56,-74.15,4.78,-74.00", "buenosaires": "-34.68,-58.51,-34.53,-58.33", "santiago": "-33.52,-70.74,-33.36,-70.56", "lima": "-12.15,-77.10,-11.98,-76.92", "montevideo": "-34.94,-56.20,-34.84,-56.10", "cordoba": "-31.45,-64.25,-31.35,-64.13", "rosario": "-33.00,-60.70,-32.90,-60.58", "guadalajara": "20.62,-103.42,20.72,-103.30", "monterrey": "25.62,-100.36,25.78,-100.24", "medellin": "6.19,-75.61,6.31,-75.52", "cali": "3.40,-76.56,3.50,-76.47", "quito": "-0.24,-78.54,-0.15,-78.45", "lapaz": "-16.53,-68.17,-16.47,-68.10", "valparaiso": "-33.06,-71.65,-32.99,-71.58"}

def _get(url, timeout=25, data=None):
    req = urllib.request.Request(url, headers=UA, data=data)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(400000).decode("utf-8", "ignore")

def _ov(query):
    body = urllib.parse.urlencode({"data": query}).encode()
    for m in random.sample(MIRRORS, len(MIRRORS)):
        for _ in range(2):
            try: return json.loads(_get(m, 25, body))
            except Exception: continue
    return {}
def search(vertical, area, limit=120):
    bbox = AREAS.get(area)
    if not bbox: return []
    use = [TAGS[vertical]] if vertical in TAGS else list(TAGS.values())
    parts = "".join('node["%s"="%s"](%s);' % (k, v, bbox) for k, v in use)
    data = _ov("[out:json][timeout:60];(%s);out tags 200;" % parts)
    out, seen = [], set()
    for el in data.get("elements", []):
        t = el.get("tags", {})
        web = (t.get("website") or t.get("contact:website") or "").strip()
        name = t.get("name")
        if not name or not web: continue
        dom = urllib.parse.urlparse(web if web.startswith("http") else "https://" + web).netloc.lower().split("@")[-1].split(":")[0].replace("www.", "")
        if "." not in dom or dom in seen: continue
        seen.add(dom)
        out.append({"name": name, "domain": dom, "website": web, "city": area, "vertical": vertical, "country": "", "email": None})
        if len(out) >= limit: break
    return out

def _mx(dom):
    try:
        r = json.loads(_get("https://dns.google" % dom, 8))
        return any(a.get("type") == 15 for a in r.get("Answer", []))
    except Exception: return True

def emails_from(web):
    if not web: return None
    base = (web if web.startswith("http") else "https://" + web).rstrip("/")
    for path in ("", "/contacto", "/contact", "/contact-us", "/nosotros"):
        try: html = _get(base + path)
        except Exception: continue
        found = [e.lower() for e in EMAIL.findall(html) if not any(b in e.lower() for b in BAD)]
        if found: return found[0]
    dom = urllib.parse.urlparse(base).netloc.lower().replace("www.", "")
    return ("info@" + dom) if (dom and "." in dom and _mx(dom)) else None
