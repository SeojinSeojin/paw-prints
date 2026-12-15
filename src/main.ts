import '@fontsource/fredoka/400.css';
import '@fontsource/fredoka/600.css';
import './engine/styles.css';
import './game/game.css';
import * as THREE from 'three';
import { Stage } from './engine/stage';
import { Shell } from './engine/ui';
import { Tweens } from './engine/tween';
import { Particles } from './engine/particles';
import { runLoop, exposeTestHook, urlSeed } from './engine/loop';
import { audio } from './engine/audio';
import {
  type Puzzle, type Board, type Hint, ANIMAL_NAMES, LEVELS,
  newBoard, extend, backtrackTo, undoStep, resetPath, canStep, head, isComplete, isWon, ownerAt, reservedBy,
  coverage, stars, solve, hint as computeHint, levelPuzzle, generate, authored, adjacent, xy,
} from './game/rules';
import { SnowView, ANIMAL_COLORS } from './game/view';

// Shell before Stage (Stage reads the HUD bar height).
const shell = new Shell({ title: 'Paw Prints', ns: 'paw-prints' });
const stage = new Stage(document.getElementById('app')!, {
  background: '#d9dcf2', pitch: 54, skyColor: '#f4f5ff', groundColor: '#a39bd6', sunColor: '#fff9f0', sunIntensity: 2.2, hemiIntensity: 1.7, shadowSize: 6,
});
stage.renderer.toneMapping = THREE.NeutralToneMapping;
stage.renderer.toneMappingExposure = 1.08;
stage.sun.shadow.bias = -0.0015;
stage.sun.shadow.normalBias = 0.05;
// soft, smooth shadow edges: PCF honours radius (PCFSoft ignores it); a 4k map keeps it clean
stage.renderer.shadowMap.type = THREE.PCFShadowMap;
stage.sun.shadow.mapSize.set(4096, 4096);
stage.sun.shadow.radius = 7;
stage.sun.shadow.blurSamples = 16;
const tweens = new Tweens();
const fx = new Particles(stage.scene);
const view = new SnowView(stage.scene, tweens, fx);
audio.musicRoot = 64;

// ---- action bar ---------------------------------------------------------------------------
const ICON = {
  undo: '<svg viewBox="0 0 24 24"><path d="M9 7 4 12l5 5" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 12H14a5 5 0 0 1 0 10h-2" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>',
  erase: '<svg viewBox="0 0 24 24"><ellipse cx="8" cy="15" rx="2.4" ry="3" fill="currentColor"/><ellipse cx="15" cy="8" rx="2.4" ry="3" fill="currentColor" opacity=".5"/><path d="M4 4l16 16" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  clear: '<svg viewBox="0 0 24 24"><path d="M5 12a7 7 0 1 0 2.1-5" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round"/><path d="M4 3.5v5h5" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  hint: '<svg viewBox="0 0 24 24"><path d="M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3z" fill="currentColor"/><path d="M9.5 19h5M10.5 21.5h3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
};
const actions = document.createElement('div');
actions.className = 'actions hidden';
actions.innerHTML = `
  <button class="act" id="btn-undo" aria-label="Undo last step (Z)" title="Undo step (Z)">${ICON.undo}<span>Undo</span></button>
  <button class="act" id="btn-reset-path" aria-label="Clear this animal's trail (X)" title="Clear trail (X)">${ICON.erase}<span>Clear trail</span></button>
  <button class="act" id="btn-reset-all" aria-label="Clear all trails (R)" title="Clear all (R)">${ICON.clear}<span>Clear all</span></button>
  <button class="act hint-btn" id="btn-hint" aria-label="Show a hint (H)" title="Hint (H)">${ICON.hint}<span>Hint</span></button>`;
shell.root.appendChild(actions);
const btn = (id: string) => actions.querySelector(`#${id}`) as HTMLButtonElement;
const picker = document.createElement('div');
picker.className = 'picker hidden';
shell.root.appendChild(picker);

// ---- state --------------------------------------------------------------------------------
type Phase = 'intro' | 'play' | 'walking' | 'result';
let phase: Phase = 'intro';
let puzzle!: Puzzle;
let board!: Board;
let active = 0;
let level = 1;
let customSeed: number | null = null;
let hintsUsed = 0;
let currentHint: Hint = null;
let blockedCount = 0;
let lastBlock: { cell: number; reason: string } | null = null;
let result: { pct: number; covered: number; walkable: number; stars: number; newBest: boolean } | null = null;

const params = new URLSearchParams(location.search);
const urlLevel = params.get('level');
customSeed = urlSeed();
level = urlLevel && /^\d+$/.test(urlLevel) ? Math.max(1, Number(urlLevel)) : shell.store.get('level', 1);

const bestFor = (id: string): number | null => shell.store.get<number | null>(`best:${id}`, null);

function hud(): void {
  const cov = coverage(puzzle, board);
  const home = puzzle.animals.filter((_, i) => isComplete(puzzle, board, i)).length;
  shell.stat('level', customSeed != null ? 'Seed' : 'Level', customSeed != null ? customSeed : level <= LEVELS.length ? `${level}/${LEVELS.length}` : `${level}`);
  shell.stat('snow', 'Snow', `${cov.pct}%`);
  shell.stat('home', 'Home', `${home}/${puzzle.animals.length}`);
  const b = bestFor(puzzle.id);
  shell.stat('best', 'Best', b == null ? '–' : `${b}%`);
  const playing = phase === 'play';
  btn('btn-undo').disabled = !playing || board.paths[active].length <= 1;
  btn('btn-reset-path').disabled = !playing || board.paths[active].length <= 1;
  btn('btn-reset-all').disabled = !playing || board.paths.every((q) => q.length <= 1);
  btn('btn-hint').disabled = !playing;
  actions.classList.toggle('hidden', phase === 'intro');
  picker.classList.toggle('hidden', phase === 'intro');
  picker.querySelectorAll('button').forEach((el, i) => {
    el.classList.toggle('on', i === active);
    el.classList.toggle('done', isComplete(puzzle, board, i));
  });
}

function hintText(): void {
  if (phase !== 'play') { shell.setHint(''); return; }
  const name = ANIMAL_NAMES[puzzle.animals[active].kind];
  if (currentHint) {
    const hn = ANIMAL_NAMES[puzzle.animals[currentHint.animal].kind];
    shell.setHint(currentHint.kind === 'next' ? `Hint: ${hn} steps onto the glowing snow.` : `Hint: rewind ${hn}'s prints back to the glow.`);
    return;
  }
  if (isComplete(puzzle, board, active)) {
    const next = puzzle.animals.findIndex((_, i) => !isComplete(puzzle, board, i));
    shell.setHint(next >= 0 ? `${name} is home! Now guide the ${ANIMAL_NAMES[puzzle.animals[next].kind]}.` : '');
    return;
  }
  const cov = coverage(puzzle, board);
  shell.setHint(board.paths[active].length <= 1 && cov.covered <= puzzle.animals.length
    ? `Drag from the ${name} to the matching ${name.toLowerCase()} house.`
    : `Drawing ${name}'s trail — print every snowy cell for 3 stars.`);
}

function refresh(): void {
  view.setActive(phase === 'play' ? active : -1, head(board, active), isComplete(puzzle, board, active));
  view.showHint(currentHint ? currentHint.cell : -1, currentHint ? ANIMAL_COLORS[puzzle.animals[currentHint.animal].kind] : null);
  hud(); hintText();
}

function buildPicker(): void {
  picker.innerHTML = puzzle.animals.map((a, i) =>
    `<button class="pick" id="pick-${i}" style="--c:${ANIMAL_COLORS[a.kind]}" aria-label="Select ${ANIMAL_NAMES[a.kind]} (${i + 1})" title="${ANIMAL_NAMES[a.kind]} (${i + 1})"><i></i><span>${ANIMAL_NAMES[a.kind]}</span></button>`).join('');
  picker.querySelectorAll('button').forEach((el, i) => { (el as HTMLButtonElement).onclick = () => { if (phase === 'play') { select(i); audio.tap(1.1); } }; });
}

function loadPuzzle(): void {
  puzzle = customSeed != null ? (generate(customSeed, { w: 6, h: 6, animals: 4, obstacles: 2 }) ?? authored(customSeed)) : levelPuzzle(level);
  board = newBoard(puzzle);
  active = 0; hintsUsed = 0; currentHint = null; result = null; blockedCount = 0; lastBlock = null;
  view.build(puzzle);
  buildPicker();
  stage.setFocus(view.focusBox());
  if (phase !== 'intro') phase = 'play';
  refresh();
}

function setBoard(nb: Board, changed: number): void {
  const wasComplete = isComplete(puzzle, board, changed);
  board = nb;
  if (wasComplete && !isComplete(puzzle, board, changed)) view.sendBack(changed);
  currentHint = null;
  view.syncPaths(board.paths);
}

function select(i: number): void {
  if (i < 0 || i >= puzzle.animals.length) return;
  active = i;
  refresh();
}

function clearAll(): void {
  if (phase !== 'play' && phase !== 'result') return;
  shell.hide();
  phase = 'play';
  puzzle.animals.forEach((_, i) => { if (isComplete(puzzle, board, i)) view.sendBack(i); });
  board = newBoard(puzzle);
  currentHint = null; result = null;
  view.syncPaths(board.paths);
  audio.swish();
  refresh();
}

/** Try one step for the active animal; returns true on success. */
function tryStep(i: number, c: number, quiet = false): boolean {
  const r = extend(puzzle, board, i, c);
  if (!r.ok) {
    blockedCount++;
    lastBlock = { cell: c, reason: r.reason };
    if (!quiet) {
      view.blocked(r.reason === 'notAdjacent' || r.reason === 'complete' ? -1 : c);
      const who = r.owner != null ? ANIMAL_NAMES[puzzle.animals[r.owner].kind] : '';
      const msg: Record<string, string> = {
        prints: `Can't cross the ${who}'s prints`, own: 'Paws never cross their own prints', reserved: `That's the ${who}'s spot`,
        obstacle: 'Something is in the way', notAdjacent: 'Step to a cell next to the glowing print', complete: 'Already home — drag a print to redraw', bounds: '',
      };
      if (msg[r.reason]) shell.toast(msg[r.reason], 1100);
    }
    return false;
  }
  const from = head(board, i);
  setBoard(r.board, i);
  view.face(i, from, c);
  view.stepFx(c, i, board.paths[i].length);
  if (r.reachedHome) void finishTrail(i);
  else refresh();
  return true;
}

async function finishTrail(i: number): Promise<void> {
  drag = null;
  phase = 'walking';
  refresh();
  await view.walkHome(i, board.paths[i]);
  if (isWon(puzzle, board)) { await win(); return; }
  phase = 'play';
  // move on to the next animal still out in the snow
  const next = puzzle.animals.findIndex((_, k) => !isComplete(puzzle, board, k));
  if (next >= 0) active = next;
  refresh();
}

async function win(): Promise<void> {
  const cov = coverage(puzzle, board);
  const st = stars(puzzle, board);
  const prev = bestFor(puzzle.id);
  const newBest = prev == null || cov.pct > prev;
  if (newBest) shell.store.set(`best:${puzzle.id}`, cov.pct);
  if (customSeed == null) shell.store.set('maxLevel', Math.max(shell.store.get('maxLevel', 1), level + 1));
  result = { pct: cov.pct, covered: cov.covered, walkable: cov.walkable, stars: st, newBest };
  phase = 'result';
  refresh();
  await view.celebrate(st === 3);
  showResult();
}

const starSvg = (on: boolean) => `<svg class="star ${on ? 'on' : ''}" viewBox="0 0 24 24"><path d="M12 2.8l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 16.7l-5.6 3.1 1.3-6.2L3 9.3l6.3-.7z"/></svg>`;

function showResult(): void {
  if (!result) return;
  const r = result, perfect = r.stars === 3;
  const buttons = [
    { label: 'Next trail', primary: perfect, id: 'btn-next', onClick: nextLevel },
    ...(perfect ? [] : [{ label: 'Keep printing', primary: true, id: 'btn-improve', onClick: () => { phase = 'play'; refresh(); } }]),
    { label: 'Retry', id: 'btn-retry', onClick: clearAll },
  ];
  if (!perfect) buttons.unshift(buttons.splice(1, 1)[0]);
  shell.card(`
    <h2>${perfect ? 'A perfect blanket of prints!' : 'Everyone is home!'}</h2>
    <div class="stars">${[1, 2, 3].map((i) => starSvg(r.stars >= i)).join('')}</div>
    <div class="big" id="result-pct">${r.pct}%</div>
    <p class="sub">of the snow printed (${r.covered}/${r.walkable} cells)</p>
    <div class="result-grid">
      <div><b>${puzzle.animals.length}</b><span>animals home</span></div>
      <div><b>${hintsUsed}</b><span>hints</span></div>
      <div><b>${bestFor(puzzle.id) ?? r.pct}%</b><span>best</span></div>
    </div>
    ${r.newBest ? '<p class="record">New best for this trail!</p>' : ''}
    ${perfect ? '' : '<p>Some snow is still untouched. Rewind a trail and wander wider for 3 stars.</p>'}
    <p class="seed">${customSeed != null ? `Seed ${customSeed}` : `Level ${level}`} · puzzle ${puzzle.id}${puzzle.source === 'authored' ? ' (classic)' : ''}</p>`,
  buttons);
}

function nextLevel(): void {
  if (customSeed != null) customSeed = (customSeed + 1) >>> 0;
  else { level++; shell.store.set('level', level); }
  phase = 'play';
  loadPuzzle();
}

function showRules(first: boolean): void {
  const maxLevel = shell.store.get('maxLevel', 1);
  shell.card(`
    <h2>Paw Prints</h2>
    <p>Drag each animal through the snow to its matching house. Trails can never cross — and printing <b>every</b> snowy cell earns 3 stars.</p>
    <ul>
      <li>Drag from an animal (or tap cells next to its glowing print) to walk.</li>
      <li>Drag back over the prints, or press <b>Undo</b>, to step back.</li>
      <li>Grab any print to redraw from there. <b>Hint</b> shows one good step.</li>
    </ul>`,
  first ? [
    { label: level > 1 && customSeed == null ? `Continue · Level ${level}` : 'Play', primary: true, id: 'play', onClick: startPlay },
    ...(level > 1 && customSeed == null ? [{ label: 'Level 1', id: 'play-first', onClick: () => { level = 1; shell.store.set('level', 1); loadPuzzle(); startPlay(); } }] : []),
  ] : [{ label: 'Back to the snow', primary: true, id: 'play', onClick: () => { if (phase === 'intro') startPlay(); } }]);
  void maxLevel;
}
function startPlay(): void { phase = 'play'; refresh(); }

function doHint(): void {
  if (phase !== 'play') return;
  currentHint = computeHint(puzzle, board, active);
  if (!currentHint) { shell.toast('No hint needed — everyone is set!'); return; }
  hintsUsed++;
  active = currentHint.animal;
  audio.chime(2, 4);
  refresh();
}

function doUndo(): void {
  if (phase !== 'play') return;
  const nb = undoStep(board, active);
  if (!nb) { audio.invalid(); return; }
  setBoard(nb, active);
  audio.tap(0.7);
  refresh();
}
function doResetPath(): void {
  if (phase !== 'play' || board.paths[active].length <= 1) return;
  setBoard(resetPath(puzzle, board, active), active);
  audio.swish();
  refresh();
}

// ---- pointer input ------------------------------------------------------------------------
let drag: { animal: number; grab: number; moved: boolean; pointerId: number; lastFail: number } | null = null;

function cellFromPointer(e: PointerEvent): number {
  const p = stage.pointOnPlane(e.clientX, e.clientY, 0);
  return p ? view.cellAtPoint(p.x, p.z) : -1;
}

stage.canvas.addEventListener('pointerdown', (e) => {
  if (phase !== 'play' || shell.modalOpen) return;
  const c = cellFromPointer(e);
  if (c < 0) return;
  const o = ownerAt(board, c);
  if (o >= 0) {
    if (o !== active) { active = o; audio.tap(1.1); }
    drag = { animal: o, grab: c, moved: false, pointerId: e.pointerId, lastFail: -1 };
    stage.canvas.setPointerCapture?.(e.pointerId);
    refresh();
    return;
  }
  // tap-to-step for the active animal (also lets a drag continue from here)
  const r = reservedBy(puzzle, c);
  if (adjacent(puzzle, head(board, active), c) && canStep(puzzle, board, active, c).ok) {
    if (tryStep(active, c) && phase === 'play') {
      drag = { animal: active, grab: c, moved: true, pointerId: e.pointerId, lastFail: -1 };
      stage.canvas.setPointerCapture?.(e.pointerId);
    }
    return;
  }
  if (r >= 0 && !isComplete(puzzle, board, r)) {
    active = r; audio.tap(1.1);
    shell.toast(`The ${ANIMAL_NAMES[puzzle.animals[r].kind]}'s house — draw from the ${ANIMAL_NAMES[puzzle.animals[r].kind]}`, 1300);
    refresh();
    return;
  }
  tryStep(active, c); // gives the right "why not" feedback
});

stage.canvas.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.pointerId || phase !== 'play') return;
  const c = cellFromPointer(e);
  const a = drag.animal;
  if (c < 0 || c === head(board, a)) return;
  if (!drag.moved) {
    drag.moved = true;
    // grabbing an earlier print rewinds the trail to it before drawing on
    if (drag.grab !== head(board, a)) {
      const nb = backtrackTo(board, a, drag.grab);
      if (nb) { setBoard(nb, a); audio.swish(); refresh(); }
    }
    if (c === head(board, a)) return;
  }
  dragTo(a, c);
});
const endDrag = (e: PointerEvent) => { if (drag && e.pointerId === drag.pointerId) { drag = null; try { stage.canvas.releasePointerCapture(e.pointerId); } catch { /* not captured */ } } };
stage.canvas.addEventListener('pointerup', endDrag);
stage.canvas.addEventListener('pointercancel', endDrag);

function dragTo(a: number, c: number): void {
  if (!drag) return;
  // dragging back over own prints rewinds
  if (board.paths[a].includes(c)) {
    const nb = backtrackTo(board, a, c);
    if (nb) { setBoard(nb, a); audio.tap(0.75); refresh(); }
    return;
  }
  // walk toward c one orthogonal step at a time (fast drags can skip cells)
  for (let guard = 0; guard < 14 && drag && phase === 'play'; guard++) {
    const h = head(board, a);
    if (h === c) return;
    let next = c;
    if (!adjacent(puzzle, h, c)) {
      const H = xy(puzzle, h), T = xy(puzzle, c);
      const dx = Math.sign(T.x - H.x), dy = Math.sign(T.y - H.y);
      const horiz = H.x + dx + H.y * puzzle.w, vert = H.x + (H.y + dy) * puzzle.w;
      const prefH = Math.abs(T.x - H.x) >= Math.abs(T.y - H.y);
      const options = (prefH ? [dx ? horiz : -1, dy ? vert : -1] : [dy ? vert : -1, dx ? horiz : -1]).filter((n) => n >= 0);
      next = options.find((n) => canStep(puzzle, board, a, n).ok) ?? options[0];
    }
    if (next === drag.lastFail) return;
    if (!tryStep(a, next)) { if (drag) drag.lastFail = next; return; }
    if (drag) drag.lastFail = -1;
  }
}

// ---- keyboard -----------------------------------------------------------------------------
window.addEventListener('keydown', (e) => {
  if (shell.modalOpen) return;
  const k = e.key.toLowerCase();
  if (k === 'r') { clearAll(); return; }
  if (phase !== 'play') return;
  const dirs: Record<string, [number, number]> = { arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1], arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0] };
  if (dirs[k]) {
    e.preventDefault();
    const h = xy(puzzle, head(board, active));
    const x = h.x + dirs[k][0], y = h.y + dirs[k][1];
    if (x < 0 || y < 0 || x >= puzzle.w || y >= puzzle.h) { view.blocked(-1); return; }
    const c = y * puzzle.w + x;
    const prev = board.paths[active][board.paths[active].length - 2];
    if (c === prev) doUndo(); else tryStep(active, c);
  } else if (k === 'z' || k === 'backspace') doUndo();
  else if (k === 'x') doResetPath();
  else if (k === 'h') doHint();
  else if (k === 'tab') { e.preventDefault(); select((active + 1) % puzzle.animals.length); }
  else if (/^[1-5]$/.test(k)) select(Number(k) - 1);
});

btn('btn-undo').onclick = doUndo;
btn('btn-reset-path').onclick = doResetPath;
btn('btn-reset-all').onclick = clearAll;
btn('btn-hint').onclick = doHint;
shell.onRestart = () => clearAll();
shell.onHelp = () => { if (phase !== 'walking') showRules(phase === 'intro'); };
tweens.reduced = fx.reduced = shell.reducedMotion;
shell.onMotionChange = (r) => { tweens.reduced = fx.reduced = r; };

const toastEl = document.getElementById('toast')!;
stage.onResize(() => {
  const bar = document.querySelector('.bar');
  if (bar) toastEl.style.top = `${Math.round(bar.getBoundingClientRect().bottom + 8)}px`;
  const narrow = window.innerWidth < 620;
  // action bar + animal picker + one-line hint stack at the bottom
  stage.insets.bottom = narrow ? 172 : 176;
  stage.insets.left = stage.insets.right = narrow ? 6 : 16;
});

// ---- test hook (read-only) ----------------------------------------------------------------
exposeTestHook({
  state: () => ({
    phase, level, customSeed, puzzleId: puzzle.id, seed: puzzle.seed, source: puzzle.source, w: puzzle.w, h: puzzle.h, active,
    animals: puzzle.animals.map((a, i) => ({ kind: a.kind, start: a.start, home: a.home, path: board.paths[i].slice(), complete: isComplete(puzzle, board, i) })),
    coverage: coverage(puzzle, board), won: isWon(puzzle, board), stars: stars(puzzle, board), best: bestFor(puzzle.id),
    hintsUsed, hint: currentHint, blockedCount, lastBlock, result, modal: shell.modalOpen, dragging: !!drag,
  }),
  cellToScreen: (c: number) => stage.toScreen(view.pos(c, 0)),
  witness: () => puzzle.witness.map((q) => q.slice()),
  tiles: () => puzzle.tiles.slice(),
  /** Any (not necessarily perfect) solution from an empty board, for testing the non-perfect path. */
  quickSolution: () => solve(puzzle, newBoard(puzzle), { full: false }).paths,
});

// ---- boot ---------------------------------------------------------------------------------
view.loadModels().catch((e) => console.warn('model load failed, using fallbacks', e)).finally(() => {
  loadPuzzle();
  showRules(true);
  stage.resize();
});
runLoop((dt) => {
  tweens.update(dt);
  fx.update(dt);
  if (puzzle) { view.cameraQuat.copy(stage.camera.quaternion); view.update(dt, shell.reducedMotion); }
  stage.render();
});
