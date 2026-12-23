// Citrus Coast Circuit: a closed loop of road segments.
// Each segment carries a curve value (how hard the road bends) and a
// height, so the renderer can project a pseudo-3D road. The layout is
// authored as a list of straights, bends and hills, then expanded into
// uniform segments and smoothed so joins never kink.

export const SEG_LEN = 200;          // world units per segment
export const ROAD_WIDTH = 2100;      // half-width of the tarmac
export const RUMBLE = 3;             // segments per rumble-strip band

// [segments, curve, hill] — curve > 0 bends right, hill is total rise.
const LAYOUT = [
  [25, 0, 0],      // start straight past the grandstand
  [30, 1.6, 600],  // gentle right climbing toward the groves
  [22, 0, 0],
  [34, -2.8, -400],// left sweeper down to the harbour
  [18, 0, 300],
  [28, 3.6, 0],    // tight right hairpin by the lighthouse
  [24, -1.2, 900], // long climb, easing left
  [20, 0, -900],   // crest and drop
  [36, -3.2, 0],   // fast left along the sea wall
  [16, 0, 0],
  [26, 2.4, 500],  // right kink through the orange grove
  [30, -2.0, -500],// left descent
  [22, 0, 0],      // back straight
  [32, 4.2, 0],    // final tight right onto the home straight
  [28, 0, 0],
];

function easeIn(a, b, t) { return a + (b - a) * t * t; }
function easeInOut(a, b, t) { return a + (b - a) * (-Math.cos(t * Math.PI) / 2 + 0.5); }

export function buildTrack() {
  const segments = [];
  let y = 0;
  const push = (curve, y1, y2) => {
    const n = segments.length;
    segments.push({
      index: n,
      curve,
      p1: { world: { y: y1, z: n * SEG_LEN }, camera: {}, screen: {} },
      p2: { world: { y: y2, z: (n + 1) * SEG_LEN }, camera: {}, screen: {} },
      sprites: [],
      karts: [],
      crates: [],
      fog: 0,
      clip: 0,
    });
  };
  for (const [count, curve, hill] of LAYOUT) {
    const startY = y;
    const endY = y + hill;
    const enter = Math.floor(count / 3);
    const leave = count - enter * 2;
    for (let n = 0; n < enter; n++) {
      push(easeIn(0, curve, n / enter), easeInOut(startY, endY, n / count), easeInOut(startY, endY, (n + 1) / count));
    }
    for (let n = 0; n < leave; n++) {
      push(curve, easeInOut(startY, endY, (enter + n) / count), easeInOut(startY, endY, (enter + n + 1) / count));
    }
    for (let n = 0; n < enter; n++) {
      push(easeInOut(curve, 0, n / enter), easeInOut(startY, endY, (enter + leave + n) / count), easeInOut(startY, endY, (enter + leave + n + 1) / count));
    }
    y = endY;
  }
  // Close the loop: ease the last stretch back to the start height.
  const tail = segments.slice(-24);
  tail.forEach((seg, i) => {
    const t = i / tail.length;
    seg.p1.world.y = easeInOut(seg.p1.world.y, 0, t);
    seg.p2.world.y = easeInOut(seg.p2.world.y, 0, (i + 1) / tail.length);
  });
  segments[0].p1.world.y = 0;
  decorate(segments);
  return segments;
}

// Roadside dressing and item crates, placed deterministically so every
// lap looks the same and screenshots are reproducible.
function decorate(segments) {
  let seed = 1234567;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  segments.forEach((seg, i) => {
    if (i % 7 === 0) seg.sprites.push({ kind: 'orange-tree', offset: -2.6 - rand() * 1.6 });
    if (i % 11 === 3) seg.sprites.push({ kind: 'palm', offset: 2.7 + rand() * 1.4 });
    if (i % 29 === 10) seg.sprites.push({ kind: 'billboard', offset: i % 58 === 10 ? -3.4 : 3.4, text: ['MARMALADE', 'CITRUS COAST', 'TURBO PEPPER', 'GRAND PRIX'][Math.floor(i / 29) % 4] });
    if (i % 47 === 20) seg.sprites.push({ kind: 'grandstand', offset: -4.2 });
    if (i % 61 === 30) seg.sprites.push({ kind: 'lighthouse', offset: 5.2 });
    if (i % 53 === 26) {
      for (const off of [-0.55, 0, 0.55]) seg.crates.push({ offset: off, taken: false, spin: rand() * 6.28 });
    }
  });
  // Start gantry over the line.
  segments[2].sprites.push({ kind: 'gantry', offset: 0 });
}

export function trackLength(segments) { return segments.length * SEG_LEN; }

export function findSegment(segments, z) {
  const n = segments.length;
  return segments[Math.floor(z / SEG_LEN) % n];
}
