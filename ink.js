// ============================================================================
//  ink.js: the "ink and paper" art of Ripple
// ============================================================================
//
//  WHAT THIS FILE IS
//  -----------------
//  This file draws everything in Ripple that should look like a woodblock
//  print or a sumi-e brush painting: the bobbers, the stone walls, the lotus
//  lanterns, the paper boats, the reeds, the ensō (Zen circle) meter and the
//  red hanko seal that is stamped when you win. It does NO game logic. The
//  game (index.html) tells it what to draw and where; this file only paints.
//
//  The water itself (paper colour, indigo wash, wave lines) is drawn by
//  someone else with WebGL on a canvas underneath. Our pictures go on a
//  see-through Canvas 2D on top. That canvas uses the CSS setting
//  `mix-blend-mode: multiply`, which works like printing ink on paper: each
//  colour darkens whatever is below it. Two things follow from that:
//    * white and very pale colours are invisible (white x anything = same),
//      so we use real ink colours (see COLORS below);
//    * we can never "lighten" the paper. A hole in a drawing is just a place
//      where we did not paint.
//  (The one exception is drawUnderwater, which paints its own small canvas
//  that is NOT multiplied, so it may use ordinary colours.)
//
//  HOW TO USE IT
//  -------------
//  Everything hangs off one global object, `window.Ink`:
//
//    Ink.COLORS                      the palette
//    Ink.brush(ctx, pts, w, opts)    a tapered brush stroke (used by everything)
//    Ink.drawPiece(ctx, piece, o)    a piece the player places or drags
//    Ink.drawFixedSource(...)        a bobber that belongs to the level
//    Ink.drawWall / drawRock / drawReeds / drawZone    fixed level scenery
//    Ink.drawLotus / drawBoat        the targets (lotus = bob, boat = stay calm)
//    Ink.drawEnso(...)               the progress meter (CSS pixels)
//    Ink.drawSeal(...)               the red hanko stamp (CSS pixels)
//    Ink.splat / updateParticles / drawParticles    flying ink droplets
//    Ink.drawUnderwater(ctx,scene,t) the sand, rocks and koi seen through water
//    Ink.drawIcon(ctx, type, size)   little icons for the tray buttons
//
//  COORDINATES
//  -----------
//  Unless a function says otherwise it draws in WORLD UNITS. The caller has
//  already set the canvas transform so that world units map to the screen.
//  The pond runs from x = -600 to 600 and y = -400 to 400. y points DOWN, and
//  angles are in degrees, clockwise (the same as on a clock face).
//
//  Many functions receive `px`: how many world units one CSS pixel is. We use
//  it so that hairlines never get thinner than one screen pixel at any zoom.
//  The ensō, the seal and the icons work in plain CSS pixels, where px = 1.
//
//  HOW A BRUSH STROKE IS MADE (the main trick)
//  -------------------------------------------
//  Canvas 2D can only draw lines of one constant width. A real brush stroke
//  is fat in the middle, pointed at the ends, a bit wobbly, and streaky when
//  the brush runs dry. So we build the stroke ourselves as a filled shape:
//
//    1. Walk along the line you gave us and drop a point every few units.
//    2. At each point, work out the "sideways" direction (the normal).
//    3. Decide how wide the brush is there: full width in the middle, thin
//       at both ends (taper), plus a small random wobble.
//    4. Move left and right by half that width. The left edge going forward,
//       then the right edge coming back, make a closed outline: a polygon.
//    5. Fill it.
//
//  For DRY BRUSH we cut the polygon lengthwise into several thin ribbons
//  (like the bristles of a brush) and leave small random gaps in each ribbon,
//  so you see streaks of paper through the ink.
//
//  Randomness is "seeded": the same seed always gives exactly the same
//  wobble. So a stroke drawn 60 times a second never flickers. Only things
//  that should move (reeds in wind, koi) depend on the clock `t`.
//
// ============================================================================

(function () {
  'use strict';

  // ---- Palette ------------------------------------------------------------
  // Real ink and pigment colours. Paper is only for "cut-outs" and the guide.
  const COLORS = {
    paper:     '#f2e8d5',
    sumi:      '#1f1d1c',   // black ink
    indigo:    '#27466b',
    wash:      '#7f9cc0',   // pale indigo wash
    vermilion: '#cf3f26',   // red
    ochre:     '#c79a4a',   // sand, dry grass
    reed:      '#5f6b45',   // muted green
    lotus:     '#e79aa5',   // pink
    koi:       '#e0612c'    // orange
  };

  // ---- Small maths helpers ------------------------------------------------

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, u) { return a + (b - a) * u; }
  const DEG = Math.PI / 180;

  // A "seeded" random number generator (mulberry32). Give it a whole number
  // and it returns a function; each call of that function gives the next
  // random number between 0 and 1. Same seed = same sequence, always.
  function rng(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // A scrambled-looking number between 0 and 1 for a whole number i. It is
  // the building block for smooth "value noise" below.
  function hash1(i) {
    let x = Math.imul((i | 0) ^ 0x9e3779b9, 0x85ebca6b);
    x ^= x >>> 13;
    x = Math.imul(x, 0xc2b2ae35);
    x ^= x >>> 16;
    return (x >>> 0) / 4294967296;
  }

  // Smooth random wobble: gives a gently varying number between 0 and 1 for
  // any x. It picks random values at the whole numbers and blends smoothly
  // between them. Different `seed` values give different wobbles.
  function vnoise(x, seed) {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    const o = (seed | 0) * 7919;
    return lerp(hash1(i + o), hash1(i + 1 + o), u);
  }

  // Turn a '#rrggbb' colour and an alpha into 'rgba(...)'. Results are cached
  // because the overlay is redrawn every frame.
  const colCache = new Map();
  function col(hex, a) {
    if (a === undefined) a = 1;
    const key = hex + '|' + (Math.round(a * 100) / 100);
    let s = colCache.get(key);
    if (!s) {
      const n = parseInt(hex.slice(1), 16);
      s = 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + (Math.round(a * 100) / 100) + ')';
      if (colCache.size > 600) colCache.clear();
      colCache.set(key, s);
    }
    return s;
  }

  // Mix two '#rrggbb' colours: u = 0 gives a, u = 1 gives b. Returns '#rrggbb'.
  function mix(a, b, u) {
    const x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16);
    const r = Math.round(lerp(x >> 16, y >> 16, u));
    const g = Math.round(lerp((x >> 8) & 255, (y >> 8) & 255, u));
    const bl = Math.round(lerp(x & 255, y & 255, u));
    return '#' + ((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1);
  }

  // ---- Shape helpers (lists of points) ------------------------------------

  // Points along a circle arc, angles in degrees (0 = right, 90 = down).
  function circlePts(cx, cy, r, a0, a1, n) {
    const out = [];
    for (let i = 0; i <= n; i++) {
      const a = (a0 + (a1 - a0) * i / n) * DEG;
      out.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
    }
    return out;
  }

  // A "superellipse": a shape between an ellipse (m = 2) and a rectangle
  // (large m). hw and hh are the half width and half height. We use it for
  // rounded rectangles, capsules and ellipses with one little function.
  function superPts(hw, hh, m, n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = Math.PI * 2 * i / n;
      const c = Math.cos(a), s = Math.sin(a);
      out.push({
        x: hw * Math.sign(c) * Math.pow(Math.abs(c), 2 / m),
        y: hh * Math.sign(s) * Math.pow(Math.abs(s), 2 / m)
      });
    }
    return out;
  }

  // An irregular rounded blob (a pebble, a stone, a rock outline).
  // r() is a seeded random function; jit is how lumpy (0.1 = gentle).
  function blobPts(cx, cy, rx, ry, r, jit, n) {
    const out = [];
    const rot = r() * 6.283;
    for (let i = 0; i < n; i++) {
      const a = rot + Math.PI * 2 * i / n;
      const k = 1 + (r() - 0.5) * 2 * jit;
      out.push({ x: cx + Math.cos(a) * rx * k, y: cy + Math.sin(a) * ry * k });
    }
    return out;
  }

  // Turn a few corner points of a closed shape into many points along a
  // smooth curve through them (a "Catmull-Rom spline"). Brush strokes follow
  // straight lines between points, so we feed them this dense version to
  // avoid visible corners on round things like stones.
  function smoothDense(Q, per) {
    const m = Q.length, out = [];
    for (let i = 0; i < m; i++) {
      const p0 = Q[(i + m - 1) % m], p1 = Q[i], p2 = Q[(i + 1) % m], p3 = Q[(i + 2) % m];
      for (let s = 0; s < per; s++) {
        const u = s / per, u2 = u * u, u3 = u2 * u;
        out.push({
          x: 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * u + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * u2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * u3),
          y: 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * u + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * u2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * u3)
        });
      }
    }
    return out;
  }

  // Add a smooth closed curve through a list of points to the current path.
  // (Quadratic curves that use each point as a "pull" and the midpoints
  // between neighbours as the places the curve actually passes through.)
  function smoothClosed(g, Q) {
    const m = Q.length;
    if (m < 3) return;
    g.moveTo((Q[m - 1].x + Q[0].x) / 2, (Q[m - 1].y + Q[0].y) / 2);
    for (let i = 0; i < m; i++) {
      const a = Q[i], b = Q[(i + 1) % m];
      g.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
    }
    g.closePath();
  }

  // ==========================================================================
  //  THE BRUSH
  // ==========================================================================

  // Turn a list of points into a "strip": a resampled path where every point
  // knows its position, its sideways direction (nx, ny) and its half-width hw.
  // See the big comment at the top of the file for the idea.
  //   width : the full brush width in the middle of the stroke
  //   taper : 0 = same width all along, 1 = the whole length is a long point
  function buildStrip(pts, width, taper, seed, px) {
    // 1. Accept both {x,y} objects and [x,y] pairs.
    const A = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      A.push(p.x !== undefined ? [p.x, p.y] : [p[0], p[1]]);
    }
    if (A.length < 2) return null;
    // 2. Cumulative length along the input line.
    const cum = [0];
    for (let i = 1; i < A.length; i++) {
      cum.push(cum[i - 1] + Math.hypot(A[i][0] - A[i - 1][0], A[i][1] - A[i - 1][1]));
    }
    const total = cum[cum.length - 1];
    if (total < 1e-6) return null;
    // 3. Drop new points at an even spacing. Wide brushes need fewer points;
    //    hairlines are capped so we never make more than we need.
    const step = clamp(width * 0.5, px * 2.5, 12);
    const n = Math.max(3, Math.min(180, Math.ceil(total / step) + 1));
    const P = [];
    let seg = 1;
    for (let i = 0; i < n; i++) {
      const s = total * i / (n - 1);
      while (seg < A.length - 1 && cum[seg] < s) seg++;
      const s0 = cum[seg - 1], s1 = cum[seg];
      const f = s1 > s0 ? (s - s0) / (s1 - s0) : 0;
      P.push({
        x: A[seg - 1][0] + (A[seg][0] - A[seg - 1][0]) * f,
        y: A[seg - 1][1] + (A[seg][1] - A[seg - 1][1]) * f,
        s: s
      });
    }
    // 4. Sideways direction at each point (from its two neighbours).
    for (let i = 0; i < n; i++) {
      const a = P[Math.max(i - 1, 0)], b = P[Math.min(i + 1, n - 1)];
      const tx = b.x - a.x, ty = b.y - a.y;
      const l = Math.hypot(tx, ty) || 1;
      P[i].nx = -ty / l;
      P[i].ny = tx / l;
    }
    // 5. Width at each point: taper at the ends, pressure wobble, and a
    //    slight sideways wander so a long line is never ruler-straight.
    const ta = taper * 0.5;                       // how much of the length each end tapers over
    for (let i = 0; i < n; i++) {
      const p = P[i];
      const tt = p.s / total;
      let env = 1;
      if (taper > 0.001) {
        const e = clamp(Math.min(tt / ta, (1 - tt) / ta), 0, 1);
        env = 0.04 + 0.96 * Math.pow(e, 0.6);
      }
      const press = 1 + 0.32 * (vnoise(p.s / (width * 3 + 10), seed) - 0.5);
      p.hw = Math.max(width * 0.5 * env * press, px * 0.2);
      const wander = (vnoise(p.s / 22 + 3.7, seed + 5) - 0.5) * Math.min(width * 0.3, 3);
      p.x += p.nx * wander;
      p.y += p.ny * wander;
      p.dry = 0.6 + 0.8 * tt;                      // brushes run drier toward the end
    }
    return P;
  }

  // Paint a strip. This is where the dry-brush texture comes from.
  //   P     : the strip (points with x, y, nx, ny, hw, dry)
  //   dry   : 0 = perfectly wet, 0.3 = nicely streaky, 0.6 = very dry
  //   single: force one solid ribbon (no streaks)
  // Wide strokes are cut lengthwise into several ribbons ("bristle bundles").
  // Each ribbon is drawn only where a slow random wave is above a threshold,
  // which leaves small lengthwise gaps. Thin strokes stay one solid ribbon.
  function paintRibbons(ctx, P, color, alpha, seed, dry, px, single) {
    const n = P.length;
    let hwMax = 0;
    for (let i = 0; i < n; i++) if (P[i].hw > hwMax) hwMax = P[i].hw;
    let nr = 1;
    if (!single && dry > 0) {
      const wpx = hwMax * 2 / px;
      nr = wpx < 7 ? 1 : Math.min(5, Math.round(wpx / 5));
    }
    const r = rng(seed * 31 + 7);
    ctx.fillStyle = col(color, alpha);
    for (let k = 0; k < nr; k++) {
      let u0 = -1 + 2 * k / nr, u1 = -1 + 2 * (k + 1) / nr;
      let ak = alpha;
      if (nr > 1) {
        const g = 0.02 + 0.06 * r();               // tiny hairline gap between ribbons
        u0 += g; u1 -= g;
        ak = alpha * (0.8 + 0.2 * r());            // each ribbon holds a bit different ink
      }
      ctx.fillStyle = col(color, ak);
      let i = 0;
      while (i < n) {
        // Is the ribbon "wet" (drawn) at point i?
        let on = true;
        if (nr > 1) {
          const edge = (k === 0 || k === nr - 1) ? 0.6 : 1;
          on = vnoise(i * 0.13 + k * 13.1, seed + k) >= dry * P[i].dry * edge * 0.55;
        }
        if (!on) { i++; continue; }
        let j = i;
        while (j + 1 < n) {
          let on2 = true;
          if (nr > 1) {
            const edge = (k === 0 || k === nr - 1) ? 0.6 : 1;
            on2 = vnoise((j + 1) * 0.13 + k * 13.1, seed + k) >= dry * P[j + 1].dry * edge * 0.55;
          }
          if (!on2) break;
          j++;
        }
        if (j > i) {
          // Build the outline: one edge forward, the other edge back.
          const Q = [];
          for (let q = i; q <= j; q++) {
            const p = P[q];
            Q.push({ x: p.x + p.nx * p.hw * u1, y: p.y + p.ny * p.hw * u1 });
          }
          for (let q = j; q >= i; q--) {
            const p = P[q];
            Q.push({ x: p.x + p.nx * p.hw * u0, y: p.y + p.ny * p.hw * u0 });
          }
          ctx.beginPath();
          smoothClosed(ctx, Q);
          ctx.fill();
        }
        i = j + 1;
      }
    }
  }

  // The general brush stroke. Everything else in this file calls this.
  //   pts  : list of {x,y} (or [x,y]) points; the line the brush follows
  //   width: brush width in world units
  //   opts : { color, alpha, taper (0..1), seed, px, dry }
  function brush(ctx, pts, width, opts) {
    opts = opts || {};
    const px = opts.px || 1;
    const P = buildStrip(pts, width, opts.taper === undefined ? 0.5 : opts.taper, opts.seed || 1, px);
    if (!P) return;
    paintRibbons(ctx, P, opts.color || COLORS.sumi, opts.alpha === undefined ? 1 : opts.alpha,
      opts.seed || 1, opts.dry === undefined ? 0.25 : opts.dry, px, false);
  }

  // A tiny shortcut: a brush stroke between two points.
  function brushLine(ctx, x1, y1, x2, y2, width, opts) {
    brush(ctx, [{ x: x1, y: y1 }, { x: x2, y: y2 }], width, opts);
  }

  // Walk along a path and answer "where am I after distance s?". Used for
  // dashes. Works on a list of {x,y}.
  function sampler(pts) {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    }
    const total = cum[cum.length - 1];
    return {
      total: total,
      at: function (s) {
        s = clamp(s, 0, total);
        let lo = 0, hi = cum.length - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
        const f = cum[hi] > cum[lo] ? (s - cum[lo]) / (cum[hi] - cum[lo]) : 0;
        return { x: lerp(pts[lo].x, pts[hi].x, f), y: lerp(pts[lo].y, pts[hi].y, f) };
      }
    };
  }

  // Draw a dashed line made of separate little brush strokes (so every dash
  // is tapered and a little different, like painted by hand).
  //   closed: true if the points form a loop (the first point is repeated)
  function brushDashes(ctx, pts, dash, gap, width, opts) {
    const path = pts.slice();
    if (opts.closed) path.push(pts[0]);
    const S = sampler(path);
    const period = dash + gap;
    const count = Math.max(1, Math.round(S.total / period));
    const per = S.total / count;                  // stretch slightly so the loop closes evenly
    const d = dash * per / period;
    const seed = opts.seed || 1;
    for (let i = 0; i < count; i++) {
      const s0 = i * per;
      const o = { color: opts.color, alpha: opts.alpha, taper: opts.taper === undefined ? 0.7 : opts.taper, seed: seed + i * 3, px: opts.px, dry: 0 };
      brush(ctx, [S.at(s0), S.at(s0 + d * 0.5), S.at(s0 + d)], width, o);
    }
  }

  // ==========================================================================
  //  SPRITES (static drawings kept ready in a small hidden canvas)
  // ==========================================================================
  // Stones and rocks never change, so we paint each one once into an offscreen
  // canvas and then just stamp it with drawImage every frame. That is much
  // cheaper than re-building dozens of polygons 60 times a second.

  const SS = 3;                                   // sprite pixels per world unit
  const sprites = new Map();

  // Make (or fetch) a sprite. `draw(g)` paints it centred on (0,0) in world units.
  function sprite(key, w, h, draw) {
    let s = sprites.get(key);
    if (s) return s;
    if (sprites.size > 80) sprites.clear();
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * SS);
    c.height = Math.ceil(h * SS);
    const g = c.getContext('2d');
    g.setTransform(SS, 0, 0, SS, c.width / 2, c.height / 2);
    draw(g);
    s = { c: c, w: c.width / SS, h: c.height / SS };
    sprites.set(key, s);
    return s;
  }
  function stamp(ctx, s) { ctx.drawImage(s.c, -s.w / 2, -s.h / 2, s.w, s.h); }

  // ---- Stone walls --------------------------------------------------------
  // A row of rounded stones laid side by side, each with a grey wash fill, an
  // ink outline and a few hatching strokes on its shaded underside.
  //   len   : length of the wall
  //   heavy : true for a fixed level wall (darker, bigger stones, moss)
  function wallSprite(len, heavy) {
    const L = Math.round(len / 4) * 4 || 4;
    return sprite('wall' + L + (heavy ? 'h' : 'p'), L + 16, 30, function (g) {
      const r = rng(L * 13 + (heavy ? 5 : 1));
      // A soft shadow in the water under the whole wall.
      g.fillStyle = col(COLORS.indigo, 0.12);
      g.beginPath();
      g.ellipse(1, 4, L / 2 + 3, 9, 0, 0, 6.283);
      g.fill();
      let x = -L / 2;
      let i = 0;
      while (x < L / 2 - 2) {
        const sw = Math.min((heavy ? 22 : 18) + r() * 10, L / 2 - x + 4);
        const sh = (heavy ? 6.4 : 5.6) + r() * 0.9;
        const cx = x + sw / 2;
        const cy = (r() - 0.5) * 2.2;
        const Q = blobPts(cx, cy, sw / 2 + 1, sh, r, 0.1, 9);
        // Grey wash fill; each stone a slightly different tone.
        const tone = r();
        g.fillStyle = heavy ? col(mix('#4a4846', '#6f6c68', tone), 0.82)
                            : col(mix('#8d8a84', '#bdb8ae', tone), 0.55);
        g.beginPath(); smoothClosed(g, Q); g.fill();
        // Ink outline: the closed loop, drawn as one brush stroke.
        const D = smoothDense(Q, 5);
        const loop = D.concat([D[0], D[1], D[2]]);
        brush(g, loop, heavy ? 1.7 : 1.3, { color: COLORS.sumi, alpha: 0.85, taper: 0.25, seed: L + i * 11, px: 0.4, dry: 0 });
        // Hatching on the shaded lower half.
        const nh = 2 + Math.floor(r() * 3);
        for (let h = 0; h < nh; h++) {
          const hx = cx - sw * 0.28 + h * (sw * 0.56 / nh) + r() * 2;
          brushLine(g, hx, cy + sh * 0.1, hx - 2.2, cy + sh * 0.8, 0.8, { color: COLORS.sumi, alpha: heavy ? 0.5 : 0.35, taper: 0.8, seed: i * 7 + h, px: 0.4, dry: 0 });
        }
        // Heavy walls get a dab of moss on top.
        if (heavy && r() < 0.6) {
          g.fillStyle = col(COLORS.reed, 0.55);
          g.beginPath(); g.ellipse(cx + (r() - 0.5) * sw * 0.4, cy - sh * 0.7, 3.2, 1.3, 0, 0, 6.283); g.fill();
        }
        x += sw * (0.82 + r() * 0.1);
        i++;
      }
    });
  }

  // ---- Rocks --------------------------------------------------------------
  // An ink-wash boulder: grey wash that is lighter at the top left, a heavy
  // outline, a few crack lines and hatching on the shadow side.
  function rockSprite(rad, seed) {
    const R = Math.round(rad);
    const pad = 22;
    return sprite('rock' + R + '_' + seed, R * 2 + pad * 2, R * 2 + pad * 2, function (g) {
      const r = rng(seed * 977 + R);
      // Shadow in the water.
      g.fillStyle = col(COLORS.indigo, 0.14);
      g.beginPath(); g.ellipse(R * 0.12, R * 0.22, R * 1.1, R * 0.95, 0, 0, 6.283); g.fill();
      const Q = blobPts(0, 0, R, R * 0.92, r, 0.1, 12);
      const grad = g.createRadialGradient(-R * 0.35, -R * 0.4, R * 0.1, 0, 0, R * 1.1);
      grad.addColorStop(0, col('#9a968e', 0.55));
      grad.addColorStop(1, col('#3c3a3a', 0.78));
      g.fillStyle = grad;
      g.beginPath(); smoothClosed(g, Q); g.fill();
      // Heavy outline (thick, tapered, one stroke around).
      const DQ = smoothDense(Q, 6);
      brush(g, DQ.concat([DQ[0], DQ[1], DQ[2], DQ[3]]), 2.6, { color: COLORS.sumi, alpha: 0.9, taper: 0.2, seed: seed, px: 0.4, dry: 0.15 });
      // Crack lines.
      for (let i = 0; i < 3; i++) {
        const a = r() * 6.283, d = R * (0.1 + r() * 0.35);
        const x0 = Math.cos(a) * d, y0 = Math.sin(a) * d;
        brush(g, [{ x: x0, y: y0 }, { x: x0 + (r() - 0.5) * R * 0.6, y: y0 + (r() - 0.2) * R * 0.5 }, { x: x0 + (r() - 0.5) * R * 0.9, y: y0 + r() * R * 0.7 }],
          1.4, { color: COLORS.sumi, alpha: 0.6, taper: 0.9, seed: seed + i, px: 0.4, dry: 0 });
      }
      // Hatching on the lower right (the shadow side).
      for (let i = 0; i < 6; i++) {
        const f = 0.25 + i * 0.1;
        brushLine(g, R * (0.25 + 0.08 * i), R * f * 0.7, R * (0.1 + 0.08 * i), R * (f * 0.7 + 0.28), 1, { color: COLORS.sumi, alpha: 0.4, taper: 0.8, seed: seed * 3 + i, px: 0.4, dry: 0 });
      }
      // Moss.
      g.fillStyle = col(COLORS.reed, 0.5);
      for (let i = 0; i < 4; i++) {
        const a = -2.4 + r() * 1.5;
        g.beginPath(); g.ellipse(Math.cos(a) * R * 0.72, Math.sin(a) * R * 0.72, 4 + r() * 4, 2 + r() * 2, a, 0, 6.283); g.fill();
      }
    });
  }

  // ==========================================================================
  //  PIECE BODIES (local drawing: centred on 0,0, un-rotated)
  // ==========================================================================
  // These draw one piece of each kind around the origin. drawPiece moves,
  // rotates and fades the canvas before calling them. S = { t, px, icon }.

  // The wooden/cork float of a bobber. anti = false: black bobber with an
  // "up" chevron (a crest). anti = true: the vermilion "opposite" bobber with
  // a "down" chevron (a trough), a hollow dashed outer ring, and a second ring
  // so it differs by shape as well as by colour.
  function bobberBody(g, anti, S, pulse) {
    const c = anti ? COLORS.vermilion : COLORS.sumi;
    const px = S.px;
    const k = pulse || 1;
    // Soft wash shadow on the water.
    g.fillStyle = col(COLORS.indigo, 0.16);
    g.beginPath(); g.ellipse(3, 4, 18 * k, 15 * k, 0, 0, 6.283); g.fill();
    // Outer ring: an open brushed circle (the ripple around the float).
    if (anti) {
      brushDashes(g, circlePts(0, 0, 21 * k, 0, 360, 36).slice(0, 36), 8, 5, 2.4, { color: c, alpha: 0.85, seed: 3, px: px, closed: true });
      brush(g, circlePts(0, 0, 16.5 * k, -60, 250, 30), 1.6, { color: c, alpha: 0.7, taper: 0.7, seed: 8, px: px });
    } else {
      brush(g, circlePts(0, 0, 20 * k, -100, 240, 40), 2.6, { color: c, alpha: 0.85, taper: 0.6, seed: 5, px: px });
    }
    // The float itself: an irregular solid disc.
    const r = rng(anti ? 41 : 17);
    g.fillStyle = col(c, 0.95);
    g.beginPath(); smoothClosed(g, blobPts(0, 0, 12.5 * k, 12.5 * k, r, 0.05, 10)); g.fill();
    // The chevron is cut out of the disc (painted in paper colour).
    const d = anti ? -1 : 1;
    g.save();
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = COLORS.paper;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(-5.5, 3 * d); g.lineTo(0, -3 * d); g.lineTo(5.5, 3 * d);
    g.stroke();
    if (anti) {                                   // an extra bar: "anti" has chevron + bar
      g.lineWidth = 2.2;
      g.beginPath(); g.moveTo(-4, 6.2); g.lineTo(4, 6.2); g.stroke();
    }
    g.restore();
  }

  // Reed blades: a cluster of brush strokes that lean and sway with time t.
  // Blades are placed on a "sunflower spiral" so they spread evenly.
  function reedBed(g, R, seed, S) {
    const px = S.px, t = S.t || 0;
    // A faint dashed footprint ring, so you can see how big the bed is.
    brushDashes(g, circlePts(0, 0, R, 0, 360, 48).slice(0, 48), 9, 8, 2, { color: COLORS.indigo, alpha: 0.28, seed: seed, px: px, closed: true });
    g.fillStyle = col(COLORS.indigo, 0.07);
    g.beginPath(); g.arc(0, 0, R, 0, 6.283); g.fill();
    const n = clamp(Math.round(22 * (R / 55) * (R / 55)), 9, 60);
    const r = rng(seed * 101 + 3);
    const blades = [];
    for (let i = 0; i < n; i++) {
      const rr = R * 0.78 * Math.sqrt((i + 0.5) / n);
      const a = i * 2.39996;
      blades.push({
        bx: Math.cos(a) * rr, by: Math.sin(a) * rr * 0.8 + R * 0.12,
        H: (34 + r() * 26) * (R / 55) * (1.1 - rr / R * 0.35),
        lean: (r() - 0.5) * 0.45, ph: r() * 6.283, tail: r() < 0.28,
        c: r() < 0.2 ? '#a58a4e' : (r() < 0.5 ? '#4a5535' : COLORS.reed), id: i
      });
    }
    blades.sort(function (a, b) { return a.by - b.by; });   // far ones first, near ones on top
    for (let i = 0; i < blades.length; i++) {
      const b = blades[i];
      const sway = Math.sin(t * 1.1 + b.ph) * 3.6 * (b.H / 50);
      const pts = [];
      for (let q = 0; q <= 4; q++) {
        const u = q / 4;
        pts.push({ x: b.bx + b.lean * b.H * u + sway * u * u * (1.2 - 0.2 * u) + 6 * u * u * b.lean, y: b.by - b.H * u });
      }
      brush(g, pts, 2.6 * (R / 55 * 0.3 + 0.7), { color: b.c, alpha: 0.88, taper: 0.8, seed: seed + b.id * 13, px: px, dry: 0 });
      if (b.tail) {                               // cattail head: a short fat brown stroke near the tip
        const tip = pts[4], pre = pts[3];
        const dx = tip.x - pre.x, dy = tip.y - pre.y, l = Math.hypot(dx, dy) || 1;
        const hx = pre.x + dx / l * 3, hy = pre.y + dy / l * 3;
        brushLine(g, hx, hy, hx + dx / l * 15, hy + dy / l * 15, 6.5, { color: '#6b4a2e', alpha: 0.95, taper: 0.45, seed: seed + b.id, px: px, dry: 0.1 });
        brushLine(g, tip.x + dx / l * 9, tip.y + dy / l * 9, tip.x + dx / l * 20, tip.y + dy / l * 20, 1.3, { color: COLORS.sumi, alpha: 0.7, taper: 0.9, seed: seed + b.id, px: px, dry: 0 });
      }
    }
    // A little ink wash at the foot where the reeds meet the water.
    g.fillStyle = col(COLORS.sumi, 0.1);
    g.beginPath(); g.ellipse(0, R * 0.38, R * 0.8, R * 0.2, 0, 0, 6.283); g.fill();
  }

  // Wavy ripple marks and sand dots used inside bars and lenses.
  function sandMarks(g, kind, S) {
    const px = S.px;
    const r = rng(kind === 'bar' ? 21 : 33);
    if (kind === 'bar') {
      for (let i = 0; i < 4; i++) {
        const y = -26 + i * 17;
        const x0 = -78 + r() * 24, x1 = 52 + r() * 26;
        const pts = [];
        for (let q = 0; q <= 14; q++) {
          const x = lerp(x0, x1, q / 14);
          pts.push({ x: x, y: y + Math.sin(q * 1.1 + i) * 3.2 });
        }
        brush(g, pts, 2, { color: COLORS.ochre, alpha: 0.55, taper: 0.9, seed: 50 + i, px: px, dry: 0.2 });
      }
    } else {
      for (let i = 0; i < 3; i++) {
        const sc = 0.75 - i * 0.24;
        const a0 = -40 + r() * 80;
        brush(g, circlePts(0, 0, 1, a0, a0 + 150, 24).map(function (p) { return { x: p.x * 45 * sc, y: p.y * 130 * sc }; }),
          2, { color: COLORS.ochre, alpha: 0.5, taper: 0.9, seed: 60 + i, px: px, dry: 0.2 });
      }
    }
    g.fillStyle = col(COLORS.ochre, 0.55);
    for (let i = 0; i < 16; i++) {
      const a = r() * 6.283, d = Math.sqrt(r());
      const x = kind === 'bar' ? (r() - 0.5) * 190 : Math.cos(a) * d * 36;
      const y = kind === 'bar' ? (r() - 0.5) * 70 : Math.sin(a) * d * 118;
      g.beginPath(); g.arc(x, y, 0.8 + r() * 1.3, 0, 6.283); g.fill();
    }
  }

  // Sand bar (rectangle) and sand lens (ellipse): just a soft dashed outline,
  // ripple marks and a faint wash, because most of the sand is underwater.
  function sandBody(g, type, S) {
    const px = S.px;
    const pts = type === 'bar' ? superPts(110, 45, 8, 56) : superPts(45, 130, 2, 64);
    g.fillStyle = col(COLORS.ochre, S.icon ? 0.32 : 0.1);
    g.beginPath(); smoothClosed(g, pts); g.fill();
    brushDashes(g, pts, 17, 9, 3.4, { color: COLORS.ochre, alpha: 0.85, taper: 0.4, seed: type === 'bar' ? 4 : 9, px: px, closed: true });
    sandMarks(g, type, S);
  }

  // Shape outlines (for the "selected" ring and the drag shadow).
  function shapePts(type, grow) {
    switch (type) {
      case 'wall':  return superPts(103 + grow, 9 + grow, 4, 40);
      case 'bar':   return superPts(110 + grow, 45 + grow, 8, 48);
      case 'lens':  return superPts(45 + grow, 130 + grow, 2, 56);
      case 'reeds': return superPts(55 + grow, 55 + grow, 2, 44);
      default:      return superPts(22 + grow, 22 + grow, 2, 32);
    }
  }

  // Draw the body of a given piece type, centred and un-rotated.
  function drawBody(g, type, S) {
    switch (type) {
      case 'bobber': bobberBody(g, false, S); break;
      case 'anti':   bobberBody(g, true, S); break;
      case 'wall':   stamp(g, wallSprite(200, false)); break;
      case 'bar':
      case 'lens':   sandBody(g, type, S); break;
      case 'reeds':  reedBed(g, 55, 4, S); break;
    }
  }

  // ==========================================================================
  //  PUBLIC: PIECES
  // ==========================================================================

  // Draw a piece the player places. See the top of the file for the options.
  function drawPiece(ctx, piece, opts) {
    opts = opts || {};
    const px = opts.px || 1;
    const p = piece.p === undefined ? 1 : clamp(piece.p, 0, 1);
    if (p <= 0.01) return;
    const t = opts.t || 0;
    const S = { t: t, px: px };
    // "Pop" in: a slight overshoot as it fades in (easeOutBack).
    const q = p - 1;
    const pop = 1 + 2.70158 * q * q * q + 1.70158 * q * q;
    const lift = opts.dragging ? 1.06 : 1;
    const alpha = p * (opts.bad ? 0.42 : 1);

    ctx.save();
    ctx.translate(piece.sx, piece.sy);
    ctx.rotate((piece.sa || 0) * DEG);
    ctx.globalAlpha *= alpha;
    const sc = Math.max(0.01, pop) * lift;
    ctx.scale(sc, sc);

    // Being dragged: a soft wash shadow offset down and right, as if lifted.
    if (opts.dragging) {
      ctx.save();
      ctx.translate(7, 10);
      ctx.fillStyle = col(COLORS.sumi, 0.1);
      ctx.beginPath(); smoothClosed(ctx, shapePts(piece.type, 0)); ctx.fill();
      ctx.restore();
    }
    drawBody(ctx, piece.type, S);

    // Selected: a light vermilion brush ring around the whole piece.
    if (opts.selected) {
      const ring = shapePts(piece.type, 12);
      ring.push(ring[0], ring[1], ring[2]);       // overlap a bit, like a hand-drawn circle
      brush(ctx, ring, 3.2, { color: COLORS.vermilion, alpha: 0.5, taper: 0.35, seed: 7, px: px, dry: 0.15 });
    }
    ctx.restore();

    // Cannot be placed here: a vermilion cross, drawn upright (not rotated).
    if (opts.bad) {
      ctx.save();
      ctx.translate(piece.sx, piece.sy);
      const a = 14;
      brushLine(ctx, -a, -a, a, a, 5, { color: COLORS.vermilion, alpha: 0.9, taper: 0.5, seed: 21, px: px, dry: 0.1 });
      brushLine(ctx, a, -a, -a, a, 5, { color: COLORS.vermilion, alpha: 0.9, taper: 0.5, seed: 22, px: px, dry: 0.1 });
      ctx.restore();
    }

    // Rotate handle: a thin line from the piece to a small ring.
    if (opts.handle) {
      const hx = opts.handle.x, hy = opts.handle.y;
      const dx = hx - piece.sx, dy = hy - piece.sy, l = Math.hypot(dx, dy) || 1;
      const ux = dx / l, uy = dy / l;
      ctx.save();
      ctx.globalAlpha *= p;
      brushLine(ctx, piece.sx + ux * 10, piece.sy + uy * 10, hx - ux * 10, hy - uy * 10, 1.6, { color: COLORS.sumi, alpha: 0.55, taper: 0.2, seed: 31, px: px, dry: 0 });
      ctx.fillStyle = col(COLORS.paper, 0.9);
      ctx.beginPath(); ctx.arc(hx, hy, 9, 0, 6.283); ctx.fill();
      brush(ctx, circlePts(hx, hy, 9, -90, 270, 20), 2.4, { color: COLORS.sumi, alpha: 0.85, taper: 0.5, seed: 32, px: px, dry: 0 });
      // two little arrow-heads that say "turn"
      brush(ctx, circlePts(hx, hy, 15, -50, 40, 8), 1.4, { color: COLORS.sumi, alpha: 0.5, taper: 0.8, seed: 33, px: px, dry: 0 });
      brush(ctx, circlePts(hx, hy, 15, 130, 220, 8), 1.4, { color: COLORS.sumi, alpha: 0.5, taper: 0.8, seed: 34, px: px, dry: 0 });
      ctx.restore();
    }
  }

  // A fixed bobber that belongs to the level. It is tied with a rope to a
  // bamboo stake (seen from above as a ring with a node), and a scrap of
  // cloth flutters from the stake. This tells the player: you can't move it.
  function drawFixedSource(ctx, src, t, px) {
    px = px || 1;
    t = t || 0;
    const S = { t: t, px: px };
    const sx = 38, sy = 24;                       // where the stake stands, relative to the bobber
    ctx.save();
    ctx.translate(src.x, src.y);
    // Rope from the bobber to the stake, sagging a little.
    const rope = [];
    for (let i = 0; i <= 10; i++) {
      const u = i / 10;
      rope.push({ x: lerp(14, sx - 7, u), y: lerp(10, sy - 4, u) + Math.sin(u * 3.14) * 5 });
    }
    brush(ctx, rope, 2.2, { color: '#8a6a3a', alpha: 0.95, taper: 0.15, seed: 71, px: px, dry: 0 });
    // Bamboo stake: pale wash disc, ink ring, a node ring and a hollow centre.
    ctx.fillStyle = col('#b9b07a', 0.7);
    ctx.beginPath(); ctx.arc(sx, sy, 8.5, 0, 6.283); ctx.fill();
    brush(ctx, circlePts(sx, sy, 8.5, -90, 275, 18), 2.4, { color: COLORS.sumi, alpha: 0.9, taper: 0.4, seed: 72, px: px, dry: 0 });
    brush(ctx, circlePts(sx, sy, 4.2, 0, 330, 14), 1.2, { color: COLORS.sumi, alpha: 0.55, taper: 0.5, seed: 73, px: px, dry: 0 });
    // Knot where the rope ties on.
    ctx.fillStyle = col('#8a6a3a', 1);
    ctx.beginPath(); ctx.arc(sx - 7.5, sy - 3.5, 2.4, 0, 6.283); ctx.fill();
    // A fluttering scrap of cloth.
    const fl = Math.sin(t * 2.6) * 3, fl2 = Math.sin(t * 2.6 - 0.9) * 4;
    const cloth = [{ x: sx + 6, y: sy + 5 }, { x: sx + 14, y: sy + 9 + fl }, { x: sx + 22, y: sy + 8 + fl2 }];
    brush(ctx, cloth, 4.2, { color: src.anti ? COLORS.vermilion : COLORS.ochre, alpha: 0.9, taper: 0.7, seed: 74, px: px, dry: 0.2 });
    // The bobber itself bobs a very little.
    bobberBody(ctx, !!src.anti, S, 1 + Math.sin(t * 2.2) * 0.03);
    ctx.restore();
  }

  // ==========================================================================
  //  PUBLIC: FIXED SCENERY
  // ==========================================================================

  // A fixed stone wall between two points (thickness 12). Heavier and darker
  // than the player's breakwater.
  function drawWall(ctx, w, px) {
    const dx = w.x2 - w.x1, dy = w.y2 - w.y1;
    const len = Math.hypot(dx, dy);
    if (len < 1) return;
    ctx.save();
    ctx.translate((w.x1 + w.x2) / 2, (w.y1 + w.y2) / 2);
    ctx.rotate(Math.atan2(dy, dx));
    stamp(ctx, wallSprite(len, true));
    ctx.restore();
  }

  // An ink-wash rock. The sprite is chosen by its size and position, so each
  // rock looks a little different but never changes between frames.
  function drawRock(ctx, r, px) {
    const seed = (Math.round(r.x) * 31 + Math.round(r.y) * 17) & 0xff;
    ctx.save();
    ctx.translate(r.x, r.y);
    stamp(ctx, rockSprite(r.r, seed));
    ctx.restore();
  }

  // A fixed bed of reeds, the same drawing as the player's piece but sized by r.
  function drawReeds(ctx, r, t, px) {
    ctx.save();
    ctx.translate(r.x, r.y);
    reedBed(ctx, r.r, (Math.round(r.x) * 7 + Math.round(r.y) * 3) & 0x3ff, { t: t || 0, px: px || 1 });
    ctx.restore();
  }

  // A no-build zone: faint diagonal hatching with a dashed border.
  // z = {x,y,w,h} (rectangle, top-left corner) or {x,y,r} (circle, centre).
  function drawZone(ctx, z, px) {
    px = px || 1;
    const isCircle = z.r !== undefined;
    let bx, by, bw, bh, border;
    if (isCircle) {
      bx = z.x - z.r; by = z.y - z.r; bw = bh = z.r * 2;
      border = circlePts(z.x, z.y, z.r, 0, 360, 56).slice(0, 56);
    } else {
      bx = z.x; by = z.y; bw = z.w; bh = z.h;
      border = [{ x: bx, y: by }, { x: bx + bw, y: by }, { x: bx + bw, y: by + bh }, { x: bx, y: by + bh }];
      // sample the corners more finely so the dashes follow the edges
      border = (function () {
        const out = [];
        for (let i = 0; i < 4; i++) {
          const a = border[i], b = border[(i + 1) % 4];
          for (let q = 0; q < 8; q++) out.push({ x: lerp(a.x, b.x, q / 8), y: lerp(a.y, b.y, q / 8) });
        }
        return out;
      })();
    }
    ctx.save();
    // Clip to the zone so the hatch lines stop at the border.
    ctx.beginPath();
    if (isCircle) ctx.arc(z.x, z.y, z.r, 0, 6.283); else ctx.rect(bx, by, bw, bh);
    ctx.clip();
    ctx.fillStyle = col(COLORS.indigo, 0.05);
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = col(COLORS.sumi, 0.2);
    ctx.lineWidth = Math.max(1.1 * px, 1.1);
    ctx.beginPath();
    const gap = 16;
    for (let o = -bh; o < bw; o += gap) {         // lines running from bottom-left to top-right
      ctx.moveTo(bx + o, by + bh);
      ctx.lineTo(bx + o + bh, by);
    }
    ctx.stroke();
    ctx.restore();
    brushDashes(ctx, border, 12, 9, Math.max(2.2, 1.8 * px), { color: COLORS.sumi, alpha: 0.5, seed: 91, px: px, closed: true, taper: 0.6 });
  }

  // ==========================================================================
  //  PUBLIC: TARGETS (lotus and boat)
  // ==========================================================================

  // One lotus petal, pointing up, as a path from the origin. L = length,
  // W = half-width at the widest point.
  function petalPath(g, L, W) {
    g.moveTo(0, 0);
    g.bezierCurveTo(W, -L * 0.28, W * 0.7, -L * 0.82, 0, -L);
    g.bezierCurveTo(-W * 0.7, -L * 0.82, -W, -L * 0.28, 0, 0);
  }

  // A lotus lantern. Solid shape: a green-grey lily pad with a flower that
  // opens (bloom 0..1) and bobs with the water height. Around it a solid
  // ink ring fills clockwise as the water there gets busier.
  function drawLotus(ctx, tg, look) {
    look = look || {};
    const px = look.px || 1, t = look.t || 0;
    const h = clamp(look.h || 0, -2.5, 2.5);
    const bloom = clamp(look.bloom || 0, 0, 1);
    const ratio = Math.max(0, look.ratio || 0);
    const happy = !!look.happy || ratio >= 1;
    const f = Math.min(ratio, 1);

    ctx.save();
    ctx.translate(tg.x, tg.y);

    // -- Progress ring (does not bob) --
    const RR = 47;
    brush(ctx, circlePts(0, 0, RR, -90, 262, 48), 2, { color: COLORS.sumi, alpha: 0.13, taper: 0.5, seed: 11, px: px, dry: 0 });
    if (happy) {
      // Complete: a closed vermilion ring plus a thin ink ring outside it.
      brush(ctx, circlePts(0, 0, RR, -90, 275, 56), 4.6, { color: COLORS.vermilion, alpha: 0.9, taper: 0.3, seed: 12, px: px, dry: 0.1 });
      brush(ctx, circlePts(0, 0, RR + 6, -90, 268, 56), 1.4, { color: COLORS.sumi, alpha: 0.5, taper: 0.6, seed: 13, px: px, dry: 0 });
    } else if (f > 0.015) {
      brush(ctx, circlePts(0, 0, RR, -90, -90 + 358 * f, Math.max(4, Math.round(56 * f))), 4.2,
        { color: COLORS.sumi, alpha: 0.88, taper: 0.25, seed: 12, px: px, dry: 0.15 });
    }

    // -- Everything below bobs with the water --
    ctx.translate(0, -h * 2.6);
    const s = 1 + h * 0.025;
    ctx.scale(s, s);
    ctx.rotate(Math.sin(t * 0.7) * 2 * DEG);

    // Soft shadow of the pad on the water.
    ctx.fillStyle = col(COLORS.indigo, 0.14);
    ctx.beginPath(); ctx.ellipse(3, 6, 30, 26, 0, 0, 6.283); ctx.fill();

    // Lily pad: a circle with a wedge cut out, green-grey wash, veins, outline.
    const notch = 0.2;
    const a0 = 0.5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 30, a0 + notch, a0 + 6.283 - notch);
    ctx.closePath();
    const gr = ctx.createRadialGradient(-6, -6, 3, 0, 0, 32);
    gr.addColorStop(0, col('#9aab86', 0.75));
    gr.addColorStop(1, col('#667a55', 0.8));
    ctx.fillStyle = gr;
    ctx.fill();
    ctx.strokeStyle = col(COLORS.sumi, 0.25);
    ctx.lineWidth = Math.max(0.9, px);
    ctx.beginPath();
    for (let i = 0; i < 9; i++) {
      const a = a0 + 0.6 + i * (6.283 - 1.2) / 9;
      ctx.moveTo(Math.cos(a) * 6, Math.sin(a) * 6);
      ctx.lineTo(Math.cos(a) * 27, Math.sin(a) * 27);
    }
    ctx.stroke();
    const padEdge = [{ x: 0, y: 0 }].concat(circlePts(0, 0, 30, a0 / DEG + notch / DEG, a0 / DEG + 360 - notch / DEG, 40), [{ x: 0, y: 0 }]);
    brush(ctx, padEdge, 2, { color: '#3f4a2c', alpha: 0.85, taper: 0.3, seed: 14, px: px, dry: 0 });

    // Glow behind the flower once it is open: a vermilion paper-lantern feel.
    if (bloom > 0.05) {
      const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 36);
      glow.addColorStop(0, col(COLORS.vermilion, 0.28 * bloom));
      glow.addColorStop(1, col(COLORS.vermilion, 0));
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(0, 0, 36, 0, 6.283); ctx.fill();
    }

    // Petals. Two rings. When closed (bloom 0) they bunch into a bud that
    // points up; as bloom grows they fan out until they ring the centre.
    const spread = lerp(60, 360, bloom) * DEG;
    const petalColor = mix(COLORS.lotus, '#e0674f', bloom * 0.4);
    ctx.lineJoin = 'round';
    for (let layer = 0; layer < 2; layer++) {
      const n = layer === 0 ? 8 : 6;
      const L = (layer === 0 ? lerp(17, 27, bloom) : lerp(13, 19, bloom));
      const W = (layer === 0 ? lerp(5.5, 8.5, bloom) : lerp(4.5, 6.5, bloom));
      for (let i = 0; i < n; i++) {
        const ang = ((i + 0.5) / n - 0.5) * spread + (layer ? Math.PI / n * bloom : 0);
        ctx.save();
        ctx.rotate(ang);
        ctx.beginPath();
        petalPath(ctx, L, W);
        ctx.fillStyle = col(layer ? mix(petalColor, '#e0674f', 0.25) : petalColor, 0.82);
        ctx.fill();
        ctx.strokeStyle = col(COLORS.sumi, 0.65);
        ctx.lineWidth = Math.max(1.05, px * 1.1);
        ctx.stroke();
        // one ink vein down the middle
        ctx.strokeStyle = col(COLORS.sumi, 0.25);
        ctx.lineWidth = Math.max(0.7, px * 0.8);
        ctx.beginPath(); ctx.moveTo(0, -L * 0.15); ctx.lineTo(0, -L * 0.7); ctx.stroke();
        ctx.restore();
      }
    }
    // Centre of the flower: an ochre seed-head with a few ink dots.
    ctx.fillStyle = col(COLORS.ochre, 0.95);
    ctx.beginPath(); ctx.arc(0, 0, 4.4, 0, 6.283); ctx.fill();
    ctx.fillStyle = col(COLORS.sumi, 0.7);
    for (let i = 0; i < 5; i++) {
      const a = i * 1.257;
      ctx.beginPath(); ctx.arc(Math.cos(a) * 2, Math.sin(a) * 2, 0.7, 0, 6.283); ctx.fill();
    }
    ctx.restore();
  }

  // An origami paper boat. A HOLLOW shape (just outlines and a very pale
  // fill), with a dashed outer ring. It rocks with the slope of the water and
  // bobs with its height. Calm = a thin complete indigo ring; not calm = a
  // dashed vermilion ring that shakes.
  function drawBoat(ctx, tg, look) {
    look = look || {};
    const px = look.px || 1, t = look.t || 0;
    const h = clamp(look.h || 0, -2.5, 2.5);
    const sl = look.slope || [0, 0];
    const ratio = Math.max(0, look.ratio === undefined ? 1 : look.ratio);
    const happy = !!look.happy || ratio >= 1;
    const rock = clamp(sl[0] * 300 + sl[1] * 60, -25, 25);

    ctx.save();
    ctx.translate(tg.x, tg.y);

    // -- Ring (does not bob) --
    const RR = 47;
    if (happy) {
      brush(ctx, circlePts(0, 0, RR, -90, 270, 56), 1.7, { color: COLORS.indigo, alpha: 0.65, taper: 0.4, seed: 16, px: px, dry: 0 });
    } else {
      ctx.save();
      ctx.translate(Math.sin(t * 47) * 1.4, Math.cos(t * 53) * 1.4);       // shaking
      const gapFrac = 0.3 + 0.4 * (1 - Math.min(ratio, 1));
      brushDashes(ctx, circlePts(0, 0, RR, 0, 360, 56).slice(0, 56), 14 * (1 - gapFrac) + 4, 14 * gapFrac + 2, 2.6,
        { color: COLORS.vermilion, alpha: 0.9, seed: 17, px: px, closed: true });
      ctx.restore();
    }

    // -- Boat --
    ctx.translate(0, -h * 2.6);
    // ripple marks on the water under the hull
    brush(ctx, [{ x: -26, y: 20 }, { x: -12, y: 22 }, { x: 0, y: 20.5 }, { x: 12, y: 22 }, { x: 26, y: 20 }], 1.5,
      { color: COLORS.indigo, alpha: 0.4, taper: 0.9, seed: 18, px: px, dry: 0 });
    ctx.rotate(rock * DEG);                       // rock about a point near the waterline
    // Hull (trapezoid) and sail (triangle), pale ochre paper.
    const hull = [{ x: -26, y: 3 }, { x: 26, y: 3 }, { x: 16, y: 15 }, { x: -16, y: 15 }];
    const sail = [{ x: -15, y: 3 }, { x: 15, y: 3 }, { x: 1, y: -34 }];
    ctx.fillStyle = col('#ecd9a8', 0.8);
    for (const poly of [hull, sail]) {
      ctx.beginPath(); ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
      ctx.closePath(); ctx.fill();
    }
    // Fold shadow on the right half of the sail (a darker triangle).
    ctx.fillStyle = col(COLORS.ochre, 0.3);
    ctx.beginPath(); ctx.moveTo(1, -34); ctx.lineTo(15, 3); ctx.lineTo(1, 3); ctx.closePath(); ctx.fill();
    // Outlines: brush strokes so they taper like ink.
    brush(ctx, hull.concat([hull[0], hull[1]]), 2, { color: COLORS.sumi, alpha: 0.9, taper: 0.2, seed: 19, px: px, dry: 0 });
    brush(ctx, sail.concat([sail[0], sail[1]]), 2, { color: COLORS.sumi, alpha: 0.9, taper: 0.2, seed: 20, px: px, dry: 0 });
    // Fold lines.
    brushLine(ctx, 1, -33, 1, 3, 1.1, { color: COLORS.sumi, alpha: 0.5, taper: 0.7, seed: 23, px: px, dry: 0 });
    brushLine(ctx, -21, 9, 21, 9, 1.1, { color: COLORS.sumi, alpha: 0.4, taper: 0.7, seed: 24, px: px, dry: 0 });
    ctx.restore();
  }

  // ==========================================================================
  //  PUBLIC: METER AND SEAL (CSS pixel coordinates)
  // ==========================================================================

  // The ensō: a Zen brush circle painted clockwise from the top.
  //   fill 0..1: how much of the circle is painted.
  // We build the strip ourselves (not with brush()) because its width follows
  // its own rule: thick where the brush lands, thinner and drier toward the
  // open end, and it spirals out a hair so the ends do not meet.
  function drawEnso(ctx, cx, cy, r, fill, t) {
    fill = clamp(fill || 0, 0, 1);
    t = t || 0;
    // The faint dotted "pencil" guide of the whole circle.
    ctx.save();
    ctx.strokeStyle = col(COLORS.sumi, 0.13);
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 4]);
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.283); ctx.stroke();
    ctx.restore();
    if (fill <= 0.003) return;

    const W = r * 0.28;                           // the thickest the brush gets
    const start = -78 * DEG, full = 336 * DEG;    // start just right of the top, leave a gap at the end
    const m = Math.max(6, Math.ceil(110 * fill));
    const P = [];
    for (let i = 0; i <= m; i++) {
      const q = fill * i / m;                     // position along the FULL circle, 0..1
      const a = start + full * q;
      const rr = r * (1 + 0.05 * q) + (vnoise(q * 9, 3) - 0.5) * r * 0.012;
      let hw = W * 0.5 * (0.5 + 0.55 * Math.pow(1 - q, 1.1));
      hw *= 0.5 + 0.5 * clamp(q / 0.03 + 0.2, 0, 1);              // soft landing at the start
      hw *= 0.35 + 0.65 * clamp((1 - q) / 0.09, 0, 1);            // thins out at the very end
      hw *= 1 + 0.12 * (vnoise(q * 14, 8) - 0.5);                 // pressure wobble
      P.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr, nx: Math.cos(a), ny: Math.sin(a), hw: hw, dry: 0.15 + 1.5 * q * q });
    }
    // A pale wet underlay first, then the streaky dark layer on top.
    const under = P.map(function (p) { return { x: p.x, y: p.y, nx: p.nx, ny: p.ny, hw: p.hw * 0.92, dry: 0 }; });
    paintRibbons(ctx, under, COLORS.sumi, 0.6, 41, 0, 1, true);
    paintRibbons(ctx, P, COLORS.sumi, 0.92, 42, 0.3, 1, false);
    // While it is still being painted, a little wet blob shows where the brush is.
    if (fill < 0.999) {
      const e = P[P.length - 1];
      ctx.fillStyle = col(COLORS.sumi, 0.9);
      ctx.beginPath(); ctx.arc(e.x, e.y, e.hw * (1.02 + 0.06 * Math.sin(t * 6)), 0, 6.283); ctx.fill();
    }
  }

  // ---- The hanko seal -----------------------------------------------------
  // We paint the stamp once into a 256 px offscreen canvas and then just
  // scale it. Ink is "worn" by punching tiny holes with `destination-out`
  // (which erases pixels instead of painting them), on the sprite only, so
  // it never harms what is on the main canvas.

  let sealSprite = null;

  // Is the Japanese font available? We draw two different characters and
  // compare: if both come out as the same "missing glyph" box they look
  // identical, and we know the font is missing.
  function glyphsOK(font) {
    try {
      const c = document.createElement('canvas');
      c.width = 40; c.height = 40;
      const g = c.getContext('2d');
      function grab(ch) {
        g.clearRect(0, 0, 40, 40);
        g.fillStyle = '#000';
        g.font = '30px ' + font;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(ch, 20, 20);
        return g.getImageData(0, 0, 40, 40).data;
      }
      const a = grab('波'), b = grab('紋');
      let diff = 0, ink = 0;
      for (let i = 3; i < a.length; i += 4) { if (a[i] !== b[i]) diff++; if (a[i] > 128) ink++; }
      return diff > 20 && ink > 20;
    } catch (e) { return false; }
  }

  function makeSeal() {
    const S = 256;
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const g = c.getContext('2d');
    const r = rng(1234);
    // The red square with slightly rounded corners.
    const m = 14, cr = 18;
    g.fillStyle = COLORS.vermilion;
    g.beginPath();
    g.moveTo(m + cr, m); g.arcTo(S - m, m, S - m, S - m, cr);
    g.arcTo(S - m, S - m, m, S - m, cr);
    g.arcTo(m, S - m, m, m, cr);
    g.arcTo(m, m, S - m, m, cr);
    g.closePath(); g.fill();
    // Everything from here on cuts holes (paper shows through).
    g.globalCompositeOperation = 'destination-out';
    g.strokeStyle = '#000'; g.fillStyle = '#000';
    // A thin paper-coloured border inside the red.
    g.lineWidth = 7;
    g.strokeRect(m + 16, m + 16, S - 2 * m - 32, S - 2 * m - 32);
    // The characters 波紋 ("ripple"), one above the other.
    const font = '"Yu Mincho","MS Mincho","Hiragino Mincho ProN","Noto Serif CJK JP","Noto Serif JP","Source Han Serif",serif';
    if (glyphsOK(font)) {
      g.font = 'bold 84px ' + font;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('波', S / 2, S / 2 - 46);
      g.fillText('紋', S / 2, S / 2 + 46);
    } else {
      // Fallback with no font needed: three ripple rings and a drop.
      g.lineWidth = 9;
      for (let i = 1; i <= 3; i++) {
        g.beginPath(); g.arc(S / 2, S / 2, i * 22, 0, 6.283); g.stroke();
      }
      g.beginPath(); g.arc(S / 2, S / 2, 8, 0, 6.283); g.fill();
    }
    // Worn ink: many tiny holes, more of them near the edges, plus a few chips.
    for (let i = 0; i < 900; i++) {
      const x = r() * S, y = r() * S;
      const edge = Math.min(x, y, S - x, S - y) / S;
      if (r() < 0.25 + (1 - edge * 2.2) * 0.9) {
        g.globalAlpha = 0.35 + r() * 0.65;
        g.beginPath(); g.arc(x, y, 0.6 + r() * r() * 3, 0, 6.283); g.fill();
      }
    }
    g.globalAlpha = 1;
    for (let i = 0; i < 14; i++) {
      const a = r() * 6.283;
      const d = S / 2 - m + 1;
      const x = S / 2 + Math.cos(a) * d * 0.97, y = S / 2 + Math.sin(a) * d * 0.97;
      g.beginPath(); g.arc(Math.max(m, Math.min(S - m, x)), Math.max(m, Math.min(S - m, y)), 2 + r() * 4, 0, 6.283); g.fill();
    }
    return c;
  }

  // The stamp animation. k = 0..1.
  //   0 to 0.5 : the seal falls in (big, faint, shrinking toward the paper)
  //   at 0.5   : it lands, squashing flat for a moment
  //   after    : it wobbles and settles; ink splashes out where it hit
  function drawSeal(ctx, cx, cy, size, k) {
    k = clamp(k || 0, 0, 1);
    if (k <= 0) return;
    if (!sealSprite) sealSprite = makeSeal();
    let scale, alpha, sx = 1, sy = 1, rot;
    if (k < 0.5) {
      const u = k / 0.5, e = u * u;
      scale = lerp(2.1, 1, e);
      alpha = lerp(0.08, 0.8, e);
      rot = lerp(-0.2, -0.04, e);
    } else {
      const v = (k - 0.5) / 0.5;
      scale = 1;
      alpha = lerp(0.8, 1, Math.min(1, v * 3));
      const sq = Math.exp(-7 * v) * Math.cos(v * 16);
      sx = 1 + 0.14 * sq;
      sy = 1 - 0.14 * sq;
      rot = -0.04 + 0.02 * Math.exp(-5 * v) * Math.sin(v * 12);
    }
    ctx.save();
    ctx.translate(cx, cy);
    // Ink splashing outward just after landing.
    if (k >= 0.5 && k < 0.75) {
      const v = (k - 0.5) / 0.25;
      const r2 = rng(99);
      ctx.fillStyle = col(COLORS.vermilion, 0.6 * (1 - v));
      for (let i = 0; i < 16; i++) {
        const a = r2() * 6.283;
        const d = size * (0.52 + 0.12 * r2() + 0.22 * v * (0.5 + r2()));
        ctx.beginPath(); ctx.arc(Math.cos(a) * d, Math.sin(a) * d, (1 + r2() * 2.6) * (1 - v * 0.5) * (size / 100), 0, 6.283); ctx.fill();
      }
    }
    ctx.rotate(rot);
    ctx.scale(scale * sx, scale * sy);
    ctx.globalAlpha *= alpha;
    // The sprite has a 14 px margin of 256; scale so the red square = `size`.
    const full = size * 256 / 228;
    ctx.drawImage(sealSprite, -full / 2, -full / 2, full, full);
    ctx.restore();
  }

  // ==========================================================================
  //  PARTICLES (ink droplets)
  // ==========================================================================

  const particles = [];

  // Throw n ink droplets out from (x, y) in world units.
  function splat(x, y, n, color) {
    color = color || COLORS.sumi;
    for (let i = 0; i < n; i++) {
      if (particles.length > 500) particles.shift();
      const a = Math.random() * 6.283;
      const sp = 50 + Math.random() * 230;
      const j = [];
      for (let q = 0; q < 7; q++) j.push(0.65 + Math.random() * 0.7);
      const life = 1.2 + Math.random() * 1.2;
      particles.push({
        x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        r: 1.6 + Math.random() * Math.random() * 6.5, j: j, rot: Math.random() * 6.283,
        life: life, max: life, color: color
      });
    }
  }

  // Move the droplets by dt seconds. They slow down fast (like ink hitting
  // paper) and fade away at the end of their life.
  function updateParticles(dt) {
    const drag = Math.exp(-3.4 * dt);
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= drag; p.vy *= drag;
      p.life -= dt;
      if (p.life <= 0) particles.splice(i, 1);
    }
  }

  // Draw droplets as small irregular blots (a seven-cornered smooth shape).
  function drawParticles(ctx, px) {
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const age = 1 - p.life / p.max;
      const fade = clamp(p.life / (p.max * 0.4), 0, 1);
      const rad = p.r * (0.8 + 0.35 * Math.min(1, age * 4));
      ctx.fillStyle = col(p.color, 0.85 * fade);
      const Q = [];
      for (let q = 0; q < 7; q++) {
        const a = p.rot + q * 0.8976;
        Q.push({ x: p.x + Math.cos(a) * rad * p.j[q], y: p.y + Math.sin(a) * rad * p.j[q] });
      }
      ctx.beginPath(); smoothClosed(ctx, Q); ctx.fill();
    }
  }

  // ==========================================================================
  //  UNDERWATER LAYER (its own small canvas, NOT multiplied)
  // ==========================================================================
  // The WebGL water shader looks at this canvas through a wobble, so it
  // appears at the bottom of the pond. It covers the whole pond: world
  // x -600..600 and y -400..400 map onto the canvas's full width and height.

  const floorCache = new Map();

  // The sandy bottom with pebbles, painted once per seed and canvas size.
  function floorImage(seed, W, H) {
    const key = seed + ':' + W + 'x' + H;
    let c = floorCache.get(key);
    if (c) return c;
    if (floorCache.size > 4) floorCache.clear();
    c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const k = W / 1200;
    const gr = g.createRadialGradient(W / 2, H / 2, H * 0.1, W / 2, H / 2, W * 0.62);
    gr.addColorStop(0, '#ecdfc0');
    gr.addColorStop(1, '#cdb98f');
    g.fillStyle = gr;
    g.fillRect(0, 0, W, H);
    const r = rng((seed | 0) * 2654435761 + 12345);
    const tones = ['#b99d6c', '#e4d3a8', '#9c8660', '#a9a291', '#d6c08e', '#c4ab7a', '#8f8a7d'];
    for (let i = 0; i < 380; i++) {
      const x = r() * W, y = r() * H;
      const rad = (1.5 + r() * r() * 6) * k;
      const rot = r() * 3.14;
      g.fillStyle = 'rgba(70,55,35,0.18)';          // little shadow
      g.beginPath(); g.ellipse(x + rad * 0.35, y + rad * 0.45, rad * 1.1, rad * 0.8, rot, 0, 6.283); g.fill();
      g.fillStyle = tones[Math.floor(r() * tones.length)];
      g.beginPath(); g.ellipse(x, y, rad * 1.1, rad * 0.8, rot, 0, 6.283); g.fill();
    }
    // A few bigger flat stones.
    for (let i = 0; i < 18; i++) {
      const x = r() * W, y = r() * H, rad = (7 + r() * 8) * k;
      g.fillStyle = 'rgba(70,55,35,0.15)';
      g.beginPath(); g.ellipse(x + 2 * k, y + 3 * k, rad * 1.2, rad * 0.8, r() * 3, 0, 6.283); g.fill();
      g.fillStyle = tones[Math.floor(r() * tones.length)];
      g.beginPath(); g.ellipse(x, y, rad * 1.2, rad * 0.8, r() * 3, 0, 6.283); g.fill();
    }
    floorCache.set(key, c);
    return c;
  }

  // The four koi. Each swims along a smooth looping path (two sine waves
  // added together on each axis). Because the path is a formula of the clock
  // t, we need to remember nothing: ask for t and get the fish.
  const KOI = [
    { cx: -180, cy: -90,  ax: 290, ay: 120, bx: 80,  by: 70,  w1: 0.100, w2: 0.26, v1: 0.130, v2: 0.31, p1: 0.0, p2: 1.0, q1: 0.5, q2: 2.0, len: 136, pat: 0 },
    { cx: 200,  cy: 80,   ax: 250, ay: 150, bx: 90,  by: 60,  w1: 0.085, w2: 0.23, v1: 0.110, v2: 0.29, p1: 2.1, p2: 0.3, q1: 1.7, q2: 0.8, len: 120, pat: 1 },
    { cx: 20,   cy: 20,   ax: 330, ay: 170, bx: 70,  by: 80,  w1: 0.070, w2: 0.21, v1: 0.095, v2: 0.27, p1: 4.0, p2: 2.2, q1: 3.1, q2: 4.4, len: 146, pat: 2 },
    { cx: -60,  cy: 140,  ax: 230, ay: 110, bx: 100, by: 55,  w1: 0.120, w2: 0.29, v1: 0.090, v2: 0.34, p1: 5.2, p2: 3.3, q1: 0.9, q2: 5.1, len: 110, pat: 3 }
  ];

  // Position of a koi at time t.
  function koiPos(k, t) {
    return {
      x: k.cx + k.ax * Math.sin(k.w1 * t + k.p1) + k.bx * Math.sin(k.w2 * t + k.p2),
      y: k.cy + k.ay * Math.sin(k.v1 * t + k.q1) + k.by * Math.sin(k.v2 * t + k.q2)
    };
  }
  // The direction it faces (the slope of the path), as an angle in radians.
  function koiHeading(k, t) {
    const vx = k.ax * k.w1 * Math.cos(k.w1 * t + k.p1) + k.bx * k.w2 * Math.cos(k.w2 * t + k.p2);
    const vy = k.ay * k.v1 * Math.cos(k.v1 * t + k.q1) + k.by * k.v2 * Math.cos(k.v2 * t + k.q2);
    return Math.atan2(vy, vx);
  }

  // Draw one koi, seen from above. The body is a chain of 12 points. The head
  // leads and every point behind it follows the direction the fish was facing
  // a moment earlier, so the body bends along the path like a real fish.
  function drawKoi(g, k, t, S) {
    const J = 11;
    const seg = k.len / J * 0.92;
    const sp = [koiPos(k, t)];
    const th = [koiHeading(k, t)];
    for (let j = 1; j <= J; j++) {
      const a = koiHeading(k, t - j * 0.5) + Math.sin(t * 2.6 - j * 0.65) * 0.22 * (j / J);
      const p = sp[j - 1];
      sp.push({ x: p.x - Math.cos(a) * seg, y: p.y - Math.sin(a) * seg });
      th.push(a);
    }
    // Body width along the spine, 0 at the head to 1 at the tail.
    const Wmax = k.len * 0.15;
    function width(u) { return Wmax * Math.pow(Math.sin(Math.PI * (0.1 + 0.8 * u)), 0.85) * (1 - 0.4 * u); }
    // Outline polygon of the body between spine indices i0..i1, scaled by sc.
    function bodyPoly(i0, i1, sc, cap) {
      const L = [], R = [];
      for (let j = i0; j <= i1; j++) {
        const a = j === 0 ? th[0] : (j === J ? th[J] : Math.atan2(sp[j - 1].y - sp[j + 1].y, sp[j - 1].x - sp[j + 1].x));
        const w = width(j / J) * sc;
        const nx = -Math.sin(a), ny = Math.cos(a);
        L.push({ x: sp[j].x + nx * w, y: sp[j].y + ny * w });
        R.push({ x: sp[j].x - nx * w, y: sp[j].y - ny * w });
      }
      const out = [];
      if (cap) out.push({ x: sp[0].x + Math.cos(th[0]) * Wmax * 0.55, y: sp[0].y + Math.sin(th[0]) * Wmax * 0.55 });
      for (let i = 0; i < L.length; i++) out.push(L[i]);
      for (let i = R.length - 1; i >= 0; i--) out.push(R[i]);
      return out;
    }
    // Soft shadow on the sand.
    g.save();
    g.translate(7, 10);
    g.fillStyle = 'rgba(60,45,30,0.14)';
    g.beginPath(); smoothClosed(g, bodyPoly(0, J, 1, true)); g.fill();
    g.restore();
    // Tail fin: a fan from the last spine point, wagging side to side.
    const tx = sp[J].x, ty = sp[J].y;
    const wag = Math.sin(t * 3.4) * 0.5;
    const ta = th[J] + wag;
    const fl = k.len * 0.36;
    function fin(ang, len, wd, color, alpha) {
      const tipx = tx - Math.cos(ang) * len, tipy = ty - Math.sin(ang) * len;
      const nx = -Math.sin(ang), ny = Math.cos(ang);
      g.fillStyle = color;
      g.globalAlpha = alpha;
      g.beginPath();
      g.moveTo(tx, ty);
      g.quadraticCurveTo(tx - Math.cos(ang) * len * 0.5 + nx * wd, ty - Math.sin(ang) * len * 0.5 + ny * wd, tipx + nx * wd * 0.6, tipy + ny * wd * 0.6);
      g.quadraticCurveTo(tipx + nx * wd * 0.1 + Math.cos(ang) * len * 0.22, tipy + ny * wd * 0.1 + Math.sin(ang) * len * 0.22, tipx - nx * wd * 0.6, tipy - ny * wd * 0.6);
      g.quadraticCurveTo(tx - Math.cos(ang) * len * 0.5 - nx * wd, ty - Math.sin(ang) * len * 0.5 - ny * wd, tx, ty);
      g.closePath();
      g.fill();
      g.globalAlpha = 1;
      g.strokeStyle = 'rgba(31,29,28,0.45)';
      g.lineWidth = 1.6;
      g.stroke();
    }
    fin(ta, fl, k.len * 0.12, k.pat === 1 ? '#f1e9d8' : '#f0c9a8', 0.85);
    // Pectoral fins (at spine point 2), small and pale.
    for (const side of [-1, 1]) {
      const a = th[2] + side * 2.3 + Math.sin(t * 2 + side) * 0.15;
      const bx = sp[2].x - Math.sin(th[2]) * -side * width(2 / J) * 0.8, by = sp[2].y + Math.cos(th[2]) * -side * width(2 / J) * 0.8;
      g.save();
      g.translate(bx, by);
      g.rotate(a);
      g.fillStyle = 'rgba(244,236,220,0.85)';
      g.strokeStyle = 'rgba(31,29,28,0.4)';
      g.lineWidth = 1.3;
      g.beginPath(); g.ellipse(k.len * 0.07, 0, k.len * 0.09, k.len * 0.035, 0, 0, 6.283); g.fill(); g.stroke();
      g.restore();
    }
    // Body: white first, then orange patches (their layout differs per fish).
    g.fillStyle = k.pat === 2 ? '#e0612c' : '#f4efe4';
    g.beginPath(); smoothClosed(g, bodyPoly(0, J, 1, true)); g.fill();
    const patches = [[[1, 5], [7, 10]], [[0, 3], [5, 8]], [[0, J]], [[2, 6], [8, 10]]][k.pat];
    g.fillStyle = k.pat === 2 ? '#f4efe4' : COLORS.koi;
    if (k.pat === 2) {
      // This one is mostly orange with a white blaze.
      g.beginPath(); smoothClosed(g, bodyPoly(3, 7, 0.55, false)); g.fill();
    } else {
      for (const pr of patches) {
        g.beginPath(); smoothClosed(g, bodyPoly(pr[0], Math.min(pr[1], J), 0.82, pr[0] === 0)); g.fill();
      }
    }
    if (k.pat === 3) {                            // a few black spots
      g.fillStyle = 'rgba(31,29,28,0.8)';
      for (const j of [2, 4, 8]) { g.beginPath(); g.arc(sp[j].x + 2, sp[j].y - 1, 2.6, 0, 6.283); g.fill(); }
    }
    // Ink outline around the body.
    g.strokeStyle = 'rgba(31,29,28,0.65)';
    g.lineWidth = 1.8;
    g.beginPath(); smoothClosed(g, bodyPoly(0, J, 1, true)); g.stroke();
    // Eyes.
    g.fillStyle = 'rgba(31,29,28,0.9)';
    for (const side of [-1, 1]) {
      g.beginPath();
      g.arc(sp[0].x - Math.sin(th[0]) * side * Wmax * 0.55 + Math.cos(th[0]) * 2, sp[0].y + Math.cos(th[0]) * side * Wmax * 0.55 + Math.sin(th[0]) * 2, 1.9, 0, 6.283);
      g.fill();
    }
  }

  // Paint the underwater canvas.
  //   scene = { seed, sand: [{shape,x,y,w,h,rx,ry,r,angle,p}], rocks: [{x,y,r}] }
  function drawUnderwater(ctx, scene, t) {
    scene = scene || {};
    t = t || 0;
    const c = ctx.canvas;
    const W = c.width, H = c.height;
    const k = W / 1200;                           // world units -> canvas pixels
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(floorImage(scene.seed || 1, W, H), 0, 0);
    ctx.setTransform(k, 0, 0, k, W / 2, H / 2);   // from here on we draw in world units

    // Koi swim above the floor.
    for (let i = 0; i < KOI.length; i++) drawKoi(ctx, KOI[i], t, { k: k });

    // Sand banks: stacked soft layers (big & faint to small & strong) make a
    // soft edge without any blur filter.
    const sand = scene.sand || [];
    for (let i = 0; i < sand.length; i++) {
      const s = sand[i];
      const p = clamp(s.p === undefined ? 1 : s.p, 0, 1);
      if (p <= 0.01) continue;
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate((s.angle || 0) * DEG);
      ctx.scale(p, p);
      for (let L = 0; L < 6; L++) {
        const grow = 16 - L * 5.5;
        let pts;
        if (s.shape === 'box') pts = superPts(Math.max(2, s.w / 2 + grow), Math.max(2, s.h / 2 + grow), 6, 40);
        else if (s.shape === 'circle') pts = superPts(Math.max(2, s.r + grow), Math.max(2, s.r + grow), 2, 36);
        else pts = superPts(Math.max(2, s.rx + grow), Math.max(2, s.ry + grow), 2, 44);
        ctx.fillStyle = col(L < 3 ? COLORS.ochre : '#b98a3c', L < 3 ? 0.17 : 0.2);
        ctx.beginPath(); smoothClosed(ctx, pts); ctx.fill();
      }
      ctx.restore();
    }

    // Rocks: a dark soft base on the bottom.
    const rocks = scene.rocks || [];
    for (let i = 0; i < rocks.length; i++) {
      const rk = rocks[i];
      const rr = rng((Math.round(rk.x) * 31 + Math.round(rk.y) * 17) | 1);
      for (let L = 0; L < 3; L++) {
        ctx.fillStyle = 'rgba(40,38,36,' + (0.1 + L * 0.06) + ')';
        ctx.beginPath(); ctx.arc(rk.x + 3, rk.y + 5, rk.r + 14 - L * 5, 0, 6.283); ctx.fill();
      }
      ctx.fillStyle = 'rgba(38,40,42,0.92)';
      ctx.beginPath(); smoothClosed(ctx, blobPts(rk.x, rk.y, rk.r * 1.02, rk.r * 0.95, rr, 0.1, 12)); ctx.fill();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  // ==========================================================================
  //  ICONS FOR THE TRAY
  // ==========================================================================

  // Draw a piece icon centred in a size x size square. Each piece is scaled so
  // its longest side fits, and the long ones are tilted so they read well.
  function drawIcon(ctx, type, size) {
    const ext = { bobber: 56, anti: 56, wall: 232, bar: 250, lens: 285, reeds: 125 }[type] || 100;
    const s = size * 0.86 / ext;
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.scale(s, s);
    if (type === 'wall') ctx.rotate(-0.3);
    if (type === 'lens') ctx.rotate(0.55);
    if (type === 'bar') ctx.rotate(-0.12);
    if (type === 'reeds') ctx.translate(0, 8);
    drawBody(ctx, type, { t: 0.6, px: 1 / s, icon: true });
    ctx.restore();
  }

  // ==========================================================================
  //  EXPORT
  // ==========================================================================

  window.Ink = {
    COLORS: COLORS,
    brush: brush,
    drawPiece: drawPiece,
    drawFixedSource: drawFixedSource,
    drawWall: drawWall,
    drawRock: drawRock,
    drawReeds: drawReeds,
    drawZone: drawZone,
    drawLotus: drawLotus,
    drawBoat: drawBoat,
    drawEnso: drawEnso,
    drawSeal: drawSeal,
    splat: splat,
    updateParticles: updateParticles,
    drawParticles: drawParticles,
    drawUnderwater: drawUnderwater,
    drawIcon: drawIcon
  };
})();
