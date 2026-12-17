# Inkwell AI Lab: context for a Claude Code session on the user's PC

Write to the user in Portuguese: be direct and spend few tokens. Do not do uncoordinated or unnecessary work.

## Where things are (WSL Ubuntu, user luisc)
- This repo: `~/inkwell-p0`, branch `lab/p0-review-evidence-20261214`.
- Installed engine: `~/lorcana-engine-evaluation/simulator-for-lorcana`. NEVER edit it.
  All scripts copy it to a stage and apply `tools/p0/engine_patches/*.patch` there (`apply.sh`).
- Private data (`~/.local/share/inkwell-ai-lab/`, `~/.config/inkwell-ai-lab/duels-token`,
  replays, matchups, zips) never goes into commits, never gets printed, and never leaves the PC.
  Never read the Duels token or show it on screen.
- Inkkeeper (the mind): `~/inkwell-mind` (`tools/mind/setup.sh`, `tools/mind/reflect.sh --install`).

## Main commands
- Add missing cards to the engine overlay:
  `sh tools/mind/cardsmith.sh --all-missing > ~/cardsmith.json 2> ~/cardsmith.err`
- Audit sheet: `python3 tools/mind/cardsmith_audit.py > ~/cardsmith-audit.md`
  (reject a card: `python3 tools/mind/cardsmith_audit.py --reject "Name" "reason"`)
- Daily replays: `python3 tools/p0/daily_replays.py` (token saved with `--save-token`)
- Homologation: `sh tools/p0/homologate.sh`. Swap lab: `sh tools/p0/swap_lab.sh`.
- Mind: `python3 tools/mind/mind.py status|cards|deckcheck|testdeck|swap|cardsmith|beliefs ...`

## Pending (in order)
1. Run cardsmith `--all-missing` and the audit. Check that `~/cardsmith.err` contains
   `engine patch ok`. If it says `SKIPPED`, the patch does not fit this engine: adapt
   `001-set14-parser.patch` to the installed engine (in a copy), regenerate it and test it.
2. Audit every overlay card: compare each card's text with its JSON rules, and reject
   the ones that are wrong.
3. Inkkeeper: run `setup.sh` and `reflect.sh --install`, then hold the first conversation.
4. Homologation (P0) with the real replays.

## Commits
Commit only code, never private data. Push with
`git -c push.negotiate=true push -q origin HEAD:lab/p0-review-evidence-20261214`.
