# Dominio canónico

Canónico: `midas-tech.duckdns.org`. `midas-leoara.duckdns.org` queda como 301.

## Orden

1. DuckDNS: fila `midas-tech`, `current ip = 138.68.17.10`, borrar IPv6.
   Token en `/root/.duckdns.token` (600).
2. Esperar propagación real:

```bash
for i in $(seq 1 20); do A=$(getent hosts midas-tech.duckdns.org | awk '{print $1}' | tail -1); echo "$i ${A:-vacio}"; [ "$A" = "138.68.17.10" ] && break; sleep 15; done
```

3. Sólo con la IP correcta:

```bash
bash deploy/vps/apply.sh 2>&1 | tail -15; echo "exit=${PIPESTATUS[0]}"
cat /opt/midas-caddy/sites.caddy
```

Se espera `midas-tech.duckdns.org { import midas_site }` y un `redir ... 301`
desde leoara.

4. URLs y remitente:

```bash
sed -i 's#^PUBLIC_BASE_URL=.*#PUBLIC_BASE_URL=https://midas-tech.duckdns.org#' .env.prod
sed -i 's#^SITE_URL=.*#SITE_URL=https://midas-tech.duckdns.org#' .env.prod
sed -i 's#^PUBLIC_API_URL=.*#PUBLIC_API_URL=https://midas-tech.duckdns.org#' .env.prod
sed -i 's#^SENDER_EMAIL=.*#SENDER_EMAIL=<gmail-verificado>#' .env.prod
```

5. Recrear `api` y `agent`, nunca el stack completo.

## Nunca antes de tiempo

Cambiar URLs antes de que el A resuelva deja los webhooks de MP apuntando a un
dominio muerto. El orden es A → TLS → URLs.

## `midas-tech.tech`

Está registrado sin delegar (NS vacío). Los siete registros de Brevo ya están
calculados en `references/brevo-records.md` del repo. Es una mejora, no un
bloqueo: con Gmail verificado se envía igual.
