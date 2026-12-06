// ============================================================================
//  sound.js: all the sounds of Ripple, made from scratch (no sound files)
// ============================================================================
//
//  WHAT THIS FILE IS
//  -----------------
//  Every sound in the game is built here, in code, with the browser's "Web
//  Audio" tools. There are no .mp3 or .wav files to download. The game
//  (index.html) only needs to say things like Sound.play('drop') and this file
//  works out how to make the noise.
//
//  The public API (what the rest of the game may use) lives on `window.Sound`:
//
//      Sound.wake()            start or resume the audio (call on first tap)
//      Sound.muted             true/false, remembered between visits
//      Sound.play(name, opts)  play one sound, e.g. Sound.play('bloom', {note: 3})
//      Sound.setWater(x)       x from 0 (calm) to 1 (wavy): the ambient water
//
//
//  WEB AUDIO BASICS (a short tour)
//  -------------------------------
//  * AudioContext: the "mixing desk" of the browser. Everything that makes or
//    changes sound is plugged into it, and it has a clock (ctx.currentTime, in
//    seconds) that we use to schedule sounds precisely.
//
//  * Nodes and wires: sound flows through little building blocks ("nodes")
//    that we connect with wires, like guitar pedals:
//
//        oscillator --> filter --> gain --> compressor --> speakers
//
//  * Oscillator: a node that makes a steady pure tone. A "sine" is the
//    smoothest, softest tone. Its frequency (in Hz) is its pitch: 440 Hz is
//    the note A above middle C. We can also slide the pitch over time, which
//    is how a water "bloop" gets its falling "bwoop" sound.
//
//  * Gain node: a volume knob. 1 = unchanged, 0.5 = half as loud, 0 = silent.
//
//  * Filter: lets some pitches through and not others. A "lowpass" filter
//    removes the high, hissy, bright parts and leaves the low, soft parts.
//    A "bandpass" filter keeps only a narrow band of pitches (good for
//    making a wooden "tok", which has one dominant pitch).
//
//  * Noise: random static, like a radio between stations. On its own it hisses,
//    but through a lowpass filter it sounds like water, wind or a soft splash.
//
//  * Envelope ("attack and decay"): the shape of a sound's volume over time.
//    A plucked string starts loud at once (a very short "attack") and then
//    fades away (the "decay"). We make this by setting the gain node's value
//    and ramping it down. Important detail: an *exponential* ramp can never
//    reach exactly 0 (it multiplies the volume by the same fraction each
//    moment, and you can never multiply your way to zero), so we ramp to a
//    tiny number like 0.0001 and then stop the sound.
//
//  * Compressor: an automatic volume-control that turns down anything too
//    loud. We put one at the very end so that many sounds at once can never
//    crackle or clip (clipping = the harsh distortion when the signal is
//    louder than the speakers can take).
//
//
//  WHY SOUND ONLY STARTS AFTER THE FIRST TAP
//  -----------------------------------------
//  Browsers refuse to play sound until the person has touched the page (a tap,
//  click or key press). This stops websites blasting noise at you the moment
//  they open. So the AudioContext is created (or "resumed" if the browser
//  parked it) inside Sound.wake(), which index.html calls on the first
//  pointerdown or keydown. Before that, Sound.play() quietly does nothing.
//
//
//  SAFETY
//  ------
//  Audio is a "nice to have". If anything goes wrong (an old browser, no sound
//  card, running in Node for testing) every function catches the error and
//  carries on, so the game itself can never break because of sound.
//
//
//  THE SOUNDS, IN ONE LINE EACH
//  ----------------------------
//    pick    a short, soft wooden tick (filtered noise click + tiny high tone)
//    drop    a water "plink": a sine whose pitch falls fast, plus a soft splash
//    remove  the drop played backwards-ish: pitch rises, then a little fade
//    turn    a very soft, tiny tick while rotating a piece
//    deny    a muted, low wooden knock (low sine + dull noise thud)
//    bloom   a koto-like plucked string (Karplus-Strong, explained below)
//    wilt    a quieter, lower, slightly out-of-tune pluck
//    rock    a low creak: a slow-bending low tone plus a knock
//    stamp   the hanko seal landing: wooden "tok" + low thump
//    win     a gentle rising koto arpeggio of five notes
//    click   a tiny soft UI tick
//
// ============================================================================

(function () {
  'use strict';

  // --------------------------------------------------------------------------
  //  Settings and shared state
  // --------------------------------------------------------------------------

  var MUTE_KEY = 'ripple-mute';   // where we remember "muted" in the browser

  var ctx = null;          // the AudioContext (made in wake())
  var master = null;       // overall volume knob (also the mute switch)
  var noiseBuf = null;     // 2 seconds of random static, made once and reused
  var amb = null;          // the ambient water pieces (see startAmbience)
  var muted = false;       // is the sound switched off?
  var lastPlay = {};       // when each sound name last played (for rate limits)
  var ksCache = {};        // finished plucked-string recordings, by pitch
  var waterTarget = 0;     // the latest value given to setWater
  var lastWaterSet = -1;   // the last value we actually sent to the nodes
  var nextDrop = 0;        // when the next tiny ambient droplet may happen

  try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch (e) {}

  // The pentatonic scale. A pentatonic scale has only five notes per octave,
  // so any notes you mix sound pleasant together (no clashes). This is the
  // Japanese "hirajoshi" scale, given as steps up from A3 (220 Hz) in
  // semitones (the smallest steps on a piano). Eight notes, A3 up to C5:
  //     A3  B3  C4  E4  F4  A4  B4  C5
  var SCALE = [0, 2, 3, 7, 8, 12, 14, 15];
  var BASE_HZ = 220;

  // Turn a scale index (0..7) into a pitch in Hz. Each semitone up multiplies
  // the frequency by 2^(1/12).
  function noteHz(i) {
    i = Math.max(0, Math.min(SCALE.length - 1, Math.round(i) || 0));
    return BASE_HZ * Math.pow(2, SCALE[i] / 12);
  }

  // The shortest allowed time (in seconds) between two plays of the same
  // sound. This stops rapid calls piling up into a noisy mess.
  var GAP = {
    pick: 0.06, drop: 0.06, remove: 0.06, turn: 0.08, deny: 0.15,
    bloom: 0.05, wilt: 0.08, rock: 0.15, stamp: 0.2, win: 0.5, click: 0.04
  };

  // --------------------------------------------------------------------------
  //  Setting up the audio graph
  // --------------------------------------------------------------------------

  // Make the chain every sound ends up in:
  //     sounds --> master gain --> compressor --> speakers
  // The master gain is a gentle overall volume (and the mute switch). The
  // compressor squashes any sudden loud peaks.
  function build() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();

    var comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;  // start turning down above this level (dB)
    comp.knee.value = 24;        // a soft, gradual start rather than a sharp one
    comp.ratio.value = 6;        // how firmly loud parts are pushed down
    comp.attack.value = 0.005;
    comp.release.value = 0.25;
    comp.connect(ctx.destination);

    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.8;
    master.connect(comp);

    // One shared recording of random static. White noise = every pitch at
    // random; we filter it differently for each sound.
    var len = ctx.sampleRate * 2;
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = noiseBuf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    startAmbience();
  }

  // Create or resume the audio. Safe to call over and over. Call it from a
  // real user action (pointerdown / keydown), because of the browser rules
  // described at the top of the file.
  function wake() {
    try {
      if (!ctx) build();
      if (ctx && ctx.state === 'suspended') ctx.resume();
    } catch (e) { ctx = null; }
  }

  // Is it OK to make a sound right now?
  function ready() {
    return !!(ctx && master && !muted && ctx.state !== 'closed');
  }

  // Rate limiting: returns true if this sound name is allowed to play now,
  // and notes the time. "now" is the audio clock in seconds.
  function allowed(name) {
    var now = ctx.currentTime;
    var last = lastPlay[name];
    if (last !== undefined && now - last < (GAP[name] || 0.05)) return false;
    lastPlay[name] = now;
    return true;
  }

  // --------------------------------------------------------------------------
  //  Small building blocks used by many sounds
  // --------------------------------------------------------------------------

  // Play a pure tone that starts at pitch f0 and glides to pitch f1.
  //   type    'sine' (soft) or 'triangle' (a little brighter)
  //   t       start time on the audio clock
  //   dur     how long it lasts in seconds
  //   vol     peak loudness
  //   attack  seconds to fade in (tiny = a sharp start)
  // The volume is an envelope: jump up quickly, then die away exponentially.
  // The oscillator is stopped (and so freed) a moment after it goes silent.
  function tone(type, f0, f1, t, dur, vol, attack, dest) {
    var o = ctx.createOscillator();
    var g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t);              // start almost silent...
    g.gain.exponentialRampToValueAtTime(vol, t + (attack || 0.004)); // attack
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);            // decay
    o.connect(g);
    g.connect(dest || master);
    o.start(t);
    o.stop(t + dur + 0.05);
    // Once it has finished, unplug it so nothing is left hanging around.
    o.onended = function () {
      try { o.disconnect(); g.disconnect(); } catch (e) {}
    };
  }

  // Play a short burst of filtered static.
  //   ftype   'lowpass', 'bandpass' or 'highpass'
  //   freq    the filter's centre/cut-off pitch in Hz
  //   q       how narrow/resonant the filter is (higher = more ringing)
  //   t, dur, vol, attack  as in tone()
  function noise(ftype, freq, q, t, dur, vol, attack, dest) {
    var s = ctx.createBufferSource();
    var f = ctx.createBiquadFilter();
    var g = ctx.createGain();
    s.buffer = noiseBuf;
    f.type = ftype;
    f.frequency.value = freq;
    f.Q.value = q;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + (attack || 0.002));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f);
    f.connect(g);
    g.connect(dest || master);
    // Start from a random place in the recording so each burst differs.
    s.start(t, Math.random() * 1.5, dur + 0.05);
    s.onended = function () {
      try { s.disconnect(); f.disconnect(); g.disconnect(); } catch (e) {}
    };
  }

  // --------------------------------------------------------------------------
  //  The koto pluck: Karplus-Strong
  // --------------------------------------------------------------------------
  //
  //  A plucked string is simulated with a delay loop:
  //
  //    1. Fill a short strip of memory ("the string") with a burst of random
  //       noise. That is the "pluck": a chaotic jolt of every pitch.
  //    2. Walk along the strip over and over. Each new sample is the AVERAGE of
  //       the two samples before it, times a number just under 1.
  //
  //  Averaging neighbours smooths out sharp wiggles, so high pitches die away
  //  first (like a real string: bright at the start, then mellow). Multiplying
  //  by a number under 1 makes everything slowly quieter. The strip's length
  //  decides the pitch: a strip N samples long repeats every N samples, so the
  //  pitch is sampleRate / N. A shorter strip = a higher note.
  //
  //  We calculate the whole sound once into an AudioBuffer (a recording), then
  //  play that recording like any other sound. Results are cached, so each
  //  pitch is calculated only once.
  //
  //    hz      the pitch
  //    damp    how fast it fades (closer to 1 = rings longer)
  //    seconds length of the recording
  function pluckBuffer(hz, damp, seconds) {
    var key = Math.round(hz * 10) + '/' + damp + '/' + seconds;
    if (ksCache[key]) return ksCache[key];

    var sr = ctx.sampleRate;
    var n = Math.max(2, Math.round(sr / hz));   // length of the "string"
    var total = Math.round(sr * seconds);
    var buf = ctx.createBuffer(1, total, sr);
    var out = buf.getChannelData(0);

    // Step 1: the noise pluck. We soften it slightly (averaging with the
    // previous value) so the very first moment is not harsh.
    var line = new Float32Array(n);
    var prev = 0;
    for (var i = 0; i < n; i++) {
      var r = Math.random() * 2 - 1;
      line[i] = (r + prev) * 0.5;
      prev = r;
    }

    // Step 2: run the loop. out[i] is what we hear; the string keeps
    // updating itself with the "average and shrink" rule.
    var pos = 0;
    for (var k = 0; k < total; k++) {
      var a = line[pos];
      var b = line[(pos + 1) % n];
      out[k] = a;
      line[pos] = (a + b) * 0.5 * damp;
      pos = (pos + 1) % n;
    }

    // Fade the last 50 ms to nothing so the recording never ends with a click.
    var fade = Math.min(total, Math.round(sr * 0.05));
    for (var j = 0; j < fade; j++) out[total - 1 - j] *= j / fade;

    ksCache[key] = buf;
    return buf;
  }

  // Play one plucked note.
  //   hz, vol   pitch and loudness
  //   t         start time (audio clock)
  //   detune    shift in cents (100 cents = one semitone), for the wilt sound
  //   damp      how long it rings (see pluckBuffer)
  function pluck(hz, vol, t, detune, damp, seconds) {
    var s = ctx.createBufferSource();
    var g = ctx.createGain();
    var f = ctx.createBiquadFilter();
    s.buffer = pluckBuffer(hz, damp || 0.996, seconds || 1.6);
    if (detune) s.detune.value = detune;  // playing faster/slower shifts pitch
    f.type = 'lowpass';
    f.frequency.value = 4500;             // take the edge off the brightest part
    g.gain.value = vol;
    s.connect(f);
    f.connect(g);
    g.connect(master);
    s.start(t);
    s.onended = function () {
      try { s.disconnect(); f.disconnect(); g.disconnect(); } catch (e) {}
    };
  }

  // --------------------------------------------------------------------------
  //  The individual game sounds
  // --------------------------------------------------------------------------
  //  Each function below receives the start time `t` and the options given to
  //  Sound.play(). Each builds a few tones/noise bursts and lets them go.

  var SOUNDS = {

    // Lifting a piece: a soft wooden tick. A tiny burst of band-filtered
    // noise gives the "click", a faint high sine gives it a little body.
    pick: function (t) {
      noise('bandpass', 1800, 4, t, 0.05, 0.12, 0.001);
      tone('sine', 900, 700, t, 0.06, 0.06, 0.002);
    },

    // Placing a piece in water: a "plink". The pitch starts high and falls
    // fast (like a droplet's bubble), and a short muffled splash goes with it.
    drop: function (t) {
      tone('sine', 900, 280, t, 0.22, 0.28, 0.003);
      tone('sine', 1350, 420, t, 0.12, 0.07, 0.003);   // a faint overtone
      noise('lowpass', 1400, 0.7, t, 0.12, 0.07, 0.004);
    },

    // Taking a piece away: like the drop but the pitch rises, softer, and it
    // fades more slowly, as if the water is sucking the piece back up.
    remove: function (t) {
      tone('sine', 300, 700, t, 0.2, 0.18, 0.02);
      noise('lowpass', 900, 0.7, t, 0.12, 0.04, 0.03);
    },

    // Rotating a piece: barely there. A very short, quiet, dull tick.
    turn: function (t) {
      noise('bandpass', 2200, 5, t, 0.025, 0.05, 0.001);
      tone('sine', 1100, 1000, t, 0.03, 0.025, 0.001);
    },

    // "You can't put it there": a muted low knock on wood. A low sine that
    // drops a little, plus a dull thud of low-passed noise.
    deny: function (t) {
      tone('sine', 190, 120, t, 0.16, 0.3, 0.002);
      noise('lowpass', 500, 0.7, t, 0.08, 0.14, 0.002);
    },

    // A lotus is happy: a koto pluck. opts.note (0..7) picks the pitch.
    bloom: function (t, o) {
      pluck(noteHz(o && o.note), 0.32, t, 0, 0.996, 1.6);
    },

    // A lotus stops being happy: lower (an octave down), quieter, a little
    // flat (-35 cents) and shorter, so it sounds wistful and sagging.
    wilt: function (t, o) {
      pluck(noteHz(o && o.note) / 2, 0.2, t, -35, 0.993, 1.0);
    },

    // A boat becomes unhappy: a soft wooden creak. A low triangle tone that
    // bends slowly upward and back, with a quiet knock at the start.
    rock: function (t) {
      var o = ctx.createOscillator();
      var g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(110, t);
      o.frequency.linearRampToValueAtTime(150, t + 0.14);
      o.frequency.linearRampToValueAtTime(95, t + 0.32);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
      o.connect(g);
      g.connect(master);
      o.start(t);
      o.stop(t + 0.4);
      o.onended = function () {
        try { o.disconnect(); g.disconnect(); } catch (e) {}
      };
      noise('lowpass', 600, 0.7, t, 0.06, 0.08, 0.002);
    },

    // The hanko seal lands: a wooden "tok" (a short burst of noise through a
    // narrow band filter, which rings like a hollow block) plus a body tone
    // and a low thump underneath.
    stamp: function (t) {
      noise('bandpass', 900, 8, t, 0.09, 0.45, 0.001);
      tone('sine', 420, 300, t, 0.12, 0.3, 0.002);
      tone('sine', 110, 55, t, 0.28, 0.5, 0.004);   // the thump
    },

    // After the stamp: a rising koto arpeggio (notes of the scale one after
    // another, each plucked a bit later than the last), ending a little softer.
    win: function (t) {
      var notes = [0, 2, 3, 5, 7];
      for (var i = 0; i < notes.length; i++) {
        pluck(noteHz(notes[i]), 0.28 - i * 0.015, t + i * 0.17, 0, 0.997, 2.0);
      }
    },

    // A UI button: a tiny soft tick.
    click: function (t) {
      noise('bandpass', 2500, 4, t, 0.03, 0.07, 0.001);
      tone('sine', 1300, 1100, t, 0.04, 0.04, 0.001);
    }
  };

  // The public play function. Checks everything is ready, rate-limits, then
  // calls the matching sound recipe with a tiny delay (0.005 s) so that the
  // start time is never "in the past" on the audio clock.
  function play(name, opts) {
    try {
      if (!ready() || !SOUNDS[name]) return;
      if (!allowed(name)) return;
      SOUNDS[name](ctx.currentTime + 0.005, opts || {});
    } catch (e) {}
  }

  // --------------------------------------------------------------------------
  //  The ambient water
  // --------------------------------------------------------------------------
  //
  //  A quiet, endless lapping sound made of three parts:
  //
  //    noise --> lowpass filter --> "lap" gain --> ambient gain --> master
  //                                     ^
  //                         two very slow wobbles (LFOs)
  //
  //  * The noise is looped forever. The lowpass filter removes the hiss and
  //    leaves a soft "shhh" like distant water.
  //  * An LFO ("low-frequency oscillator") is an oscillator so slow (a few
  //    times per 10 seconds) that we don't hear it as a tone; we use it to
  //    wobble another setting. Here two of them, at unrelated speeds, wobble
  //    the "lap" volume so the water swells and falls irregularly, like small
  //    waves lapping at a shore.
  //  * The ambient gain is the knob that setWater() turns: wavier pond = a bit
  //    louder and a little brighter.
  function startAmbience() {
    var src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;

    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 350;
    lp.Q.value = 0.5;

    var lap = ctx.createGain();
    lap.gain.value = 0.6;               // the middle of the swell

    // Two slow wobbles added onto the lap volume.
    var lfo1 = ctx.createOscillator();
    var d1 = ctx.createGain();
    lfo1.frequency.value = 0.23;        // about once every 4 seconds
    d1.gain.value = 0.3;                // how deep the swell is
    lfo1.connect(d1);
    d1.connect(lap.gain);

    var lfo2 = ctx.createOscillator();
    var d2 = ctx.createGain();
    lfo2.frequency.value = 0.097;       // about once every 10 seconds
    d2.gain.value = 0.2;
    lfo2.connect(d2);
    d2.connect(lap.gain);

    // A second, even slower wobble on the filter makes the sound brighten
    // and darken a little, so it never feels like a fixed loop.
    var lfo3 = ctx.createOscillator();
    var d3 = ctx.createGain();
    lfo3.frequency.value = 0.13;
    d3.gain.value = 90;                 // +/- 90 Hz of filter movement
    lfo3.connect(d3);
    d3.connect(lp.frequency);

    var ambient = ctx.createGain();
    ambient.gain.value = 0.0001;

    src.connect(lp);
    lp.connect(lap);
    lap.connect(ambient);
    ambient.connect(master);

    // These run forever (for the life of the page), so there is nothing to
    // clean up; they are only a handful of nodes.
    src.start(0, Math.random() * 1.5);
    lfo1.start();
    lfo2.start();
    lfo3.start();

    amb = { lp: lp, ambient: ambient };
    lastWaterSet = -1;
    applyWater();
  }

  // Send the latest water level to the ambient nodes. setTargetAtTime means
  // "glide towards this value, with a time constant of 0.15 s", which settles
  // in roughly half a second, so changes are smooth and never click.
  function applyWater() {
    if (!amb || !ctx) return;
    var x = waterTarget;
    var now = ctx.currentTime;
    // Calm pond: a faint lapping (0.012). Wavy pond: master 0.08.
    var vol = muted ? 0.0001 : 0.012 + 0.068 * x;
    var bright = 320 + 380 * x;           // wavier water sounds a bit brighter
    amb.ambient.gain.setTargetAtTime(vol, now, 0.15);
    // The filter's own wobble (lfo3) is added on top of this base value.
    amb.lp.frequency.setTargetAtTime(bright, now, 0.15);
    lastWaterSet = x;
  }

  // Called every frame by the game, so it must be cheap. Almost always it only
  // stores a number. It re-sends to the audio nodes only when the value has
  // really changed. It also sprinkles in a tiny droplet now and then.
  function setWater(x) {
    try {
      x = +x;
      if (!(x >= 0)) x = 0;
      if (x > 1) x = 1;
      waterTarget = x;
      if (!ctx || !amb) return;
      if (Math.abs(x - lastWaterSet) > 0.004) applyWater();

      // Very soft, occasional droplets, only when there is some movement.
      var now = ctx.currentTime;
      if (ready() && x > 0.1 && now > nextDrop) {
        nextDrop = now + 1.5 + Math.random() * 3.5 - x * 1.2;
        var hz = 1200 + Math.random() * 1600;
        tone('sine', hz, hz * 0.55, now + 0.01, 0.1, 0.012 + 0.015 * x, 0.004);
      }
    } catch (e) {}
  }

  // --------------------------------------------------------------------------
  //  Mute
  // --------------------------------------------------------------------------

  // Switch sound on/off and remember the choice. The master gain is set to 0
  // (a short smooth fade, so there is no click), which silences everything
  // already playing, including the ambient water.
  function setMuted(m) {
    muted = !!m;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (e) {}
    try {
      if (ctx && master) {
        master.gain.setTargetAtTime(muted ? 0 : 0.8, ctx.currentTime, 0.03);
      }
      applyWater();
    } catch (e) {}
  }

  // --------------------------------------------------------------------------
  //  Publish
  // --------------------------------------------------------------------------

  var api = {
    wake: wake,
    play: play,
    setWater: setWater
  };
  // `muted` is a "getter/setter": it looks like a plain true/false value to
  // the game (Sound.muted = true), but running it calls our function.
  Object.defineProperty(api, 'muted', {
    get: function () { return muted; },
    set: setMuted,
    enumerable: true
  });

  window.Sound = api;
  if (typeof globalThis !== 'undefined') globalThis.Sound = api;
})();
