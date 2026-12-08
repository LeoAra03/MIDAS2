#!/usr/bin/env bash
set -uo pipefail
cd /opt/app
FAIL=0
protected_re='(^Remv[[:space:]]+(docker([-.]|$)|containerd([-.]|$)|node(js)?([-.]|$)|postgres(ql)?([-.]|$)|linux-(image|headers|modules|generic|virtual|kernel)([-.]|$)))'
SIM=$(apt-get -s purge libllvm18 libclang1-18 libclang-cpp18 2>&1); SRC=$?
echo "purge_sim_exit=$SRC"
printf '%s\n' "$SIM" | awk 'tolower($1)=="remv" {print "purge_candidate=" $2}'
if [ "$SRC" -eq 0 ] && ! printf '%s\n' "$SIM" | awk 'tolower($1)=="remv" {print}' | grep -Eiq "$protected_re"; then
  apt-get purge -y libllvm18 libclang1-18 libclang-cpp18 >/dev/null 2>&1 || FAIL=1
else
  echo 'purge_skipped=simulation_failed_or_protected_package'
  [ "$SRC" -eq 0 ] || FAIL=1
fi
AUTO=$(apt-get -s autoremove --purge 2>&1); ARC=$?
echo "autoremove_sim_exit=$ARC"
printf '%s\n' "$AUTO" | awk 'tolower($1)=="remv" {print "autoremove_candidate=" $2}'
if [ "$ARC" -eq 0 ] && ! printf '%s\n' "$AUTO" | awk 'tolower($1)=="remv" {print}' | grep -Eiq "$protected_re"; then
  apt-get autoremove --purge -y >/dev/null 2>&1 || FAIL=1
else
  echo 'autoremove_skipped=simulation_failed_or_protected_package'
  [ "$ARC" -eq 0 ] || FAIL=1
fi
if command -v journalctl >/dev/null 2>&1; then journalctl --vacuum-size=20M >/dev/null 2>&1 || FAIL=1; fi
for f in /var/log/syslog.1 /var/log/kern.log.1 /var/log/dmesg.0; do
  if [ -f "$f" ]; then truncate -s 0 "$f" || FAIL=1; fi
done
apt-get clean >/dev/null 2>&1 || FAIL=1
rm -rf /var/lib/apt/lists/* || FAIL=1
DB='docker exec midas-postgres-1 psql -U filekit -d filekit'
BEFORE=$(docker exec midas-postgres-1 psql -U filekit -d filekit -Atqc "select count(*) from \"Order\" where \"publicRef\" like 'MD-%' and \"mpPaymentId\" is null" 2>/dev/null); DBRC=$?
MANUAL_BEFORE=$(docker exec midas-postgres-1 psql -U filekit -d filekit -Atqc "select count(*) from \"Order\" where \"publicRef\"='manual_test_001' and \"mpPaymentId\" is not null" 2>/dev/null)
echo "synthetic_before=${BEFORE:-unavailable} manual_test_001_paid_before=${MANUAL_BEFORE:-unavailable}"
if [ "$DBRC" -eq 0 ]; then
  SQL='BEGIN; delete from jobs where order_id::text in (select id from "Order" where "publicRef" like '\''MD-%'\'' and "mpPaymentId" is null); delete from "Order" where "publicRef" like '\''MD-%'\'' and "mpPaymentId" is null; COMMIT;'
  docker exec midas-postgres-1 psql -U filekit -d filekit -v ON_ERROR_STOP=1 -qc "$SQL" >/dev/null 2>&1; [ "$?" -eq 0 ] || FAIL=1
  AFTER=$(docker exec midas-postgres-1 psql -U filekit -d filekit -Atqc "select count(*) from \"Order\" where \"publicRef\" like 'MD-%' and \"mpPaymentId\" is null" 2>/dev/null)
  MANUAL_AFTER=$(docker exec midas-postgres-1 psql -U filekit -d filekit -Atqc "select count(*) from \"Order\" where \"publicRef\"='manual_test_001' and \"mpPaymentId\" is not null" 2>/dev/null)
  echo "synthetic_after=${AFTER:-unavailable} manual_test_001_paid_after=${MANUAL_AFTER:-unavailable}"
else
  echo 'synthetic_cleanup=database_unavailable'
  FAIL=1
fi
df -h /
[ "$FAIL" -eq 0 ]
echo "EXIT=$?"
