import json
import os
import llm

SITE = os.environ.get("SITE_URL", "https://midas-leoara.duckdns.org")
SENDER = os.environ.get("SENDER_NAME", "MIDAS Technologies")
PLAN = {"dentista": "20 PDFs por 5 USD", "clinica": "20 PDFs por 5 USD",
        "contador": "100 PDFs por 19 USD", "abogado": "20 PDFs por 5 USD",
        "inmobiliaria": "100 PDFs por 19 USD"}
HOOK = {"dentista": "las fichas y presupuestos en PDF suelen rebotar en los portales por peso",
        "clinica": "los expedientes escaneados se vuelven pesados y frenan el envío",
        "contador": "las carpetas mensuales de respaldo pesan demasiado para subirlas",
        "abogado": "los escritos y anexos escaneados exceden el límite de los portales",
        "inmobiliaria": "las carpetas de propiedades con fotos y PDFs saturan el correo"}

TPL = """Hola {nombre}:

Trabajo con equipos donde {hook}.

MIDAS comprime PDFs por lote sin perder legibilidad: {plan}, borrado automático en 24 horas, sin instalar nada.

Si te sirve, te activo 3 archivos de prueba sin costo hoy mismo: {sitio}

¿Te envío el detalle?
{SENDER}
Responde BAJA y no te escribo más."""

def generate(lead, step=1):
    nombre = (lead[1] or "equipo").split(" ")[0]
    vertical = lead[6] or "contador"
    if step == 1:
        subj = f"PDFs livianos para {lead[1]}"
    else:
        subj = "Re: " + (lead[8] or f"PDFs livianos para {lead[1]}")
    body = TPL.format(nombre=nombre, hook=HOOK.get(vertical, "los PDFs pesados frenan los envíos"),
                      plan=PLAN.get(vertical, "20 PDFs por 5 USD"), sitio=SITE, SENDER=SENDER)
    if not llm.enabled():
        return subj, body
    prompt = ("Reescribe este correo en frio para vender compresión de PDF. Máximo 90 palabras, tono directo, "
              "sin emojis, sin sonar a plantilla. Mantén el enlace y la línea de BAJA.\n\n"
              f"Empresa: {lead[1]} ({lead[7]})\nCorreo base:\n{body}\n\n"
              'Devuelve JSON: {"subject":"...","body":"..."}')
    obj = llm.json_obj(llm.chat([{"role": "user", "content": prompt}], 900))
    if obj and obj.get("subject") and obj.get("body"):
        return obj["subject"][:120], obj["body"]
    return subj, body
