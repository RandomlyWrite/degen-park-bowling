/* audio.js - every sound is synthesised in the browser, so there are no audio files. Original sounds and an original
   little loop. Starts only after the first tap and remembers mute. */
(function (root) {
  'use strict';
  class Sound {
    constructor() { this.ctx = null; this.muted = false; this.lastCoin = 0; this.streak = 0; this.musicOn = false; }
    start() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = root.AudioContext || root.webkitAudioContext; if (!AC) return;
      const c = this.ctx = new AC();
      this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.75; this.master.connect(c.destination);
      const len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noise = buf;
      // engine: two detuned saws through a low-pass, pitch follows speed
      this.engG = c.createGain(); this.engG.gain.value = 0;
      this.engF = c.createBiquadFilter(); this.engF.type = 'lowpass'; this.engF.frequency.value = 500;
      this.eng1 = c.createOscillator(); this.eng1.type = 'sawtooth'; this.eng2 = c.createOscillator(); this.eng2.type = 'square';
      this.eng1.frequency.value = 50; this.eng2.frequency.value = 50.7;
      const g2 = c.createGain(); g2.gain.value = 0.4;
      this.eng1.connect(this.engF); this.eng2.connect(g2); g2.connect(this.engF); this.engF.connect(this.engG); this.engG.connect(this.master);
      this.eng1.start(); this.eng2.start();
      // tyre squeal for drifts: looping noise through a narrow band-pass
      const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
      this.sqF = c.createBiquadFilter(); this.sqF.type = 'bandpass'; this.sqF.frequency.value = 1400; this.sqF.Q.value = 6;
      this.sqG = c.createGain(); this.sqG.gain.value = 0;
      src.connect(this.sqF); this.sqF.connect(this.sqG); this.sqG.connect(this.master); src.start();
    }
    setMuted(m) { this.muted = m; if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.75, this.ctx.currentTime, 0.05); }
    // per frame: speed 0..1.5, drifting level -1 (none) .. 3, racing or not
    drive(speed, drift, on, offroad) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      this.engG.gain.setTargetAtTime(on ? 0.05 + Math.min(1, speed) * 0.05 : 0, t, 0.08);
      const f = 45 + speed * 95 + (offroad ? Math.sin(t * 40) * 6 : 0);
      this.eng1.frequency.setTargetAtTime(f, t, 0.06); this.eng2.frequency.setTargetAtTime(f * 1.013, t, 0.06);
      this.engF.frequency.setTargetAtTime(300 + speed * 900, t, 0.1);
      this.sqG.gain.setTargetAtTime(on && drift >= 0 ? 0.05 + drift * 0.015 : 0, t, 0.05);
      this.sqF.frequency.setTargetAtTime(1200 + Math.max(0, drift) * 350, t, 0.05);
    }
    tone(freq, dur, type, vol, slide, when) {
      if (!this.ctx || this.muted) return;
      const c = this.ctx, t = c.currentTime + (when || 0);
      const o = c.createOscillator(), g = c.createGain();
      o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * slide), t + dur);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol || 0.2, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.05);
    }
    burst(dur, freq, q, vol, type, slide, when) {
      if (!this.ctx || this.muted) return;
      const c = this.ctx, t = c.currentTime + (when || 0);
      const s = c.createBufferSource(); s.buffer = this.noise;
      const f = c.createBiquadFilter(); f.type = type || 'lowpass'; f.frequency.setValueAtTime(freq, t); f.Q.value = q || 1;
      if (slide) f.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
      const g = c.createGain(); g.gain.setValueAtTime(vol || 0.3, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + dur + 0.05);
    }
    // events from the race, only the ones that involve the player (or everyone, for splashes)
    event(e, me) {
      if (!this.ctx || this.muted) return;
      const now = this.ctx.currentTime, mine = e.k === me;
      switch (e.type) {
        case 'count': this.tone(440, 0.18, 'square', 0.1); break;
        case 'go': this.tone(880, 0.4, 'square', 0.12); this.tone(1320, 0.4, 'triangle', 0.06); break;
        case 'coin': if (!mine) break; this.streak = now - this.lastCoin < 0.5 ? Math.min(this.streak + 1, 10) : 0; this.lastCoin = now;
          this.tone(1046 * Math.pow(2, this.streak / 12), 0.08, 'triangle', 0.1); this.tone(1568 * Math.pow(2, this.streak / 12), 0.1, 'sine', 0.05, 0, 0.04); break;
        case 'dice': if (!mine) break; for (let i = 0; i < 6; i++) this.tone(300 + i * 90, 0.05, 'square', 0.05, 0, i * 0.12); break;
        case 'got': if (!mine) break; [659, 988].forEach((f, i) => this.tone(f, 0.12, 'triangle', 0.09, 0, i * 0.06)); break;
        case 'hop': if (mine) this.tone(300, 0.1, 'square', 0.05, 1.8); break;
        case 'land': if (mine) this.burst(0.08, 300, 1, 0.12); break;
        case 'spark': if (mine) this.tone([0, 1200, 1500, 1900][e.lvl], 0.1, 'triangle', 0.08); break;
        case 'turbo': case 'pad': if (mine) { this.burst(0.5, 500, 0.7, 0.3, 'bandpass', 5); this.tone(220, 0.4, 'sawtooth', 0.06, 3); } break;
        case 'use':
          if (!mine) break;
          if (e.item === 'pump' || e.item === 'pump3') { this.burst(0.6, 400, 0.6, 0.35, 'bandpass', 6); this.tone(180, 0.5, 'sawtooth', 0.07, 4); }
          else if (e.item === 'rug') this.burst(0.25, 900, 2, 0.2, 'bandpass', 0.4);
          else if (e.item === 'candle') this.tone(700, 0.25, 'square', 0.08, 0.5);
          else if (e.item === 'margin') { this.tone(1400, 0.12, 'sine', 0.08); this.tone(1100, 0.2, 'sine', 0.08, 0, 0.1); }
          else if (e.item === 'diamond') [1046, 1318, 1568].forEach((f, i) => this.tone(f, 0.2, 'triangle', 0.07, 0, i * 0.05));
          else if (e.item === 'airdrop') [784, 988, 1175, 1568].forEach((f, i) => this.tone(f, 0.1, 'triangle', 0.07, 0, i * 0.05));
          break;
        case 'splash': this.burst(1.4, 300, 0.5, 0.45, 'lowpass', 4); this.tone(70, 1.2, 'sine', 0.2, 0.6); break;
        case 'hit': if (mine || e.by === me) { this.burst(0.5, 1200, 0.8, mine ? 0.45 : 0.2, 'lowpass', 0.2); if (mine) this.tone(300, 0.6, 'sawtooth', 0.1, 0.25); } break;
        case 'block': if (mine) this.tone(1800, 0.15, 'triangle', 0.08, 0.6); break;
        case 'wall': if (mine) this.burst(0.2, 400, 1, Math.min(0.4, e.power / 600), 'lowpass'); break;
        case 'bump': this.burst(0.12, 600, 1, 0.15, 'lowpass'); break;
        case 'fall': if (mine) { this.tone(600, 0.8, 'sine', 0.1, 0.2); this.burst(0.6, 800, 0.5, 0.3, 'lowpass', 0.3, 0.6); } break;
        case 'lap': if (mine) [784, 1046].forEach((f, i) => this.tone(f, 0.15, 'square', 0.07, 0, i * 0.1)); break;
        case 'finish': if (mine) [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(f, 0.22, 'square', 0.08, 0, i * 0.09)); break;
        case 'out': if (mine) this.tone(200, 0.9, 'sawtooth', 0.1, 0.3); break;
      }
    }
    ui() { this.tone(660, 0.05, 'square', 0.05); }
    buy() { [523, 784, 1046].forEach((f, i) => this.tone(f, 0.12, 'triangle', 0.09, 0, i * 0.05)); }
    nope() { this.tone(180, 0.18, 'square', 0.07, 0.7); }
    finalLap() { [659, 784, 988, 1318].forEach((f, i) => this.tone(f, 0.14, 'square', 0.08, 0, i * 0.08)); }
    // a short original loop: minor bass walk, off-beat stabs and a hi-hat tick. Faster on the final lap.
    music(on, fast) {
      if (!this.ctx) return;
      this.musicOn = on; this.fast = fast;
      if (!on || this.musicTimer) return;
      const c = this.ctx, bass = [110, 110, 130.81, 98, 87.31, 87.31, 98, 123.47];
      let step = 0, next = c.currentTime + 0.1;
      const tick = () => {
        if (!this.musicOn) { this.musicTimer = null; return; }
        const spb = this.fast ? 0.15 : 0.18;
        while (next < c.currentTime + 0.3) {
          const when = next - c.currentTime;
          if (!this.muted) {
            if (step % 2 === 0) this.tone(bass[(step >> 1) % 8], spb * 1.6, 'triangle', 0.07, 0, when);
            if (step % 4 === 2) [0, 3, 7].forEach(s => this.tone(bass[(step >> 1) % 8] * 2 * Math.pow(2, s / 12), 0.09, 'square', 0.018, 0, when));
            if (step % 2 === 1) this.burst(0.03, 7000, 1, 0.04, 'highpass', 0, when);
            if (step % 16 === 14) this.tone(880 * (this.fast ? 1.5 : 1), 0.12, 'sine', 0.03, 0, when);
          }
          next += spb; step++;
        }
        this.musicTimer = setTimeout(tick, 100);
      };
      tick();
    }
  }
  root.DPKSound = Sound;
})(typeof window !== 'undefined' ? window : globalThis);
