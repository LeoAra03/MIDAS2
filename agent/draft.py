"""Redacción de correos paso 1/2/3 con Gemini + plantillas seguras y validación de precios/claims."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from typing import Any

import llm
import mail
import prompts

SITE = mail.SITE
SENDER = os.environ.get("SENDER_NAME", "MIDAS Technologies")
WRITER_VERSION = "writer_v3"
ALLOWED_PRICES = {"5", "29", "49", "79", "120", "190", "350", "450", "690"}
FORBIDDEN_CLAIMS = (
    "soc 2 type ii",
    "soc2 certificad",
    "iso 27001 certificad",
    "certificados en iso",
    "99.99%",
    "99,99%",
    "100 usd a la hora",
    "ingresos garantizados",
    "ahorro garantizado",
    "aes-256-gcm",
    "authme",
)
VERTICAL_LABEL = {
    "dentista": "odontología",
    "clinica": "clínicas",
    "contador": "contabilidad",
    "abogado": "estudios jurídicos",
    "inmobiliaria": "corredoras e inmobiliarias",
}
PAIN = {
    "dentista": "los presupuestos y fichas con imágenes pesan demasiado para enviarlos al paciente",
    "clinica": "los expedientes escaneados superan el límite de los portales de aseguradoras",
    "contador": "las carpetas de balances y respaldos tributarios superan el límite de carga de los portales",
    "abogado": "los escritos y anexos escaneados exceden el tamaño permitido por los portales judiciales",
    "inmobiliaria": "las fichas con fotos y planos saturan el correo del cliente",
}
WIN = {
    "dentista": "un presupuesto ilustrado queda liviano para abrirlo en el móvil sin perder legibilidad",
    "clinica": "un expediente extenso se sube sin cortes manteniendo legible la letra chica",
    "contador": "un lote de balances se entrega dentro del límite del portal sin rehacer archivos uno por uno",
    "abogado": "un escrito con anexos entra en el límite del portal judicial manteniendo el texto legible",
    "inmobiliaria": "una ficha con planos se envía por correo sin que rebote por tamaño",
}


@dataclass
class DraftResult:
    subject: str
    body: str
    variant: str
    prompt_version: str
    llm_model: str


def _fmt(tpl: str, lead: dict[str, Any], link: str) -> str:
    empresa = str(lead.get("name") or "tu equipo").strip()[:45]
    vertical_raw = str(lead.get("vertical") or "contador")
    vertical = VERTICAL_LABEL.get(vertical_raw, vertical_raw)
    return tpl.format(empresa=empresa, vertical=vertical, link=link).strip()


def _violates_rules(subject: str, body: str, link: str) -> str:
    low = f"{subject}\n{body}".lower()
    for claim in FORBIDDEN_CLAIMS:
        if claim in low:
            return f"claim prohibido: {claim}"
    for price in re.findall(r"(?:\$|usd\s*)(\d+)", low):
        if price not in ALLOWED_PRICES:
            return f"precio fuera de catálogo: {price}"
    if link not in body:
        return "enlace de origen ausente"
    if "baja" not in low:
        return "sin línea de baja"
    words = len(body.split())
    if words > 125 or words < 20:
        return f"longitud fuera de rango ({words} palabras)"
    if "!" in subject or "!" in body:
        return "signos de exclamación"
    return ""


def generate(lead: dict[str, Any], step: int = 1) -> DraftResult:
    lead_id = int(lead["id"])
    empresa = str(lead.get("name") or "tu equipo").strip()
    vertical = str(lead.get("vertical") or "contador")
    spec = prompts.load_spec()
    variant = prompts.variant_for_lead(lead_id)
    vdef = spec["variants"].get(variant) or spec["variants"].get("A") or prompts.DEFAULT_SPEC["variants"]["A"]
    link = f"{SITE}/?o={lead_id}&v={variant}"
    demo_link = f"{SITE}/playground/?o={lead_id}&v={variant}"
    unsub = mail.unsubscribe_url(str(lead.get("email") or "")) if lead.get("email") else ""
    footer = (
        f"\n\n{SENDER} · MIDAS Technologies (operación remota, Chile / LATAM)\n"
        f"Te escribo por tu correo profesional publicado para contacto comercial. Privacidad: {SITE}/privacidad/\n"
        "Si no aplica, responde BAJA y no te escribo más."
        + (f"\nBaja directa en un clic: {unsub}" if unsub else "")
    )

    if step == 1:
        subj_base = _fmt(str(vdef["subject_tpl"]), lead, demo_link)[:72]
        opening = _fmt(str(vdef["opening_tpl"]), lead, demo_link)
        offer = _fmt(str(vdef["offer"]), lead, demo_link)
        body_base = f"Hola, equipo de {empresa[:45]}:\n\n{opening}\n\n{offer}{footer}"
        if not llm.enabled():
            return DraftResult(subj_base, body_base, variant, WRITER_VERSION, "template:llm_disabled")

        prompt = (
            f"Redacta un correo frío B2B para {empresa[:60]} (rubro {vertical}, ciudad {lead.get('city') or 'su ciudad'}).\n"
            f"Variante {variant} — hipótesis: {vdef.get('hypothesis', '')}\n"
            f"Asunto base: {subj_base}\n"
            f"Primer párrafo base: {opening}\n"
            f"Oferta real permitida: {offer}\n"
            f"Dolor típico del rubro (opcional): {PAIN.get(vertical, PAIN['contador'])}.\n"
            "Reglas: máximo 75 palabras en el cuerpo (sin contar despedida ni baja), español neutro profesional, "
            "sin emojis, sin signos de exclamación, sin 'espero que estés bien', sin inventar datos de la empresa, "
            "sin mencionar certificaciones SOC 2 o ISO 27001 propias ni porcentajes de ahorro no medidos. "
            f"Incluye exactamente este enlace: {demo_link}\n"
            "Termina el cuerpo con la línea: Si no aplica, responde BAJA y no te escribo más.\n"
            'Devuelve JSON estricto: {"subject":"...","body":"..."}'
        )
        raw = llm.chat(
            [{"role": "system", "content": "Eres redactor B2B sobrio y preciso de MIDAS Technologies. Cumples las reglas al pie de la letra."},
             {"role": "user", "content": prompt}],
            650,
            0.45,
            json_mode=True,
            timeout=12,
        )
        obj = llm.json_obj(raw) or {}
        subject = " ".join(str(obj.get("subject") or "").split())[:72]
        core = str(obj.get("body") or "").strip()
        if subject and core:
            candidate = f"{core}\n\n{SENDER}" + (f"\nBaja directa: {unsub}" if unsub else "")
            if "baja" not in core.lower():
                candidate = f"{core}\n\nSi no aplica, responde BAJA y no te escribo más.\n\n{SENDER}" + (f"\nBaja directa: {unsub}" if unsub else "")
            reason = _violates_rules(subject, core, demo_link)
            if not reason:
                return DraftResult(subject, candidate, variant, WRITER_VERSION, llm.last_model or "gemini")
        return DraftResult(subj_base, body_base, variant, WRITER_VERSION, "template:fallback_guard")

    if step == 2:
        win = WIN.get(vertical, WIN["contador"])
        subj = f"Re: {_fmt(str(vdef['subject_tpl']), lead, demo_link)[:56]}"
        body = (
            f"Hola, equipo de {empresa[:45]}:\n\n"
            f"Un dato concreto para su rubro: {win}.\n"
            f"El chequeo gratuito en navegador sigue disponible sin subir archivos: {demo_link}\n"
            f"Si no es prioridad, responde BAJA y cierro el tema.{footer}"
        )
        return DraftResult(subj[:78], body, variant, WRITER_VERSION, "followup_v2")

    subj = f"Cierro el tema, {empresa[:38]}"
    body = (
        f"Hola, equipo de {empresa[:45]}:\n\n"
        f"Cierro el tema para no llenar su casilla. Cuando necesiten optimizar PDFs o automatizar un flujo, "
        f"el catálogo con precios cerrados está aquí: {link}\n"
        f"Saludos.{footer}"
    )
    return DraftResult(subj[:78], body, variant, WRITER_VERSION, "followup_v3")
