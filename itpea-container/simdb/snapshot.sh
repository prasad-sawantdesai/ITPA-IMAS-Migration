#!/bin/sh
# Dump the production SimDB database into snapshot/simdb.sql.gz, without personal data.
# The dump is piped straight into a temporary PostgreSQL container (no network), cleaned there with
# 90-sanitize.sql, and only the cleaned database is written to disk: the snapshot, the stack's database
# image and itpea-container-stack.tar.gz never hold the watchers or the uploaders' names.
#   sh simdb/snapshot.sh   (from itpea-container/; make snapshot runs it)
set -eu

SIMDB_PG=${SIMDB_PG:-simdb-systemd-postgres}          # production PostgreSQL container
PG_IMAGE=${PG_IMAGE:-postgres:17.12-alpine3.23}       # keep in step with simdb/Dockerfile.db
TMP=itpea-snapshot-sanitize
OUT=snapshot/simdb.sql.gz

cleanup() { docker rm -f "$TMP" >/dev/null 2>&1 || true; rm -f "$OUT.tmp"; }
trap cleanup EXIT INT TERM
cleanup

docker run -d --name "$TMP" --network none \
    -e POSTGRES_USER=simdb -e POSTGRES_DB=simdb -e POSTGRES_HOST_AUTH_METHOD=trust \
    -e POSTGRES_INITDB_ARGS="--locale-provider=icu --icu-locale=en_US.utf8" \
    "$PG_IMAGE" >/dev/null
# over TCP: during initdb only the local socket is open, so this waits for the real server
i=0
until docker exec "$TMP" pg_isready -q -h 127.0.0.1 -U simdb -d simdb; do
    i=$((i + 1)); [ "$i" -lt 60 ] || { echo "temporary PostgreSQL did not start" >&2; exit 1; }
    sleep 1
done

echo "copying the production database into a temporary container"
docker exec "$SIMDB_PG" pg_dump --username=simdb --dbname=simdb --no-owner --no-privileges \
    | docker exec -i "$TMP" psql -q -v ON_ERROR_STOP=1 -U simdb -d simdb >/dev/null

echo "removing personal data (simdb/90-sanitize.sql)"
docker exec -i "$TMP" psql -q -v ON_ERROR_STOP=1 -U simdb -d simdb < simdb/90-sanitize.sql

left=$(docker exec "$TMP" psql -tA -U simdb -d simdb -c "
    SELECT (SELECT count(*) FROM watchers)
         + (SELECT count(*) FROM simulations WHERE metadata->>'uploaded_by' IS DISTINCT FROM 'itpea'
                                              AND metadata ? 'uploaded_by')")
[ "$left" = 0 ] || { echo "personal data still present ($left rows): snapshot not written" >&2; exit 1; }

docker exec "$TMP" pg_dump --username=simdb --dbname=simdb --no-owner --no-privileges \
    | gzip --best > "$OUT.tmp"
mv "$OUT.tmp" "$OUT"
chmod 0644 "$OUT"
echo "$OUT: $(du -h "$OUT" | cut -f1), $(docker exec "$TMP" psql -tA -U simdb -d simdb -c 'SELECT count(*) FROM simulations') entries, personal data removed"
