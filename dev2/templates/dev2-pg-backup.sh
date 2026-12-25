#!/usr/bin/env bash
#
# Backups for the self-hosted cluster on dev2, the per-site Supabase stacks and
# their storage files. Source of truth: cli-tools dev2/templates/dev2-pg-backup.sh,
# installed by `dev2-site backup-install`; do not edit on the box.
#
#   dev2-pg-backup.sh frequent   every 4 hours (cron)
#   dev2-pg-backup.sh full       once a day (cron)
#
# WHY TWO MODES. "Back up every database every four hours" is the right
# instinct but not literally affordable: nichedb is ~165 GB and rssamplifier
# will be ~40-50 GB, and six full dumps a day of those would outgrow the disk
# in days. The split keeps the 4-hour recovery point for everything that
# cannot be re-derived, and takes the bulk catalogues once a day.
#
# The excluded tables are all re-importable from public sources. Critically,
# `sources` in nichedb is NOT excluded: it holds the adapter config and the
# import cursors, which is what makes re-running an importer cheap rather than
# a restart from zero. Scoping agreed with the session that owns those
# databases; do not widen the exclusions without asking it.
#
# RETENTION on this box is 7 days for the frequent dumps and 2 days for the
# daily fulls. A frequent run was ~700 MB when this was written and ~8 GB by
# 2026-12-22, so every frequent run first thins its own history: dumps older
# than THIN_AFTER_DAYS keep one a day per database. That used to be a separate
# 05:50 cron, which let ~40 GB pile up between runs; on 2026-12-22 the 16:00 run
# left 5 GB free, the disk hit zero and the shared Postgres crash-looped for 18
# minutes. A frequent run is also skipped below FREQUENT_MIN_FREE_GB, because a
# full disk costs more than one missed recovery point. Seven fulls of the bulk databases was ~300 GB and
# took dev2's root disk to 94% (2026-10-14), so the fulls now live off-box: the
# seed box's pull-dev2-backups.sh takes them too and keeps 7 days of both. The
# script still warns when the backup directory passes BACKUP_WARN_GB, rather
# than letting backups cause the disk outage they exist to protect against.
#
# Every dump is checked with `pg_restore --list` before it counts as good. A
# pg_dump can exit 0 and still be truncated if the disk fills, and a backup
# that cannot be read is worse than none because it buys false confidence.
set -uo pipefail

MODE=${1:-frequent}
OUT=${OUT:-/var/backups/postgres}
LOG=${LOG:-/var/log/dev2-pg-backup.log}
# Both classes roll on age, not count. Fulls keep 2 days here because the seed
# box holds the 7-day history of them.
KEEP_FREQUENT_DAYS=${KEEP_FREQUENT_DAYS:-7}
KEEP_FULL_DAYS=${KEEP_FULL_DAYS:-2}
# Backups that quietly eat the disk would cause the outage they exist to
# prevent. Flag it well before the disk alarm would.
BACKUP_WARN_GB=${BACKUP_WARN_GB:-450}
# A database with no policy that is bigger than this gets flagged rather than
# silently dumped in full every four hours.
UNPOLICIED_WARN_GB=${UNPOLICIED_WARN_GB:-5}
# A full dump is written before the old one ages out, so each bulk database
# briefly needs room for two copies. nichedb's full is ~58 GB: on 2026-11-11 and
# 11-12 the 05:20 run took dev2's / from ~38 GB free to 0, which failed the
# rssamplifier full, every write on the box, and the databases themselves.
# Before each full, require room for the last full of that database plus this
# floor; make it by dropping that database's older fulls (never the newest), and
# skip the dump if that is still not enough.
FULL_MIN_FREE_GB=${FULL_MIN_FREE_GB:-40}
THIN_AFTER_DAYS=${THIN_AFTER_DAYS:-2}
FREQUENT_MIN_FREE_GB=${FREQUENT_MIN_FREE_GB:-15}

mkdir -p "$OUT"
stamp=$(date -u +%Y%m%d-%H%M%S)
say() { echo "$(date -u '+%F %T') [$MODE] $*" >> "$LOG"; }
alert() { logger -t dev2-pg-backup -p daemon.err "$*"; say "ALERT $*"; }

# make_room_for_full <name> <db size GB>: ensure a new full of <name> fits.
make_room_for_full() {
  local name=$1 est=${2:-0} newest need avail old
  newest=$(ls -1t "$OUT/${name}-full-"*.dump 2>/dev/null | head -1)
  # The last full is the best size estimate; with none, the live database size
  # (always larger than a compressed dump) is a safe upper bound.
  [ -n "$newest" ] && est=$(du --block-size=1G "$newest" | cut -f1)
  need=$(( ${est:-0} + FULL_MIN_FREE_GB ))
  avail=$(df --block-size=1G --output=avail "$OUT" | tail -1 | tr -d ' ')
  if [ "$avail" -lt "$need" ]; then
    while IFS= read -r old; do
      [ -n "$old" ] || continue
      say "headroom: ${avail}GB free, need ${need}GB for $name; removing older full $(basename "$old")"
      rm -f "$old"
    done < <(ls -1t "$OUT/${name}-full-"*.dump 2>/dev/null | tail -n +2)
    avail=$(df --block-size=1G --output=avail "$OUT" | tail -1 | tr -d ' ')
  fi
  [ "$avail" -ge "$need" ] && return 0
  alert "skipping full dump of $name: ${avail}GB free on $OUT, need ${need}GB (last full ${est}GB + ${FULL_MIN_FREE_GB}GB floor); kept ${newest:-no previous full}"
  return 1
}

psql_q() { docker exec -i supabase-db psql -U postgres -h localhost -d postgres -X -At -c "$1" 2>/dev/null; }

# Tables excluded from the FREQUENT dump of each database. Everything here is
# re-derivable from public dumps or re-crawlable; everything not here is not.
exclusions_for() {
  case "$1" in
    nichedb)      echo "public.items" ;;
    rssamplifier) echo "public.feed_items public.item_extracts public.feed_keywords" ;;
    *)            echo "" ;;
  esac
}

# Databases big enough that a full copy belongs in the daily job, not the
# 4-hourly one.
is_bulk() { [ -n "$(exclusions_for "$1")" ]; }

# thin_frequent: of the frequent dumps older than THIN_AFTER_DAYS, keep the
# first of each day per database and delete the rest. Fulls are never touched.
thin_frequent() {
  local cutoff f db day ts key n=0 freed=0
  local -A kept=()
  cutoff=$(date -u -d "-${THIN_AFTER_DAYS} days" +%Y%m%d%H%M%S)
  while IFS= read -r f; do
    [[ $f =~ ^(.+)-([0-9]{8})-([0-9]{6})\.dump$ ]] || continue
    db=${BASH_REMATCH[1]}; day=${BASH_REMATCH[2]}; ts=$day${BASH_REMATCH[3]}
    [[ $ts > $cutoff ]] && continue
    key="$db|$day"
    if [ -z "${kept[$key]:-}" ]; then kept[$key]=1; continue; fi
    freed=$(( freed + $(stat -c %s "$OUT/$f" 2>/dev/null || echo 0) )); n=$((n+1))
    rm -f -- "$OUT/$f"
  done < <(ls -1 "$OUT" | grep -v -- '-full-' | LC_ALL=C sort)
  [ "$n" -gt 0 ] && say "thinned $n dumps older than ${THIN_AFTER_DAYS}d to one a day per database, $(( freed / 1073741824 ))GB"
  return 0
}
[ "${DEV2_PG_BACKUP_LIB:-}" = 1 ] && return 0

if [ "$MODE" = frequent ]; then
  thin_frequent
  avail_gb=$(df --block-size=1G --output=avail "$OUT" | tail -1 | tr -d ' ')
  if [ "${avail_gb:-0}" -lt "$FREQUENT_MIN_FREE_GB" ]; then
    alert "skipping this frequent run: ${avail_gb}GB free on $OUT, floor is ${FREQUENT_MIN_FREE_GB}GB"
    exit 1
  fi
fi

dbs=$(psql_q "select datname from pg_database where not datistemplate and datallowconn order by datname")
[ -n "$dbs" ] || { alert "cannot list databases — postgres unreachable"; exit 1; }

rc=0
for db in $dbs; do
  size_gb=$(psql_q "select (pg_database_size('$db')/1024/1024/1024)::int")
  excl=$(exclusions_for "$db")

  if [ "$MODE" = full ]; then
    # The daily job only exists to capture the bulk tables the frequent job
    # skips. Databases with no exclusions are already complete every 4 hours.
    is_bulk "$db" || continue
    # The whole bulk databases go straight to inference.vienna every week
    # (fleet-db-backup weekly). A copy here cost 90 GB of the disk they live on.
    [ "${BULK_FULL_HERE:-0}" = 1 ] || { say "skip $db full: kept on inference.vienna (fleet-db-backup weekly)"; continue; }
    make_room_for_full "$db" "$size_gb" || { rc=1; continue; }
    f="$OUT/${db}-full-${stamp}.dump"
    args=()
  else
    f="$OUT/${db}-${stamp}.dump"
    args=()
    for t in $excl; do args+=(--exclude-table="$t"); done
    # An unknown database that is large would quietly cost a full dump six
    # times a day. Back it up, but say so.
    if [ -z "$excl" ] && [ "${size_gb:-0}" -ge "$UNPOLICIED_WARN_GB" ]; then
      alert "$db is ${size_gb}GB with no exclusion policy — it is being dumped in full every 4h; add a policy to exclusions_for()"
    fi
  fi

  if docker exec -i supabase-db pg_dump -U postgres -h localhost -Fc "${args[@]}" -d "$db" > "$f" 2>>"$LOG"; then
    sz=$(du -h "$f" | cut -f1)
    if docker exec -i supabase-db pg_restore --list < "$f" >/dev/null 2>&1; then
      say "ok   $db $sz${excl:+ (excluding:$excl)}"
    else
      alert "$db dump is unreadable by pg_restore"
      rc=1
    fi
  else
    alert "pg_dump failed for $db"
    rm -f "$f"
    rc=1
  fi
done

# Per-site self-hosted Supabase stacks (<slug>-supabase-db). Their cloud projects are
# deleted, so these dumps are the only copy of auth, storage metadata and app data.
# Whole `postgres` database as supabase_admin (the superuser in the docker image);
# small stacks every 4h, anything over UNPOLICIED_WARN_GB daily only.
stack_names=""
for c in $(docker ps --format '{{.Names}}' | grep -E -- '-supabase-db$' | sort); do
  slug=${c%-supabase-db}; name="${slug}-supabase"; stack_names="$stack_names $name"
  size_gb=$(docker exec -i "$c" psql -U supabase_admin -h localhost -d postgres -X -At -c "select (pg_database_size('postgres')/1024/1024/1024)::int" 2>/dev/null)
  if [ "$MODE" = full ]; then
    [ "${size_gb:-0}" -ge "$UNPOLICIED_WARN_GB" ] || continue
    [ "${BULK_FULL_HERE:-0}" = 1 ] || { [ "$name" = bittorrented-com-supabase ] && { say "skip $name full: kept on inference.vienna"; continue; }; }
    make_room_for_full "$name" "$size_gb" || { rc=1; continue; }
    f="$OUT/${name}-full-${stamp}.dump"
  else
    if [ "${size_gb:-0}" -ge "$UNPOLICIED_WARN_GB" ]; then say "skip $name (${size_gb}GB, daily full only)"; continue; fi
    f="$OUT/${name}-${stamp}.dump"
  fi
  if docker exec -i "$c" pg_dump -U supabase_admin -h localhost -Fc -d postgres > "$f" 2>>"$LOG"; then
    if docker exec -i "$c" pg_restore --list < "$f" >/dev/null 2>&1; then
      say "ok   $name $(du -h "$f" | cut -f1)"
    else
      alert "$name dump is unreadable by pg_restore"; rc=1
    fi
  else
    alert "pg_dump failed for $name"; rm -f "$f"; rc=1
  fi
done

# Storage object files (Supabase Storage keeps them on disk under each stack's
# volumes/storage, the shared cluster's included). Mirrored once a day, never
# deleting on the mirror side, so a deleted object survives until the mirror is
# rebuilt by hand.
if [ "$MODE" = full ]; then
  for d in /home/anthony/www/*/supabase/volumes/storage; do
    [ -d "$d" ] || continue
    site=$(basename "$(dirname "$(dirname "$(dirname "$d")")")")
    mkdir -p "$OUT/storage/$site"
    if rsync -a "$d/" "$OUT/storage/$site/" 2>>"$LOG"; then
      say "ok   storage $site $(du -sh "$OUT/storage/$site" | cut -f1)"
    else
      alert "rsync failed for $site storage"; rc=1
    fi
  done
fi

# Retention: both classes roll on age. -mmin, not -mtime: `-mtime +2` matches
# only files 3+ whole days old, so "keep 2 days" kept three 58 GB nichedb fulls.
find "$OUT" -name '*-[0-9]*.dump' ! -name '*-full-*' -mmin +"$(( KEEP_FREQUENT_DAYS * 1440 ))" -delete 2>/dev/null

# Fulls also roll on age, but never delete the newest one for a database. If
# the daily job were broken for a fortnight, pure age-based expiry would
# cheerfully leave that database with no complete backup at all — exactly when
# you most need one.
for db in $dbs $stack_names; do
  newest=$(ls -1t "$OUT/${db}-full-"*.dump 2>/dev/null | head -1)
  while IFS= read -r old; do
    [ -n "$old" ] || continue
    [ "$old" = "$newest" ] && continue
    rm -f "$old"
  done < <(find "$OUT" -name "${db}-full-*.dump" -mmin +"$(( KEEP_FULL_DAYS * 1440 ))" 2>/dev/null)
done

total=$(du -sh "$OUT" 2>/dev/null | cut -f1)
total_gb=$(du -s --block-size=1G "$OUT" 2>/dev/null | cut -f1)
avail=$(df -h --output=avail / | tail -1 | tr -d ' ')
say "retained $(ls -1 "$OUT"/*.dump 2>/dev/null | wc -l) dumps, $total total, $avail free on /"
if [ "${total_gb:-0}" -ge "$BACKUP_WARN_GB" ]; then
  alert "backups are using ${total_gb}GB (warn at ${BACKUP_WARN_GB}GB). Full dumps of the bulk databases are the likely cause — check KEEP_FULL_DAYS and that the seed box is pulling them."
fi

# Backups are useless if they are all on the machine that fails. Say so every
# run so it is never quietly forgotten.
say "NOTE same-box only — does not survive losing dev2; off-box copy still missing"
exit $rc
