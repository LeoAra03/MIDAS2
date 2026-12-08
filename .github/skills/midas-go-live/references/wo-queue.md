# Cola

| WO | Qué | Cierra con |
|---|---|---|
| F0 | Parches del gate, disco, limpieza de sintéticas | C14 C19 C25 C33 C35 verdes |
| W1 | Canal Brevo HTTPS + fallback + no quemar tries | C20 C22 C38 |
| W2 | Redes declaradas en `compose.agent.yaml` + healthcheck | C12 estable tras recrear |
| W4 | `priceUsd` siempre persistido + backfill `suelto` | C37 |
| W3 | Dockerfile multi-stage <400 MB | C25 sostenido |
| W5 | `make clean-test-orders` idempotente | C35 tras doble corrida |
| W6 | RUNBOOK + BITACORA, revocar `arena_key.pub` | revisión humana |

## F0

```bash
apt-get -s purge libllvm18 libclang1-18 libclang-cpp18   # simular primero
apt-get autoremove --purge -y
journalctl --vacuum-size=20M
truncate -s 0 /var/log/syslog.1 /var/log/kern.log.1 /var/log/dmesg.0
apt-get clean; rm -rf /var/lib/apt/lists/*
df -h /
```

Si la simulación propone sacar docker, node, postgres o el kernel: no aplicar
ese paquete.

Limpieza de sintéticas (conserva `manual_test_001`):

```sql
delete from jobs where order_id::text in (select id from "Order" where "publicRef" like 'MD-%' and "mpPaymentId" is null);
delete from "Order" where "publicRef" like 'MD-%' and "mpPaymentId" is null;
```

Si el disco no baja de 75% con esto, se anota como insumo de W3 y se sigue con
W1. No se borran datos para forzar el número.

## Puerta B

```sql
select
 (select count(*) from "Order" where status='PAID' and "mpPaymentId" is not null) as ventas_reales,
 (select coalesce(sum("priceUsd"),0) from "Order" where status='PAID' and "mpPaymentId" is not null) as usd,
 (select count(*) from agt_leads where status in ('replied','converted')) as respuestas,
 (select count(*) from agt_msgs where status='sent' and sent_at > now()-interval '7 days') as enviados_7d,
 (select count(*) from agt_leads where replied_at > now()-interval '7 days') as respuestas_7d;
```

GO comercial: `ventas_reales >= 1` o `respuestas >= 1`. Tasa de respuesta con
menos de 50 enviados no se lee.

La primera venta entra por la auditoría de $29, no por el pack de $5.
