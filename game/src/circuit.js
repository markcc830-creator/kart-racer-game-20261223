// The Citrus Coast Circuit: a closed spline through fourteen control
// points, resampled evenly by arc length so "distance along the track"
// is the one coordinate everything else (laps, positions, the AI's
// racing line, item crates) is measured in. The whole scene — grass,
// orange groves, kerbs, asphalt, the grandstand — is painted once onto
// an offscreen canvas; each frame then just blits the camera's window.

export const WORLD_W = 2400;
export const WORLD_H = 1680;
export const TRACK_HALF = 88; // half the asphalt width, world px

const CONTROL = [
  [350, 1380], [850, 1430], [1400, 1400], [1850, 1240],
  [2050, 950], [1900, 640], [2050, 380], [1750, 200],
  [1300, 300], [980, 170], [620, 230], [380, 480],
  [560, 760], [330, 1030],
];

const SAMPLES = 900;

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Catmull-Rom through the control points, then an even arc-length resample.
function buildSpline() {
  const raw = [];
  const n = CONTROL.length;
  for (let i = 0; i < n; i++) {
    const p0 = CONTROL[(i + n - 1) % n];
    const p1 = CONTROL[i];
    const p2 = CONTROL[(i + 1) % n];
    const p3 = CONTROL[(i + 2) % n];
    for (let s = 0; s < 80; s++) {
      const t = s / 80, t2 = t * t, t3 = t2 * t;
      raw.push([
        0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  const cum = [0];
  for (let i = 1; i <= raw.length; i++) {
    const a = raw[i - 1], b = raw[i % raw.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const len = cum[raw.length];
  const pts = [];
  let j = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const d = (i / SAMPLES) * len;
    while (j < raw.length - 1 && cum[j + 1] < d) j++;
    const seg = cum[j + 1] - cum[j] || 1;
    const f = (d - cum[j]) / seg;
    const a = raw[j], b = raw[(j + 1) % raw.length];
    pts.push({ x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f });
  }
  for (let i = 0; i < SAMPLES; i++) {
    const a = pts[(i + SAMPLES - 3) % SAMPLES];
    const b = pts[(i + 3) % SAMPLES];
    const m = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    pts[i].tx = (b.x - a.x) / m;
    pts[i].ty = (b.y - a.y) / m;
    pts[i].nx = -pts[i].ty;
    pts[i].ny = pts[i].tx;
  }
  // Smoothed signed curvature: how hard the road bends just ahead.
  for (let i = 0; i < SAMPLES; i++) {
    const a = pts[i];
    const b = pts[(i + 34) % SAMPLES];
    const cross = a.tx * b.ty - a.ty * b.tx;
    const dot = a.tx * b.tx + a.ty * b.ty;
    pts[i].curve = Math.atan2(cross, dot);
  }
  return { pts, len };
}

export class Circuit {
  constructor() {
    const { pts, len } = buildSpline();
    this.pts = pts;
    this.len = len;
    this.step = len / SAMPLES;
    // The finish line sits on the bottom straight, east of the grid.
    this.startDist = this.nearestDist(720, 1412, 0, SAMPLES);
    // Item-crate rows, as fractions of a lap past the line.
    this.crateRows = [0.15, 0.37, 0.57, 0.81].map(
      (f) => (this.startDist + f * len) % len,
    );
  }

  wrap(d) {
    return ((d % this.len) + this.len) % this.len;
  }

  // Position + heading at a track distance and lateral offset.
  pointAt(dist, lateral = 0) {
    const f = (this.wrap(dist) / this.len) * SAMPLES;
    const i = Math.floor(f) % SAMPLES;
    const g = f - Math.floor(f);
    const a = this.pts[i];
    const b = this.pts[(i + 1) % SAMPLES];
    const x = a.x + (b.x - a.x) * g;
    const y = a.y + (b.y - a.y) * g;
    const nx = a.nx + (b.nx - a.nx) * g;
    const ny = a.ny + (b.ny - a.ny) * g;
    return {
      x: x + nx * lateral,
      y: y + ny * lateral,
      angle: Math.atan2(a.ty + (b.ty - a.ty) * g, a.tx + (b.tx - a.tx) * g),
      curve: a.curve,
      nx, ny,
    };
  }

  // Closest centreline distance to (x, y), searching a window of samples
  // around a hint so a kart can never "cut" across the infield and gain
  // progress it did not drive.
  nearest(x, y, hintDist) {
    const centre = Math.round((this.wrap(hintDist) / this.len) * SAMPLES);
    let best = null;
    for (let k = -26; k <= 70; k++) {
      const i = ((centre + k) % SAMPLES + SAMPLES) % SAMPLES;
      const p = this.pts[i];
      const dx = x - p.x, dy = y - p.y;
      const d2 = dx * dx + dy * dy;
      if (!best || d2 < best.d2) {
        best = {
          d2, index: i,
          dist: i * this.step,
          lateral: dx * p.nx + dy * p.ny,
          along: dx * p.tx + dy * p.ty,
        };
      }
    }
    best.dist = this.wrap(best.dist + best.along);
    best.off = Math.abs(best.lateral);
    return best;
  }

  nearestDist(x, y, from, count) {
    let best = 0, bestD = Infinity;
    for (let k = 0; k < count; k++) {
      const i = (from + k) % SAMPLES;
      const p = this.pts[i];
      const d = (x - p.x) ** 2 + (y - p.y) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best * this.step;
  }

  // Eight grid slots behind the line, front row first.
  gridSlots() {
    const slots = [];
    for (let row = 0; row < 4; row++) {
      for (const side of [-44, 44]) {
        slots.push(this.pointAt(this.startDist - 78 - row * 92, side));
      }
    }
    return slots;
  }

  clearOfTrack(x, y, margin) {
    for (let i = 0; i < SAMPLES; i += 6) {
      const p = this.pts[i];
      if ((x - p.x) ** 2 + (y - p.y) ** 2 < (TRACK_HALF + margin) ** 2) {
        return false;
      }
    }
    return true;
  }
}

// ---- Painting the circuit once, offscreen -------------------------------

function tracePath(ctx, circuit, lateral = 0) {
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i += 3) {
    const p = circuit.pointAt((i / SAMPLES) * circuit.len, lateral);
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
}

function strokeTrack(ctx, circuit, width, style, dash = null, lateral = 0) {
  ctx.save();
  ctx.lineWidth = width;
  ctx.strokeStyle = style;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (dash) ctx.setLineDash(dash);
  tracePath(ctx, circuit, lateral);
  ctx.stroke();
  ctx.restore();
}

function tree(ctx, rnd, x, y, r, citrus) {
  ctx.fillStyle = 'rgba(20,40,18,0.35)';
  ctx.beginPath();
  ctx.ellipse(x + r * 0.35, y + r * 0.45, r * 1.05, r * 0.7, 0, 0, 7);
  ctx.fill();
  const greens = ['#2e6b34', '#357a3a', '#2a5f30', '#3f8a42'];
  for (let i = 0; i < 7; i++) {
    const a = rnd() * Math.PI * 2;
    const d = rnd() * r * 0.55;
    ctx.fillStyle = greens[(rnd() * greens.length) | 0];
    ctx.beginPath();
    ctx.arc(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.8,
      r * (0.45 + rnd() * 0.35), 0, 7);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(255,255,220,0.16)';
  ctx.beginPath();
  ctx.arc(x - r * 0.3, y - r * 0.35, r * 0.5, 0, 7);
  ctx.fill();
  if (citrus) {
    ctx.fillStyle = '#ff8c1a';
    for (let i = 0; i < 11; i++) {
      const a = rnd() * Math.PI * 2;
      const d = rnd() * r * 0.85;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.8, 4.2, 0, 7);
      ctx.fill();
    }
  }
}

function grandstand(ctx, rnd, circuit) {
  // South of the start straight: roof, crowd, and the big banner.
  const x = 430, y = 1532, w = 760, h = 118;
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(x + 10, y + 14, w, h);
  ctx.fillStyle = '#7a4a2b';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#8d5a34';
  for (let r = 0; r < 5; r++) ctx.fillRect(x + 8, y + 34 + r * 16, w - 16, 11);
  const shirts = ['#e74c3c', '#f5d76e', '#4a90d9', '#ecf0f1', '#e67e22',
    '#9b59b6', '#2ecc71', '#fd79a8'];
  for (let i = 0; i < 420; i++) {
    ctx.fillStyle = shirts[(rnd() * shirts.length) | 0];
    const cx = x + 16 + rnd() * (w - 32);
    const cy = y + 38 + rnd() * 74;
    ctx.beginPath();
    ctx.arc(cx, cy, 3.4, 0, 7);
    ctx.fill();
    ctx.fillStyle = '#f2c79b';
    ctx.beginPath();
    ctx.arc(cx, cy - 4.4, 2.3, 0, 7);
    ctx.fill();
  }
  ctx.fillStyle = '#c0392b';
  ctx.fillRect(x - 14, y - 6, w + 28, 34);
  ctx.fillStyle = '#fff7e6';
  ctx.font = '900 27px "Arial Black", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('★ MARMALADE GRAND PRIX ★', x + w / 2, y + 12);
  // Pennant flags along the roof edge, clear of the track.
  for (let i = 0; i <= 22; i++) {
    const bx = x - 6 + (i / 22) * (w + 12);
    const by = y + 30 + Math.sin((i / 22) * Math.PI * 4) * 3;
    ctx.fillStyle = shirts[i % shirts.length];
    ctx.beginPath();
    ctx.moveTo(bx - 8, by);
    ctx.lineTo(bx + 8, by);
    ctx.lineTo(bx, by + 15);
    ctx.fill();
  }
}

export function paintCircuit(circuit) {
  const cv = document.createElement('canvas');
  cv.width = WORLD_W;
  cv.height = WORLD_H;
  const ctx = cv.getContext('2d');
  const rnd = mulberry(20261223);

  // Grass with mowing stripes.
  const grass = ctx.createLinearGradient(0, 0, WORLD_W, WORLD_H);
  grass.addColorStop(0, '#4d9247');
  grass.addColorStop(0.55, '#41853e');
  grass.addColorStop(1, '#38753a');
  ctx.fillStyle = grass;
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  ctx.save();
  ctx.translate(WORLD_W / 2, WORLD_H / 2);
  ctx.rotate(-0.5);
  ctx.fillStyle = 'rgba(255,255,235,0.055)';
  for (let x = -2200; x < 2200; x += 190) ctx.fillRect(x, -1600, 95, 3200);
  ctx.restore();
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(0,60,0,0.10)' : 'rgba(220,255,190,0.08)';
    ctx.fillRect(rnd() * WORLD_W, rnd() * WORLD_H, 3, 6);
  }

  // The pond in the north-west infield, with a sandy rim and umbrellas.
  ctx.fillStyle = '#e8d29a';
  ctx.beginPath();
  ctx.ellipse(1010, 560, 300, 168, -0.25, 0, 7);
  ctx.fill();
  const water = ctx.createRadialGradient(950, 500, 60, 1010, 560, 320);
  water.addColorStop(0, '#5ec8d8');
  water.addColorStop(1, '#2a7fa8');
  ctx.fillStyle = water;
  ctx.beginPath();
  ctx.ellipse(1010, 560, 272, 142, -0.25, 0, 7);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 3;
  for (let i = 0; i < 9; i++) {
    const wx = 830 + rnd() * 360, wy = 470 + rnd() * 180;
    ctx.beginPath();
    ctx.arc(wx, wy, 14 + rnd() * 26, 0.3, 2.4);
    ctx.stroke();
  }
  for (const [ux, uy, c] of [[790, 680, '#e74c3c'], [1240, 660, '#f39c12'],
    [1180, 430, '#9b59b6']]) {
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.beginPath(); ctx.ellipse(ux + 8, uy + 10, 30, 12, 0, 0, 7); ctx.fill();
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.arc(ux, uy, 30, Math.PI, 0); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.arc(ux, uy, 30, Math.PI * 1.25, Math.PI * 1.5);
    ctx.lineTo(ux, uy); ctx.fill();
  }

  // Flower meadows.
  for (let i = 0; i < 700; i++) {
    const x = rnd() * WORLD_W, y = rnd() * WORLD_H;
    if (!circuit.clearOfTrack(x, y, 26)) continue;
    ctx.fillStyle = ['#ffd93d', '#ff8fab', '#ffffff', '#c39bd3'][(rnd() * 4) | 0];
    ctx.beginPath();
    ctx.arc(x, y, 2.6, 0, 7);
    ctx.fill();
  }

  // Sand runoff, red-and-white kerbs, then the asphalt itself.
  strokeTrack(ctx, circuit, TRACK_HALF * 2 + 64, '#dfc489');
  strokeTrack(ctx, circuit, TRACK_HALF * 2 + 30, '#f4f1e8');
  strokeTrack(ctx, circuit, TRACK_HALF * 2 + 30, '#d63a2f', [52, 52]);
  strokeTrack(ctx, circuit, TRACK_HALF * 2, '#3d424b');
  strokeTrack(ctx, circuit, 92, 'rgba(20,22,28,0.16)'); // polished racing line
  for (let i = 0; i < 5200; i++) {
    const p = circuit.pointAt(rnd() * circuit.len, (rnd() * 2 - 1) * (TRACK_HALF - 4));
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.14)';
    ctx.fillRect(p.x, p.y, 2.4, 2.4);
  }
  strokeTrack(ctx, circuit, 4, 'rgba(255,255,255,0.85)', null, TRACK_HALF - 7);
  strokeTrack(ctx, circuit, 4, 'rgba(255,255,255,0.85)', null, -TRACK_HALF + 7);
  strokeTrack(ctx, circuit, 5, 'rgba(255,240,200,0.45)', [34, 40]);

  // Painted direction chevrons before the tight corners.
  ctx.fillStyle = 'rgba(255,209,102,0.75)';
  for (const f of [0.24, 0.46, 0.66, 0.9]) {
    const p = circuit.pointAt(circuit.startDist + f * circuit.len, 0);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    for (const ox of [-26, 8]) {
      ctx.beginPath();
      ctx.moveTo(ox, -34); ctx.lineTo(ox + 30, 0); ctx.lineTo(ox, 34);
      ctx.lineTo(ox + 12, 0);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  // Item-crate pads: glowing rings the crates hover over.
  for (const d of circuit.crateRows) {
    for (const lat of [-52, 0, 52]) {
      const p = circuit.pointAt(d, lat);
      const glow = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, 34);
      glow.addColorStop(0, 'rgba(255,214,90,0.55)');
      glow.addColorStop(1, 'rgba(255,214,90,0)');
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(p.x, p.y, 34, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(255,214,90,0.9)';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 7]);
      ctx.beginPath(); ctx.arc(p.x, p.y, 25, 0, 7); ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Grid slots with numbers, then the chequered finish band.
  const slots = circuit.gridSlots();
  slots.forEach((s, i) => {
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(s.angle);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 4;
    ctx.strokeRect(-34, -24, 68, 48);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '900 26px "Arial Black", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), -52, 0);
    ctx.restore();
  });
  const fin = circuit.pointAt(circuit.startDist, 0);
  ctx.save();
  ctx.translate(fin.x, fin.y);
  ctx.rotate(fin.angle);
  const sq = (TRACK_HALF * 2) / 11;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 11; c++) {
      ctx.fillStyle = (r + c) % 2 ? '#14161a' : '#f7f7f2';
      ctx.fillRect(-sq * 1.5 + r * sq, -TRACK_HALF + c * sq, sq, sq);
    }
  }
  ctx.restore();

  grandstand(ctx, rnd, circuit);

  // Orange groves in rows on the infield, pines scattered outside.
  for (let gx = 1280; gx <= 1760; gx += 96) {
    for (let gy = 620; gy <= 1080; gy += 96) {
      const x = gx + (rnd() - 0.5) * 22, y = gy + (rnd() - 0.5) * 22;
      if (circuit.clearOfTrack(x, y, 58)) tree(ctx, rnd, x, y, 40, true);
    }
  }
  for (let i = 0; i < 190; i++) {
    const x = 40 + rnd() * (WORLD_W - 80);
    const y = 40 + rnd() * (WORLD_H - 200);
    if (y > 1480 && x > 380 && x < 1260) continue; // keep the grandstand clear
    if (circuit.clearOfTrack(x, y, 52)) {
      tree(ctx, rnd, x, y, 26 + rnd() * 30, rnd() < 0.35);
    }
  }

  // Corner marshal posts with flags.
  for (const f of [0.1, 0.3, 0.5, 0.72, 0.94]) {
    const p = circuit.pointAt(circuit.startDist + f * circuit.len, TRACK_HALF + 52);
    ctx.fillStyle = '#f4f1e8';
    ctx.fillRect(p.x - 17, p.y - 13, 34, 26);
    ctx.fillStyle = '#d63a2f';
    ctx.fillRect(p.x - 17, p.y - 13, 34, 7);
    ctx.strokeStyle = '#5a4632';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(p.x + 20, p.y + 12);
    ctx.lineTo(p.x + 20, p.y - 34);
    ctx.stroke();
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.moveTo(p.x + 20, p.y - 34);
    ctx.lineTo(p.x + 44, p.y - 27);
    ctx.lineTo(p.x + 20, p.y - 20);
    ctx.fill();
  }
  return cv;
}
