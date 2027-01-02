/* render.js - draws a run in cut construction paper: torn edges, paper grain, stacked sheets with
   drop shadows, and neon for the degen nights. Reads the run, never changes it. */
(function (root) {
  'use strict';
  const { wireY, wallY, STEP } = root.DPDWorld;
  const TAU = Math.PI * 2;

  // ---------- tiny helpers ----------
  function hash(n) { n = (n | 0) * 374761393; n = (n ^ (n >>> 13)) * 1274126177; return ((n ^ (n >>> 16)) >>> 0) / 4294967296; }
  function noise1(x) { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return hash(i) * (1 - u) + hash(i + 1) * u; }
  function fbm(x) { return noise1(x) * 0.6 + noise1(x * 2.3 + 17) * 0.28 + noise1(x * 5.1 + 41) * 0.12; }
  function hex(c) { if (c[0] !== '#') return c.replace(/[^\d,]/g, '').split(',').map(Number); const n = parseInt(c.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function mix(a, b, t) { const A = hex(a), B = hex(b); return 'rgb(' + A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',') + ')'; }
  function shade(c, k) { const A = hex(c); return 'rgb(' + A.map(v => Math.max(0, Math.min(255, Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k))))).join(',') + ')'; }
  const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;

  // ---------- palettes: four times of night per biome ----------
  // sky0 top, sky1 horizon, far, mid, near, ground, cap, neon a, neon b, moon
  const PAL = {
    snow: [
      { sky0: '#1a1030', sky1: '#c2507a', far: '#3a2350', mid: '#24183a', near: '#161026', ground: '#cfc8d6', cap: '#f1ece6', a: '#ff4fa3', b: '#5ff3e0', moon: '#ffd7a8', stars: 0.2 },
      { sky0: '#06070f', sky1: '#1d2550', far: '#1b2346', mid: '#121833', near: '#0b0f22', ground: '#b9c2d8', cap: '#e4e9f2', a: '#5ff3e0', b: '#ff4fa3', moon: '#f4f1ea', stars: 1 },
      { sky0: '#0a0414', sky1: '#3b0f4a', far: '#2a0f3a', mid: '#1a0a28', near: '#10061a', ground: '#c4b3d6', cap: '#ece2f6', a: '#ff2bd6', b: '#39ff88', moon: '#ff9bd0', stars: 0.8 },
      { sky0: '#132036', sky1: '#e98a5c', far: '#4a3a5c', mid: '#2e2640', near: '#1c172a', ground: '#d8cfd0', cap: '#f6efe8', a: '#ffb000', b: '#5ff3e0', moon: '#fff2c9', stars: 0.05 },
    ],
    sand: [
      { sky0: '#1d0b1e', sky1: '#e2683c', far: '#6b2f3a', mid: '#4a1f2c', near: '#2c121c', ground: '#c8743a', cap: '#e7a45f', a: '#ff4fa3', b: '#ffd23f', moon: '#ffd7a8', stars: 0.15 },
      { sky0: '#05040c', sky1: '#2a1838', far: '#2b1830', mid: '#1c1022', near: '#120a16', ground: '#8f5233', cap: '#b9744a', a: '#ffd23f', b: '#ff4fa3', moon: '#f4f1ea', stars: 1 },
      { sky0: '#0b0410', sky1: '#511236', far: '#3c0f2c', mid: '#280a1e', near: '#180614', ground: '#9b4d3f', cap: '#c56f55', a: '#39ff88', b: '#ff2bd6', moon: '#ff9bd0', stars: 0.7 },
      { sky0: '#2a1b33', sky1: '#ffb36b', far: '#8a4a3a', mid: '#5a2c2c', near: '#36181c', ground: '#d98a4a', cap: '#f2be7a', a: '#ff6b3b', b: '#5ff3e0', moon: '#fff2c9', stars: 0.05 },
    ],
  };
  function palette(biome, t) {
    const list = PAL[biome] || PAL.snow;
    const cyc = (t / 50) % list.length; // a full night cycle every 200 seconds
    const i = Math.floor(cyc), f = cyc - i, ease = f < 0.75 ? 0 : (f - 0.75) / 0.25;
    const A = list[i], B = list[(i + 1) % list.length], out = {};
    for (const k in A) out[k] = typeof A[k] === 'number' ? A[k] + (B[k] - A[k]) * ease : mix(A[k], B[k], ease);
    return out;
  }

  const SIGNS = { snow: ['DEGEN PARK', 'NO REFUNDS', 'OPEN 24/7', 'HODL', 'LIQUOR', 'WAGMI?', 'SKI AT OWN RISK'], sand: ['DUNE VEGAS', 'LOOSE SLOTS', 'PAWN', 'NO REFUNDS', 'OPEN 24/7', 'CASH 4 GOLD', 'CHAPEL'] };
  const GAP_SIGNS = ['MIND THE GAP', 'RUG AHEAD', 'NO REFUNDS', 'JUMP OR DIE', 'EXIT LIQUIDITY'];

  class Renderer {
    constructor(canvas, images) {
      this.cv = canvas; this.ctx = canvas.getContext('2d');
      this.images = images; // slug -> HTMLImageElement
      this.dpr = 1; this.W = 0; this.H = 0;
      this.lowfx = false;
      this.cam = { x: 0, y: 0, zoom: 1, shake: 0 };
      this.parts = []; for (let i = 0; i < 260; i++) this.parts.push({ on: false });
      this.flakes = []; for (let i = 0; i < 70; i++) this.flakes.push({ x: Math.random(), y: Math.random(), s: 0.4 + Math.random(), r: Math.random() * TAU });
      this.trail = [];
      this.grain = this.makeGrain();
      this.signCache = {};
      this.crash = null;
    }
    resize(w, h, dpr) {
      // keep the drawing buffer under about 2.4 million pixels so big screens stay smooth
      this.dpr = Math.max(0.75, Math.min(dpr || 1, 2, Math.sqrt(2.4e6 / Math.max(1, w * h)))); this.W = w; this.H = h;
      this.cv.width = Math.round(w * this.dpr); this.cv.height = Math.round(h * this.dpr);
      this.cv.style.width = w + 'px'; this.cv.style.height = h + 'px';
      this.vignette = null;
    }
    makeGrain() {
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const g = c.getContext('2d'), img = g.createImageData(256, 256);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = 128 + (Math.random() - 0.5) * 70 + (Math.random() < 0.012 ? 90 : 0);
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      // paper fibres
      g.globalAlpha = 0.16; g.strokeStyle = '#fff';
      for (let i = 0; i < 90; i++) { const x = Math.random() * 256, y = Math.random() * 256, a = Math.random() * TAU, l = 4 + Math.random() * 14; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + 3, y + Math.sin(a) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
      return c;
    }
    sign(text, col) {
      const key = text + col;
      if (this.signCache[key]) return this.signCache[key];
      const c = document.createElement('canvas'), g = c.getContext('2d');
      g.font = '40px "Bowlby One SC", Impact, sans-serif';
      const w = Math.ceil(g.measureText(text).width) + 60; c.width = w; c.height = 110;
      g.font = '40px "Bowlby One SC", Impact, sans-serif';
      // black paper board with a torn edge
      g.fillStyle = '#0d0b10'; g.beginPath();
      for (let x = 6; x <= w - 6; x += 6) g.lineTo(x, 14 + hash(x + w) * 5);
      for (let y = 14; y <= 96; y += 6) g.lineTo(w - 6 - hash(y + 3) * 5, y);
      for (let x = w - 6; x >= 6; x -= 6) g.lineTo(x, 96 - hash(x + 7) * 5);
      for (let y = 96; y >= 14; y -= 6) g.lineTo(6 + hash(y + 9) * 5, y);
      g.closePath(); g.fill();
      g.shadowColor = col; g.shadowBlur = 18; g.fillStyle = col; g.textBaseline = 'middle'; g.textAlign = 'center';
      g.fillText(text, w / 2, 56); g.shadowBlur = 6; g.fillText(text, w / 2, 56);
      g.shadowBlur = 0; g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillText(text, w / 2, 55);
      return (this.signCache[key] = c);
    }

    // ---------- particles ----------
    spawn(kind, x, y, vx, vy, life, size, color) {
      const lim = this.lowfx ? 80 : 260;
      let used = 0;
      for (const p of this.parts) if (p.on) used++;
      if (used >= lim) return;
      for (const p of this.parts) if (!p.on) { Object.assign(p, { on: true, kind, x, y, vx, vy, life, max: life, size, color, rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 10 }); return; }
    }
    burst(kind, x, y, n, spread, color) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * TAU, s = spread * (0.3 + Math.random());
        this.spawn(kind, x, y, Math.cos(a) * s, Math.sin(a) * s - spread * 0.4, 0.5 + Math.random() * 0.7, 4 + Math.random() * 6, color);
      }
    }
    onEvent(e, run, pal) {
      const p = run.p;
      if (e.type === 'coin') this.burst('chip', e.x, e.y, 4, 120, pal.a);
      if (e.type === 'land') { for (let i = 0; i < 10; i++) this.spawn('spray', p.x - 10, p.y - 4, -Math.random() * 200 + 60, -Math.random() * 220, 0.5, 4 + Math.random() * 5, null); if (e.hard) this.cam.shake = Math.max(this.cam.shake, 6); }
      if (e.type === 'trick') this.burst('confetti', p.x, p.y - 40, e.mult > 2 ? 18 : 10, 260, null);
      if (e.type === 'crash') { this.cam.shake = 16; this.crash = { t: 0, x: p.x, y: p.y, vx: Math.max(200, p.vx || p.v), vy: -380, rot: p.rot, bx: p.x, by: p.y, bvx: (p.vx || p.v) * 0.7, bvy: -520 }; this.burst('spray', p.x, p.y - 20, 26, 320, null); }
      if (e.type === 'charm' || e.type === 'revive') { this.burst('confetti', p.x, p.y - 30, 30, 340, null); this.cam.shake = 8; }
      if (e.type === 'item') this.burst('confetti', e.x, e.y, 20, 260, null);
      if (e.type === 'hop') this.burst('spray', e.x, e.y, 10, 200, '#777');
      if (e.type === 'vent') this.burst('smoke', p.x, p.y, 10, 120, null);
    }

    // ---------- main draw ----------
    draw(run, dt, opts) {
      opts = opts || {};
      const ctx = this.ctx, W = this.W, H = this.H, p = run.p, w = run.world;
      const pal = palette(w.biome, run.t + (opts.timeOffset || 0));
      this.pal = pal;
      // camera
      const portrait = H > W * 1.15;
      const base = Math.min(H / 620, W / (portrait ? 600 : 880));
      const gy = w.groundY(p.x);
      const above = gy === gy ? Math.max(0, gy - p.y) : 300;
      // pull back as you speed up and as you fly higher, so what's coming stays on screen
      const speed = p.state === 'ground' || p.state === 'grind' || p.state === 'wall' ? p.v : Math.hypot(p.vx, p.vy);
      const speedZoom = clamp(1 - (speed - 320) / 1100, 0.52, 1);
      // find the ground coming up ahead (past any gap) and pull back until it fits on screen with you
      const vwB = W / base, vhB = H / base;
      const fx0 = this.crash ? this.crash.x : p.x, fy0 = this.crash ? this.crash.y : p.y;
      let gA = NaN;
      for (let k = 0.15; k <= 1.2 && gA !== gA; k += 0.1) gA = w.groundY(fx0 + vwB * k);
      if (gA !== gA) gA = fy0 + 300;
      const span = clamp(gA - fy0, 0, 3000);
      const fitZoom = clamp((vhB * 0.62) / (span + 180), 0.42, 1);
      const targetZoom = Math.min(speedZoom, fitZoom) * (opts.zoom || 1);
      this.span = (this.span || 0) + (span - (this.span || 0)) * Math.min(1, dt * 3);
      this.lead = (this.lead || 0) + (clamp((speed - 320) / 600, 0, 1) - (this.lead || 0)) * Math.min(1, dt * 1.5);
      const c = this.cam;
      c.zoom += (targetZoom - c.zoom) * Math.min(1, dt * 1.6);
      const sc = base * c.zoom;
      const viewW = W / sc, viewH = H / sc;
      const fx = (this.crash ? this.crash.x : p.x), fy = (this.crash ? this.crash.y : p.y);
      const tx = fx - viewW * ((opts.camX || 0.28) - 0.13 * this.lead), ty = fy + this.span * 0.42 - viewH * (opts.camY || 0.5);
      if (!this.camInit || opts.snap) { c.x = tx; c.y = ty; this.camInit = true; }
      c.x += (tx - c.x) * Math.min(1, dt * 8); c.y += (ty - c.y) * Math.min(1, dt * 4.5);
      c.shake = this.noShake ? 0 : Math.max(0, c.shake - dt * 40);
      const shx = (Math.random() - 0.5) * c.shake, shy = (Math.random() - 0.5) * c.shake;
      this.sc = sc;

      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.drawSky(ctx, pal, run, w.biome);
      this.drawLayers(ctx, pal, w.biome, c, sc);

      // world space
      ctx.setTransform(this.dpr * sc, 0, 0, this.dpr * sc, this.dpr * (-c.x * sc + shx), this.dpr * (-c.y * sc + shy));
      const x0 = c.x - 60, x1 = c.x + viewW + 60;
      this.drawDecorBehind(ctx, w, pal, x0, x1, run.t);
      this.drawWalls(ctx, w, pal, x0, x1);
      this.drawVents(ctx, w, pal, x0, x1, run.t, dt);
      this.drawGround(ctx, w, pal, x0, x1, c.y + viewH + 40);
      this.drawWires(ctx, w, pal, x0, x1, run.t);
      this.drawRocks(ctx, w, pal, x0, x1);
      this.drawCoins(ctx, w, pal, x0, x1, run.t);
      this.drawItems(ctx, w, pal, x0, x1, run.t);
      this.drawTrail(ctx, run, opts.trail);
      if (this.crash) this.drawCrash(ctx, run, dt, opts); else this.drawRider(ctx, run, opts, pal, dt);
      this.stepParts(ctx, dt, w, pal);

      // screen space finish
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.drawWeather(ctx, w.biome, pal, dt, p, c);
      if (run.rules.dark) this.drawDark(ctx, p, c, sc);
      if (!this.lowfx) {
        ctx.globalAlpha = 0.11; ctx.globalCompositeOperation = 'overlay';
        ctx.fillStyle = ctx.createPattern(this.grain, 'repeat'); ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
      }
      this.drawVignette(ctx);
    }

    drawSky(ctx, pal, run, biome) {
      const W = this.W, H = this.H;
      // posterised paper bands instead of a smooth gradient
      const bands = 7;
      for (let i = 0; i < bands; i++) {
        const t = i / (bands - 1);
        ctx.fillStyle = blend(pal.sky0, pal.sky1, Math.pow(t, 1.3));
        const yTop = H * 0.62 * (i / bands) - 10;
        ctx.beginPath(); ctx.moveTo(0, H);
        ctx.lineTo(0, yTop);
        for (let x = 0; x <= W + 20; x += 20) ctx.lineTo(x, yTop + (hash(x * 3 + i * 101) - 0.5) * 5 + Math.sin(x / 140 + i) * 4);
        ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
      }
      // stars: little paper flecks
      if (pal.stars > 0.05) {
        ctx.fillStyle = '#f4f1ea';
        for (let i = 0; i < 60; i++) {
          const x = hash(i * 7) * W, y = hash(i * 13 + 5) * H * 0.45;
          const tw = 0.5 + 0.5 * Math.sin(run.t * 2 + i);
          ctx.globalAlpha = pal.stars * (0.35 + 0.65 * tw);
          const s = 1 + hash(i * 3) * 2.2;
          ctx.fillRect(x, y, s, s);
        }
        ctx.globalAlpha = 1;
      }
      // moon or sun, cut from paper, with a neon halo
      const mx = W * 0.78, my = H * 0.2, mr = Math.min(W, H) * 0.075;
      // the glow is a cheap radial gradient, not a blur
      if (!this.lowfx) { const gl = ctx.createRadialGradient(mx, my, mr * 0.9, mx, my, mr * 2.2); gl.addColorStop(0, 'rgba(255,230,200,0.28)'); gl.addColorStop(1, 'rgba(255,230,200,0)'); ctx.fillStyle = gl; ctx.fillRect(mx - mr * 2.3, my - mr * 2.3, mr * 4.6, mr * 4.6); }
      ctx.fillStyle = pal.moon; ctx.beginPath();
      for (let a = 0; a <= TAU + 0.01; a += TAU / 36) { const r = mr * (1 + (hash(Math.round(a * 10)) - 0.5) * 0.05); ctx.lineTo(mx + Math.cos(a) * r, my + Math.sin(a) * r); }
      ctx.fill(); ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      ctx.beginPath(); ctx.arc(mx - mr * 0.3, my - mr * 0.2, mr * 0.22, 0, TAU); ctx.arc(mx + mr * 0.35, my + mr * 0.25, mr * 0.15, 0, TAU); ctx.fill();
    }

    // three parallax sheets of paper: far peaks, the neon skyline/sign row, near hills with trees
    drawLayers(ctx, pal, biome, c, sc) {
      const W = this.W, H = this.H;
      const layers = [
        { f: 0.08, y: 0.5, amp: 0.2, freq: 1 / 260, col: pal.far, kind: biome === 'sand' ? 'mesa' : 'peaks' },
        { f: 0.2, y: 0.62, amp: 0.1, freq: 1 / 330, col: pal.mid, kind: biome === 'sand' ? 'city' : 'hills', signs: true },
        { f: 0.42, y: 0.74, amp: 0.12, freq: 1 / 240, col: pal.near, kind: 'near' },
      ];
      for (const L of layers) {
        const off = c.x * sc * L.f;
        const vy = -((c.y * sc * L.f * 0.06) % (H * 0.2));
        const top = x => {
          const u = (x + off) * L.freq;
          let h;
          if (L.kind === 'peaks') { const n = fbm(u * 1.6); h = Math.pow(n, 1.8) * 1.6 + Math.abs(Math.sin(u * 3.1)) * 0.25; }
          else if (L.kind === 'mesa') { const n = fbm(u * 1.2); h = n > 0.55 ? 0.95 : n > 0.42 ? (n - 0.42) / 0.13 * 0.95 : 0.15 + n * 0.3; }
          else h = fbm(u);
          return H * L.y - h * H * L.amp + vy + (hash(Math.floor(x / 7) + Math.floor(off / 7)) - 0.5) * 2.2;
        };
        // shadow sheet, then the sheet, then a cut-edge highlight
        ctx.beginPath(); ctx.moveTo(-10, H);
        for (let x = -10; x <= W + 10; x += 8) ctx.lineTo(x + 5, top(x) - 7);
        ctx.lineTo(W + 10, H); ctx.closePath(); ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.fill();
        ctx.beginPath(); ctx.moveTo(-10, H);
        for (let x = -10; x <= W + 10; x += 8) ctx.lineTo(x, top(x));
        ctx.lineTo(W + 10, H); ctx.closePath(); ctx.fillStyle = L.col; ctx.fill();
        if (L.kind === 'peaks' && biome === 'snow') { // snow caps on the far peaks
          ctx.save(); ctx.clip();
          ctx.fillStyle = shade(L.col, 0.35);
          ctx.beginPath(); ctx.moveTo(-10, -10);
          for (let x = -10; x <= W + 10; x += 8) ctx.lineTo(x, top(x) + 16 + hash(Math.floor((x + off) / 8)) * 10);
          ctx.lineTo(W + 10, -10); ctx.closePath(); ctx.fill(); ctx.restore();
        }
        ctx.strokeStyle = shade(L.col, 0.18); ctx.lineWidth = 1.5; ctx.beginPath();
        for (let x = -10; x <= W + 10; x += 8) ctx.lineTo(x, top(x) + 1);
        ctx.stroke();
        if (L.kind === 'city') this.drawCity(ctx, off, top, pal);
        if (L.signs) this.drawSigns(ctx, off, top, pal, biome, 1400);
        if (L.kind === 'near' || L.kind === 'hills') this.drawTreeRow(ctx, off, top, L, pal, biome);
      }
    }
    drawCity(ctx, off, top, pal) {
      const W = this.W;
      const span = 90;
      const start = Math.floor(off / span) * span;
      for (let wx = start - span; wx < off + W + span; wx += span) {
        const k = Math.floor(wx / span);
        if (hash(k * 5) < 0.45) continue;
        const sx = wx - off, bw = 30 + hash(k) * 40, bh = 60 + hash(k * 3) * 150;
        const base = top(sx + bw / 2) + 6;
        ctx.fillStyle = '#0d0910'; ctx.fillRect(sx, base - bh, bw, bh + 20);
        // lit windows
        ctx.fillStyle = hash(k * 9) < 0.5 ? pal.a : pal.b; ctx.globalAlpha = 0.65;
        for (let y = base - bh + 8; y < base - 6; y += 12) for (let x = sx + 5; x < sx + bw - 6; x += 9) if (hash(x * 31 + y * 7 + k) < 0.32) ctx.fillRect(x, y, 4, 5);
        ctx.globalAlpha = 1;
      }
    }
    drawSigns(ctx, off, top, pal, biome, every) {
      const W = this.W, list = SIGNS[biome] || SIGNS.snow;
      const start = Math.floor(off / every) * every;
      for (let wx = start - every; wx < off + W + every; wx += every) {
        const k = Math.round(wx / every);
        const sx = wx - off + hash(k) * 300;
        const img = this.sign(list[Math.abs(k) % list.length], hash(k * 7) < 0.5 ? pal.a : pal.b);
        const h = Math.min(54, this.H * 0.07), w = img.width * h / img.height;
        const y = top(sx + w / 2) - h - 26;
        ctx.fillStyle = '#0d0b10'; ctx.fillRect(sx + w * 0.3, y + h * 0.8, 4, 40); ctx.fillRect(sx + w * 0.7, y + h * 0.8, 4, 40);
        const flick = hash(k * 13 + Math.floor(performance.now() / 120)) < 0.03 ? 0.35 : 1;
        ctx.globalAlpha = flick; ctx.drawImage(img, sx, y, w, h); ctx.globalAlpha = 1;
      }
    }
    drawTreeRow(ctx, off, top, L, pal, biome) {
      const W = this.W, span = L.kind === 'near' ? 70 : 120;
      const start = Math.floor(off / span) * span;
      const col = shade(L.col, -0.25);
      for (let wx = start - span; wx < off + W + span; wx += span) {
        const k = Math.floor(wx / span);
        if (hash(k * 11 + (L.kind === 'near' ? 1 : 2)) < 0.4) continue;
        const sx = wx - off + hash(k) * span * 0.6;
        const base = top(sx) + 8;
        const s = (L.kind === 'near' ? 46 : 28) * (0.7 + hash(k * 2) * 0.6);
        ctx.fillStyle = col;
        if (biome === 'sand') { // saguaro
          ctx.fillRect(sx - s * 0.09, base - s * 1.2, s * 0.18, s * 1.2);
          ctx.fillRect(sx - s * 0.4, base - s * 0.75, s * 0.13, s * 0.4); ctx.fillRect(sx - s * 0.4, base - s * 0.45, s * 0.35, s * 0.11);
          ctx.fillRect(sx + s * 0.27, base - s * 0.95, s * 0.13, s * 0.45); ctx.fillRect(sx + s * 0.05, base - s * 0.6, s * 0.35, s * 0.11);
        } else {
          for (let i = 0; i < 3; i++) {
            const tw = s * (0.55 - i * 0.12), ty = base - s * (0.25 + i * 0.32);
            ctx.beginPath(); ctx.moveTo(sx - tw, ty + s * 0.1); ctx.lineTo(sx, ty - s * 0.42); ctx.lineTo(sx + tw, ty + s * 0.1); ctx.closePath(); ctx.fill();
          }
          ctx.fillRect(sx - 2, base - s * 0.2, 4, s * 0.25);
        }
      }
    }

    // ---------- world things ----------
    drawDecorBehind(ctx, w, pal, x0, x1, t) {
      for (const d of w.decor) {
        if (d.x < x0 - 100 || d.x > x1 + 100) continue;
        const gy = w.groundY(d.x); if (gy !== gy) continue;
        if (d.kind === 'tree') this.paperTree(ctx, d.x, gy + 6, 70 * d.size, w.biome, pal, d.seed);
        if (d.kind === 'flag' || d.kind === 'gapsign') {
          const txt = d.kind === 'gapsign' ? GAP_SIGNS[Math.floor(d.seed * GAP_SIGNS.length)] : (SIGNS[w.biome] || SIGNS.snow)[Math.floor(d.seed * 7)];
          const img = this.sign(txt, d.seed < 0.5 ? pal.a : pal.b);
          const h = 30, ww = img.width * h / img.height;
          ctx.fillStyle = '#18141c'; ctx.fillRect(d.x - 2, gy - 70, 4, 76);
          ctx.save(); ctx.translate(d.x, gy - 70); ctx.rotate(Math.sin(t * 1.3 + d.seed * 9) * 0.03 + (d.seed - 0.5) * 0.12);
          ctx.drawImage(img, -ww / 2, -h, ww, h); ctx.restore();
        }
      }
    }
    paperTree(ctx, x, base, s, biome, pal, seed) {
      ctx.save();
      ctx.translate(x, base);
      if (biome === 'sand') {
        const col = '#2f5d3a';
        ctx.fillStyle = 'rgba(0,0,0,0.3)'; this.cactus(ctx, 4, -3, s);
        ctx.fillStyle = col; this.cactus(ctx, 0, 0, s);
        ctx.fillStyle = shade(col, 0.2); ctx.fillRect(-s * 0.03, -s * 1.1, s * 0.04, s);
      } else {
        const col = '#14302e';
        for (let pass = 0; pass < 2; pass++) {
          for (let i = 0; i < 3; i++) {
            const tw = s * (0.42 - i * 0.09), ty = -s * (0.25 + i * 0.3);
            ctx.fillStyle = pass === 0 ? 'rgba(0,0,0,0.3)' : col;
            const o = pass === 0 ? 4 : 0;
            ctx.beginPath(); ctx.moveTo(-tw + o, ty + s * 0.12 - o * 0.5);
            for (let k = 0; k <= 4; k++) ctx.lineTo(-tw + (tw) * (k / 4) + o, ty + s * 0.12 - (s * 0.5) * (k / 4) + (k % 2) * 3 - o * 0.5);
            ctx.lineTo(tw + o, ty + s * 0.12 - o * 0.5); ctx.closePath(); ctx.fill();
            if (pass === 1) { // snow on the branches
              ctx.fillStyle = pal.cap; ctx.beginPath(); ctx.moveTo(-tw * 0.55, ty - s * 0.05); ctx.lineTo(0, ty - s * 0.36); ctx.lineTo(tw * 0.55, ty - s * 0.05);
              ctx.lineTo(tw * 0.25, ty - s * 0.1); ctx.lineTo(0, ty - s * 0.04); ctx.lineTo(-tw * 0.25, ty - s * 0.1); ctx.closePath(); ctx.fill();
            }
          }
        }
        ctx.fillStyle = '#2a1a12'; ctx.fillRect(-3, -s * 0.22, 6, s * 0.24);
      }
      ctx.restore();
    }
    cactus(ctx, ox, oy, s) {
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(ox - s * 0.08, oy - s * 1.15, s * 0.16, s * 1.15, s * 0.08) : ctx.rect(ox - s * 0.08, oy - s * 1.15, s * 0.16, s * 1.15);
      ctx.roundRect ? ctx.roundRect(ox - s * 0.36, oy - s * 0.78, s * 0.12, s * 0.42, s * 0.06) : ctx.rect(ox - s * 0.36, oy - s * 0.78, s * 0.12, s * 0.42);
      ctx.rect(ox - s * 0.36, oy - s * 0.46, s * 0.32, s * 0.1);
      ctx.roundRect ? ctx.roundRect(ox + s * 0.24, oy - s * 0.95, s * 0.12, s * 0.46, s * 0.06) : ctx.rect(ox + s * 0.24, oy - s * 0.95, s * 0.12, s * 0.46);
      ctx.rect(ox + s * 0.04, oy - s * 0.6, s * 0.32, s * 0.1);
      ctx.fill();
    }

    drawGround(ctx, w, pal, x0, x1, bottom) {
      const i0 = Math.max(0, Math.floor((x0 - w.baseX) / STEP)), i1 = Math.min(w.pts.length - 1, Math.ceil((x1 - w.baseX) / STEP));
      const runs = [];
      let cur = null;
      for (let i = i0; i <= i1; i++) {
        const y = w.pts[i];
        if (y === y) { if (!cur) runs.push(cur = []); cur.push([w.baseX + i * STEP, y]); } else cur = null;
      }
      const sand = w.biome === 'sand';
      const body = shade(pal.ground, -0.22), cap = pal.cap;
      for (const r of runs) {
        if (r.length < 2) continue;
        const L = r[0][0], R = r[r.length - 1][0];
        const edge = (pt, k) => pt[1] + (hash(Math.round(pt[0]) * 7 + k) - 0.5) * 2.4;
        // cast shadow onto the scenery behind
        ctx.beginPath(); ctx.moveTo(L - 6, bottom);
        for (const pt of r) ctx.lineTo(pt[0] - 6, edge(pt, 1) - 9);
        ctx.lineTo(R - 6, bottom); ctx.closePath(); ctx.fillStyle = 'rgba(0,0,0,0.33)'; ctx.fill();
        // body sheet
        ctx.beginPath(); ctx.moveTo(L, bottom);
        for (const pt of r) ctx.lineTo(pt[0], edge(pt, 2));
        ctx.lineTo(R, bottom); ctx.closePath(); ctx.fillStyle = body; ctx.fill();
        // a second, lighter sheet laid on top, torn along its lower edge
        ctx.beginPath();
        for (const pt of r) ctx.lineTo(pt[0], edge(pt, 3) - 1);
        for (let k = r.length - 1; k >= 0; k--) { const pt = r[k]; ctx.lineTo(pt[0], pt[1] + 22 + Math.sin(pt[0] / 37) * 6 + hash(Math.round(pt[0]) + 5) * 9); }
        ctx.closePath(); ctx.fillStyle = cap; ctx.fill();
        // lower strata: darker torn strips for depth
        for (let band = 1; band <= 3; band++) {
          ctx.beginPath();
          const d0 = 40 + band * 46;
          for (const pt of r) ctx.lineTo(pt[0], pt[1] + d0 + Math.sin(pt[0] / (61 + band * 13) + band) * 10 + hash(Math.round(pt[0]) + band * 17) * 7);
          ctx.lineTo(R, bottom); ctx.lineTo(L, bottom); ctx.closePath();
          ctx.fillStyle = band === 3 ? shade(pal.near, -0.2) : shade(pal.ground, -0.25 - band * 0.2); ctx.fill();
        }
        if (sand) { // wind ripples cut into the dune
          ctx.strokeStyle = shade(pal.cap, -0.12); ctx.lineWidth = 2;
          for (let k = 0; k < r.length - 3; k += 3) {
            const pt = r[k]; if (hash(Math.round(pt[0])) < 0.5) continue;
            ctx.beginPath(); ctx.moveTo(pt[0], pt[1] + 9); ctx.quadraticCurveTo(pt[0] + 16, pt[1] + 4, pt[0] + 34, pt[1] + 11); ctx.stroke();
          }
        }
        // highlight on the cut edge
        ctx.strokeStyle = shade(cap, 0.45); ctx.lineWidth = 1.6; ctx.beginPath();
        for (const pt of r) ctx.lineTo(pt[0], edge(pt, 3) - 0.5);
        ctx.stroke();
        // cliff faces at gap edges
        for (const [ex, ey, dir] of [[L, r[0][1], -1], [R, r[r.length - 1][1], 1]]) {
          if (!w.isGap(ex + dir * STEP * 1.5)) continue;
          ctx.fillStyle = shade(pal.ground, -0.55);
          ctx.beginPath(); ctx.moveTo(ex, ey);
          for (let y = ey; y < bottom; y += 18) ctx.lineTo(ex + dir * (4 + hash(Math.round(y)) * 9), y);
          ctx.lineTo(ex, bottom); ctx.closePath(); ctx.fill();
        }
      }
    }

    drawRocks(ctx, w, pal, x0, x1) {
      const sand = w.biome === 'sand';
      for (const r of w.rocks) {
        if (r.smashed || r.x < x0 - 60 || r.x > x1 + 60) continue;
        const gy = w.groundY(r.x); if (gy !== gy) continue;
        const pts = [];
        for (let k = 0; k < 9; k++) {
          const a = Math.PI + (k / 8) * Math.PI;
          const rr = r.r * (1 + (hash(r.id * 31 + k) - 0.5) * 0.45);
          pts.push([r.x + Math.cos(a) * rr * 1.25, gy + 6 + Math.sin(a) * rr * 1.5]);
        }
        const col = sand ? '#6e3b2a' : '#3a3946';
        ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); for (const pt of pts) ctx.lineTo(pt[0] + 5, pt[1] - 3); ctx.closePath(); ctx.fill();
        ctx.fillStyle = col; ctx.beginPath(); for (const pt of pts) ctx.lineTo(pt[0], pt[1]); ctx.closePath(); ctx.fill();
        ctx.fillStyle = shade(col, 0.22); ctx.beginPath(); ctx.moveTo(pts[1][0], pts[1][1]); ctx.lineTo(pts[3][0], pts[3][1]); ctx.lineTo(pts[4][0], pts[4][1]); ctx.lineTo(r.x - r.r * 0.1, gy - r.r * 0.3); ctx.closePath(); ctx.fill();
        if (!sand) { ctx.fillStyle = pal.cap; ctx.beginPath(); ctx.moveTo(pts[3][0], pts[3][1] + 2); ctx.lineTo(pts[4][0], pts[4][1] - 2); ctx.lineTo(pts[5][0], pts[5][1] + 2); ctx.lineTo(r.x, gy - r.r * 1.1); ctx.closePath(); ctx.fill(); }
        else { ctx.fillStyle = '#e9dcc6'; ctx.beginPath(); ctx.arc(r.x - r.r * 0.2, gy - r.r * 0.55, r.r * 0.32, 0, TAU); ctx.fill(); ctx.fillStyle = '#1a0f0c'; ctx.fillRect(r.x - r.r * 0.36, gy - r.r * 0.62, r.r * 0.12, r.r * 0.12); ctx.fillRect(r.x - r.r * 0.12, gy - r.r * 0.62, r.r * 0.12, r.r * 0.12); }
      }
    }

    drawWires(ctx, w, pal, x0, x1, t) {
      for (const wr of w.wires) {
        if (wr.x2 < x0 || wr.x1 > x1) continue;
        for (const [px] of [[wr.x1], [wr.x2]]) {
          const gy = w.groundY(px), top = wireY(wr, px);
          if (gy !== gy) continue;
          ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fillRect(px - 1, top - 6, 8, gy - top + 10);
          ctx.fillStyle = '#2b1d16'; ctx.fillRect(px - 4, top - 10, 8, gy - top + 14);
          ctx.fillRect(px - 14, top - 10, 28, 5);
        }
        ctx.strokeStyle = '#120e12'; ctx.lineWidth = 3; ctx.beginPath();
        for (let x = wr.x1; x <= wr.x2; x += 12) ctx.lineTo(x, wireY(wr, x));
        ctx.stroke();
        // marquee bulbs hanging off the wire
        const cols = [pal.a, pal.b, '#ffd23f'];
        let k = 0;
        for (let x = wr.x1 + 20; x < wr.x2 - 10; x += 34, k++) {
          const y = wireY(wr, x) + 8;
          const on = (Math.floor(t * 6) + k) % 3 !== 0;
          ctx.fillStyle = cols[(k + wr.color) % 3];
          if (on && !this.lowfx) { ctx.globalAlpha = 0.25; ctx.beginPath(); ctx.arc(x, y, 11, 0, TAU); ctx.fill(); }
          ctx.globalAlpha = on ? 1 : 0.35;
          ctx.beginPath(); ctx.arc(x, y, 5, 0, TAU); ctx.fill();
          ctx.globalAlpha = 1;
          ctx.fillStyle = '#120e12'; ctx.fillRect(x - 2, y - 9, 4, 4);
        }
      }
    }

    drawWalls(ctx, w, pal, x0, x1) {
      for (const wl of w.walls) {
        if (wl.x2 < x0 || wl.x1 > x1) continue;
        const col = ['#2e2b3a', '#3a2c2c', '#24303a'][wl.tone];
        const pts = [];
        for (let x = wl.x1 - 30; x <= wl.x2 + 30; x += 20) pts.push([x, wallY(wl, Math.max(wl.x1, Math.min(wl.x2, x))) - 70 - Math.sin(x / 50) * 12 - hash(Math.round(x)) * 14]);
        const bot = Math.max(wl.y1, wl.y2) + 900;
        ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.moveTo(wl.x1 - 22, bot);
        for (const pt of pts) ctx.lineTo(pt[0] + 8, pt[1] - 6); ctx.lineTo(wl.x2 + 38, bot); ctx.closePath(); ctx.fill();
        ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(wl.x1 - 30, bot);
        for (const pt of pts) ctx.lineTo(pt[0], pt[1]); ctx.lineTo(wl.x2 + 30, bot); ctx.closePath(); ctx.fill();
        // cracks and facets
        ctx.strokeStyle = shade(col, -0.35); ctx.lineWidth = 2;
        for (let x = wl.x1 + 40; x < wl.x2; x += 90) { ctx.beginPath(); ctx.moveTo(x, wallY(wl, x) - 40); ctx.lineTo(x + 14, wallY(wl, x) + 40); ctx.lineTo(x - 6, wallY(wl, x) + 120); ctx.stroke(); }
        // the scuffed band you ride along
        ctx.strokeStyle = shade(col, 0.28); ctx.lineWidth = 10; ctx.globalAlpha = 0.55; ctx.beginPath();
        ctx.moveTo(wl.x1, wl.y1 + 8); ctx.lineTo(wl.x2, wl.y2 + 8); ctx.stroke(); ctx.globalAlpha = 1;
        ctx.strokeStyle = pal.b; ctx.lineWidth = 2; ctx.globalAlpha = 0.6; ctx.setLineDash([10, 14]); ctx.beginPath();
        ctx.moveTo(wl.x1, wl.y1 + 3); ctx.lineTo(wl.x2, wl.y2 + 3); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
        ctx.strokeStyle = shade(col, 0.3); ctx.lineWidth = 1.5; ctx.beginPath(); for (const pt of pts) ctx.lineTo(pt[0], pt[1] + 1); ctx.stroke();
      }
    }

    drawVents(ctx, w, pal, x0, x1, t) {
      for (const v of w.vents) {
        if (v.x2 < x0 - 100 || v.x1 > x1 + 100) continue;
        const gy = w.groundY(v.x); if (gy !== gy) continue;
        // steam puffs drifting up the column
        for (let k = 0; k < 10; k++) {
          const ph = (t * 0.7 + k / 10) % 1;
          const y = gy - ph * v.top, x = v.x + Math.sin(ph * 9 + k) * 18;
          ctx.globalAlpha = (1 - ph) * 0.55;
          ctx.fillStyle = k % 2 ? '#e9e4ee' : shade(pal.b, 0.5);
          ctx.beginPath(); ctx.arc(x, y, 10 + ph * 26, 0, TAU); ctx.fill();
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#16121a'; ctx.fillRect(v.x1 + 6, gy - 8, v.w - 12, 12);
        ctx.fillStyle = pal.a; for (let x = v.x1 + 12; x < v.x2 - 10; x += 10) ctx.fillRect(x, gy - 6, 4, 8);
      }
    }

    drawCoins(ctx, w, pal, x0, x1, t) {
      for (const c of w.coins) {
        if (c.gone || c.x < x0 || c.x > x1) continue;
        const sx = Math.abs(Math.cos(t * 3 + c.x * 0.01));
        const r = 11;
        ctx.save(); ctx.translate(c.x, c.y); ctx.scale(Math.max(0.15, sx), 1);
        ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.arc(3, 3, r, 0, TAU); ctx.fill();
        ctx.fillStyle = '#d7263d'; ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
        ctx.fillStyle = '#f4f1ea'; for (let k = 0; k < 6; k++) { ctx.save(); ctx.rotate(k * TAU / 6); ctx.fillRect(-2, -r, 4, 4); ctx.restore(); }
        ctx.fillStyle = '#9e1b2c'; ctx.beginPath(); ctx.arc(0, 0, r * 0.56, 0, TAU); ctx.fill();
        ctx.fillStyle = '#ffd23f'; ctx.font = '700 9px "Space Grotesk", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('$', 0, 0.5);
        ctx.restore();
      }
    }
    drawItems(ctx, w, pal, x0, x1, t) {
      for (const it of w.items) {
        if (it.gone || it.x < x0 || it.x > x1) continue;
        const bob = Math.sin(t * 3 + it.id) * 6;
        ctx.save(); ctx.translate(it.x, it.y + bob); ctx.rotate(Math.sin(t * 2 + it.id) * 0.12);
        const col = { magnet: '#ff3b3b', suit: '#5ff3e0', charm: '#39ff88', double: '#ffd23f' }[it.kind];
        if (!this.lowfx) { ctx.shadowColor = col; ctx.shadowBlur = 22; }
        ctx.fillStyle = '#0d0b10'; ctx.fillRect(-20, -20, 40, 40); ctx.shadowBlur = 0;
        ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.strokeRect(-17, -17, 34, 34);
        ctx.fillStyle = col; ctx.strokeStyle = col; ctx.lineWidth = 4;
        if (it.kind === 'magnet') { ctx.beginPath(); ctx.arc(0, -2, 9, Math.PI, 0); ctx.stroke(); ctx.fillRect(-11, -2, 5, 10); ctx.fillRect(6, -2, 5, 10); ctx.fillStyle = '#f4f1ea'; ctx.fillRect(-11, 5, 5, 4); ctx.fillRect(6, 5, 5, 4); }
        if (it.kind === 'suit') { ctx.beginPath(); ctx.moveTo(-12, 6); ctx.lineTo(0, -10); ctx.lineTo(12, 6); ctx.lineTo(0, 1); ctx.closePath(); ctx.fill(); }
        if (it.kind === 'charm') { for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.arc(Math.cos(k * TAU / 4 + 0.78) * 5, Math.sin(k * TAU / 4 + 0.78) * 5 - 1, 5, 0, TAU); ctx.fill(); } ctx.fillRect(-1, 2, 2, 10); }
        if (it.kind === 'double') { ctx.font = '16px "Bowlby One SC", Impact, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('2X', 0, 1); }
        ctx.restore();
      }
    }

    drawTrail(ctx, run, trail) {
      const p = run.p;
      if (!this.crash) this.trail.push([p.x, p.y - 4]);
      if (this.trail.length > 26) this.trail.shift();
      if (!trail || !trail.colors || !trail.colors.length || this.trail.length < 3) return;
      for (let k = 0; k < 2; k++) {
        ctx.strokeStyle = trail.colors[k % trail.colors.length]; ctx.lineWidth = 7 - k * 3; ctx.lineCap = 'round';
        ctx.globalAlpha = 0.85;
        ctx.beginPath();
        this.trail.forEach((pt, i) => ctx.lineTo(pt[0] - 22, pt[1] - 6 - k * 6 + Math.sin(i * 0.9 + run.t * 12) * 2));
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    board(ctx, b, len) {
      const h = 7;
      ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(3, 4, len / 2, h * 0.7, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = b.base; ctx.beginPath();
      ctx.moveTo(-len / 2, 0); ctx.quadraticCurveTo(-len / 2 - 8, -6, -len / 2 + 2, -6); ctx.lineTo(len / 2 - 2, -6); ctx.quadraticCurveTo(len / 2 + 8, -6, len / 2, 0); ctx.closePath(); ctx.fill();
      // printed pattern
      ctx.save(); ctx.clip();
      ctx.fillStyle = b.edge;
      if (b.print === 'tape') { ctx.globalAlpha = 0.4; ctx.fillRect(-8, -7, 10, 8); }
      if (b.print === 'chip') for (let x = -len / 2 + 6; x < len / 2; x += 12) ctx.fillRect(x, -5, 5, 4);
      if (b.print === 'stripes') for (let x = -len / 2; x < len / 2; x += 9) ctx.fillRect(x, -6, 3, 6);
      if (b.print === 'sevens') { ctx.font = '7px Impact'; ctx.fillStyle = '#d7263d'; for (let x = -len / 2 + 6; x < len / 2; x += 11) ctx.fillText('7', x, -1); }
      if (b.print === 'screen') { ctx.fillRect(-len / 4, -5, len / 2, 3); }
      if (b.print === 'lines' || b.print === 'redline') { ctx.fillRect(-len / 2, -3.5, len, 1.4); }
      if (b.print === 'fringe') for (let x = -len / 2; x < len / 2; x += 4) ctx.fillRect(x, -1.5, 1.4, 2);
      ctx.restore();
      if (!this.lowfx) { ctx.shadowColor = b.edge; ctx.shadowBlur = 10; }
      ctx.strokeStyle = b.edge; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(-len / 2 + 1, 0.5); ctx.lineTo(len / 2 - 1, 0.5); ctx.stroke(); ctx.shadowBlur = 0;
    }

    riderImage(ctx, img, h, squash) {
      if (!img || !img.complete || !img.naturalWidth) { ctx.fillStyle = '#111'; ctx.fillRect(-14, -h, 28, h); return; }
      const w = h * img.naturalWidth / img.naturalHeight;
      ctx.save(); ctx.scale(1, squash);
      ctx.globalAlpha = 0.35; ctx.filter = 'none';
      ctx.drawImage(img, -w / 2 + 4, -h - 2 + 3, w, h); // paper shadow
      ctx.globalAlpha = 1;
      ctx.drawImage(img, -w / 2, -h - 2, w, h);
      ctx.restore();
    }

    drawRider(ctx, run, opts, pal, dt) {
      const p = run.p, img = this.images[opts.rider];
      const b = opts.board;
      this.squash = (this.squash || 1) + (1 - (this.squash || 1)) * Math.min(1, dt * 10);
      ctx.save(); ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      // flight suit wings behind
      if (p.suitT > 0 && p.state === 'air') {
        const flap = Math.sin(run.t * 14) * 3;
        ctx.fillStyle = '#0d0b10'; ctx.beginPath(); ctx.moveTo(-30, -44); ctx.lineTo(-60, -22 + flap); ctx.lineTo(-8, -18); ctx.lineTo(26, -22 - flap); ctx.lineTo(18, -48); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = pal.b; ctx.lineWidth = 2; if (!this.lowfx) { ctx.shadowColor = pal.b; ctx.shadowBlur = 12; } ctx.stroke(); ctx.shadowBlur = 0;
      }
      this.board(ctx, b, 80);
      this.riderImage(ctx, img, 98, this.squash);
      ctx.restore();
      // auras
      if (p.charm > 0 || p.magnetT > 0 || p.doubleT > 0 || p.invuln > 0) {
        ctx.save(); ctx.translate(p.x, p.y - 38);
        if (p.magnetT > 0) { ctx.strokeStyle = '#ff3b3b'; ctx.globalAlpha = 0.35 + 0.2 * Math.sin(run.t * 8); ctx.lineWidth = 2; ctx.setLineDash([6, 8]); ctx.beginPath(); ctx.arc(0, 0, 64 + Math.sin(run.t * 4) * 4, 0, TAU); ctx.stroke(); ctx.setLineDash([]); }
        if (p.charm > 0) { ctx.globalAlpha = 0.9; ctx.fillStyle = '#39ff88'; for (let k = 0; k < p.charm; k++) { const a = run.t * 2 + k * TAU / p.charm; ctx.beginPath(); ctx.arc(Math.cos(a) * 52, Math.sin(a) * 52, 5, 0, TAU); ctx.fill(); } }
        if (p.invuln > 0) { ctx.globalAlpha = 0.3 * (Math.sin(run.t * 30) > 0 ? 1 : 0.3); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, 50, 0, TAU); ctx.fill(); }
        ctx.restore(); ctx.globalAlpha = 1;
      }
      // board spray while riding, sparks while wall-sliding or grinding
      if (p.state === 'ground' && Math.random() < 0.6) this.spawn('spray', p.x - 26, p.y - 2, -60 - Math.random() * 120, -40 - Math.random() * 120, 0.45, 3 + Math.random() * 4, null);
      if ((p.state === 'wall' || p.state === 'grind') && Math.random() < 0.8) this.spawn('spark', p.x - 20, p.y, -100 - Math.random() * 200, -Math.random() * 160, 0.35, 3, p.state === 'wall' ? pal.b : '#ffd23f');
    }
    land() { this.squash = 0.82; }

    drawCrash(ctx, run, dt, opts) {
      const k = this.crash, w = run.world;
      k.t += dt;
      // rider tumbles, board flies off on its own
      for (const [xk, yk, vxk, vyk] of [['x', 'y', 'vx', 'vy'], ['bx', 'by', 'bvx', 'bvy']]) {
        k[vyk] += 1400 * dt; k[xk] += k[vxk] * dt; k[yk] += k[vyk] * dt;
        const gy = w.groundY(k[xk]);
        if (gy === gy && k[yk] > gy) { k[yk] = gy; k[vyk] *= -0.35; k[vxk] *= 0.7; }
      }
      k.rot += dt * 9 * Math.max(0.1, Math.min(1, Math.abs(k.vx) / 300));
      ctx.save(); ctx.translate(k.bx, k.by); ctx.rotate(k.t * 7); this.board(ctx, opts.board, 72); ctx.restore();
      ctx.save(); ctx.translate(k.x, k.y - 30); ctx.rotate(k.rot); ctx.translate(0, 30); this.riderImage(ctx, this.images[opts.rider], 88, 1); ctx.restore();
    }

    stepParts(ctx, dt, w, pal) {
      for (const q of this.parts) {
        if (!q.on) continue;
        q.life -= dt; if (q.life <= 0) { q.on = false; continue; }
        q.vy += (q.kind === 'smoke' ? -200 : 900) * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.rot += q.vr * dt;
        const a = Math.min(1, q.life / q.max * 1.6);
        ctx.globalAlpha = a;
        ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.rot);
        if (q.kind === 'spray') { ctx.fillStyle = q.color || pal.cap; ctx.fillRect(-q.size / 2, -q.size / 3, q.size, q.size * 0.66); }
        else if (q.kind === 'confetti') { ctx.fillStyle = [pal.a, pal.b, '#ffd23f', '#f4f1ea'][Math.floor(q.size) % 4]; ctx.fillRect(-q.size / 2, -q.size / 4, q.size, q.size / 2); }
        else if (q.kind === 'chip') { ctx.fillStyle = Math.floor(q.size) % 2 ? '#d7263d' : '#ffd23f'; ctx.beginPath(); ctx.arc(0, 0, q.size * 0.45, 0, TAU); ctx.fill(); }
        else if (q.kind === 'spark') { ctx.fillStyle = q.color; ctx.fillRect(-4, -1, 8, 2); }
        else if (q.kind === 'smoke') { ctx.fillStyle = '#e9e4ee'; ctx.beginPath(); ctx.arc(0, 0, q.size * 2, 0, TAU); ctx.fill(); }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    drawWeather(ctx, biome, pal, dt, p, c) {
      const W = this.W, H = this.H, n = this.lowfx ? 25 : this.flakes.length;
      const wind = -(p.state === 'ground' ? p.v : Math.hypot(p.vx, p.vy)) / 900;
      ctx.fillStyle = biome === 'sand' ? shade(pal.cap, 0.2) : '#f4f1ea';
      for (let i = 0; i < n; i++) {
        const f = this.flakes[i];
        f.x += (wind * 0.55 * f.s + (biome === 'sand' ? -0.12 : -0.03)) * dt; f.y += (biome === 'sand' ? 0.02 : 0.09) * f.s * dt; f.r += dt * 2;
        if (f.x < -0.05) f.x += 1.1; if (f.y > 1.05) f.y -= 1.1; if (f.x > 1.05) f.x -= 1.1;
        ctx.globalAlpha = biome === 'sand' ? 0.35 : 0.8;
        ctx.save(); ctx.translate(f.x * W, f.y * H); ctx.rotate(f.r);
        const s = (biome === 'sand' ? 2 : 3.2) * f.s;
        ctx.fillRect(-s, -s * 0.6, s * 2, s * 1.2);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }
    drawDark(ctx, p, c, sc) {
      const x = (p.x - c.x) * sc, y = (p.y - 40 - c.y) * sc;
      const g = ctx.createRadialGradient(x + 60 * sc, y, 40 * sc, x + 60 * sc, y, 330 * sc);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.94)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, this.W, this.H);
    }
    drawVignette(ctx) {
      if (!this.vignette) {
        const c = document.createElement('canvas'); c.width = 256; c.height = 256;
        const g = c.getContext('2d'), gr = g.createRadialGradient(128, 128, 60, 128, 128, 182);
        gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.55)');
        g.fillStyle = gr; g.fillRect(0, 0, 256, 256); this.vignette = c;
      }
      ctx.drawImage(this.vignette, 0, 0, this.W, this.H);
    }
  }

  const blend = mix; // colours may be '#hex' or 'rgb(...)'

  root.DPDRender = { Renderer, palette, PAL };
})(typeof window !== 'undefined' ? window : globalThis);
