// World 1 · Pond: bobbers on open water.
// The ideas, in order: ripples get weaker with distance; two bobbers add up when
// their crests arrive together; a crest meeting a trough makes calm water; an
// "opposite" bobber cancels a normal one wherever they are the same distance away.
// See waves.js for the level format.
(globalThis.LEVELS = globalThis.LEVELS || []).push(

  // One bobber, one lotus. Ripples fade as they spread, so it must be close.
  {
    id: 'w1-1', name: 'First Ripple',
    hint: 'Drag the bobber from the tray into the pond, close to the lotus. Its ripples make the lotus bob.',
    lotus: [{ x: 300, y: 0, need: 1 }],
    tray: { bobber: 1 },
    par: 1,
    solution: [{ type: 'bobber', x: 220, y: 30 }],
  },

  // The right half is too deep to build in, so one bobber can't get close
  // enough. Two side by side are the same distance away, so their crests
  // arrive together and add up.
  {
    id: 'w1-2', name: 'Two Stones',
    hint: 'One bobber is too far away. Two bobbers the same distance from the lotus send their crests together, and the crests add up.',
    zones: [{ x: 0, y: -400, w: 600, h: 800 }],
    lotus: [{ x: 250, y: 0, need: 0.9 }],
    tray: { bobber: 2 },
    par: 2,
    solution: [{ type: 'bobber', x: -30, y: -20 }, { type: 'bobber', x: -30, y: 20 }],
  },

  // A fixed bobber rocks the boat. Put yours where its troughs arrive at the
  // boat together with the fixed bobber's crests: about half a wavelength
  // nearer to (or farther from) the boat.
  {
    id: 'w1-3', name: 'Quiet Corner',
    hint: 'The fixed bobber rocks the boat. Place yours so its troughs reach the boat just as the other\'s crests do. Watch the boat as you drag.',
    sources: [{ x: -400, y: 0 }],
    zones: [{ x: -400, y: 0, r: 110 }],
    boats: [{ x: 150, y: 100, max: 0.35 }],
    lotus: [{ x: -100, y: -250, need: 0.5 }],
    tray: { bobber: 1 },
    par: 1,
    solution: [{ type: 'bobber', x: -410, y: -280 }],
  },

  // Two bobbers, a lotus and a boat. The crests must arrive together at the
  // lotus, but crest-and-trough at the boat.
  {
    id: 'w1-4', name: 'Calm and Bloom',
    hint: 'Make the crests meet at the lotus, but a crest and a trough meet at the boat. The calm lines between the ripples show where.',
    zones: [{ x: 0, y: -400, w: 600, h: 800 }],
    lotus: [{ x: 250, y: -100, need: 0.8 }],
    boats: [{ x: 250, y: 100, max: 0.45 }],
    tray: { bobber: 2 },
    par: 2,
    solution: [{ type: 'bobber', x: -40, y: -220 }, { type: 'bobber', x: -50, y: 0 }],
  },

  // The opposite bobber pushes down when the others push up. Wherever it is the
  // same distance away as the fixed bobber, the two cancel exactly. Both boats
  // are that distance from one spot only: the fixed bobber's mirror image.
  {
    id: 'w1-5', name: 'Opposites',
    hint: 'The red bobber beats the opposite way. Wherever it is just as far away as the fixed bobber, the water goes still.',
    sources: [{ x: -250, y: 0 }],
    zones: [{ x: -250, y: 0, r: 80 }],
    boats: [{ x: 100, y: -200, max: 0.35 }, { x: 100, y: 200, max: 0.35 }],
    lotus: [{ x: -100, y: 0, need: 0.6 }],
    tray: { anti: 1 },
    par: 1,
    solution: [{ type: 'anti', x: 450, y: 0 }],
  },

  // Two fixed bobbers rock a whole row of boats. Each needs an opposite bobber at
  // its mirror image across the row; then the lotus beyond still bobs.
  {
    id: 'w1-6', name: 'Mirror Trick',
    hint: 'Each fixed bobber needs a red twin, the same distance from every boat. Think of the row of boats as a mirror.',
    sources: [{ x: -400, y: -150 }, { x: -400, y: 150 }],
    zones: [{ x: -400, y: -150, r: 80 }, { x: -400, y: 150, r: 80 }],
    boats: [{ x: -100, y: -260, max: 0.45 }, { x: -100, y: 0, max: 0.45 }, { x: -100, y: 260, max: 0.45 }],
    lotus: [{ x: 420, y: 0, need: 0.9 }],
    tray: { anti: 2 },
    par: 2,
    solution: [{ type: 'anti', x: 200, y: -150 }, { type: 'anti', x: 200, y: 150 }],
  },
);
