"""Descubrimiento de empresas con web pública (OpenStreetMap/Overpass) y extracción prudente de correo."""

from __future__ import annotations

import json
import os
import random
import re
import time
import urllib.parse
import urllib.request
from typing import Any

UA = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36",
    "Accept": "text/html,application/json,*/*",
}
MIRRORS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]
EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}")
BAD_PARTS = (
    "sentry", "wixpress", "wix.com", ".png", ".jpg", ".jpeg", ".webp", ".svg", ".css", ".js",
    "example.", "domain.com", "godaddy", "u003e", "noreply@", "no-reply@", "postmaster@", "abuse@",
    "privacy@", "wordpress", "squarespace", "shopify", "@2x", "@3x",
)
GUESS_INFO = os.environ.get("GUESS_INFO_EMAIL", "0") == "1"
TAGS = {
    "dentista": ("amenity", "dentist"),
    "clinica": ("amenity", "clinic"),
    "contador": ("office", "accountant"),
    "abogado": ("office", "lawyer"),
    "inmobiliaria": ("office", "estate_agent"),
}
AREAS = {
    "madrid": "40.33,-3.84,40.52,-3.55",
    "cdmx": "19.30,-99.25,19.50,-99.03",
    "bogota": "4.56,-74.15,4.78,-74.00",
    "buenosaires": "-34.68,-58.51,-34.53,-58.33",
    "santiago": "-33.52,-70.74,-33.36,-70.56",
    "concepcion": "-36.88,-73.15,-36.74,-72.98",
    "lima": "-12.15,-77.10,-11.98,-76.92",
    "montevideo": "-34.94,-56.20,-34.84,-56.10",
    "cordoba": "-31.45,-64.25,-31.35,-64.13",
    "rosario": "-33.00,-60.70,-32.90,-60.58",
    "guadalajara": "20.62,-103.42,20.72,-103.30",
    "monterrey": "25.62,-100.36,25.78,-100.24",
    "medellin": "6.19,-75.61,6.31,-75.52",
    "cali": "3.40,-76.56,3.50,-76.47",
    "quito": "-0.24,-78.54,-0.15,-78.45",
    "lapaz": "-16.53,-68.17,-16.47,-68.10",
    "valparaiso": "-33.06,-71.65,-32.99,-71.58",
}


def _get(url: str, timeout: float = 10, data: bytes | None = None) -> str:
    req = urllib.request.Request(url, headers=UA, data=data)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(400_000).decode("utf-8", "ignore")


def _ov(query: str, deadline: float | None = None) -> dict[str, Any]:
    body = urllib.parse.urlencode({"data": query}).encode()
    mirrors = random.sample(MIRRORS, len(MIRRORS))
    for m in mirrors:
        if deadline and time.monotonic() >= deadline:
            break
        budget = min(12.0, max(2.0, deadline - time.monotonic())) if deadline else 12.0
        if budget < 2.5:
            break
        try:
            return json.loads(_get(m, budget, body))
        except Exception:
            continue
    return {}


AREA_ALIASES = {
    "ciudaddemexico": "cdmx",
    "mexico": "cdmx",
    "buenosaires": "buenosaires",
    "santiago": "santiago",
    "concepcion": "concepcion",
}


def normalize_area(area: str) -> str:
    key = re.sub(r"[^a-z0-9]", "", (area or "").lower())
    return AREA_ALIASES.get(key, key)


def search(vertical: str, area: str, limit: int = 80, deadline: float | None = None) -> list[dict[str, Any]]:
    bbox = AREAS.get(normalize_area(area))
    if not bbox:
        return []
    v = (vertical or "").strip().lower()
    use = [TAGS[v]] if v in TAGS else [TAGS["contador"], TAGS["abogado"]]
    parts = "".join(f'node["{k}"="{v}"]({bbox});' for k, v in use)
    data = _ov(f"[out:json][timeout:10];({parts});out tags 120;", deadline)
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for el in data.get("elements", []):
        t = el.get("tags", {})
        web = (t.get("website") or t.get("contact:website") or "").strip()
        name = t.get("name")
        if not name or not web:
            continue
        dom = (
            urllib.parse.urlparse(web if web.startswith("http") else "https://" + web)
            .netloc.lower()
            .split("@")[-1]
            .split(":")[0]
            .removeprefix("www.")
        )
        if "." not in dom or dom in seen or any(b in dom for b in ("facebook.com", "instagram.com", "wa.me", "linktr.ee")):
            continue
        seen.add(dom)
        out.append({"name": name, "domain": dom, "website": web, "city": area, "vertical": vertical, "country": "", "email": None})
        if len(out) >= limit:
            break
    return out


def has_mx(dom: str) -> bool | None:
    """True = MX o registro A presente; False = NXDOMAIN; None = no se pudo comprobar."""
    if not dom or "." not in dom:
        return False
    try:
        qs = urllib.parse.urlencode({"name": dom, "type": "MX"})
        r = json.loads(_get(f"https://dns.google/resolve?{qs}", 5))
        if r.get("Status") == 3:
            return False
        answers = r.get("Answer") or []
        return any(a.get("type") in (15, 1, 28) for a in answers) or r.get("Status") == 0
    except Exception:
        return None


def emails_from(web: str, deadline: float | None = None) -> str | None:
    if not web:
        return None
    base = (web if web.startswith("http") else "https://" + web).rstrip("/")
    candidates: list[str] = []
    for path in ("", "/contacto", "/contact", "/contact-us", "/nosotros"):
        if deadline and time.monotonic() >= deadline:
            break
        budget = min(6.0, max(1.5, deadline - time.monotonic())) if deadline else 6.0
        try:
            html = _get(base + path, budget)
        except Exception:
            continue
        found = [e.lower().strip(".,") for e in EMAIL_RE.findall(html)]
        found = [e for e in found if not any(b in e for b in BAD_PARTS)]
        candidates.extend(found)
        if candidates:
            break
    if candidates:
        dom = urllib.parse.urlparse(base).netloc.lower().removeprefix("www.")
        own = [e for e in candidates if e.split("@")[-1] == dom]
        return (own or candidates)[0]
    # Por defecto NO se adivina info@: los rebotes duros hacen que Brevo suspenda la cuenta.
    if GUESS_INFO:
        dom = urllib.parse.urlparse(base).netloc.lower().removeprefix("www.")
        if has_mx(dom):
            return "info@" + dom
    return None
