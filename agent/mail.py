"""Envío transaccional/prospección vía Brevo API o SMTP, con baja firmada RFC 8058."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import smtplib
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from email.message import EmailMessage
from email.utils import formataddr

HOST = os.environ.get("SMTP_HOST", "")
PORT = int(os.environ.get("SMTP_PORT", "587"))
USER = os.environ.get("SMTP_USER", "")
PASS = os.environ.get("SMTP_PASS", "")
FROM = (os.environ.get("SENDER_EMAIL", "") or USER).strip()
NAME = os.environ.get("SENDER_NAME", "MIDAS Technologies")
SITE = (os.environ.get("SITE_URL") or os.environ.get("PUBLIC_BASE_URL") or "https://midas-tech.duckdns.org").rstrip("/")
REPLY_TO = os.environ.get("REPLY_TO", "").strip()
BREVO = os.environ.get("BREVO_API_KEY", "").strip()


def _signing_secret() -> bytes:
    return (os.environ.get("DOWNLOAD_SIGNING_SECRET") or "local-only-filekit-download-secret-change-this").encode()


def unsubscribe_signature(email: str) -> str:
    """Idéntico a server/payments.ts unsubscribeSignature (HMAC-SHA256 base64url sin padding)."""
    digest = hmac.new(_signing_secret(), f"midas-unsub:{email.strip().lower()}".encode(), hashlib.sha256).digest()
    import base64

    return base64.urlsafe_b64encode(digest).decode().rstrip("=")


def unsubscribe_url(email: str) -> str:
    em = email.strip().lower()
    qs = urllib.parse.urlencode({"e": em, "s": unsubscribe_signature(em)})
    return f"{SITE}/v1/unsubscribe?{qs}"


def ready() -> bool:
    return bool(FROM) and bool(BREVO or (HOST and USER and PASS))


def config_status() -> dict[str, object]:
    return {
        "ready": ready(),
        "from_configured": bool(FROM),
        "brevo_api": bool(BREVO),
        "smtp": bool(HOST and USER and PASS),
        "site": SITE,
    }


def live_check(timeout: float = 4.0) -> dict[str, object]:
    """Verifica contra Brevo que la API key autentica de verdad (sin devolver datos de la cuenta)."""
    if not BREVO:
        return {"ok": bool(HOST and USER and PASS), "channel": "smtp" if (HOST and USER and PASS) else "none", "verified": False}
    req = urllib.request.Request(
        "https://api.brevo.com/v3/account",
        headers={"api-key": BREVO, "Accept": "application/json", "User-Agent": "MIDAS-Agent/2.0"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return {"ok": 200 <= res.status < 300, "channel": "brevo", "verified": True, "http": res.status}
    except urllib.error.HTTPError as exc:
        return {"ok": False, "channel": "brevo", "verified": True, "http": exc.code}
    except Exception as exc:
        return {"ok": False, "channel": "brevo", "verified": False, "error": type(exc).__name__}


def _headers_for(to: str, variant: str = "") -> dict[str, str]:
    unsub = unsubscribe_url(to)
    headers = {
        "List-Unsubscribe": f"<{unsub}>, <mailto:{FROM}?subject=BAJA>",
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    }
    if REPLY_TO:
        headers["Reply-To"] = REPLY_TO
    if variant:
        headers["X-MIDAS-Variant"] = variant
    return headers


def _api(to: str, subject: str, body: str, variant: str = "") -> tuple[bool, str]:
    payload = {
        "sender": {"name": NAME, "email": FROM},
        "to": [{"email": to}],
        "subject": subject,
        "textContent": body,
        "headers": _headers_for(to, variant),
        "tags": ["midas-outreach", f"variant-{variant or 'na'}"],
    }
    if REPLY_TO:
        payload["replyTo"] = {"email": REPLY_TO}
    req = urllib.request.Request(
        "https://api.brevo.com/v3/smtp/email",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "Accept": "application/json", "api-key": BREVO, "User-Agent": "MIDAS-Agent/2.0"},
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as res:
            return (200 <= res.status < 300), ""
    except urllib.error.HTTPError as exc:
        try:
            detail = exc.read(200).decode("utf-8", "replace")
        except Exception:
            detail = ""
        return False, f"brevo HTTP {exc.code}: {detail}"[:200]
    except Exception as exc:
        return False, f"brevo {type(exc).__name__}"[:160]


def _smtp(to: str, subject: str, body: str, variant: str = "") -> tuple[bool, str]:
    msg = EmailMessage()
    msg["From"] = formataddr((NAME, FROM))
    msg["To"] = to
    msg["Subject"] = subject
    msg["Message-ID"] = f"<{int(time.time() * 1000)}.{os.getpid()}@midas-tech.duckdns.org>"
    for k, v in _headers_for(to, variant).items():
        msg[k] = v
    msg.set_content(body)
    err = ""
    for attempt in range(2):
        try:
            with smtplib.SMTP(HOST, PORT, timeout=10) as s:
                s.ehlo()
                s.starttls(context=ssl.create_default_context())
                s.ehlo()
                s.login(USER, PASS)
                s.send_message(msg)
            return True, ""
        except smtplib.SMTPAuthenticationError as exc:
            return False, f"smtp auth: {exc.smtp_code}"[:160]
        except Exception as exc:
            err = f"{type(exc).__name__}: {exc}"[:160]
            if attempt == 0:
                time.sleep(1)
    return False, err


def send(to: str, subject: str, body: str, variant: str = "") -> tuple[bool, str]:
    to = str(to).strip().lower()
    subject = " ".join(str(subject).split())[:140]
    if "@" not in to or not FROM:
        return False, "destinatario o remitente inválido"
    if BREVO:
        ok, err = _api(to, subject, body, variant)
        # SMTP sólo es respaldo cuando Brevo no está configurado; no ocultar sus errores.
        if ok:
            return True, "via=brevo"
        if HOST and USER and PASS:
            http_code: int | None = None
            if "brevo HTTP " in err:
                try:
                    http_code = int(err.split("brevo HTTP ", 1)[1].split(":", 1)[0].strip())
                except (TypeError, ValueError):
                    http_code = None
            transient = http_code is not None and 500 <= http_code < 600
            network_error = http_code is None and err.startswith("brevo ")
            if transient or network_error:
                smtp_ok, smtp_err = _smtp(to, subject, body, variant)
                return (True, "via=smtp") if smtp_ok else (False, smtp_err)
        return False, err
    if HOST and USER and PASS:
        ok, err = _smtp(to, subject, body, variant)
        return (True, "via=smtp") if ok else (False, err)
    return False, "sin BREVO_API_KEY ni SMTP configurados"
