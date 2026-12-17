#!/bin/sh
# Applies engine_patches/*.patch to a STAGED engine copy (never the installed engine).
#   sh apply.sh STAGE_DIR   (STAGE_DIR holds src/). Prints one line per patch; never fails the caller.
dir=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
if command -v patch >/dev/null 2>&1; then
  fits() { patch -d "$1" -p1 -N -s --dry-run <"$2" >/dev/null 2>&1; }
  apply() { patch -d "$1" -p1 -N -s <"$2" >/dev/null 2>&1; }
  present() { patch -d "$1" -p1 -R -s --dry-run <"$2" >/dev/null 2>&1; }
else
  fits() { (cd "$1" && git apply --check "$2") >/dev/null 2>&1; }
  apply() { (cd "$1" && git apply "$2") >/dev/null 2>&1; }
  present() { (cd "$1" && git apply -R --check "$2") >/dev/null 2>&1; }
fi
for p in "$dir"/*.patch; do
  [ -f "$p" ] || continue
  n=$(basename "$p")
  if fits "$1" "$p"; then apply "$1" "$p" && echo "engine patch ok: $n" >&2
  elif present "$1" "$p"; then echo "engine patch already present: $n" >&2
  else echo "engine patch SKIPPED (does not fit this engine): $n" >&2; fi
done
exit 0
