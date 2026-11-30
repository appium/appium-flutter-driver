#!/bin/sh
set -eu

cd "$(dirname "$0")"
stage=$(mktemp -d "${TMPDIR:-/tmp}/flutter-driver-release.XXXXXX")
trap 'rm -rf "$stage"' EXIT

# Build the shrinkwrap from the installed production tree. The driver's prepare
# script requires dev dependencies and runs during the normal build instead.
cp package.json .npmrc "$stage/"
(
  cd "$stage"
  npm install --omit=dev --omit=peer --ignore-scripts
  npm shrinkwrap --omit=dev --omit=peer
)

mv "$stage/npm-shrinkwrap.json" npm-shrinkwrap.json
