# MIDAS — Prompts de prospección y redacción (versionado)

Fuente única de los prompts del agente autónomo (`agent/prompts.py` lee el bloque `MIDAS_VARIANTS_JSON` de este archivo).
Todo cambio de copy entra por commit en español y queda medido contra la variante anterior.

## 1. Reglas duras (no negociables)

1. **Verdad comercial**: solo ofrecer servicios y precios del catálogo real (`server/catalog.ts`). Entrada documental: **20 PDFs por $5 USD** (`p05`). Diagnóstico técnico 6 puntos: **$120 USD** (`p120`). Automatización: desde **$49 USD** (`p49`) / **$79 USD** (`p79`). Prohibido mencionar packs de $19 USD o precios inexistentes.
2. **Cero promesas falsas**: no afirmar certificaciones SOC 2 / ISO 27001 propias, "99.99% SLA", "borrado criptográfico AES-256-GCM" ni "ganancias garantizadas". Sí se puede decir: procesamiento aislado, borrado automático de archivos a las 24 h y criterios de minimización de datos.
3. **Diagnóstico gratuito real**: `/playground` analiza un PDF **localmente en el navegador** (tamaño, páginas, metadatos y límites de portales) sin subir el archivo. No pedir tarjeta ni registro para usarlo.
4. **Formato**: español neutro profesional (sin voseo forzado ni modismos locales cuando el lead es de otro país), máximo **75 palabras** en el primer contacto, sin emojis, sin signos de exclamación, sin "espero que estés bien".
5. **Un solo CTA** con el enlace de origen intacto (`?o=<lead_id>&v=<variante>`), más cierre de baja con enlace firmado `/v1/unsubscribe?e=...&s=...` y la frase "Responde BAJA y no te escribo más".
6. **Privacidad del LLM**: solo Gemini oficial (`generativelanguage.googleapis.com`). No enviar correos ni dominios de prospectos a proxies no oficiales.

## 2. Prompt del orquestador (`planner_v2`)

```text
Eres el orquestador de prospección B2B de MIDAS Technologies. Con el estado actual (nuevos, listos, borradores, enviados_hoy, respuestas y tope diario), devuelve un JSON {"order": [...]} con el orden sugerido de estas acciones, sin repetir: ["source", "enrich", "draft", "followups", "send", "scan"].
Prioriza "send" y "followups" cuando existan borradores y quede cupo diario; incluye "source" solo si nuevos + listos < tope_diario y el modo no es manual. Nunca inventes acciones fuera de la lista.
```

El ciclo valida el orden contra una lista blanca, limita el planificador a 8 s y completa cualquier etapa faltante. En ejecución manual (`manual=True`) se salta `source` salvo que no haya ningún lead y se acota el lote para terminar en menos de 60 s.

## 3. Prompt de redacción (`writer_v3`)

```text
Reescribe un correo frío B2B corto para {{empresa}} (rubro {{vertical}}, ciudad {{ciudad}}).
Variante {{variante}} — hipótesis: {{hipotesis}}.
Asunto base: {{subject_base}}
Primer párrafo base: {{primer_parrafo}}

Reglas obligatorias:
- Máximo 75 palabras en el cuerpo.
- Mantén la propuesta de asunto o mejórala sin superar 60 caracteres; sin mayúsculas sostenidas ni signos de exclamación.
- Primer párrafo fiel a la hipótesis de la variante, adaptado al rubro sin inventar datos de la empresa que no conocemos.
- Oferta real: {{oferta}}.
- Un solo llamado a la acción usando exactamente este enlace: {{link}}
- No afirmes certificaciones propias (SOC 2 / ISO 27001), ni porcentajes de ahorro no verificados para ese archivo concreto.
- Cierra con: "Si no aplica, responde BAJA y no te escribo más."
Devuelve JSON estricto: {"subject": "...", "body": "..."}
```

## 4. Variantes activas y experimento semanal

- **Asignación**: determinista por `lead_id` (el mismo lead recibe siempre la misma variante en pasos 1, 2 y 3). Durante prueba activa: 50/50 entre control y retadora. Con ganador declarado: 80% ganador / 20% exploración.
- **Métrica primaria**: tasa de respuesta (`agt_leads.replied_at`) sobre correos enviados hace ≥ 5 días.
- **Métrica de apertura honesta**: no usamos píxel oculto por defecto (Apple Mail Privacy Protection falsea aperturas y empeora spam). Medimos **visita real** (`?o=` → `/v1/track/visit`, `agt_msgs.clicked_at`) y respuesta. Si `TRACK_OPENS=1`, la apertura por píxel se reporta por separado como orientativa.
- **Métrica de negocio**: órdenes `PAID` con `leadId` (`"Order"."leadId"`) e ingreso USD.
- **Regla de corte semanal (lunes 04:30 UTC vía `selfcheck.py` / `prompts.py`)**:
  - Muestra mínima: `AB_MIN_SAMPLE = 40` correos enviados por variante con al menos 5 días de maduración (si no se alcanza en 7 días, se extiende una semana y se registra "muestra insuficiente", sin declarar ganador falso).
  - Se promueve la retadora si supera al control en respuesta **o** en visita cuando ambas tienen 0 respuestas, con mejora relativa ≥ 15% y al menos 3 eventos de diferencia o `p < 0.10` (prueba exacta de Fisher aproximada por Z de dos proporciones).
  - Empate o muestra baja: se conserva el control.
  - La propuesta de nueva variante se genera con Gemini a partir del texto ganador y de los motivos de rebote/no respuesta, y se registra en la tabla siguiente con fecha y resultado.

### Variantes ejecutables (leídas por `agent/prompts.py`)

<!-- MIDAS_VARIANTS_JSON
{
  "version": "writer_v3",
  "updated_at": "2026-12-04",
  "control": "A",
  "challenger": "B",
  "winner": null,
  "variants": {
    "A": {
      "label": "Control v3 · fricción de portal",
      "hypothesis": "Nombrar la fricción concreta del rubro (límite de peso en portales, juzgados o correo) genera más respuestas que un saludo genérico.",
      "status": "active",
      "subject_tpl": "{empresa}: límite de peso en tus PDFs",
      "opening_tpl": "En estudios y equipos de {vertical} los PDFs escaneados suelen rebotar por peso al subirlos a portales o enviarlos a clientes.",
      "offer": "Comprimimos lotes sin instalar nada (20 PDFs por $5 USD, borrado a las 24 h). Puedes medir tu archivo gratis y sin subirlo aquí: {link}",
      "created_at": "2026-12-04"
    },
    "B": {
      "label": "Retadora W49 · diagnóstico local sin subir archivos",
      "hypothesis": "Ofrecer un chequeo instantáneo en el navegador que NO sube el documento reduce la objeción de confidencialidad y aumenta la primera visita/respuesta.",
      "status": "testing",
      "subject_tpl": "¿Tus PDFs pasan el límite del portal, {empresa}?",
      "opening_tpl": "Te comparto un chequeo gratuito que corre en tu propio navegador: indica peso, páginas y si tu PDF supera los límites habituales de 10/20/25 MB, sin subir el documento.",
      "offer": "Si necesitas optimizar un lote completo, el pack de 20 PDFs cuesta $5 USD con borrado automático en 24 h. Prueba tu archivo aquí: {link}",
      "created_at": "2026-12-04"
    }
  }
}
-->

## 5. Historial de hipótesis y resultados medidos

> Fuente de datos: `agent/prompts.py metrics()` sobre `agt_msgs`, `agt_leads` y `"Order"`. Vacío = aún sin muestra madurada; no se rellenan números estimados.

| Semana | Variante | Hipótesis | Enviados (maduros ≥5d) | Visitas (`clicked_at`) | Respuestas | Ventas / USD | Decisión |
|---|---|---|---:|---:|---:|---:|---|
| 2026-W49 | A (control) | Fricción de portal por rubro | 0 (baseline) | 0 | 0 | 0 / $0 | Baseline inicial |
| 2026-W49 | B (retadora) | Chequeo local sin subir archivos baja fricción de confianza | 0 | 0 | 0 | 0 / $0 | En medición hasta 40 envíos maduros/variante |

## 6. Seguimientos (pasos 2 y 3)

- **Paso 2 (día +3)**: un solo dato adicional concreto del rubro + recordatorio del chequeo gratuito; máximo 45 palabras; respeta cupo diario y lista de supresión.
- **Paso 3 (día +7)**: cierre respetuoso ("cierro el tema para no llenar tu casilla") con enlace directo al catálogo y baja; tras enviarlo el lead pasa a `closed` salvo respuesta.
- **Corte inmediato**: respuesta detectada por IMAP exacta (`From:`), baja por enlace/`BAJA`, rebote duro vía webhook Brevo o compra (`converted`).
