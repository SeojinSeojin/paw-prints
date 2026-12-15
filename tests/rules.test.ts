import { describe, expect, test } from 'vitest';
import {
  type Puzzle, type Board, SNOW, ROCK, LEVELS, AUTHORED_COUNT,
  newBoard, extend, backtrackTo, undoStep, resetPath, canStep, isComplete, isWon, coverage, stars,
  solve, checkSolution, hint, generate, generateCandidate, hamiltonian, levelPuzzle, levelSpec, authored, neighbors, idx, walkableCount,
} from '../src/game/rules';
import { Rng } from '../src/engine/rng';

/** Tiny hand-made 4×3 board:
 *  F . . f      F = fox start, f = fox home
 *  B # . .      B = bear start, # = rock
 *  . . . b      b = bear home
 */
function tiny(): Puzzle {
  const w = 4, h = 3, g = { w };
  const tiles = new Array(w * h).fill(SNOW);
  tiles[idx(g, 1, 1)] = ROCK;
  const fox = [idx(g, 0, 0), idx(g, 1, 0), idx(g, 2, 0), idx(g, 3, 0)];
  const bear = [idx(g, 0, 1), idx(g, 0, 2), idx(g, 1, 2), idx(g, 2, 2), idx(g, 2, 1), idx(g, 3, 1), idx(g, 3, 2)];
  return {
    id: 'tiny', w, h, tiles, seed: 0, source: 'authored', witness: [fox, bear],
    animals: [{ kind: 'fox', start: fox[0], home: fox[3] }, { kind: 'bear', start: bear[0], home: bear[6] }],
  };
}
const go = (p: Puzzle, b: Board, i: number, cells: number[]): Board => {
  for (const c of cells) { const r = extend(p, b, i, c); if (!r.ok) throw new Error(`step ${c}: ${r.reason}`); b = r.board; }
  return b;
};

describe('legal steps', () => {
  const p = tiny();
  test('orthogonal adjacent snow step is accepted and is pure', () => {
    const b = newBoard(p);
    const r = extend(p, b, 0, 1);
    expect(r.ok).toBe(true);
    expect(b.paths[0]).toEqual([0]); // original untouched
    if (r.ok) expect(r.board.paths[0]).toEqual([0, 1]);
  });
  test('diagonal / distant steps are rejected', () => {
    const b = newBoard(p);
    expect(canStep(p, b, 0, idx(p, 1, 1))).toMatchObject({ ok: false });
    expect(canStep(p, b, 0, 2)).toMatchObject({ ok: false, reason: 'notAdjacent' });
  });
  test('obstacles block', () => {
    const b = go(p, newBoard(p), 0, [1]);
    expect(canStep(p, b, 0, idx(p, 1, 1))).toMatchObject({ ok: false, reason: 'obstacle' });
  });
  test('crossing another animal\'s prints is rejected', () => {
    let b = go(p, newBoard(p), 1, [idx(p, 0, 2), idx(p, 1, 2), idx(p, 2, 2), idx(p, 2, 1)]);
    b = go(p, b, 0, [1, 2]);
    expect(canStep(p, b, 0, idx(p, 2, 1))).toMatchObject({ ok: false, reason: 'prints', owner: 1 });
  });
  test('stepping onto own prints is rejected (no self-crossing)', () => {
    // 5×5 open field to make a loop attempt
    const q: Puzzle = { ...tiny(), w: 3, h: 3, tiles: new Array(9).fill(SNOW), animals: [{ kind: 'fox', start: 0, home: 8 }], witness: [[0, 1, 2, 5, 4, 3, 6, 7, 8]] };
    const b = go(q, newBoard(q), 0, [1, 4, 3]);
    expect(canStep(q, b, 0, 0)).toMatchObject({ ok: false, reason: 'own' });
  });
  test('other animals\' start and home cells are reserved', () => {
    const b = newBoard(p);
    // fox head at 0; bear start is (0,1) directly below
    expect(canStep(p, b, 0, idx(p, 0, 1))).toMatchObject({ ok: false, reason: 'reserved', owner: 1 });
    // walk bear next to fox home and try to enter it
    const b2 = go(p, b, 1, [idx(p, 0, 2), idx(p, 1, 2), idx(p, 2, 2), idx(p, 2, 1), idx(p, 2, 0)]);
    expect(canStep(p, b2, 1, idx(p, 3, 0))).toMatchObject({ ok: false, reason: 'reserved', owner: 0 });
  });
  test('reaching home ends the path; no further steps', () => {
    const b = go(p, newBoard(p), 0, [1, 2]);
    const r = extend(p, b, 0, 3);
    expect(r.ok && r.reachedHome).toBe(true);
    if (!r.ok) return;
    expect(isComplete(p, r.board, 0)).toBe(true);
    expect(canStep(p, r.board, 0, idx(p, 3, 1))).toMatchObject({ ok: false, reason: 'complete' });
  });
});

describe('backtrack / undo / reset exactness', () => {
  const p = tiny();
  test('undoStep pops exactly one print and never the start', () => {
    const b = go(p, newBoard(p), 1, [idx(p, 0, 2), idx(p, 1, 2)]);
    expect(undoStep(b, 1)!.paths[1]).toEqual([idx(p, 0, 1), idx(p, 0, 2)]);
    expect(undoStep(newBoard(p), 1)).toBeNull();
  });
  test('backtrackTo rewinds to the chosen print, other trails untouched', () => {
    let b = go(p, newBoard(p), 1, [idx(p, 0, 2), idx(p, 1, 2), idx(p, 2, 2)]);
    b = go(p, b, 0, [1]);
    const r = backtrackTo(b, 1, idx(p, 0, 2))!;
    expect(r.paths[1]).toEqual([idx(p, 0, 1), idx(p, 0, 2)]);
    expect(r.paths[0]).toEqual([0, 1]);
    expect(backtrackTo(b, 1, idx(p, 2, 2))).toBeNull(); // already head
  });
  test('undoing a finished trail un-finishes it', () => {
    const b = go(p, newBoard(p), 0, [1, 2, 3]);
    expect(isComplete(p, b, 0)).toBe(true);
    expect(isComplete(p, undoStep(b, 0)!, 0)).toBe(false);
  });
  test('resetPath clears one trail; newBoard clears all', () => {
    let b = go(p, newBoard(p), 0, [1, 2]);
    b = go(p, b, 1, [idx(p, 0, 2)]);
    const r = resetPath(p, b, 0);
    expect(r.paths[0]).toEqual([0]);
    expect(r.paths[1]).toEqual(b.paths[1]);
    expect(newBoard(p).paths).toEqual([[0], [idx(p, 0, 1)]]);
  });
  test('random step/undo round trips restore the exact board (1000x)', () => {
    const q = levelPuzzle(5);
    const rng = new Rng(7);
    let b = newBoard(q);
    for (let t = 0; t < 1000; t++) {
      const i = rng.int(q.animals.length);
      const hd = b.paths[i][b.paths[i].length - 1];
      const opts = neighbors(q, hd).filter((c) => canStep(q, b, i, c).ok);
      if (!opts.length) { b = rng.int(2) ? newBoard(q) : b; continue; }
      const before = JSON.stringify(b);
      const r = extend(q, b, i, rng.pick(opts));
      if (!r.ok) throw new Error('legal step rejected');
      expect(JSON.stringify(undoStep(r.board, i))).toBe(before);
      if (rng.int(3)) b = r.board;
    }
  });
});

describe('win + coverage', () => {
  const p = tiny();
  test('win only when every animal is home', () => {
    let b = go(p, newBoard(p), 0, [1, 2, 3]);
    expect(isWon(p, b)).toBe(false);
    b = go(p, b, 1, p.witness[1].slice(1));
    expect(isWon(p, b)).toBe(true);
  });
  test('coverage counts starts, prints and reached homes over walkable cells', () => {
    expect(walkableCount(p)).toBe(11);
    const b0 = newBoard(p);
    expect(coverage(p, b0)).toEqual({ covered: 2, walkable: 11, pct: 18 });
    const full = go(p, go(p, b0, 0, p.witness[0].slice(1)), 1, p.witness[1].slice(1));
    expect(coverage(p, full)).toEqual({ covered: 11, walkable: 11, pct: 100 });
    expect(stars(p, full)).toBe(3);
  });
  test('a shorter (non-perfect) win scores fewer stars', () => {
    const q: Puzzle = { id: 'open', w: 3, h: 3, tiles: new Array(9).fill(SNOW), seed: 0, source: 'authored', animals: [{ kind: 'fox', start: 0, home: 2 }], witness: [[0, 3, 6, 7, 4, 1, 2]] };
    const short = go(q, newBoard(q), 0, [1, 2]);
    expect(isWon(q, short)).toBe(true);
    expect(coverage(q, short).pct).toBe(33);
    expect(stars(q, short)).toBe(1);
    const sevenOfNine = go(q, newBoard(q), 0, [3, 6, 7, 4, 1, 2]);
    expect(coverage(q, sevenOfNine).pct).toBe(77);
    expect(stars(q, sevenOfNine)).toBe(1);
    expect(stars(q, newBoard(q))).toBe(0);
  });
});

describe('solver + hints', () => {
  test('solver finds a full-coverage solution that passes the rules', () => {
    const p = tiny();
    const s = solve(p);
    expect(s.paths).not.toBeNull();
    expect(checkSolution(p, s.paths!)).toBeNull();
  });
  const open3 = (): Puzzle => ({ id: 'open', w: 3, h: 3, tiles: new Array(9).fill(SNOW), seed: 0, source: 'authored', animals: [{ kind: 'fox', start: 0, home: 2 }], witness: [[0, 3, 6, 7, 4, 1, 2]] });
  test('solver reports no perfect solution once a snow cell is cut off', () => {
    const q = open3();
    const b = go(q, newBoard(q), 0, [3, 4]); // corner (0,2) now a dead end
    expect(solve(q, b).paths).toBeNull();
    expect(solve(q, b, { full: false }).paths).not.toBeNull();
    const p = tiny();
    const won = go(p, go(p, newBoard(p), 0, [1, 2, 3]), 1, [idx(p, 0, 2), idx(p, 1, 2), idx(p, 2, 2), idx(p, 3, 2)]);
    expect(isWon(p, won)).toBe(true);
    expect(solve(p, won).paths).toBeNull();
    expect(stars(p, won)).toBe(2); // 9/11 = 81 %
  });
  test('hint gives the next correct cell, or a rewind point when off-track', () => {
    const p = tiny();
    const h0 = hint(p, newBoard(p), 0)!;
    expect(h0).toEqual({ kind: 'next', animal: 0, cell: 1 });
    const q = open3();
    expect(hint(q, go(q, newBoard(q), 0, [3, 4]), 0)).toEqual({ kind: 'backtrack', animal: 0, cell: 3 });
    expect(hint(q, go(q, newBoard(q), 0, [3]), 0)).toEqual({ kind: 'next', animal: 0, cell: 6 });
  });
  test('following hints alone always reaches a perfect solve', () => {
    for (const n of [1, 4, 9]) {
      const p = levelPuzzle(n);
      let b = newBoard(p);
      for (let guard = 0; guard < 100 && !isWon(p, b); guard++) {
        const h = hint(p, b, 0)!;
        expect(h.kind).toBe('next');
        const r = extend(p, b, h.animal, h.cell);
        expect(r.ok).toBe(true);
        if (r.ok) b = r.board;
      }
      expect(stars(p, b)).toBe(3);
    }
  });
});

describe('generator', () => {
  test('Hamiltonian path visits every cell once with orthogonal steps', () => {
    for (const s of [1, 2, 3]) {
      const h = hamiltonian(6, 5, new Rng(s));
      expect(new Set(h).size).toBe(30);
      for (let i = 1; i < h.length; i++) expect(neighbors({ w: 6, h: 5 }, h[i - 1])).toContain(h[i]);
    }
  });
  test('deterministic per seed', () => {
    expect(JSON.stringify(generate(42, LEVELS[4]))).toBe(JSON.stringify(generate(42, LEVELS[4])));
  });
  test('seed sweep: 200 seeds, every accepted puzzle verified, distinct', () => {
    const ids = new Set<string>();
    let fails = 0, candidatesRejected = 0;
    for (let s = 0; s < 200; s++) {
      if (!generateCandidate(s, LEVELS[7])) candidatesRejected++;
      const p = generate(s, LEVELS[7]);
      if (!p) { fails++; continue; }
      expect(checkSolution(p, p.witness)).toBeNull();
      ids.add(JSON.stringify(p.tiles) + JSON.stringify(p.animals));
    }
    console.log(`seed sweep 7x7: generate failures=${fails}/200, raw candidates rejected=${candidatesRejected}/200, distinct=${ids.size}`);
    expect(fails).toBe(0);
    expect(ids.size).toBeGreaterThan(190);
  });
});

describe('every shipped level is solver-valid', () => {
  const rows: string[] = [];
  for (let n = 1; n <= LEVELS.length + 4; n++) {
    test(`level ${n}`, () => {
      const p = levelPuzzle(n);
      const spec = levelSpec(n);
      expect(p.source).toBe('generated');
      expect([p.w, p.h, p.animals.length]).toEqual([spec.w, spec.h, spec.animals]);
      expect(new Set(p.animals.map((a) => a.kind)).size).toBe(p.animals.length);
      expect(checkSolution(p, p.witness)).toBeNull();
      const s = solve(p);
      expect(s.paths).not.toBeNull();
      expect(checkSolution(p, s.paths!)).toBeNull();
      rows.push(`L${n} ${p.id} solverNodes=${s.nodes} trails=${p.witness.map((q) => q.length).join('/')}`);
      if (n === LEVELS.length + 4) console.log(rows.join('\n'));
    });
  }
  for (let i = 0; i < AUTHORED_COUNT; i++) {
    test(`authored fallback ${i}`, () => {
      const p = authored(i);
      expect(checkSolution(p, p.witness)).toBeNull();
      const s = solve(p);
      expect(checkSolution(p, s.paths!)).toBeNull();
    });
  }
});
