"""Orquestador del agente MIDAS: candado flock, deadline estricto, cupo diario y alerta de fallos."""

from __future__ import annotations

import email
import email.utils
import fcntl
import imaplib
import json
import os
import smtplib
import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import db
import draft
import llm
import mail
import prompts
import psycopg
import sources

CAP = int(os.environ.get("DAILY_CAP", "15"))
GAP = float(os.environ.get("SEND_GAP", "6"))
DEADLINE = int(os.environ.get("CYCLE_DEADLINE", "240"))
MANUAL_DEADLINE = min(55, int(os.environ.get("MANUAL_CYCLE_DEADLINE", "45")))
LOCK_FILE = os.environ.get("CYCLE_LOCK_FILE", "/tmp/cycle.lock")
ALERT_THROTTLE_SEC = int(os.environ.get("FAIL_ALERT_THROTTLE_SEC", "21600"))
AREAS = [a.strip() for a in os.environ.get("AGENT_AREAS", "santiago,concepcion,buenosaires,cdmx,bogota,madrid").split(",") if a.strip()]
VERTS = [v.strip() for v in os.environ.get("AGENT_VERTS", "contador,abogado,dentista,inmobiliaria").split(",") if v.strip()]
VALID_ACTIONS = ("source", "enrich", "draft", "send", "followups", "scan")
PLANNER_SYS = (
    "Eres el orquestador de prospección B2B de MIDAS Technologies. Con el estado actual devuelve JSON "
    '{"order":["source","enrich","draft","followups","send","scan"]} sin repetir y usando solo esas acciones. '
    "Prioriza send y followups si hay borradores y cupo; incluye source solo si nuevos+listos < tope_diario."
)


def counts() -> dict[str, int]:
    r = db.one(
        """select
          (select count(*) from agt_leads where status='new'),
          (select count(*) from agt_leads where status='queued'),
          (select count(*) from agt_msgs where status='draft'),
          (select count(*) from agt_msgs where status='sent' and sent_at::date=current_date),
          (select count(*) from agt_leads where status in ('replied','converted'))"""
    ) or (0, 0, 0, 0, 0)
    return {"nuevos": r[0], "listos": r[1], "borradores": r[2], "enviados_hoy": r[3], "respuestas": r[4]}


def sent_today() -> int:
    return int(db.scalar("select count(*) from agt_msgs where status='sent' and sent_at::date=current_date"))


def _scan_before_followups(ordered: list[str]) -> list[str]:
    """scan siempre precede a send/followups para cortar secuencias ante una respuesta o BAJA reciente."""
    out = [a for a in ordered if a != "scan"]
    if "scan" not in ordered:
        return out
    targets = [i for i, a in enumerate(out) if a in ("send", "followups")]
    idx = min(targets) if targets else len(out)
    out.insert(idx, "scan")
    return out


def plan(manual: bool = False) -> list[str]:
    c = counts()
    base = ["enrich", "draft", "scan", "send", "followups"]
    needs_source = c["nuevos"] + c["listos"] < CAP
    if not manual and needs_source:
        base.insert(0, "source")
    elif manual and c["nuevos"] + c["listos"] + c["borradores"] == 0:
        base.insert(0, "source")
    if manual or not llm.enabled():
        return base
    raw = llm.chat(
        [{"role": "system", "content": PLANNER_SYS},
         {"role": "user", "content": json.dumps({"estado": c, "tope_diario": CAP})}],
        120,
        0.1,
        json_mode=True,
        timeout=8,
    )
    obj = llm.json_obj(raw) or {}
    suggested = obj.get("order") if isinstance(obj.get("order"), list) else llm.json_list(raw)
    if not isinstance(suggested, list):
        return base
    ordered: list[str] = []
    for a in suggested:
        if a in VALID_ACTIONS and a not in ordered and (a != "source" or needs_source):
            ordered.append(str(a))
    for a in base:
        if a not in ordered:
            ordered.append(a)
    return _scan_before_followups(ordered)


def act_source(deadline: float, manual: bool = False) -> str:
    if not VERTS or not AREAS:
        return "sin rubros/áreas configurados"
    vert = VERTS[int(db.setting("turno_v", "0")) % len(VERTS)]
    area = AREAS[int(db.setting("turno_a", "0")) % len(AREAS)]
    db.set_setting("turno_v", str(int(db.setting("turno_v", "0")) + 1))
    db.set_setting("turno_a", str(int(db.setting("turno_a", "0")) + 1))
    n = 0
    for item in sources.search(vert, area, limit=40 if manual else 80, deadline=deadline):
        if time.monotonic() >= deadline:
            break
        n += db.ex(
            "insert into agt_leads(name,domain,website,city,vertical,value_usd) values(%s,%s,%s,%s,%s,5) "
            "on conflict (domain) do nothing",
            (item["name"], item["domain"], item["website"], area, vert),
        )
    return f"{n} empresas nuevas ({vert}/{area})"


def act_enrich(deadline: float, manual: bool = False) -> str:
    limit = 4 if manual else 12
    n = 0
    checked = 0
    rows = db.qd(
        "select id,website,coalesce(enrich_tries,0) as enrich_tries from agt_leads "
        "where status='new' and website is not null order by id limit %s",
        (limit,),
    )
    for row in rows:
        if time.monotonic() >= deadline:
            break
        checked += 1
        em = sources.emails_from(row["website"], deadline=deadline)
        tries = int(row["enrich_tries"] or 0) + 1
        if em and not db.is_suppressed(em):
            try:
                db.ex(
                    "update agt_leads set email=%s,email_hash=%s,status='queued',enrich_tries=%s,updated_at=now() "
                    "where id=%s and status='new'",
                    (em.lower(), db.email_hash(em), tries, row["id"]),
                )
                n += 1
            except Exception:
                # Hash duplicado: el correo ya existe en otro lead o en supresiones.
                db.ex("update agt_leads set status='dead',enrich_tries=%s,updated_at=now() where id=%s", (tries, row["id"]))
        elif em and db.is_suppressed(em):
            db.ex("update agt_leads set status='unsub',unsub=true,updated_at=now() where id=%s", (row["id"],))
        elif tries >= 2:
            db.ex("update agt_leads set status='dead',enrich_tries=%s,updated_at=now() where id=%s", (tries, row["id"]))
        else:
            db.ex("update agt_leads set enrich_tries=%s,updated_at=now() where id=%s", (tries, row["id"]))
    return f"{n} correos válidos de {checked} revisados"


def act_draft(deadline: float, manual: bool = False) -> str:
    limit = 3 if manual else 8
    rows = db.qd(
        """select l.id,l.name,l.domain,l.email,l.city,l.vertical,l.website,l.notes from agt_leads l
           where l.status='queued' and not l.unsub and l.email is not null
             and not exists (select 1 from agt_msgs m where m.lead_id=l.id and m.status in ('draft','queued','sent'))
             and not exists (select 1 from agt_suppressions s where s.email_hash=l.email_hash)
           order by l.id limit %s""",
        (limit,),
    )
    n = 0
    gemini_n = 0
    for row in rows:
        if time.monotonic() >= deadline:
            break
        if db.is_suppressed(str(row["email"])):
            db.suppress(str(row["email"]))
            continue
        d = draft.generate(row, 1)
        n += db.ex(
            "insert into agt_msgs(lead_id,step,subject,body,variant,llm_model,prompt_version) values(%s,1,%s,%s,%s,%s,%s)",
            (row["id"], d.subject, d.body, d.variant, d.llm_model, d.prompt_version),
        )
        if d.llm_model.startswith("gemini:"):
            gemini_n += 1
    return f"{n} borradores ({gemini_n} con {llm.last_model or 'Gemini'})"


def _send_mail(to: str, subject: str, body: str, variant: str = "") -> tuple[bool, str]:
    """Envía dejando siempre traza `via=smtp`/`via=brevo` sin que un OSError sin clave Brevo tumbe el ciclo."""
    try:
        ok, detail = mail.send(to, subject, body, variant)
    except (OSError, smtplib.SMTPException) as exc:
        return False, f"via=smtp {type(exc).__name__}: {exc}"[:200]
    if detail.startswith("via="):
        return ok, detail[:200]
    channel = "brevo" if (mail.BREVO and not mail.smtp_configured()) else "smtp"
    suffix = f" {detail}" if detail else ""
    return ok, f"via={channel}{suffix}"[:200]


def act_send(deadline: float, manual: bool = False) -> str:
    if not mail.ready():
        return "sin Brevo/SMTP configurado"
    # Si sólo hay Brevo (sin SMTP), evita quemar intentos ante clave inválida. Con SMTP configurado
    # se intenta primero SMTP IPv4 y el fallback a Brevo ya reporta su propio HTTP en `agt_msgs.error`.
    if mail.BREVO and not mail.smtp_configured():
        live = mail.live_check(3)
        if not live.get("ok"):
            code = f"HTTP {live['http']}" if live.get("http") else str(live.get("error", "red"))
            return f"0 enviados, errores: Brevo {code} (actualizar BREVO_API_KEY; borradores intactos)"
    room = CAP - sent_today()
    if room <= 0:
        return "tope diario alcanzado"
    if manual:
        room = min(room, 5)
    n = 0
    errors = 0
    rows = db.qd(
        """select m.id as msg_id,l.id as lead_id,l.email,m.subject,m.body,m.variant from agt_msgs m
           join agt_leads l on l.id=m.lead_id
           where m.status='draft' and m.tries < 3 and l.status='queued' and not l.unsub
             and not exists (select 1 from agt_msgs s where s.lead_id=l.id and s.step=1 and s.status='sent')
           order by m.id limit %s""",
        (room,),
    )
    for row in rows:
        if n > 0 and time.monotonic() >= deadline:
            break
        em = str(row["email"])
        if db.is_suppressed(em):
            db.suppress(em)
            continue
        ok, err = _send_mail(em, row["subject"], row["body"], str(row.get("variant") or ""))
        if ok:
            db.ex("update agt_msgs set status='sent',sent_at=now(),error=%s where id=%s", (err[:40], row["msg_id"]))
            db.ex("update agt_leads set status='sent',sent_at=now(),touches=1,updated_at=now() where id=%s", (row["lead_id"],))
            n += 1
            if GAP > 0:
                time.sleep(min(GAP, max(0.0, deadline - time.monotonic())))
        else:
            errors += 1
            # Fallo de credencial/cuenta del operador: no quemar tries del lead ni marcarlo failed.
            if any(code in err for code in ("401", "402", "403", "535", "auth", "Authentication")):
                db.ex("update agt_msgs set error=%s where id=%s", (err[:200], row["msg_id"]))
                break
            db.ex("update agt_msgs set error=%s, tries=coalesce(tries,0)+1 where id=%s", (err[:200], row["msg_id"]))
            tries = int(db.scalar("select coalesce(tries,0) from agt_msgs where id=%s", (row["msg_id"],)))
            if tries >= 3:
                db.ex("update agt_msgs set status='failed' where id=%s", (row["msg_id"],))
            if "429" in err:
                break
    return f"{n} enviados" + (f", {errors} errores" if errors else "")


def imap_configured() -> bool:
    host = os.environ.get("IMAP_HOST", "").strip()
    user = (os.environ.get("IMAP_USER", "") or os.environ.get("SMTP_USER", "")).strip()
    pw = (os.environ.get("IMAP_PASS", "") or os.environ.get("SMTP_PASS", "")).strip()
    return bool(host and user and pw)


def imap_status() -> dict[str, str]:
    return {
        "configured": "1" if imap_configured() else "0",
        "ok": db.setting("imap_ok", ""),
        "checked_ts": db.setting("imap_checked_ts", "0"),
        "error": db.setting("imap_error", ""),
    }


def act_followups(deadline: float, manual: bool = False) -> str:
    if not mail.ready():
        return "sin Brevo/SMTP"
    # Seguridad anti-spam: si IMAP está configurado pero no pudo leerse en este ciclo, no reescribir
    # a contactados que pudieron responder BAJA o hacer una consulta.
    if imap_configured() and db.setting("imap_ok", "") != "1":
        return "omitidos: IMAP sin verificar (revisar IMAP_PASS); no se envían seguimientos a ciegas"
    room = max(0, CAP - sent_today())
    if room == 0:
        return "sin cupo diario para seguimientos"
    n = 0
    for dias, step in ((3, 2), (7, 3)):
        if n >= room:
            break
        rows = db.qd(
            """select l.id,l.name,l.vertical,l.website,l.notes,l.email,l.city from agt_leads l
               where l.status='sent' and l.touches=%s and l.replied_at is null and not l.unsub
                 and l.sent_at < now() - make_interval(days => %s)
               order by l.id limit %s""",
            (step - 1, dias, min(10 if not manual else 3, room - n)),
        )
        for row in rows:
            if time.monotonic() >= deadline or n >= room:
                break
            if db.is_suppressed(str(row["email"])):
                db.suppress(str(row["email"]))
                continue
            d = draft.generate(row, step)
            ok, err = _send_mail(str(row["email"]), d.subject, d.body, d.variant)
            if not ok:
                if any(code in err for code in ("401", "402", "429", "auth", "Auth")):
                    return f"{n} seguimientos (detenido: {err})"
                continue
            db.ex(
                "insert into agt_msgs(lead_id,step,subject,body,status,sent_at,variant,llm_model,prompt_version,error) "
                "values(%s,%s,%s,%s,'sent',now(),%s,%s,%s,%s)",
                (row["id"], step, d.subject, d.body, d.variant, d.llm_model, d.prompt_version, err[:40]),
            )
            new_status = "closed" if step == 3 else "sent"
            db.ex(
                "update agt_leads set touches=%s,sent_at=now(),status=%s,updated_at=now() where id=%s",
                (step, new_status, row["id"]),
            )
            n += 1
            if GAP > 0:
                time.sleep(min(GAP, max(0.0, deadline - time.monotonic())))
    return f"{n} seguimientos"


def act_scan(deadline: float, manual: bool = False) -> str:
    host = os.environ.get("IMAP_HOST", "")
    user = os.environ.get("IMAP_USER", "") or os.environ.get("SMTP_USER", "")
    pw = os.environ.get("IMAP_PASS", "") or os.environ.get("SMTP_PASS", "")
    if not host or not user or not pw:
        return "sin IMAP (respuestas por webhook/manual)"
    replies = 0
    bajas = 0
    try:
        client = imaplib.IMAP4_SSL(host, timeout=10)
        try:
            client.login(user, pw)
            client.select("INBOX", readonly=True)
            # Últimos 7 días (no sólo UNSEEN): si el operador leyó la respuesta en su teléfono igual se detecta.
            since = (datetime.now(UTC) - timedelta(days=7)).strftime("%d-%b-%Y")
            _, data = client.search(None, f"(SINCE {since})")
            known = {
                str(r["email"]).lower(): int(r["id"])
                for r in db.qd("select id,email from agt_leads where email is not null and status in ('sent','queued','closed')")
            }
            for num in (data[0].split() if data and data[0] else [])[-60:]:
                if time.monotonic() >= deadline:
                    break
                _, msg = client.fetch(num, "(BODY.PEEK[HEADER.FIELDS (FROM SUBJECT)])")
                if not msg or not isinstance(msg[0], tuple):
                    continue
                headers = email.message_from_bytes(msg[0][1])
                sender = email.utils.parseaddr(str(headers.get("From", "")))[1].lower()
                subject = str(headers.get("Subject", "")).lower()
                if sender and sender in known:
                    if "baja" in subject or "unsubscribe" in subject:
                        db.suppress(sender, "reply_baja")
                        bajas += 1
                    else:
                        db.ex(
                            "update agt_leads set status='replied',replied_at=coalesce(replied_at,now()),"
                            "score=greatest(score,80),updated_at=now() where id=%s and status<>'converted'",
                            (known[sender],),
                        )
                        replies += 1
        finally:
            try:
                client.logout()
            except Exception:
                pass
    except Exception as e:
        detail = "AUTH" if isinstance(e, imaplib.IMAP4.error) and "AUTH" in str(e).upper() else type(e).__name__
        try:
            db.set_setting("imap_ok", "0")
            db.set_setting("imap_checked_ts", str(int(time.time())))
            db.set_setting("imap_error", detail)
        except Exception:
            pass
        return f"IMAP error ({detail}): seguimientos bloqueados hasta recuperar lectura"
    db.set_setting("imap_ok", "1")
    db.set_setting("imap_checked_ts", str(int(time.time())))
    db.set_setting("imap_error", "")
    return f"{replies} respuestas, {bajas} bajas"


ActionFn = Callable[[float, bool], str]
ACTIONS: dict[str, ActionFn] = {
    "source": act_source,
    "enrich": act_enrich,
    "draft": act_draft,
    "send": act_send,
    "followups": act_followups,
    "scan": act_scan,
}


def consecutive_failures(limit: int = 2) -> int:
    rows = db.q("select coalesce(ok, finished_at is not null) from agt_runs where finished_at is not null order by id desc limit 10")
    n = 0
    for (ok,) in rows:
        if ok:
            break
        n += 1
        if n >= limit:
            break
    return n


def maybe_alert_consecutive_failures(summary: str) -> bool:
    if consecutive_failures(2) < 2:
        return False
    to = (os.environ.get("ALERT_EMAIL") or os.environ.get("OPS_EMAIL") or "").strip()
    if not to or not mail.ready():
        return False
    last = float(db.setting("last_fail_alert_ts", "0") or 0)
    if time.time() - last < ALERT_THROTTLE_SEC:
        return False
    health = llm.healthcheck(4)
    mail_cfg = mail.config_status()
    body = (
        "MIDAS registró 2 ciclos consecutivos fallidos.\n\n"
        f"Último ciclo:\n{summary}\n\n"
        f"Gemini: {json.dumps(health, ensure_ascii=False)}\n"
        f"Correo: {json.dumps(mail_cfg, ensure_ascii=False)}\n"
        f"Último error LLM: {llm.last_error}\n\n"
        "Revisa /root/DIAGNOSTICO.txt y el panel /ops."
    )
    ok, _ = _send_mail(to, "[MIDAS] ALERTA: 2 ciclos fallidos seguidos", body)
    if ok:
        db.set_setting("last_fail_alert_ts", str(time.time()))
    return ok


def _cycle_locked(manual: bool = False) -> str:
    if db.setting("paused") == "1" and not manual:
        return "pausado"
    budget = MANUAL_DEADLINE if manual else DEADLINE
    t0 = time.monotonic()
    deadline = t0 + budget
    run_id = int(db.one("insert into agt_runs(started_at) values(now()) returning id")[0])
    steps: list[str] = []
    had_error = False
    critical_error = False
    models_used: set[str] = set()
    try:
        norm = db.normalize_states()
        changed = {k: v for k, v in norm.items() if v}
        if changed:
            steps.append(f"normalizados: {json.dumps(changed)}")
        if not manual:
            purged = db.purge_dead_leads(90)
            if purged:
                steps.append(f"retención 90d: {purged} leads muertos purgados")
            prompts.evaluate_experiment()

        for act in plan(manual):
            if time.monotonic() >= deadline:
                steps.append("corte por tiempo")
                break
            fn = ACTIONS.get(act)
            if not fn:
                continue
            try:
                res = fn(deadline, manual)
                steps.append(f"{act}: {res}")
                if llm.last_model:
                    models_used.add(llm.last_model)
                if act == "send" and res.startswith("0 enviados") and "errores" in res:
                    critical_error = True
                if act == "draft" and res.startswith("0 borradores") and any(
                    code in llm.last_error for code in ("401", "403", "429", "API_KEY_INVALID")
                ):
                    critical_error = True
            except Exception as e:
                had_error = True
                if isinstance(e, psycopg.Error):
                    critical_error = True
                steps.append(f"{act}: error {type(e).__name__} {str(e)[:100]}")
        if time.monotonic() >= deadline and steps and steps[-1] != "corte por tiempo":
            steps.append("corte por tiempo")
    except Exception as e:
        had_error = True
        critical_error = True
        steps.append(f"fatal: {type(e).__name__} {str(e)[:140]}")
    finally:
        duration_ms = int((time.monotonic() - t0) * 1000)
        ok = not had_error and not critical_error
        summary = "\n".join(steps) or "sin acciones"
        try:
            db.ex(
                "update agt_runs set finished_at=now(),summary=%s,ok=%s,duration_ms=%s,llm_model=%s where id=%s",
                (summary, ok, duration_ms, ",".join(sorted(models_used))[:120] or None, run_id),
            )
            if not ok:
                maybe_alert_consecutive_failures(summary)
        except Exception:
            pass
    return summary


def cycle(manual: bool = False) -> str:
    fh = open(LOCK_FILE, "w")
    try:
        try:
            fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return "otro ciclo en curso"
        return _cycle_locked(manual)
    finally:
        try:
            fcntl.flock(fh, fcntl.LOCK_UN)
        finally:
            fh.close()


def status_snapshot() -> dict[str, Any]:
    return {
        "paused": db.setting("paused") == "1",
        "counts": counts(),
        "consecutive_failures": consecutive_failures(2),
        "last_run": db.oned("select id,started_at,finished_at,ok,duration_ms,llm_model,summary from agt_runs order by id desc limit 1"),
    }
