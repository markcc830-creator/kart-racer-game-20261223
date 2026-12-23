// Marmalade Grand Prix — a pseudo-3D kart racer around the Citrus
// Coast Circuit. Eight karts, three laps, item crates, drift boost.
// Input: arrows / WASD to drive, SPACE to use an item, P pause, M mute.

import { buildTrack, findSegment, trackLength, SEG_LEN, ROAD_WIDTH } from './track.js';
import { RACERS, drawKart } from './karts.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;

const CAM_HEIGHT = 1150;
const CAM_DEPTH = 0.84;               // 1 / tan(fov/2)
const PLAYER_Z = CAM_HEIGHT * CAM_DEPTH;
const DRAW_DIST = 160;                // segments drawn ahead
const MAX_SPEED = SEG_LEN * 60;       // units per second
const LAPS = 3;
const CENTRIFUGAL = 0.31;

const segments = buildTrack();
const TRACK_LEN = trackLength(segments);

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const overlap = (x1, w1, x2, w2, pct = 1) => {
  const half = pct / 2;
  return !(x1 + w1 * half < x2 - w2 * half || x1 - w1 * half > x2 + w2 * half);
};
const fmtTime = (s) => {
  if (!isFinite(s)) return '--:--.-';
  const m = Math.floor(s / 60), sec = s - m * 60;
  return `${m}:${sec.toFixed(1).padStart(4, '0')}`;
};

// ---------------------------------------------------------------- audio
let audio = null, muted = false;
function ensureAudio() {
  if (audio || muted) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ac = new AC();
    const osc = ac.createOscillator(); osc.type = 'sawtooth';
    const gain = ac.createGain(); gain.gain.value = 0;
    const filter = ac.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 700;
    osc.connect(filter).connect(gain).connect(ac.destination);
    osc.start();
    audio = { ac, osc, gain };
  } catch { /* sound is optional */ }
}
function blip(freq, dur = 0.12, type = 'square', vol = 0.06) {
  if (!audio || muted) return;
  const { ac } = audio;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
  o.connect(g).connect(ac.destination);
  o.start(); o.stop(ac.currentTime + dur);
}
const fanfare = () => [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => blip(f, 0.22, 'triangle', 0.09), i * 130));

// ---------------------------------------------------------------- state
const ITEMS = ['pepper', 'shield', 'jam', 'star'];
const ITEM_LABEL = { pepper: 'TURBO PEPPER', shield: 'BUBBLE SHIELD', jam: 'JAM SLICK', star: 'STARFRUIT' };

let game;
function newRace() {
  const karts = RACERS.map((r, i) => ({
    ...r, number: i + 1, isPlayer: i === 0,
    z: 0, offset: 0, speed: 0, lap: 1, progress: 0,
    skill: i === 0 ? 1 : 0.9 + ((i * 37) % 10) / 90,
    wobble: i * 1.7, item: null, boost: 0, shield: 0, spin: 0,
    finished: false, finishTime: Infinity, bestLap: Infinity, lapStart: 0,
  }));
  // Grid: two columns, player starts 4th.
  const gridOrder = [1, 2, 3, 0, 4, 5, 6, 7];
  gridOrder.forEach((kartIdx, slot) => {
    const k = karts[kartIdx];
    k.z = (Math.floor(slot / 2) * 3 + 4) * SEG_LEN;
    k.offset = slot % 2 === 0 ? -0.42 : 0.42;
    k.progress = k.z;
  });
  segments.forEach((s) => { s.karts = []; s.crates.forEach((c) => { c.taken = false; }); });
  game = {
    state: 'title', karts, player: karts[0],
    position: 0, skyOffset: 0, hillOffset: 0,
    time: 0, countdown: 3.6, message: '', messageT: 0,
    slicks: [], paused: false, steerVis: 0,
  };
  updateStandings();
}
newRace();

function say(text, secs = 2.2) { game.message = text; game.messageT = secs; }

function updateStandings() {
  const sorted = [...game.karts].sort((a, b) =>
    (b.finished - a.finished) || (a.finishTime - b.finishTime) || (b.progress - a.progress));
  sorted.forEach((k, i) => { k.place = i + 1; });
  return sorted;
}

// ---------------------------------------------------------------- input
const keys = {};
addEventListener('keydown', (e) => {
  keys[e.key.toLowerCase()] = true;
  ensureAudio();
  if (e.key === ' ') { e.preventDefault(); useItem(game.player); }
  if (e.key.toLowerCase() === 'p' && game.state === 'racing') game.paused = !game.paused;
  if (e.key.toLowerCase() === 'm') { muted = !muted; if (audio) audio.gain.gain.value = 0; }
  if (e.key === 'Enter') {
    if (game.state === 'title' || game.state === 'finished') startCountdown();
  }
});
addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener('pointerdown', () => {
  ensureAudio();
  if (game.state === 'title' || game.state === 'finished') startCountdown();
});

function startCountdown() {
  newRace();
  game.state = 'countdown';
  game.countdown = 3.6;
}

// ---------------------------------------------------------------- items
function grantItem(kart) {
  // Position-weighted: leaders get defence, trailers get speed.
  const pool = kart.place <= 2 ? ['shield', 'jam', 'pepper']
    : kart.place >= 6 ? ['star', 'pepper', 'pepper', 'shield']
    : ITEMS;
  kart.item = pool[Math.floor(Math.random() * pool.length)];
  if (kart.isPlayer) { say(`Got ${ITEM_LABEL[kart.item]} — SPACE to use`); blip(880, 0.1); }
}
function useItem(kart) {
  if (!kart.item || game.state !== 'racing' || kart.spin > 0) return;
  const item = kart.item; kart.item = null;
  if (item === 'pepper') { kart.boost = Math.max(kart.boost, 1.6); if (kart.isPlayer) blip(520, 0.25, 'sawtooth', 0.05); }
  if (item === 'star') { kart.boost = Math.max(kart.boost, 2.6); kart.shield = Math.max(kart.shield, 2.6); if (kart.isPlayer) fanfare(); }
  if (item === 'shield') { kart.shield = Math.max(kart.shield, 6); if (kart.isPlayer) blip(660, 0.18, 'sine', 0.08); }
  if (item === 'jam') {
    game.slicks.push({ z: kart.z - SEG_LEN * 1.5, offset: kart.offset, owner: kart, ttl: 25 });
    if (kart.isPlayer) say('Jam slick dropped!');
  }
}

// ---------------------------------------------------------------- update
function updateKart(kart, dt) {
  const seg = findSegment(segments, kart.z);
  const speedPct = kart.speed / MAX_SPEED;
  if (kart.boost > 0) kart.boost -= dt;
  if (kart.shield > 0) kart.shield -= dt;
  if (kart.spin > 0) kart.spin -= dt;

  let steer = 0, throttle = 0, braking = false;
  if (kart.isPlayer && game.state === 'racing') {
    steer = (keys['arrowleft'] || keys['a'] ? -1 : 0) + (keys['arrowright'] || keys['d'] ? 1 : 0);
    throttle = (keys['arrowup'] || keys['w']) ? 1 : 0;
    braking = !!(keys['arrowdown'] || keys['s']);
    game.steerVis = lerp(game.steerVis, steer, Math.min(1, dt * 10));
  } else if (!kart.isPlayer) {
    // AI: aim for a racing line, brake for sharp bends, dodge karts.
    const look = findSegment(segments, kart.z + SEG_LEN * 14);
    let target = clamp(-look.curve * 0.16, -0.62, 0.62) + Math.sin(game.time * 0.5 + kart.wobble) * 0.14;
    for (const other of game.karts) {
      if (other === kart) continue;
      const dz = other.progress - kart.progress;
      if (dz > 0 && dz < SEG_LEN * 3 && Math.abs(other.offset - kart.offset) < 0.42) {
        target = clamp(other.offset + (kart.offset < other.offset ? -0.55 : 0.55), -0.85, 0.85);
      }
    }
    steer = clamp((target - kart.offset) * 2.4, -1, 1);
    const bend = Math.abs(look.curve);
    const cornerSpeed = MAX_SPEED * kart.skill * (bend > 3.4 ? 0.52 : bend > 2.4 ? 0.66 : bend > 1.4 ? 0.8 : 0.96);
    // Mild rubber-banding keeps the pack honest but beatable.
    const gap = game.player.progress - kart.progress;
    const rubber = clamp(1 + gap / (TRACK_LEN * 2.2), 0.94, 1.05);
    throttle = kart.speed < cornerSpeed * rubber ? 1 : 0;
    braking = kart.speed > cornerSpeed * rubber * 1.12;
    if (kart.item && Math.random() < dt * 0.25) useItem(kart);
  }

  const dx = dt * 2.1 * speedPct;
  kart.offset += steer * dx;
  kart.offset -= dx * speedPct * seg.curve * CENTRIFUGAL;

  const topSpeed = MAX_SPEED * (kart.boost > 0 ? 1.45 : 1) * (kart.isPlayer ? 1 : kart.skill);
  if (kart.spin > 0) kart.speed = Math.max(0, kart.speed - MAX_SPEED * dt * 1.4);
  else if (throttle) kart.speed += MAX_SPEED * dt * (kart.boost > 0 ? 0.85 : 0.42);
  else kart.speed -= MAX_SPEED * dt * 0.22;
  if (braking) kart.speed -= MAX_SPEED * dt * 0.9;
  if (Math.abs(kart.offset) > 1 && kart.speed > MAX_SPEED * 0.32) {
    kart.speed -= MAX_SPEED * dt * 0.75; // grass drag
  }
  kart.speed = clamp(kart.speed, 0, topSpeed);
  kart.offset = clamp(kart.offset, -2.4, 2.4);

  // Collisions with roadside sprites slow you to a crawl.
  for (const spr of seg.sprites) {
    if (spr.kind === 'gantry') continue;
    if (overlap(kart.offset, 0.62, spr.offset, 0.7, 0.8) && kart.speed > MAX_SPEED * 0.25) {
      kart.speed = MAX_SPEED * 0.22;
      if (kart.isPlayer) { say('Ouch!'); blip(140, 0.2, 'square', 0.08); }
    }
  }
  // Kart-to-kart bumps.
  for (const other of game.karts) {
    if (other === kart) continue;
    const dz = other.progress - kart.progress;
    if (dz > 0 && dz < SEG_LEN * 0.9 && overlap(kart.offset, 0.62, other.offset, 0.62, 0.85)) {
      if (kart.boost > 0 && other.shield <= 0 && other.spin <= 0) {
        other.spin = 1.1; other.speed *= 0.35;
        if (kart.isPlayer) say(`Bumped ${other.name} into a spin!`);
      } else if (kart.speed > other.speed) {
        kart.speed = other.speed * 0.92;
        kart.offset += (kart.offset < other.offset ? -1 : 1) * dt * 1.6;
      }
    }
  }
  // Item crates.
  if (!kart.item) {
    for (const crate of seg.crates) {
      if (!crate.taken && overlap(kart.offset, 0.62, crate.offset, 0.4, 0.9)) {
        crate.taken = true;
        grantItem(kart);
      }
    }
  }
  // Jam slicks.
  for (const slick of game.slicks) {
    if (slick.owner === kart) continue;
    const dz = Math.abs(((kart.z - slick.z) % TRACK_LEN + TRACK_LEN) % TRACK_LEN);
    if (dz < SEG_LEN * 0.6 && Math.abs(kart.offset - slick.offset) < 0.4 && kart.shield <= 0 && kart.spin <= 0) {
      kart.spin = 1.3; kart.speed *= 0.3;
      if (kart.isPlayer) { say('Jam slick! Spinning!'); blip(220, 0.3, 'sawtooth', 0.07); }
    }
  }

  const prevLap = Math.floor(kart.progress / TRACK_LEN);
  kart.z = (kart.z + kart.speed * dt) % TRACK_LEN;
  kart.progress += kart.speed * dt;
  const nowLap = Math.floor(kart.progress / TRACK_LEN);
  if (nowLap > prevLap && !kart.finished) {
    const lapTime = game.time - kart.lapStart;
    if (kart.lapStart > 0) kart.bestLap = Math.min(kart.bestLap, lapTime);
    kart.lapStart = game.time;
    kart.lap = nowLap + 1;
    if (nowLap >= LAPS) {
      kart.finished = true;
      kart.finishTime = game.time;
      if (kart.isPlayer) { game.state = 'finished'; fanfare(); }
    } else if (kart.isPlayer) {
      say(kart.lap === LAPS ? 'Final lap!' : `Lap ${kart.lap} of ${LAPS}`);
      blip(1047, 0.15, 'triangle', 0.08);
    }
  }
}

function update(dt) {
  if (game.state === 'countdown') {
    const before = Math.ceil(game.countdown);
    game.countdown -= dt;
    const after = Math.ceil(game.countdown);
    if (after !== before && after > 0) blip(440, 0.12);
    if (game.countdown <= 0) { game.state = 'racing'; game.time = 0; say('GO!', 1.2); blip(880, 0.3, 'triangle', 0.1); }
    return;
  }
  if (game.state !== 'racing' && game.state !== 'finished') return;
  if (game.paused) return;
  if (game.state === 'racing') game.time += dt;
  for (const kart of game.karts) {
    if (game.state === 'finished' && kart.isPlayer) {
      kart.speed = Math.max(0, kart.speed - MAX_SPEED * dt * 0.4);
      kart.z = (kart.z + kart.speed * dt) % TRACK_LEN;
      kart.progress += kart.speed * dt;
    } else {
      updateKart(kart, dt);
    }
  }
  game.slicks = game.slicks.filter((s) => (s.ttl -= dt) > 0);
  updateStandings();
  if (game.messageT > 0) game.messageT -= dt;
  const playerSeg = findSegment(segments, game.player.z);
  game.skyOffset += playerSeg.curve * (game.player.speed / MAX_SPEED) * dt * 0.6;
  game.hillOffset += playerSeg.curve * (game.player.speed / MAX_SPEED) * dt * 1.4;
  if (audio && !muted) {
    audio.osc.frequency.value = 55 + (game.player.speed / MAX_SPEED) * 165 + (game.player.boost > 0 ? 40 : 0);
    audio.gain.gain.value = game.state === 'racing' ? 0.018 : 0;
  }
}

// ---------------------------------------------------------------- render
function project(p, cameraX, cameraY, cameraZ) {
  p.camera.x = (p.world.x || 0) - cameraX;
  p.camera.y = p.world.y - cameraY;
  p.camera.z = p.world.z - cameraZ;
  p.screen.scale = CAM_DEPTH / Math.max(1, p.camera.z);
  p.screen.x = Math.round(W / 2 + p.screen.scale * p.camera.x * W / 2);
  p.screen.y = Math.round(H / 2 - p.screen.scale * p.camera.y * H / 2);
  p.screen.w = Math.round(p.screen.scale * ROAD_WIDTH * W / 2);
}

function polygon(x1, y1, x2, y2, x3, y3, x4, y4, colour) {
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.lineTo(x4, y4);
  ctx.closePath(); ctx.fill();
}

const COL = {
  skyTop: '#7ec8e3', skyMid: '#bfe8f5', skyLow: '#fdf3d8',
  sea: '#3d9db8', hillFar: '#7fb069', hillNear: '#588157',
  grassA: '#8fce62', grassB: '#84c25a',
  roadA: '#6c757d', roadB: '#656d74',
  rumbleA: '#e63946', rumbleB: '#f8f9fa',
  lane: '#f8f9fa', fog: '#dff3f9',
};

function drawBackground() {
  const grad = ctx.createLinearGradient(0, 0, 0, H * 0.62);
  grad.addColorStop(0, COL.skyTop); grad.addColorStop(0.7, COL.skyMid); grad.addColorStop(1, COL.skyLow);
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  // Sun
  const sunX = W * 0.78 - (game.skyOffset * 40 % W);
  ctx.fillStyle = '#fff3b0';
  ctx.beginPath(); ctx.arc(sunX, H * 0.16, 44, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,243,176,0.35)';
  ctx.beginPath(); ctx.arc(sunX, H * 0.16, 70, 0, Math.PI * 2); ctx.fill();
  // Clouds
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (let i = 0; i < 7; i++) {
    const cx = ((i * 337 - game.skyOffset * 90) % (W + 300) + W + 300) % (W + 300) - 150;
    const cy = 40 + (i % 3) * 46;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 74, 20, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 44, cy + 6, 52, 16, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // Sea band + hills (two parallax layers)
  ctx.fillStyle = COL.sea; ctx.fillRect(0, H * 0.5, W, H * 0.09);
  drawHills(COL.hillFar, H * 0.52, 54, game.skyOffset * 160, 0.9);
  drawHills(COL.hillNear, H * 0.56, 76, game.hillOffset * 260, 1.7);
}
function drawHills(colour, baseY, amp, offset, freq) {
  ctx.fillStyle = colour;
  ctx.beginPath(); ctx.moveTo(0, baseY);
  for (let x = 0; x <= W; x += 16) {
    const y = baseY - Math.abs(Math.sin((x + offset) * 0.004 * freq)) * amp
      - Math.sin((x + offset) * 0.011 * freq) * amp * 0.3;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(W, baseY + 4); ctx.lineTo(0, baseY + 4);
  ctx.closePath(); ctx.fill();
}

function drawSprite(kind, x, y, scale, extra = {}) {
  const s = scale * W / 2; // pixels per world unit
  ctx.save(); ctx.translate(x, y);
  if (kind === 'orange-tree' || kind === 'palm') {
    const trunkH = 1500 * s, canopyR = (kind === 'palm' ? 620 : 780) * s;
    ctx.fillStyle = '#7a4a21';
    ctx.fillRect(-40 * s, -trunkH, 80 * s, trunkH);
    ctx.fillStyle = kind === 'palm' ? '#2b8a3e' : '#386641';
    ctx.beginPath(); ctx.arc(0, -trunkH - canopyR * 0.55, canopyR, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = kind === 'palm' ? '#37b24d' : '#40916c';
    ctx.beginPath(); ctx.arc(-canopyR * 0.35, -trunkH - canopyR * 0.85, canopyR * 0.62, 0, Math.PI * 2); ctx.fill();
    if (kind === 'orange-tree') {
      ctx.fillStyle = '#f08c00';
      for (let i = 0; i < 9; i++) {
        const a = i * 2.4, r = canopyR * (0.35 + (i % 3) * 0.22);
        ctx.beginPath(); ctx.arc(Math.cos(a) * r, -trunkH - canopyR * 0.55 + Math.sin(a) * r * 0.8, Math.max(1.5, 95 * s), 0, Math.PI * 2); ctx.fill();
      }
    }
  } else if (kind === 'billboard') {
    const bw = 2600 * s, bh = 1250 * s;
    ctx.fillStyle = '#5a3d1e';
    ctx.fillRect(-bw * 0.36, -bh * 0.75, 90 * s, bh * 0.75);
    ctx.fillRect(bw * 0.36 - 90 * s, -bh * 0.75, 90 * s, bh * 0.75);
    ctx.fillStyle = '#e8590c';
    ctx.fillRect(-bw / 2, -bh * 1.75, bw, bh);
    ctx.fillStyle = '#fff3e0';
    ctx.fillRect(-bw / 2 + 60 * s, -bh * 1.75 + 60 * s, bw - 120 * s, bh - 120 * s);
    ctx.fillStyle = '#d9480f';
    ctx.font = `800 ${Math.max(6, bh * 0.42)}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(extra.text || 'MARMALADE', 0, -bh * 1.25);
  } else if (kind === 'grandstand') {
    const gw = 5200 * s, gh = 1900 * s;
    ctx.fillStyle = '#e9ecef'; ctx.fillRect(-gw / 2, -gh, gw, gh);
    ctx.fillStyle = '#c92a2a'; ctx.fillRect(-gw / 2 - 200 * s, -gh - 320 * s, gw + 400 * s, 320 * s);
    const cols = ['#e8590c', '#1971c2', '#f2c94c', '#2b8a3e', '#d6336c'];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 26; c++) {
      ctx.fillStyle = cols[(r * 7 + c * 3) % cols.length];
      ctx.beginPath();
      ctx.arc(-gw / 2 + (c + 0.5) * gw / 26, -gh + (r + 0.7) * gh / 6, Math.max(1, 85 * s), 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'lighthouse') {
    const lh = 4200 * s, lw = 780 * s;
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = i % 2 ? '#f8f9fa' : '#e63946';
      const wAt = lw * (1 - i * 0.09);
      ctx.fillRect(-wAt / 2, -lh * (i + 1) / 5, wAt, lh / 5);
    }
    ctx.fillStyle = '#343a40'; ctx.fillRect(-lw * 0.34, -lh - 420 * s, lw * 0.68, 420 * s);
    ctx.fillStyle = '#ffe066';
    ctx.beginPath(); ctx.arc(0, -lh - 210 * s, 190 * s, 0, Math.PI * 2); ctx.fill();
  } else if (kind === 'gantry') {
    const gw = ROAD_WIDTH * 2.5 * s, gh = 2400 * s;
    ctx.fillStyle = '#343a40';
    ctx.fillRect(-gw / 2, -gh, 160 * s, gh);
    ctx.fillRect(gw / 2 - 160 * s, -gh, 160 * s, gh);
    ctx.fillStyle = '#212529'; ctx.fillRect(-gw / 2, -gh - 620 * s, gw, 620 * s);
    // Chequer band
    const sq = gw / 24;
    for (let i = 0; i < 24; i++) for (let r = 0; r < 2; r++) {
      ctx.fillStyle = (i + r) % 2 ? '#212529' : '#f8f9fa';
      ctx.fillRect(-gw / 2 + i * sq, -gh - 620 * s + r * 150 * s, sq, 150 * s);
    }
    ctx.fillStyle = '#ffd43b';
    ctx.font = `800 ${Math.max(8, 340 * s)}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('MARMALADE GRAND PRIX', 0, -gh - 160 * s);
  }
  ctx.restore();
}

function drawCrate(x, y, scale, spin) {
  const s = scale * W / 2;
  const size = 620 * s;
  const bob = Math.sin(spin + performance.now() / 280) * 90 * s;
  ctx.save(); ctx.translate(x, y - size * 0.7 + bob);
  ctx.fillStyle = 'rgba(20,30,20,0.3)';
  ctx.beginPath(); ctx.ellipse(0, size * 0.75 - bob, size * 0.55, size * 0.16, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#f08c00';
  ctx.fillRect(-size / 2, -size / 2, size, size);
  ctx.fillStyle = '#e8590c';
  ctx.fillRect(-size / 2, -size * 0.14, size, size * 0.28);
  ctx.fillRect(-size * 0.14, -size / 2, size * 0.28, size);
  ctx.fillStyle = '#fff3e0';
  ctx.font = `800 ${Math.max(7, size * 0.62)}px system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('?', 0, size * 0.03);
  ctx.restore();
}

function render() {
  drawBackground();
  const player = game.player;
  const baseSeg = findSegment(segments, game.position);
  const basePct = (game.position % SEG_LEN) / SEG_LEN;
  const playerSeg = findSegment(segments, player.z);
  const playerPct = (player.z % SEG_LEN) / SEG_LEN;
  const playerY = lerp(playerSeg.p1.world.y, playerSeg.p2.world.y, playerPct);

  let maxY = H;
  let x = 0, dx = -(baseSeg.curve * basePct);

  // Place karts into segments for drawing.
  segments.forEach((s) => { s.karts = []; });
  for (const kart of game.karts) {
    if (!kart.isPlayer) findSegment(segments, kart.z).karts.push(kart);
  }

  for (let n = 0; n < DRAW_DIST; n++) {
    const seg = segments[(baseSeg.index + n) % segments.length];
    seg.looped = seg.index < baseSeg.index;
    seg.fog = Math.pow(n / DRAW_DIST, 2) * 0.85;
    seg.clip = maxY;
    const camZ = game.position - (seg.looped ? TRACK_LEN : 0);
    project(seg.p1, player.offset * ROAD_WIDTH - x, playerY + CAM_HEIGHT, camZ);
    project(seg.p2, player.offset * ROAD_WIDTH - x - dx, playerY + CAM_HEIGHT, camZ);
    x += dx; dx += seg.curve;
    if (seg.p1.camera.z <= CAM_DEPTH || seg.p2.screen.y >= seg.p1.screen.y || seg.p2.screen.y >= maxY) continue;

    const alt = Math.floor(seg.index / 3) % 2;
    const grass = alt ? COL.grassA : COL.grassB;
    const rumble = alt ? COL.rumbleA : COL.rumbleB;
    const road = alt ? COL.roadA : COL.roadB;
    ctx.fillStyle = grass;
    ctx.fillRect(0, seg.p2.screen.y, W, seg.p1.screen.y - seg.p2.screen.y);
    const r1 = seg.p1.screen.w * 1.14, r2 = seg.p2.screen.w * 1.14;
    polygon(seg.p1.screen.x - r1, seg.p1.screen.y, seg.p1.screen.x + r1, seg.p1.screen.y,
      seg.p2.screen.x + r2, seg.p2.screen.y, seg.p2.screen.x - r2, seg.p2.screen.y, rumble);
    polygon(seg.p1.screen.x - seg.p1.screen.w, seg.p1.screen.y, seg.p1.screen.x + seg.p1.screen.w, seg.p1.screen.y,
      seg.p2.screen.x + seg.p2.screen.w, seg.p2.screen.y, seg.p2.screen.x - seg.p2.screen.w, seg.p2.screen.y, road);
    if (alt) {
      const lw1 = seg.p1.screen.w * 0.025, lw2 = seg.p2.screen.w * 0.025;
      for (const laneX of [-0.34, 0.34]) {
        polygon(seg.p1.screen.x + laneX * seg.p1.screen.w - lw1, seg.p1.screen.y,
          seg.p1.screen.x + laneX * seg.p1.screen.w + lw1, seg.p1.screen.y,
          seg.p2.screen.x + laneX * seg.p2.screen.w + lw2, seg.p2.screen.y,
          seg.p2.screen.x + laneX * seg.p2.screen.w - lw2, seg.p2.screen.y, COL.lane);
      }
    }
    // Start/finish chequer line
    if (seg.index === 2) {
      const cols = 12;
      for (let i = 0; i < cols; i++) {
        ctx.fillStyle = i % 2 ? '#212529' : '#f8f9fa';
        const x1 = seg.p1.screen.x - seg.p1.screen.w + (2 * seg.p1.screen.w * i) / cols;
        const x2 = seg.p1.screen.x - seg.p1.screen.w + (2 * seg.p1.screen.w * (i + 1)) / cols;
        const x3 = seg.p2.screen.x - seg.p2.screen.w + (2 * seg.p2.screen.w * (i + 1)) / cols;
        const x4 = seg.p2.screen.x - seg.p2.screen.w + (2 * seg.p2.screen.w * i) / cols;
        polygon(x1, seg.p1.screen.y, x2, seg.p1.screen.y, x3, seg.p2.screen.y, x4, seg.p2.screen.y, ctx.fillStyle);
      }
    }
    maxY = seg.p1.screen.y;
  }

  // Sprites, crates, slicks and rival karts, far to near.
  for (let n = DRAW_DIST - 1; n >= 0; n--) {
    const seg = segments[(baseSeg.index + n) % segments.length];
    for (const spr of seg.sprites) {
      const scale = seg.p1.screen.scale;
      const sx = seg.p1.screen.x + scale * spr.offset * ROAD_WIDTH * W / 2;
      const sy = seg.p1.screen.y;
      if (sy > seg.clip + 4 && spr.kind !== 'gantry') continue;
      drawSprite(spr.kind, sx, sy, scale, spr);
    }
    for (const crate of seg.crates) {
      if (crate.taken) continue;
      const scale = seg.p1.screen.scale;
      const sx = seg.p1.screen.x + scale * crate.offset * ROAD_WIDTH * W / 2;
      if (seg.p1.screen.y > seg.clip + 4) continue;
      drawCrate(sx, seg.p1.screen.y, scale, crate.spin);
    }
    for (const slick of game.slicks) {
      if (findSegment(segments, slick.z) !== seg) continue;
      const scale = seg.p1.screen.scale;
      const sx = seg.p1.screen.x + scale * slick.offset * ROAD_WIDTH * W / 2;
      const sw = scale * ROAD_WIDTH * 0.5 * W / 2;
      ctx.fillStyle = 'rgba(201,42,42,0.75)';
      ctx.beginPath(); ctx.ellipse(sx, seg.p1.screen.y, sw, sw * 0.22, 0, 0, Math.PI * 2); ctx.fill();
    }
    for (const kart of seg.karts) {
      const scale = seg.p1.screen.scale;
      const pct = (kart.z % SEG_LEN) / SEG_LEN;
      const sx = lerp(seg.p1.screen.x, seg.p2.screen.x, pct)
        + scale * kart.offset * ROAD_WIDTH * W / 2;
      const sy = lerp(seg.p1.screen.y, seg.p2.screen.y, pct);
      if (sy > seg.clip + 6) continue;
      const kw = scale * ROAD_WIDTH * 0.34 * W / 2;
      if (kw < 4) continue;
      const spinAngle = kart.spin > 0 ? Math.sin(performance.now() / 60) * 0.7 : 0;
      ctx.save();
      ctx.translate(sx, sy); ctx.rotate(spinAngle); ctx.translate(-sx, -sy);
      drawKart(ctx, sx, sy, kw, kart, 0, Math.sin(performance.now() / 90 + kart.wobble) * kw * 0.008, kart.number);
      ctx.restore();
      if (kart.shield > 0) {
        ctx.strokeStyle = 'rgba(116,192,252,0.8)'; ctx.lineWidth = Math.max(1.5, kw * 0.02);
        ctx.beginPath(); ctx.arc(sx, sy - kw * 0.34, kw * 0.52, 0, Math.PI * 2); ctx.stroke();
      }
      if (kw > 46) {
        ctx.fillStyle = 'rgba(20,30,45,0.75)';
        ctx.font = `700 ${Math.max(10, kw * 0.13)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(kart.name, sx, sy - kw * 0.78);
      }
    }
    if (seg.fog > 0.03) {
      ctx.fillStyle = `rgba(223,243,249,${seg.fog * 0.55})`;
      ctx.fillRect(0, seg.p2.screen.y, W, seg.p1.screen.y - seg.p2.screen.y);
    }
  }

  // Player kart, big in frame.
  const bounce = Math.sin(performance.now() / 70) * (player.speed / MAX_SPEED) * 2.2;
  const px = W / 2 - game.steerVis * 14;
  const py = H - 26 + bounce;
  if (player.boost > 0) {
    ctx.fillStyle = 'rgba(255,146,43,0.85)';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(px + s * 62, py - 44);
      ctx.lineTo(px + s * 84, py - 6 + Math.random() * 14);
      ctx.lineTo(px + s * 44, py - 14);
      ctx.closePath(); ctx.fill();
    }
  }
  const spinAngle = player.spin > 0 ? Math.sin(performance.now() / 55) * 0.8 : 0;
  ctx.save();
  ctx.translate(px, py); ctx.rotate(spinAngle + game.steerVis * 0.045); ctx.translate(-px, -py);
  drawKart(ctx, px, py, 300, player, game.steerVis, 0, player.number);
  ctx.restore();
  if (player.shield > 0) {
    ctx.strokeStyle = 'rgba(116,192,252,0.85)'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(px, py - 102, 158, 0, Math.PI * 2); ctx.stroke();
  }

  drawHud();
  if (game.state === 'title') drawTitle();
  if (game.state === 'countdown') drawCountdown();
  if (game.state === 'finished') drawResults();
  if (game.paused) centreText('PAUSED — P to resume', 44);
}

function panel(x, y, w, h, alpha = 0.62) {
  ctx.fillStyle = `rgba(16,28,42,${alpha})`;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(255,212,59,0.55)'; ctx.lineWidth = 2; ctx.stroke();
}

function drawHud() {
  const player = game.player;
  if (game.state === 'title') return;
  // Position + lap, top left
  panel(22, 20, 250, 104);
  ctx.fillStyle = '#ffd43b'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = '800 52px system-ui, sans-serif';
  ctx.fillText(`${player.place}${['st', 'nd', 'rd'][player.place - 1] || 'th'}`, 40, 78);
  ctx.fillStyle = '#f8f9fa'; ctx.font = '700 24px system-ui, sans-serif';
  ctx.fillText(`LAP ${Math.min(player.lap, LAPS)}/${LAPS}`, 150, 62);
  ctx.font = '600 19px system-ui, sans-serif'; ctx.fillStyle = '#ced4da';
  ctx.fillText(fmtTime(game.time), 150, 92);
  // Standings, top right
  const sorted = [...game.karts].sort((a, b) => a.place - b.place);
  panel(W - 232, 20, 210, 34 + sorted.length * 27);
  ctx.font = '700 19px system-ui, sans-serif';
  sorted.forEach((k, i) => {
    ctx.fillStyle = k.isPlayer ? '#ffd43b' : '#e9ecef';
    ctx.fillText(`${i + 1}. ${k.name}`, W - 212, 56 + i * 27);
    ctx.fillStyle = k.body;
    ctx.beginPath(); ctx.arc(W - 52, 49 + i * 27, 8, 0, Math.PI * 2); ctx.fill();
  });
  // Speedo, bottom right
  panel(W - 252, H - 128, 230, 106);
  const kmh = Math.round(player.speed / MAX_SPEED * 132);
  ctx.fillStyle = '#f8f9fa'; ctx.font = '800 54px system-ui, sans-serif'; ctx.textAlign = 'right';
  ctx.fillText(String(kmh), W - 110, H - 58);
  ctx.font = '700 20px system-ui, sans-serif'; ctx.fillStyle = '#ced4da';
  ctx.fillText('km/h', W - 42, H - 58);
  ctx.fillStyle = '#343a40'; ctx.fillRect(W - 232, H - 44, 190, 12);
  ctx.fillStyle = player.boost > 0 ? '#ff922b' : '#ffd43b';
  ctx.fillRect(W - 232, H - 44, 190 * clamp(player.speed / (MAX_SPEED * 1.45), 0, 1), 12);
  // Item slot, bottom left
  panel(22, H - 128, 230, 106);
  ctx.textAlign = 'left'; ctx.fillStyle = '#ced4da'; ctx.font = '700 17px system-ui, sans-serif';
  ctx.fillText('ITEM', 40, H - 96);
  ctx.fillStyle = player.item ? '#ffd43b' : '#868e96';
  ctx.font = '800 25px system-ui, sans-serif';
  ctx.fillText(player.item ? ITEM_LABEL[player.item] : '— empty —', 40, H - 62);
  ctx.fillStyle = '#ced4da'; ctx.font = '600 16px system-ui, sans-serif';
  ctx.fillText(player.item ? 'SPACE to use' : 'Grab an orange crate', 40, H - 38);
  // Message
  if (game.messageT > 0 && game.message) {
    ctx.textAlign = 'center';
    ctx.font = '800 40px system-ui, sans-serif';
    ctx.lineWidth = 7; ctx.strokeStyle = 'rgba(16,28,42,0.8)';
    ctx.strokeText(game.message, W / 2, 128);
    ctx.fillStyle = '#ffe066';
    ctx.fillText(game.message, W / 2, 128);
  }
}

function centreText(text, size, y = H / 2) {
  ctx.textAlign = 'center';
  ctx.font = `800 ${size}px system-ui, sans-serif`;
  ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(16,28,42,0.85)';
  ctx.strokeText(text, W / 2, y);
  ctx.fillStyle = '#ffe066';
  ctx.fillText(text, W / 2, y);
}

function drawTitle() {
  panel(W / 2 - 430, 86, 860, 300, 0.72);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ff922b'; ctx.font = '800 76px system-ui, sans-serif';
  ctx.fillText('MARMALADE', W / 2, 178);
  ctx.fillStyle = '#ffd43b'; ctx.font = '800 64px system-ui, sans-serif';
  ctx.fillText('GRAND PRIX', W / 2, 248);
  ctx.fillStyle = '#f8f9fa'; ctx.font = '600 24px system-ui, sans-serif';
  ctx.fillText('Citrus Coast Circuit · 8 karts · 3 laps · item crates', W / 2, 296);
  ctx.fillStyle = '#ced4da'; ctx.font = '600 21px system-ui, sans-serif';
  ctx.fillText('Arrows / WASD drive · SPACE item · P pause · M mute', W / 2, 332);
  centreText('Press ENTER to race', 36, 452);
}

function drawCountdown() {
  const n = Math.ceil(game.countdown);
  // Start lights
  panel(W / 2 - 150, 92, 300, 92, 0.8);
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = n <= 3 - i ? '#e63946' : '#495057';
    ctx.beginPath(); ctx.arc(W / 2 - 84 + i * 84, 138, 30, 0, Math.PI * 2); ctx.fill();
  }
  if (n > 0) centreText(String(n), 110, 330);
}

function drawResults() {
  const sorted = [...game.karts].sort((a, b) => a.place - b.place);
  panel(W / 2 - 330, 120, 660, 470, 0.82);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd43b'; ctx.font = '800 52px system-ui, sans-serif';
  const place = game.player.place;
  ctx.fillText(place === 1 ? 'CHAMPION!' : `Finished ${place}${['st', 'nd', 'rd'][place - 1] || 'th'}`, W / 2, 196);
  ctx.font = '700 24px system-ui, sans-serif'; ctx.fillStyle = '#f8f9fa';
  ctx.fillText(`Your time ${fmtTime(game.player.finishTime)} · best lap ${fmtTime(game.player.bestLap)}`, W / 2, 238);
  ctx.textAlign = 'left'; ctx.font = '700 25px system-ui, sans-serif';
  sorted.forEach((k, i) => {
    const y = 292 + i * 36;
    ctx.fillStyle = k.isPlayer ? '#ffd43b' : '#e9ecef';
    ctx.fillText(`${i + 1}. ${k.name}`, W / 2 - 250, y);
    ctx.fillStyle = k.body;
    ctx.beginPath(); ctx.arc(W / 2 - 282, y - 8, 10, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ced4da'; ctx.textAlign = 'right';
    ctx.fillText(k.finished ? fmtTime(k.finishTime) : `lap ${Math.min(k.lap, LAPS)}`, W / 2 + 250, y);
    ctx.textAlign = 'left';
  });
  centreText('ENTER to race again', 30, 640);
}

// ---------------------------------------------------------------- scenes
// Screenshot presets: pose a real race state, no stepping.
const scene = new URLSearchParams(location.search).get('scene');
function poseScene(name) {
  newRace();
  const p = game.player;
  if (name === 'grid') {
    game.state = 'countdown'; game.countdown = 2.4;
    game.position = p.z - PLAYER_Z;
  } else if (name === 'boost') {
    game.state = 'racing'; game.time = 74.2; p.lap = 2; p.place = 2;
    p.z = TRACK_LEN * 0.42; p.progress = TRACK_LEN + p.z; p.speed = MAX_SPEED * 1.3; p.boost = 1.2; p.offset = -0.18;
    game.position = p.z - PLAYER_Z;
    placeRivals(p.progress, [-2600, 1800, 4200, -5200, 6800, -8400, 9600]);
    say('TURBO PEPPER!', 3);
  } else if (name === 'pickup') {
    game.state = 'racing'; game.time = 41.6; p.lap = 1; p.place = 5;
    const crateSeg = segments.find((s) => s.crates.length && s.index > 40);
    p.z = crateSeg.index * SEG_LEN - SEG_LEN * 9;
    p.progress = p.z; p.speed = MAX_SPEED * 0.82; p.offset = 0.1; p.item = 'shield';
    game.position = p.z - PLAYER_Z;
    placeRivals(p.progress, [2400, 4600, -2200, 7000, -4800, 9400, -7600]);
    say('Got BUBBLE SHIELD — SPACE to use', 3);
  } else if (name === 'finish') {
    game.state = 'finished'; game.time = 168.4;
    p.lap = 3; p.finished = true; p.finishTime = 168.4; p.bestLap = 54.7;
    p.z = SEG_LEN * 8; p.progress = TRACK_LEN * LAPS + p.z; p.speed = MAX_SPEED * 0.4;
    game.position = p.z - PLAYER_Z;
    placeRivals(p.progress, [-3200, -6100, -9400, -12800, -16200, -19800, -23500]);
    game.karts.forEach((k, i) => { if (!k.isPlayer && i < 4) { k.finished = true; k.finishTime = 168.4 + i * 2.3 + 1.8; } });
  }
  updateStandings();
  if (name === 'finish') game.player.place = 1;
  if (name === 'boost') game.player.place = 2;
  if (name === 'pickup') game.player.place = 5;
}
function placeRivals(playerProgress, gaps) {
  let gi = 0;
  for (const kart of game.karts) {
    if (kart.isPlayer) continue;
    kart.progress = playerProgress + gaps[gi++];
    kart.z = ((kart.progress % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
    kart.lap = clamp(Math.floor(kart.progress / TRACK_LEN) + 1, 1, LAPS);
    kart.speed = MAX_SPEED * 0.85;
    kart.offset = [-0.45, 0.4, -0.15, 0.55, -0.6, 0.2, -0.3][gi % 7];
  }
}
if (scene) poseScene(scene);

// ---------------------------------------------------------------- loop
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!scene) {
    update(dt);
    game.position = game.player.z - PLAYER_Z;
    if (game.position < 0) game.position += TRACK_LEN;
  }
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
