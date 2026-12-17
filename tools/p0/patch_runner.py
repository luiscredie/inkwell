"""Let playGame continue the current turn of a `from` position (engine continueTurn) when asked."""
import sys
from pathlib import Path

p = Path(sys.argv[1])
s = p.read_text()
old = "        const live = startTurn(state, options.engine);"
imp = 'import { startGame, startTurn } from "../engine/engine";'
if "continueFirst" not in s:
    assert s.count(old) == 1 and s.count(imp) == 1, "runner layout changed"
    s = s.replace(imp, 'import { startGame, startTurn, continueTurn } from "../engine/engine";')
    s = s.replace(old, "        const live = count === 0 && (options as any).continueFirst"
                       " ? continueTurn(state, options.engine) : startTurn(state, options.engine);")
    p.write_text(s)
