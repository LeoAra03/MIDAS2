"""Autodiagnóstico diario (cron 04:17 → /root/DIAGNOSTICO.txt).

Combina chequeos determinísticos (funcionan aunque Gemini esté caído) con un resumen
breve del LLM, evalúa el experimento A/B y los lunes anexa el registro semanal a PROMPT.md.
"""

from __future__ import annotations

import json
import os
import shutil
from datetime import UTC, datetime
from pathlib import Path

import db
import llm
import mail
import prompts

import agent

PLANS = ("p05", "p29", "p49", "p79", "p120", "p190", "p350", "p450", "p690")


def collect() -> dict:
    problems: list[str] = []
    actions: list[str] = []
    t0 = datetime.now(UTC)

    # 1. Base de datos e higiene de estados
    db_ok = True
    false_states: dict[str, int] = {}
    runs: list[dict] = []
    msgs_by_status: list[dict] = []
    leads_by_status: list[dict] = []
    revenue = {"paid_orders": 0, "usd": 0, "clp": 0, "review": 0}
    try:
        db.init()
        false_states = db.false_state_counts()
        runs = db.qd("select id,started_at,finished_at,ok,duration_ms,llm_model,coalesce(summary,'') as summary from agt_runs order by id desc limit 5")
        msgs_by_status = db.qd("select status, count(*) as n from agt_msgs group by 1 order by 2 desc")
        leads_by_status = db.qd("select status, count(*) as n from agt_leads group by 1 order by 2 desc")
        rev = db.oned(
            'select count(*) filter (where status=\'PAID\') as paid_orders, '
            'coalesce(sum("priceUsd") filter (where status=\'PAID\'),0) as usd, '
            'coalesce(sum("priceClp") filter (where status=\'PAID\'),0) as clp, '
            'count(*) filter (where status=\'REVIEW\') as review from "Order"'
        ) or {}
        revenue = {k: int(rev.get(k) or 0) for k in revenue}
    except Exception as exc:
        db_ok = False
        problems.append(f"PostgreSQL inaccesible: {type(exc).__name__}")
        actions.append("Verificar midas-postgres-1: docker ps -a && docker logs --tail 80 midas-postgres-1")

    # 2. Disco y memoria del host/contenedor
    disk = shutil.disk_usage("/")
    disk_pct = round(disk.used / disk.total * 100, 1)
    if disk_pct >= 85:
        problems.append(f"Disco al {disk_pct}%")
        actions.append("Liberar disco: docker system df && docker image prune -f (sin borrar volúmenes pgdata)")
    elif disk_pct >= 65:
        actions.append(f"Disco al {disk_pct}%: apt upgrade solo se ejecuta automáticamente cuando baje del 65%.")

    mem_info: dict[str, int] = {}
    try:
        for line in Path("/proc/meminfo").read_text().splitlines()[:5]:
            k, v = line.split(":", 1)
            mem_info[k] = int(v.strip().split()[0])
    except Exception:
        pass

    # 3. Gemini y correo
    gh = llm.healthcheck(4)
    if not gh.get("ok"):
        problems.append(f"Gemini no disponible: {gh.get('error')}")
        actions.append("Revisar GEMINI_API_KEY / GEMINI_KEY en .env.prod y cuota en Google AI Studio.")
    mc = mail.config_status()
    brevo_live: dict[str, object] = {}
    if not mc["ready"]:
        problems.append("Envío de correo sin configurar (falta BREVO_API_KEY o SMTP + SENDER_EMAIL)")
        actions.append("Configurar BREVO_API_KEY rotada y SENDER_EMAIL verificado en .env.prod.")
    else:
        brevo_live = mail.live_check(4)
        if not brevo_live.get("ok"):
            detail = f"HTTP {brevo_live['http']}" if brevo_live.get("http") else str(brevo_live.get("error", "red"))
            problems.append(f"Brevo no autentica ({detail}): agente, alertas y copias de diagnóstico no entregan correo")
            actions.append("Generar nueva API key en Brevo (SMTP & API → API Keys), actualizar BREVO_API_KEY en /opt/app/.env.prod y recrear api+agent (ítem 3 de /root/ROTACION-PENDIENTE.txt).")
    backlog_sin_borrador = 0
    if db_ok:
        try:
            backlog_sin_borrador = int(db.scalar(
                "select count(*) from agt_leads l where l.status='queued' and not l.unsub and l.email is not null "
                "and not exists (select 1 from agt_msgs m where m.lead_id=l.id and m.status in ('draft','queued','sent'))"
            ))
        except Exception:
            backlog_sin_borrador = 0

    # 3b. Lectura IMAP de respuestas: sin ella los seguimientos quedan bloqueados por seguridad
    imap_info: dict[str, str] = {"configured": "0", "ok": "", "checked_ts": "0", "error": ""}
    if db_ok and agent.imap_configured():
        try:
            imap_info = agent.imap_status()
            if imap_info["ok"] != "1":
                problems.append(f"IMAP configurado pero sin lectura válida ({imap_info['error'] or 'aún no verificado'}): seguimientos en pausa segura")
                actions.append("Actualizar IMAP_PASS en /opt/app/.env.prod con una App Password vigente de Gmail (16 letras, 2FA activo) y recrear midas-agent-1.")
        except Exception:
            pass

    # 4. Ciclos consecutivos fallidos y duración manual
    fails = agent.consecutive_failures(2) if db_ok else 2
    if fails >= 2:
        problems.append(f"{fails} ciclos consecutivos fallidos")
        actions.append("Revisar resumen del último agt_runs y ejecutar ciclo manual desde /ops.")
    if runs and runs[0].get("duration_ms") and int(runs[0]["duration_ms"]) > 240_000:
        problems.append(f"Último ciclo excedió 240 s ({int(runs[0]['duration_ms']) / 1000:.0f} s)")
        actions.append("Bajar DRAFT_BATCH o LLM_TIMEOUT si el ciclo roza CYCLE_DEADLINE.")

    for k, v in false_states.items():
        if v:
            problems.append(f"Estados inconsistentes: {k}={v}")
            actions.append("Normalizar: docker exec midas-agent-1 python -c 'import db; db.init(); print(db.normalize_states())'")

    # 5. Configuración de checkout por plan
    missing_paypal = [p for p in PLANS if not os.environ.get(f"PAYPAL_{p.upper()}", "").strip()]
    if missing_paypal:
        problems.append(f"Planes sin enlace PayPal propio: {','.join(missing_paypal)} (checkout bloquea PayPal en vez de cobrar monto errado)")
        actions.append("Completar PAYPAL_<PLAN> en .env.prod con el enlace NCP del monto exacto de cada plan.")
    if revenue["review"]:
        actions.append(f"Hay {revenue['review']} comprobante(s) USDT/PayPal por verificar y activar en /ops.")

    # 6. Experimento A/B semanal
    ab_eval: dict = {}
    if db_ok:
        try:
            ab_eval = prompts.evaluate_experiment()
            now = datetime.now(UTC)
            if now.weekday() == 0:
                prompts.append_weekly_to_prompt_md()
        except Exception as exc:
            ab_eval = {"error": type(exc).__name__}

    # Salud base determinística (0-100)
    score = 100
    if not db_ok:
        score -= 50
    if not gh.get("ok"):
        score -= 20
    if not mc["ready"]:
        score -= 15
    elif brevo_live and not brevo_live.get("ok"):
        score -= 20
    if imap_info["configured"] == "1" and imap_info["ok"] != "1":
        score -= 10
    if fails >= 2:
        score -= 15
    if disk_pct >= 85:
        score -= 15
    if missing_paypal:
        score -= 5
    score = max(0, min(100, score))

    report = {
        "timestamp": now_iso(t0),
        "salud": score,
        "problemas": problems,
        "acciones": list(dict.fromkeys(actions))[:8],
        "chequeos": {
            "postgres": db_ok,
            "gemini": gh,
            "mail": mc,
            "brevo_live": brevo_live,
            "backlog_queued_sin_borrador": backlog_sin_borrador,
            "imap": imap_info,
            "disco_pct": disk_pct,
            "meminfo_kb": mem_info,
            "fallos_consecutivos": fails,
            "estados_falsos": false_states,
            "paypal_planes_faltantes": missing_paypal,
        },
        "facturacion": revenue,
        "runs_recientes": [
            {k: (str(v) if k in ("started_at", "finished_at") else (v[:400] if k == "summary" else v)) for k, v in r.items()}
            for r in runs
        ],
        "msgs_por_estado": msgs_by_status,
        "leads_por_estado": leads_by_status,
        "experimento_ab": ab_eval,
    }

    if llm.enabled():
        prompt = (
            "Eres el ingeniero de guardia de MIDAS. Con este diagnóstico determinístico, devuelve SOLO JSON "
            '{"resumen":"1 frase","prioridades":["acción concreta 1","acción 2","acción 3"]} sin markdown. '
            "No inventes métricas ni ingresos.\n" + json.dumps(report, ensure_ascii=False, default=str)[:6000]
        )
        obj = llm.json_obj(llm.chat([{"role": "user", "content": prompt}], 350, 0.2, json_mode=True, timeout=10))
        if obj:
            report["llm_resumen"] = obj
    return report


def now_iso(dt: datetime) -> str:
    return dt.isoformat()


def main() -> None:
    try:
        report = collect()
    except Exception as exc:
        report = {
            "timestamp": datetime.now(UTC).isoformat(),
            "salud": 0,
            "problemas": [f"selfcheck abortó: {type(exc).__name__}: {exc}"],
            "acciones": ["Ejecutar manualmente: docker exec midas-agent-1 python -u selfcheck.py"],
        }
    print(json.dumps(report, ensure_ascii=False, indent=2, default=str))


if __name__ == "__main__":
    main()
