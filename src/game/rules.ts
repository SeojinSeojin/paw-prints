/**
 * Paw Prints — pure rules (no THREE / DOM). One source of truth for the board, legal steps,
 * backtracking, win/coverage scoring, the reverse generator, the solver and hints.
 *
 * Board model: a w×h grid of tiles (snow / tree / rock). Each animal owns one path that always
 * starts on its own start cell. A path may only grow orthogonally from its head into an empty,
 * walkable cell that holds no footprints (any animal's, including its own) and is not another
 * animal's start or home. Reaching its own home ends (completes) the path. Backtracking only ever
 * shortens a path, so nothing can be gained by undoing.
 */
import { Rng } from '../engine/rng';

export const SNOW = 0, TREE = 1, ROCK = 2;
export type Tile = typeof SNOW | typeof TREE | typeof ROCK;
export const ANIMAL_KINDS = ['fox', 'rabbit', 'raccoon', 'bear', 'mouse'] as const;
export type AnimalKind = (typeof ANIMAL_KINDS)[number];
export const ANIMAL_NAMES: Record<AnimalKind, string> = { fox: 'Fox', rabbit: 'Bunny', raccoon: 'Raccoon', bear: 'Bear', mouse: 'Mouse' };

export interface Animal { kind: AnimalKind; start: number; home: number }
export interface Puzzle {
  id: string;
  w: number;
  h: number;
  tiles: Tile[];
  animals: Animal[];
  /** One full-coverage solution (start → home per animal), kept for hints and tests. */
  witness: number[][];
  seed: number;
  source: 'generated' | 'authored';
}
export interface Board { paths: number[][] }

export type StepFail = 'complete' | 'bounds' | 'notAdjacent' | 'obstacle' | 'reserved' | 'prints' | 'own';
export type StepResult =
  | { ok: true; board: Board; cell: number; reachedHome: boolean }
  | { ok: false; reason: StepFail; owner?: number };

// ---- geometry -----------------------------------------------------------------------------
export const xy = (p: { w: number }, c: number) => ({ x: c % p.w, y: Math.floor(c / p.w) });
export const idx = (p: { w: number }, x: number, y: number) => y * p.w + x;
export function neighbors(p: { w: number; h: number }, c: number): number[] {
  const x = c % p.w, y = Math.floor(c / p.w), out: number[] = [];
  if (y > 0) out.push(c - p.w);
  if (x < p.w - 1) out.push(c + 1);
  if (y < p.h - 1) out.push(c + p.w);
  if (x > 0) out.push(c - 1);
  return out;
}
export const adjacent = (p: { w: number }, a: number, b: number) => {
  const A = xy(p, a), B = xy(p, b);
  return Math.abs(A.x - B.x) + Math.abs(A.y - B.y) === 1;
};
export const walkableCount = (p: Puzzle) => p.tiles.filter((t) => t === SNOW).length;

// ---- board operations ---------------------------------------------------------------------
export const newBoard = (p: Puzzle): Board => ({ paths: p.animals.map((a) => [a.start]) });
const clone = (b: Board): Board => ({ paths: b.paths.map((q) => q.slice()) });
export const head = (b: Board, i: number) => b.paths[i][b.paths[i].length - 1];
export const isComplete = (p: Puzzle, b: Board, i: number) => head(b, i) === p.animals[i].home && b.paths[i].length > 1;
export const isWon = (p: Puzzle, b: Board) => p.animals.every((_, i) => isComplete(p, b, i));

/** Which animal's prints (or start) are on cell c, else -1. */
export function ownerAt(b: Board, c: number): number {
  for (let i = 0; i < b.paths.length; i++) if (b.paths[i].includes(c)) return i;
  return -1;
}
/** Animal whose start or home is c (reserved cells), else -1. */
export function reservedBy(p: Puzzle, c: number): number {
  return p.animals.findIndex((a) => a.start === c || a.home === c);
}

/** Check whether animal i may step from its head into c (no state change). */
export function canStep(p: Puzzle, b: Board, i: number, c: number): { ok: true } | { ok: false; reason: StepFail; owner?: number } {
  if (c < 0 || c >= p.w * p.h) return { ok: false, reason: 'bounds' };
  if (isComplete(p, b, i)) return { ok: false, reason: 'complete' };
  if (!adjacent(p, head(b, i), c)) return { ok: false, reason: 'notAdjacent' };
  if (p.tiles[c] !== SNOW) return { ok: false, reason: 'obstacle' };
  const r = reservedBy(p, c);
  if (r >= 0 && r !== i) return { ok: false, reason: 'reserved', owner: r };
  const o = ownerAt(b, c);
  if (o === i) return { ok: false, reason: 'own' };
  if (o >= 0) return { ok: false, reason: 'prints', owner: o };
  return { ok: true };
}

/** Extend animal i's path by one cell. Pure: returns a new board. */
export function extend(p: Puzzle, b: Board, i: number, c: number): StepResult {
  const chk = canStep(p, b, i, c);
  if (!chk.ok) return chk;
  const nb = clone(b);
  nb.paths[i].push(c);
  return { ok: true, board: nb, cell: c, reachedHome: c === p.animals[i].home };
}

/** Rewind animal i's path so that c (a cell already on it) becomes the head. */
export function backtrackTo(b: Board, i: number, c: number): Board | null {
  const k = b.paths[i].indexOf(c);
  if (k < 0 || k === b.paths[i].length - 1) return null;
  const nb = clone(b);
  nb.paths[i].length = k + 1;
  return nb;
}
/** Remove the last footprint of animal i (never the start). */
export function undoStep(b: Board, i: number): Board | null {
  if (b.paths[i].length <= 1) return null;
  const nb = clone(b);
  nb.paths[i].pop();
  return nb;
}
export function resetPath(p: Puzzle, b: Board, i: number): Board {
  const nb = clone(b);
  nb.paths[i] = [p.animals[i].start];
  return nb;
}

// ---- scoring ------------------------------------------------------------------------------
/** Snow coverage: cells holding footprints (incl. starts and reached homes) / walkable cells. */
export function coverage(p: Puzzle, b: Board): { covered: number; walkable: number; pct: number } {
  const set = new Set<number>();
  for (const q of b.paths) for (const c of q) set.add(c);
  const walkable = walkableCount(p);
  return { covered: set.size, walkable, pct: Math.floor((100 * set.size) / walkable) };
}
/** 3 stars = every snow cell printed, 2 = at least 80 %, 1 = everyone home. */
export function stars(p: Puzzle, b: Board): number {
  if (!isWon(p, b)) return 0;
  const c = coverage(p, b);
  return c.covered === c.walkable ? 3 : c.pct >= 80 ? 2 : 1;
}

// ---- solver -------------------------------------------------------------------------------
export interface SolveResult { paths: number[][] | null; nodes: number; aborted: boolean }

/**
 * Backtracking solver. Keeps the board's current paths as fixed prefixes and extends the most
 * constrained incomplete animal first. With `full` it only accepts solutions that print every
 * snow cell (sound pruning: dead-end cells and empty regions that no animal could sweep).
 */
export function solve(p: Puzzle, b: Board = newBoard(p), opts: { full?: boolean; maxNodes?: number } = {}): SolveResult {
  const full = opts.full ?? true, maxNodes = opts.maxNodes ?? 400000;
  const N = p.w * p.h, k = p.animals.length;
  const occ = new Int8Array(N).fill(-1); // -1 empty, -2 obstacle, i = owner
  const homeOf = new Int8Array(N).fill(-1);
  for (let c = 0; c < N; c++) if (p.tiles[c] !== SNOW) occ[c] = -2;
  p.animals.forEach((a, i) => { homeOf[a.home] = i; occ[a.start] = i; });
  const paths = b.paths.map((q) => q.slice());
  for (let i = 0; i < k; i++) for (const c of paths[i]) occ[c] = i;
  const nb: number[][] = [];
  for (let c = 0; c < N; c++) nb.push(neighbors(p, c));
  const done = p.animals.map((a, i) => paths[i].length > 1 && paths[i][paths[i].length - 1] === a.home);
  let empty = 0;
  for (let c = 0; c < N; c++) if (occ[c] === -1) empty++;
  let nodes = 0, aborted = false;
  const comp = new Int32Array(N);
  const isEmptyCell = (c: number) => occ[c] === -1 && homeOf[c] < 0;

  const feasible = (): boolean => {
    // regions of empty non-home cells
    comp.fill(-1);
    const heads = paths.map((q) => q[q.length - 1]);
    let nComp = 0;
    const touchHead: Set<number>[] = [], touchHome: Set<number>[] = [];
    for (let s = 0; s < N; s++) {
      if (!isEmptyCell(s) || comp[s] >= 0) continue;
      const id = nComp++;
      const th = new Set<number>(), tm = new Set<number>();
      const stack = [s]; comp[s] = id;
      while (stack.length) {
        const c = stack.pop()!;
        let free = 0;
        for (const n of nb[c]) {
          if (isEmptyCell(n)) { free++; if (comp[n] < 0) { comp[n] = id; stack.push(n); } continue; }
          for (let i = 0; i < k; i++) if (!done[i]) {
            if (heads[i] === n) { th.add(i); free++; }
            if (p.animals[i].home === n && occ[n] === -1) { tm.add(i); free++; }
          }
        }
        if (full && free < 2) return false;
      }
      touchHead.push(th); touchHome.push(tm);
    }
    if (full) for (let id = 0; id < nComp; id++) {
      let ok = false;
      for (const i of touchHead[id]) if (touchHome[id].has(i)) { ok = true; break; }
      if (!ok) return false;
    }
    for (let i = 0; i < k; i++) {
      if (done[i]) continue;
      const h = heads[i], home = p.animals[i].home;
      if (nb[h].includes(home)) continue;
      let ok = false;
      for (let id = 0; id < nComp && !ok; id++) ok = touchHead[id].has(i) && touchHome[id].has(i);
      if (!ok) return false;
    }
    return true;
  };

  const movesFor = (i: number): number[] => {
    const h = paths[i][paths[i].length - 1], home = p.animals[i].home, out: number[] = [];
    for (const n of nb[h]) {
      if (n === home) continue;
      if (isEmptyCell(n)) out.push(n);
    }
    if (nb[h].includes(home)) { if (full) out.push(home); else out.unshift(home); }
    return out;
  };

  const rec = (): boolean => {
    if (++nodes > maxNodes) { aborted = true; return false; }
    if (done.every(Boolean)) return !full || empty === 0;
    if (!feasible()) return false;
    let best = -1, bestMoves: number[] = [];
    for (let i = 0; i < k; i++) {
      if (done[i]) continue;
      const m = movesFor(i);
      if (m.length === 0) return false;
      if (best < 0 || m.length < bestMoves.length) { best = i; bestMoves = m; }
    }
    for (const c of bestMoves) {
      const isHome = c === p.animals[best].home;
      occ[c] = best; paths[best].push(c); empty--;
      if (isHome) done[best] = true;
      if (rec()) return true;
      if (isHome) done[best] = false;
      occ[c] = -1; paths[best].pop(); empty++;
      if (aborted) return false;
    }
    return false;
  };
  const ok = rec();
  return { paths: ok ? paths : null, nodes, aborted };
}

/** Validate that `sol` is a legal, complete (and optionally full-coverage) solution. */
export function checkSolution(p: Puzzle, sol: number[][], full = true): string | null {
  let b = newBoard(p);
  for (let i = 0; i < sol.length; i++) {
    if (sol[i][0] !== p.animals[i].start) return `animal ${i} does not start on its start`;
    for (const c of sol[i].slice(1)) {
      const r = extend(p, b, i, c);
      if (!r.ok) return `animal ${i} step to ${c} rejected: ${r.reason}`;
      b = r.board;
    }
  }
  if (!isWon(p, b)) return 'not everyone is home';
  if (full) { const c = coverage(p, b); if (c.covered !== c.walkable) return `coverage ${c.covered}/${c.walkable}`; }
  return null;
}

// ---- hints --------------------------------------------------------------------------------
export type Hint =
  | { kind: 'next'; animal: number; cell: number }
  | { kind: 'backtrack'; animal: number; cell: number }
  | null;

/**
 * Next correct cell toward a full-coverage solution that keeps the player's prints, preferring
 * `prefer` (the active animal). If the current prints cannot lead to a perfect blanket, point at
 * the footprint to rewind to (where the stored witness diverges).
 */
export function hint(p: Puzzle, b: Board, prefer = 0): Hint {
  const order = [prefer, ...p.animals.map((_, i) => i).filter((i) => i !== prefer)];
  const s = solve(p, b, { full: true, maxNodes: 60000 });
  if (s.paths) {
    for (const i of order) if (!isComplete(p, b, i)) return { kind: 'next', animal: i, cell: s.paths[i][b.paths[i].length] };
    return null;
  }
  for (const i of order) {
    const q = b.paths[i], w = p.witness[i];
    let k = 0;
    while (k < q.length && q[k] === w[k]) k++;
    if (k < q.length) return { kind: 'backtrack', animal: i, cell: q[k - 1] };
  }
  for (const i of order) if (!isComplete(p, b, i)) return { kind: 'next', animal: i, cell: p.witness[i][b.paths[i].length] };
  return null;
}

// ---- generator ----------------------------------------------------------------------------
export interface LevelSpec { w: number; h: number; animals: number; obstacles: number }

/** Random Hamiltonian path on a full w×h grid: boustrophedon + many random backbite moves. */
export function hamiltonian(w: number, h: number, rng: Rng): number[] {
  const g = { w, h };
  let path: number[] = [];
  for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) path.push(y * w + (y % 2 ? w - 1 - i : i));
  const iters = 40 * w * h;
  for (let t = 0; t < iters; t++) {
    if (rng.int(2)) path.reverse();
    const end = path[0];
    const ns = neighbors(g, end).filter((n) => n !== path[1]);
    if (!ns.length) continue;
    const n = rng.pick(ns);
    const j = path.indexOf(n);
    // reverse prefix [0, j-1]: new path p[j-1..0], p[j], ...
    const pre = path.slice(0, j).reverse();
    path = pre.concat(path.slice(j));
  }
  return path;
}

/** Random composition of `total` into `n` parts within [lo, hi], or null. */
function composition(total: number, n: number, lo: number, hi: number, rng: Rng): number[] | null {
  if (n * lo > total || n * hi < total) return null;
  const parts = new Array(n).fill(lo);
  let rest = total - n * lo;
  let guard = 0;
  while (rest > 0 && guard++ < 10000) {
    const i = rng.int(n);
    if (parts[i] < hi) { parts[i]++; rest--; }
  }
  return rest === 0 ? parts : null;
}

/** Quality gates for a candidate: endpoints apart, not every path a straight line. */
function goodCandidate(p: Puzzle): boolean {
  for (const q of p.witness) {
    const a = xy(p, q[0]), z = xy(p, q[q.length - 1]);
    if (Math.abs(a.x - z.x) + Math.abs(a.y - z.y) < 2) return false;
  }
  // avoid obstacles touching each other diagonally-in-a-clump: at most 2 in any 2×2 window
  for (let y = 0; y < p.h - 1; y++) for (let x = 0; x < p.w - 1; x++) {
    let n = 0;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) if (p.tiles[idx(p, x + dx, y + dy)] !== SNOW) n++;
    if (n > 2) return false;
  }
  return true;
}

/**
 * Reverse generation: a random Hamiltonian path over the whole grid is cut into `animals`
 * trails (length ≥ 3) and `obstacles` single cells (trees/rocks). Every trail gets an animal on
 * one end and its home on the other, so a full-coverage solution exists by construction; the
 * solver then re-verifies it independently. Returns null if this seed's candidate is rejected.
 */
export function generateCandidate(seed: number, spec: LevelSpec, kinds?: AnimalKind[]): Puzzle | null {
  const rng = new Rng(seed);
  const { w, h } = spec;
  const N = w * h, k = spec.animals, o = spec.obstacles;
  const ham = hamiltonian(w, h, rng);
  const avg = (N - o) / k;
  const lens = composition(N - o, k, Math.max(3, Math.floor(avg * 0.45)), Math.ceil(avg * 1.6), rng);
  if (!lens) return null;
  // interleave obstacle singletons between trails (or at either end of the Hamiltonian path)
  const slots = new Array(k + 1).fill(0);
  for (let i = 0; i < o; i++) slots[rng.int(k + 1)]++;
  const tiles: Tile[] = new Array(N).fill(SNOW);
  const witness: number[][] = [];
  let pos = 0;
  for (let s = 0; s <= k; s++) {
    for (let i = 0; i < slots[s]; i++) tiles[ham[pos++]] = rng.int(3) === 0 ? ROCK : TREE;
    if (s < k) {
      const seg = ham.slice(pos, pos + lens[s]);
      pos += lens[s];
      witness.push(rng.int(2) ? seg : seg.reverse());
    }
  }
  const pool = kinds ?? rng.shuffle([...ANIMAL_KINDS]).slice(0, k);
  const order = rng.shuffle(witness.map((_, i) => i));
  const ws = order.map((i) => witness[i]);
  const p: Puzzle = {
    id: `g${seed}-${w}x${h}-${k}-${o}`, w, h, tiles,
    animals: ws.map((q, i) => ({ kind: pool[i], start: q[0], home: q[q.length - 1] })),
    witness: ws, seed, source: 'generated',
  };
  return goodCandidate(p) ? p : null;
}

/** Generate a verified puzzle: derived seeds until a candidate passes the solver check. */
export function generate(seed: number, spec: LevelSpec): Puzzle | null {
  for (let a = 0; a < 60; a++) {
    const s = (seed * 1009 + a * 7919) >>> 0;
    const p = generateCandidate(s, spec);
    if (!p) continue;
    if (checkSolution(p, p.witness) !== null) continue;
    const r = solve(p, newBoard(p), { full: true, maxNodes: 200000 });
    if (!r.paths || checkSolution(p, r.paths) !== null) continue;
    return { ...p, seed };
  }
  return null;
}

// ---- authored fallbacks -------------------------------------------------------------------
interface Authored { w: number; h: number; obstacles: [number, number, Tile][]; trails: { kind: AnimalKind; at: [number, number]; moves: string }[] }
const AUTHORED: Authored[] = [
  {
    w: 5, h: 5, obstacles: [[2, 3, ROCK]],
    trails: [
      { kind: 'fox', at: [0, 0], moves: 'RRRRDLLL' },
      { kind: 'rabbit', at: [0, 1], moves: 'DDDRR' },
      { kind: 'bear', at: [1, 3], moves: 'URRRDDLU' },
    ],
  },
  {
    w: 6, h: 6, obstacles: [[2, 1, TREE], [1, 3, ROCK]],
    trails: [
      { kind: 'raccoon', at: [0, 0], moves: 'RRRRRDLL' },
      { kind: 'fox', at: [1, 1], moves: 'LDRRRRRDLLL' },
      { kind: 'mouse', at: [0, 3], moves: 'DRRRR' },
      { kind: 'rabbit', at: [5, 4], moves: 'DLLLLL' },
    ],
  },
  {
    w: 7, h: 7, obstacles: [[1, 3, TREE], [3, 3, ROCK], [5, 3, TREE]],
    trails: [
      { kind: 'bear', at: [0, 0], moves: 'DDDDDDRUU' },
      { kind: 'rabbit', at: [1, 2], moves: 'UURD' },
      { kind: 'fox', at: [2, 2], moves: 'DDDDRUU' },
      { kind: 'mouse', at: [3, 2], moves: 'UURDDDDDDRUU' },
      { kind: 'raccoon', at: [5, 2], moves: 'UURDDDDDD' },
    ],
  },
];

export function authored(n: number): Puzzle {
  const a = AUTHORED[n % AUTHORED.length];
  const g = { w: a.w };
  const tiles: Tile[] = new Array(a.w * a.h).fill(SNOW);
  for (const [x, y, t] of a.obstacles) tiles[idx(g, x, y)] = t;
  const D: Record<string, [number, number]> = { U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0] };
  const witness = a.trails.map((t) => {
    let [x, y] = t.at;
    const q = [idx(g, x, y)];
    for (const m of t.moves) { x += D[m][0]; y += D[m][1]; q.push(idx(g, x, y)); }
    return q;
  });
  return {
    id: `authored-${n % AUTHORED.length}`, w: a.w, h: a.h, tiles,
    animals: a.trails.map((t, i) => ({ kind: t.kind, start: witness[i][0], home: witness[i][witness[i].length - 1] })),
    witness, seed: n, source: 'authored',
  };
}
export const AUTHORED_COUNT = AUTHORED.length;

// ---- level sequence -----------------------------------------------------------------------
export const LEVELS: (LevelSpec & { seed: number })[] = [
  { w: 5, h: 5, animals: 3, obstacles: 0, seed: 101 },
  { w: 5, h: 5, animals: 3, obstacles: 1, seed: 102 },
  { w: 5, h: 5, animals: 4, obstacles: 1, seed: 103 },
  { w: 6, h: 6, animals: 3, obstacles: 2, seed: 104 },
  { w: 6, h: 6, animals: 4, obstacles: 2, seed: 105 },
  { w: 6, h: 6, animals: 4, obstacles: 3, seed: 106 },
  { w: 6, h: 6, animals: 5, obstacles: 2, seed: 107 },
  { w: 7, h: 7, animals: 4, obstacles: 3, seed: 108 },
  { w: 7, h: 7, animals: 5, obstacles: 3, seed: 109 },
  { w: 7, h: 7, animals: 5, obstacles: 4, seed: 110 },
  { w: 7, h: 7, animals: 4, obstacles: 2, seed: 111 },
  { w: 7, h: 7, animals: 5, obstacles: 3, seed: 112 },
];
/** Spec for level n (1-based). After the shipped trail, an endless seeded 7×7 snowfall. */
export function levelSpec(n: number): LevelSpec & { seed: number } {
  if (n <= LEVELS.length) return LEVELS[n - 1];
  return { w: 7, h: 7, animals: n % 2 ? 5 : 4, obstacles: 3, seed: 1000 + n };
}
export function levelPuzzle(n: number): Puzzle {
  const spec = levelSpec(n);
  return generate(spec.seed, spec) ?? authored(n);
}
