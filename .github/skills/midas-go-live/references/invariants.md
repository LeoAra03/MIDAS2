# Invariantes

Romper cualquiera de estas exige declararlo en el PR.

1. Catálogo único en `server/catalog.ts`: nueve planes, precios nunca
   hardcodeados fuera de ahí.
2. Contrato público de `/v1/*`: headers, campos y códigos no cambian sin aviso.
3. `jobs.order_id` es `uuid`, `"Order".id` es `text`: todo DELETE lleva cast.
4. Secretos sólo en `.env.prod` (600). `.env` es symlink a `.env.prod`.
5. Migraciones precedidas de `bash backup.sh` y `gzip -t` del resultado.
6. `"Order".priceUsd` nunca 0 en una orden cobrada.
7. Caddy: dominios literales en `sites.caddy`, jamás `{placeholder}`.
8. `PUBLIC_BASE_URL` debe ser el dominio que hoy resuelve al VPS.

# Prohibiciones

- `docker system prune -a` (borra imágenes en uso).
- `docker compose down` sin `up -d` inmediato.
- Rotar DNS o tocar `Caddyfile` dentro de un WO de correo o de pagos.
- Subir `DAILY_CAP` sin cumplir los umbrales.
