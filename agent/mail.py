import json
import os
import smtplib
import ssl
import urllib.request
from email.message import EmailMessage

HOST = os.environ.get("SMTP_HOST", "")
PORT = int(os.environ.get("SMTP_PORT", "587"))
USER = os.environ.get("SMTP_USER", "")
PASS = os.environ.get("SMTP_PASS", "")
FROM = os.environ.get("SENDER_EMAIL", "") or USER
NAME = os.environ.get("SENDER_NAME", "MIDAS Technologies")
RESEND = os.environ.get("RESEND_API_KEY", "")
SITE = os.environ.get("SITE_URL", "")

def ready():
    return bool(FROM) and (bool(RESEND) or bool(HOST and USER and PASS))

def send(to, subject, body):
    unsub = f"<{SITE}/?baja=1>, <mailto:{FROM}?subject=BAJA>"
    if RESEND:
        payload = {"from": f"{NAME} <{FROM}>", "to": [to], "subject": subject,
                   "text": body, "reply_to": FROM, "headers": {"List-Unsubscribe": unsub}}
        req = urllib.request.Request("https://api.resend.com/emails", data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json", "Authorization": "Bearer " + RESEND})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return (200 <= r.status < 300), ""
        except Exception as e:
            return False, str(e)[:160]
    m = EmailMessage()
    m["From"] = f"{NAME} <{FROM}>"
    m["To"] = to
    m["Subject"] = " ".join(str(subject).split())
    to = str(to).strip()
    m["Reply-To"] = FROM
    m["List-Unsubscribe"] = unsub
    m.set_content(body)
    try:
        with smtplib.SMTP(HOST, PORT, timeout=30) as s:
            s.starttls(context=ssl.create_default_context())
            s.login(USER, PASS)
            s.send_message(m)
        return True, ""
    except Exception as e:
        return False, str(e)[:160]
