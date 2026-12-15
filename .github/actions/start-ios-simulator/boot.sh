#!/usr/bin/env bash
# Usage: boot.sh <udid> [boot-timeout-seconds]
set -euo pipefail

udid="$1"; boot_timeout="${2:-600}"

start=$SECONDS
# Fails if it is already booted, which is fine
xcrun simctl boot "$udid" || true
# macOS has no `timeout`: kill bootstatus from a watchdog if the boot hangs
xcrun simctl bootstatus "$udid" -b &
boot_pid=$!
( sleep "$boot_timeout"; kill "$boot_pid" 2>/dev/null ) 2>/dev/null &
watchdog_pid=$!; disown "$watchdog_pid"
if ! wait "$boot_pid"; then
  kill "$watchdog_pid" 2>/dev/null || true
  echo "::error::The simulator did not boot within ${boot_timeout}s"
  exit 1
fi
kill "$watchdog_pid" 2>/dev/null || true
echo "Booted in $((SECONDS - start))s"
