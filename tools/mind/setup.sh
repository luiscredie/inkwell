#!/bin/sh
# Creates (or refreshes) the Inkkeeper mind folder. Never overwrites IDENTITY.md, beliefs or journal.
set -eu
umask 077
here=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
mind=${INKWELL_MIND:-$HOME/inkwell-mind}
mkdir -p "$mind/.claude/commands"
[ -f "$mind/IDENTITY.md" ] || cp "$here/IDENTITY.md" "$mind/IDENTITY.md"
[ -f "$mind/beliefs.json" ] || echo '[]' > "$mind/beliefs.json"
[ -f "$mind/journal.md" ] || printf '# Diário do Inkkeeper\n' > "$mind/journal.md"
sed "s|TOOLS|$here/mind.py|g" "$here/CLAUDE.md" > "$mind/CLAUDE.md"
sed "s|TOOLS|$here/mind.py|g" "$here/REFLECT.md" > "$mind/REFLECT.md"
cp "$mind/REFLECT.md" "$mind/.claude/commands/reflect.md"
echo "mente pronta em $mind"
