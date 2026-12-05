"""Panel interno MIDAS OPS (:8080, expuesto en /ops por Caddy) y planificador del agente."""

from __future__ import annotations

import base64
import hashlib
import hmac
import html
import json
import os
import re
import threading
import time
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlparse

import db
import llm
import mail
import prompts

import agent

TOKEN = os.environ.get("OPS_TOKEN", "")
ALLOW_OPEN = os.environ.get("ALLOW_OPEN_OPS", "0") == "1"
RUN_EVERY_MIN = max(15, int(os.environ.get("RUN_EVERY_MIN", "180")))
SECURE_COOKIE = os.environ.get("OPS_INSECURE_COOKIE", "0") != "1"
OPS_PREFIX = os.environ.get("OPS_BASE_PATH", "").rstrip("/")
TXID_RE = re.compile(r"^[0-9a-fA-F]{64}$")

CSS = """body{background:#05070b;color:#e8edf2;font:14px/1.5 -apple-system,Segoe UI,sans-serif;margin:0;padding:24px}
a{color:#f5d76e}h2{margin:0 0 12px}h3{margin:22px 0 8px;color:#f5d76e}
table{width:100%;border-collapse:collapse;margin-top:10px;font-size:13px}
th,td{text-align:left;padding:7px 8px;border-bottom:1px solid #1c2531;vertical-align:top}th{color:#8b98a8;font-weight:600}
.k{display:inline-block;background:#0d141d;border:1px solid #1c2531;border-radius:10px;padding:10px 14px;margin:0 8px 8px 0}
.k b{display:block;font-size:20px;color:#f5d76e}
.btn{background:#f5d76e;color:#0a0d12;border:0;border-radius:8px;padding:8px 14px;font-weight:700;cursor:pointer}
.btn.sec{background:#1c2531;color:#e8edf2}.btn.sm{padding:4px 10px;font-size:12px}
.g{background:#0d141d;border:1px solid #1c2531;border-radius:8px;padding:7px 10px;color:#fff}
pre{white-space:pre-wrap;background:#0a0f16;border:1px solid #1c2531;padding:10px;border-radius:8px;max-height:260px;overflow:auto}
.bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:10px 0}
.ok{color:#34d399}.bad{color:#f87171}.warn{color:#fbbf24}.muted{color:#8b98a8}"""


def _esc(v: object) -> str:
    return html.escape("" if v is None else str(v))


def _session_cookie() -> str:
    if not TOKEN:
        return ""
    return hmac.new(TOKEN.encode(), b"midas-ops-session-v1", hashlib.sha256).hexdigest()


def order_access_token(order_id: str, public_ref: str) -> str:
    secret = (os.environ.get("DOWNLOAD_SIGNING_SECRET") or "local-only-filekit-download-secret-change-this").encode()
    digest = hmac.new(secret, f"midas-order:{order_id}:{public_ref}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).decode().rstrip("=")


def activate_order(ref: str) -> tuple[bool, str]:
    order = db.oned('select id,"publicRef",plan,status,"leadId" from "Order" where "publicRef"=%s', (ref,))
    if not order:
        return False, "orden no encontrada"
    if order["status"] == "PAID":
        return True, "ya estaba pagada"
    token = order_access_token(str(order["id"]), str(order["publicRef"]))
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    interval_sql = "interval '1 day'" if order["plan"] == "p05" else "interval '30 days'"
    updated = db.ex(
        f'update "Order" set status=\'PAID\', "paidAt"=now(), "expiresAt"=now()+{interval_sql}, '
        f'"tokenHash"=%s, "activatedAt"=now() where id=%s and status<>\'PAID\'',
        (token_hash, order["id"]),
    )
    if updated and order.get("leadId"):
        db.ex(
            "update agt_leads set status='converted', score=greatest(score,100), replied_at=coalesce(replied_at,now()) "
            "where id=%s and status<>'unsub'",
            (order["leadId"],),
        )
    return bool(updated), "activada" if updated else "sin cambios"


def page(body: str) -> str:
    return (
        "<!doctype html><html lang=es><meta charset=utf-8>"
        "<meta name=viewport content='width=device-width,initial-scale=1'>"
        f"<title>MIDAS OPS</title><style>{CSS}</style>{body}"
    )


def _orders_inbox() -> str:
    review = db.qd(
        'select "publicRef",plan,"priceUsd","priceClp",provider,"customerEmail","payerRef",brief,"createdAt" '
        'from "Order" where status=\'REVIEW\' order by "createdAt" desc limit 20'
    )
    paid_services = db.qd(
        'select "publicRef",plan,"priceUsd","customerEmail",brief,"paidAt" '
        'from "Order" where status=\'PAID\' and plan<>\'p05\' order by "paidAt" desc limit 15'
    )
    out = ["<h3>Pagos por verificar (USDT / PayPal)</h3>"]
    if not review:
        out.append("<p class=muted>Sin comprobantes pendientes.</p>")
    else:
        rows = []
        for r in review:
            tx = str(r.get("payerRef") or "")
            tx_html = f"<a href='https://tronscan.org/#/transaction/{_esc(tx)}' target=_blank rel=noopener>{_esc(tx[:14])}…</a>" if TXID_RE.match(tx) else _esc(tx[:32])
            rows.append(
                f"<tr><td><b>{_esc(r['publicRef'])}</b><br><span class=muted>{_esc(r['plan'])} · ${_esc(r['priceUsd'])} USD / ${_esc(r['priceClp'])} CLP</span></td>"
                f"<td>{_esc(r['provider'])}<br>{_esc(r['customerEmail'])}</td>"
                f"<td>{tx_html}<br><span class=muted>{_esc((r.get('brief') or '')[:160])}</span></td>"
                f"<td><form method=post action={OPS_PREFIX}/order/activate><input type=hidden name=ref value='{_esc(r['publicRef'])}'>"
                f"<button class='btn sm'>Activar pago</button></form></td></tr>"
            )
        out.append("<table><tr><th>Orden</th><th>Cliente</th><th>Comprobante / brief</th><th>Acción</th></tr>" + "".join(rows) + "</table>")

    out.append("<h3>Servicios pagados en ejecución / entrega</h3>")
    if not paid_services:
        out.append("<p class=muted>Sin servicios pagados pendientes de entrega.</p>")
    else:
        rows = [
            f"<tr><td><b>{_esc(r['publicRef'])}</b><br>{_esc(r['plan'])} · ${_esc(r['priceUsd'])} USD</td>"
            f"<td>{_esc(r['customerEmail'])}<br><span class=muted>{_esc(r['paidAt'])}</span></td>"
            f"<td style='white-space:pre-wrap'>{_esc(r.get('brief') or 'Sin brief todavía')}</td></tr>"
            for r in paid_services
        ]
        out.append("<table><tr><th>Orden</th><th>Cliente / pagado</th><th>Brief</th></tr>" + "".join(rows) + "</table>")
    return "".join(out)


def dash(msg: str = "") -> str:
    c = agent.counts()
    rev = db.one(
        'select coalesce(sum("priceClp"),0), coalesce(sum("priceUsd"),0), count(*) from "Order" where status=\'PAID\''
    ) or (0, 0, 0)
    leads = db.qd(
        "select id,name,email,vertical,city,status,score from agt_leads order by score desc, id desc limit 40"
    )
    runs = db.qd(
        "select id,started_at,finished_at,ok,duration_ms,llm_model,summary from agt_runs order by id desc limit 5"
    )
    ab = prompts.experiment_metrics()
    daily = db.one(
        "select "
        "(select count(*) from agt_msgs where status='sent' and sent_at >= now() - interval '7 days'), "
        "(select count(*) from agt_leads where replied_at >= now() - interval '7 days'), "
        "(select coalesce(sum(\"priceUsd\"),0) from \"Order\" where status='PAID' and \"paidAt\" >= now() - interval '7 days'), "
        "(select count(*) from \"Order\" where status='REVIEW')"
    ) or (0, 0, 0, 0)
    try:
        inbound = db.qd(
            'select email,name,marketing_opt_in as optin,summary,created_at as "createdAt" from inbound_leads order by created_at desc limit 12'
        )
    except Exception:
        inbound = []
    spec = prompts.load_spec()
    winner = spec.get("winner") or "en medición"
    gh = llm.healthcheck(3)
    mc = mail.config_status()
    pausa = "Reanudar agente" if db.setting("paused") == "1" else "Pausar agente"
    notice = f"<p class=ok>{_esc(msg)}</p>" if msg else ""

    run_html = "".join(
        f"<details {'open' if i == 0 else ''}><summary>#{r['id']} · {_esc(r['started_at'])} · "
        f"<span class={'ok' if r['ok'] else 'bad' if r['finished_at'] else 'warn'}>"
        f"{'OK' if r['ok'] else 'FALLO' if r['finished_at'] else 'EN CURSO'}</span> · "
        f"{_esc(round((r['duration_ms'] or 0)/1000, 1))}s · {_esc(r['llm_model'] or '-')}</summary>"
        f"<pre>{_esc(r['summary'])}</pre></details>"
        for i, r in enumerate(runs)
    )
    ab_rows = "".join(
        f"<tr><td><b>{_esc(v)}</b> {_esc(spec['variants'].get(v, {}).get('label', ''))}</td>"
        f"<td>{m['sent_total']} ({m['sent_mature']} maduros)</td><td>{m['visits']} ({m['visit_rate']:.1%})</td>"
        f"<td>{m['replies']} ({m['reply_rate']:.1%})</td><td>{m['sales']} / ${m['revenue_usd']}</td></tr>"
        for v, m in sorted(ab.items())
    ) or "<tr><td colspan=5 class=muted>Aún sin envíos atribuidos a variantes.</td></tr>"
    lead_rows = "".join(
        f"<tr><td>{r['id']}</td><td>{_esc(r['name'])}</td><td>{_esc(r['email'])}</td>"
        f"<td>{_esc(r['vertical'])}</td><td>{_esc(r['city'])}</td><td>{_esc(r['status'])}</td><td>{r['score']}</td></tr>"
        for r in leads
    )
    inbound_rows = "".join(
        f"<tr><td>{_esc(r['createdAt'])}</td><td>{_esc(r.get('name') or '-')}</td><td>{_esc(r['email'])}</td>"
        f"<td>{'<span class=ok>sí</span>' if r.get('optin') else 'solo informe'}</td><td><span class=muted>{_esc(str(r.get('summary') or '')[:120])}</span></td></tr>"
        for r in inbound
    ) or "<tr><td colspan=5 class=muted>Sin diagnósticos con correo capturado todavía.</td></tr>"
    llm_badge = f"<span class={'ok' if gh.get('ok') else 'bad'}>{'OK' if gh.get('ok') else _esc(gh.get('error'))}</span> ({_esc(gh.get('model', '-'))})"
    return page(
        f"<h2>MIDAS OPS</h2>"
        f"<p class=muted>Gemini: {llm_badge} · Envío: {'listo' if mc['ready'] else 'sin configurar'} · "
        f"Fallos seguidos: {agent.consecutive_failures(2)} · <a href={OPS_PREFIX}/logout>Cerrar sesión</a></p>{notice}"
        f"<div><span class=k>Leads nuevos/listos<b>{c['nuevos']} / {c['listos']}</b></span>"
        f"<span class=k>Borradores<b>{c['borradores']}</b></span>"
        f"<span class=k>Enviados hoy<b>{c['enviados_hoy']} / {agent.CAP}</b></span>"
        f"<span class=k>Respuestas<b>{c['respuestas']}</b></span>"
        f"<span class=k>Órdenes pagadas<b>{rev[2]}</b></span>"
        f"<span class=k>Facturado<b>${rev[1]:,} USD · ${rev[0]:,} CLP</b></span></div>"
        f"<p class=muted><b>3 métricas diarias (7d móvil):</b> ① Envíos: hoy {c['enviados_hoy']}/{agent.CAP} · 7d {daily[0]} → "
        f"② Respuestas 7d: {daily[1]} ({(daily[1] / daily[0] * 100) if daily[0] else 0:.1f}%) → "
        f"③ Ventas PAID 7d: ${daily[2]} USD · por verificar: {daily[3]}</p>"
        f"<div class=bar><form method=post action={OPS_PREFIX}/run><button class=btn>Ejecutar ciclo manual (&lt;60 s)</button></form>"
        f"<form method=post action={OPS_PREFIX}/pause><button class='btn sec'>{pausa}</button></form>"
        f"<a class='btn sec' style='padding:8px 14px;border-radius:8px;text-decoration:none' href={OPS_PREFIX or '/'}>Recargar</a></div>"
        + _orders_inbox()
        + f"<h3>Experimento A/B (PROMPT.md · { _esc(spec.get('version')) } · ganador: {_esc(winner)})</h3>"
          f"<table><tr><th>Variante</th><th>Enviados</th><th>Visitas</th><th>Respuestas</th><th>Ventas</th></tr>{ab_rows}</table>"
        + f"<h3>Diagnósticos PDF con correo (inbound · nunca entran a secuencia fría sin opt-in)</h3>"
          f"<table><tr><th>Fecha</th><th>Nombre</th><th>Correo</th><th>Opt-in</th><th>Métricas</th></tr>{inbound_rows}</table>"
        + f"<h3>Últimos ciclos</h3>{run_html}"
        + "<h3>Agregar lead manual</h3>"
          f"<form method=post action={OPS_PREFIX}/lead class=bar>"
          "<input class=g name=name placeholder=Empresa required><input class=g type=email name=email placeholder=correo required>"
          "<select class=g name=vertical><option>contador</option><option>abogado</option><option>dentista</option><option>clinica</option><option>inmobiliaria</option></select>"
          "<button class=btn>Agregar</button></form>"
        + f"<h3>Leads recientes / mejor puntuados</h3>"
          f"<table><tr><th>#</th><th>Empresa</th><th>Correo</th><th>Rubro</th><th>Ciudad</th><th>Estado</th><th>Score</th></tr>{lead_rows}</table>"
    )


def login_page(error: bool = False) -> str:
    err = "<p class=bad>Token incorrecto.</p>" if error else ""
    return page(
        "<h2>MIDAS OPS · Acceso restringido</h2>" + err +
        f"<form method=post action={OPS_PREFIX}/login style='max-width:340px'>"
        "<input class=g type=password name=t placeholder='OPS_TOKEN' autofocus style='width:100%;margin-bottom:10px'>"
        "<button class=btn>Entrar</button></form>"
    )


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args: object) -> None:
        pass

    def _send(self, status: int, body: str, content_type: str = "text/html; charset=utf-8", cookie: str | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
        if cookie is not None:
            secure = "; Secure" if SECURE_COOKIE else ""
            self.send_header("Set-Cookie", f"ops={cookie}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400{secure}")
        data = body.encode()
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _redirect(self, location: str, cookie: str | None = None) -> None:
        self.send_response(303)
        self.send_header("Location", location)
        if cookie is not None:
            secure = "; Secure" if SECURE_COOKIE else ""
            self.send_header("Set-Cookie", f"ops={cookie}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400{secure}")
        self.end_headers()

    def _cookie_token(self) -> str:
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == "ops":
                return v
        return ""

    def authed(self) -> bool:
        if ALLOW_OPEN:
            return True
        if not TOKEN:
            return False
        supplied = self._cookie_token()
        return bool(supplied) and hmac.compare_digest(supplied, _session_cookie())

    @staticmethod
    def _local_path(path: str) -> str:
        if OPS_PREFIX and path.startswith(OPS_PREFIX):
            return path[len(OPS_PREFIX):] or "/"
        return path

    def do_GET(self) -> None:
        u = urlparse(self.path)
        path = self._local_path(u.path)
        q = parse_qs(u.query)
        if path in ("/health", "/api/health"):
            try:
                snap = agent.status_snapshot()
                gh = llm.healthcheck(3)
                mc = mail.config_status()
                core_ok = bool(snap["last_run"] is None or snap["consecutive_failures"] < 2)
                snap["gemini"] = gh
                snap["mail"] = mc
                snap["status"] = "ok" if core_ok and gh.get("ok") else "degraded"
                self._send(200 if core_ok else 503, json.dumps(snap, default=str), "application/json; charset=utf-8")
            except Exception as exc:
                self._send(503, json.dumps({"status": "down", "error": type(exc).__name__}), "application/json; charset=utf-8")
            return
        if path == "/logout":
            self._redirect(f"{OPS_PREFIX}/", "")
            return
        if ALLOW_OPEN:
            self._send(200, dash())
            return
        if not TOKEN:
            self._send(503, page("<h2>OPS no disponible</h2><p>Configura OPS_TOKEN en .env.prod para habilitar el panel.</p>"))
            return
        # Compatibilidad con enlaces antiguos ?t=...: valida, fija cookie y limpia la URL con 303.
        if "t" in q:
            supplied = q.get("t", [""])[0]
            if hmac.compare_digest(supplied, TOKEN):
                self._redirect(f"{OPS_PREFIX}/", _session_cookie())
            else:
                self._send(401, login_page(True))
            return
        if not self.authed():
            self._send(401, login_page())
            return
        self._send(200, dash(str(q.get("msg", [""])[0])[:120]))

    def do_POST(self) -> None:
        u = urlparse(self.path)
        path = self._local_path(u.path)
        try:
            n = min(int(self.headers.get("Content-Length") or 0), 16_384)
        except ValueError:
            n = 0
        form = parse_qs(self.rfile.read(n).decode("utf-8", "replace")) if n else {}
        if path == "/login":
            supplied = form.get("t", [""])[0]
            if TOKEN and hmac.compare_digest(supplied, TOKEN):
                self._redirect(f"{OPS_PREFIX}/", _session_cookie())
            else:
                self._send(401, login_page(True))
            return
        if not self.authed():
            self._send(401, page("No autorizado"))
            return
        # Protección CSRF básica: si el navegador envía Origin, debe coincidir con Host.
        origin = self.headers.get("Origin")
        host = self.headers.get("Host", "")
        if origin and host and urlparse(origin).netloc != host:
            self._send(403, page("Origen no permitido"))
            return

        msg = ""
        if path == "/run":
            threading.Thread(target=agent.cycle, kwargs={"manual": True}, daemon=True).start()
            msg = "Ciclo manual iniciado (corte máximo <60 s)."
        elif path == "/pause":
            db.set_setting("paused", "0" if db.setting("paused") == "1" else "1")
            msg = "Estado de pausa actualizado."
        elif path == "/lead":
            em = form.get("email", [""])[0].strip().lower()
            name = form.get("name", [""])[0].strip()[:120]
            vert = form.get("vertical", ["contador"])[0]
            if "@" in em and not db.is_suppressed(em):
                db.ex(
                    "insert into agt_leads(name,email,email_hash,vertical,status,value_usd) values(%s,%s,%s,%s,'queued',5) "
                    "on conflict (email_hash) do nothing",
                    (name or em.split("@")[0], em, db.email_hash(em), vert),
                )
                msg = "Lead agregado."
            else:
                msg = "Correo inválido o en lista de supresión."
        elif path == "/order/activate":
            ref = form.get("ref", [""])[0].strip().upper()
            ok, detail = activate_order(ref)
            msg = f"{ref}: {detail}" if ok else f"Error en {ref}: {detail}"
        self._redirect(f"{OPS_PREFIX}/?" + urlencode({"msg": msg}))


def scheduler() -> None:
    while True:
        try:
            now = datetime.now(UTC)
            last = db.setting("last_run", "")
            due = not last or (now - datetime.fromisoformat(last)).total_seconds() >= RUN_EVERY_MIN * 60
            if due:
                db.set_setting("last_run", now.isoformat())
                agent.cycle()
                if now.weekday() == 0 and now.hour < 6:
                    prompts.append_weekly_to_prompt_md()
        except Exception:
            pass
        time.sleep(60)


if __name__ == "__main__":
    for _ in range(60):
        try:
            db.init()
            db.normalize_states()
            break
        except Exception:
            time.sleep(3)
    threading.Thread(target=scheduler, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
