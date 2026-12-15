#!/bin/sh
set -eu
entry=$(python3 -c 'import json,pathlib; print(json.loads((pathlib.Path.home()/".local/share/inkwell-ai-lab/strategic-v4-daily/config.json").read_text())["entry"])')
python3 "$(dirname "$0")/export_daily.py" --connect-existing "$entry"
exec python3 "$(dirname "$0")/local_review.py"
