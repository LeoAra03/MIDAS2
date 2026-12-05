set -e
set -o pipefail
# Fase 1 — respaldo previo verificado en /root/bak-<ts>
T=$(date +%s); D=/root/bak-$T; mkdir -p $D; chmod 700 $D
docker exec midas-postgres-1 pg_dump -U filekit filekit | gzip > $D/db.sql.gz
gzip -t $D/db.sql.gz
[ "$(stat -c %s $D/db.sql.gz)" -gt 1000 ]
cp -a /opt/app/.env.prod $D/env
cp -a /opt/site $D/site
git -C /opt/app rev-parse HEAD > $D/HEAD
chmod 600 $D/env $D/db.sql.gz
echo "BACKUP_DIR=$D"
du -sh $D
