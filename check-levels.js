// ============================================================================
//  check-levels.js: plays every Ripple level's built-in solution and checks it
// ============================================================================
//
//  Run it with Node from this folder:
//
//    node check-levels.js              check all levels
//    node check-levels.js w1-3         check only levels whose id starts with "w1-3"
//    node check-levels.js --search w1-4   draw a map of where each bobber could go (see below)
//    node check-levels.js --calibrate  measure the bobber strength FORCE (see waves.js)
//
//  "Wins" means: the meter fills (every lotus bobs enough and every boat stays
//  calm for 3 seconds; see waves.js). A level passes when:
//    1. its layout is sensible: the solution fits the tray, each piece sits
//       where the player could put it, and par matches the solution;
//    2. with no pieces at all, it is never won (tried for 30 seconds);
//    3. the built-in solution wins within 20 seconds;
//    4. it wins comfortably: every lotus gets at least 30% more bobbing than it
//       needs, and every boat at least 30% less than it can take ("margin");
//    5. it still wins when any one piece is nudged 8 units in any direction, or
//       turned 5 degrees (a finger on a phone isn't precise);
//    6. every piece is needed: take any one away and it no longer wins;
//    7. it uses its world's ingredient: world 2 has walls, world 3 has sand or reeds.
//
//  The levels are checked side by side, one per processor core (Node's
//  "worker threads"), because each level needs a few dozen test runs.
// ============================================================================

const fs = require('fs');
const path = require('path');
const os = require('os');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const P = require('./waves.js');

// Load every level file. Each one adds its levels to globalThis.LEVELS.
const dir = path.join(__dirname, 'levels');
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort()) require(path.join(dir, f));
const ALL = globalThis.LEVELS || [];

const NUDGE = 8;          // units
const TURN = 5;           // degrees
const MARGIN = 1.3;       // "30% better than needed"
const WIN_TIME = 20;      // seconds the solution gets to win
const IDLE_TIME = 30;     // seconds we wait to be sure doing nothing doesn't win


// ---------------------------------------------------------------------------
//  Checking one level
// ---------------------------------------------------------------------------

// All the slightly-off versions of one piece.
function nudges(pc) {
  const out = [];
  for (const [dx, dy] of [[NUDGE, 0], [-NUDGE, 0], [0, NUDGE], [0, -NUDGE]]) out.push({ ...pc, x: pc.x + dx, y: pc.y + dy });
  if (P.TYPES[pc.type] && P.TYPES[pc.type].rotate)
    for (const d of [TURN, -TURN]) out.push({ ...pc, angle: (pc.angle || 0) + d });
  return out;
}

// Returns { problems: [...], info: '...' } for one level.
function check(level) {
  const problems = [];
  const sol = level.solution || [];
  const st = P.createGame(level);

  // ---- 1. Layout ----
  const inPond = (o, what) => {
    if (Math.abs(o.x) > P.AREA.x || Math.abs(o.y) > P.AREA.y) problems.push(what + ' is outside the pond');
  };
  (level.lotus || []).forEach((t, i) => inPond(t, 'lotus ' + i));
  (level.boats || []).forEach((t, i) => inPond(t, 'boat ' + i));
  (level.sources || []).forEach((t, i) => inPond(t, 'fixed bobber ' + i));
  if (!(level.lotus || []).length && !(level.boats || []).length) problems.push('there is no lotus or boat');

  const world = +level.id.match(/^w(\d+)/)[1];
  const tray = level.tray || {};
  if (world === 2 && !(level.walls || []).length && !(level.rocks || []).length && !tray.wall)
    problems.push('a world 2 level needs walls or rocks');
  if (world === 3 && !(level.sand || []).length && !(level.reeds || []).length && !tray.bar && !tray.lens && !tray.reeds)
    problems.push('a world 3 level needs sand or reeds');

  // Place the solution one piece at a time, asking the game's own building rules.
  const used = {};
  sol.forEach((pc, i) => {
    if (!P.TYPES[pc.type]) { problems.push(`solution piece ${i} has unknown type "${pc.type}"`); return; }
    used[pc.type] = (used[pc.type] || 0) + 1;
    const why = P.whyNotBuildable(st, pc.type, pc.x, pc.y, pc.angle);
    if (why) problems.push(`solution piece ${i} (${pc.type}) is ${why}`);
    P.addPiece(st, pc);
  });
  for (const t in used) if (used[t] > (tray[t] || 0)) problems.push(`the solution uses more ${t}s than the tray has`);
  if (sol.length !== level.par) problems.push(`par is ${level.par} but the solution uses ${sol.length} pieces`);
  if (!sol.length) problems.push('there is no solution');
  if (problems.length) return { problems };

  // Warm the level up once; every test run below starts from a copy of it.
  const warm = P.createGame(level);
  P.warmUp(warm);
  const tryPieces = (pieces, time) => P.runLevel(level, pieces, { from: warm, time: time || WIN_TIME });

  // ---- 2. Doing nothing must not win ----
  if (tryPieces([], IDLE_TIME).won) problems.push('the level is won with no pieces at all');

  // ---- 3. The solution wins ----
  const main = tryPieces(sol);
  if (!main.won) {
    problems.push(`the solution does not win (best meter ${Math.round(main.best * 100)}%)`);
    problems.push('readings: ' + describe(P.runLevel(level, sol, { from: warm, time: 14, keepGoing: true }).targets));
    return { problems };
  }

  // ---- 4. Margins: run on to a steady state and look at the readings ----
  const steady = P.runLevel(level, sol, { from: warm, time: 14, keepGoing: true });
  const worst = Math.min(...steady.targets.map(t => t.ratio));
  if (worst < MARGIN)
    problems.push(`the margin is too small: ${describe(steady.targets)} (each needs ${MARGIN.toFixed(2)})`);

  // ---- 5. Nudges ----
  let bad = 0, total = 0;
  const badList = [];
  sol.forEach((pc, i) => {
    for (const n of nudges(pc)) {
      total++;
      if (!tryPieces(sol.map((o, j) => j === i ? n : o)).won) { bad++; badList.push(`#${i} ${n.x - pc.x},${n.y - pc.y},${(n.angle || 0) - (pc.angle || 0)}`); }
    }
  });
  if (bad) problems.push(`the solution is fragile: ${bad} of ${total} small nudges make it fail (${badList.join('; ')})`);

  // ---- 6. Every piece is needed ----
  if (sol.length > 1) sol.forEach((pc, i) => {
    if (tryPieces(sol.filter((o, j) => j !== i)).won) problems.push(`solution piece ${i} (${pc.type}) is not needed`);
  });

  return { problems, info: `won after ${main.time.toFixed(1)} s, ${sol.length} piece${sol.length > 1 ? 's' : ''}, margin ${worst.toFixed(2)}  [${describe(steady.targets)}]` };
}

// "lotus 1.62, boat 2.10": each target's ratio (1 = only just happy).
function describe(targets) {
  return targets.map(t => `${t.kind} ${t.ratio.toFixed(2)}`).join(', ');
}


// ---------------------------------------------------------------------------
//  --calibrate: how hard must a bobber push to give amplitude 1 at 160 units?
// ---------------------------------------------------------------------------
// We put one bobber in the middle of an empty pond, with "lotuses" 160 units
// away in four directions, run it to a steady state, and average what they
// read. The waves are "linear" (twice the push gives twice the waves), so the
// right FORCE is simply the current FORCE divided by that reading.
function calibrate() {
  const level = { id: 'cal', sources: [{ x: 0, y: 0 }],
    lotus: [{ x: 160, y: 0 }, { x: -160, y: 0 }, { x: 0, y: 160 }, { x: 113.137, y: 113.137 }] };
  const st = P.createGame(level);
  P.warmUp(st, 12);
  const amps = st.targets.map(T => T.amp);
  const mean = amps.reduce((a, b) => a + b, 0) / amps.length;
  console.log('readings at 160 units (east, west, south, diagonal):', amps.map(a => a.toFixed(4)).join(', '));
  console.log('with FORCE =', P.FORCE, 'the average is', mean.toFixed(5));
  console.log('so FORCE should be', (P.FORCE / mean).toFixed(4));
}


// ---------------------------------------------------------------------------
//  --search: where could each bobber go?
// ---------------------------------------------------------------------------
// Running the whole game for every possible spot would be slow. Instead we use
// a neat property of waves called RECIPROCITY: the effect at a lotus of a
// bobber at spot X is exactly the same as the effect at spot X of a bobber
// sitting on the lotus. (This holds for our grid too, because every connection
// works the same both ways.)
//
// So for each lotus and boat we run ONE simulation with a test bobber ("probe")
// on it, and record how the water moves in every cell. From that one run we
// can read off, instantly, what a bobber anywhere would do to that lotus.
//
// The water's motion in a cell is described by a "phasor": a pair of numbers
// (re, im) giving how big the up-and-down motion is and when in the beat it
// peaks. Phasors from different bobbers simply add up, which is interference.
// We get a cell's phasor by multiplying its height by cos and sin of the beat
// over whole beats and averaging ("demodulating").

const SETTLE = 10;          // seconds to let the probe's waves fill the pond
const BEATS = 6;            // whole beats to average over

// Runs a game and returns the phasor of every cell (and of every target reading).
function phasors(level, pieces, probe) {
  const st = P.createGame(level);
  if (probe) st.probes = [{ kernel: P.makeKernel(probe.x, probe.y, P.TARGET_RAD), phase: 0 }];
  for (const pc of pieces) P.addPiece(st, pc);
  P.warmUp(st, SETTLE);
  const N = st.u.length, re = new Float64Array(N), im = new Float64Array(N);
  const tre = st.targets.map(() => 0), tim = st.targets.map(() => 0);
  const steps = BEATS * P.PERIOD_STEPS;
  for (let s = 0; s < steps; s++) {
    // The push used in this step is SIN[n % 36] for the step number n before it.
    const theta = 2 * Math.PI * (st.n % P.PERIOD_STEPS) / P.PERIOD_STEPS;
    P.step(st);
    const c = Math.cos(theta), sn = Math.sin(theta), u = st.u;
    for (let k = 0; k < N; k++) { re[k] += u[k] * c; im[k] += u[k] * sn; }
    st.targets.forEach((T, i) => { const v = P.readKernel(u, T.kernel); tre[i] += v * c; tim[i] += v * sn; });
  }
  const f = 2 / steps;
  for (let k = 0; k < N; k++) { re[k] *= f; im[k] *= f; }
  return { st, re, im, targets: tre.map((r, i) => [r * f, tim[i] * f]) };
}

function search(level) {
  const sol = level.solution || [];
  const geometry = sol.filter(pc => P.TYPES[pc.type].kind !== 'source');   // walls, sand and reeds stay put
  const sources = sol.map((pc, i) => ({ pc, i })).filter(o => P.TYPES[o.pc.type].kind === 'source');

  // The fixed bobbers' effect on every target (with the solution's walls and sand in place).
  const base = phasors(level, geometry, null);
  const targets = base.st.targets;
  // One probe run per target, with no fixed bobbers (their effect is in `base`).
  const quiet = Object.assign({}, level, { sources: [] });
  const maps = targets.map(T => phasors(quiet, geometry, T));

  // The phasor a bobber at (x, y) gives target t (by reciprocity).
  const effect = (t, x, y, anti) => {
    const K = P.makeKernel(x, y, P.SOURCE_RAD), m = maps[t];
    let re = 0, im = 0;
    for (let k = 0; k < K.idx.length; k++) { re += K.w[k] * m.re[K.idx[k]]; im += K.w[k] * m.im[K.idx[k]]; }
    return anti ? [-re, -im] : [re, im];
  };
  // The worst ratio over all targets (1 = only just happy), given phasor sums.
  const score = sums => Math.min(...targets.map((T, t) => {
    const amp = Math.hypot(sums[t][0], sums[t][1]);
    return T.kind === 'lotus' ? amp / T.need : T.max / Math.max(amp, 1e-9);
  }));

  console.log(`\n${level.id}  ${level.name}`);
  console.log('Fixed bobbers alone give: ' + targets.map((T, t) => `${T.kind} ${Math.hypot(...base.targets[t]).toFixed(2)}`).join(', '));
  if (!sources.length) { console.log('(the solution has no bobbers to search for)'); return; }

  for (const { pc, i } of sources) {
    // Everything except this bobber.
    const others = sources.filter(o => o.i !== i);
    const sums0 = targets.map((T, t) => {
      let [re, im] = base.targets[t];
      for (const o of others) { const e = effect(t, o.pc.x, o.pc.y, o.pc.type === 'anti'); re += e[0]; im += e[1]; }
      return [re, im];
    });
    const anti = pc.type === 'anti';
    // For the building rules, place the other pieces in a scratch game.
    const scratch = P.createGame(level);
    for (const o of sol) if (o !== pc) P.addPiece(scratch, o);

    console.log(`\nWhere could solution piece #${i} (${pc.type}) go, with the others where they are?`);
    console.log('  # wins with margin   + wins   - nearly   . no   (blank: not allowed)');
    console.log('  L lotus  B boat  o fixed bobber  @ this piece now  * other pieces');
    // Each character stands for a 15 x 20 unit patch of the pond (80 x 40 characters).
    const COLS = 80, ROWS = 40, cw = 2 * P.AREA.x / COLS, ch = 2 * P.AREA.y / ROWS;
    let wins = 0, cells = 0;
    for (let r = 0; r < ROWS; r++) {
      let line = '  ';
      for (let c = 0; c < COLS; c++) {
        const x0 = -P.AREA.x + c * cw, y0 = -P.AREA.y + r * ch, x = x0 + cw / 2, y = y0 + ch / 2;
        const inBox = o => o.x >= x0 && o.x < x0 + cw && o.y >= y0 && o.y < y0 + ch;
        let mark = null;
        if ((level.lotus || []).some(inBox)) mark = 'L';
        else if ((level.boats || []).some(inBox)) mark = 'B';
        else if ((level.sources || []).some(inBox)) mark = 'o';
        else if (inBox(pc)) mark = '@';
        else if (sol.some(o => o !== pc && inBox(o))) mark = '*';
        if (mark) { line += mark; continue; }
        if (P.whyNotBuildable(scratch, pc.type, x, y, 0)) { line += ' '; continue; }
        const sums = sums0.map((s, t) => { const e = effect(t, x, y, anti); return [s[0] + e[0], s[1] + e[1]]; });
        const sc = score(sums);
        cells++; if (sc >= 1) wins++;
        line += sc >= MARGIN ? '#' : sc >= 1 ? '+' : sc >= 0.8 ? '-' : '.';
      }
      console.log(line);
    }
    const scoreAt = (x, y) => score(sums0.map((s, t) => { const e = effect(t, x, y, anti); return [s[0] + e[0], s[1] + e[1]]; }));
    console.log(`  At its solution spot it scores ${scoreAt(pc.x, pc.y).toFixed(2)}. ${wins} of ${cells} allowed spots win (${(100 * wins / Math.max(cells, 1)).toFixed(0)}%).`);

    // The most robust spots: we want a spot that wins with the margin, and still
    // wins when nudged 8 units in any direction. "Robustness" r is the worse of
    // (score here / MARGIN) and (worst nudged score / 1). r >= 1 passes both.
    // (This uses the steady state; the real checker then confirms with full runs.)
    const best = [];
    for (let y = -P.AREA.y + 10; y < P.AREA.y; y += 10) for (let x = -P.AREA.x + 10; x < P.AREA.x; x += 10) {
      if (P.whyNotBuildable(scratch, pc.type, x, y, 0)) continue;
      let r = scoreAt(x, y) / MARGIN;
      for (const [dx, dy] of [[NUDGE, 0], [-NUDGE, 0], [0, NUDGE], [0, -NUDGE]]) {
        if (r < 0.9) break;
        r = Math.min(r, scoreAt(x + dx, y + dy));
      }
      best.push({ x, y, r });
    }
    best.sort((a, b) => b.r - a.r);
    console.log('  Most robust spots: ' + best.slice(0, 6).map(b => `(${b.x}, ${b.y}) ${b.r.toFixed(2)}`).join('   '));
    const good = best.filter(b => b.r >= 1).length;
    console.log(`  ${good} spots on a 10-unit grid pass with margin and nudges.`);
  }
}


// ---------------------------------------------------------------------------
//  Main: share the levels out among worker threads and print the results
// ---------------------------------------------------------------------------
if (isMainThread) {
  const args = process.argv.slice(2);
  if (args[0] === '--calibrate') { calibrate(); process.exit(0); }
  if (args[0] === '--search') {
    const lv = ALL.filter(l => l.id.startsWith(args[1] || ''));
    if (!lv.length) { console.log('No levels found.'); process.exit(1); }
    for (const l of lv) search(l);
    process.exit(0);
  }
  const prefix = args[0] || '';
  const levels = ALL.filter(l => l.id.startsWith(prefix));
  if (!levels.length) { console.log('No levels found.'); process.exit(1); }

  const results = new Array(levels.length);
  let next = 0, done = 0;
  const started = Date.now();
  const threads = Math.max(1, Math.min(levels.length, os.cpus().length - 1));
  const finish = () => {
    let failed = 0;
    levels.forEach((level, i) => {
      const r = results[i];
      if (r.problems.length) {
        failed++;
        console.log(`FAIL  ${level.id}  ${level.name}`);
        for (const p of r.problems) console.log('        - ' + p);
      } else console.log(`ok    ${level.id}  ${level.name}  (${r.info})`);
    });
    console.log(failed ? `\n${failed} of ${levels.length} levels failed.` : `\nAll ${levels.length} levels pass.`);
    console.log(`(${((Date.now() - started) / 1000).toFixed(1)} s)`);
    process.exit(failed ? 1 : 0);
  };
  for (let w = 0; w < threads; w++) {
    const worker = new Worker(__filename, { workerData: { prefix } });
    const give = () => { if (next < levels.length) worker.postMessage(next++); else worker.terminate(); };
    worker.on('message', ({ i, result }) => { results[i] = result; if (++done === levels.length) finish(); else give(); });
    worker.on('error', e => { console.error(e); process.exit(2); });
    give();
  }
} else {
  // A worker: check the levels it is given, one at a time.
  const levels = ALL.filter(l => l.id.startsWith(workerData.prefix));
  parentPort.on('message', i => {
    let result;
    try { result = check(levels[i]); } catch (e) { result = { problems: ['crashed: ' + (e.stack || e)] }; }
    parentPort.postMessage({ i, result });
  });
}
