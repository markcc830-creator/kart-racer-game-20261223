// Marmalade Grand Prix — eight karts, three laps of the Citrus Coast
// Circuit, item crates full of turbo peppers and very sticky jam.
// Everything is drawn in code on one canvas; the circuit itself is
// pre-painted by circuit.js and every sound is synthesized in sound.js.
//
// Drive: WASD / arrows · Drift: Shift (hold through a corner, release
// for a boost) · Use item: Space or click · Pause: P · Mute: M ·
// Restart: R. Finish all three laps ahead of the seven rivals.

import { Circuit, paintCircuit, TRACK_HALF, WORLD_W, WORLD_H } from './circuit.js';
import { Sound } from './sound.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const DEMO = params.has('demo');
const FAST = Math.min(12, Math.max(1, Number(params.get('fast')) || 1));

const LAPS = 3;
const PLAYER_MAX = 652;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, f) => a + (b - a) * f;
const TAU = Math.PI * 2;

function angleWrap(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}

function fmtTime(t) {
  if (!isFinite(t)) return '--:--.-';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];

const RACERS = [
  { name: 'Pip', color: '#e74c3c', trim: '#f7dc6f', skill: 0.968 },
  { name: 'Noa', color: '#2471a3', trim: '#aed6f1', skill: 0.956 },
  { name: 'Bram', color: '#229954', trim: '#f9e79f', skill: 0.962 },
  { name: 'YOU', color: '#ff7f11', trim: '#fff3e0', skill: 1 },
  { name: 'Suki', color: '#af7ac5', trim: '#f5cba7', skill: 0.95 },
  { name: 'Otto', color: '#16a085', trim: '#d1f2eb', skill: 0.942 },
  { name: 'Faye', color: '#ec407a', trim: '#fce4ec', skill: 0.947 },
  { name: 'Milo', color: '#5d6d7e', trim: '#f39c12', skill: 0.936 },
];

const ITEMS = {
  turbo: { label: 'TURBO PEPPER', color: '#e63b2e' },
  jam: { label: 'JAM SLICK', color: '#8e44ad' },
  shield: { label: 'BUBBLE SHIELD', color: '#35b6d9' },
  star: { label: 'STARFRUIT', color: '#f7b731' },
};

const circuit = new Circuit();
const trackPaint = paintCircuit(circuit);
const sound = new Sound();

const game = {
  state: 'title', // title | countdown | race | finished
  paused: false,
  time: 0,
  raceTime: 0,
  countdown: 0,
  countdownBeep: 4,
  karts: [],
  crates: [],
  slicks: [],
  particles: [],
  popups: [],
  banner: null,
  bannerT: 0,
  camera: { x: 640, y: 1340 },
  shake: 0,
  finishShownAt: 0,
  helpT: 14,
  frozen: false,
};

function makeKart(def, slotIndex, slot) {
  return {
    ...def,
    number: slotIndex + 1,
    isPlayer: def.name === 'YOU',
    x: slot.x, y: slot.y, angle: slot.angle,
    vx: 0, vy: 0, vf: 0, vl: 0,
    dist: circuit.nearest(slot.x, slot.y, circuit.startDist - 400).dist,
    total: -78 - Math.floor(slotIndex / 2) * 92,
    lateral: 0, off: 0,
    lap: 1, lapStart: 0, lastLap: Infinity, bestLap: Infinity,
    item: null, itemAge: 0,
    boostT: 0, shieldT: 0, starT: 0, spinT: 0,
    drifting: false, driftCharge: 0, steerVis: 0,
    finished: false, finishTime: Infinity,
    seed: slotIndex * 1.618 + 0.7,
    wrongWayT: 0, bumpCool: 0,
  };
}

function setupRace() {
  const slots = circuit.gridSlots();
  game.karts = RACERS.map((def, i) => makeKart(def, i, slots[i]));
  game.crates = [];
  for (const d of circuit.crateRows) {
    for (const lat of [-52, 0, 52]) {
      const p = circuit.pointAt(d, lat);
      game.crates.push({
        x: p.x, y: p.y, dist: d, lat,
        active: true, respawnT: 0, phase: (d + lat) * 0.01,
      });
    }
  }
  game.slicks = [];
  game.particles = [];
  game.popups = [];
  game.raceTime = 0;
  game.banner = null;
  game.helpT = 14;
  const player = game.karts[3];
  game.camera.x = player.x + 130;
  game.camera.y = player.y - 40;
}

function player() {
  return game.karts.find((k) => k.isPlayer);
}

function standings() {
  return [...game.karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.total - a.total;
  });
}

function positionOf(kart) {
  return standings().indexOf(kart) + 1;
}

function showBanner(text, sub = '', color = '#ffd166') {
  game.banner = { text, sub, color };
  game.bannerT = 2.4;
}

function popup(x, y, text, color = '#ffffff') {
  game.popups.push({ x, y, text, color, life: 1.5, maxLife: 1.5 });
}

function burst(x, y, count, colors, speed = 190, size = 5, life = 0.7) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * TAU;
    const v = speed * (0.3 + Math.random() * 0.9);
    game.particles.push({
      x, y,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40,
      life: life * (0.6 + Math.random() * 0.7),
      maxLife: life,
      size: size * (0.6 + Math.random() * 0.9),
      color: colors[(Math.random() * colors.length) | 0],
      drag: 2.4, fall: 260,
    });
  }
}

// ---- Input ---------------------------------------------------------------

const keys = new Set();
let itemQueued = false;

function startRace() {
  setupRace();
  game.state = 'countdown';
  game.countdown = 3.4;
  game.countdownBeep = 4;
  game.paused = false;
}

addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) {
    e.preventDefault();
  }
  sound.unlock();
  keys.add(k);
  if (k === ' ' || k === 'e') itemQueued = true;
  if (k === 'm') popup(player().x, player().y - 60,
    sound.toggleMute() ? 'SOUND OFF' : 'SOUND ON', '#aed6f1');
  if ((k === 'p' || k === 'escape') &&
      (game.state === 'race' || game.state === 'countdown')) {
    game.paused = !game.paused;
  }
  if (k === 'enter' && game.state === 'title') startRace();
  if (k === 'r' && game.state !== 'title') startRace();
});

addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());

canvas.addEventListener('pointerdown', () => {
  sound.unlock();
  if (game.state === 'title') startRace();
  else if (game.state === 'finished' && game.time - game.finishShownAt > 1) {
    startRace();
  } else itemQueued = true;
});

function playerInput() {
  if (DEMO) return aiInput(player());
  return {
    throttle: keys.has('arrowup') || keys.has('w'),
    brake: keys.has('arrowdown') || keys.has('s'),
    steer: (keys.has('arrowright') || keys.has('d') ? 1 : 0) -
      (keys.has('arrowleft') || keys.has('a') ? 1 : 0),
    drift: keys.has('shift'),
  };
}

// ---- Items ---------------------------------------------------------------

function grantItem(kart) {
  const pos = positionOf(kart);
  const roll = Math.random();
  let item;
  if (pos <= 2) item = roll < 0.45 ? 'jam' : roll < 0.8 ? 'shield' : 'turbo';
  else if (pos <= 5) {
    item = roll < 0.4 ? 'turbo' : roll < 0.65 ? 'jam' :
      roll < 0.88 ? 'shield' : 'star';
  } else item = roll < 0.52 ? 'turbo' : roll < 0.8 ? 'star' : 'shield';
  kart.item = item;
  kart.itemAge = 0;
  if (kart.isPlayer) {
    sound.pickup();
    popup(kart.x, kart.y - 54, ITEMS[item].label + '!', ITEMS[item].color);
  }
  burst(kart.x, kart.y - 10, 16, ['#ffd166', '#fff3e0', ITEMS[item].color],
    150, 4.5, 0.55);
}

function useItem(kart) {
  if (!kart.item || kart.spinT > 0) return;
  const item = kart.item;
  kart.item = null;
  if (item === 'turbo') {
    kart.boostT = Math.max(kart.boostT, 1.7);
    if (kart.isPlayer) { sound.boost(); popup(kart.x, kart.y - 54, 'TURBO!', '#ff8c42'); }
  } else if (item === 'jam') {
    const bx = kart.x - Math.cos(kart.angle) * 48;
    const by = kart.y - Math.sin(kart.angle) * 48;
    game.slicks.push({ x: bx, y: by, age: 0, owner: kart, wobble: Math.random() * TAU });
    if (kart.isPlayer) { sound.splat(); popup(kart.x, kart.y - 54, 'JAM AWAY!', '#c39bd3'); }
  } else if (item === 'shield') {
    kart.shieldT = 7;
    if (kart.isPlayer) { sound.shield(); popup(kart.x, kart.y - 54, 'BUBBLE UP!', '#7fdcf5'); }
  } else if (item === 'star') {
    kart.starT = 4.5;
    kart.boostT = Math.max(kart.boostT, 0.6);
    if (kart.isPlayer) { sound.boost(); popup(kart.x, kart.y - 54, 'STARFRUIT!', '#f7b731'); }
  }
}

// ---- Kart physics --------------------------------------------------------

function driveKart(kart, input, dt) {
  const near = circuit.nearest(kart.x, kart.y, kart.dist);
  kart.lateral = near.lateral;
  kart.off = near.off;
  const offroad = kart.off > TRACK_HALF + 8;

  let maxSpeed = (kart.isPlayer ? PLAYER_MAX : PLAYER_MAX * kart.skill);
  if (kart.starT > 0) maxSpeed = Math.max(maxSpeed, 806);
  else if (kart.boostT > 0) maxSpeed = Math.max(maxSpeed, 838);
  if (offroad && kart.starT <= 0) maxSpeed = Math.min(maxSpeed, 298);

  const fx = Math.cos(kart.angle), fy = Math.sin(kart.angle);
  const rx = -fy, ry = fx;
  let vf = kart.vx * fx + kart.vy * fy;
  let vl = kart.vx * rx + kart.vy * ry;

  const wantDrift = input.drift && Math.abs(input.steer) > 0.1 &&
    vf > 300 && kart.spinT <= 0;
  if (wantDrift && !kart.drifting) kart.driftCharge = 0;
  if (!wantDrift && kart.drifting && kart.driftCharge > 0.5) {
    kart.boostT = Math.max(kart.boostT,
      Math.min(1.7, 0.65 + kart.driftCharge * 0.55));
    if (kart.isPlayer) {
      sound.boost();
      popup(kart.x, kart.y - 54, 'DRIFT BOOST!', '#ffb347');
    }
  }
  kart.drifting = wantDrift;
  if (kart.drifting) {
    kart.driftCharge += dt;
    if (Math.random() < 0.75) {
      const spark = kart.driftCharge > 1.1 ? '#ff8c42' : '#6ec6ff';
      game.particles.push({
        x: kart.x - fx * 22 + (Math.random() - 0.5) * 22,
        y: kart.y - fy * 22 + (Math.random() - 0.5) * 22,
        vx: -fx * 90 + (Math.random() - 0.5) * 130,
        vy: -fy * 90 + (Math.random() - 0.5) * 130,
        life: 0.34, maxLife: 0.34, size: 3.6, color: spark, drag: 1.5, fall: 0,
      });
    }
  }

  if (kart.spinT > 0) {
    kart.spinT -= dt;
    kart.angle += 10.5 * dt * (kart.spinDir || 1);
    vf *= Math.exp(-2.6 * dt);
    vl *= Math.exp(-2.6 * dt);
  } else {
    const steerAuthority = clamp(Math.abs(vf) / 240, 0, 1) *
      (vf < -5 ? -1 : 1);
    const turnRate = 2.62 * (kart.drifting ? 1.5 : 1);
    kart.angle += input.steer * turnRate * steerAuthority * dt;
    kart.steerVis = lerp(kart.steerVis, input.steer, 1 - Math.exp(-12 * dt));
  }

  if (input.throttle && kart.spinT <= 0) {
    const pull = kart.boostT > 0 || kart.starT > 0 ? 620 : 452;
    vf += pull * dt * clamp(1.12 - vf / (maxSpeed * 1.22), 0, 1.2);
  } else if (input.brake && kart.spinT <= 0) {
    vf -= (vf > 30 ? 660 : 330) * dt;
    vf = Math.max(vf, -178);
  } else {
    vf -= vf * 0.42 * dt;
  }
  if (vf > maxSpeed) vf -= (vf - maxSpeed) * Math.min(1, 2.6 * dt);
  if (offroad) {
    vf -= vf * 0.85 * dt;
    if (Math.abs(vf) > 120 && Math.random() < 0.5) {
      game.particles.push({
        x: kart.x - fx * 20, y: kart.y - fy * 20,
        vx: -fx * 70 + (Math.random() - 0.5) * 90,
        vy: -fy * 70 + (Math.random() - 0.5) * 90,
        life: 0.55, maxLife: 0.55, size: 6,
        color: 'rgba(146,110,66,0.55)', drag: 2, fall: 60,
      });
    }
  }

  const grip = kart.drifting ? 2.1 : offroad ? 6.5 : 9.5;
  vl *= Math.exp(-grip * dt);

  const nfx = Math.cos(kart.angle), nfy = Math.sin(kart.angle);
  kart.vx = nfx * vf + (-nfy) * vl;
  kart.vy = nfy * vf + nfx * vl;
  kart.vf = vf;
  kart.vl = vl;
  kart.x = clamp(kart.x + kart.vx * dt, 36, WORLD_W - 36);
  kart.y = clamp(kart.y + kart.vy * dt, 36, WORLD_H - 36);

  // Exhaust puffs, and boost flames handled in the draw step.
  if (input.throttle && Math.random() < 0.4) {
    game.particles.push({
      x: kart.x - nfx * 27, y: kart.y - nfy * 27,
      vx: -nfx * 60, vy: -nfy * 60,
      life: 0.4, maxLife: 0.4, size: 4,
      color: 'rgba(230,235,240,0.4)', drag: 2, fall: -30,
    });
  }
  if (kart.starT > 0) {
    game.particles.push({
      x: kart.x + (Math.random() - 0.5) * 30,
      y: kart.y + (Math.random() - 0.5) * 30,
      vx: 0, vy: -26, life: 0.5, maxLife: 0.5, size: 4.4,
      color: `hsl(${(game.time * 420 + Math.random() * 90) % 360} 95% 65%)`,
      drag: 1, fall: 0,
    });
  }

  // Progress along the circuit, unwrapped so laps simply add up.
  const after = circuit.nearest(kart.x, kart.y, kart.dist);
  let delta = after.dist - kart.dist;
  if (delta > circuit.len / 2) delta -= circuit.len;
  if (delta < -circuit.len / 2) delta += circuit.len;
  kart.dist = after.dist;
  kart.total += delta;

  kart.boostT = Math.max(0, kart.boostT - dt);
  kart.shieldT = Math.max(0, kart.shieldT - dt);
  kart.starT = Math.max(0, kart.starT - dt);
  kart.bumpCool = Math.max(0, kart.bumpCool - dt);
  if (kart.item) kart.itemAge += dt;
}

// ---- Rival AI --------------------------------------------------------------

function aiInput(kart) {
  const speed = Math.abs(kart.vf);
  const look = 120 + speed * 0.42;
  const ahead = circuit.pointAt(kart.dist + look, 0);
  // Racing line: swing wide of the bend, plus a personal wander so the
  // pack does not drive in single file.
  let offset = clamp(-ahead.curve * 300, -54, 54) +
    Math.sin(game.raceTime * 0.16 + kart.seed * 7) * 17;
  // Steer around the kart directly ahead, and around jam slicks.
  for (const other of game.karts) {
    if (other === kart) continue;
    const gap = other.total - kart.total;
    if (gap > 6 && gap < 150 && Math.abs(other.lateral - offset) < 46) {
      offset += (offset <= other.lateral ? -52 : 52);
    }
  }
  for (const slick of game.slicks) {
    const dx = slick.x - kart.x, dy = slick.y - kart.y;
    const fwd = dx * Math.cos(kart.angle) + dy * Math.sin(kart.angle);
    if (fwd > 30 && fwd < 210 && Math.abs(dx) + Math.abs(dy) < 300) {
      const side = dx * -Math.sin(kart.angle) + dy * Math.cos(kart.angle);
      offset += side > 0 ? -58 : 58;
    }
  }
  offset = clamp(offset, -62, 62);
  const target = circuit.pointAt(kart.dist + look, offset);
  const diff = angleWrap(Math.atan2(target.y - kart.y, target.x - kart.x) -
    kart.angle);

  // Brake for the bend ahead; gentle rubber-banding keeps the race close.
  let bend = 0;
  for (const probe of [90, 170, 260, 360]) {
    bend = Math.max(bend,
      Math.abs(circuit.pointAt(kart.dist + probe, 0).curve));
  }
  const rubber = kart.isPlayer ? 1 :
    1 + clamp((player().total - kart.total) / 11000, -0.04, 0.035);
  const cornerSpeed = PLAYER_MAX * kart.skill * rubber *
    clamp(1.12 - bend * 1.05, 0.52, 1.0);
  const recovering = kart.off > TRACK_HALF + 30;

  // Item habits: shield and star at once, turbo on a straight, jam when
  // somebody is close behind.
  if (kart.item && kart.itemAge > 0.7 && kart.spinT <= 0) {
    const behind = game.karts.some((o) => o !== kart &&
      kart.total - o.total > 0 && kart.total - o.total < 260);
    if (kart.item === 'shield' || kart.item === 'star') useItem(kart);
    else if (kart.item === 'turbo' && bend < 0.22 && !recovering) useItem(kart);
    else if (kart.item === 'jam' && behind) useItem(kart);
    else if (kart.itemAge > 9) useItem(kart);
  }

  return {
    throttle: Math.abs(diff) < 1.15 && kart.vf < cornerSpeed + 26,
    brake: (Math.abs(diff) > 1.5 && speed > 200) || kart.vf > cornerSpeed + 95,
    steer: clamp(diff * 2.35, -1, 1),
    drift: bend > 0.58 && speed > 400 && Math.abs(diff) > 0.24,
  };
}

// ---- Race update -----------------------------------------------------------

function collideKarts() {
  const karts = game.karts;
  for (let i = 0; i < karts.length; i++) {
    for (let j = i + 1; j < karts.length; j++) {
      const a = karts[i], b = karts[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > 48 * 48 || d2 === 0) continue;
      const d = Math.sqrt(d2);
      const push = (48 - d) / 2;
      const nx = dx / d, ny = dy / d;
      a.x -= nx * push; a.y -= ny * push;
      b.x += nx * push; b.y += ny * push;
      const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (rel < 0) {
        a.vx += nx * rel * 0.42; a.vy += ny * rel * 0.42;
        b.vx -= nx * rel * 0.42; b.vy -= ny * rel * 0.42;
      }
      // A starfruit kart barges rivals into a spin.
      for (const [star, victim] of [[a, b], [b, a]]) {
        if (star.starT > 0 && victim.spinT <= 0 && victim.shieldT <= 0 &&
            victim.bumpCool <= 0) {
          victim.spinT = 1.05;
          victim.spinDir = Math.random() < 0.5 ? -1 : 1;
          victim.bumpCool = 2;
          burst(victim.x, victim.y, 18, ['#f7b731', '#ffffff'], 210, 5, 0.6);
          if (victim.isPlayer) { sound.spin(); game.shake = 9; }
        }
      }
      if ((a.isPlayer || b.isPlayer) && Math.abs(rel) > 130) {
        sound.bump();
        game.shake = Math.max(game.shake, 5);
      }
    }
  }
}

function updateCratesAndSlicks(dt) {
  for (const crate of game.crates) {
    if (!crate.active) {
      crate.respawnT -= dt;
      if (crate.respawnT <= 0) crate.active = true;
      continue;
    }
    for (const kart of game.karts) {
      if (kart.item || kart.finished) continue;
      if ((kart.x - crate.x) ** 2 + (kart.y - crate.y) ** 2 < 38 * 38) {
        crate.active = false;
        crate.respawnT = 7;
        grantItem(kart);
        break;
      }
    }
  }
  for (let i = game.slicks.length - 1; i >= 0; i--) {
    const slick = game.slicks[i];
    slick.age += dt;
    if (slick.age > 26) { game.slicks.splice(i, 1); continue; }
    for (const kart of game.karts) {
      if (kart === slick.owner && slick.age < 1.2) continue;
      if ((kart.x - slick.x) ** 2 + (kart.y - slick.y) ** 2 > 31 * 31) continue;
      if (kart.starT > 0) continue;
      game.slicks.splice(i, 1);
      if (kart.shieldT > 0) {
        kart.shieldT = 0;
        burst(kart.x, kart.y, 20, ['#7fdcf5', '#c39bd3'], 180, 5, 0.55);
        if (kart.isPlayer) {
          sound.shield();
          popup(kart.x, kart.y - 54, 'BUBBLE POPPED!', '#7fdcf5');
        }
      } else if (kart.spinT <= 0) {
        kart.spinT = 1.15;
        kart.spinDir = Math.random() < 0.5 ? -1 : 1;
        burst(kart.x, kart.y, 22, ['#8e44ad', '#c39bd3', '#5b2c6f'], 200, 6, 0.7);
        if (kart.isPlayer) {
          sound.spin();
          game.shake = 10;
          popup(kart.x, kart.y - 54, 'JAMMED!', '#c39bd3');
        } else if (slick.owner.isPlayer) {
          popup(kart.x, kart.y - 54, `${kart.name} SLIPPED!`, '#c39bd3');
        }
      }
      break;
    }
  }
}

function checkLaps(kart) {
  const lapNow = clamp(Math.floor(kart.total / circuit.len) + 1, 1, LAPS);
  if (kart.total >= LAPS * circuit.len && !kart.finished) {
    kart.finished = true;
    kart.finishTime = game.raceTime;
    const lapTime = game.raceTime - kart.lapStart;
    kart.lastLap = lapTime;
    kart.bestLap = Math.min(kart.bestLap, lapTime);
    if (kart.isPlayer) finishRace();
    else popup(kart.x, kart.y - 56, `${kart.name} FINISHED`, '#ffd166');
    return;
  }
  if (lapNow > kart.lap) {
    const lapTime = game.raceTime - kart.lapStart;
    kart.lastLap = lapTime;
    kart.bestLap = Math.min(kart.bestLap, lapTime);
    kart.lapStart = game.raceTime;
    kart.lap = lapNow;
    if (kart.isPlayer) {
      if (lapNow === LAPS) {
        showBanner('FINAL LAP!', 'Bring it home', '#ff8c42');
        sound.lap(true);
      } else {
        showBanner(`LAP ${lapNow}`, `Last lap ${fmtTime(lapTime)}`);
        sound.lap(false);
      }
    }
  }
}

function finishRace() {
  game.state = 'finished';
  game.finishShownAt = game.time;
  const pos = positionOf(player());
  sound.fanfare(pos === 1);
  showBanner(pos === 1 ? '🏆 YOU WIN!' : `FINISHED ${ORDINAL[pos - 1].toUpperCase()}`,
    `Time ${fmtTime(game.raceTime)} · Best lap ${fmtTime(player().bestLap)}`,
    pos === 1 ? '#ffd166' : '#aed6f1');
  const p = player();
  for (let i = 0; i < 3; i++) {
    burst(p.x + (i - 1) * 90, p.y - 40, 46,
      ['#ffd166', '#ff8c42', '#6ec6ff', '#ff8fab', '#7bed9f'], 330, 6, 1.5);
  }
  statusEl.textContent =
    `Finished ${ORDINAL[pos - 1]} in ${fmtTime(game.raceTime)}, ` +
    `best lap ${fmtTime(p.bestLap)}`;
}

function updateRace(dt) {
  game.raceTime += dt;
  game.helpT = Math.max(0, game.helpT - dt);
  if (itemQueued) {
    useItem(player());
    itemQueued = false;
  }
  for (const kart of game.karts) {
    const input = kart.isPlayer && game.state !== 'finished'
      ? playerInput() : aiInput(kart);
    driveKart(kart, input, dt);
  }
  collideKarts();
  updateCratesAndSlicks(dt);
  for (const kart of game.karts) checkLaps(kart);

  const p = player();
  const tangent = circuit.pointAt(p.dist, 0).angle;
  const headingAlong = Math.cos(angleWrap(p.angle - tangent)) * p.vf;
  p.wrongWayT = headingAlong < -60 ? p.wrongWayT + dt : 0;

  if (DEMO && (game.raceTime * 2 | 0) !== ((game.raceTime - dt) * 2 | 0)) {
    statusEl.textContent =
      `demo state=${game.state} lap=${p.lap} pos=${positionOf(p)} ` +
      `total=${Math.round(p.total)} time=${game.raceTime.toFixed(1)}`;
  }
}

function updateParticles(dt) {
  for (let i = game.particles.length - 1; i >= 0; i--) {
    const pt = game.particles[i];
    pt.life -= dt;
    if (pt.life <= 0) { game.particles.splice(i, 1); continue; }
    pt.vx *= Math.exp(-pt.drag * dt);
    pt.vy = pt.vy * Math.exp(-pt.drag * dt) + pt.fall * dt;
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
  }
  for (let i = game.popups.length - 1; i >= 0; i--) {
    const pop = game.popups[i];
    pop.life -= dt;
    pop.y -= 42 * dt;
    if (pop.life <= 0) game.popups.splice(i, 1);
  }
  game.bannerT = Math.max(0, game.bannerT - dt);
  game.shake = Math.max(0, game.shake - 26 * dt);
}

// ---- Drawing the world -----------------------------------------------------

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawSlick(slick) {
  ctx.save();
  ctx.translate(slick.x, slick.y);
  ctx.fillStyle = 'rgba(91,44,111,0.88)';
  for (let i = 0; i < 6; i++) {
    const a = slick.wobble + (i / 6) * TAU;
    ctx.beginPath();
    ctx.ellipse(Math.cos(a) * 13, Math.sin(a) * 10, 17, 12, a, 0, 7);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(142,68,173,0.95)';
  ctx.beginPath();
  ctx.ellipse(0, 0, 24, 17, 0.4, 0, 7);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.beginPath();
  ctx.ellipse(-8, -6, 8, 4, -0.5, 0, 7);
  ctx.fill();
  ctx.restore();
}

function drawCrate(crate) {
  if (!crate.active) return;
  const bob = Math.sin(game.time * 3.2 + crate.phase) * 5;
  const spin = Math.sin(game.time * 2.1 + crate.phase) * 0.16;
  ctx.save();
  ctx.translate(crate.x, crate.y);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(0, 16, 22, 8, 0, 0, 7);
  ctx.fill();
  ctx.translate(0, bob - 8);
  ctx.rotate(spin);
  const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 44);
  glow.addColorStop(0, 'rgba(255,214,90,0.5)');
  glow.addColorStop(1, 'rgba(255,214,90,0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(0, 0, 44, 0, 7); ctx.fill();
  const face = ctx.createLinearGradient(-20, -20, 20, 20);
  face.addColorStop(0, '#ffe29a');
  face.addColorStop(0.55, '#ffb347');
  face.addColorStop(1, '#f08c1a');
  ctx.fillStyle = face;
  roundRect(-21, -21, 42, 42, 9);
  ctx.fill();
  ctx.strokeStyle = '#9c5a08';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(156,90,8,0.65)';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(-21, 0); ctx.lineTo(21, 0);
  ctx.moveTo(0, -21); ctx.lineTo(0, 21);
  ctx.stroke();
  ctx.fillStyle = '#7a3b06';
  ctx.font = '900 30px "Arial Black", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', 0, 2);
  ctx.restore();
}

function drawKart(kart) {
  ctx.save();
  ctx.translate(kart.x, kart.y);

  // Shadow stays on the ground while the kart hops over kerbs.
  ctx.fillStyle = 'rgba(10,20,10,0.38)';
  ctx.beginPath();
  ctx.ellipse(5, 9, 31, 19, kart.angle, 0, 7);
  ctx.fill();

  if (kart.starT > 0) {
    ctx.strokeStyle = `hsl(${(game.time * 420) % 360} 95% 65%)`;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 40 + Math.sin(game.time * 9) * 3, 0, 7);
    ctx.stroke();
  }

  ctx.rotate(kart.angle);

  // Boost flames.
  if (kart.boostT > 0 || kart.starT > 0) {
    const flicker = 30 + Math.random() * 26;
    for (const oy of [-9, 9]) {
      const flame = ctx.createLinearGradient(-26, oy, -26 - flicker, oy);
      flame.addColorStop(0, 'rgba(255,240,180,0.95)');
      flame.addColorStop(0.45, 'rgba(255,140,40,0.9)');
      flame.addColorStop(1, 'rgba(230,57,43,0)');
      ctx.fillStyle = flame;
      ctx.beginPath();
      ctx.moveTo(-25, oy - 6);
      ctx.lineTo(-26 - flicker, oy);
      ctx.lineTo(-25, oy + 6);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Wheels; the fronts visibly steer.
  ctx.fillStyle = '#17191d';
  const wheel = (x, y, steer) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(steer);
    roundRect(-9, -5.5, 18, 11, 4);
    ctx.fill();
    ctx.fillStyle = '#c9ced6';
    ctx.beginPath(); ctx.arc(0, 0, 3.2, 0, 7); ctx.fill();
    ctx.fillStyle = '#17191d';
    ctx.restore();
  };
  wheel(17, -19, kart.steerVis * 0.5);
  wheel(17, 19, kart.steerVis * 0.5);
  wheel(-18, -20, 0);
  wheel(-18, 20, 0);

  // Body: tapered nose, side pods, seat and rear wing.
  ctx.fillStyle = kart.color;
  ctx.beginPath();
  ctx.moveTo(30, 0);
  ctx.quadraticCurveTo(28, -13, 12, -15);
  ctx.lineTo(-14, -17);
  ctx.quadraticCurveTo(-26, -16, -26, -7);
  ctx.lineTo(-26, 7);
  ctx.quadraticCurveTo(-26, 16, -14, 17);
  ctx.lineTo(12, 15);
  ctx.quadraticCurveTo(28, 13, 30, 0);
  ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.beginPath();
  ctx.ellipse(-2, 0, 24, 13, 0, 0, 7);
  ctx.fill();
  ctx.fillStyle = kart.trim;
  ctx.beginPath();
  ctx.moveTo(30, 0);
  ctx.quadraticCurveTo(27, -8, 16, -9);
  ctx.lineTo(16, 9);
  ctx.quadraticCurveTo(27, 8, 30, 0);
  ctx.fill();
  // Racing stripe and side pods.
  ctx.fillStyle = kart.trim;
  ctx.fillRect(-24, -3.4, 38, 6.8);
  ctx.fillStyle = kart.color;
  roundRect(-12, -21, 24, 8, 4); ctx.fill();
  roundRect(-12, 13, 24, 8, 4); ctx.fill();
  // Rear wing on struts.
  ctx.fillStyle = '#23262c';
  ctx.fillRect(-30, -8, 5, 4);
  ctx.fillRect(-30, 4, 5, 4);
  ctx.fillStyle = kart.color;
  roundRect(-35, -21, 9, 42, 3);
  ctx.fill();
  ctx.fillStyle = kart.trim;
  ctx.fillRect(-35, -21, 9, 5);
  ctx.fillRect(-35, 16, 9, 5);
  // Exhausts.
  ctx.fillStyle = '#9aa1ab';
  ctx.beginPath(); ctx.arc(-27, -9, 3.4, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.arc(-27, 9, 3.4, 0, 7); ctx.fill();

  // Driver: suit, arms to the wheel, helmet with visor and stripe.
  ctx.fillStyle = '#23262c';
  ctx.beginPath(); ctx.ellipse(-8, 0, 13, 11, 0, 0, 7); ctx.fill();
  ctx.fillStyle = kart.color;
  ctx.beginPath(); ctx.ellipse(-6, 0, 10.5, 9.5, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = kart.color;
  ctx.lineWidth = 5.5;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-2, -8); ctx.lineTo(8, -6); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-2, 8); ctx.lineTo(8, 6); ctx.stroke();
  ctx.strokeStyle = '#17191d';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(9, 0, 6.5, 0, 7); ctx.stroke();
  const helmet = ctx.createRadialGradient(-4, -4, 2, -4, 0, 12);
  helmet.addColorStop(0, '#ffffff');
  helmet.addColorStop(0.35, kart.trim);
  helmet.addColorStop(1, kart.color);
  ctx.fillStyle = helmet;
  ctx.beginPath(); ctx.arc(-4, 0, 10.5, 0, 7); ctx.fill();
  ctx.fillStyle = kart.color;
  ctx.fillRect(-14, -2.6, 20, 5.2);
  ctx.fillStyle = 'rgba(20,30,45,0.92)';
  ctx.beginPath();
  ctx.ellipse(3.5, 0, 4.6, 7.6, 0, -1.25, 1.25);
  ctx.fill();

  // Number roundel on the nose.
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(21, 0, 7.4, 0, 7); ctx.fill();
  ctx.fillStyle = '#23262c';
  ctx.font = '900 11px "Arial Black", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(kart.number), 21, 0.5);

  ctx.restore();

  // Bubble shield, drawn unrotated around the whole kart.
  if (kart.shieldT > 0) {
    const pulse = 42 + Math.sin(game.time * 6 + kart.seed) * 2.5;
    const bubble = ctx.createRadialGradient(
      kart.x - 14, kart.y - 16, 6, kart.x, kart.y, pulse);
    bubble.addColorStop(0, 'rgba(190,240,255,0.10)');
    bubble.addColorStop(0.8, 'rgba(90,200,240,0.16)');
    bubble.addColorStop(1, 'rgba(90,200,240,0.5)');
    ctx.fillStyle = bubble;
    ctx.beginPath(); ctx.arc(kart.x, kart.y, pulse, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(160,230,255,0.85)';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath();
    ctx.ellipse(kart.x - 17, kart.y - 21, 11, 5.5, -0.7, 0, 7);
    ctx.fill();
  }

  // Name plate; the player gets a bouncing marker instead.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (kart.isPlayer) {
    const bobY = Math.sin(game.time * 5) * 4;
    ctx.fillStyle = '#ffd166';
    ctx.strokeStyle = 'rgba(90,50,0,0.8)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(kart.x - 11, kart.y - 58 + bobY);
    ctx.lineTo(kart.x + 11, kart.y - 58 + bobY);
    ctx.lineTo(kart.x, kart.y - 42 + bobY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.font = '700 13px Arial, sans-serif';
    const w = ctx.measureText(kart.name).width + 14;
    ctx.fillStyle = 'rgba(18,24,20,0.62)';
    roundRect(kart.x - w / 2, kart.y - 52, w, 19, 9);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(kart.name, kart.x, kart.y - 42);
  }
}

// ---- HUD -------------------------------------------------------------------

function panel(x, y, w, h, alpha = 0.62) {
  ctx.fillStyle = `rgba(16,26,20,${alpha})`;
  roundRect(x, y, w, h, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.35)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
}

function drawItemIcon(item, cx, cy, scale = 1) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  if (item === 'turbo') {
    // A very confident chilli pepper.
    ctx.fillStyle = '#e63b2e';
    ctx.beginPath();
    ctx.moveTo(-4, -16);
    ctx.quadraticCurveTo(16, -8, 13, 10);
    ctx.quadraticCurveTo(10, 22, -8, 20);
    ctx.quadraticCurveTo(4, 8, -2, -4);
    ctx.quadraticCurveTo(-6, -12, -4, -16);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.ellipse(4, 2, 3.4, 9, 0.35, 0, 7);
    ctx.fill();
    ctx.strokeStyle = '#229954';
    ctx.lineWidth = 4.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-4, -15);
    ctx.quadraticCurveTo(-2, -23, 7, -24);
    ctx.stroke();
  } else if (item === 'jam') {
    ctx.fillStyle = '#8e44ad';
    roundRect(-13, -8, 26, 26, 6);
    ctx.fill();
    ctx.fillStyle = '#c39bd3';
    ctx.beginPath(); ctx.ellipse(-4, 2, 6, 10, 0.3, 0, 7); ctx.fill();
    ctx.fillStyle = '#d63a2f';
    roundRect(-15, -17, 30, 10, 4);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 4; i++) ctx.fillRect(-11 + i * 7, -17, 3.4, 10);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 13px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('JAM', 0, 8);
  } else if (item === 'shield') {
    const bubble = ctx.createRadialGradient(-7, -9, 3, 0, 0, 21);
    bubble.addColorStop(0, 'rgba(220,248,255,0.95)');
    bubble.addColorStop(0.7, 'rgba(90,200,240,0.45)');
    bubble.addColorStop(1, 'rgba(53,182,217,0.85)');
    ctx.fillStyle = bubble;
    ctx.beginPath(); ctx.arc(0, 0, 20, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.beginPath(); ctx.ellipse(-7, -10, 6, 3.4, -0.7, 0, 7); ctx.fill();
  } else if (item === 'star') {
    ctx.fillStyle = '#f7b731';
    ctx.strokeStyle = '#b9770e';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i / 10) * TAU;
      const r = i % 2 ? 10 : 21;
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#7a4a06';
    ctx.beginPath(); ctx.arc(-5, -2, 2.2, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(5, -2, 2.2, 0, 7); ctx.fill();
    ctx.strokeStyle = '#7a4a06';
    ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.arc(0, 3, 6, 0.25, Math.PI - 0.25); ctx.stroke();
  }
  ctx.restore();
}

function drawMinimap(x, y, w, h) {
  panel(x, y, w, h, 0.55);
  const sx = (w - 26) / WORLD_W;
  const sy = (h - 26) / WORLD_H;
  const s = Math.min(sx, sy);
  const ox = x + (w - WORLD_W * s) / 2;
  const oy = y + (h - WORLD_H * s) / 2;
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 7;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  circuit.pts.forEach((p, i) => {
    if (i % 4) return;
    const px = ox + p.x * s, py = oy + p.y * s;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.stroke();
  ctx.strokeStyle = '#3d424b';
  ctx.lineWidth = 4.4;
  ctx.stroke();
  const fin = circuit.pointAt(circuit.startDist, 0);
  ctx.fillStyle = '#ffd166';
  ctx.fillRect(ox + fin.x * s - 4, oy + fin.y * s - 4, 8, 8);
  for (const kart of game.karts) {
    if (kart.isPlayer) continue;
    ctx.fillStyle = kart.color;
    ctx.beginPath();
    ctx.arc(ox + kart.x * s, oy + kart.y * s, 4.4, 0, 7);
    ctx.fill();
  }
  const p = player();
  ctx.fillStyle = '#ff7f11';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(ox + p.x * s, oy + p.y * s, 6.4, 0, 7);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawStandings(x, y) {
  const rows = standings();
  panel(x, y, 178, 26 + rows.length * 24, 0.5);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = '800 13px Arial, sans-serif';
  ctx.fillStyle = '#ffd166';
  ctx.fillText('STANDINGS', x + 14, y + 15);
  rows.forEach((kart, i) => {
    const ry = y + 38 + i * 24;
    if (kart.isPlayer) {
      ctx.fillStyle = 'rgba(255,127,17,0.32)';
      roundRect(x + 6, ry - 10, 166, 20, 7);
      ctx.fill();
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 14px Arial, sans-serif';
    ctx.fillText(String(i + 1), x + 14, ry);
    ctx.fillStyle = kart.color;
    roundRect(x + 34, ry - 6, 18, 12, 4);
    ctx.fill();
    ctx.fillStyle = kart.isPlayer ? '#ffd9ae' : '#eef3ee';
    ctx.font = kart.isPlayer ? '900 14px Arial, sans-serif' : '700 14px Arial, sans-serif';
    ctx.fillText(kart.name, x + 60, ry);
    ctx.textAlign = 'right';
    ctx.font = '700 12px Arial, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    const gap = kart.finished ? fmtTime(kart.finishTime) :
      i === 0 ? '—' : `+${Math.max(0, (rows[0].total - kart.total) / 520).toFixed(1)}s`;
    ctx.fillText(gap, x + 166, ry);
    ctx.textAlign = 'left';
  });
}

function drawHUD(w, h) {
  const p = player();
  const pos = positionOf(p);
  ctx.textBaseline = 'middle';

  // Position, top left.
  panel(18, 16, 196, 92);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffd166';
  ctx.font = '900 52px "Arial Black", Arial, sans-serif';
  ctx.fillText(ORDINAL[pos - 1], 34, 58);
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.font = '800 19px Arial, sans-serif';
  ctx.fillText('/ 8', 138, 66);
  ctx.font = '700 13px Arial, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.fillText(pos === 1 ? 'LEADING THE PACK' : 'CHASE THEM DOWN', 36, 94);
  drawStandings(18, 120);

  // Lap and times, top right.
  panel(w - 232, 16, 214, 92);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 40px "Arial Black", Arial, sans-serif';
  ctx.fillText(`LAP ${p.lap}/${LAPS}`, w - 36, 50);
  ctx.font = '700 15px Arial, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.fillText(`TIME ${fmtTime(game.raceTime)}`, w - 36, 82);
  ctx.fillText(`BEST ${fmtTime(p.bestLap)}`, w - 36, 100);

  // Minimap, bottom left.
  drawMinimap(18, h - 176, 252, 158);

  // Item slot and speedometer, bottom right.
  panel(w - 318, h - 132, 128, 114, p.item ? 0.78 : 0.55);
  ctx.textAlign = 'center';
  if (p.item) {
    const pulse = 1 + Math.sin(game.time * 6) * 0.06;
    drawItemIcon(p.item, w - 254, h - 82, pulse);
    ctx.fillStyle = ITEMS[p.item].color;
    ctx.font = '900 14px Arial, sans-serif';
    ctx.fillText(ITEMS[p.item].label, w - 254, h - 38);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = '700 11px Arial, sans-serif';
    ctx.fillText('SPACE TO USE', w - 254, h - 23);
  } else {
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 2.4;
    ctx.setLineDash([7, 7]);
    roundRect(w - 282, h - 112, 56, 56, 12);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '900 26px Arial, sans-serif';
    ctx.fillText('?', w - 254, h - 83);
    ctx.font = '700 11px Arial, sans-serif';
    ctx.fillText('GRAB A CRATE', w - 254, h - 38);
  }

  panel(w - 176, h - 132, 158, 114);
  const kmh = Math.round(Math.abs(p.vf) * 0.21);
  ctx.fillStyle = p.boostT > 0 || p.starT > 0 ? '#ffb347' : '#ffffff';
  ctx.font = '900 46px "Arial Black", Arial, sans-serif';
  ctx.fillText(String(kmh), w - 97, h - 82);
  ctx.font = '800 14px Arial, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.fillText('km/h', w - 97, h - 46);
  // Speed bar.
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  roundRect(w - 158, h - 36, 122, 9, 5);
  ctx.fill();
  ctx.fillStyle = p.drifting ? '#6ec6ff' : '#ff8c42';
  const frac = clamp(Math.abs(p.vf) / 850, 0, 1);
  if (frac > 0.02) {
    roundRect(w - 158, h - 36, 122 * frac, 9, 5);
    ctx.fill();
  }
  if (p.drifting) {
    ctx.fillStyle = p.driftCharge > 1.1 ? '#ffb347' : '#6ec6ff';
    ctx.font = '900 13px Arial, sans-serif';
    ctx.fillText(p.driftCharge > 0.5 ? 'RELEASE FOR BOOST!' : 'DRIFTING…',
      w - 97, h - 118);
  }

  if (game.helpT > 0 && game.state === 'race') {
    ctx.globalAlpha = clamp(game.helpT, 0, 1);
    panel(w / 2 - 330, h - 52, 660, 36, 0.5);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 15px Arial, sans-serif';
    ctx.fillText('WASD / arrows drive · SHIFT drift · SPACE item · P pause · M mute',
      w / 2, h - 33);
    ctx.globalAlpha = 1;
  }

  if (p.wrongWayT > 0.45 && game.state === 'race') {
    ctx.fillStyle = '#ff5252';
    ctx.font = '900 44px "Arial Black", Arial, sans-serif';
    ctx.fillText('⚠ WRONG WAY!', w / 2, 128);
  }
}

// ---- Screens -----------------------------------------------------------------

function drawTitle(w, h) {
  const grad = ctx.createLinearGradient(0, 0, 0, h * 0.62);
  grad.addColorStop(0, 'rgba(24,42,30,0.88)');
  grad.addColorStop(1, 'rgba(24,42,30,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h * 0.62);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffd166';
  ctx.font = '900 24px Arial, sans-serif';
  ctx.fillText('🍊  CITRUS COAST CIRCUIT  🍊', w / 2, 52);
  ctx.font = '900 84px "Arial Black", Arial, sans-serif';
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(90,42,0,0.9)';
  ctx.strokeText('MARMALADE', w / 2, 122);
  ctx.fillStyle = '#ff8c1a';
  ctx.fillText('MARMALADE', w / 2, 122);
  ctx.strokeText('GRAND PRIX', w / 2, 204);
  ctx.fillStyle = '#fff3e0';
  ctx.fillText('GRAND PRIX', w / 2, 204);
  ctx.font = '700 21px Arial, sans-serif';
  ctx.fillStyle = '#ffe9c9';
  ctx.fillText('8 karts · 3 laps · turbo peppers, bubble shields and very sticky jam',
    w / 2, 262);

  const pulse = 1 + Math.sin(game.time * 4) * 0.03;
  ctx.save();
  ctx.translate(w / 2, h - 118);
  ctx.scale(pulse, pulse);
  ctx.fillStyle = '#ff7f11';
  roundRect(-210, -34, 420, 68, 34);
  ctx.fill();
  ctx.strokeStyle = '#fff3e0';
  ctx.lineWidth = 3.4;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 30px "Arial Black", Arial, sans-serif';
  ctx.fillText('▶  START YOUR ENGINES', 0, 2);
  ctx.restore();

  panel(w / 2 - 430, h - 66, 860, 44, 0.66);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 17px Arial, sans-serif';
  ctx.fillText(
    'WASD / arrows drive · SHIFT drift (release for boost) · SPACE use item · ENTER or click to race',
    w / 2, h - 43);
}

function drawCountdown(w, h) {
  const n = Math.ceil(game.countdown);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Start lights.
  panel(w / 2 - 118, 34, 236, 76, 0.78);
  for (let i = 0; i < 3; i++) {
    const lit = game.countdown <= 3 - i;
    ctx.fillStyle = lit ? '#ff3b30' : 'rgba(255,255,255,0.18)';
    ctx.beginPath();
    ctx.arc(w / 2 - 64 + i * 64, 72, 24, 0, 7);
    ctx.fill();
    if (lit) {
      ctx.fillStyle = 'rgba(255,120,110,0.5)';
      ctx.beginPath();
      ctx.arc(w / 2 - 64 + i * 64, 72, 33, 0, 7);
      ctx.fill();
    }
  }
  if (n >= 1 && n <= 3) {
    const frac = game.countdown - Math.floor(game.countdown);
    const scale = 1 + (1 - frac) * 0.35;
    ctx.save();
    ctx.translate(w / 2, h * 0.36);
    ctx.scale(scale, scale);
    ctx.font = '900 150px "Arial Black", Arial, sans-serif';
    ctx.lineWidth = 14;
    ctx.strokeStyle = 'rgba(60,30,0,0.85)';
    ctx.strokeText(String(n), 0, 0);
    ctx.fillStyle = '#ffd166';
    ctx.fillText(String(n), 0, 0);
    ctx.restore();
  }
}

function drawBanner(w, h) {
  if (!game.banner || game.bannerT <= 0) return;
  const a = clamp(game.bannerT / 0.5, 0, 1) *
    clamp((2.4 - game.bannerT) / 0.22, 0, 1);
  ctx.save();
  ctx.globalAlpha = a;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  panel(w / 2 - 320, h * 0.2 - 58, 640, 116, 0.72);
  ctx.fillStyle = game.banner.color;
  ctx.font = '900 58px "Arial Black", Arial, sans-serif';
  ctx.fillText(game.banner.text, w / 2, h * 0.2 - 14);
  if (game.banner.sub) {
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 21px Arial, sans-serif';
    ctx.fillText(game.banner.sub, w / 2, h * 0.2 + 34);
  }
  ctx.restore();
}

function drawResults(w, h) {
  if (game.time - game.finishShownAt < 1.1 && !SHOT) return;
  const rows = standings();
  const pw = 560, ph = 470;
  const x = w / 2 - pw / 2 + (SHOT ? 252 : 0), y = h / 2 - ph / 2 + 26;
  const cx = x + pw / 2;
  ctx.fillStyle = 'rgba(10,18,14,0.28)';
  ctx.fillRect(0, 0, w, h);
  panel(x, y, pw, ph, 0.92);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const pos = positionOf(player());
  ctx.fillStyle = pos === 1 ? '#ffd166' : '#ffffff';
  ctx.font = '900 46px "Arial Black", Arial, sans-serif';
  ctx.fillText(pos === 1 ? '🏆 CHAMPION!' : `FINISHED ${ORDINAL[pos - 1].toUpperCase()}`,
    cx, y + 52);
  ctx.font = '700 18px Arial, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillText(
    `Your time ${fmtTime(game.raceTime)} · Best lap ${fmtTime(player().bestLap)}`,
    cx, y + 92);
  rows.forEach((kart, i) => {
    const ry = y + 138 + i * 36;
    if (kart.isPlayer) {
      ctx.fillStyle = 'rgba(255,127,17,0.35)';
      roundRect(x + 26, ry - 16, pw - 52, 32, 9);
      ctx.fill();
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = i === 0 ? '#ffd166' : '#ffffff';
    ctx.font = '900 21px Arial, sans-serif';
    ctx.fillText(ORDINAL[i], x + 48, ry);
    ctx.fillStyle = kart.color;
    roundRect(x + 118, ry - 9, 30, 18, 5);
    ctx.fill();
    ctx.fillStyle = kart.isPlayer ? '#ffd9ae' : '#eef3ee';
    ctx.font = kart.isPlayer ? '900 21px Arial, sans-serif' : '700 21px Arial, sans-serif';
    ctx.fillText(kart.isPlayer ? 'YOU' : kart.name, x + 164, ry);
    ctx.textAlign = 'right';
    ctx.font = '700 18px Arial, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.fillText(kart.finished ? fmtTime(kart.finishTime) : 'still racing…',
      x + pw - 48, ry);
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd166';
  ctx.font = '900 21px Arial, sans-serif';
  ctx.fillText('Press R or click to race again', cx, y + ph - 34);
}

// ---- Render ------------------------------------------------------------------

let viewW = 1280, viewH = 720;

function resize() {
  const dpr = Math.min(1.6, window.devicePixelRatio || 1);
  viewW = window.innerWidth;
  viewH = window.innerHeight;
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener('resize', resize);
resize();

function render() {
  const w = viewW, h = viewH;
  const scale = Math.min(w / 1240, h / 700);
  const cam = game.camera;
  const shakeX = game.shake ? (Math.random() - 0.5) * game.shake : 0;
  const shakeY = game.shake ? (Math.random() - 0.5) * game.shake : 0;

  ctx.fillStyle = '#2c5a33';
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2 + shakeX, h / 2 + shakeY);
  ctx.scale(scale, scale);
  ctx.translate(-cam.x, -cam.y);
  ctx.drawImage(trackPaint, 0, 0);
  for (const slick of game.slicks) drawSlick(slick);
  for (const crate of game.crates) drawCrate(crate);
  const sorted = [...game.karts].sort((a, b) => a.y - b.y);
  for (const kart of sorted) drawKart(kart);
  for (const pt of game.particles) {
    ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, pt.size, 0, 7);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const pop of game.popups) {
    ctx.globalAlpha = clamp(pop.life / pop.maxLife, 0, 1);
    ctx.font = '900 24px "Arial Black", Arial, sans-serif';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(30,20,5,0.85)';
    ctx.strokeText(pop.text, pop.x, pop.y);
    ctx.fillStyle = pop.color;
    ctx.fillText(pop.text, pop.x, pop.y);
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  // Warm vignette so the HUD sits on the scene, not in it.
  const vig = ctx.createRadialGradient(w / 2, h / 2, h * 0.42, w / 2, h / 2, h * 0.95);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(20,26,14,0.34)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);

  if (game.state === 'title') drawTitle(w, h);
  else {
    drawHUD(w, h);
    if (game.state === 'countdown') drawCountdown(w, h);
    drawBanner(w, h);
    if (game.state === 'finished') drawResults(w, h);
    if (game.paused) {
      ctx.fillStyle = 'rgba(10,18,14,0.55)';
      ctx.fillRect(0, 0, w, h);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 64px "Arial Black", Arial, sans-serif';
      ctx.fillText('PAUSED', w / 2, h / 2 - 24);
      ctx.font = '700 20px Arial, sans-serif';
      ctx.fillText('Press P to keep racing · R to restart', w / 2, h / 2 + 36);
    }
  }
}

// ---- Screenshot scenes (?shot=1..4) -----------------------------------------
// Each scene is the real game state, posed: the grid under the title,
// a boost past the pack toward the crates, a fresh pickup with a bubble
// shield alongside, and crossing the line first under the confetti.

function placeAt(kart, total, lateral) {
  const p = circuit.pointAt(circuit.startDist + total, lateral);
  kart.x = p.x;
  kart.y = p.y;
  kart.angle = p.angle;
  kart.dist = circuit.wrap(circuit.startDist + total);
  kart.total = total;
  kart.lateral = lateral;
  kart.lap = clamp(Math.floor(total / circuit.len) + 1, 1, LAPS);
  kart.vf = 620;
  kart.vx = Math.cos(p.angle) * 620;
  kart.vy = Math.sin(p.angle) * 620;
}

function setupShot(n) {
  setupRace();
  game.frozen = true;
  game.helpT = 0;
  const p = player();
  const byName = (name) => game.karts.find((k) => k.name === name);
  const rowOffset = (i) => circuit.wrap(circuit.crateRows[i] - circuit.startDist);

  if (n === 1) {
    game.state = 'title';
    game.camera.x = 648;
    game.camera.y = 1328;
    return;
  }
  game.state = 'race';

  if (n === 2) {
    const base = circuit.len + rowOffset(1) - 310;
    game.raceTime = 31.4;
    placeAt(byName('Pip'), base + 165, -34);
    placeAt(p, base, 18);
    placeAt(byName('Noa'), base - 85, 46);
    placeAt(byName('Bram'), base - 175, -44);
    placeAt(byName('Suki'), base - 285, 30);
    placeAt(byName('Otto'), base - 390, -20);
    placeAt(byName('Faye'), base - 500, 42);
    placeAt(byName('Milo'), base - 610, -38);
    p.boostT = 1.2;
    p.vf = 812;
    p.item = 'jam';
    p.bestLap = 16.8;
    burst(p.x - Math.cos(p.angle) * 40, p.y - Math.sin(p.angle) * 40,
      22, ['#ffb347', '#ff8c42', '#6ec6ff'], 160, 4.5, 0.6);
  } else if (n === 3) {
    const base = circuit.len + rowOffset(2) + 56;
    game.raceTime = 42.6;
    placeAt(byName('Pip'), base + 235, -28);
    placeAt(byName('Bram'), base + 118, 40);
    placeAt(p, base, -6);
    placeAt(byName('Suki'), base - 64, 52);
    placeAt(byName('Noa'), base - 190, -46);
    placeAt(byName('Faye'), base - 310, 24);
    placeAt(byName('Otto'), base - 430, -30);
    placeAt(byName('Milo'), base - 545, 38);
    p.item = 'turbo';
    p.bestLap = 16.4;
    byName('Suki').shieldT = 5;
    const crate = game.crates.reduce((best, c) =>
      Math.hypot(c.x - p.x, c.y - p.y) <
      Math.hypot(best.x - p.x, best.y - p.y) ? c : best);
    crate.active = false;
    crate.respawnT = 7;
    game.slicks.push({
      x: p.x - Math.cos(p.angle) * 96,
      y: p.y - Math.sin(p.angle) * 96,
      age: 0.4, owner: p, wobble: 1.3,
    });
    popup(p.x, p.y - 96, 'TURBO PEPPER!', '#ff8c42');
    burst(p.x, p.y - 12, 20, ['#ffd166', '#fff3e0', '#e63b2e'], 165, 4.5, 0.7);
  } else if (n === 4) {
    const base = LAPS * circuit.len + 52;
    game.raceTime = 51.8;
    placeAt(p, base, -14);
    placeAt(byName('Pip'), base - 168, 36);
    placeAt(byName('Noa'), base - 292, -42);
    placeAt(byName('Bram'), base - 430, 22);
    placeAt(byName('Suki'), base - 565, -30);
    placeAt(byName('Faye'), base - 700, 44);
    placeAt(byName('Otto'), base - 830, -18);
    placeAt(byName('Milo'), base - 960, 30);
    p.finished = true;
    p.finishTime = game.raceTime;
    p.bestLap = 16.1;
    p.lastLap = 16.9;
    p.boostT = 0.8;
    game.state = 'finished';
    game.finishShownAt = game.time - 2;
    for (let i = 0; i < 4; i++) {
      burst(p.x + (i - 1.5) * 110, p.y - 70 - (i % 2) * 50, 42,
        ['#ffd166', '#ff8c42', '#6ec6ff', '#ff8fab', '#7bed9f'], 300, 4.2, 1.8);
    }
  }
  game.camera.x = p.x + Math.cos(p.angle) * 120;
  game.camera.y = p.y + Math.sin(p.angle) * 120;
  if (n === 4) game.camera.x = p.x + 330;
  game.camera.x = clamp(game.camera.x, 580, WORLD_W - 580);
  game.camera.y = clamp(game.camera.y, 355, WORLD_H - 355);
}

// ---- Main loop ---------------------------------------------------------------

setupRace();
if (SHOT) setupShot(Number(SHOT));
else if (DEMO) {
  game.state = 'race';
  game.raceTime = 0;
  statusEl.textContent = 'demo starting';
}
window.__mgp = {
  summary: () => {
    const p = player();
    return {
      state: game.state, lap: p.lap, pos: positionOf(p),
      total: Math.round(p.total), raceTime: +game.raceTime.toFixed(1),
      finished: p.finished, bestLap: p.bestLap,
      standings: standings().map((k) => k.name),
    };
  },
};

let lastNow = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (now - lastNow) / 1000);
  lastNow = now;
  if (game.paused) {
    render();
    return;
  }
  dt *= FAST;
  const steps = Math.max(1, Math.ceil(dt / (1 / 60)));
  const sub = dt / steps;
  for (let s = 0; s < steps; s++) {
    game.time += sub;
    if (game.frozen) {
      updateParticles(sub);
      continue;
    }
    if (game.state === 'title') {
      game.camera.x = 648 + Math.sin(game.time * 0.11) * 84;
      game.camera.y = 1328 + Math.sin(game.time * 0.07) * 22;
      updateParticles(sub);
    } else if (game.state === 'countdown') {
      game.countdown -= sub;
      const n = Math.ceil(game.countdown);
      if (n < game.countdownBeep && n >= 1) {
        game.countdownBeep = n;
        sound.countdown(false);
      }
      const p = player();
      game.camera.x = lerp(game.camera.x, p.x + 150, 1 - Math.exp(-3 * sub));
      game.camera.y = lerp(game.camera.y, p.y - 30, 1 - Math.exp(-3 * sub));
      if (game.countdown <= 0) {
        game.state = 'race';
        game.raceTime = 0;
        for (const kart of game.karts) kart.lapStart = 0;
        showBanner('GO!', 'Three laps — good luck', '#7bed9f');
        sound.countdown(true);
      }
      updateParticles(sub);
    } else {
      updateRace(sub);
      updateParticles(sub);
      const p = player();
      const tx = p.x + p.vx * 0.34 + Math.cos(p.angle) * 56;
      const ty = p.y + p.vy * 0.34 + Math.sin(p.angle) * 56;
      const follow = 1 - Math.exp(-4.6 * sub);
      game.camera.x = clamp(lerp(game.camera.x, tx, follow), 560, WORLD_W - 560);
      game.camera.y = clamp(lerp(game.camera.y, ty, follow), 330, WORLD_H - 330);
    }
  }
  const p = player();
  sound.engine(clamp(Math.abs(p.vf) / 850, 0, 1),
    p.boostT > 0, game.state === 'race' || game.state === 'countdown');
  render();
}
requestAnimationFrame(frame);
