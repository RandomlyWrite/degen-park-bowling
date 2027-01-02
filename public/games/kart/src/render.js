/* render.js - the camera behind the kart. The paper ground sheet is laid flat and drawn row by row in perspective
   (each screen strip is one affine copy of the sheet), then the sky, the cut-out scenery, karts, dice, chips and effects.
   Reads the race, never changes it. */
(function (root) {
  'use strict';
  const P = root.DPKPaint, D = root.DPKData, T = root.DPKTracks;
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const wrapA = a => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
  function hash(n) { n = (n | 0) * 374761393; n = (n ^ (n >>> 13)) * 1274126177; return ((n ^ (n >>> 16)) >>> 0) / 4294967296; }
  const SPARK = ['#f4f1ea', '#5ff3e0', '#ff4fa3', '#ffd23f'];

  class Renderer {
    constructor(canvas, images) {
      this.cv = canvas; this.ctx = canvas.getContext('2d');
      this.images = images;
      this.W = 0; this.H = 0; this.dpr = 1; this.lowfx = false;
      this.cache = {}; // per track: texture mips, minimap, scenery sprites, skyline
      this.dice = P.diceFrames(); this.chip = P.chipFrames(); this.rug = P.rugSprite(); this.candle = P.candleSprite(); this.plane = P.planeSprite(); this.shield = P.shieldSprite();
      this.parts = []; this.shake = 0; this.flash = 0; this.splash = 0; this.speedLines = 0;
      this.cam = { x: 0, y: 0, a: 0, ok: false, intro: 0 };
      this.follow = 0; this.fog = false;
    }
    resize(w, h, dpr) {
      this.dpr = Math.max(0.75, Math.min(dpr || 1, 2, Math.sqrt(1.6e6 / Math.max(1, w * h))));
      this.W = w; this.H = h; this.cv.width = Math.round(w * this.dpr); this.cv.height = Math.round(h * this.dpr);
      this.cv.style.width = w + 'px'; this.cv.style.height = h + 'px';
      // lens: the kart takes about a fifth of the width, sitting low in the frame
      const portrait = h > w * 1.1;
      this.horizon = Math.round(h * (portrait ? 0.3 : 0.36));
      const kw = clamp(0.2 * w, 0.11 * h, 0.28 * h);
      this.f = kw * 62 / 26;
      this.back = 62;
      this.camH = clamp((h * 0.82 - this.horizon) * this.back / this.f, 20, 150);
      this.skyW = Math.max(1200, Math.round(w * 2.2));
      for (const k in this.cache) this.cache[k].sky = null;
    }
    prepare(tr) {
      const key = tr.id + (tr.mirror ? '-m' : '');
      if (this.cache[key]) return this.cache[key];
      // keep at most two tracks' paper in memory (each sheet is about 20 MB)
      const keys = Object.keys(this.cache); if (keys.length >= 2) delete this.cache[keys[0]];
      const tex = P.paintTrack(tr);
      return (this.cache[key] = { tex, mips: P.mips(tex), mini: P.minimap(tr, 160), props: P.spriteSet(tr.theme), th: P.THEMES[tr.theme], sky: null });
    }
    reset() { this.cam.ok = false; this.parts.length = 0; this.shake = 0; this.flash = 0; this.splash = 0; }

    // ---------- particles in the world ----------
    spawn(x, y, z, vx, vy, vz, life, size, color, kind) {
      const lim = this.lowfx ? 70 : 220;
      if (this.parts.length >= lim) this.parts.shift();
      this.parts.push({ x, y, z, vx, vy, vz, life, max: life, size, color, kind: kind || 'sq' });
    }
    onEvents(race, follow) {
      for (const e of race.events) {
        const k = race.karts[e.k];
        const me = e.k === follow;
        switch (e.type) {
          case 'coin': for (let i = 0; i < 5; i++) this.spawn(e.x, e.y, 8, (Math.random() - 0.5) * 80, (Math.random() - 0.5) * 80, 60 + Math.random() * 60, 0.5, 3, '#ffd23f'); break;
          case 'dice': for (let i = 0; i < 10; i++) this.spawn(e.x, e.y, 12, (Math.random() - 0.5) * 140, (Math.random() - 0.5) * 140, 80 + Math.random() * 90, 0.7, 4, SPARK[i % 4], 'conf'); break;
          case 'hit': this.burst(k.x, k.y, 16, '#f4f1ea', 'star'); if (me) { this.shake = 14; this.flash = 0.25; } break;
          case 'block': this.burst(k.x, k.y, 12, '#5ff3e0', 'conf'); break;
          case 'wall': if (me) this.shake = Math.max(this.shake, Math.min(10, e.power / 30)); for (let i = 0; i < 6; i++) this.spawn(e.x, e.y, 6, (Math.random() - 0.5) * 120, (Math.random() - 0.5) * 120, 50, 0.4, 3, '#bdb6c8'); break;
          case 'turbo': case 'pad': if (me) this.speedLines = 0.8; break;
          case 'boost': if (me) this.speedLines = 1; break;
          case 'splash': this.splash = 1.6; break;
          case 'fall': for (let i = 0; i < 14; i++) this.spawn(k.x, k.y, 0, (Math.random() - 0.5) * 60, (Math.random() - 0.5) * 60, 120 + Math.random() * 100, 0.8, 4, '#5ff3e0'); break;
          case 'finish': if (me) for (let i = 0; i < 60; i++) this.spawn(k.x + (Math.random() - 0.5) * 80, k.y + (Math.random() - 0.5) * 80, 40 + Math.random() * 60, 0, 0, 20 + Math.random() * 60, 2, 5, SPARK[i % 4], 'conf'); break;
          case 'airdrop': for (let i = 0; i < 12; i++) this.spawn(k.x + (Math.random() - 0.5) * 50, k.y + (Math.random() - 0.5) * 50, 90 + Math.random() * 40, 0, 0, -40, 1.2, 5, '#ffd23f'); break;
          case 'rugGone': for (let i = 0; i < 8; i++) this.spawn(e.x, e.y, 4, (Math.random() - 0.5) * 90, (Math.random() - 0.5) * 90, 90, 0.6, 4, i % 2 ? '#6b1f3a' : '#ffd23f', 'conf'); break;
        }
      }
    }
    burst(x, y, n, color, kind) { for (let i = 0; i < n; i++) { const a = Math.random() * TAU; this.spawn(x, y, 16, Math.cos(a) * 100, Math.sin(a) * 100, 80 + Math.random() * 100, 0.7, 5, color, kind); } }
    tickParts(dt, race) {
      for (const p of this.parts) { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.vz -= 260 * dt; if (p.z < 0) { p.z = 0; p.vz *= -0.3; p.vx *= 0.7; p.vy *= 0.7; } }
      this.parts = this.parts.filter(p => p.life > 0);
      // drift sparks, exhaust, dust
      for (const k of race.karts) {
        if (k.out || k.fallT > 0) continue;
        const bx = k.x + Math.cos(k.a) * 2, by = k.y + Math.sin(k.a) * 2, rx = -Math.sin(k.a), ry = Math.cos(k.a);
        if (k.drift && Math.random() < (this.lowfx ? 0.35 : 0.8)) {
          const lvl = k.charge >= 2.6 ? 3 : k.charge >= 1.6 ? 2 : k.charge >= 0.8 ? 1 : 0;
          for (const s of [-1, 1]) this.spawn(bx + rx * s * 11, by + ry * s * 11, 2, -Math.cos(k.a) * 15 + (Math.random() - 0.5) * 50, -Math.sin(k.a) * 15 + (Math.random() - 0.5) * 50, 40 + Math.random() * 60, 0.22, lvl ? 3.5 : 2.5, SPARK[lvl]);
        }
        if (k.boostT > 0 && Math.random() < 0.7) this.spawn(bx, by, 6, -Math.cos(k.a) * 90, -Math.sin(k.a) * 90, 20, 0.3, 5, this.exhaustColor(k), 'puff');
        if (k.offroad && k.v > 60 && Math.random() < 0.5) this.spawn(bx + rx * (Math.random() - 0.5) * 20, by + ry * (Math.random() - 0.5) * 20, 2, 0, 0, 40, 0.4, 5, race.track.theme === 'ravine' ? '#d8884a' : '#6a6673', 'puff');
      }
    }
    exhaustColor(k) {
      const e = D.EXHAUSTS.find(x => x.id === k.exhaust) || D.EXHAUSTS[0];
      if (e.color === 'rainbow') return SPARK[1 + Math.floor(Math.random() * 3)];
      return e.color;
    }

    // ---------- camera ----------
    updateCam(race, dt, followIdx) {
      const k = race.karts[followIdx] || race.karts[0];
      const c = this.cam;
      const lookA = k.spinT > 0 ? k.m : k.a;
      if (!c.ok) { c.a = lookA; c.x = k.x; c.y = k.y; c.ok = true; c.intro = race.t < race.countdown ? 1 : 0; }
      let da = wrapA(lookA - c.a);
      c.a = wrapA(c.a + da * clamp(dt * (k.drift ? 4.5 : 7), 0, 1));
      c.x = k.x; c.y = k.y;
      if (race.t < race.countdown) c.intro = clamp((race.countdown - race.t) / race.countdown, 0, 1);
      else c.intro = Math.max(0, c.intro - dt * 1.5);
      c.finish = k.finished ? Math.min(1, (c.finish || 0) + dt * 0.5) : 0;
      c.kart = k;
    }

    // ---------- the frame ----------
    draw(race, dt, opts) {
      opts = opts || {};
      const ctx = this.ctx, W = this.W, H = this.H, dpr = this.dpr;
      const pack = this.prepare(race.track), th = pack.th;
      this.updateCam(race, dt, opts.follow || 0);
      this.tickParts(dt, race);
      const c = this.cam;
      // camera: swoops in during the countdown, orbits a little after the finish
      const orbit = c.finish ? c.finish * 0.9 * Math.sin(race.t * 0.3) : 0;
      const ca = c.a + orbit;
      const back = this.back * (1 + c.intro * 2.2), camH = this.camH * (1 + c.intro * 2.5);
      const fx = Math.cos(ca), fy = Math.sin(ca), rx = -fy, ry = fx;
      let sx = 0, sy = 0;
      if (this.shake > 0) { sx = (Math.random() - 0.5) * this.shake; sy = (Math.random() - 0.5) * this.shake; this.shake = Math.max(0, this.shake - dt * 40); }
      const camX = c.x - fx * back, camY = c.y - fy * back;
      const f = this.f, hz = this.horizon + sy;
      const view = { camX, camY, fx, fy, rx, ry, f, hz, camH, W, H, sx };
      this.view = view;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.drawSky(ctx, pack, race, ca, hz);
      this.drawGround(ctx, pack, view);
      // haze where the ground meets the sky
      const fogH = this.fog ? H * 0.45 : Math.max(30, H * 0.07);
      const g = ctx.createLinearGradient(0, hz, 0, hz + fogH);
      g.addColorStop(0, th.fog + (this.fog ? '0.98)' : '0.9)')); g.addColorStop(1, th.fog + '0)');
      ctx.fillStyle = g; ctx.fillRect(0, hz - 1, W, fogH + 1);
      this.drawSprites(ctx, pack, race, view, opts);
      if (this.fog) { const g2 = ctx.createLinearGradient(0, hz, 0, H); g2.addColorStop(0, th.fog + '0.85)'); g2.addColorStop(0.5, th.fog + '0.25)'); g2.addColorStop(1, th.fog + '0)'); ctx.fillStyle = g2; ctx.fillRect(0, hz, W, H - hz); }
      this.drawScreenFx(ctx, race, dt, opts);
      if (opts.minimap !== false) this.drawMinimap(ctx, pack, race, opts.follow || 0);
    }
    drawSky(ctx, pack, race, ca, hz) {
      const W = this.W, th = pack.th;
      const g = ctx.createLinearGradient(0, 0, 0, hz);
      g.addColorStop(0, th.sky0); g.addColorStop(1, th.sky1);
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, hz + 2);
      // stars, fixed to the sky so they turn with you
      const off = (ca / TAU) * this.skyW;
      ctx.fillStyle = '#f4f1ea';
      for (let i = 0; i < (this.lowfx ? 30 : 70); i++) {
        const x = ((hash(i * 7) * this.skyW - off) % this.skyW + this.skyW) % this.skyW, y = hash(i * 13) * hz * 0.75;
        if (x > W) continue; ctx.globalAlpha = 0.3 + hash(i * 3) * 0.6; const s = hash(i) < 0.15 ? 2.5 : 1.5; ctx.fillRect(x, y, s, s);
      }
      ctx.globalAlpha = 1;
      // a paper moon
      const mx = ((this.skyW * 0.3 - off) % this.skyW + this.skyW) % this.skyW;
      if (mx < W + 60) {
        const r = Math.max(18, hz * 0.14);
        ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.arc(mx + 4, hz * 0.32 + 5, r, 0, TAU); ctx.fill();
        ctx.fillStyle = th.moon; ctx.beginPath(); ctx.arc(mx, hz * 0.32, r, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.beginPath(); ctx.arc(mx - r * 0.3, hz * 0.32 - r * 0.2, r * 0.22, 0, TAU); ctx.arc(mx + r * 0.35, hz * 0.32 + r * 0.25, r * 0.15, 0, TAU); ctx.fill();
      }
      if (!pack.sky) pack.sky = P.skyline(race.track.theme, this.skyW, Math.round(Math.max(120, hz * 0.6)));
      const s = pack.sky, y = hz - s.height + 2;
      let x = -(((off * 1.6) % s.width) + s.width) % s.width;
      for (; x < W; x += s.width) ctx.drawImage(s, x, y);
    }
    drawGround(ctx, pack, v) {
      const { W, H, f, hz, camH, camX, camY, fx, fy, rx, ry } = v;
      const dpr = this.dpr;
      ctx.fillStyle = pack.th.wall; ctx.fillRect(0, hz, W, H - hz);
      const maxD = 2400;
      const y0 = Math.max(Math.ceil(hz + camH * f / maxD), Math.ceil(hz) + 1);
      const mips = pack.mips;
      let y = y0;
      while (y < H) {
        const rowFrac = (y - hz) / (H - hz);
        const st = this.lowfx ? 3 + Math.floor(rowFrac * 2) : 2;
        const d1 = camH * f / (y - hz), d2 = camH * f / (y + st - hz);
        // anchor each strip on the middle of the screen at its average width, so both curbs stay smooth
        const hw1 = camH * f / (y + st / 2 - hz) * (W / 2) / f, hw2 = hw1;
        const Ax = camX + fx * d1 - rx * hw1, Ay = camY + fy * d1 - ry * hw1;
        const Bx = camX + fx * d1 + rx * hw1, By = camY + fy * d1 + ry * hw1;
        const Cx = camX + fx * d2 - rx * hw2, Cy = camY + fy * d2 - ry * hw2;
        const e1x = Bx - Ax, e1y = By - Ay, e2x = Cx - Ax, e2y = Cy - Ay;
        const det = e1x * e2y - e2x * e1y;
        if (Math.abs(det) < 1e-6) { y += st; continue; }
        const tpp = (2 * hw1) / W; // world units per screen pixel on this row
        const lvl = Math.min(mips.length - 1, Math.max(0, Math.floor(Math.log2(Math.max(1, tpp * 0.9)))));
        const sc = 1 << lvl;
        const a = W * e2y / det, c = -W * e2x / det, b = -st * e1y / det, d = st * e1x / det;
        const e = -(a * Ax + c * Ay), ff = -(b * Ax + d * Ay) + y;
        ctx.save();
        ctx.beginPath(); ctx.rect(0, y, W, st + 0.6); ctx.clip();
        ctx.setTransform(a * sc * dpr, b * sc * dpr, c * sc * dpr, d * sc * dpr, e * dpr, ff * dpr);
        ctx.drawImage(mips[lvl], 0, 0);
        ctx.restore();
        y += st;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    project(v, x, y, z) {
      const dx = x - v.camX, dy = y - v.camY;
      const fz = dx * v.fx + dy * v.fy; if (fz < 6) return null;
      const side = dx * v.rx + dy * v.ry, s = v.f / fz;
      return { x: v.W / 2 + side * s + v.sx, y: v.hz + (v.camH - (z || 0)) * s, s, d: fz };
    }
    drawSprites(ctx, pack, race, v, opts) {
      const list = []; this.tags = [];
      const W = this.W, t = race.t;
      const add = (x, y, z, kind, o) => { const p = this.project(v, x, y, z); if (!p || p.d > 1700 || p.x < -W * 0.6 || p.x > W * 1.6) return; list.push({ p, kind, o }); };
      for (const pr of race.track.props) add(pr.x, pr.y, 0, 'prop', pr);
      race.dice.forEach((d, i) => { if (d.t <= 0) add(d.x, d.y, 0, 'dice', i); });
      for (const ch of race.chips) if (ch.t <= 0) add(ch.x, ch.y, 0, 'chip', ch);
      for (const r of race.rugs) add(r.x, r.y, 0, 'rug', r);
      for (const s of race.shots) add(s.x, s.y, s.z || 0, 'shot', s);
      for (const k of race.karts) if (!(k.out && race.mode === 'battle' && k.spinT <= 0)) add(k.x, k.y, 0, 'kart', k);
      for (const p of this.parts) add(p.x, p.y, p.z, 'part', p);
      list.sort((a, b) => b.p.d - a.p.d);
      for (const it of list) {
        if (it.kind === 'kart' && it.o.i === (opts.follow || 0)) { this.drawTags(ctx); this.tags = []; } // tags go behind your own driver
        this.drawOne(ctx, pack, race, it, t, v, opts);
      }
      this.drawTags(ctx);
    }
    drawOne(ctx, pack, race, it, t, v, opts) {
      const { p, kind, o } = it, s = p.s;
      let fade = p.d > 1300 ? clamp((1700 - p.d) / 400, 0, 1) : 1;
      if (kind === 'prop') fade *= clamp((p.d - 25) / 45, 0, 1); // scenery melts away before it can block the camera
      if (fade <= 0) return;
      ctx.globalAlpha = fade;
      if (kind === 'prop') {
        const imgs = pack.props[o.kind]; if (!imgs) { ctx.globalAlpha = 1; return; }
        const img = imgs[Math.floor(hash(o.x * 7 + o.y) * imgs.length)];
        const h = (P.PROP_H[o.kind] || 80) * o.s * s, w = h * img.width / img.height;
        if (h > 2) ctx.drawImage(img, p.x - w / 2, p.y - h, w, h);
      } else if (kind === 'dice') {
        const fr = this.dice[Math.floor(t * 10 + o * 3) % this.dice.length];
        const h = 30 * s, w = h * fr.width / fr.height, bob = Math.sin(t * 3 + o) * 4 * s;
        ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(p.x, p.y, w * 0.4, w * 0.1, 0, 0, TAU); ctx.fill();
        ctx.drawImage(fr, p.x - w / 2, p.y - h - 6 * s + bob, w, h);
      } else if (kind === 'chip') {
        const fr = this.chip[Math.floor(t * 12 + o.x) % this.chip.length], w = 12 * s;
        ctx.drawImage(fr, p.x - w / 2, p.y - w * 1.4, w, w);
      } else if (kind === 'rug') {
        const w = 30 * s, h = w * 0.35;
        ctx.drawImage(this.rug, p.x - w / 2, p.y - h * 0.8, w, h);
      } else if (kind === 'shot') {
        if (o.kind === 'candle') { const h = 24 * s, w = h * 0.38; ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(p.x, p.y + 18 * s * 0 + 0, w * 0.6, w * 0.2, 0, 0, TAU); ctx.fill(); ctx.save(); ctx.translate(p.x, p.y - h * 0.6); ctx.rotate(t * 12); ctx.drawImage(this.candle, -w / 2, -h / 2, w, h); ctx.restore(); }
        else { const w = 30 * s, h = w * 0.66; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.sin(t * 8) * 0.15); ctx.drawImage(this.plane, -w / 2, -h / 2, w, h); ctx.restore(); }
      } else if (kind === 'part') {
        const sz = Math.max(1, o.size * s * 0.5);
        ctx.globalAlpha = fade * clamp(o.life / o.max * 1.5, 0, 1);
        ctx.fillStyle = o.color;
        if (o.kind === 'puff') { ctx.beginPath(); ctx.arc(p.x, p.y, sz * (1.5 - o.life / o.max), 0, TAU); ctx.fill(); }
        else if (o.kind === 'star') { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(o.life * 8); ctx.fillRect(-sz, -sz * 0.3, sz * 2, sz * 0.6); ctx.fillRect(-sz * 0.3, -sz, sz * 0.6, sz * 2); ctx.restore(); }
        else if (o.kind === 'conf') { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(o.life * 10 + o.x); ctx.fillRect(-sz, -sz * 0.5, sz * 2, sz); ctx.restore(); }
        else ctx.fillRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
      } else if (kind === 'kart') this.drawKartSprite(ctx, race, o, p, t, v, opts);
      ctx.globalAlpha = 1;
    }
    drawKartSprite(ctx, race, k, p, t, v, opts) {
      const s = p.s, kart = D.KARTS.find(x => x.id === k.kartId) || D.KARTS[0];
      const paint = (D.PAINTS.find(x => x.id === k.paint) || {}).color || null;
      const ca = Math.atan2(v.fy, v.fx);
      let rel = wrapA(k.a - ca);
      let turn = Math.sin(rel) * 1.6 + k.steerVis * 0.25;
      if (Math.abs(rel) > Math.PI / 2) turn = Math.sign(turn) * (2 - Math.abs(turn) * 0.5);
      let tilt = k.drift ? -k.drift * 0.08 : 0;
      if (k.spinT > 0) { tilt = Math.sin(t * 25) * 0.3; turn = Math.sin(t * 20) * 1.5; }
      let w = 26 * s;
      let y = p.y - k.z * s;
      if (k.fallT > 0) { w *= clamp(k.fallT / 1.2, 0.1, 1); y += (1.2 - k.fallT) * 30 * s; }
      const bounce = (k.v > 20 && k.z <= 0 ? Math.abs(Math.sin(t * 22 + k.i)) * 0.8 : 0) * s;
      if (k.out) ctx.globalAlpha *= 0.35;
      // a tailgater between the camera and you turns see-through instead of blocking the road
      if (k.i !== (opts.follow || 0)) ctx.globalAlpha *= clamp(0.3 + (p.d - this.back * 0.6) / (this.back * 0.35) * 0.7, 0.3, 1);
      ctx.save(); ctx.translate(p.x, y);
      if (k.z > 0) { ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(0, k.z * s, w * 0.5, w * 0.1, 0, 0, TAU); ctx.fill(); }
      P.drawKart(ctx, { w, kart, paint, img: this.images[k.slug], turn, bounce, tilt, shadow: k.z <= 0 });
      if (k.shieldT > 0) { const sw = w * 1.7; ctx.globalAlpha *= 0.55 + 0.25 * Math.sin(t * 10); ctx.drawImage(this.shield, -sw / 2, -sw * 0.95, sw, sw); ctx.globalAlpha = 1; }
      // battle: chip stacks on the back bumper
      if (race.mode === 'battle' && k.stacks > 0) {
        for (let j = 0; j < k.stacks; j++) { const cx = (j - (k.stacks - 1) / 2) * w * 0.28; for (let q = 0; q < 4; q++) { ctx.fillStyle = q % 2 ? '#f4f1ea' : ['#e23b3b', '#5ff3e0', '#ffd23f', '#39ff88'][k.i % 4]; ctx.fillRect(cx - w * 0.1, -w * 1.45 - q * w * 0.05, w * 0.2, w * 0.05); } }
      }
      // remember a name tag for rivals ahead or alongside; they are drawn together at the end
      if (k.i !== (opts.follow || 0) && s > 0.6 && !opts.noTags && p.d > this.back * 0.8 && p.x > 0 && p.x < this.W) this.tags.push({ x: p.x, y: y - w * 1.42, s, d: p.d, label: race.mode === 'battle' ? k.name : k.place + ' ' + k.name });
      ctx.restore();
    }
    // the three closest rivals get a tag; a tag that would cover another one moves up
    drawTags(ctx) {
      const placed = [], GAP = 3;
      ctx.textAlign = 'center';
      for (const g of this.tags.sort((a, b) => a.d - b.d).slice(0, 3)) {
        const fs = Math.round(clamp(10 * g.s, 11, 15)), h = fs + 5;
        ctx.font = fs + 'px "Space Grotesk", sans-serif';
        const w = ctx.measureText(g.label).width + 10, x = clamp(g.x, w / 2 + 4, this.W - w / 2 - 4);
        let y = g.y - h;
        for (let n = 0; n < 3; n++) for (const o of placed) if (Math.abs(x - o.x) < (w + o.w) / 2 + GAP && y < o.y + o.h + GAP && y + h + GAP > o.y) y = o.y - h - GAP;
        placed.push({ x, y, w, h });
        ctx.fillStyle = 'rgba(13,11,16,0.85)'; ctx.fillRect(x - w / 2, y, w, h);
        ctx.fillStyle = '#f4f1ea'; ctx.fillText(g.label, x, y + fs);
      }
    }
    drawScreenFx(ctx, race, dt, opts) {
      const W = this.W, H = this.H;
      const k = race.karts[opts.follow || 0];
      // speed lines while boosting: cut white streaks rushing outward
      if (k && k.boostT > 0) this.speedLines = Math.max(this.speedLines, 0.6);
      if (this.speedLines > 0 && !this.lowfx) {
        ctx.save(); ctx.globalAlpha = Math.min(0.55, this.speedLines * 0.6); ctx.strokeStyle = '#f4f1ea'; ctx.lineWidth = 2;
        const cx = W / 2, cy = this.horizon + 20;
        for (let i = 0; i < 18; i++) {
          const a = hash(i * 17 + Math.floor(race.t * 20)) * TAU, r0 = Math.max(W, H) * (0.35 + hash(i + Math.floor(race.t * 20)) * 0.25);
          ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); ctx.lineTo(cx + Math.cos(a) * r0 * 1.5, cy + Math.sin(a) * r0 * 1.5); ctx.stroke();
        }
        ctx.restore(); this.speedLines = Math.max(0, this.speedLines - dt * 1.5);
      }
      // whale splash: a torn blue wave sweeps up the screen
      if (this.splash > 0) {
        const t = 1.6 - this.splash, rise = clamp(t / 0.6, 0, 1), fall = clamp((this.splash) / 0.7, 0, 1);
        const top = H - H * 0.7 * rise * fall;
        ctx.save(); ctx.globalAlpha = 0.85;
        for (let layer = 0; layer < 3; layer++) {
          ctx.fillStyle = ['#1d3a8a', '#2a5ab0', '#5ff3e0'][layer];
          ctx.beginPath(); ctx.moveTo(0, H);
          for (let x = 0; x <= W + 20; x += 20) ctx.lineTo(x, top + layer * 24 + Math.sin(x * 0.03 + race.t * 6 + layer) * 14 + hash(x + layer) * 6);
          ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
        }
        ctx.restore(); this.splash = Math.max(0, this.splash - dt);
      }
      if (this.flash > 0) { ctx.fillStyle = 'rgba(226,59,59,' + (this.flash * 1.2).toFixed(2) + ')'; ctx.fillRect(0, 0, W, H); this.flash = Math.max(0, this.flash - dt); }
      // paper vignette
      if (!this.vig || this.vig.w !== W || this.vig.h !== H) {
        const c = P.mk(W, H), g = c.getContext('2d'), gr = g.createRadialGradient(W / 2, H * 0.55, Math.min(W, H) * 0.35, W / 2, H * 0.55, Math.max(W, H) * 0.75);
        gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.55)'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
        g.globalCompositeOperation = 'overlay'; g.globalAlpha = 0.12; g.fillStyle = g.createPattern(P.grain(), 'repeat'); g.fillRect(0, 0, W, H);
        this.vig = c; c.w = W; c.h = H;
      }
      ctx.drawImage(this.vig, 0, 0, W, H);
    }
    drawMinimap(ctx, pack, race, follow) {
      const size = Math.round(clamp(Math.min(this.W, this.H) * 0.26, 90, 150));
      const x0 = this.W - size - 10, y0 = this.H > this.W ? 70 : 66;
      ctx.save();
      ctx.globalAlpha = 0.9; ctx.fillStyle = 'rgba(13,11,16,0.75)'; ctx.fillRect(x0 - 4, y0 - 4, size + 8, size + 8);
      ctx.drawImage(pack.mini, x0, y0, size, size); ctx.globalAlpha = 1;
      const sc = size / T.WORLD;
      const cols = ['#ff4fa3', '#5ff3e0', '#ffd23f', '#39ff88', '#c46bff', '#ff6b3b', '#8d96a8', '#f4f1ea'];
      for (const k of race.karts) {
        if (k.out) continue;
        const me = k.i === follow;
        ctx.fillStyle = me ? '#ff4fa3' : '#0d0b10'; ctx.strokeStyle = me ? '#f4f1ea' : cols[(k.i + 1) % cols.length];
        ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x0 + k.x * sc, y0 + k.y * sc, me ? 5 : 3.5, 0, TAU); ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    }
  }

  root.DPKRender = { Renderer };
})(typeof window !== 'undefined' ? window : globalThis);
