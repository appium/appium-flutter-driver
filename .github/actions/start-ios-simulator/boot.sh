#!/usr/bin/env bash
# Usage: boot.sh <udid> [settle-cpu-threshold-percent] [settle-timeout-seconds] [boot-timeout-seconds]
# Boots the simulator, then waits for the background daemons that start after the boot to calm down.
set -euo pipefail

udid="$1"; threshold="${2:-70}"; settle_timeout="${3:-180}"; boot_timeout="${4:-600}"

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

cores="$(sysctl -n hw.logicalcpu)"
cpu_usage() { ps -A -o %cpu= | awk -v c="$cores" '{s += $1} END {printf "%d", s / c}'; }
calm=0
usage="$(cpu_usage)"
echo "CPU load right after the boot: ${usage}% (${cores} cores)"
settle_start=$SECONDS
while true; do
  if (( usage < threshold )); then calm=$((calm + 1)); else calm=0; fi
  if (( calm >= 3 || SECONDS - settle_start >= settle_timeout )); then break; fi
  sleep 2
  usage="$(cpu_usage)"
done
if (( calm >= 3 )); then
  echo "Settled after $((SECONDS - settle_start))s: CPU load ${usage}% (threshold ${threshold}%)"
else
  echo "::warning::The CPU load is still ${usage}% after $((SECONDS - settle_start))s, continuing anyway"
fi
