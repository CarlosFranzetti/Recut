#!/usr/bin/env bash
# Run every check and print one line each: exit code, name, last line of output. Exit 0 only if all passed.
# Usage: tools/run-checks.sh [--fast]     (--fast leaves out the checks that start headless Chromium)
# tools/fit-check.js is left out: it is unfinished and starts a render job of about 4 GB (memory.md).
# tools/separate-check.js needs a Python with numpy and scipy: set RECUT_PYTHON, or it is reported as skipped.
# tools/drums-score.js is not a check: it exits 1 at its baseline (100 pass, 3 fail since 10 December 2026; the three are 909 rows) and is printed last.
cd "$(dirname "$0")/.." || exit 2
fast=0; [ "$1" = "--fast" ] && fast=1
out=$(mktemp); failed=0
for c in app/engine/selfcheck.js tools/*-check.js; do
  case "$c" in
    tools/fit-check.js) echo "-- $c  not run (unfinished, heavy)"; continue ;;
    tools/separate-check.js) if [ -z "$RECUT_PYTHON" ]; then echo "-- $c  skipped (set RECUT_PYTHON to a Python with numpy and scipy)"; continue; fi ;;
    tools/browser-check.js|tools/export-check.js|tools/importer-check.js|tools/themes-browser-check.js|tools/pages-audio-check.js|tools/machines-check.js|tools/site-check.js) if [ $fast = 1 ]; then echo "-- $c  skipped (--fast)"; continue; fi ;;
  esac
  arg=""; [ "$c" = "tools/fx-check.js" ] && [ $fast = 1 ] && arg="--quick"   # fx-check's render rows open headless Chromium
  node "$c" $arg > "$out" 2>&1; e=$?
  [ $e -ne 0 ] && failed=1
  echo "$e  $c  $(tail -n 1 "$out" | cut -c1-90)"
done
if [ $fast = 0 ]; then node tools/machines-check.js --resets > "$out" 2>&1; e=$?; [ $e -ne 0 ] && failed=1; echo "$e  tools/machines-check.js --resets  $(tail -n 1 "$out" | cut -c1-90)"; fi
node tools/drums-score.js > "$out" 2>&1; echo "$?  tools/drums-score.js  $(tail -n 1 "$out" | cut -c1-90)  (exit 1 is its baseline)"
rm -f "$out"
exit $failed
