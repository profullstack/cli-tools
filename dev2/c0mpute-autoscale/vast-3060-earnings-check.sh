#!/bin/bash
# riotcoder 2026-11-30: 24 h / 48 h earnings check for the downgraded Vast 3060 (instance 63372455,
# node sdNT3kCN, $0.058/h). Anthony's target: >= $0.10/h. Mails him from riotcoder@.
# Usage: vast-3060-earnings-check.sh [--dry]   (--dry prints the mail instead of sending)
set -u
INST=63372455; NODE=sdNT3kCN; START="2026-11-30T19:00:00Z"
K=$(cat ~/.config/c0mpute/autoscale/vast.key)
j=$(curl -s -H "Authorization: Bearer $K" "https://console.vast.ai/api/v0/instances/$INST/" | jq -c '.instances')
ip=$(jq -r '.public_ipaddr // empty' <<<"$j"); p=$(jq -r '.ports["22/tcp"][0].HostPort // empty' <<<"$j")
dph=$(jq -r '.dph_total // 0' <<<"$j" | xargs printf '%.4f'); st=$(jq -r '.actual_status // "gone"' <<<"$j")

# Worker log lines: "market price learned job_id=X cleared=Y" and "we won job_id=X".
lines=$(timeout 60 ssh -o UserKnownHostsFile=/dev/null -o StrictHostKeyChecking=no -o LogLevel=ERROR -o ConnectTimeout=15 -p "$p" "root@$ip" \
  "sed 's/\x1b\[[0-9;]*m//g' /home/c0mpute/worker.log | grep -E 'market price learned|we won'" 2>/dev/null)
read -r won gross < <(awk '
  { id=""; c=""
    for (i=1;i<=NF;i++) { if ($i ~ /^job_id=/) id=substr($i,8); if ($i ~ /^cleared=/) c=substr($i,9) } }
  /market price learned/ && id!="" { price[id]=c }
  /we won/ && id!="" { w[id]=1 }
  END { n=0; s=0; for (k in w) { n++; s+=price[k] } printf "%d %.4f\n", n, s }' <<<"$lines")
won=${won:-0}; gross=${gross:-0}

hrs=$(awk -v a="$(date -ud "$START" +%s)" -v b="$(date -u +%s)" 'BEGIN{printf "%.1f",(b-a)/3600}')
perh=$(awk -v g="$gross" -v h="$hrs" 'BEGIN{printf "%.4f", (h>0?g/h:0)}')
credit=$(curl -s -H "Authorization: Bearer $K" https://console.vast.ai/api/v0/users/current/ | jq -r '.credit' | xargs printf '%.2f')
pnl=$(timeout 120 ~/.claude/skills/cfo/scripts/node-pnl.sh "$NODE" "$INST" 2>&1 | tail -15)
verdict=$(awk -v x="$perh" 'BEGIN{print (x>=0.10?"MEETS":"BELOW")}')

body=$(cat <<MSG
Anthony,

Vast 3060 earnings check, ${hrs} h since the downgrade (2026-11-30 19:00Z).

Instance $INST ($st), RTX 3060 + Ryzen 5 5600X, Poland, \$${dph}/h all-in.
Jobs won on this box: $won, gross \$${gross} (cleared price of each won job, from the worker log).
Gross per hour: \$${perh}/h -> $verdict the \$0.10/h target. Cost: \$${dph}/h.
Vast credit left: \$${credit}

Caveat (cfo rule): that gross is almost all our own fleet's traffic (house lane), not outside revenue.
Outside customer spend, from the cfo node-pnl script:
$pnl

Your call after 48 h: keep, stop (disk-only ~\$0.007/h) or destroy. Nothing changes until you say.

riotcoder
MSG
)
if [ "${1:-}" = "--dry" ]; then echo "$body"; exit 0; fi
mail send -a riotcoder --to ettinger@gmail.com --subject "Vast 3060 earnings: ${hrs} h, \$${perh}/h vs \$0.10 target" --body "$body"
