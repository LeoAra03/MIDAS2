import json
import os
import llm

SITE = os.environ.get("SITE_URL", "https://midas-tech.tech").rstrip("/")
SENDER = os.environ.get("SENDER_NAME", "MIDAS Technologies")
PACK = {"dentista": "20 PDFs por 5 USD", "clinica": "20 PDFs por 5 USD",
        "contador": "100 PDFs por 19 USD", "abogado": "20 PDFs por 5 USD",
        "inmobiliaria": "100 PDFs por 19 USD"}
PAIN = {"dentista": "los presupuestos en PDF no se abren en el movil del paciente porque pesan",
        "clinica": "los expedientes escaneados superan el limite del portal y hay que rehacerlos",
        "contador": "las carpetas de respaldo del mes no entran en el drive que te da el cliente",
        "abogado": "los anexos escaneados exceden el limite del juzgado y hay que partirlos",
        "inmobiliaria": "las fichas con fotos y PDFs saturan el correo y el cliente no las abre"}
WIN = {"dentista": "un presupuesto de 8 MB queda en 600 KB y se abre en cualquier movil",
       "clinica": "un expediente de 40 MB queda en 2 MB sin perder la letra chica",
       "contador": "una carpeta de 300 MB queda en 15 MB y se sube sin cortes",
       "abogado": "un escrito de 30 MB queda en 1,5 MB con el texto intacto",
       "inmobiliaria": "una ficha de 25 MB queda en 1 MB y entra en cualquier correo"}

S1 = """Hola {saludo}:

En {empresa} {pain}.

Se resuelve por lote: {pack}, sin instalar nada, borrado a las 24 h. {win}.

Te hago un diagnostico de 6 puntos gratis, sin tarjeta, y te digo cuanto peso podes sacar: {link}

Te lo agendo?
{SENDER}

PD: el demo se ve en {site}/playground
Responde BAJA y no te escribo mas."""

S2 = """{saludo}, sumo un dato concreto: {win}.

El diagnostico de 6 puntos sigue abierto y no cuesta nada: {link}

Si no es para {empresa}, decime y no insisto."""

S3 = """{saludo}, cierro el tema para no llenarte la casilla.

Cuando necesites bajar el peso de los PDFs: {link}

Suerte con {empresa}."""

def generate(lead, step=1):
    empresa = lead[1] or "tu equipo"
    saludo = empresa[:45]
    vertical = (lead[2] if len(lead) > 2 else None) or "contador"
    link = f"{SITE}/?o={lead[0]}"
    if step == 1:
        subj = f"{empresa[:38]}: tus PDFs pesan de mas"
        body = S1.format(saludo=saludo, empresa=empresa, pain=PAIN.get(vertical, PAIN["contador"]),
                         pack=PACK.get(vertical, PACK["contador"]),
                         win=WIN.get(vertical, WIN["contador"]), link=link, site=SITE, SENDER=SENDER)
    elif step == 2:
        subj = "Re: " + (lead[8] if len(lead) > 8 and lead[8] else f"{empresa[:38]}: tus PDFs pesan de mas")
        body = S2.format(saludo=saludo, empresa=empresa,
                         win=WIN.get(vertical, WIN["contador"]), link=link)
    else:
        subj = f"{saludo[:38]}, cierro el tema"
        body = S3.format(saludo=saludo, empresa=empresa, link=link)
    if not llm.enabled():
        return subj, body
    prompt = ("Reescribe este correo en frio de venta B2B. Reglas: maximo 70 palabras, tono de colega "
              "directo, espanol de Espana, sin emojis, sin exclamaciones, sin 'espero que estes bien'. "
              "Un solo llamado a la accion, con el enlace intacto, y la linea de BAJA al final.\n\n"
              f"Empresa: {empresa} ({vertical})\nCorreo base:\n{body}\n\n"
              'Devuelve JSON: {"subject":"...","body":"..."}')
    obj = llm.json_obj(llm.chat([{"role": "user", "content": prompt}], 800))
    if obj and obj.get("subject") and obj.get("body"):
        b = obj["body"]
        if "BAJA" not in b:
            b += "\nResponde BAJA y no te escribo mas."
        if link not in b:
            b += "\n" + link
        return obj["subject"][:110], b
    return subj, body
