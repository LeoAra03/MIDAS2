set -e
# Fase 4a — estado de /opt/app, imágenes activas y scripts operativos heredados (saneados)
cd /opt/app
git fetch origin main
echo "--- HEAD local ---"; git log --oneline -1
echo "--- origin/main ---"; git log --oneline -1 origin/main
echo "--- git status --short ---"; git status --short | head -30
echo "--- imagenes por contenedor ---"; docker ps --format '{{.Names}} {{.Image}}'
for f in /usr/local/bin/midas-disk /usr/local/bin/midas-watch /usr/local/bin/midas-paid /usr/local/bin/midas-backup /opt/app/bounces.sh; do
  if [ -f "$f" ]; then
    echo "### $f"
    sed -E 's/(api-key:? *["'\'']?)[A-Za-z0-9_.-]{12,}/\1<redactado>/g; s/(xkeysib|xsmtpsib|ghp_|github_pat_|APP_USR-|AIza|AKIA)[A-Za-z0-9_-]+/<redactado>/g' "$f" | head -45
  fi
done
