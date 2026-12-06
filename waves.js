// ============================================================================
//  waves.js: the rules of Ripple
// ============================================================================
//
//  WHAT THIS FILE IS
//  -----------------
//  This file is the "physics" of the game: how water waves move, how the
//  pieces you place change them, and how the game decides that you have won.
//  It does no drawing at all. Two programs use it:
//
//    * index.html (the game in the browser) runs it 120 times a second and
//      hands the water heights to render.js to be painted;
//    * check-levels.js (run with Node, outside the browser) uses it to play
//      every level's built-in solution and make sure the level works.
//
//  Because both use this same file, a level that passes the checker behaves
//  the same way in the game.
//
//
//  THE BIG IDEA: THE POND IS A GRID OF LITTLE CELLS
//  ------------------------------------------------
//  We cut the pond into a grid of small squares ("cells"), 5 units wide.
//  Each cell remembers one number: how high the water is there right now
//  (0 = flat, positive = a crest, negative = a trough).
//
//  Every 1/120 of a second, every cell looks at its four neighbours:
//
//                 [ N ]
//           [ W ] [ me ] [ E ]
//                 [ S ]
//
//  If the neighbours are higher than me on average, I get pulled up; if they
//  are lower, I get pulled down. And whatever way I was already moving, I keep
//  moving that way (water has momentum). Those two rules, repeated thousands
//  of times, are enough to make rings spread out, bounce off walls, squeeze
//  through gaps and cross through each other. This is called simulating the
//  "wave equation".
//
//  How a cell keeps its momentum: we remember the height one step ago as well
//  as now. "Where I'll be next" = "where I am" + "how far I moved last step"
//  + "the pull from my neighbours". In code (the "leapfrog step"):
//
//      next = 2*now - before + pull
//
//  (2*now - before is the same as now + (now - before): keep going the same way.)
//
//
//  INTERFERENCE: WHY THE GAME IS A PUZZLE
//  --------------------------------------
//  When two waves meet, their heights simply add up:
//
//      crest + crest  = a bigger crest     (the water bobs a lot)
//         /\     /\          /\
//        /  \ + /  \   =    /  \     (twice as tall)
//
//      crest + trough = flat water         (the water stays calm)
//         /\                ____
//        /  \ +  \  /  =
//                 \/
//
//  So by choosing WHERE you put your wave makers ("bobbers"), you choose where
//  their crests meet crests (lotus lanterns bob) and where crests meet troughs
//  (paper boats stay calm). Every bobber in a level beats in time with the
//  same clock, so the pattern of busy and calm places stays still on screen.
//
//
//  WALLS, SAND AND REEDS: "CONNECTIONS" BETWEEN CELLS
//  --------------------------------------------------
//  Each pair of neighbouring cells is joined by a "connection" with a
//  strength between 0 and 1 (stored in the arrays eE and eS below):
//
//    * open water: strength 1, waves pass freely;
//    * a wall (breakwater or rock): strength 0, the cells can't feel each
//      other, so the wave bounces back, like an echo;
//    * sand (shallow water): a weaker connection, so waves travel more slowly
//      there. When one side of a wave front slows down before the other, the
//      front turns, which is "refraction". A lens-shaped sandbank can focus
//      waves on one spot.
//
//  Each cell also has some "damping" (friction) that slowly takes the energy
//  out of its motion:
//
//    * open water: a tiny bit, so waves fade with distance;
//    * reeds, and the beach all round the pond: a lot, so waves that reach
//      them are soaked up instead of bouncing back.
//
//
//  HOW WE DECIDE YOU HAVE WON
//  --------------------------
//  Each lotus and each boat watches the water at its spot and keeps a running
//  average of how much it bobs (its "amplitude"; 1.0 means "as much as one
//  bobber makes 160 units away").
//
//    * a lotus is happy when its amplitude is at least its "need";
//    * a boat is happy when its amplitude is at most its "max".
//
//  While everyone is happy, the meter (the ensō circle) fills; it takes 3 s.
//  If anyone is unhappy, it drains (6 s from full to empty). A full meter wins.
//
//
//  COORDINATES
//  -----------
//  World units, like the other games. The visible pond runs from x = -600 to
//  600 and from y = -400 to 400, with (0, 0) in the middle. y points DOWN (as
//  on the screen). Angles are in degrees, clockwise.
//
//
//  THE LEVEL FORMAT (used by levels/world1.js ... world3.js)
//  ---------------------------------------------------------
//    {
//      id: 'w1-1', name: 'First Ripple', hint: 'One line shown at the top.',
//
//      // Fixed things that belong to the level (the player can't move them):
//      sources: [ { x, y, anti: true? } ],      // fixed bobbers (anti = beats the opposite way)
//      walls:   [ { x1, y1, x2, y2 } ],         // stone walls, from one end to the other
//      rocks:   [ { x, y, r } ],                // round rocks (act like walls)
//      sand:    [ { shape: 'ellipse', x, y, rx, ry, angle, speed } ]  // shallow areas; speed 0.5..1
//                                                // shapes: 'circle' {r}, 'ellipse' {rx, ry}, 'box' {w, h}
//      reeds:   [ { x, y, r } ],                // fixed reed beds (soak up waves)
//      zones:   [ { x, y, w, h } or { x, y, r } ] // no-build areas (rectangle by top-left corner, or circle)
//
//      // What has to happen:
//      lotus:   [ { x, y, need } ],             // must bob at least this much (default 1)
//      boats:   [ { x, y, max } ],              // must bob at most this much (default 0.35)
//
//      // What the player gets, and the built-in solution:
//      tray:    { bobber: 1, anti: 0, wall: 0, bar: 0, lens: 0, reeds: 0 },
//      par:     1,                               // number of pieces in the solution (3 seals)
//      solution: [ { type: 'bobber', x, y }, { type: 'wall', x, y, angle } ],
//    }
//
//  The piece types are listed in TYPES below.
// ============================================================================

(function (root) {
'use strict';

// ---- Sizes of things ---------------------------------------------------------

const AREA = { x: 600, y: 400 };   // the visible pond: x in [-600, 600], y in [-400, 400]
const BEACH = 80;                   // a band of "beach" all round the pond that soaks up waves.
                                    // It is outside the picture, so waves seem to leave the pond.
const H = 5;                        // the width of one grid cell, in world units

// The grid covers the pond plus the beach: 1360 x 960 units = 272 x 192 cells.
const NX = (2 * (AREA.x + BEACH)) / H;   // 272 cells across
const NY = (2 * (AREA.y + BEACH)) / H;   // 192 cells down
// The arrays have an extra frame of one cell on every side, always 0. That way
// the edge cells can look at their neighbours without special cases.
const W = NX + 2;                         // length of one row in the arrays (274)
const HH = NY + 2;                        // number of rows in the arrays (194)
const X0 = -(AREA.x + BEACH);             // world x of the grid's left edge (-680)
const Y0 = -(AREA.y + BEACH);             // world y of the grid's top edge (-480)

// ---- Time and waves -----------------------------------------------------------

const STEPS_PER_SEC = 120;          // how many times a second every cell is updated
const DT = 1 / STEPS_PER_SEC;       // the length of one step, in seconds
const SPEED = 260;                  // how fast waves travel, in units per second
const PERIOD_STEPS = 36;            // a bobber goes up and down once every 36 steps...
const FREQ = STEPS_PER_SEC / PERIOD_STEPS;   // ...which is 3.33 times a second
const LAMBDA = SPEED / FREQ;        // so crests are 78 units apart (the "wavelength")

// Why these numbers?
//  * A wave crest has to be at least ~12 cells long to look round and travel
//    at the same speed in every direction. 78 / 5 = about 16 cells: good.
//  * The grid only stays stable if a wave moves less than about 0.7 cells per
//    step. 260 / 120 / 5 = 0.43 cells per step: safe.
//  * 36 steps per beat is a whole number, so every beat is exactly the same.
//    That keeps the checker and the game in step, and lets check-levels.js
//    measure the waves exactly over whole beats.

// R: how strongly a cell feels its neighbours in one step. It comes from the
// wave equation: (speed * step time / cell size)^2.
const R = (SPEED * DT / H) ** 2;    // = 0.188

// A table of sine values for one beat, so the main loop never calls Math.sin.
// SIN[n] is the height of a bobber's push at step n of its beat.
const SIN = new Float64Array(PERIOD_STEPS);
for (let n = 0; n < PERIOD_STEPS; n++) SIN[n] = Math.sin(2 * Math.PI * n / PERIOD_STEPS);

// ---- Friction ("damping"), in "per second" ----------------------------------------
// Each value is roughly "how quickly the motion dies out". A cell with damping
// 14 loses most of its motion in about a tenth of a second.
const DAMP_WATER = 0.4;     // open water: waves fade gently as they travel
const DAMP_BEACH = 60;      // the outermost edge of the beach; it grows smoothly from 0
const DAMP_REEDS = 14;      // inside a reed bed
const DAMP_WALL = 80;       // inside a wall (quiets the water trapped there)

// ---- Soft edges ---------------------------------------------------------------
// Pieces are drawn into the grid with soft edges (over a few units) rather
// than all-or-nothing per cell. That way a wall sliding by half a cell changes
// the water a tiny bit, instead of making a sudden "pop".
const WALL_THICK = 12;      // how thick a wall is, in units (more than 2 cells, so it's waterproof)
const WALL_SOFT = 4;        // the soft edge of a wall, in units
const SAND_SOFT = 20;       // sandbanks slope gently, so waves bend instead of bouncing
const REEDS_SOFT = 16;      // the edge of a reed bed
const SHUT_IN = H / 2 + WALL_SOFT / 2;   // a cell this deep inside a wall is sealed off (see damping())

// ---- Pieces fading in and following your finger ----------------------------------
const RAMP = 0.25;          // a new piece fades in (and a removed one fades out) over 0.25 s
const FOLLOW = 0.06;        // a dragged piece trails your finger by about 0.06 s (a short "spring")
const FOLLOW_K = 1 - Math.exp(-DT / FOLLOW);   // the share of the gap it closes each step

// ---- Measuring and the meter ---------------------------------------------------
const SOURCE_RAD = 12;      // a bobber pushes the water in a small soft blob this wide
const TARGET_RAD = 16;      // a lotus or boat feels the water in a small soft blob this wide
const TAU = 0.4;            // the running average of bobbing remembers about the last 0.4 s
const ALPHA = DT / TAU;     // the share of a new reading mixed into the average each step
const FILL = 3;             // seconds to fill the meter while everyone is happy
const LEAK = 6;             // seconds to drain a full meter while someone is unhappy
const WARM = 6;             // seconds the fixed bobbers run before a level starts
const DEFAULT_NEED = 1;     // a lotus needs this much bobbing unless the level says otherwise
const DEFAULT_MAX = 0.35;   // a boat allows this much bobbing unless the level says otherwise

// How hard a bobber pushes. This number was measured, not guessed: it makes one
// bobber in open water give an amplitude of exactly 1.0 at a lotus 160 units
// away. Run `node check-levels.js --calibrate` to measure it again (for
// example after changing SPEED or the damping).
const FORCE = 4.35;

// ---- Building rules ---------------------------------------------------------------
const EDGE_GAP = 20;        // pieces must be at least this far inside the pond's edge
const SOURCE_TARGET_GAP = 60;   // bobbers can't be closer than this to a lotus or boat
const SHAPE_TARGET_GAP = 14;    // walls, sand and reeds can't cover a lotus or boat
const SOURCE_SOURCE_GAP = 24;   // two bobbers can't sit on top of each other

// ---- The piece types ------------------------------------------------------------
// kind: 'source' makes waves; 'wall' blocks them; 'sand' slows them; 'reeds' soak them up.
// phase: where in the beat a source starts (in steps). Half a beat (18 steps)
//        later means its crests come exactly when the others have troughs.
// rotate: true if the player can turn it.
const TYPES = {
  bobber: { label: 'Bobber',          kind: 'source', phase: 0 },
  anti:   { label: 'Opposite bobber', kind: 'source', phase: PERIOD_STEPS / 2 },
  wall:   { label: 'Breakwater',      kind: 'wall',  rotate: true, shape: { type: 'seg', len: 200, thick: WALL_THICK } },
  bar:    { label: 'Sand bar',        kind: 'sand',  rotate: true, speed: 0.55, shape: { type: 'box', w: 220, h: 90 } },
  lens:   { label: 'Sand lens',       kind: 'sand',  rotate: true, speed: 0.55, shape: { type: 'ellipse', rx: 45, ry: 130 } },
  reeds:  { label: 'Reeds',           kind: 'reeds', shape: { type: 'circle', r: 55 } },
};


// =============================================================================
//  Shapes
// =============================================================================
// Every wall, rock, sandbank and reed bed is a "shape". For a shape we need one
// question answered: "how far is this point from your edge?" The answer is a
// "signed distance": positive outside, negative inside, 0 exactly on the edge.
// (Programmers call this an SDF, a "signed distance function".)
// Soft edges then come for free: "how much of this spot is covered?" is just
// a smooth function of the distance.

// Builds a shape object from a description, a position and an angle in degrees.
function makeShape(desc, x, y, angleDeg) {
  const a = (angleDeg || 0) * Math.PI / 180;
  const s = Object.assign({}, desc, { x, y, angleDeg: angleDeg || 0, cos: Math.cos(a), sin: Math.sin(a) });
  // ext: the shape's "reach" from its centre, so we can quickly skip far-away cells.
  s.ext = s.type === 'circle' ? s.r
        : s.type === 'seg' ? s.len / 2 + s.thick / 2
        : s.type === 'box' ? Math.hypot(s.w / 2, s.h / 2)
        : Math.max(s.rx, s.ry);                       // ellipse
  return s;
}

// Moves or turns an existing shape (used while dragging).
function placeShape(s, x, y, angleDeg) {
  s.x = x; s.y = y;
  if (angleDeg !== s.angleDeg) {
    const a = angleDeg * Math.PI / 180;
    s.angleDeg = angleDeg; s.cos = Math.cos(a); s.sin = Math.sin(a);
  }
}

// The signed distance from point (px, py) to the edge of shape s.
function sdf(s, px, py) {
  const dx = px - s.x, dy = py - s.y;
  if (s.type === 'circle') return Math.sqrt(dx * dx + dy * dy) - s.r;
  // Turn the point into the shape's own frame (as if the shape weren't rotated).
  const lx = dx * s.cos + dy * s.sin;
  const ly = -dx * s.sin + dy * s.cos;
  if (s.type === 'seg') {
    // A wall is a line segment with rounded ends ("capsule"): the distance to
    // the nearest point of the middle line, minus half the thickness.
    const qx = Math.max(Math.abs(lx) - s.len / 2, 0);
    return Math.sqrt(qx * qx + ly * ly) - s.thick / 2;
  }
  if (s.type === 'box') {
    const qx = Math.abs(lx) - s.w / 2, qy = Math.abs(ly) - s.h / 2;
    const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
    return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0);
  }
  // Ellipse: there is no simple exact formula, but this standard estimate is
  // very close near the edge, which is all the soft edges need.
  const k0 = Math.sqrt((lx / s.rx) ** 2 + (ly / s.ry) ** 2);
  const k1 = Math.sqrt((lx / (s.rx * s.rx)) ** 2 + (ly / (s.ry * s.ry)) ** 2);
  return k1 > 0 ? k0 * (k0 - 1) / k1 : -Math.min(s.rx, s.ry);
}

// "How much of this spot does the shape cover?" from 0 (not at all) to 1
// (fully), fading over `soft` units around the edge.
function cover(d, soft) {
  const c = 0.5 - d / soft;
  return c <= 0 ? 0 : c >= 1 ? 1 : c;
}


// =============================================================================
//  Setting up a game
// =============================================================================

// Turns a level's fixed walls, rocks, sand and reeds into "layers". A layer is
// a shape plus what it does (kind) and how present it is (p, 0..1; fixed things
// are always 1, pieces fade in and out).
function levelLayers(level) {
  const layers = [];
  for (const w of level.walls || []) {
    const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    const ang = Math.atan2(w.y2 - w.y1, w.x2 - w.x1) * 180 / Math.PI;
    layers.push({ kind: 'wall', p: 1, shape: makeShape({ type: 'seg', len, thick: w.thick || WALL_THICK },
      (w.x1 + w.x2) / 2, (w.y1 + w.y2) / 2, ang) });
  }
  for (const r of level.rocks || [])
    layers.push({ kind: 'wall', p: 1, shape: makeShape({ type: 'circle', r: r.r }, r.x, r.y, 0) });
  for (const s of level.sand || []) {
    const desc = { type: s.shape || 'ellipse', r: s.r, rx: s.rx, ry: s.ry, w: s.w, h: s.h };
    layers.push({ kind: 'sand', p: 1, speed: s.speed || 0.55, shape: makeShape(desc, s.x, s.y, s.angle || 0) });
  }
  for (const r of level.reeds || [])
    layers.push({ kind: 'reeds', p: 1, shape: makeShape({ type: 'circle', r: r.r || 55 }, r.x, r.y, 0) });
  return layers;
}

// Creates a fresh game for a level: flat water, nothing placed yet.
// opts.map = true also keeps a per-cell "how much does it bob here" map, for
// the Ink map view (the checker doesn't need it, so it's off by default).
function createGame(level, opts) {
  opts = opts || {};
  const N = W * HH;
  const st = {
    level,
    n: 0, t: 0,                         // steps taken, and seconds since the start
    // Three copies of the water: one step ago, now, and the next step being worked out.
    up: new Float32Array(N), u: new Float32Array(N), un: new Float32Array(N),
    // The connection strength from each cell to its East and South neighbour,
    // already multiplied by R. (The West and North connections are the East and
    // South connections of the cell next door.)
    eE: new Float32Array(N), eS: new Float32Array(N),
    // Two numbers per cell that come from its damping g (see step() below):
    //   A = 1 / (1 + g)  and  B = 1 - g.
    A: new Float32Array(N), B: new Float32Array(N),
    map: opts.map ? new Float32Array(N) : null,   // running average of height^2, for the Ink map
    layers: levelLayers(level),
    pieces: [],
    fixed: (level.sources || []).map(s => ({ x: s.x, y: s.y, phase: s.anti ? PERIOD_STEPS / 2 : 0, power: s.power || 1 })),
    targets: [],
    meter: 0, won: false, wonAt: 0,
    scoring: false,                     // the meter only runs once the level has started (after warm-up)
    dirty: null,                        // an area of the grid whose connections need recomputing
    nextId: 1,
  };
  for (const f of st.fixed) f.kernel = makeKernel(f.x, f.y, SOURCE_RAD);
  for (const l of level.lotus || [])
    st.targets.push({ kind: 'lotus', x: l.x, y: l.y, need: l.need || DEFAULT_NEED, m: 0, amp: 0, happy: false,
      kernel: makeKernel(l.x, l.y, TARGET_RAD) });
  for (const b of level.boats || [])
    st.targets.push({ kind: 'boat', x: b.x, y: b.y, max: b.max || DEFAULT_MAX, m: 0, amp: 0, happy: true,
      kernel: makeKernel(b.x, b.y, TARGET_RAD) });
  rebuild(st, X0, Y0, -X0, -Y0);       // work out all the connections and damping once
  return st;
}

// Runs the fixed bobbers for a few seconds before the level starts, so the
// player sees a pond that is already rippling. Then the meter is switched on.
function warmUp(st, seconds) {
  const steps = Math.round((seconds === undefined ? WARM : seconds) * STEPS_PER_SEC);
  for (let i = 0; i < steps; i++) step(st);
  st.scoring = true;
  st.startT = st.t;
}

// A full copy of a game, so the checker can warm a level up once and then try
// many different placements from the same starting point.
function cloneState(st) {
  const c = Object.assign({}, st);
  for (const key of ['up', 'u', 'un', 'eE', 'eS', 'A', 'B']) c[key] = st[key].slice();
  if (st.map) c.map = st.map.slice();
  c.pieces = st.pieces.map(p => Object.assign({}, p));
  c.layers = st.layers.filter(L => !L.piece).map(L => Object.assign({}, L, { shape: Object.assign({}, L.shape) }));
  for (const p of c.pieces) if (p.layer) {
    p.layer = Object.assign({}, p.layer, { piece: p, shape: Object.assign({}, p.layer.shape) });
    c.layers.push(p.layer);
  }
  c.targets = st.targets.map(T => Object.assign({}, T));
  c.fixed = st.fixed.slice();
  c.dirty = st.dirty ? Object.assign({}, st.dirty) : null;
  return c;
}


// =============================================================================
//  Kernels: the small soft blob where a bobber pushes or a lotus listens
// =============================================================================
// A bobber doesn't push one single cell; it pushes a small round blob of cells,
// strongest in the middle and fading smoothly to nothing at the edge. As you
// drag it, the blob slides smoothly over the grid, so the waves don't jump
// from cell to cell. Lotuses and boats listen to the water the same way.
// A kernel is a list of cell numbers and how much each one counts (adding up to 1).
function makeKernel(x, y, rad) {
  const idx = [], w = [];
  let sum = 0;
  const i0 = Math.max(0, Math.floor((x - rad - X0) / H)), i1 = Math.min(NX - 1, Math.floor((x + rad - X0) / H));
  const j0 = Math.max(0, Math.floor((y - rad - Y0) / H)), j1 = Math.min(NY - 1, Math.floor((y + rad - Y0) / H));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const cx = X0 + (i + 0.5) * H, cy = Y0 + (j + 0.5) * H;
    const q = ((cx - x) ** 2 + (cy - y) ** 2) / (rad * rad);
    if (q >= 1) continue;
    const wt = (1 - q) * (1 - q);       // 1 in the middle, smoothly down to 0 at the edge
    idx.push((j + 1) * W + (i + 1)); w.push(wt); sum += wt;
  }
  for (let k = 0; k < w.length; k++) w[k] /= sum;
  return { x, y, idx: Int32Array.from(idx), w: Float64Array.from(w) };
}

// Reads the water through a kernel: a weighted average of the heights there.
function readKernel(u, K) {
  let v = 0;
  for (let k = 0; k < K.idx.length; k++) v += K.w[k] * u[K.idx[k]];
  return v;
}


// =============================================================================
//  Working out the connections and damping ("rasterizing" the shapes)
// =============================================================================

// The beach: no extra damping inside the pond, rising smoothly (as the cube of
// the distance) to DAMP_BEACH at the outer edge of the grid. A gentle rise
// matters: a sudden change would itself act like a wall and reflect waves.
function beachDamp(x, y) {
  const dx = Math.max(Math.abs(x) - AREA.x, 0), dy = Math.max(Math.abs(y) - AREA.y, 0);
  if (dx === 0 && dy === 0) return 0;
  const f = Math.min(Math.sqrt(dx * dx + dy * dy) / BEACH, 1);
  return DAMP_BEACH * f * f * f;
}

// The connection strength at a point between two cells (0..1), from all the
// walls and sandbanks that reach it.
function connection(layers, x, y) {
  let open = 1, slow = 1;
  for (let n = 0; n < layers.length; n++) {
    const L = layers[n], s = L.shape;
    if (L.p <= 0 || Math.abs(x - s.x) > s.ext + 20 || Math.abs(y - s.y) > s.ext + 20) continue;
    if (L.kind === 'wall') {
      const c = cover(sdf(s, x, y), WALL_SOFT) * L.p;
      if (c > 0) open *= 1 - c;
    } else if (L.kind === 'sand') {
      // Waves go at speed*SPEED over the sand. The connection strength goes
      // with the speed squared (that's how the wave equation works).
      const c = cover(sdf(s, x, y), SAND_SOFT) * L.p;
      if (c > 0) { const v = 1 - c * (1 - L.speed * L.speed); if (v < slow) slow = v; }
    }
  }
  return open * slow;
}

// The damping in a cell (per second), from the water, the beach, reeds and walls.
function damping(layers, x, y) {
  let g = DAMP_WATER + beachDamp(x, y);
  for (let n = 0; n < layers.length; n++) {
    const L = layers[n], s = L.shape;
    if (L.p <= 0 || Math.abs(x - s.x) > s.ext + 20 || Math.abs(y - s.y) > s.ext + 20) continue;
    if (L.kind === 'reeds') g += DAMP_REEDS * cover(sdf(s, x, y), REEDS_SOFT) * L.p;
    // Walls: only cells that are completely shut in. A cell's four sides sit
    // half a cell (H/2) from its centre, and a side is fully closed once it is
    // WALL_SOFT/2 inside the wall. So a cell whose centre is more than
    // SHUT_IN = H/2 + WALL_SOFT/2 = 4.5 units inside is sealed off on all sides.
    // Only that water (trapped as a wall slides over it) is quieted. Water that
    // still touches the pond, even weakly, must NOT be damped: every wave that
    // bounced off or ran along a wall would lose energy, and walls would be
    // poor mirrors. (Measured: they were losing about 60% more energy than
    // open water. Now they lose none that we can measure.)
    else if (L.kind === 'wall') g += DAMP_WALL * cover(sdf(s, x, y) + SHUT_IN + 0.75, 1.5) * L.p;
  }
  return g;
}

// Recomputes the connections and damping for every cell in a rectangle of the
// world (x0, y0) to (x1, y1). Called once at the start for the whole grid, and
// again for a small area whenever a wall, sandbank or reed bed moves.
function rebuild(st, x0, y0, x1, y1) {
  const i0 = Math.max(0, Math.floor((x0 - X0) / H) - 2), i1 = Math.min(NX - 1, Math.ceil((x1 - X0) / H) + 1);
  const j0 = Math.max(0, Math.floor((y0 - Y0) / H) - 2), j1 = Math.min(NY - 1, Math.ceil((y1 - Y0) / H) + 1);
  // Only shapes that reach into this rectangle matter.
  const layers = st.layers.filter(L => L.shape.x + L.shape.ext + 20 >= x0 - 2 * H && L.shape.x - L.shape.ext - 20 <= x1 + 2 * H
                                    && L.shape.y + L.shape.ext + 20 >= y0 - 2 * H && L.shape.y - L.shape.ext - 20 <= y1 + 2 * H);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const k = (j + 1) * W + (i + 1);
    const cx = X0 + (i + 0.5) * H, cy = Y0 + (j + 0.5) * H;    // the middle of this cell
    // The East connection sits on the border with the next cell to the right,
    // the South connection on the border with the cell below. The last column
    // and row stay 0: the edge of the grid is closed (by then the beach has
    // soaked up nearly all the waves anyway).
    st.eE[k] = i < NX - 1 ? R * connection(layers, cx + H / 2, cy) : 0;
    st.eS[k] = j < NY - 1 ? R * connection(layers, cx, cy + H / 2) : 0;
    // Damping enters the step through g = damping * DT / 2 (see step()).
    const g = damping(layers, cx, cy) * DT / 2;
    st.A[k] = 1 / (1 + g);
    st.B[k] = 1 - g;
  }
}

// Marks a world rectangle as needing a rebuild (merging it with any already marked).
function markDirty(st, x0, y0, x1, y1) {
  const d = st.dirty;
  if (!d) st.dirty = { x0, y0, x1, y1 };
  else { d.x0 = Math.min(d.x0, x0); d.y0 = Math.min(d.y0, y0); d.x1 = Math.max(d.x1, x1); d.y1 = Math.max(d.y1, y1); }
}
function markShape(st, s) {
  const e = s.ext + 24;
  markDirty(st, s.x - e, s.y - e, s.x + e, s.y + e);
}


// =============================================================================
//  Pieces: adding, moving and removing
// =============================================================================

// Adds a piece of the given type at (x, y), turned by angle degrees. It fades
// in over RAMP seconds. Returns the piece. (Whether it's allowed there is a
// separate question: see whyNotBuildable.)
function addPiece(st, spec) {
  const T = TYPES[spec.type];
  if (!T) throw new Error('unknown piece type ' + spec.type);
  const a = T.rotate ? (spec.angle || 0) : 0;
  const piece = {
    id: st.nextId++, type: spec.type,
    x: spec.x, y: spec.y, angle: a,         // where the player wants it
    sx: spec.x, sy: spec.y, sa: a,          // where it actually is (it trails the finger a little)
    p: 0, dying: false,                     // presence: fades 0 -> 1, and back to 0 when removed
  };
  if (T.kind === 'source') {
    piece.phase = T.phase;
    piece.kernel = makeKernel(piece.sx, piece.sy, SOURCE_RAD);
  } else {
    piece.layer = { kind: T.kind, p: 0, speed: T.speed, piece, shape: makeShape(T.shape, piece.sx, piece.sy, piece.sa) };
    st.layers.push(piece.layer);
    markShape(st, piece.layer.shape);
  }
  st.pieces.push(piece);
  return piece;
}

// Asks a piece to move (and turn). It glides there over a few steps.
function movePiece(st, piece, x, y, angle) {
  piece.x = x; piece.y = y;
  if (angle !== undefined && TYPES[piece.type].rotate) piece.angle = angle;
}

// Removes a piece: it fades out over RAMP seconds, then disappears.
function removePiece(st, piece) { piece.dying = true; }

// Moves every piece a little closer to where it's wanted, fades pieces in and
// out, and marks any part of the grid whose walls or sand changed.
function updatePieces(st) {
  const fade = DT / RAMP;
  for (const pc of st.pieces) {
    pc.sx += (pc.x - pc.sx) * FOLLOW_K; if (Math.abs(pc.x - pc.sx) < 0.01) pc.sx = pc.x;
    pc.sy += (pc.y - pc.sy) * FOLLOW_K; if (Math.abs(pc.y - pc.sy) < 0.01) pc.sy = pc.y;
    pc.sa += (pc.angle - pc.sa) * FOLLOW_K; if (Math.abs(pc.angle - pc.sa) < 0.01) pc.sa = pc.angle;
    pc.p = pc.dying ? Math.max(0, pc.p - fade) : Math.min(1, pc.p + fade);
    if (pc.kernel) {
      // A bobber: make a new push-blob only if it has moved noticeably.
      if (Math.abs(pc.kernel.x - pc.sx) > 0.05 || Math.abs(pc.kernel.y - pc.sy) > 0.05)
        pc.kernel = makeKernel(pc.sx, pc.sy, SOURCE_RAD);
    } else {
      // A wall, sandbank or reed bed: if it moved, turned or faded noticeably,
      // the connections under its old AND new position must be recomputed.
      const L = pc.layer, s = L.shape;
      if (Math.abs(s.x - pc.sx) > 0.25 || Math.abs(s.y - pc.sy) > 0.25 || Math.abs(s.angleDeg - pc.sa) > 0.2 || Math.abs(L.p - pc.p) > 0.01) {
        markShape(st, s);
        placeShape(s, pc.sx, pc.sy, pc.sa);
        L.p = pc.p;
        markShape(st, s);
      }
    }
  }
  // Forget pieces that have finished fading out.
  for (let n = st.pieces.length - 1; n >= 0; n--) {
    const pc = st.pieces[n];
    if (pc.dying && pc.p <= 0) {
      if (pc.layer) { markShape(st, pc.layer.shape); st.layers.splice(st.layers.indexOf(pc.layer), 1); }
      st.pieces.splice(n, 1);
    }
  }
}


// =============================================================================
//  One step of time (1/120 s)
// =============================================================================

function step(st) {
  // ---- 1. Pieces glide and fade; recompute connections where things moved ----
  if (st.pieces.length) updatePieces(st);
  if (st.dirty) { const d = st.dirty; st.dirty = null; rebuild(st, d.x0, d.y0, d.x1, d.y1); }

  // ---- 2. The wave update, for every cell ----
  // For each cell k, "pull" is how much its neighbours tug it up or down:
  // the sum over the four neighbours of (connection strength) x (their height
  // minus mine). Then the leapfrog step:
  //
  //     next = 2*now - before + pull          (no friction)
  //
  // With friction g (damping * DT / 2) it becomes
  //
  //     next = (2*now - (1 - g)*before + pull) / (1 + g)
  //          = (2*now - B*before + pull) * A
  //
  // This is the hottest loop in the game (52,000 cells, 120 times a second),
  // so it is written plainly with no function calls.
  const u = st.u, up = st.up, un = st.un, eE = st.eE, eS = st.eS, A = st.A, B = st.B;
  for (let j = 1; j <= NY; j++) {
    let k = j * W + 1;
    for (let i = 0; i < NX; i++, k++) {
      const uk = u[k];
      const pull = eE[k] * (u[k + 1] - uk) + eE[k - 1] * (u[k - 1] - uk)
                 + eS[k] * (u[k + W] - uk) + eS[k - W] * (u[k - W] - uk);
      un[k] = (2 * uk - B[k] * up[k] + pull) * A[k];
    }
  }

  // ---- 3. The bobbers push the water up and down ----
  // Each bobber adds a little push to the cells under its blob, following the
  // sine table. A bobber with phase 18 is half a beat behind, so it pushes
  // down exactly when the others push up.
  const beat = st.n % PERIOD_STEPS;
  const ramp = Math.min(1, st.t / RAMP);     // fixed bobbers fade in at the very start
  for (const f of st.fixed) pushBlob(un, A, f.kernel, FORCE * f.power * ramp * SIN[(beat + f.phase) % PERIOD_STEPS]);
  for (const pc of st.pieces) if (pc.kernel && pc.p > 0)
    pushBlob(un, A, pc.kernel, FORCE * pc.p * SIN[(beat + pc.phase) % PERIOD_STEPS]);
  if (st.probes) for (const pr of st.probes)    // test sources, only used by check-levels.js --search
    pushBlob(un, A, pr.kernel, FORCE * SIN[(beat + pr.phase) % PERIOD_STEPS]);

  // ---- 4. Move on: "now" becomes "before", "next" becomes "now" ----
  st.up = u; st.u = un; st.un = up;
  st.n++; st.t = st.n * DT;

  // Every second, set tiny leftover numbers to exactly 0. (Numbers like
  // 0.0000...001 can make computers slow, and they don't matter.)
  if (st.n % STEPS_PER_SEC === 0) flushTiny(st.u, st.up);

  // ---- 5. The lotuses and boats measure their bobbing ----
  // v is the water height under the target. m is a running average of v*v,
  // and for a steady up-and-down motion the amplitude (the height of the
  // crests) is sqrt(2 * m). (For a sine wave, the average of sin^2 is 1/2.)
  let allHappy = st.targets.length > 0;
  for (const T of st.targets) {
    const v = readKernel(st.u, T.kernel);
    T.m += (v * v - T.m) * ALPHA;
    T.amp = Math.sqrt(2 * T.m);
    T.happy = T.kind === 'lotus' ? T.amp >= T.need : T.amp <= T.max;
    if (!T.happy) allHappy = false;
  }

  // ---- 6. The meter ----
  if (st.scoring && !st.won) {
    st.meter = allHappy ? Math.min(1, st.meter + DT / FILL) : Math.max(0, st.meter - DT / LEAK);
    if (st.meter >= 1) { st.won = true; st.wonAt = st.t; }
  }

  // ---- 7. The Ink map (only in the game): a slow average of height^2 per cell ----
  if (st.map && st.n % 4 === 0) {
    const m = st.map, uu = st.u, a = 4 * DT / 0.6;
    for (let k = 0; k < m.length; k++) m[k] += (uu[k] * uu[k] - m[k]) * a;
  }
}

// Adds `amount` to the cells under a kernel, weighted by the kernel. The push is
// multiplied by A for the same reason as the rest of the step: it is divided by (1 + g).
function pushBlob(un, A, K, amount) {
  for (let k = 0; k < K.idx.length; k++) { const c = K.idx[k]; un[c] += amount * K.w[k] * A[c]; }
}

function flushTiny(a, b) {
  for (let k = 0; k < a.length; k++) {
    if (a[k] < 1e-20 && a[k] > -1e-20) a[k] = 0;
    if (b[k] < 1e-20 && b[k] > -1e-20) b[k] = 0;
  }
}

// Runs whole seconds of game time. Returns true if the level has been won.
function run(st, seconds) {
  const steps = Math.round(seconds * STEPS_PER_SEC);
  for (let i = 0; i < steps && !st.won; i++) step(st);
  return st.won;
}


// =============================================================================
//  Reading the water (for drawing: lotuses bob, boats rock)
// =============================================================================

// The water height at any world point, blended from the four nearest cells
// ("bilinear interpolation": a smooth mix by distance).
function heightAt(st, x, y) {
  const fx = (x - X0) / H - 0.5, fy = (y - Y0) / H - 0.5;
  const i = Math.max(0, Math.min(NX - 2, Math.floor(fx))), j = Math.max(0, Math.min(NY - 2, Math.floor(fy)));
  const ax = Math.min(1, Math.max(0, fx - i)), ay = Math.min(1, Math.max(0, fy - j));
  const k = (j + 1) * W + (i + 1), u = st.u;
  return (u[k] * (1 - ax) + u[k + 1] * ax) * (1 - ay) + (u[k + W] * (1 - ax) + u[k + W + 1] * ax) * ay;
}

// How steeply the water slopes at a point, as [dx, dy] (used to tip the boats).
function slopeAt(st, x, y) {
  const e = H;
  return [(heightAt(st, x + e, y) - heightAt(st, x - e, y)) / (2 * e),
          (heightAt(st, x, y + e) - heightAt(st, x, y - e)) / (2 * e)];
}


// =============================================================================
//  Building rules: where may the player put a piece?
// =============================================================================
// Returns null if the piece may go there, or a short reason why not
// (shown to the player, and used by the checker for the built-in solutions).
function whyNotBuildable(st, type, x, y, angle, ignore) {
  const T = TYPES[type];
  if (!T) return 'not a piece';
  const lv = st.level;
  if (Math.abs(x) > AREA.x - EDGE_GAP || Math.abs(y) > AREA.y - EDGE_GAP) return 'outside the pond';
  for (const z of lv.zones || []) {
    const inside = z.r !== undefined ? Math.hypot(x - z.x, y - z.y) < z.r
                                     : x > z.x && x < z.x + z.w && y > z.y && y < z.y + z.h;
    if (inside) return 'in a no-build area';
  }
  if (T.kind === 'source') {
    for (const tg of st.targets) if (Math.hypot(x - tg.x, y - tg.y) < SOURCE_TARGET_GAP)
      return 'too close to a ' + tg.kind;
    for (const L of st.layers) if (L.kind === 'wall' && (!L.piece || L.piece !== ignore) && sdf(L.shape, x, y) < 6)
      return 'on a wall';
    for (const f of st.fixed) if (Math.hypot(x - f.x, y - f.y) < SOURCE_SOURCE_GAP) return 'on top of another bobber';
    for (const pc of st.pieces) if (pc !== ignore && pc.kernel && !pc.dying && Math.hypot(x - pc.x, y - pc.y) < SOURCE_SOURCE_GAP)
      return 'on top of another bobber';
  } else {
    const s = makeShape(T.shape, x, y, T.rotate ? angle || 0 : 0);
    for (const tg of st.targets) if (sdf(s, tg.x, tg.y) < SHAPE_TARGET_GAP) return 'covering a ' + tg.kind;
    if (T.kind === 'wall') {
      for (const f of st.fixed) if (sdf(s, f.x, f.y) < 10) return 'on a bobber';
      for (const pc of st.pieces) if (pc !== ignore && pc.kernel && !pc.dying && sdf(s, pc.x, pc.y) < 10) return 'on a bobber';
    }
  }
  return null;
}


// =============================================================================
//  Playing a whole level (used by check-levels.js and the game's tests)
// =============================================================================

// Plays a level: warms it up, places the given pieces, and runs until the meter
// is full or `time` seconds have passed. Returns what happened.
//   opts.time:    seconds to try after placing (default 20)
//   opts.from:    a warmed-up game to copy instead of warming up again
//   opts.keepGoing: true to keep running after a win (to measure the steady state)
function runLevel(level, pieces, opts) {
  opts = opts || {};
  const time = opts.time || 20;
  let st;
  if (opts.from) st = cloneState(opts.from);
  else { st = createGame(level); warmUp(st); }
  for (const p of pieces || []) addPiece(st, p);
  const t0 = st.t, steps = Math.round(time * STEPS_PER_SEC);
  let best = 0, wonAfter = null;
  for (let i = 0; i < steps; i++) {
    step(st);
    if (st.meter > best) best = st.meter;
    if (st.won && wonAfter === null) { wonAfter = st.t - t0; if (!opts.keepGoing) break; }
  }
  return {
    won: st.won, time: wonAfter, best,
    // Each target's reading at the end, and how comfortably it passes:
    // ratio >= 1 means happy; 1.3 means 30% better than needed.
    targets: st.targets.map(T => ({ kind: T.kind, amp: T.amp,
      ratio: T.kind === 'lotus' ? T.amp / T.need : T.max / Math.max(T.amp, 1e-9) })),
    state: st,
  };
}


// =============================================================================
//  The public part of this file
// =============================================================================
const api = {
  // sizes and constants
  AREA, BEACH, H, NX, NY, W, HH, X0, Y0, DT, STEPS_PER_SEC, SPEED, PERIOD_STEPS, FREQ, LAMBDA,
  FILL, LEAK, WARM, RAMP, FORCE, SOURCE_RAD, TARGET_RAD, TYPES, SIN,
  // shapes
  makeShape, sdf,
  // running a game
  createGame, warmUp, cloneState, step, run, runLevel,
  addPiece, movePiece, removePiece, whyNotBuildable,
  // reading the water
  heightAt, slopeAt, makeKernel, readKernel,
};
root.Ripple = api;                                         // in the browser: window.Ripple
if (typeof module !== 'undefined') module.exports = api;   // in Node: require('./waves.js')
})(typeof globalThis !== 'undefined' ? globalThis : this);
