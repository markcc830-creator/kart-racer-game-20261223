// Every sound is synthesized with WebAudio — no audio files. The engine
// is two detuned oscillators whose pitch follows the player's speed;
// everything else is a short envelope blip. Audio only starts after the
// player's first key press or click, as browsers require.

export class Sound {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engineOsc = null;
    this.engineGain = null;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    // Engine: a sawtooth growl through a low-pass, pitch set per frame.
    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 70;
    const sub = this.ctx.createOscillator();
    sub.type = 'square';
    sub.frequency.value = 35;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 620;
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc.connect(filter);
    sub.connect(filter);
    filter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOsc.start();
    sub.start();
    this.subOsc = sub;
  }

  engine(speedRatio, boosting, running) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const freq = 62 + speedRatio * 210 + (boosting ? 46 : 0);
    this.engineOsc.frequency.setTargetAtTime(freq, t, 0.05);
    this.subOsc.frequency.setTargetAtTime(freq / 2, t, 0.05);
    const gain = this.muted || !running ? 0 : 0.028 + speedRatio * 0.05;
    this.engineGain.gain.setTargetAtTime(gain, t, 0.08);
  }

  tone(freq, dur, type = 'sine', vol = 0.16, slideTo = null, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  noise(dur, vol, filterFreq, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = filterFreq;
    const gain = this.ctx.createGain();
    gain.gain.value = vol;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(t0);
  }

  countdown(final) {
    this.tone(final ? 880 : 440, final ? 0.55 : 0.22, 'square', 0.14);
  }

  pickup() {
    this.tone(660, 0.12, 'triangle', 0.18);
    this.tone(990, 0.16, 'triangle', 0.18, null, 0.08);
    this.tone(1320, 0.22, 'triangle', 0.14, null, 0.16);
  }

  boost() {
    this.noise(0.7, 0.22, 900);
    this.tone(220, 0.6, 'sawtooth', 0.07, 720);
  }

  splat() {
    this.noise(0.28, 0.25, 320);
    this.tone(300, 0.3, 'sine', 0.16, 70);
  }

  spin() {
    this.tone(900, 0.7, 'triangle', 0.16, 180);
  }

  shield() {
    this.tone(520, 0.35, 'sine', 0.14, 1040);
  }

  bump() {
    this.noise(0.12, 0.18, 240);
    this.tone(120, 0.14, 'sine', 0.2, 60);
  }

  lap(final) {
    this.tone(784, 0.16, 'square', 0.11);
    this.tone(final ? 1175 : 988, 0.3, 'square', 0.11, null, 0.15);
  }

  fanfare(won) {
    const notes = won ? [523, 659, 784, 1047, 784, 1047] : [392, 440, 523, 440];
    notes.forEach((f, i) => this.tone(f, 0.34, 'triangle', 0.18, null, i * 0.16));
    if (won) this.noise(0.9, 0.08, 4000, 0.3);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }
}
