#!/usr/bin/env bash
set -uo pipefail
cd /opt/app
printf 'gate_path=%s\n' "$(readlink -f /root/go-live.sh)"
stat -c 'gate_size=%s mode=%a' /root/go-live.sh
bash -n /root/go-live.sh; echo "syntax_exit=$?"
grep -n -E -A 7 -B 3 'C14|C19|C33|order_id|C35|journalctl|autoremove|vacuum|apt-get clean|df -h' /root/go-live.sh | grep -v -E 'BREVO_API_KEY=|SMTP_HOST=|\.env\.prod' | head -160
RC=$?
echo "EXIT=$RC"
