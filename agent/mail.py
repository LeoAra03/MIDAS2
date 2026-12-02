import json, os, smtplib, ssl, urllib.request, time
from email.message import EmailMessage
g = os.environ.get
HOST, PORT, USER, PASS = g("SMTP_HOST",""), int(g("SMTP_PORT","587")), g("SMTP_USER",""), g("SMTP_PASS","")
FROM, NAME, SITE = g("SENDER_EMAIL","") or USER, g("SENDER_NAME","MIDAS"), g("SITE_URL","")
BREVO = g("BREVO_API_KEY","")
def ready(): return bool(FROM) and bool((HOST and USER and PASS) or BREVO)
def _api(to, subject, body, unsub):
    p = {"sender":{"name":NAME,"email":FROM},"to":[{"email":to}],"subject":subject,
         "textContent":body,"headers":{"List-Unsubscribe":unsub}}
    r = urllib.request.Request("https://api.brevo.com/v3/smtp/email", data=json.dumps(p).encode(),
        headers={"Content-Type":"application/json","api-key":BREVO})
    try:
        with urllib.request.urlopen(r, timeout=8) as res: return (200 <= res.status < 300), ""
    except Exception as e: return False, str(e)[:160]
def _smtp(to, subject, body, unsub):
    m = EmailMessage()
    m["From"], m["To"], m["Subject"], m["List-Unsubscribe"] = f"{NAME} <{FROM}>", to, subject, unsub
    m.set_content(body)
    err = ""
    for _ in range(2):
        try:
            with smtplib.SMTP(HOST, PORT, timeout=10) as s:
                s.ehlo(); s.starttls(context=ssl.create_default_context())
                s.login(USER, PASS); s.send_message(m)
            return True, ""
        except Exception as e:
            err = f"{type(e).__name__}: {e}"[:160]; time.sleep(2)
    return False, err
def send(to, subject, body):
    to, subject = str(to).strip(), " ".join(str(subject).split())
    unsub = f"<{SITE}/?baja=1>, <mailto:{FROM}?subject=BAJA>"
    if BREVO:
        ok, err = _api(to, subject, body, unsub)
        if ok or not (HOST and USER and PASS): return ok, err
    return _smtp(to, subject, body, unsub)
