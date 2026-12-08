# Gate

Vive en `ops/go-live.sh`, versionado, con `/root/go-live.sh` como symlink.
Podés editarlo: es el contrato, y debe seguir siendo honesto.

## Parches pendientes (F0)

```bash
sed -i 's|order_id=(select id from|order_id::text=(select id from|' /root/go-live.sh
```

C14 pasa a canal configurado:

```bash
BK=$(grep '^BREVO_API_KEY=' .env.prod | cut -d= -f2- | tr -d ' \r')
if [ -n "$BK" ]; then p C14 "canal Brevo HTTPS configurado"
elif grep -q '^SMTP_HOST=' .env.prod; then n C14 "solo SMTP (puertos filtrados)"
else f C14 "sin canal de envio"; fi
```

C19 pasa a API por 443:

```bash
BC=$(curl -s -o /dev/null -w '%{http_code}' -m 10 -H "api-key: $BK" https://api.brevo.com/v3/account)
[ "$BC" = "200" ] && p C19 "API Brevo 200" || f C19 "API Brevo HTTP $BC"
```

C33 sigue la `downloadUrl` firmada (el contrato real de `/v1/jobs/:id`):

```bash
DL=$(curl -s -m 10 -H "x-job-token: $JT" "https://$DOM/v1/jobs/$JID" | grep -o '"downloadUrl":"[^"]*"' | cut -d'"' -f4)
CT=$(curl -s -L -m 20 -o /tmp/gl.out -w '%{content_type}' "https://$DOM$DL")
```

Cerrar siempre con `bash -n /root/go-live.sh`.

## Lo que el gate no perdona

- C01/C02: el A debe ser `138.68.17.10` y no debe haber AAAA ajeno.
- C11: `sites.caddy` con llaves `{...}` de placeholder lo deja en Restarting.
- C35: las sintéticas no pueden quedar; la histórica `manual_test_001`
  (con `mpPaymentId`) se conserva.
- C37/C38: una orden PAID con `priceUsd=0` es una métrica mentirosa.

## Prohibido

Bajar umbrales para que pase. Si C22 falla por salud, se arregla la causa
(un ciclo que termine bien), no el umbral.
