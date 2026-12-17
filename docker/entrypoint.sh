#!/bin/sh
# Starts the server under Litestream. On an empty volume the database is first
# restored from the replica, so deleting the file and restarting brings it back.
set -eu

if [ -z "${LITESTREAM_BUCKET:-}" ]; then
  echo "entrypoint: WARNING: LITESTREAM_BUCKET is not set; running WITHOUT backups" >&2
  exec node dist/index.js
fi

if [ ! -f "$DATABASE_PATH" ]; then
  echo "entrypoint: no database at $DATABASE_PATH; restoring from replica if one exists" >&2
  litestream restore -config /etc/litestream.yml -if-replica-exists "$DATABASE_PATH"
fi
exec litestream replicate -config /etc/litestream.yml -exec "node dist/index.js"
