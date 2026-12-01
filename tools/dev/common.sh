# Shared settings for the development tools. Everything here is separate from the live system
# (live: port 3000, PostgreSQL on 5432; dev: port 3100, its own PostgreSQL cluster on DEV_PGPORT).
DEV_HOME="${POMS_DEV_HOME:-$HOME/POMS-Dev}"
DEV_PGPORT=55433
DEV_PGDATA="$DEV_HOME/pgdata"
DEV_PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
DEV_DB=poms_dev
DEV_USER=poms_dev
DEV_SECRETS="$DEV_HOME/.dev-secrets"   # generated passwords, outside Git
die() { echo "ERROR: $*" >&2; exit 1; }
[[ -n "$DEV_PGBIN" ]] || die "PostgreSQL server binaries not found (/usr/lib/postgresql/*/bin)"
