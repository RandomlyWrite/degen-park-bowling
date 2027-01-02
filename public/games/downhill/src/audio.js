/* audio.js - every sound is synthesised, so there are no audio files to load.
   Starts only after the first tap and remembers mute. */
(function (root) {
  'use strict';
  class Sound {
    constructor() { this.ctx = null; this.muted = false; this.streak = 0; this.lastCoin = 0; }
    start() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = root.AudioContext || root.webkitAudioContext; if (!AC) return;
      const c = this.ctx = new AC();
      this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.8; this.master.connect(c.destination);
      // noise buffer shared by hiss, whoosh, thud and crash
      const len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noise = buf;
      // board hiss: looping noise through a band-pass, louder with speed
      const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
      this.hissF = c.createBiquadFilter(); this.hissF.type = 'bandpass'; this.hissF.frequency.value = 1800; this.hissF.Q.value = 0.6;
      this.hissG = c.createGain(); this.hissG.gain.value = 0;
      src.connect(this.hissF); this.hissF.connect(this.hissG); this.hissG.connect(this.master); src.start();
      this.music();
    }
    setMuted(m) { this.muted = m; if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.05); }
    // speed 0..1, mode: 'ground' | 'air' | 'grind' | 'wall' | 'off'
    ride(speed, mode, biome) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      const g = mode === 'ground' ? 0.05 + speed * 0.12 : mode === 'grind' ? 0.12 : mode === 'wall' ? 0.16 : 0;
      this.hissG.gain.setTargetAtTime(g, t, 0.05);
      const f = mode === 'grind' ? 4200 : mode === 'wall' ? 900 : (biome === 'sand' ? 900 : 1700) + speed * 900;
      this.hissF.frequency.setTargetAtTime(f, t, 0.08);
    }
    tone(freq, dur, type, vol, slide, when) {
      if (!this.ctx) return;
      const c = this.ctx, t = c.currentTime + (when || 0);
      const o = c.createOscillator(), g = c.createGain();
      o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * slide), t + dur);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol || 0.2, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.05);
    }
    burst(dur, freq, q, vol, type, slide) {
      if (!this.ctx) return;
      const c = this.ctx, t = c.currentTime;
      const s = c.createBufferSource(); s.buffer = this.noise;
      const f = c.createBiquadFilter(); f.type = type || 'lowpass'; f.frequency.setValueAtTime(freq, t); f.Q.value = q || 1;
      if (slide) f.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
      const g = c.createGain(); g.gain.setValueAtTime(vol || 0.3, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + dur + 0.05);
    }
    event(e) {
      if (!this.ctx || this.muted) return;
      const now = this.ctx.currentTime;
      switch (e.type) {
        case 'coin': {
          this.streak = now - this.lastCoin < 0.45 ? Math.min(this.streak + 1, 14) : 0; this.lastCoin = now;
          const f = 880 * Math.pow(2, (this.streak % 15) / 12);
          this.tone(f, 0.09, 'triangle', 0.12); this.tone(f * 1.5, 0.12, 'sine', 0.06, 0, 0.03); break;
        }
        case 'jump': this.burst(0.25, 600, 0.8, 0.18, 'bandpass', 3); break;
        case 'land': this.burst(0.18, 260, 1, e.hard ? 0.5 : 0.3, 'lowpass'); break;
        case 'trick': this.tone(523 + Math.min(e.mult, 10) * 40, 0.16, 'square', 0.06); this.tone(784 + Math.min(e.mult, 10) * 60, 0.22, 'triangle', 0.08, 0, 0.07); break;
        case 'combo': [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.18, 'triangle', 0.08, 0, i * 0.06)); break;
        case 'crash': this.burst(0.7, 900, 0.7, 0.6, 'lowpass', 0.15); this.tone(160, 0.6, 'sawtooth', 0.15, 0.3); break;
        case 'item': [392, 523, 659, 880].forEach((f, i) => this.tone(f, 0.14, 'square', 0.06, 0, i * 0.05)); break;
        case 'charm': case 'revive': [880, 659, 988].forEach((f, i) => this.tone(f, 0.2, 'triangle', 0.1, 0, i * 0.07)); break;
        case 'grindOn': this.tone(1800, 0.08, 'square', 0.05); break;
        case 'wallOn': this.burst(0.2, 700, 2, 0.25, 'bandpass'); break;
        case 'vent': this.burst(0.8, 300, 0.5, 0.35, 'lowpass', 6); break;
        case 'hop': this.tone(220, 0.12, 'square', 0.08, 1.8); break;
        case 'timeup': [784, 784, 1046].forEach((f, i) => this.tone(f, 0.18, 'square', 0.07, 0, i * 0.15)); break;
        case 'ui': this.tone(660, 0.05, 'square', 0.05); break;
        case 'buy': [523, 784, 1046].forEach((f, i) => this.tone(f, 0.12, 'triangle', 0.09, 0, i * 0.05)); break;
        case 'nope': this.tone(180, 0.18, 'square', 0.07, 0.7); break;
      }
    }
    // a slow minor loop: a bass note, a pad chord and the odd high ping, like neon buzzing over a car park
    music() {
      const c = this.ctx;
      const prog = [[110, 130.81, 164.81], [87.31, 110, 130.81], [98, 123.47, 146.83], [82.41, 103.83, 123.47]];
      const beat = 0.75;
      let step = 0;
      const tick = () => {
        if (!this.ctx) return;
        if (!this.muted && c.state === 'running' && this.musicOn !== false) {
          const ch = prog[Math.floor(step / 8) % prog.length];
          if (step % 8 === 0) ch.forEach(f => this.tone(f * 2, beat * 7.5, 'triangle', 0.025));
          if (step % 2 === 0) this.tone(ch[0], beat * 1.6, 'sine', 0.07, 0.98);
          if (Math.random() < 0.18) this.tone(ch[Math.floor(Math.random() * 3)] * 8, 0.4, 'sine', 0.018);
          if (step % 2 === 1) this.burst(0.04, 7000, 1, 0.03, 'highpass');
        }
        step++;
      };
      this.musicTimer = setInterval(tick, beat * 1000);
    }
  }
  root.DPDSound = Sound;
})(typeof window !== 'undefined' ? window : globalThis);
