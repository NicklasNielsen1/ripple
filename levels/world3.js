// World 3 · Shallows: sand bars and lenses bend waves, reeds soak them up.
// The ideas, in order: waves travel slowly over shallow sand, and a crest bends
// toward the slow side, so a sand bar gathers waves and sends them on; reeds soak
// waves up and leave calm water behind them; a lens-shaped bank focuses waves like
// a glass lens; sand pieces can steer waves round a wall, one after another; reeds
// and a lens work together; and the finale mixes sand, a calm line and a mirror.
// See waves.js for the level format.
(globalThis.LEVELS = globalThis.LEVELS || []).push(

  // Waves slow down in shallow water, so the part of a crest over the sand lags
  // behind and the whole crest turns toward the sand, like a car pulling to one
  // side when one wheel hits mud. A sand bar across the way gathers the waves
  // and sends them on to the lotus, which is too far away to bob by itself.
  {
    id: 'w3-1', name: 'Slow Water',
    hint: 'The lotus is too far from the bobber. Waves slow down over sand and bend toward it, so a sand bar can gather them. Try the bar in the pond.',
    sources: [{ x: -330, y: 60 }],
    zones: [{ x: -330, y: 60, r: 80 }],
    lotus: [{ x: 260, y: -60, need: 0.46 }],
    tray: { bar: 1 },
    par: 1,
    solution: [{ type: 'bar', x: -50, y: 0, angle: 90 }],
  },

  // Reeds soak up waves instead of bouncing them back, so the water behind a reed
  // bed is nearly calm. Each boat is rocked by the bobber in the middle, and a
  // reed bed on the way to it quiets it, while the lotus on the other side
  // still bobs.
  {
    id: 'w3-2', name: 'Soft Shore',
    hint: 'Both boats are being rocked. Reeds soak up waves, so put a reed bed between the bobber and each boat. The lotus must keep bobbing.',
    sources: [{ x: -250, y: 0 }],
    zones: [{ x: -250, y: 0, r: 90 }],
    lotus: [{ x: 0, y: 0, need: 0.6 }],
    boats: [{ x: 100, y: -200, max: 0.3 }, { x: 100, y: 200, max: 0.3 }],
    tray: { reeds: 2 },
    par: 2,
    solution: [{ type: 'reeds', x: -120, y: -110 }, { type: 'reeds', x: -120, y: 110 }],
  },

  // A bank shaped like a lens slows the middle of a crest more than its edges,
  // so the crest bends inward and the waves gather again some way behind the
  // lens, like light through a magnifying glass. Put the lens about a third of
  // the way along, where the waves come together right at the lotus.
  {
    id: 'w3-3', name: 'Lens',
    hint: 'A lens-shaped sandbank bends waves inward, like a magnifying glass, and gathers them into one spot. Find where it makes the lotus bob.',
    sources: [{ x: -450, y: -120 }],
    zones: [{ x: -450, y: -120, r: 80 }],
    lotus: [{ x: 330, y: 100, need: 0.42 }],
    tray: { lens: 1 },
    par: 1,
    solution: [{ type: 'lens', x: 150, y: 50, angle: 15 }],
  },

  // A breakwater hides the lotus: its waves only reach it by curling round the
  // wall's lower end, and most of them are lost on the way. One sand bar lying
  // along the end of the wall guides the waves round the corner, and a second
  // one beside the lotus bends them back up to it. The waves bend twice.
  {
    id: 'w3-4', name: 'Switchback',
    hint: 'The wall hides the lotus, so the waves must go round its lower end and come back. Use sand to guide them round the corner.',
    sources: [{ x: -300, y: -200 }],
    zones: [{ x: -300, y: -200, r: 80 }],
    walls: [{ x1: -60, y1: -400, x2: -60, y2: -80 }],
    lotus: [{ x: 170, y: -200, need: 0.45 }],
    tray: { bar: 2 },
    par: 2,
    solution: [{ type: 'bar', x: -44, y: -87, angle: 170 }, { type: 'bar', x: 130, y: -101, angle: 77 }],
  },

  // Two jobs at once. The bobber rocks both boats, so a reed bed beside the
  // bobber on each side soaks up the waves heading for them. The lotus is far
  // away, so a lens in front of it gathers the waves that are left and gives
  // them the strength it needs.
  {
    id: 'w3-5', name: 'Calm Cove',
    hint: 'Calm the boats with reeds, and bring the lotus to life with a lens. Keep the reeds out of the way of the waves heading for the lotus.',
    sources: [{ x: -400, y: 0 }],
    zones: [{ x: -400, y: 0, r: 80 }],
    lotus: [{ x: 320, y: -30, need: 0.5 }],
    boats: [{ x: -130, y: -230, max: 0.3 }, { x: -130, y: 230, max: 0.3 }],
    tray: { lens: 1, reeds: 2 },
    par: 3,
    solution: [{ type: 'lens', x: 150, y: -20, angle: 0 },
               { type: 'reeds', x: -250, y: -140 }, { type: 'reeds', x: -250, y: 140 }],
  },

  // The finale: every piece has one job.
  //  * The opposite bobber sits as far right of the line through the upper and
  //    lower boats as the fixed bobber sits left of it. Their crests and troughs
  //    cancel along that whole line, so both boats are calm (a calm line).
  //  * The third boat, top left, is not on that line, so a breakwater shades it.
  //  * A lens gathers the waves onto the far lotus, which the opposite bobber
  //    also feeds from the right.
  {
    id: 'w3-6', name: 'Ripple',
    hint: 'Use everything you have learned: a red bobber for a calm line through two boats, a wall to shade the third, and a lens to wake the far lotus.',
    sources: [{ x: -450, y: 0 }],
    zones: [{ x: -450, y: 0, r: 80 }],
    lotus: [{ x: 430, y: 0, need: 0.75 }],
    boats: [{ x: -100, y: -200, max: 0.4 }, { x: -100, y: 200, max: 0.4 }, { x: -330, y: -290, max: 0.4 }],
    tray: { anti: 1, wall: 1, lens: 1 },
    par: 3,
    solution: [{ type: 'lens', x: 133, y: -1, angle: 0 }, { type: 'anti', x: 244, y: -33 },
               { type: 'wall', x: -359, y: -137, angle: 65 }],
  },
);
