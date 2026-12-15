/**
 * Paw Prints smoke route: real mouse drags (desktop) and real touch drags via CDP touch events
 * (phone) at hook-provided screen coordinates. Covers: intro → drag a trail → drag-back
 * backtrack → Undo → blocked crossing attempt (rejected) → Clear trail / Clear all → tap-to-step
 * → Hint → solve the level by replaying the stored witness through real drags → perfect result
 * card + local best → Next trail.
 */
export async function play({ page, base, shot, check, state, mobile }) {
  const LEVEL = 3;
  await page.goto(base + `?test&level=${LEVEL}`);
  await page.waitForSelector('#play', { state: 'visible' });
  await page.waitForTimeout(700);
  await shot('01-intro');
  await tapEl(page, '#play', mobile);
  await page.waitForFunction(() => window.__game?.state().phase === 'play');
  let s = await state();
  check('starts in play with only start prints', s.animals.every((a) => a.path.length === 1) && s.coverage.covered === s.animals.length, `level=${s.level} ${s.w}x${s.h} animals=${s.animals.length} id=${s.puzzleId}`);

  const hook = (fn, ...args) => page.evaluate(([f, a]) => window.__game[f](...a), [fn, args]);
  const N = s.w * s.h;
  const pts = [];
  for (let c = 0; c < N; c++) pts.push(await hook('cellToScreen', c));
  const witness = await hook('witness');
  const cdp = mobile ? await page.context().newCDPSession(page) : null;

  /** Real drag through the given cells (pointer down on the first). */
  async function drag(cells) {
    const P = cells.map((c) => pts[c]);
    if (!mobile) {
      await page.mouse.move(P[0].x, P[0].y);
      await page.mouse.down();
      for (let i = 1; i < P.length; i++) await page.mouse.move(P[i].x, P[i].y, { steps: 3 });
      await page.mouse.up();
    } else {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: P[0].x, y: P[0].y, id: 1 }] });
      for (let i = 1; i < P.length; i++) {
        for (let k = 1; k <= 3; k++) {
          const x = P[i - 1].x + ((P[i].x - P[i - 1].x) * k) / 3, y = P[i - 1].y + ((P[i].y - P[i - 1].y) * k) / 3;
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y, id: 1 }] });
          await page.waitForTimeout(8);
        }
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    await page.waitForTimeout(120);
  }
  const tapCell = async (c) => { if (mobile) await page.touchscreen.tap(pts[c].x, pts[c].y); else await page.mouse.click(pts[c].x, pts[c].y); await page.waitForTimeout(120); };
  const settle = () => page.waitForFunction(() => ['play', 'result'].includes(window.__game.state().phase), null, { timeout: 15000 });

  // 1) drag the first animal three steps along its witness trail
  const w0 = witness[0];
  await drag(w0.slice(0, 4));
  s = await state();
  check('drag draws prints cell by cell', JSON.stringify(s.animals[0].path) === JSON.stringify(w0.slice(0, 4)) && s.coverage.covered === s.animals.length + 3, `path=${s.animals[0].path.join(',')} cov=${s.coverage.pct}%`);
  await page.waitForTimeout(300);
  await shot('02-drawing');

  // 2) grab the head and drag back one cell → backtrack
  await drag([w0[3], w0[2]]);
  s = await state();
  check('dragging back over prints backtracks', s.animals[0].path.length === 3, `len=${s.animals[0].path.length}`);
  // 3) Undo button pops one more
  await tapEl(page, '#btn-undo', mobile);
  s = await state();
  check('Undo removes exactly one print', s.animals[0].path.length === 2 && s.animals[0].path[1] === w0[1]);

  // 4) blocked crossing: lay animal 0's trail up to (not into) its home, then push another animal into it
  await drag(w0.slice(1, w0.length - 1));
  s = await state();
  check('trail extended to just before home', s.animals[0].path.length === w0.length - 1 && !s.animals[0].complete);
  const adj = (a, b) => Math.abs((a % s.w) - (b % s.w)) + Math.abs(Math.floor(a / s.w) - Math.floor(b / s.w)) === 1;
  // find the first cell along another animal's witness trail that touches animal 0's prints
  let pair = null;
  const prints0 = s.animals[0].path.slice(1);
  for (let j = 1; j < s.animals.length && !pair; j++) {
    for (let k = 0; k < witness[j].length - 1 && !pair; k++) {
      const c = prints0.find((x) => adj(x, witness[j][k]));
      if (c != null) pair = { j, k, c };
    }
  }
  const before = await state();
  check('found a crossing setup', !!pair, JSON.stringify(pair));
  await drag([...witness[pair.j].slice(0, pair.k + 1), pair.c]);
  s = await state();
  check('crossing another trail is rejected', s.animals[pair.j].path.length === pair.k + 1 && s.blockedCount > before.blockedCount && s.lastBlock?.reason === 'prints' && JSON.stringify(s.animals[0].path) === JSON.stringify(before.animals[0].path), `animal ${pair.j} → cell ${pair.c}: ${s.lastBlock?.reason}`);
  await page.waitForTimeout(80);
  await shot('03-blocked');

  // 5) Clear all, tap-to-step, Clear trail
  await tapEl(page, '#btn-reset-all', mobile);
  s = await state();
  check('Clear all resets every trail', s.animals.every((a) => a.path.length === 1) && s.coverage.covered === s.animals.length);
  const w1 = witness[1];
  await tapCell(w1[0]);
  await tapCell(w1[1]);
  await tapCell(w1[2]);
  s = await state();
  check('tapping adjacent cells steps the active animal', s.active === 1 && JSON.stringify(s.animals[1].path) === JSON.stringify(w1.slice(0, 3)), `path=${s.animals[1].path.join(',')}`);
  await tapEl(page, '#pick-0', mobile);
  check('picker selects an animal', (await state()).active === 0);
  await tapEl(page, '#pick-1', mobile);
  await tapEl(page, '#btn-reset-path', mobile);
  s = await state();
  check('Clear trail resets that animal', s.active === 1 && s.animals.every((a) => a.path.length === 1));

  // 6) Hint
  await tapEl(page, '#btn-hint', mobile);
  s = await state();
  check('Hint reveals one next cell (no auto-solve)', s.hint && s.hint.kind === 'next' && adj(s.hint.cell, s.animals[s.hint.animal].path.at(-1)) && s.hintsUsed === 1 && s.animals.every((a) => a.path.length === 1), JSON.stringify(s.hint));
  await page.waitForTimeout(300);
  await shot('04-hint');

  // 7) solve by replaying the witness through real drags
  for (let i = 0; i < witness.length; i++) {
    await drag(witness[i]);
    if (i === witness.length - 1) {
      await page.waitForTimeout(mobile ? 420 : 520);
      await shot('05-walk-home');
    }
    await settle();
    s = await state();
    check(`animal ${i} reaches home`, s.animals[i].complete, `len=${s.animals[i].path.length}`);
  }
  await page.waitForFunction(() => window.__game.state().phase === 'result', null, { timeout: 20000 });
  await page.waitForSelector('#btn-next', { state: 'visible' });
  await page.waitForTimeout(900);
  s = await state();
  check('perfect win: 100% snow, 3 stars', s.won && s.coverage.pct === 100 && s.stars === 3 && s.result?.stars === 3, `cov=${s.coverage.covered}/${s.coverage.walkable}`);
  check('best coverage stored locally', s.best === 100);
  const card = await page.textContent('.card');
  check('result card shows coverage', card.includes('100%') && card.includes(`Level ${LEVEL}`));
  await shot('06-result');

  // 8) Next trail
  await tapEl(page, '#btn-next', mobile);
  await page.waitForTimeout(500);
  s = await state();
  check('Next trail loads the next level fresh', s.phase === 'play' && s.level === LEVEL + 1 && s.animals.every((a) => a.path.length === 1) && !s.modal, `id=${s.puzzleId}`);
  await shot('07-next');

  // 9) non-perfect win on the next level: shortest-first solution → 'Keep printing' keeps trails, undo un-wins
  const quick = await hook('quickSolution');
  const pts2 = [];
  for (let c = 0; c < s.w * s.h; c++) pts2.push(await hook('cellToScreen', c));
  pts.length = 0; pts.push(...pts2);
  for (let i = 0; i < quick.length; i++) { await drag(quick[i]); await settle(); }
  await page.waitForFunction(() => window.__game.state().phase === 'result', null, { timeout: 20000 });
  await page.waitForTimeout(900);
  s = await state();
  if (s.stars < 3) {
    check('non-perfect win scores < 3 stars', s.won && s.result.stars < 3 && s.coverage.pct < 100, `cov=${s.coverage.pct}% stars=${s.stars}`);
    await shot('08-partial-result');
    await tapEl(page, '#btn-improve', mobile);
    await page.waitForTimeout(200);
    s = await state();
    check('Keep printing returns to the board with trails intact', s.phase === 'play' && !s.modal && s.won && s.animals.every((a) => a.complete));
    const last = s.active;
    await tapEl(page, '#btn-undo', mobile);
    s = await state();
    check('Undo after a win sends the animal back out', !s.won && !s.animals[last].complete, `animal ${last}`);
    await tapEl(page, '#btn-reset-all', mobile);
    s = await state();
    check('Clear all after a win restarts the level', s.animals.every((a) => a.path.length === 1) && s.phase === 'play');
  } else {
    check('quick solution happened to be perfect (non-perfect path not exercised)', true);
    await tapEl(page, '#btn-retry', mobile);
  }

  if (!mobile) {
    // keyboard: arrow toward the first witness cell, then Z to undo
    const w = await hook('witness');
    const a = w[0][0], b = w[0][1];
    const key = b === a + 1 ? 'ArrowRight' : b === a - 1 ? 'ArrowLeft' : b > a ? 'ArrowDown' : 'ArrowUp';
    await page.keyboard.press('1');
    check('number key selects an animal', (await state()).active === 0);
    await page.keyboard.press(key);
    s = await state();
    check('arrow key steps the active animal', s.animals[0].path.length === 2 && s.animals[0].path[1] === b, key);
    await page.keyboard.press('z');
    s = await state();
    check('Z undoes the step', s.animals[0].path.length === 1);
  }
}

async function tapEl(page, sel, mobile) {
  const box = await page.locator(sel).boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  if (mobile) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
  await page.waitForTimeout(80);
}
