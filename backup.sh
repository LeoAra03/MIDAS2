#!/bin/bash
set -e
docker exec midas-postgres-1 pg_dump -U filekit -d filekit | gzip > /opt/backups/db-$(date +%F).sql.gz
find /opt/backups -name "db-*.sql.gz" -mtime +7 -delete
