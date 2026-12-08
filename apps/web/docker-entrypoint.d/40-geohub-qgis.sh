#!/bin/sh
# Render the QGIS plugin repository index (runs as the unprivileged nginx user).
set -eu

if [ -z "${GEOHUB_PUBLIC_URL:-}" ]; then
  echo "40-geohub-qgis: GEOHUB_PUBLIC_URL not set; QGIS plugin repository disabled"
  exit 0
fi

mkdir -p /tmp/qgis
# Strip a trailing slash so the download URL has no double slash.
GEOHUB_PUBLIC_URL="${GEOHUB_PUBLIC_URL%/}" envsubst '${GEOHUB_PUBLIC_URL}' \
  < /etc/geohub/plugins.xml.template > /tmp/qgis/plugins.xml
echo "40-geohub-qgis: QGIS plugin repository index written for ${GEOHUB_PUBLIC_URL%/}"
