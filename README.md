# Paw Prints

<!-- play -->
**▶ Play in your browser: [https://seojinseojin.github.io/paw-prints/](https://seojinseojin.github.io/paw-prints/)** (desktop or phone)

<p>
  <img src="docs/screenshots/desktop-02-drawing.png" alt="Desktop gameplay" width="620">
  <img src="docs/screenshots/mobile-05-walk-home.png" alt="Phone gameplay" width="200">
</p>


Guide woodland animals home, leaving non-crossing footprints in the snow.

A cozy path-drawing puzzle on a little snowy diorama. Each level has 3–5 animals (fox, bunny, raccoon, bear,
mouse) and a matching house for each one — same colour roof and ring, with a tiny figurine of its resident.
Drag every animal home. Trails can never cross, and printing **every** snowy cell earns three stars.

## Rules
- Draw one animal at a time. Steps are orthogonal only (no diagonals, no jumps).
- A trail can't enter a tree or rock, any cell that already holds footprints (another animal's **or its own**),
  or another animal's start or house. Reaching its own house ends the trail.
- Dragging back over your own prints (or **Undo**) steps back; grabbing any earlier print and dragging redraws
  from there. **Clear trail** resets the selected animal, **Clear all** (R) resets the level.
- Win: every animal is home. Rating = snow coverage, the share of walkable cells holding prints
  (starts and houses included): 3★ = 100 %, 2★ ≥ 80 %, 1★ otherwise. Best coverage per puzzle is stored locally.
- Not perfect yet? **Keep printing** returns to the board with your trails intact.
- **Hint** (optional, counted on the result card) lights up the next correct cell for one animal — the solver
  continues from your current prints; if they can no longer lead to a perfect blanket it shows which print to
  rewind to. Nothing is ever auto-solved.

## Controls
| Action | Mouse / touch | Keyboard |
|---|---|---|
| Draw | drag from an animal (or its trail's last print) | arrow keys / WASD step the selected animal |
| Step by tapping | tap a cell next to the glowing print | – |
| Select animal | tap it, its prints, or its chip above the buttons | 1–5, Tab |
| Step back | drag back over prints, or **Undo** | Z / Backspace |
| Clear trail / all | **Clear trail**, **Clear all**, ⟲ | X / R |
| Hint | **Hint** | H |

Sound, reduced motion and help are in the top-right corner. `?level=N` opens a level, `?seed=N` a custom 6×6
seeded puzzle.

## Levels
Twelve seeded levels grow from 5×5 with 3 animals to 7×7 with 5 animals, then an endless 7×7 snowfall
(seed `1000 + level`). Puzzles are generated in reverse: a random Hamiltonian path over the whole grid
(serpentine + random back-bite moves) is cut into trails (≥ 3 cells) and single-cell trees/rocks; each trail
gets an animal on one end and its house on the other, so a full-coverage solution exists by construction.
Candidates with adjacent endpoints or obstacle clumps are rejected, and a backtracking solver (most-constrained
animal first; dead-end and region-reachability pruning) must independently find a 100 % solution before a level
is accepted. Three hand-authored puzzles are kept as fallbacks. `npm test` re-solves every shipped level.

## Run / build / test
```bash
npm ci
npm run dev        # http://127.0.0.1:5308
npm test           # vitest: rules, undo/backtrack, coverage, solver, hints, generator sweep, every level
npm run build      # static build in dist/
npm run smoke      # needs a build; Playwright desktop + 390×844 touch run, screenshots in docs/screenshots/
```
Node 22 is used for development (`engines` ≥ 20.19).

## Deploy
`dist/` is a static site with a relative base. A manual GitHub Pages workflow is in
`.github/workflows/deploy.yml` (enable Pages → Source: GitHub Actions, then run it). Live at https://seojinseojin.github.io/paw-prints/.

## Credits
- Animals: Grab3D "Cute" fox / rabbit / raccoon / bear / mouse, CC0. Pine tree + pebble: Kenney Nature Kit, CC0.
  Details in [ASSET_CREDITS.md](ASSET_CREDITS.md).
- Snow board, houses, rocks, paw prints, trails, hearts, snowfall and all audio are procedural.
- Code: MIT ([LICENSE](LICENSE)). Font: Fredoka (OFL, via @fontsource).
