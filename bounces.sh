#!/bin/bash
K=$(grep "^BREVO_API_KEY=" /opt/app/.env.prod | cut -d= -f2-)
curl -s -m 20 "https://api.brevo.com/v3/smtp/statistics/events?days=2&event=hard_bounces&limit=100" -H "api-key: $K" | grep -oE "\"email\":\"[^\"]+\"" | cut -d\" -f4 | sort -u | while read e; do docker exec midas-postgres-1 psql -U filekit -d filekit -c "update agt_leads set status='dead' where email='$e' and status<>'dead';" >/dev/null; done
