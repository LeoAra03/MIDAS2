#!/bin/bash
K=$(grep '^BREVO_API_KEY=' /opt/app/.env.prod | cut -d= -f2-)
C=$(curl -s -o /dev/null -w '%{http_code}' -m 10 https://midas-leoara.duckdns.org/)
D=$(df / | awk 'NR==2{gsub(/%/,"",$5);print $5}')
if [ "$C" != "200" ] || [ "$D" -gt 90 ]; then
  curl -s -X POST https://api.brevo.com/v3/smtp/email -H "api-key: $K" -H 'Content-Type: application/json' -d "{\"sender\":{\"email\":\"larayalab@gmail.com\"},\"to\":[{\"email\":\"larayalab@gmail.com\"}],\"subject\":\"ALERTA MIDAS web=$C disco=$D\",\"textContent\":\"web=$C disco=$D\"}" >/dev/null
fi
