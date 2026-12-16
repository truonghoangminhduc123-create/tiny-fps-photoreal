/**
 * Fully procedural audio engine — every sound is synthesised at runtime with
 * the Web Audio API. Zero audio files, zero network cost, infinite variation.
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = true;
    this.noiseBuf = null;
    this.lastStep = 0;
    this._ambient = null;
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.55;

    // gentle bus compression so gunfire does not clip the mix
    this.comp = this.ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.knee.value = 22;
    this.comp.ratio.value = 7;
    this.comp.attack.value = 0.003;
    this.comp.release.value = 0.22;

    // convolver reverb (procedural impulse response) for facility space
    this.reverb = this.ctx.createConvolver();
    this.reverb.buffer = this._makeIR(2.1, 2.6);
    this.wet = this.ctx.createGain(); this.wet.gain.value = 0.28;
    this.dry = this.ctx.createGain(); this.dry.gain.value = 1.0;

    this.master.connect(this.comp);
    this.comp.connect(this.dry);
    this.comp.connect(this.reverb);
    this.reverb.connect(this.wet);
    this.dry.connect(this.ctx.destination);
    this.wet.connect(this.ctx.destination);

    this.noiseBuf = this._makeNoise(2.0);
    this._startAmbient();
  }

  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }
  setEnabled(v) { this.enabled = v; if (this.master) this.master.gain.value = v ? 0.55 : 0.0; }

  _makeNoise(seconds) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  /** Procedural impulse response: exponentially decaying filtered noise. */
  _makeIR(seconds, decay) {
    const rate = this.ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = this.ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const n = (Math.random() * 2 - 1) * Math.pow(1 - t, decay);
        lp += (n - lp) * 0.32;
        d[i] = lp * (1 + Math.sin(i * 0.0007 + c) * 0.08);
      }
    }
    return buf;
  }

  _noise(dur = 0.2, gain = 0.4, filterType = 'bandpass', freq = 1200, q = 1, dest = null) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = filterType; f.frequency.value = freq; f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(f); f.connect(g); g.connect(dest || this.master);
    src.start();
    src.stop(this.ctx.currentTime + dur + 0.05);
    return { src, filter: f, gain: g };
  }

  /** Layered gunshot: transient crack + body thump + mechanical action + tail. */
  shot(power = 1) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;

    // 1. supersonic crack — very short, bright, bandpassed noise burst
    const crack = this._noise(0.09, 0.0001, 'highpass', 2600, 0.8);
    crack.gain.gain.setValueAtTime(0.0001, t);
    crack.gain.gain.exponentialRampToValueAtTime(0.95 * power, t + 0.002);
    crack.gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);
    crack.filter.frequency.setValueAtTime(4200, t);
    crack.filter.frequency.exponentialRampToValueAtTime(900, t + 0.07);

    // 2. muzzle blast body — lowpass noise
    const body = this._noise(0.24, 0.0001, 'lowpass', 900, 1);
    body.gain.gain.setValueAtTime(0.0001, t);
    body.gain.gain.exponentialRampToValueAtTime(0.8 * power, t + 0.006);
    body.gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    body.filter.frequency.setValueAtTime(1800, t);
    body.filter.frequency.exponentialRampToValueAtTime(180, t + 0.2);

    // 3. low-end thump
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(0.55 * power, t + 0.008);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    osc.connect(og); og.connect(this.master);
    osc.start(t); osc.stop(t + 0.2);

    // 4. mechanical action click (bolt)
    this._click(t + 0.035, 0.12, 3200);
  }

  _click(when, gain = 0.15, freq = 2400, dur = 0.05) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf; src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 2.5;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(when); src.stop(when + dur + 0.02);
  }

  /** Distinct metallic click for mag seating / charging handle. */
  metalClack(pitch = 1) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    [1, 1.73, 2.41].forEach((m, i) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'triangle';
      o.frequency.value = 420 * pitch * m;
      g.gain.setValueAtTime(0.18 / (i + 1), t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09 + i * 0.02);
      o.connect(g); g.connect(this.master);
      o.start(t); o.stop(t + 0.14);
    });
    this._noise(0.05, 0.18, 'highpass', 3000, 1);
  }

  dryFire() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    this._click(t, 0.16, 1800, 0.035);
    this._click(t + 0.09, 0.08, 1400, 0.03);
  }

  shellDrop() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime + 0.35;
    for (let i = 0; i < 3; i++) {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sine';
      const f = 2600 + Math.random() * 2200;
      o.frequency.setValueAtTime(f, t + i * 0.09);
      o.frequency.exponentialRampToValueAtTime(f * 0.55, t + i * 0.09 + 0.14);
      g.gain.setValueAtTime(0.0001, t + i * 0.09);
      g.gain.exponentialRampToValueAtTime(0.06, t + i * 0.09 + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.16);
      o.connect(g); g.connect(this.master);
      o.start(t + i * 0.09); o.stop(t + i * 0.09 + 0.2);
    }
  }

  hitmarker(headshot = false) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(headshot ? 1500 : 1050, t);
    o.frequency.exponentialRampToValueAtTime(headshot ? 900 : 760, t + 0.05);
    g.gain.setValueAtTime(0.075, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + 0.09);
  }

  /** Impact on a surface — metallic ricochet vs dull concrete. */
  impact(material = 'concrete') {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    if (material === 'metal') {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(1800 + Math.random() * 900, t);
      o.frequency.exponentialRampToValueAtTime(500, t + 0.22);
      g.gain.setValueAtTime(0.11, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      o.connect(g); g.connect(this.master);
      o.start(t); o.stop(t + 0.3);
      this._noise(0.08, 0.12, 'highpass', 4200, 1);
    } else {
      this._noise(0.12, 0.16, 'lowpass', 1400, 1);
    }
  }

  /** Hostile drone servo whine. */
  droneSpawn() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const f = this.ctx.createBiquadFilter();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(720, t + 0.55);
    f.type = 'bandpass'; f.frequency.value = 1100; f.Q.value = 4;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.1, t + 0.18);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    o.connect(f); f.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + 0.75);
  }

  /** Enemy laser-ish shot. */

  playerHurt() { if (!this.enabled || !this.ctx) return; const t = this.ctx.currentTime; const o = this.ctx.createOscillator(); const g = this.ctx.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(28, t + 0.18); g.gain.setValueAtTime(0.35, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22); o.connect(g); g.connect(this.dry); o.start(t); o.stop(t + 0.24); }

  enemyShot(dist = 10) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const att = Math.max(0.08, 1 - dist / 34);
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(1400, t);
    o.frequency.exponentialRampToValueAtTime(220, t + 0.12);
    g.gain.setValueAtTime(0.13 * att, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + 0.2);
    this._noise(0.09, 0.07 * att, 'bandpass', 2200, 1.5);
  }

  explosion() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const n = this._noise(0.9, 0.0001, 'lowpass', 700, 1);
    n.gain.gain.setValueAtTime(0.0001, t);
    n.gain.gain.exponentialRampToValueAtTime(0.6, t + 0.02);
    n.gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.85);
    n.filter.frequency.setValueAtTime(2400, t);
    n.filter.frequency.exponentialRampToValueAtTime(120, t + 0.8);
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(28, t + 0.5);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + 0.8);
  }

  footstep(sprint = false) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const n = this._noise(0.1, sprint ? 0.13 : 0.085, 'lowpass', 1100 + Math.random() * 400, 1);
    n.gain.gain.setValueAtTime(sprint ? 0.13 : 0.085, t);
    n.gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(90, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.07);
    g.gain.setValueAtTime(0.07, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + 0.12);
  }

  hurt() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.25);
    g.gain.setValueAtTime(0.16, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + 0.35);
    this._noise(0.2, 0.1, 'lowpass', 800, 1);
  }

  ui(up = true) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(up ? 620 : 420, t);
    o.frequency.exponentialRampToValueAtTime(up ? 940 : 260, t + 0.07);
    g.gain.setValueAtTime(0.05, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + 0.12);
  }

  /** Continuous facility ambience: HVAC hum + electrical buzz + distant rumble. */
  _startAmbient() {
    const t = this.ctx.currentTime;
    const g = this.ctx.createGain();
    g.gain.value = 0.0;
    g.gain.linearRampToValueAtTime(0.055, t + 3);
    g.connect(this.master);

    const hum = this.ctx.createOscillator();
    const humG = this.ctx.createGain();
    hum.type = 'sawtooth'; hum.frequency.value = 52;
    const humF = this.ctx.createBiquadFilter();
    humF.type = 'lowpass'; humF.frequency.value = 180;
    humG.gain.value = 0.5;
    hum.connect(humF); humF.connect(humG); humG.connect(g);
    hum.start();

    const buzz = this.ctx.createOscillator();
    const buzzG = this.ctx.createGain();
    buzz.type = 'square'; buzz.frequency.value = 118;
    const buzzF = this.ctx.createBiquadFilter();
    buzzF.type = 'bandpass'; buzzF.frequency.value = 2400; buzzF.Q.value = 6;
    buzzG.gain.value = 0.09;
    buzz.connect(buzzF); buzzF.connect(buzzG); buzzG.connect(g);
    buzz.start();

    // slow LFO on the hum so it breathes
    const lfo = this.ctx.createOscillator();
    const lfoG = this.ctx.createGain();
    lfo.frequency.value = 0.07; lfoG.gain.value = 22;
    lfo.connect(lfoG); lfoG.connect(hum.frequency);
    lfo.start();

    this._ambient = { g, hum, buzz, lfo };
  }
}
