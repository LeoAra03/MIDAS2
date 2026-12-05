set -e
# Fase 2b — diagnóstico de uso de disco (solo lectura) y acceso a GHCR
docker system df
echo "--- top directorios / ---"
du -x -h --max-depth=2 /opt /var /root /home /usr 2>/dev/null | sort -h | tail -22
echo "--- ghcr pull anonimo midas-api ---"
TOK=$(curl -fsS -m 10 "https://ghcr.io/token?scope=repository:leoara03/midas-api:pull" | python3 -c 'import sys,json;print(json.load(sys.stdin).get("token",""))')
if [ -n "$TOK" ]; then
  curl -s -o /dev/null -w 'manifest midas-api HTTP %{http_code}\n' -m 10 -H "Authorization: Bearer $TOK" -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.v2+json" https://ghcr.io/v2/leoara03/midas-api/manifests/latest
fi
unset TOK
echo "docker_logins_ghcr=$(python3 -c 'import json,os; p=os.path.expanduser("~/.docker/config.json"); d=json.load(open(p)) if os.path.exists(p) else {}; print(sum(1 for k in d.get("auths",{}) if "ghcr.io" in k))' 2>/dev/null || echo 0)"
