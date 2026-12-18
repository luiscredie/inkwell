#!/bin/sh
# Constant reflection for the Inkkeeper: reflects whenever new games arrive.
#   sh reflect.sh          one check: reflect now if there are new games since the last reflection
#   sh reflect.sh --install  start now and at every WSL login
#   sh reflect.sh --watch  keep checking (every REFLECT_EVERY_MIN, default 10); fetch replays hourly
# Uses Claude Code headless today (claude -p); the prompt is REFLECT.md, so any runtime can replace it.
set -eu
umask 077
here=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
mind=${INKWELL_MIND:-$HOME/inkwell-mind}
lab="$HOME/.local/share/inkwell-ai-lab"
duels="$lab/duels"
state="$mind/.last-reflection"
log="$mind/reflections.log"
[ -f "$mind/REFLECT.md" ] || sh "$here/setup.sh" >/dev/null

fingerprint() { find "$duels/observer" "$duels/replays" -type f 2>/dev/null | sort | sha256sum | cut -c1-16; }

once() {
  now=$(fingerprint)
  [ "$now" = "$(cat "$state" 2>/dev/null || true)" ] && return 0
  # Cooldown: at most one reflection every REFLECT_COOLDOWN_MIN minutes (default 240: a reflection is a full
  # Claude session, and the comments on new games come first in the plan quota).
  if [ -f "$state" ] && [ -n "$(find "$state" -mmin -"${REFLECT_COOLDOWN_MIN:-240}" 2>/dev/null)" ]; then return 0; fi
  command -v claude >/dev/null || { echo "$(date -Is) claude not found" >>"$log"; return 0; }
  echo "$(date -Is) reflecting" >>"$log"
  if (cd "$mind" && claude -p "$(cat REFLECT.md)" --allowedTools "Bash(python3 $here/mind.py:*)" Read </dev/null >>"$log" 2>&1); then
    echo "$now" >"$state"
  else
    echo "$(date -Is) reflection failed" >>"$log"; touch "$state"
  fi
}

if [ "${1:-}" = "--install" ]; then
  # Starts the watcher whenever a WSL shell opens; the lock keeps a single copy running.
  line="nohup sh $here/reflect.sh --watch >/dev/null 2>&1 &  # inkkeeper"
  grep -qF "# inkkeeper" "$HOME/.profile" 2>/dev/null || echo "$line" >>"$HOME/.profile"
  nohup sh "$here/reflect.sh" --watch >/dev/null 2>&1 &
  echo "vigília instalada e iniciada"
elif [ "${1:-}" = "--watch" ]; then
  exec 9>"$mind/.reflect.lock"
  flock -n 9 || { echo "already watching"; exit 0; }
  n=0
  while :; do
    if [ $((n % 6)) -eq 0 ] && [ -f "$here/../p0/daily_replays.py" ]; then
      INKWELL_REPLAY_MINUTES=5 python3 "$here/../p0/daily_replays.py" >/dev/null 2>&1 || true
      python3 "$here/mind.py" cardsmith --seen >"$mind/cardsmith-last.json" 2>&1 || true
    fi
    # Comment the new games on the site: written, checked against the replay, reviewed, then published.
    # 9>&- : the child must not keep this watcher's lock
    python3 "$here/coach_auto.py" >"$mind/coach-last.log" 2>&1 9>&- || true
    once || true
    n=$((n + 1))
    sleep $(( ${REFLECT_EVERY_MIN:-10} * 60 ))
  done
else
  once
fi
