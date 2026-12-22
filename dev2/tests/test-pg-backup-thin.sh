#!/usr/bin/env bash
# thin_frequent keeps every recent dump, the first of each older day per database, and every full.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
OUT=$(mktemp -d); LOG=$OUT/log; trap 'rm -rf "$OUT"' EXIT
export OUT LOG DEV2_PG_BACKUP_LIB=1
set +e; . "$here/../templates/dev2-pg-backup.sh" frequent; set -e
old=$(date -u -d '-3 days' +%Y%m%d); new=$(date -u -d '-1 days' +%Y%m%d)
for db in app my-site-supabase; do
  for h in 000001 040001 080002; do : > "$OUT/$db-$old-$h.dump"; : > "$OUT/$db-$new-$h.dump"; done
  : > "$OUT/$db-full-$old-052001.dump"
done
mkdir "$OUT/storage"
thin_frequent
got=$(ls -1 "$OUT" | grep -v '^log$' | LC_ALL=C sort | tr '\n' ' ')
want=$(for db in app my-site-supabase; do echo "$db-$old-000001.dump"; for h in 000001 040001 080002; do echo "$db-$new-$h.dump"; done; echo "$db-full-$old-052001.dump"; done; echo storage)
want=$(echo "$want" | LC_ALL=C sort | tr '\n' ' ')
[ "$got" = "$want" ] || { echo "FAIL"; echo " got: $got"; echo "want: $want"; exit 1; }
grep -q 'thinned 4 dumps' "$LOG" || { echo "FAIL: log"; cat "$LOG"; exit 1; }
thin_frequent; [ "$(grep -c thinned "$LOG")" = 1 ] || { echo "FAIL: second pass deleted more"; exit 1; }
echo "ok pg backup thin"
