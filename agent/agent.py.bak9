import datetime
import fcntl
import hashlib
import time
import json
import os
import re

import db
import draft
import llm
import mail
import sources

CAP = int(os.environ.get("DAILY_CAP","15"))
GAP = float(os.environ.get("SEND_GAP","6"))
GAP = float(os.environ.get("SEND_GAP", "6"))
AREAS = [a for a in os.environ.get("AGENT_AREAS", "madrid,cdmx,bogota,buenosaires").split(",") if a]
VERTS = [v for v in os.environ.get("AGENT_VERTS", "dentista,contador,abogado").split(",") if v]

SYS = ("Eres el orquestador de una operación de venta B2B. Eliges acciones concretas para el ciclo de hoy. "
       "Acciones válidas: source, enrich, draft, send, followups, scan. Devuelve solo un array JSON de strings, "
       "máximo 5, en orden de ejecución. No repitas acciones.")

def counts():
    r = db.one("""select
      (select count(*) from agt_leads where status='new'),
      (select count(*) from agt_leads where status='queued'),
      (select count(*) from agt_msgs where status='draft'),
      (select count(*) from agt_msgs where status='sent' and sent_at::date=current_date),
      (select count(*) from agt_leads where status='replied')""")
    return {"nuevos": r[0], "listos": r[1], "borradores": r[2], "enviados_hoy": r[3], "respuestas": r[4]}

def plan():
    c = counts()
    if not llm.enabled():
        seq = []
        if c["listos"] + c["nuevos"] < CAP: seq.append("source")
        seq += ["enrich", "draft", "send", "followups", "scan"]
        return seq
    raw = llm.chat([{"role": "system", "content": SYS},
                    {"role": "user", "content": json.dumps({"estado": c, "tope_diario": CAP})}], 120)
    acts = llm.json_list(raw) or []
    acts = [a for a in acts if a in ("source", "enrich", "draft", "send", "followups", "scan")]
    if c["nuevos"] + c["listos"] < CAP and "source" not in acts:
        acts.insert(0, "source")
    for a in ("enrich", "draft", "send", "followups", "scan"):
        if a not in acts:
            acts.append(a)
    return acts or ["enrich", "draft", "send", "scan"]

def act_source():
    vert = VERTS[int(db.setting("turno_v", "0")) % len(VERTS)]
    area = AREAS[int(db.setting("turno_a", "0")) % len(AREAS)]
    db.set_setting("turno_v", str(int(db.setting("turno_v", "0")) + 1))
    db.set_setting("turno_a", str(int(db.setting("turno_a", "0")) + 1))
    n = 0
    for l in sources.search(vert, area):
        try:
            db.ex("insert into agt_leads(name,domain,website,city,vertical,value_usd) values(%s,%s,%s,%s,%s,120) on conflict (domain) do nothing",
                  (l["name"], l["domain"], l["website"], area, vert))
            n += 1
        except Exception:
            pass
    return f"{n} empresas nuevas ({vert}/{area})"

def act_enrich():
    n = 0
    for row in db.q("select id,website from agt_leads where status='new' and website is not null order by id limit 12"):
        em = sources.emails_from(row[1])
        if em:
            h = hashlib.sha1(em.encode()).hexdigest()
            try:
                db.ex("update agt_leads set email=%s,email_hash=%s,status='queued' where id=%s", (em, h, row[0]))
                n += 1
            except Exception:
                db.ex("update agt_leads set status='dead' where id=%s", (row[0],))
        else:
            db.ex("update agt_leads set status='dead' where id=%s", (row[0],))
    return f"{n} correos válidos"

def act_draft():
    n = 0
    if not llm.enabled():
        pass
    for row in db.q("""select l.id,l.name,l.domain,l.email,l.email_hash,l.city,l.vertical,l.website,l.notes from agt_leads l
                       where l.status='queued' and not exists (select 1 from agt_msgs m where m.lead_id=l.id)
                       order by l.id limit 8"""):
        s, b = draft.generate(row, 1)
        db.ex("insert into agt_msgs(lead_id,step,subject,body) values(%s,1,%s,%s)", (row[0], s, b))
        n += 1
        time.sleep(2)
    return f"{n} borradores"

def act_send():
    if not mail.ready():
        return "sin SMTP configurado"
    sent = db.one("select count(*) from agt_msgs where status='sent' and sent_at::date=current_date")[0]
    room = CAP - sent
    if room <= 0:
        return "tope diario alcanzado"
    n = 0
    for row in db.q("""select m.id,l.id,l.email,m.subject,m.body from agt_msgs m join agt_leads l on l.id=m.lead_id
                       where m.status in ('draft','queued') and l.status='queued' order by m.id limit %s""", (room,)):
        ok, err = mail.send(row[2], row[3], row[4])
        if ok:
            db.ex("update agt_msgs set status='sent',sent_at=now() where id=%s", (row[0],))
            db.ex("update agt_leads set status='sent',sent_at=now(),touches=1 where id=%s", (row[1],))
            n += 1
            time.sleep(GAP)
        else:
            db.ex("update agt_msgs set error=%s, tries=coalesce(tries,0)+1 where id=%s", (err, row[0]))
            if db.one("select coalesce(tries,0) from agt_msgs where id=%s", (row[0],))[0] >= 3:
                db.ex("update agt_msgs set status='failed' where id=%s", (row[0],))
            if "402" in err or "429" in err:
                break
    return f"{n} enviados"

def act_followups():
    n = 0
    for dias, step in ((3, 2), (7, 3)):
        for row in db.q(f"""select l.id,l.name,l.vertical,l.website,l.notes,l.email from agt_leads l
              where l.status='sent' and l.touches=%s and l.replied_at is null and not l.unsub
              and l.sent_at < now() - interval '{dias} days' order by l.id limit 10""", (step - 1,)):
            s, b = draft.generate(row, step)
            ok, ferr = mail.send(row[5], s, b)
            if not ok:
                continue
            if ok:
                db.ex("update agt_leads set touches=%s,sent_at=now() where id=%s", (step, row[0]))
                n += 1
            if step == 3:
                db.ex("update agt_leads set status='closed' where id=%s and status='sent'", (row[0],))
    return f"{n} seguimientos"

def act_scan():
    import imaplib
    host = os.environ.get("IMAP_HOST", "")
    user = os.environ.get("IMAP_USER", "") or os.environ.get("SMTP_USER", "")
    pw = os.environ.get("IMAP_PASS", "") or os.environ.get("SMTP_PASS", "")
    if not host or not user or not pw:
        return "sin IMAP"
    n = 0
    try:
        M = imaplib.IMAP4_SSL(host)
        M.login(user, pw)
        M.select("INBOX")
        _, data = M.search(None, "(UNSEEN)")
        for num in data[0].split()[-25:]:
            _, msg = M.fetch(num, "(BODY.PEEK[HEADER.FIELDS (FROM SUBJECT)])")
            head = msg[0][1].decode("utf-8", "ignore").lower()
            for (lid, email) in db.q("select id,email from agt_leads where status in ('sent','queued') and email is not null"):
                if email.lower() in head:
                    db.ex("update agt_leads set status='replied',replied_at=now(),score=80 where id=%s", (lid,))
                    n += 1
                    break
        M.logout()
    except Exception as e:
        return "IMAP error: " + str(e)[:80]
    return f"{n} respuestas detectadas"

ACTIONS = {"source": act_source, "enrich": act_enrich, "draft": act_draft,
           "send": act_send, "followups": act_followups, "scan": act_scan}

def cycle(manual=False):
    if db.setting("paused") == "1" and not manual:
        return "pausado"
    run = db.one("insert into agt_runs default values returning id")[0]
    steps = []
    try:
        t0 = time.time()
        for act in plan():
            if time.time() - t0 > DEADLINE:
                steps.append("corte por tiempo")
                break
            fn = ACTIONS.get(act)
            if not fn:
                continue
            try:
                steps.append(f"{act}: {fn()}")
            except Exception as e:
                steps.append(f"{act}: error {str(e)[:90]}")
    finally:
        db.ex("update agt_runs set finished_at=now(),summary=%s where id=%s", ("\n".join(steps) or "sin acciones", run))
    return "\n".join(steps)


DEADLINE = int(os.environ.get("CYCLE_DEADLINE", "240"))
_orig_cycle = cycle


def cycle(manual=False, *a, **kw):
    _fh = open("/tmp/cycle.lock", "w")
    try:
        fcntl.flock(_fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return "otro ciclo en curso"
    try:
        return _orig_cycle(manual, *a, **kw)
    finally:
        fcntl.flock(_fh, fcntl.LOCK_UN)
        _fh.close()


