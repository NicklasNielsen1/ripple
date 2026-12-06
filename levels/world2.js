// World 2 · Harbour: breakwaters and walls.
// The ideas, in order: a wall casts a calm "shadow" behind it; a wall reflects waves
// like a mirror (the angle in equals the angle out); a gap in a wall lets waves
// through, and a smaller gap lets less through; two small gaps next to each other
// make stripes of busy and calm water; a bend in a channel needs a wall at the corner
// to steer the waves round it; and the last level uses all of these together.
// See waves.js for the level format.
(globalThis.LEVELS = globalThis.LEVELS || []).push(

  // The fixed bobber rocks the boat. Waves can't pass through a breakwater, so
  // behind it the water is calm: a "shadow", like the shadow of a wall in sunlight.
  // The lotus is off to the side, out of the shadow, so it keeps bobbing.
  {
    id: 'w2-1', name: 'Shelter',
    hint: 'Waves cannot pass through a breakwater. Put it between the bobber and the boat to make calm water behind it.',
    sources: [{ x: -420, y: 0 }],
    zones: [{ x: -420, y: 0, r: 80 }],
    boats: [{ x: 120, y: 30, max: 0.35 }],
    lotus: [{ x: -200, y: -230, need: 0.45 }],
    tray: { wall: 1 },
    par: 1,
    solution: [{ type: 'wall', x: -200, y: 0, angle: 90 }],
  },

  // A bobber inside a pipe of walls sends its waves out of the open end in a beam.
  // The lotus is tucked behind a wall, out of the beam's way, so it stays calm.
  // A wall works like a mirror: waves bounce off it at the same angle they came in.
  // Stand a breakwater in the beam, turned half way between "along" and "across"
  // (45 degrees), and the beam bounces up and round the wall to the lotus.
  {
    id: 'w2-2', name: 'Bounce',
    hint: 'The waves leave the pipe in a beam, but the lotus is round the corner. A breakwater bounces waves like a mirror: put one in the beam and turn it to send the waves to the lotus.',
    sources: [{ x: -480, y: 0 }],
    zones: [{ x: -480, y: 0, r: 60 }],
    walls: [{ x1: -600, y1: -55, x2: -170, y2: -55 }, { x1: -600, y1: 55, x2: -170, y2: 55 }, { x1: -120, y1: -300, x2: -120, y2: -60 }],
    lotus: [{ x: -30, y: -170, need: 0.5 }],
    tray: { wall: 1 },
    par: 1,
    solution: [{ type: 'wall', x: -20, y: -20, angle: -45 }],
  },

  // The harbour mouth is wide, so the bobber's waves reach the boat as well as the
  // lotus. A breakwater across the upper part of the mouth makes the gap smaller on
  // the boat's side: less wave gets through there, so the boat goes calm, while the
  // lotus, right behind the part that is still open, keeps bobbing.
  {
    id: 'w2-3', name: 'The Gap',
    hint: 'Waves only get into the harbour through the gap. Make the gap smaller on the boat\'s side.',
    sources: [{ x: -170, y: 0 }],
    zones: [{ x: -170, y: 0, r: 80 }],
    walls: [{ x1: 0, y1: -400, x2: 0, y2: -120 }, { x1: 0, y1: 120, x2: 0, y2: 400 }],
    boats: [{ x: 150, y: -170, max: 0.3 }],
    lotus: [{ x: 110, y: 70, need: 0.5 }],
    tray: { wall: 1 },
    par: 1,
    solution: [{ type: 'wall', x: 0, y: -140, angle: 90 }],
  },

  // A wall with two narrow gaps (a "double slit"). The waves that come out of the
  // two gaps spread and cross, and where they cross they make stripes: busy water
  // where crest meets crest, calm water where crest meets trough. Slide your
  // bobber until a busy stripe lands on the lotus and a calm one on the boat.
  {
    id: 'w2-4', name: 'Double Slit',
    hint: 'Waves spread out behind each gap and cross, making busy and calm stripes. Slide the bobber until a busy stripe hits the lotus and a calm stripe hits the boat.',
    walls: [{ x1: 100, y1: -400, x2: 100, y2: -70 }, { x1: 100, y1: -20, x2: 100, y2: 20 }, { x1: 100, y1: 70, x2: 100, y2: 400 }],
    zones: [{ x: 100, y: -400, w: 500, h: 800 }],
    boats: [{ x: 230, y: -60, max: 0.4 }],
    lotus: [{ x: 230, y: 0, need: 0.42 }],
    tray: { bobber: 1 },
    par: 1,
    solution: [{ type: 'bobber', x: -10, y: 0 }],
  },

  // The harbour channel bends. Waves from the bobber run along the channel and
  // mostly go straight on, to the boat at the dead end, instead of round the
  // corner to the lotus. A breakwater set across the corner at 45 degrees turns
  // the waves like a mirror and also seals off the dead end, so the boat goes calm.
  {
    id: 'w2-5', name: 'Dogleg',
    hint: 'Waves run straight along the channel. Turn a breakwater across the corner to steer them round the bend, and put a bobber in the channel.',
    walls: [
      { x1: -600, y1: -120, x2: 420, y2: -120 }, { x1: -600, y1: 30, x2: 150, y2: 30 },
      { x1: 300, y1: 30, x2: 420, y2: 30 }, { x1: 420, y1: -120, x2: 420, y2: 30 },
      { x1: 150, y1: 30, x2: 150, y2: 360 }, { x1: 300, y1: 30, x2: 300, y2: 360 },
    ],
    boats: [{ x: 370, y: -45, max: 0.25 }],
    lotus: [{ x: 225, y: 180, need: 0.85 }],
    tray: { bobber: 1, wall: 1 },
    par: 2,
    solution: [{ type: 'bobber', x: -100, y: -45 }, { type: 'wall', x: 225, y: -45, angle: 45 }],
  },

  // The finale uses what you have learned. The harbour mouth is too wide, so the boat
  // beside it needs a breakwater across part of the gap (The Gap). A second boat
  // on the left sits in the open water and needs a shadow of its own (Shelter).
  // The lotus in the walled corner pocket gets no waves at all, so it needs a
  // bobber of its own inside the pocket.
  {
    id: 'w2-6', name: 'Breakwater',
    hint: 'Three jobs: make the harbour mouth smaller on the side of the boat that rocks, give the other boat a shadow, and put a bobber in the walled pocket for its lotus.',
    sources: [{ x: -170, y: 0 }],
    zones: [{ x: -170, y: 0, r: 80 }],
    walls: [
      { x1: 0, y1: -400, x2: 0, y2: -120 }, { x1: 0, y1: 120, x2: 0, y2: 400 },
      { x1: -300, y1: -400, x2: -300, y2: -150 }, { x1: -600, y1: -150, x2: -300, y2: -150 },
    ],
    boats: [{ x: 150, y: -170, max: 0.4 }, { x: -330, y: 170, max: 0.4 }],
    lotus: [{ x: 110, y: 70, need: 0.5 }, { x: -450, y: -280, need: 0.9 }],
    tray: { bobber: 1, wall: 2 },
    par: 3,
    solution: [{ type: 'wall', x: 0, y: -160, angle: 90 }, { type: 'wall', x: -250, y: 100, angle: 90 }, { type: 'bobber', x: -450, y: -210 }],
  },
);
