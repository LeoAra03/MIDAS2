# Correo

## Diagnóstico ya cerrado

- SMTP 587 y 465: timeout desde el contenedor y desde el host. Bloqueo del
  proveedor, no de IPv6. No vuelvas a probar IPv4 fijo como solución.
- IMAP 993 conecta. La lectura funciona con App Password válida.
- `[Errno 101]` era la cola IPv6 de `create_connection`; el error real de IPv4
  es `TimeoutError`.

## Canal

Salida por Brevo HTTPS 443 (`POST /v3/smtp/email`, `api-key`). Respaldo SMTP
sólo si Brevo no está configurado.

- Brevo primero, siempre. Un `OSError`/`TimeoutError` de SMTP no debe gastar el
  turno si hay clave.
- Canal usado se escribe legible en `agt_msgs.error` (`via=brevo` / `via=smtp`).
- 401/402/535 de operador: no quemar `tries`, conservar borrador.

## Remitente

`SENDER_EMAIL` = Gmail verificado en Brevo. `REPLY_TO` = el mismo buzón.
Mientras `midas-tech.tech` no esté delegado no hay DKIM propio: DuckDNS no
sirve TXT ni CNAME.

## Lectura

- `(SINCE 7d)` en sólo lectura, nunca `(UNSEEN)`: si lees desde el teléfono, el
  agente nunca ve la respuesta.
- `scan` antes de `followups` en el planner.
- Seguimientos 2/3 bloqueados si IMAP está configurado y falla auth.

## Reintento de `failed`

Sólo `where status='failed' and sent_at is null`. Los 36 fallidos del 1-dic son
535 de autenticación, nunca se enviaron: recuperables.

## Escalada de volumen

`DAILY_CAP` se queda en 15 hasta rebote <2%, 0 quejas, respuesta ≥3%.
