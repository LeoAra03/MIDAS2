# MIDAS Technologies — Plan comercial de 30 días (orientado a ingresos reales)

**Inicio:** 2026-12-05 · **Horizonte:** 2027-01-04 · **Fuente de precios:** `server/catalog.ts` (9 planes, `p05` $5 USD entrada → `p690` $690 USD pago único total).

> Regla de oro: **ninguna promesa falsa**. Todo porcentaje de ahorro de PDF se mide en bytes en cada orden; ningún diagnóstico promete certificación SOC 2/ISO propia; `p690` se comunica siempre como pago único total (no seña ni suscripción).

---

## 1. Las 3 métricas diarias en `/ops/` (revisión de 5 minutos cada mañana, junto a `/root/DIAGNOSTICO.txt` de las 04:17)

1. **Envíos y salud de entrega** — `Enviados hoy / DAILY_CAP` (7d móvil) + rebotes duros/quejas en Brevo (`/var/log/midas-bounces.log`).
   - *Semáforo*: rebote duro < 2% y spam = 0%. Si rebote ≥ 2% o hay 1 queja de spam → **bajar `DAILY_CAP` a 5 y pausar fuentes con peor tasa de rebote** antes de redactar más.
2. **Respuestas y visitas atribuidas** — `Respuestas 7d / Envíos 7d` + visitas reales `?o=` (`clicked_at`) y diagnósticos inbound (`inbound_leads`).
   - *Semáforo*: meta piso ≥ 4% de respuesta sobre envíos maduros (≥5 días). Toda respuesta se contesta en **< 4 h hábiles** con una propuesta concreta del catálogo.
3. **Ingresos y caja por confirmar** — `Ventas PAID 7d (USD)` + órdenes `REVIEW` pendientes de activar (USDT / PayPal).
   - *Acción*: verificar y activar todo `REVIEW` el mismo día; ningún comprobante válido debe esperar > 12 h.

---

## 2. Metas semanales medibles (embutido de entrada `p05` / `p29` → ascenso a `p120` / `p79` / `p350` / `p690`)

Las metas son **objetivos de gestión**, no resultados garantizados. Se mide lo real en `/ops/` y `PROMPT.md` §5.

| Semana | Foco operativo | `DAILY_CAP` máx. | Leads nuevos verificados MX | Primeros envíos + seguimientos | Visitas reales (`?o=` + directas medidas) | Respuestas | Diagnósticos con correo (`inbound_leads`) | Meta de ventas (órdenes PAID) |
|---|---|---:|---:|---:|---:|---:|---:|---|
| **S1** (05–11 dic) | Higiene de remitente + baseline A/B (`A` fricción portal vs `B` chequeo local). Sin subir volumen hasta rotar Brevo y confirmar rebote < 2%. | 10–15 | 80 | 70–100 | ≥ 12 | ≥ 4 | ≥ 5 | **≥ 6 × `p05` ($30) + 1 × `p29` o `p120`** ($59–$150 USD) |
| **S2** (12–18 dic) | Alcanzar 40 envíos maduros por variante (o extender sin declarar ganador falso). Ofrecer `p79` a quienes pregunten por tareas repetitivas. | 15–20* | 100 | 100–130 | ≥ 20 | ≥ 6 | ≥ 8 | **≥ 10 × `p05` + 1 servicio ≥ $79** (≥ $129 USD) |
| **S3** (19–25 dic) | Aplicar ganador A/B 80/20 si cumplió muestra + Fisher/mejora ≥ 15%. Secuencia de ascenso: quien compró `p05` o pidió informe recibe propuesta de `p120` o `p79`. | 20–25* | 120 | 130–160 | ≥ 28 | ≥ 8 | ≥ 10 | **≥ 12 × `p05` + 2 servicios (p. ej. `p120` + `p190`)** (≥ $370 USD) |
| **S4** (26 dic–04 ene) | Cierre de pipeline tibio (respuestas sin compra) con alcance cerrado por escrito y fecha de inicio. Presentar `p350`/`p690` sólo con diagnóstico previo y brief firmado. | 25* | 100 | 120–150 | ≥ 30 | ≥ 8 | ≥ 12 | **≥ 1 proyecto `p350` o `p690` + pack/servicios de entrada** (≥ $500–$900 USD) |

\* **Regla para subir volumen**: `DAILY_CAP` sólo sube +5/día si los últimos 7 días tuvieron **rebote duro < 2%**, **0 quejas de spam**, tasa de respuesta ≥ 3% y SPF/DKIM/DMARC del remitente en verde. Nunca superar el límite diario de la cuenta Brevo activa. `GUESS_INFO_EMAIL=0` permanece fijo (sin adivinar casillas).

---

## 3. Embudo y qué decir en cada etapa (copy honesto que vende)

1. **Captación sin fricción (`/playground/`)**: analiza peso, páginas, cifrado, metadatos, scripts y densidad **100% local**. CTA primario: *“Medir mi PDF gratis (sin subirlo)”*.
2. **Captura de correo con consentimiento**: envía sólo las métricas (bytes, páginas, semáforo de 6 puntos), nunca el archivo ni su nombre. Opt-in comercial es **casilla separada y opcional**; sin opt-in no entra a secuencia fría.
3. **Conversión inmediata (`p05` · $5 USD / $4.990 CLP)**: 20 PDFs de hasta 50 MB, activación automática con MercadoPago, borrado a las 24 h o purga inmediata.
4. **Ascenso por evidencia**:
   - Rebotes por peso / procesos manuales con documentos → `p29` ($29, 24 h) o `p79` ($79, flujo n8n/Make en 72 h).
   - Sitio sin DMARC, cabeceras débiles o puertos expuestos → `p120` ($120, 6 puntos con evidencia reproducible en 48 h).
   - Atención repetitiva por WhatsApp/Telegram → `p190` ($190, 120 h) → `p350` ($350, RAG + 2 flujos en 168 h).
   - Web + pagos + agente juntos → `p690` ($690 USD / $660.000 CLP, **pago único total**, 240 h, costos de terceros del cliente no incluidos).
5. **Garantía concreta**: devolución del 100% si antes de ejecutar se determina que el alcance no se puede cumplir; 7 días de ajustes sobre el alcance escrito en desarrollos y automatizaciones.

---

## 4. Revisión semanal (lunes, tras el corte automático 04:30 de `selfcheck.py` / `prompts.py`)

- [ ] Leer `/root/DIAGNOSTICO.txt`: salud 0–100, `REVIEW` pendientes, falsos estados = 0, planes sin PayPal.
- [ ] Verificar espacio en disco (`< 65%` exigido antes de `apt upgrade` / `fail2ban`) y resultado de `restore-check.sh`.
- [ ] Revisar tabla A/B en `PROMPT.md` §5: ¿hay ≥ 40 envíos maduros por variante? Si no, **no declarar ganador**.
- [ ] Contabilizar ingresos por plan (`"Order".plan`) y canal (`provider`), no sólo cantidad de leads.
- [ ] Revisar objeciones reales de respuestas IMAP y ajustar la hipótesis retadora de la semana siguiente en `PROMPT.md`.

---

## 5. Bloqueadores comerciales a resolver por el dueño (fuera del código)

1. **Rotación de secretos** (comandos exactos en la sección de rotación del cierre / `README.md`): Brevo, contraseña root + volver a SSH sólo por llave, token + webhook secret de MercadoPago en cuenta comercial, R2 y revocación del PAT de GitHub expuesto.
2. **DNS `midas-tech.duckdns.org`** → `138.68.17.10` (guardar token en `/root/.duckdns.token` con `chmod 600` o actualizar en panel DuckDNS) y apuntar el webhook de MercadoPago a `https://midas-tech.duckdns.org/v1/webhooks/mp`.
3. **Correo comercial público** (`SUPPORT_EMAIL`, p. ej. `soporte@<dominio-propio>`) y dominio propio con SPF/DKIM/DMARC para escalar de DuckDNS/Gmail a dominio corporativo.
4. **Número WhatsApp comercial** (`NEXT_PUBLIC_WHATSAPP` en GitHub Variables) para activar el botón de WhatsApp en home y soporte.
5. **Definir cuenta bancaria de retiro / titular comercial de MercadoPago y PayPal** y política de boleta/factura según jurisdicción del cliente.
