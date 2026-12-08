#!/bin/sh
# Make sure the data folder is writable (host bind mounts are often root-owned), then drop root.
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p "${DATA_DIR:-/data}"
  chown -R node:node "${DATA_DIR:-/data}" 2>/dev/null || echo "warning: could not chown ${DATA_DIR:-/data}"
  exec su-exec node "$@"
fi
exec "$@"
