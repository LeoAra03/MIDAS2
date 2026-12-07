"""Envío transaccional/prospección vía SMTP IPv4 acotado con fallback HTTPS Brevo y baja RFC 8058."""

from __future__ import annotations

import hashlib
import hmac
import html
import json
import os
import smtplib
import socket
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from email.message import EmailMessage
from email.utils import formataddr

HOST = os.environ.get("SMTP_HOST", "").strip()
PORT = int(os.environ.get("SMTP_PORT", "587"))
USER = os.environ.get("SMTP_USER", "")
PASS = os.environ.get("SMTP_PASS", "")
SMTP_TIMEOUT = float(os.environ.get("SMTP_TIMEOUT", "6"))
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


def smtp_configured() -> bool:
    return bool(HOST and USER and PASS)


def ready() -> bool:
    return bool(FROM) and bool(BREVO or smtp_configured())


def config_status() -> dict[str, object]:
    return {
        "ready": ready(),
        "from_configured": bool(FROM),
        "brevo_api": bool(BREVO),
        "smtp": smtp_configured(),
        "smtp_family": "ipv4",
        "site": SITE,
    }


def live_check(timeout: float = 4.0) -> dict[str, object]:
    """Verifica contra Brevo que la API key autentica de verdad (sin devolver datos de la cuenta)."""
    if not BREVO:
        return {"ok": smtp_configured(), "channel": "smtp" if smtp_configured() else "none", "verified": False}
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


def resolve_ipv4(host: str, port: int) -> list[tuple[int, int, int, str, tuple[str, int]]]:
    """Sólo AF_INET: en el VPS sin ruta IPv6, getaddrinfo mixto termina propagando ENETUNREACH de la cola."""
    return socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM)


def _connect_v4(
    host: str,
    port: int,
    timeout: float = SMTP_TIMEOUT,
    source_address: tuple[str, int] | None = None,
) -> socket.socket:
    """Conecta por IPv4 dentro de un presupuesto total `timeout` (sin reintentos IPv6)."""
    budget = max(0.5, float(timeout))
    deadline = time.monotonic() + budget
    infos = resolve_ipv4(host, port)
    if not infos:
        raise OSError(f"sin dirección IPv4 para {host}")
    last: OSError | None = None
    for af, kind, proto, _, addr in infos:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        sock = socket.socket(af, kind, proto)
        try:
            sock.settimeout(remaining)
            if source_address:
                sock.bind(source_address)
            sock.connect(addr)
            return sock
        except OSError as exc:
            sock.close()
            last = exc
    raise (last or TimeoutError(f"timeout IPv4 hacia {host}:{port}"))


def _socket_timeout(candidate: object) -> float:
    return float(candidate) if isinstance(candidate, (int, float)) else SMTP_TIMEOUT


class _IPv4SMTP(smtplib.SMTP):
    """Conecta sólo por IPv4 manteniendo `_host` con el dominio para EHLO y SNI/certificado TLS."""

    def _get_socket(self, host: str, port: int, timeout: object) -> socket.socket:  # type: ignore[override]
        return _connect_v4(host, port, _socket_timeout(timeout), self.source_address)


class _IPv4SMTPSSL(smtplib.SMTP_SSL):
    """Variante TLS implícita (puerto 465) también fijada a IPv4 con SNI del dominio."""

    def _get_socket(self, host: str, port: int, timeout: object) -> socket.socket:  # type: ignore[override]
        raw = _connect_v4(host, port, _socket_timeout(timeout), self.source_address)
        try:
            return self.context.wrap_socket(raw, server_hostname=self._host)
        except Exception:
            raw.close()
            raise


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


def _html_content(body: str) -> str:
    """Alternativa HTML mínima y escapada del cuerpo plano (sin inyección de marcado)."""
    return f'<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;white-space:pre-wrap">{html.escape(body)}</div>'


def _api(to: str, subject: str, body: str, variant: str = "") -> tuple[bool, str]:
    payload = {
        "sender": {"name": NAME, "email": FROM},
        "to": [{"email": to}],
        "subject": subject,
        "htmlContent": _html_content(body),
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
    """Un intento SMTP por IPv4 con timeout 6 s.

    Propaga OSError, TimeoutError y SMTPAuthenticationError para que `send_detailed`
    decida fallback HTTPS o relance el error original cuando no hay BREVO_API_KEY.
    """
    msg = EmailMessage()
    msg["From"] = formataddr((NAME, FROM))
    msg["To"] = to
    msg["Subject"] = subject
    msg["Message-ID"] = f"<{int(time.time() * 1000)}.{os.getpid()}@midas-tech.duckdns.org>"
    for k, v in _headers_for(to, variant).items():
        msg[k] = v
    msg.set_content(body)

    s: smtplib.SMTP | None = None
    accepted = False
    try:
        if PORT == 465:
            s = _IPv4SMTPSSL(HOST, PORT, timeout=SMTP_TIMEOUT, context=ssl.create_default_context())
            s.login(USER, PASS)
        else:
            s = _IPv4SMTP(HOST, PORT, timeout=SMTP_TIMEOUT)
            s.ehlo()
            s.starttls(context=ssl.create_default_context())
            s.ehlo()
            s.login(USER, PASS)
        s.send_message(msg)
        accepted = True
        return True, ""
    except smtplib.SMTPAuthenticationError:
        # SMTPException hereda de OSError en Python 3: se ordena antes que los demás SMTPException.
        if accepted:
            return True, ""
        raise
    except smtplib.SMTPException as exc:
        if accepted:
            return True, ""
        return False, f"{type(exc).__name__}: {exc}"[:160]
    except OSError:
        # Si DATA ya fue aceptado, un corte posterior en QUIT no debe provocar reenvío duplicado.
        if accepted:
            return True, ""
        raise
    finally:
        if s is not None:
            try:
                s.quit()
            except (OSError, smtplib.SMTPException):
                pass
            finally:
                s.close()


def send_detailed(to: str, subject: str, body: str, variant: str = "") -> tuple[bool, str, str]:
    """Devuelve `(ok, detalle, canal)` con canal `'smtp'`, `'brevo'` o `''` si no hubo intento.

    Orden: SMTP IPv4 (6 s) cuando está configurado; ante OSError, TimeoutError o
    SMTPAuthenticationError cae a Brevo HTTPS si hay BREVO_API_KEY, o relanza la excepción
    original si no la hay. Errores de destinatario/contenido SMTP no disparan fallback.
    """
    to = str(to).strip().lower()
    subject = " ".join(str(subject).split())[:140]
    if "@" not in to or not FROM:
        return False, "destinatario o remitente inválido", ""
    if smtp_configured():
        try:
            ok, err = _smtp(to, subject, body, variant)
        except smtplib.SMTPException as exc:
            if not isinstance(exc, smtplib.SMTPAuthenticationError):
                return False, f"via=smtp {type(exc).__name__}: {exc}"[:200], "smtp"
            if not BREVO:
                raise
            ok_b, err_b = _api(to, subject, body, variant)
            if ok_b:
                return True, "", "brevo"
            return False, f"{err_b} (smtp: {type(exc).__name__}: {exc})"[:200], "brevo"
        except OSError as exc:
            original = f"{type(exc).__name__}: {exc}"
            if not BREVO:
                raise
            ok_b, err_b = _api(to, subject, body, variant)
            if ok_b:
                return True, "", "brevo"
            return False, f"{err_b} (smtp: {original})"[:200], "brevo"
        if ok:
            return True, "", "smtp"
        return False, f"via=smtp {err}"[:200], "smtp"
    if BREVO:
        ok, err = _api(to, subject, body, variant)
        return (True, "", "brevo") if ok else (False, err[:200], "brevo")
    return False, "sin BREVO_API_KEY ni SMTP configurados", ""


def send(to: str, subject: str, body: str, variant: str = "") -> tuple[bool, str]:
    """Compatibilidad `(ok, detalle)`: en éxito `detalle='via=<canal>'`; en fallo lleva `via=<canal>`.

    Sin BREVO_API_KEY propaga el OSError/TimeoutError/SMTPAuthenticationError original de SMTP.
    """
    ok, detail, channel = send_detailed(to, subject, body, variant)
    if ok:
        return True, f"via={channel}"
    if detail and channel and not detail.startswith("via="):
        detail = f"via={channel} {detail}"[:200]
    return False, detail
