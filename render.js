// ============================================================================
//  render.js: how Ripple is painted
// ============================================================================
//
//  WHAT THIS FILE IS
//  -----------------
//  This file does all the drawing of the water. It paints the paper, the pond,
//  the pebbles and fish seen through the water, and the waves themselves, in
//  the style of a Japanese woodblock print or an ink painting (sumi-e): calm
//  water is blank paper, and wave crests are drawn as thin ink lines, like the
//  carved lines of a woodblock print.
//
//  HOW IT FITS WITH THE OTHER FILES
//  --------------------------------
//    waves.js   the physics. It keeps the water height of every grid cell.
//    render.js  (this file) turns those heights into a picture.
//    index.html the game. Every frame it calls  R.draw(frame)  and hands us
//               the heights, plus a small canvas with the "underwater" picture
//               (pebbles, sand banks, koi) that somebody else paints.
//
//  We never change the water. We only look at it and paint.
//
//
//  A FEW WORDS YOU WILL SEE BELOW
//  ------------------------------
//  WebGL2      A way for a web page to talk to the graphics card (the GPU).
//              The GPU is a chip with thousands of tiny workers that are bad at
//              clever things but very good at doing the same simple thing for
//              every pixel of the screen at the same time.
//  shader      A short program that runs ON the GPU. We write it in a language
//              called GLSL (it looks like C). Ours is a "fragment shader".
//  fragment    Nearly the same thing as one pixel. The fragment shader is run
//              once for every pixel, and its job is: "tell me this pixel's
//              colour".
//  texture     A picture stored on the GPU, so the shader can look colours up
//              in it. We also (ab)use textures to carry plain lists of
//              numbers: the water heights go to the GPU as a texture, where
//              each "pixel" of the texture is one grid cell's height.
//  uniform     A single value (a number, a pair of numbers...) that we set from
//              JavaScript and that stays the same for every pixel in that frame,
//              for example "the time" or "how far the player has zoomed".
//
//  WHY ONE PASS? We draw one rectangle that covers the whole screen, and the
//  shader decides every pixel's colour on its own, using the paper texture, the
//  height texture and the underwater texture. No extra passes are needed.
//
//
//  THE PICTURE, FROM BOTTOM TO TOP
//  -------------------------------
//    1. Paper       warm washi paper with fibres and grain, over everything.
//    2. Pond wash   a pale indigo watercolour wash in a rectangle with a
//                   slightly ragged, brushed edge, darker near the edge where
//                   real watercolour pools, with speckles of pigment.
//    3. Underwater  the pebbles and koi, faint, and wobbling where waves pass
//                   (refraction: water bends light according to its slope).
//    4. Ink map     (optional) a darker wash where the water bobs a lot.
//    5. Ink waves   one flowing ink line along each wave ridge (found from the wave's
//                   phase and amplitude), troughs washed with indigo, and
//                   woodblock-style foam on the strongest crests.
//
//
//  THE API (what index.html calls)
//  -------------------------------
//    const R = RippleRender.create(canvas, { nogl: false });
//    R.kind        'webgl2', or '2d' (a plainer fallback)
//    R.resize(cssW, cssH, dpr)    set the canvas size
//    R.draw(frame)                paint one frame (see draw() for the contents)
//    R.quality     0.5 .. 1: the share of the screen's pixels we render at
//    R.lost        true if the graphics card dropped our context (see below)
//
//  Note: resize() also sets canvas.style.width/height in CSS pixels, so the
//  canvas fills the same area whatever its inner pixel size is.
// ============================================================================

(function (root) {
'use strict';

// ---- Colours (also written into the shader as numbers 0..1) ------------------
// #f2e8d5 washi paper, #7f9cc0 pale indigo wash, #27466b indigo ink,
// #1f1d1c the near-black ink of the strongest crests.
const PAPER_RGB = [0xf2, 0xe8, 0xd5];

// How high apart the contour lines are. Strong crests (height 2 to 4 next to a
// bobber) get many nested lines; below about 0.25 the water is blank paper.
const LINE_STEP = 0.35;   // only used by the 2D fallback now; the shader uses phase and amplitude instead


// =============================================================================
//  Paper
// =============================================================================
// Makes the washi paper picture once, at start-up, on a small 2D canvas. It is
// 512 x 512 and "tiles": the right edge matches the left edge and the bottom
// matches the top, so it can be repeated over any screen without visible seams.
// Both the shader and the 2D fallback use it.
function makePaper() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');

  // A tiny random-number maker with a fixed seed, so the paper looks the same
  // every time the game starts (Math.random would give a new paper each time).
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  // Base colour plus soft cloudy blotches and fine grain, pixel by pixel.
  // Sums of sine waves with whole-number repeat counts tile perfectly.
  const img = g.createImageData(S, S);
  const d = img.data;
  const TAU = Math.PI * 2;
  const ph = []; for (let i = 0; i < 8; i++) ph.push(rnd() * TAU);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S * TAU, v = y / S * TAU;
      // cloudiness: gentle large-scale light/dark patches (a few % only)
      const cloud = Math.sin(u * 2 + ph[0] + Math.sin(v * 3 + ph[1])) * 0.5
                  + Math.sin(v * 3 + ph[2] + Math.sin(u * 5 + ph[3])) * 0.35
                  + Math.sin((u * 7 + v * 5) + ph[4]) * 0.15;
      const grain = (rnd() - 0.5);          // per-pixel speckle, -0.5 .. 0.5
      const k = cloud * 3.2 + grain * 7;    // total brightness change, in 0..255 units
      const i = (y * S + x) * 4;
      d[i]     = PAPER_RGB[0] + k;
      d[i + 1] = PAPER_RGB[1] + k * 0.95;
      d[i + 2] = PAPER_RGB[2] + k * 0.85;
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);

  // Fibres: lots of short, thin, slightly curved hairs, some pale and some
  // brownish, like the long fibres you see in handmade washi.
  // Each is drawn 9 times (shifted by -S, 0, +S in x and y) so a hair that
  // runs off one edge comes back in on the opposite edge.
  g.lineCap = 'round';
  for (let n = 0; n < 420; n++) {
    const x = rnd() * S, y = rnd() * S;
    const len = 6 + rnd() * 22, a = rnd() * TAU, bend = (rnd() - 0.5) * 1.2;
    const dark = rnd() < 0.45;
    g.strokeStyle = dark ? 'rgba(140,112,78,' + (0.05 + rnd() * 0.07) + ')'
                         : 'rgba(255,252,240,' + (0.22 + rnd() * 0.25) + ')';
    g.lineWidth = 0.5 + rnd() * 0.8;
    const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
    const cx = (x + x2) / 2 + Math.cos(a + 1.57) * len * bend;
    const cy = (y + y2) / 2 + Math.sin(a + 1.57) * len * bend;
    for (let ox = -S; ox <= S; ox += S) {
      for (let oy = -S; oy <= S; oy += S) {
        g.beginPath();
        g.moveTo(x + ox, y + oy);
        g.quadraticCurveTo(cx + ox, cy + oy, x2 + ox, y2 + oy);
        g.stroke();
      }
    }
  }
  return c;
}


// =============================================================================
//  The shaders (the programs that run on the graphics card)
// =============================================================================

// The vertex shader. Its only job is to cover the whole screen with one big
// triangle (bigger than the screen; the parts outside are simply cut off).
// gl_VertexID is 0, 1 or 2 for the three corners, so we need no data at all.
const VERT = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);   // (0,0) (2,0) (0,2)
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// The fragment shader: runs once per pixel and decides its colour. Read it
// from top to bottom: first small helper tools, then main(), which paints the
// picture layer by layer.
const FRAG = `#version 300 es
precision highp float;

// ---- Values handed over from JavaScript (uniforms) ----
uniform vec2  uRes;        // size of the canvas in real pixels
uniform float uCssPerPx;   // how many CSS pixels one real pixel is (about 0.5..1)
uniform vec3  uView;       // x = scale (pixels per world unit), yz = ox, oy (where world (0,0) is, in CSS pixels)
uniform float uT;          // time in seconds
uniform float uMapAmt;     // 0..1: how much of the Ink map to show
uniform float uHasMap;     // 1 if a map texture exists
uniform float uHasUnder;   // 1 if the underwater picture exists
uniform vec2  uArea;       // half size of the pond in world units (600, 400)
uniform vec4  uGrid;       // X0, Y0, H (cell width), unused
uniform vec2  uGridSize;   // W, HH: the size of the height texture in texels

uniform sampler2D uPaper;  // the paper picture (tiles)
uniform sampler2D uHeight; // the water heights; one texel per grid cell
uniform sampler2D uPrev;   // the same heights one step (1/120 s) earlier: gives the wave's phase
uniform sampler2D uMapTex; // the "Ink map": running mean of height squared
uniform sampler2D uUnder;  // pebbles, sand banks and koi

out vec4 outColor;

// ---------------------------------------------------------------------------
// Noise: smooth random-looking numbers that change gradually from place to
// place. We use it for wobbly edges, speckles and hand-drawn unevenness.
// ---------------------------------------------------------------------------

// hash(): turns a position into a random-looking number between 0 and 1. The same
// position always gives the same number. (No sin() in it, which is slower and
// can look different on different graphics cards.)
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// noise(): "value noise". Gives a random number at every whole-number grid
// point (using hash) and blends smoothly between them. Result is 0..1.
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);                 // smooth ease-in/out of the blend
  return mix(mix(hash(i),               hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)),  hash(i + vec2(1, 1)), f.x), f.y);
}

// fbm(): "fractal" noise: big slow blotches, plus smaller ones, plus smaller
// still, added together. It looks more natural, like clouds or ink in water.
float fbm(vec2 p) {
  return 0.55 * noise(p) + 0.30 * noise(p * 2.03 + 7.1) + 0.15 * noise(p * 4.1 + 3.7);
}

// ---------------------------------------------------------------------------
// Reading the water height at a place given in world units.
// The texture has one texel per grid cell (plus the frame of zeros). The
// formula matches waves.js: the cell centre (i,j) is at world X0+(i+0.5)*H,
// which is texel (i+1). Because the texture uses LINEAR filtering, the graphics
// card blends the four nearest cells for us, so the height is smooth.
// ---------------------------------------------------------------------------
vec2 gridUV(vec2 w) {
  return ((w - uGrid.xy) / uGrid.z + 1.0) / uGridSize;
}
float heightAt(vec2 w)  { return texture(uHeight, gridUV(w)).r; }

void main() {
  // ---- Where am I? --------------------------------------------------------
  // gl_FragCoord is this pixel's position in real pixels, with y going UP.
  // Convert to CSS pixels (y down), then to world units using the view.
  vec2 css = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) * uCssPerPx;
  vec2 w   = (css - uView.yz) / uView.x;           // world position of this pixel
  float worldPerPx = uCssPerPx / uView.x;          // how big one pixel is, in world units

  // ---- 1. Paper -----------------------------------------------------------
  // One tile of the paper picture is 400 CSS pixels wide. The paper is fixed to
  // the screen (not the pond), like a real sheet under the painting.
  vec3 paper = texture(uPaper, css / 400.0).rgb;
  vec3 col = paper;

  // ---- 2. The pond's outline: a slightly irregular, brushed rectangle -------
  // d is the "distance to the pond's edge" in world units: negative inside,
  // positive outside. For a rectangle, it is how far past the nearest side we are.
  vec2 q = abs(w) - uArea;
  float d = max(q.x, q.y);
  // Make the edge wobble: big slow bends plus small quick jitter, like a brush
  // that was not held perfectly straight. Rubbing the distance by up to a few
  // units moves the outline in and out.
  d += (fbm(w * 0.025) - 0.5) * 16.0 + (noise(w * 0.30) - 0.5) * 3.5;
  // 1 inside the pond, 0 outside, with a soft 1-pixel edge for anti-aliasing.
  float inside = 1.0 - smoothstep(-worldPerPx, worldPerPx, d);

  // Everything below only matters inside the pond, so skip it all outside.
  // (On a phone this saves a lot of work: the margins are cheap pixels.)
  if (inside <= 0.0) { outColor = vec4(col, 1.0); return; }

  // ---- 3. The wave slope and the wobble ------------------------------------
  // Hand-drawn wobble: shift where we look up the water by a few units using
  // slow noise (changing very slowly with time), so the ink lines come out a
  // bit uneven, as if carved by hand, instead of ruler-straight.
  vec2 wob = (vec2(noise(w * 0.014 + uT * 0.02), noise(w * 0.014 + 9.7 - uT * 0.02)) - 0.5) * 9.0;
  vec2 wp = w + wob;

  float h  = heightAt(wp);
  // Slope: compare the height just right/left and just below/above. A steep
  // slope tilts the water surface and bends the light, which is what makes
  // things on the bottom shimmer.
  float e = 5.0;
  float sx = heightAt(wp + vec2(e, 0.0)) - heightAt(wp - vec2(e, 0.0));
  float sy = heightAt(wp + vec2(0.0, e)) - heightAt(wp - vec2(0.0, e));
  vec2 slope = vec2(sx, sy);

  // ---- 3b. Underwater, seen through the water --------------------------------
  // The underwater canvas covers exactly the pond, so its coordinates run 0..1
  // across it. We nudge the lookup by the slope: that is refraction. Where the
  // water is calm the picture sits still; as waves pass it swims.
  vec3 pond = paper;
  if (uHasUnder > 0.5) {
    vec2 uv = (w + slope * 7.0 + uArea) / (2.0 * uArea);
    vec4 u = texture(uUnder, clamp(uv, 0.0, 1.0));
    // The sandy floor must not make the pond look like sand. So we tint it
    // towards indigo: we keep its light and dark (its "luminance", which is
    // what makes pebbles and koi stand out) and paint that in blue, keeping
    // only a little of the original colour so the koi stay a touch warm.
    float lum = dot(u.rgb, vec3(0.30, 0.59, 0.11));
    vec3 blue = vec3(0.40, 0.55, 0.76) * (0.35 + 1.0 * lum);
    vec3 tinted = mix(blue, u.rgb * 0.85, 0.25);
    pond = mix(paper, tinted, u.a * 0.8);
  }

  // ---- 3c. The watercolour wash, laid OVER the underwater picture -------------
  // Like a real glaze: the picture below stays visible but is veiled in blue.
  // Real watercolour dries darker at its border, because pigment flows toward
  // the edge as the puddle shrinks. exp(d / 9.0) is 1 right at the edge and
  // falls off quickly going inwards (d is negative inside).
  float pool = exp(d / 9.0) * (0.55 + 0.9 * noise(w * 0.07));
  // Strength of the wash: a clear base, patchy from place to place, more at the edge.
  float wash = 0.36 + 0.14 * (fbm(w * 0.012 + 11.0) - 0.5) + 0.34 * pool;
  // Pigment granulation: tiny dry speckles where pigment settled in the paper's
  // hollows. We use CSS-pixel coordinates so the speckle stays the same size
  // whatever the zoom.
  float grain = noise(css * 0.9) * 0.6 + noise(css * 2.3 + 5.0) * 0.4;
  wash += (grain - 0.5) * 0.14;
  wash = clamp(wash, 0.0, 0.88);
  vec3 indigoWash = vec3(0.43, 0.58, 0.77);                     // a little deeper than #7f9cc0
  pond = mix(pond, indigoWash * (0.6 + 0.4 * paper), wash);

  // ---- 4. Ink map (optional) ------------------------------------------------
  // The map holds the average of height squared, which is about amp^2 / 2, so
  // sqrt(2 * map) is roughly how much each spot bobs. We darken the wash in
  // proportion: busy places dark, calm lanes stay pale.
  if (uMapAmt > 0.001 && uHasMap > 0.5) {
    float amp = sqrt(max(2.0 * texture(uMapTex, gridUV(w)).r, 0.0));
    float tone = smoothstep(0.08, 2.2, amp);
    tone = pow(tone, 0.8);
    vec3 deep = vec3(0.14, 0.27, 0.45);
    pond = mix(pond, mix(pond, deep, 0.88), uMapAmt * tone * 0.62);
  }

  // ---- 5a. Troughs: a soft indigo wash --------------------------------------
  // Where the water is below normal (h < 0) we lay a thin wash whose strength
  // grows the deeper the trough is. A little noise makes it look brushed.
  float trough = smoothstep(0.25, 1.8, -h);
  pond = mix(pond, vec3(0.30, 0.44, 0.64), trough * (0.14 + 0.16 * grain));

  // ---- 5b. Crests: ONE flowing ink line along each ridge ---------------------
  // THE PHASE / AMPLITUDE TRICK (in simple words)
  // Every spot of water goes up and down in a steady beat, like a swing. If
  // we know (a) where the spot is now and (b) where it was a moment ago, we
  // can tell two things about its swing:
  //    * how big the swing is (the "amplitude", A), and
  //    * where in the swing it is right now (the "phase", theta): at the very
  //      top (a crest) theta = 0, at the very bottom (a trough) theta = pi.
  // The maths: a steady swing is  height = A * cos(theta). One step later,
  // theta has grown a little, so the difference between "now" and "a moment
  // ago" tells us the swing's speed, q (which is like A * sin(theta)). Then
  //    A     = sqrt(height^2 + q^2)       (Pythagoras: cos and sin together)
  //    theta = atan2(-q, height)          (the angle that has that cos and sin)
  // A crest line is drawn where theta is close to 0. Since a wave's crest runs
  // along a ridge, that gives ONE line per ridge, instead of a loop for every
  // height level. The line gets wider and darker as A grows, and vanishes
  // where A is tiny (calm water stays blank paper).
  float hPrev = texture(uPrev, gridUV(wp)).r;      // height one step (1/120 s) ago
  // q: (now - before) / (2 sin(omega*dt/2)), omega*dt = 2*pi/36, so the
  // constant is 2*sin(pi/36) = 0.1743.
  float qv = (h - hPrev) / 0.1743;
  float A = sqrt(h * h + qv * qv);
  float theta = atan(-qv, h);                      // -pi .. pi
  float sA = smoothstep(0.15, 1.0, A);             // 0 in calm water, 1 for a clear wave

  // How fast does the phase change as you walk across the water? On open
  // water, along a travelling wave, it grows by k = 2*pi/78 per world unit
  // (one whole swing per wavelength). But where two waves run into each other
  // head-on they make a "standing wave": a whole patch rises and falls
  // together, so the phase is nearly the same all across the patch. A crest
  // line there would flash as one big ink blob each time the patch peaks. So
  // we measure the real rate here, size the line with it, and fade the line
  // out where the phase hardly changes ("moving" goes to 0).
  // The maths: theta = atan2(-q, h), so a small change in theta is
  //   (q * change in h  -  h * change in q) / (h^2 + q^2).
  // The change in h we have already (slope); the change in q needs the
  // previous heights on either side too.
  float k = 0.0805;                                // 2 pi / 78
  float psx = texture(uPrev, gridUV(wp + vec2(e, 0.0))).r - texture(uPrev, gridUV(wp - vec2(e, 0.0))).r;
  float psy = texture(uPrev, gridUV(wp + vec2(0.0, e))).r - texture(uPrev, gridUV(wp - vec2(0.0, e))).r;
  vec2 dh = slope / (2.0 * e);                                   // height change per world unit
  vec2 dq = (slope - vec2(psx, psy)) / (2.0 * e * 0.1743);       // q change per world unit
  float gradTheta = length(qv * dh - h * dq) / max(A * A, 1e-4); // phase change per world unit
  float kHere = min(gradTheta, 3.0 * k);           // capped: near a calm point it can be huge
  float moving = smoothstep(0.3 * k, 0.65 * k, gradTheta);   // 0 in a standing patch, 1 for a travelling wave

  // Turning a width in pixels into a width in phase: one pixel is worldPerPx
  // world units, so it is worldPerPx * kHere of phase. Working in phase, we
  // avoid the jump at +-pi that makes fwidth() misbehave.
  float phasePerPx = worldPerPx * kHere;
  // Half the line's width in CSS pixels: a hair at A = 0.15, bolder as A grows.
  float lineW = (0.35 + 1.5 * sA + 0.5 * smoothstep(1.2, 3.0, A))
              * (0.85 + 0.3 * noise(w * 0.05 + 2.0));    // hand-drawn thickness variation
  float hw = lineW * phasePerPx / uCssPerPx;       // half width in phase (uCssPerPx converts CSS px to real px)
  float aa = 0.7 * phasePerPx;                     // soft anti-aliased edge, under 1 pixel
  float line = (1.0 - smoothstep(hw - aa, hw + aa, abs(theta))) * sA;

  // Strong waves (A > 1.2) get a second, finer line on each side, like the
  // parallel strokes of a woodblock wave. The offset is a phase of 0.9
  // (about 11 world units).
  float fine = smoothstep(1.2, 2.0, A);
  float hwF = 0.4 * phasePerPx / uCssPerPx;
  float lineF = (1.0 - smoothstep(hwF - aa, hwF + aa, abs(abs(theta) - 0.95))) * fine * step(abs(theta), 1.6);
  // And a very faint line along the trough (theta = pi), only for clear waves.
  float lineT = (1.0 - smoothstep(hwF - aa, hwF + aa, abs(abs(theta) - 3.14159))) * sA * 0.22;

  // Ink colour: indigo for gentle waves, turning towards near-black for the
  // strongest. The darkness varies a little from place to place so no two
  // lines look printed by a machine.
  vec3 ink = mix(vec3(0.153, 0.275, 0.420),     // #27466b
                 vec3(0.122, 0.114, 0.110),     // #1f1d1c
                 smoothstep(1.0, 3.6, A));
  float inkAmt = (line * (0.55 + 0.4 * sA) + lineF * 0.55 + lineT) * (0.82 + 0.3 * noise(w * 0.06 + 3.0));
  inkAmt *= moving;                                // no flashing blobs in standing patches

  // ---- 5c. Foam on the strongest crests --------------------------------------
  // Woodblock prints draw white claws of foam on big waves. We fake it: where
  // the amplitude is very high (A > 2.2) and we are near the crest line, a
  // thresholded noise picks out little blobs, and in those blobs the ink is
  // replaced by paper colour. First a faint ink fill along the crest so the
  // paper blobs show up against something.
  float strong = smoothstep(2.2, 3.2, A) * (1.0 - smoothstep(0.35, 0.9, abs(theta))) * moving;
  float foamNoise = 0.7 * noise(w * vec2(0.28, 0.28) + uT * 0.1) + 0.3 * noise(w * 0.8 - 4.0);
  float foam = smoothstep(0.52, 0.58, foamNoise) * strong;
  float fill = strong * 0.30 * (1.0 - foam);
  pond = mix(pond, ink, fill);
  inkAmt *= (1.0 - 0.95 * foam);
  pond = mix(pond, ink, clamp(inkAmt, 0.0, 1.0));

  // ---- 6. Put the pond on the paper ------------------------------------------
  col = mix(col, pond, inside);
  outColor = vec4(col, 1.0);
}`;


// =============================================================================
//  The WebGL2 renderer
// =============================================================================
function createGL(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false,
                                           stencil: false, powerPreference: 'default' });
  if (!gl) return null;
  // We store the heights as 16-bit floats and fetch them with smooth filtering.
  // WebGL2 always allows smooth filtering of R16F, so no extension is needed.

  // Compiles one shader and complains loudly (in the console) if the graphics
  // card does not understand it. That log is the first place to look if the
  // pond ever shows up blank.
  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.error('Ripple shader failed to compile:\n' + gl.getShaderInfoLog(s));
      return null;
    }
    return s;
  }
  const vs = compile(gl.VERTEX_SHADER, VERT), fs = compile(gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, vs); gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.error('Ripple shader failed to link:\n' + gl.getProgramInfoLog(prog));
    return null;
  }
  gl.useProgram(prog);

  // Find where each uniform lives, once, so we can set them quickly every frame.
  const U = {};
  for (const name of ['uRes', 'uCssPerPx', 'uView', 'uT', 'uMapAmt', 'uHasMap', 'uHasUnder', 'uArea',
                      'uGrid', 'uGridSize', 'uPaper', 'uHeight', 'uPrev', 'uMapTex', 'uUnder'])
    U[name] = gl.getUniformLocation(prog, name);

  // Makes an empty texture with the given smoothing and edge behaviour.
  function makeTex(unit, wrap) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return t;
  }

  // Texture unit 0: paper (uploaded once, repeats). Mipmaps keep it from
  // shimmering when it is shown smaller than its real size.
  const paperTex = makeTex(0, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, makePaper());
  gl.generateMipmap(gl.TEXTURE_2D);

  // Texture units 1 and 2: the heights and the map (replaced every frame).
  const heightTex = makeTex(1, gl.CLAMP_TO_EDGE);
  const mapTex = makeTex(2, gl.CLAMP_TO_EDGE);
  // Texture unit 3: the underwater picture.
  const underTex = makeTex(3, gl.CLAMP_TO_EDGE);
  // Texture unit 4: the heights one step ago (for the wave phase, see the shader).
  const prevTex = makeTex(4, gl.CLAMP_TO_EDGE);

  gl.uniform1i(U.uPaper, 0); gl.uniform1i(U.uHeight, 1);
  gl.uniform1i(U.uMapTex, 2); gl.uniform1i(U.uUnder, 3); gl.uniform1i(U.uPrev, 4);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);   // rows of our float data are tightly packed

  return { gl, U, heightTex, mapTex, underTex, prevTex, gridW: 0, gridH: 0, underW: 0, underH: 0, mapAlloc: false };
}

// Sends a Float32Array of heights to the GPU as an R16F texture. The first time
// (or if the size changes) we create the storage with texImage2D; after that we
// only overwrite the contents with texSubImage2D, which is cheaper.
function uploadFloats(G, unit, tex, data, w, h, key) {
  const gl = G.gl;
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  if (G[key] !== w * 65536 + h) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, w, h, 0, gl.RED, gl.FLOAT, data);
    G[key] = w * 65536 + h;
  } else {
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RED, gl.FLOAT, data);
  }
}


// =============================================================================
//  The 2D fallback (plain Canvas 2D, no graphics-card programs)
// =============================================================================
// Used when WebGL2 is missing or the context was lost. It is simpler: paper
// colour, a pale indigo pond, the underwater picture, and the waves as a small
// image (one pixel per grid cell) stretched over the pond. The same height
// thresholds are used, so calm water is still blank paper.
function create2D(canvas) {
  const ctx = canvas.getContext('2d');
  const paper = makePaper();
  let pattern = null, patternCtx = null;
  let wave = null, waveCtx = null, waveImg = null;   // the small wave picture
  let cssW = 1, cssH = 1, dpr = 1;

  function resize(w, h, r) {
    cssW = w; cssH = h; dpr = r;
    canvas.width = Math.max(1, Math.round(w * r));
    canvas.height = Math.max(1, Math.round(h * r));
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    pattern = null;            // the drawing context was reset, so make the pattern again
  }

  // Draws one frame.
  function draw(f) {
    const v = f.view, g = f.grid, A = f.area;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!pattern || patternCtx !== ctx) { pattern = ctx.createPattern(paper, 'repeat'); patternCtx = ctx; }
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, cssW, cssH);

    // The pond, in screen coordinates.
    const px = v.ox - A.x * v.scale, py = v.oy - A.y * v.scale;
    const pw = 2 * A.x * v.scale, ph = 2 * A.y * v.scale;
    // Slightly wobbly outline: each side is a few straight bits with small offsets.
    ctx.beginPath();
    const wob = (i) => Math.sin(i * 12.9898) * 2.5 + Math.sin(i * 4.1) * 1.5;
    const pts = [];
    const N = 24;
    for (let i = 0; i <= N; i++) pts.push([px + pw * i / N, py + wob(i)]);
    for (let i = 1; i <= N; i++) pts.push([px + pw + wob(i + 30), py + ph * i / N]);
    for (let i = 1; i <= N; i++) pts.push([px + pw - pw * i / N, py + ph + wob(i + 60)]);
    for (let i = 1; i < N; i++) pts.push([px + wob(i + 90), py + ph - ph * i / N]);
    pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
    ctx.closePath();
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(80,110,160,0.22)'; ctx.stroke();

    ctx.save();
    ctx.clip();   // from here on, only paint inside the pond's outline

    // Underwater picture, faint, then the indigo wash over it, like a glaze
    // (the same order as the WebGL picture, so the pond reads as blue water
    // and not as grey sand).
    if (f.under && f.under.width) {
      ctx.globalAlpha = 0.36;
      ctx.drawImage(f.under, px, py, pw, ph);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = 'rgba(110,148,196,0.45)';
    ctx.fillRect(px - 10, py - 10, pw + 20, ph + 20);

    // Waves: one pixel per cell, over the visible part of the grid only.
    const i0 = Math.round((-A.x - g.X0) / g.H), i1 = Math.round((A.x - g.X0) / g.H);
    const j0 = Math.round((-A.y - g.Y0) / g.H), j1 = Math.round((A.y - g.Y0) / g.H);
    const nw = i1 - i0, nh = j1 - j0;
    if (!wave || wave.width !== nw || wave.height !== nh) {
      wave = document.createElement('canvas'); wave.width = nw; wave.height = nh;
      waveCtx = wave.getContext('2d'); waveImg = waveCtx.createImageData(nw, nh);
    }
    const d = waveImg.data, u = f.u, map = f.mapView ? f.map : null;
    for (let j = 0; j < nh; j++) {
      for (let i = 0; i < nw; i++) {
        const idx = (j + j0 + 1) * g.W + (i + i0 + 1);
        const h = u[idx], o = (j * nw + i) * 4;
        let r = 0, gg = 0, b = 0, a = 0;
        // Map: darker indigo where the water bobs a lot.
        if (map) {
          const amp = Math.sqrt(Math.max(2 * map[idx], 0));
          const t = Math.min(1, amp / 2.2);
          r = 36; gg = 68; b = 112; a = t * 0.5;
        }
        if (h > 0.25) {
          // Crests: instead of thin contour lines (which break into dots when
          // a tiny image is stretched) we shade the crest softly: the higher,
          // the darker. Same threshold as the shader: below 0.25 stays blank.
          const t = Math.min(1, (h - 0.25) / 1.6);
          const strong = Math.min(1, h / 3.6);
          r = 39 - strong * 8; gg = 70 - strong * 41; b = 107 - strong * 79;
          a = Math.max(a, 0.18 + t * 0.62);
        } else if (h < -0.12) {
          // Troughs: a soft indigo wash.
          const t = Math.min(1, (-h - 0.12) / 1.4);
          r = 77; gg = 112; b = 163; a = Math.max(a, t * 0.3);
        }
        d[o] = r; d[o + 1] = gg; d[o + 2] = b; d[o + 3] = a * 255;
      }
    }
    waveCtx.putImageData(waveImg, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(wave, px, py, pw, ph);
    ctx.restore();
  }

  return { kind: '2d', resize, draw };
}


// =============================================================================
//  create(): the one function the game calls
// =============================================================================
function create(canvas, options) {
  options = options || {};

  // The object the game gets back.
  const R = { kind: '2d', quality: 1, lost: false, resize: null, draw: null };

  const G = options.nogl ? null : createGL(canvas);
  if (!G) {
    // No WebGL2 (or the shader failed): use the plain version.
    const r2 = create2D(canvas);
    R.kind = '2d'; R.resize = r2.resize; R.draw = r2.draw;
    return R;
  }

  const gl = G.gl, U = G.U;
  R.kind = 'webgl2';

  // WebGL contexts can be taken away by the browser or the system (for example
  // when the graphics driver resets, or the phone has too little memory). When
  // that happens we cannot draw any more, so we say so with R.lost = true; the
  // game then builds a new renderer with { nogl: true }.
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); R.lost = true; });

  let cssW = 1, cssH = 1, dpr = 1, applied = 0;
  let mapAmt = 0;                // eases towards 0 or 1, so the Ink map fades in and out
  let lastDraw = 0, avgMs = 16, slowCount = 0;

  // Sets the canvas's real pixel size: CSS size * device pixel ratio * quality.
  // The browser stretches it back up to the CSS size, so a lower quality means
  // a softer picture but far fewer pixels for the shader to paint.
  function applySize() {
    const s = dpr * R.quality;
    canvas.width = Math.max(1, Math.round(cssW * s));
    canvas.height = Math.max(1, Math.round(cssH * s));
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    applied = R.quality;
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  R.resize = function (w, h, r) { cssW = w; cssH = h; dpr = r || 1; applySize(); };

  // Automatic quality: if frames keep arriving slower than about 22 ms (under
  // 45 per second) we paint fewer pixels, in steps of 0.1 down to 0.5. We
  // measure the time between two draw() calls.
  // Frames can also be slow for reasons that aren't ours (another busy tab, a
  // laptop saving battery), so after 10 calm seconds of fast frames we try one
  // step higher again. If that step turns out slow too, we remember it as a
  // "ceiling" and never try it again, so the quality doesn't flip back and forth.
  let fastCount = 0, ceiling = 1, raisedTo = 0;
  function watchSpeed() {
    const now = performance.now();
    const dt = now - lastDraw;
    lastDraw = now;
    if (dt > 120) { slowCount = 0; fastCount = 0; return; }   // a pause (hidden tab, level change): ignore
    avgMs = avgMs * 0.92 + dt * 0.08;              // smoothed average of the frame time
    if (avgMs > 22) { slowCount++; fastCount = 0; } else { slowCount = 0; if (avgMs < 17.5) fastCount++; }
    if (slowCount > 40 && R.quality > 0.5) {
      if (raisedTo === R.quality) ceiling = Math.round((R.quality - 0.1) * 10) / 10;   // that step was too much
      R.quality = Math.max(0.5, Math.round((R.quality - 0.1) * 10) / 10);
      slowCount = 0; avgMs = 16;
    } else if (fastCount > 600 && R.quality < ceiling) {
      R.quality = Math.min(ceiling, Math.round((R.quality + 0.1) * 10) / 10);
      raisedTo = R.quality;
      fastCount = 0;
    }
  }

  // Paints one frame. f is described in the notes at the top of this file;
  // here is what we use from it: f.view, f.t, f.u, f.grid, f.map, f.mapView,
  // f.under, f.area.
  R.draw = function (f) {
    if (R.lost || gl.isContextLost()) { R.lost = true; return; }
    watchSpeed();
    if (R.quality !== applied) applySize();

    const g = f.grid, v = f.view;

    // Send this frame's heights (and the map, if wanted) to the GPU.
    uploadFloats(G, 1, G.heightTex, f.u, g.W, g.HH, 'gridKey');
    // Heights one step earlier (if the game gives them; otherwise reuse u, which just
    // means every wave is treated as if it were at the top of its swing).
    uploadFloats(G, 4, G.prevTex, f.prev || f.u, g.W, g.HH, 'prevKey');
    const wantMap = !!(f.mapView && f.map);
    mapAmt += ((wantMap ? 1 : 0) - mapAmt) * 0.15;       // ease so the map fades gently
    if (wantMap) uploadFloats(G, 2, G.mapTex, f.map, g.W, g.HH, 'mapKey');

    // The underwater picture changes every frame (the koi swim).
    let hasUnder = 0;
    if (f.under && f.under.width > 0 && f.under.height > 0) {
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, G.underTex);
      if (G.underW !== f.under.width || G.underH !== f.under.height) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, f.under);
        G.underW = f.under.width; G.underH = f.under.height;
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, f.under);
      }
      hasUnder = 1;
    }

    // Set this frame's uniforms and paint the screen with one big triangle.
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform1f(U.uCssPerPx, cssW / canvas.width);
    gl.uniform3f(U.uView, v.scale, v.ox, v.oy);
    gl.uniform1f(U.uT, f.t || 0);
    gl.uniform1f(U.uMapAmt, mapAmt);
    gl.uniform1f(U.uHasMap, (f.map && mapAmt > 0.001) ? 1 : 0);
    gl.uniform1f(U.uHasUnder, hasUnder);
    gl.uniform2f(U.uArea, f.area.x, f.area.y);
    gl.uniform4f(U.uGrid, g.X0, g.Y0, g.H, 0);
    gl.uniform2f(U.uGridSize, g.W, g.HH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  return R;
}

root.RippleRender = { create };
})(typeof globalThis !== 'undefined' ? globalThis : this);
