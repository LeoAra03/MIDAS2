"""Lee PROMPT.md, asigna variantes A/B de forma determinista y evalúa resultados semanales."""

from __future__ import annotations

import json
import math
import os
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import db

PROMPT_PATH = Path(os.environ.get("PROMPT_FILE") or (Path(__file__).resolve().parent.parent / "PROMPT.md"))
MIN_SAMPLE = int(os.environ.get("AB_MIN_SAMPLE", "40"))
MATURE_DAYS = int(os.environ.get("AB_MATURE_DAYS", "5"))
_BLOCK_RE = re.compile(r"<!--\s*MIDAS_VARIANTS_JSON\s*(\{.*?\})\s*-->", re.S)

DEFAULT_SPEC: dict[str, Any] = {
    "version": "writer_v3",
    "control": "A",
    "challenger": "B",
    "winner": None,
    "variants": {
        "A": {
            "label": "Control v3 · fricción de portal",
            "hypothesis": "Fricción concreta de peso en portales.",
            "subject_tpl": "{empresa}: límite de peso en tus PDFs",
            "opening_tpl": "En equipos de {vertical} los PDFs escaneados suelen rebotar por peso en portales o correo.",
            "offer": "20 PDFs por $5 USD con borrado a las 24 h. Mide tu archivo gratis sin subirlo: {link}",
            "status": "active",
        },
        "B": {
            "label": "Retadora W49 · chequeo local",
            "hypothesis": "Chequeo local sin subir documentos reduce objeción de confidencialidad.",
            "subject_tpl": "¿Tus PDFs pasan el límite del portal, {empresa}?",
            "opening_tpl": "Este chequeo gratuito corre en tu navegador y mide peso, páginas y límites de 10/20/25 MB sin subir el documento.",
            "offer": "Para optimizar un lote completo, 20 PDFs cuestan $5 USD con borrado en 24 h. Pruébalo aquí: {link}",
            "status": "testing",
        },
    },
}


def load_spec() -> dict[str, Any]:
    try:
        text = PROMPT_PATH.read_text(encoding="utf-8")
        m = _BLOCK_RE.search(text)
        if m:
            data = json.loads(m.group(1))
            if isinstance(data.get("variants"), dict) and data["variants"]:
                db_winner = ""
                try:
                    db_winner = db.setting("ab_winner", "")
                except Exception:
                    db_winner = ""
                if db_winner and db_winner in data["variants"]:
                    data["winner"] = db_winner
                return data
    except Exception:
        pass
    return dict(DEFAULT_SPEC)


def variant_for_lead(lead_id: int) -> str:
    spec = load_spec()
    winner = spec.get("winner")
    keys = sorted(k for k, v in spec["variants"].items() if v.get("status") in ("active", "testing", "winner"))
    if not keys:
        return "A"
    if winner and winner in spec["variants"]:
        others = [k for k in keys if k != winner]
        # 80% ganador / 20% retadora: lead_id % 5 == 0 explora.
        if others and lead_id % 5 == 0:
            return others[lead_id % len(others)]
        return str(winner)
    control = str(spec.get("control", "A"))
    challenger = str(spec.get("challenger", "B" if "B" in keys else control))
    return control if lead_id % 2 == 0 else challenger


def experiment_metrics(mature_days: int = MATURE_DAYS) -> dict[str, dict[str, Any]]:
    """Métricas por variante sobre correos paso 1 enviados y madurados.

    Las ventas van en una consulta aparte: subconsultas correlacionadas dentro de un
    `group by 1` hacen que PostgreSQL responda GroupingError.
    """
    base = """
        with first_msgs as (
          select distinct on (m.lead_id)
            m.id, m.lead_id, m.variant, m.sent_at, m.clicked_at, m.opened_at,
            l.replied_at, l.status as lead_status
          from agt_msgs m join agt_leads l on l.id = m.lead_id
          where m.status = 'sent' and m.sent_at is not null and coalesce(m.step, 1) = 1
          order by m.lead_id, m.id asc
        )
    """
    rows = db.qd(
        base + """
        select
          coalesce(nullif(f.variant, ''), 'A') as variant,
          count(*) as sent_total,
          count(*) filter (where f.sent_at < now() - make_interval(days => %s)) as sent_mature,
          count(*) filter (where f.clicked_at is not null and f.sent_at < now() - make_interval(days => %s)) as visits,
          count(*) filter (where f.opened_at is not null and f.sent_at < now() - make_interval(days => %s)) as opens,
          count(*) filter (where (f.replied_at is not null or f.lead_status in ('replied','converted'))
                            and f.sent_at < now() - make_interval(days => %s)) as replies
        from first_msgs f
        group by 1
        order by 1
        """,
        (mature_days, mature_days, mature_days, mature_days),
    )
    sales_rows = db.qd(
        base + """
        select coalesce(nullif(f.variant, ''), 'A') as variant,
               count(*) as sales,
               coalesce(sum(o."priceUsd"), 0) as revenue_usd
        from first_msgs f join "Order" o on o."leadId" = f.lead_id
        where o.status = 'PAID'
        group by 1
        """,
    )
    sales = {str(r["variant"]): r for r in sales_rows}
    out: dict[str, dict[str, Any]] = {}
    for r in rows:
        key = str(r["variant"])
        n = int(r["sent_mature"] or 0)
        visits, replies = int(r["visits"] or 0), int(r["replies"] or 0)
        sold = sales.get(key) or {}
        out[key] = {
            "sent_total": int(r["sent_total"] or 0),
            "sent_mature": n,
            "visits": visits,
            "opens": int(r["opens"] or 0),
            "replies": replies,
            "sales": int(sold.get("sales") or 0),
            "revenue_usd": int(sold.get("revenue_usd") or 0),
            "visit_rate": round(visits / n, 4) if n else 0.0,
            "reply_rate": round(replies / n, 4) if n else 0.0,
        }
    return out


def _two_prop_z(x1: int, n1: int, x2: int, n2: int) -> float:
    if n1 == 0 or n2 == 0:
        return 0.0
    p = (x1 + x2) / (n1 + n2)
    denom = math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2))
    return 0.0 if denom == 0 else (x2 / n2 - x1 / n1) / denom


def evaluate_experiment() -> dict[str, Any]:
    """Evalúa control vs retadora. Promueve solo con muestra suficiente y mejora real."""
    spec = load_spec()
    metrics = experiment_metrics()
    control = str(spec.get("control", "A"))
    challenger = str(spec.get("challenger", "B"))
    a = metrics.get(control, {"sent_mature": 0, "replies": 0, "visits": 0, "reply_rate": 0.0, "visit_rate": 0.0})
    b = metrics.get(challenger, {"sent_mature": 0, "replies": 0, "visits": 0, "reply_rate": 0.0, "visit_rate": 0.0})

    decision: dict[str, Any] = {
        "control": control,
        "challenger": challenger,
        "metrics": metrics,
        "min_sample": MIN_SAMPLE,
        "promoted": None,
        "reason": "",
    }
    if int(a["sent_mature"]) < MIN_SAMPLE or int(b["sent_mature"]) < MIN_SAMPLE:
        decision["reason"] = (
            f"muestra insuficiente: {control}={a['sent_mature']}/{MIN_SAMPLE}, {challenger}={b['sent_mature']}/{MIN_SAMPLE} maduros"
        )
        return decision

    metric_key = "replies" if (int(a["replies"]) + int(b["replies"])) >= 3 else "visits"
    rate_key = "reply_rate" if metric_key == "replies" else "visit_rate"
    xa, xb = int(a[metric_key]), int(b[metric_key])
    na, nb = int(a["sent_mature"]), int(b["sent_mature"])
    z = _two_prop_z(xa, na, xb, nb)
    base_rate = float(a[rate_key])
    uplift = (float(b[rate_key]) - base_rate) / base_rate if base_rate > 0 else (1.0 if xb >= 3 else 0.0)
    significant = z >= 1.2816 or (uplift >= 0.15 and xb - xa >= 3)

    if significant:
        db.set_setting("ab_winner", challenger)
        decision["promoted"] = challenger
        decision["reason"] = f"{challenger} supera a {control} en {metric_key}: {xb}/{nb} vs {xa}/{na} (uplift={uplift:.1%}, z={z:.2f})"
    else:
        db.set_setting("ab_winner", control)
        decision["promoted"] = control
        decision["reason"] = f"se conserva {control}: {metric_key} {xa}/{na} vs {xb}/{nb} (uplift={uplift:.1%}, z={z:.2f})"
    decision["metric_used"] = metric_key
    return decision


def weekly_report_lines() -> list[str]:
    """Genera las filas Markdown de la semana actual para registrarlas en PROMPT.md."""
    iso_year, iso_week, _ = datetime.now(UTC).isocalendar()
    week = f"{iso_year}-W{iso_week:02d}"
    spec = load_spec()
    metrics = experiment_metrics()
    ev = evaluate_experiment()
    lines = [f"### Registro {week}", "", f"Decisión automática: {ev['reason']}", ""]
    for var, m in sorted(metrics.items()):
        label = spec["variants"].get(var, {}).get("label", var)
        hyp = spec["variants"].get(var, {}).get("hypothesis", "")
        lines.append(
            f"| {week} | {var} ({label}) | {hyp} | {m['sent_mature']} (total {m['sent_total']}) | "
            f"{m['visits']} ({m['visit_rate']:.1%}) | {m['replies']} ({m['reply_rate']:.1%}) | "
            f"{m['sales']} / ${m['revenue_usd']} | {ev['reason']} |"
        )
    return lines


def append_weekly_to_prompt_md() -> bool:
    """Añade el registro semanal a PROMPT.md una vez por semana ISO (idempotente)."""
    try:
        text = PROMPT_PATH.read_text(encoding="utf-8")
        lines = weekly_report_lines()
        header = lines[0]
        if header in text:
            return False
        db.set_setting("ab_last_logged_week", header)
        updated = text.rstrip() + "\n\n" + "\n".join(lines) + "\n"
        PROMPT_PATH.write_text(updated, encoding="utf-8")
        return True
    except Exception:
        return False
