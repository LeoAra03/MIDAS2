import datetime
import html
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import agent
import db

TOKEN = os.environ.get("OPS_TOKEN", "")
HOUR = int(os.environ.get("RUN_HOUR", "12"))
LOCK = threading.Lock()

CSS = """body{background:#05070b;color:#e8edf2;font:14px/1.5 -apple-system,Segoe UI,sans-serif;margin:0;padding:24px}
a{color:#f5d76e}table{width:100%;border-collapse:collapse;margin-top:14px;font-size:13px}
th,td{text-align:left;padding:7px 8px;border-bottom:1px solid #1c2531}th{color:#8b98a8;font-weight:600}
.k{display:inline-block;background:#0d141d;border:1px solid #1c2531;border-radius:10px;padding:10px 14px;margin:0 8px 8px 0}
.k b{display:block;font-size:20px;color:#f5d76e}.btn{background:#f5d76e;color:#0a0d12;border:0;border-radius:8px;padding:8px 14px;font-weight:700;cursor:pointer}
.g{background:#0d141d;border:1px solid #1c2531;border-radius:8px;padding:7px 10px;color:#fff}"""

def page(body):
    return f"<!doctype html><html lang=es><meta charset=utf-8><title>MIDAS OPS</title><style>{CSS}</style>{body}</html>"

def dash():
    c = db.one("""select (select count(*) from agt_leads),(select count(*) from agt_leads where status='replied'),
      (select count(*) from agt_msgs where status='sent'),(select count(*) from agt_msgs where status='sent' and sent_at::date=current_date)""")
    rev = db.one("select coalesce(sum(\"priceClp\"),0) from orders where status='PAID'") or (0,)
    leads = db.q("""select id,name,email,vertical,city,status,score from agt_leads
                    order by score desc, id desc limit 60""")
    run = db.one("select summary,started_at from agt_runs order by id desc limit 1")
    rows = "".join(
        f"<tr><td>{r[0]}</td><td>{html.escape(r[1] or '')}</td><td>{html.escape(r[2] or '')}</td>"
        f"<td>{html.escape(r[3] or '')}</td><td>{html.escape(r[4] or '')}</td><td>{html.escape(r[5] or '')}</td><td>{r[6]}</td></tr>"
        for r in leads)
    pausa = "Reanudar" if db.setting("paused") == "1" else "Pausar"
    return page(f"""<h2>MIDAS OPS</h2>
<p><a href="/?t={TOKEN}">recargar</a> · <a href="/logout">salir</a></p>
<div><span class=k>Leads<b>{c[0]}</b></span><span class=k>Respondieron<b>{c[1]}</b></span>
<span class=k>Enviados<b>{c[2]}</b></span><span class=k>Hoy<b>{c[3]}</b></span>
<span class=k>Facturado CLP<b>{rev[0]:,}</b></span></div>
<form method=post action="/run?t={TOKEN}"><button class=btn>Ejecutar ciclo ahora</button></form>
<form method=post action="/pause?t={TOKEN}"><button class=btn style="background:#1c2531;color:#e8edf2">{pausa}</button></form>
<h3>Último ciclo</h3><pre>{html.escape((run[0] if run else '') or 'sin ejecuciones')}</pre>
<form method=post action="/lead?t={TOKEN}">
<input class=g name=name placeholder="Empresa"><input class=g name=email placeholder="correo">
<select class=g name=vertical><option>dentista</option><option>contador</option><option>abogado</option></select>
<button class=btn>Agregar lead</button></form>
<table><tr><th>#</th><th>Empresa</th><th>Correo</th><th>Rubro</th><th>Ciudad</th><th>Estado</th><th>Score</th></tr>{rows}</table>""")

class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _ok(self, body, cookie=""):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body.encode())

    def authed(self, q):
        if not TOKEN:
            return True
        if q.get("t", [""])[0] == TOKEN:
            return True
        return f"ops={TOKEN}" in (self.headers.get("Cookie") or "")

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        if u.path == "/health":
            return self._ok("ok")
        if u.path == "/logout":
            return self._ok(page("Listo"), "ops=; Max-Age=0")
        if not self.authed(q):
            return self._ok(page('<form method=post action="/login"><input class=g name=t placeholder="token"> <button class=btn>Entrar</button></form>'))
        self._ok(dash(), f"ops={TOKEN}; HttpOnly; SameSite=Lax; Max-Age=2592000")

    def do_POST(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        n = int(self.headers.get("Content-Length") or 0)
        form = parse_qs(self.rfile.read(n).decode()) if n else {}
        if u.path == "/login":
            return self._ok(dash(), f"ops={form.get('t',[''])[0]}; HttpOnly; SameSite=Lax")
        if not self.authed(q):
            return self._ok(page("no autorizado"))
        if u.path == "/run":
            threading.Thread(target=agent.cycle, kwargs={"manual": True}, daemon=True).start()
        elif u.path == "/pause":
            db.set_setting("paused", "0" if db.setting("paused") == "1" else "1")
        elif u.path == "/lead":
            db.ex("insert into agt_leads(name,email,email_hash,vertical,status) values(%s,%s,md5(%s),%s,'queued') on conflict do nothing",
                  (form.get("name", [""])[0], form.get("email", [""])[0], form.get("email", [""])[0], form.get("vertical", ["contador"])[0]))
        self._ok(dash(), f"ops={TOKEN}; HttpOnly; SameSite=Lax")

def scheduler():
    while True:
        try:
            now = datetime.datetime.utcnow()
            if now.hour == HOUR and db.setting("last_run")[:10] != now.date().isoformat():
                db.set_setting("last_run", now.isoformat())
                agent.cycle()
        except Exception:
            pass
        time.sleep(120)

if __name__ == "__main__":
    for _ in range(60):
        try:
            db.init(); break
        except Exception:
            time.sleep(3)
    threading.Thread(target=scheduler, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", 8080), H).serve_forever()
