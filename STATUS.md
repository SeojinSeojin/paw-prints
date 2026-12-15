# Paw Prints — status

State: **VERIFIED locally** (release gate below), pushed to a private GitHub repo (see bottom).

| Gate item | Result | Evidence |
|---|---|---|
| `npm ci` / lockfile | lockfile committed (`package-lock.json`) | — |
| `npm test` | 41 tests pass | `tests/rules.test.ts` |
| `npm run build` | passes (tsc + vite); JS 708 kB (184 kB gzip, mostly three.js); models 3.3 MB | `dist/` |
| `npm run smoke` | PASS, 51 checks, 0 console/page/request errors (desktop 1280×800 mouse + 390×844 touch) | `artifacts/smoke-report.json` (local), `docs/screenshots/` |
| Real input | mouse drags (`page.mouse` down/move/up), touch drags via CDP `Input.dispatchTouchEvent`, taps, buttons, keyboard | `scripts/play.mjs` |
| Complete successful run | level 3 solved by replaying the stored witness through real drags → 100 %, 3★, best stored | `*-05-walk-home.png`, `*-06-result.png` |
| Failure / retry paths | crossing another trail rejected (`prints`); drag-back backtrack; Undo; Clear trail; Clear all; non-perfect win (94 %, 2★) → Keep printing → Undo un-wins → Clear all | `*-03-blocked.png`, `*-08-partial-result.png` |
| Puzzle validity | every shipped level (1–12 + 4 endless) and 3 authored fallbacks re-solved by the solver in tests; witness replayed through the rules; 200-seed sweep 0 failures | `tests/rules.test.ts` |
| Rules tested | crossings, own-print crossing, reserved starts/homes, home ends path, obstacles, adjacency, undo/backtrack/reset exactness (incl. 1000× round trip), win, coverage + stars, solver soundness on unsolvable states, hints (next/backtrack, hints-only solve reaches 3★) | `tests/rules.test.ts` |
| Screenshots inspected | yes — fixed: stale houses/animals carried into the next level, z-fighting stripes between slab and tiles, grey snow (Neutral tone mapping), unreadable Kenney rock (procedural snowy rocks), board clipping on phone, double ring at start/home, faint hint marker | `docs/screenshots/` |
| Docs | README, STATUS, docs/SKILLS_USED.md, ASSET_CREDITS.md, LICENSE | — |

Solver stats per level (nodes to find a 100 % solution; trail lengths):
```
L1 5x5 3 animals  nodes=25 trails=6/10/9        L7  6x6 5  nodes=35 trails=6/7/6/8/7
L2 5x5 3          nodes=23 trails=10/4/10       L8  7x7 4  nodes=45 trails=12/10/12/12
L3 5x5 4          nodes=23 trails=9/5/5/5       L9  7x7 5  nodes=47 trails=10/8/9/10/9
L4 6x6 3          nodes=39 trails=10/12/12      L10 7x7 5  nodes=48 trails=12/8/7/12/6
L5 6x6 4          nodes=44 trails=8/9/9/8       L11 7x7 4  nodes=60 trails=11/13/12/11
L6 6x6 4          nodes=53 trails=8/11/5/9      L12 7x7 5  nodes=49 trails=7/10/9/13/7
```

## Known issues / unverified
- Human difficulty and fun are **unverified** — no real playtest. Solver node counts are tiny because its pruning
  is strong; they are not a measure of how hard a level feels. Levels are ordered by size/animal count, not by
  measured human difficulty. Perfect solutions are not guaranteed unique (not required by the rules).
- Winning (everyone home) is easy by design; the challenge is the 3★ full-coverage blanket.
- Input is locked for ~1–1.5 s while an animal waddles home.
- Phone GPU performance not measured (Playwright touch emulation on a desktop GPU).
- Audio is synthesized and was not listened to in this run (only verified to raise no errors).
- Not deployed; Pages workflow is manual-only.

## Remote
Private repo https://github.com/SeojinSeojin/paw-prints (created with `gh repo create --private`; verified with
`git ls-remote origin main`). Not public, Pages not enabled.
