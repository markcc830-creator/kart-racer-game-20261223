// Kart drawing: one chunky vector kart, recoloured per racer.
// Drawn from behind at a slight three-quarter angle — big rear tyres,
// exposed engine, roll hoop, driver helmet and a number roundel.

export const RACERS = [
  { name: 'YOU', body: '#e8590c', suit: '#fff3e0', helmet: '#f8f9fa' },
  { name: 'PEPPER', body: '#c92a2a', suit: '#ffe3e3', helmet: '#212529' },
  { name: 'LEMON', body: '#f2c94c', suit: '#fff9db', helmet: '#1864ab' },
  { name: 'MINT', body: '#2b8a3e', suit: '#d3f9d8', helmet: '#f8f9fa' },
  { name: 'PLUM', body: '#7048e8', suit: '#e5dbff', helmet: '#ffd43b' },
  { name: 'SKY', body: '#1971c2', suit: '#d0ebff', helmet: '#e8590c' },
  { name: 'ROSE', body: '#d6336c', suit: '#ffdeeb', helmet: '#212529' },
  { name: 'COCOA', body: '#8a5a33', suit: '#f3e5d8', helmet: '#2b8a3e' },
];

// Draw a kart centred at (x, y) where y is the ground line under the
// rear tyres; w is the kart's width in pixels. steer leans the kart
// and turns the front wheels; bounce adds engine judder.
export function drawKart(ctx, x, y, w, colours, steer = 0, bounce = 0, number = 1) {
  const h = w * 0.62;
  const lean = steer * w * 0.03;
  ctx.save();
  ctx.translate(x + lean, y + bounce);
  // Shadow
  ctx.fillStyle = 'rgba(20,30,20,0.35)';
  ctx.beginPath(); ctx.ellipse(0, 0, w * 0.52, w * 0.09, 0, 0, Math.PI * 2); ctx.fill();
  // Rear tyres
  ctx.fillStyle = '#212529';
  for (const s of [-1, 1]) {
    roundRect(ctx, s * w * 0.42 - w * 0.11, -h * 0.42, w * 0.22, h * 0.42, w * 0.06); ctx.fill();
    ctx.fillStyle = '#868e96';
    ctx.beginPath(); ctx.arc(s * w * 0.42, -h * 0.2, w * 0.055, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#212529';
  }
  // Front tyres (smaller, turned by steering)
  for (const s of [-1, 1]) {
    ctx.save();
    ctx.translate(s * w * 0.34, -h * 0.16);
    ctx.rotate(steer * 0.35);
    ctx.fillStyle = '#343a40';
    roundRect(ctx, -w * 0.07, -h * 0.2, w * 0.14, h * 0.24, w * 0.04); ctx.fill();
    ctx.restore();
  }
  // Chassis / bodywork
  ctx.fillStyle = colours.body;
  ctx.beginPath();
  ctx.moveTo(-w * 0.4, -h * 0.12);
  ctx.lineTo(-w * 0.3, -h * 0.52);
  ctx.lineTo(w * 0.3, -h * 0.52);
  ctx.lineTo(w * 0.4, -h * 0.12);
  ctx.quadraticCurveTo(0, h * 0.02, -w * 0.4, -h * 0.12);
  ctx.fill();
  // Side pods
  ctx.fillStyle = shade(colours.body, -28);
  for (const s of [-1, 1]) { roundRect(ctx, s * w * 0.38 - w * 0.09, -h * 0.34, w * 0.18, h * 0.2, w * 0.05); ctx.fill(); }
  // Seat back and engine block
  ctx.fillStyle = '#343a40';
  roundRect(ctx, -w * 0.17, -h * 0.78, w * 0.34, h * 0.34, w * 0.06); ctx.fill();
  ctx.fillStyle = '#495057';
  roundRect(ctx, w * 0.2, -h * 0.62, w * 0.16, h * 0.26, w * 0.03); ctx.fill();
  ctx.fillStyle = '#adb5bd';
  ctx.fillRect(w * 0.23, -h * 0.58, w * 0.1, h * 0.05);
  // Exhaust
  ctx.strokeStyle = '#ced4da'; ctx.lineWidth = Math.max(2, w * 0.035); ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(w * 0.3, -h * 0.4); ctx.quadraticCurveTo(w * 0.42, -h * 0.3, w * 0.44, -h * 0.16); ctx.stroke();
  // Driver torso + arms to the wheel
  ctx.fillStyle = colours.suit;
  ctx.beginPath(); ctx.ellipse(0, -h * 0.66, w * 0.16, h * 0.2, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = colours.suit; ctx.lineWidth = Math.max(2, w * 0.07);
  for (const s of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(s * w * 0.13, -h * 0.7);
    ctx.quadraticCurveTo(s * w * 0.2, -h * 0.58, s * w * 0.1 + steer * w * 0.03, -h * 0.52); ctx.stroke();
  }
  // Steering wheel
  ctx.strokeStyle = '#212529'; ctx.lineWidth = Math.max(2, w * 0.03);
  ctx.beginPath(); ctx.ellipse(steer * w * 0.03, -h * 0.52, w * 0.11, h * 0.07, 0, 0, Math.PI * 2); ctx.stroke();
  // Helmet with visor stripe
  ctx.fillStyle = colours.helmet;
  ctx.beginPath(); ctx.arc(0, -h * 0.92, w * 0.145, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = colours.body;
  ctx.beginPath(); ctx.arc(0, -h * 0.92, w * 0.145, Math.PI * 1.15, Math.PI * 1.85); ctx.lineTo(0, -h * 0.92); ctx.fill();
  ctx.fillStyle = 'rgba(20,30,45,0.85)';
  roundRect(ctx, -w * 0.11, -h * 0.97, w * 0.22, h * 0.09, w * 0.04); ctx.fill();
  // Number roundel on the back
  ctx.fillStyle = '#f8f9fa';
  ctx.beginPath(); ctx.arc(0, -h * 0.3, w * 0.105, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#212529';
  ctx.font = `700 ${Math.max(9, w * 0.13)}px system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(number), 0, -h * 0.29);
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, (n >> 16) + amt));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 0xff) + amt));
  const b = Math.max(0, Math.min(255, (n & 0xff) + amt));
  return `rgb(${r},${g},${b})`;
}
