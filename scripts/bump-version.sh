#!/usr/bin/env bash
# Sets the GeoHub version in Cargo.toml and apps/web (package.json + lock).
# Usage: scripts/bump-version.sh X.Y.Z   — does not commit or tag (see docs/VERSIONING.md).
set -euo pipefail

v="${1:-}"
if [[ ! "$v" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  echo "usage: $0 X.Y.Z (no pre-release labels)" >&2
  exit 1
fi

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

if ! grep -q "^## \[$v\]" CHANGELOG.md; then
  echo "CHANGELOG.md has no '## [$v]' section; add it first" >&2
  exit 1
fi

# Workspace version: the first `version = "…"` line in Cargo.toml ([workspace.package]).
awk -v v="$v" '!done && /^version = "/ { $0 = "version = \"" v "\""; done = 1 } { print }' Cargo.toml > Cargo.toml.tmp
mv Cargo.toml.tmp Cargo.toml

# package.json: the top-level version; package-lock.json: the top-level and packages[""] versions.
set_json() { # file, how many leading "version" keys to replace
  awk -v v="$v" -v n="$2" 'c < n && /^ *"version": "/ { sub(/"version": "[^"]*"/, "\"version\": \"" v "\""); c++ } { print }' "$1" > "$1.tmp"
  mv "$1.tmp" "$1"
}
set_json apps/web/package.json 1
set_json apps/web/package-lock.json 2

# docker-compose.yml: the default image tag and label.
sed -i "s/\(APP_VERSION:-\)[0-9][0-9.]*}/\1$v}/" docker-compose.yml

cargo update --workspace --quiet # refresh Cargo.lock for the workspace crates only

echo "version set to $v"
