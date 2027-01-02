/* paint.js - cuts the construction paper: each track's ground sheet (one big texture the camera flies over),
   the scenery cut-outs, dice, chips, rugs and candles. Everything is drawn once at load and reused. */
(function (root) {
  'use strict';
  const T = root.DPKTracks;
  const TAU = Math.PI * 2;
  function hash(n) { n = (n | 0) * 374761393; n = (n ^ (n >>> 13)) * 1274126177; return ((n ^ (n >>> 16)) >>> 0) / 4294967296; }
  function mk(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }

  const THEMES = {
    strip:  { wall: '#120a1c', wallEdge: '#ff4fa3', off: '#4a0f2e', off2: '#2a0a22', offInk: '#ffd23f', road: '#1c1a22', road2: '#26232e', rumbleA: '#ff4fa3', rumbleB: '#f4f1ea', line: '#5ff3e0',
              sky0: '#07040f', sky1: '#3b0f4a', far: '#1d0c2c', near: '#10061a', neonA: '#ff4fa3', neonB: '#5ff3e0', moon: '#ffd7a8', fog: 'rgba(59,15,74,', signs: ['DEGEN VEGAS', 'LOOSE SLOTS', 'PAWN', 'OPEN 24/7', 'NO REFUNDS', 'CHAPEL'] },
    ravine: { wall: '#2c121c', wallEdge: '#ffb000', off: '#c8743a', off2: '#a95c2c', offInk: '#e7a45f', road: '#6a3a2a', road2: '#7a4532', rumbleA: '#ffd23f', rumbleB: '#2c121c', line: '#ffd23f',
              sky0: '#1d0b1e', sky1: '#e2683c', far: '#6b2f3a', near: '#2c121c', neonA: '#ffd23f', neonB: '#ff4fa3', moon: '#fff2c9', fog: 'rgba(226,104,60,', signs: ['NO REFUNDS', 'RUG PULL RAVINE', 'HODL', 'LAST GAS 200 MI', 'CASH 4 GOLD'] },
    grave:  { wall: '#0b0d10', wallEdge: '#39ff88', off: '#2b2a36', off2: '#22212c', offInk: '#4a5a3a', road: '#5a5663', road2: '#6a6673', rumbleA: '#39ff88', rumbleB: '#0b0d10', line: '#b9ffd8',
              sky0: '#04060a', sky1: '#1d2a2a', far: '#142020', near: '#0a0f10', neonA: '#39ff88', neonB: '#c46bff', moon: '#e8f7d0', fog: 'rgba(40,60,55,', signs: ['REST IN PISS', 'HODL', 'NO REFUNDS', 'GRAVE DANGER'] },
    pier:   { wall: '#05070d', wallEdge: '#5ff3e0', off: '#0a1224', off2: '#0d1a33', offInk: '#1d3a5c', road: '#8a5a3a', road2: '#9c6a45', rumbleA: '#f4f1ea', rumbleB: '#e23b3b', line: '#ffd23f',
              sky0: '#050714', sky1: '#24305c', far: '#151d3a', near: '#0a0f22', neonA: '#5ff3e0', neonB: '#ffd23f', moon: '#f4f1ea', fog: 'rgba(36,48,92,', signs: ['DEGEN PARK PIER', 'NO SWIMMING', 'BAIT', 'OPEN 24/7'] },
    pit:    { wall: '#0d0b10', wallEdge: '#ffd23f', off: '#0f3a2a', off2: '#0b2e21', offInk: '#ffd23f', road: '#0f3a2a', road2: '#124431', rumbleA: '#ffd23f', rumbleB: '#e23b3b', line: '#ffd23f',
              sky0: '#07040f', sky1: '#2a0f2a', far: '#1a0a1e', near: '#0d0610', neonA: '#ffd23f', neonB: '#ff4fa3', moon: '#ffd7a8', fog: 'rgba(42,15,42,', signs: ['THE PIT', 'HOUSE ALWAYS WINS', 'NO REFUNDS'] },
  };

  // ---------- paper helpers ----------
  function grainTile() {
    const c = mk(128, 128), g = c.getContext('2d'), d = g.createImageData(128, 128);
    for (let i = 0; i < d.data.length; i += 4) { const v = 128 + (Math.random() - 0.5) * 80 + (Math.random() < 0.01 ? 80 : 0); d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
    g.putImageData(d, 0, 0);
    g.globalAlpha = 0.18; g.strokeStyle = '#fff';
    for (let i = 0; i < 40; i++) { const x = Math.random() * 128, y = Math.random() * 128, a = Math.random() * TAU, l = 4 + Math.random() * 12; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
    return c;
  }
  let GRAIN = null;
  function grain() { return GRAIN || (GRAIN = grainTile()); }
  function paperOverlay(g, w, h, alpha) {
    // grain only where there is paper: keep a copy of the cut-out's outline and mask back to it
    const keep = mk(w, h); keep.getContext('2d').drawImage(g.canvas, 0, 0);
    g.save(); g.globalAlpha = alpha; g.globalCompositeOperation = 'overlay';
    g.fillStyle = g.createPattern(grain(), 'repeat'); g.fillRect(0, 0, w, h);
    g.globalAlpha = 1; g.globalCompositeOperation = 'destination-in'; g.drawImage(keep, 0, 0); g.restore();
  }
  function paperOverlaySolid(g, w, h, alpha) {
    g.save(); g.globalAlpha = alpha; g.globalCompositeOperation = 'overlay';
    g.fillStyle = g.createPattern(grain(), 'repeat'); g.fillRect(0, 0, w, h); g.restore();
  }
  // a shape cut with slightly torn edges: wobble a polygon
  function tornPoly(g, pts, amp, seed) {
    g.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.floor(L / 5));
      for (let s = 0; s < n; s++) {
        const t = s / n, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
        const j = (hash(seed + i * 97 + s) - 0.5) * amp;
        const nx = -(b[1] - a[1]) / (L || 1), ny = (b[0] - a[0]) / (L || 1);
        if (i === 0 && s === 0) g.moveTo(x + nx * j, y + ny * j); else g.lineTo(x + nx * j, y + ny * j);
      }
    }
    g.closePath();
  }
  function cut(g, pts, fill, seed, shadow) {
    if (shadow !== false) { g.save(); g.translate(3, 4); tornPoly(g, pts, 2.2, seed); g.fillStyle = 'rgba(0,0,0,0.5)'; g.fill(); g.restore(); }
    tornPoly(g, pts, 2.2, seed); g.fillStyle = fill; g.fill();
  }
  function rectPts(x, y, w, h) { return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; }
  function circPts(cx, cy, r, n) { const p = []; n = n || 18; for (let i = 0; i < n; i++) { const a = i / n * TAU; p.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } return p; }

  // ---------- the ground sheet ----------
  function centrePath(g, tr, off) {
    g.beginPath();
    for (let i = 0; i <= tr.N; i++) { const j = i % tr.N, p = tr.c[j]; const x = p[0] - tr.ty[j] * (off || 0), y = p[1] + tr.tx[j] * (off || 0); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
    g.closePath();
  }
  function offPattern(theme, th) {
    const c = mk(256, 256), g = c.getContext('2d');
    g.fillStyle = th.off; g.fillRect(0, 0, 256, 256);
    if (theme === 'strip' || theme === 'pit') {
      // casino carpet: cut paper diamonds, dots and dice pips
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        const cx = x * 64 + (y % 2 ? 32 : 0), cy = y * 64 + 32;
        g.fillStyle = th.off2; g.beginPath(); g.moveTo(cx, cy - 26); g.lineTo(cx + 22, cy); g.lineTo(cx, cy + 26); g.lineTo(cx - 22, cy); g.closePath(); g.fill();
        g.fillStyle = (x + y) % 2 ? th.offInk : '#5ff3e0'; g.globalAlpha = 0.75;
        g.beginPath(); g.arc(cx, cy, 5, 0, TAU); g.fill(); g.globalAlpha = 1;
        g.strokeStyle = th.offInk; g.globalAlpha = 0.35; g.lineWidth = 2; g.strokeRect(cx - 40 + 8, cy - 40 + 8, 16, 16); g.globalAlpha = 1;
      }
    } else if (theme === 'ravine') {
      for (let i = 0; i < 14; i++) { g.fillStyle = i % 2 ? th.off2 : '#d8884a'; g.globalAlpha = 0.6; g.beginPath(); const y = hash(i * 7) * 256; g.ellipse(hash(i * 3) * 256, y, 30 + hash(i) * 40, 6 + hash(i + 9) * 6, 0, 0, TAU); g.fill(); }
      g.globalAlpha = 1; g.fillStyle = '#5a2c1c';
      for (let i = 0; i < 30; i++) { g.beginPath(); g.arc(hash(i * 11) * 256, hash(i * 13) * 256, 1.5 + hash(i * 17) * 2.5, 0, TAU); g.fill(); }
    } else if (theme === 'grave') {
      for (let i = 0; i < 60; i++) { g.fillStyle = i % 3 ? th.off2 : '#333a2c'; const x = hash(i * 5) * 256, y = hash(i * 9) * 256; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 3, y - 9 - hash(i) * 8); g.lineTo(x + 6, y); g.fill(); }
      g.fillStyle = '#6a3a2a'; g.globalAlpha = 0.5;
      for (let i = 0; i < 12; i++) { g.beginPath(); g.ellipse(hash(i * 31) * 256, hash(i * 37) * 256, 5, 3, hash(i) * 3, 0, TAU); g.fill(); }
      g.globalAlpha = 1;
    } else if (theme === 'pier') {
      g.strokeStyle = th.offInk; g.lineWidth = 3;
      for (let i = 0; i < 18; i++) { const x = hash(i * 5) * 256, y = hash(i * 7) * 256; g.globalAlpha = 0.5 + hash(i) * 0.4; g.beginPath(); g.moveTo(x - 20, y); g.quadraticCurveTo(x - 10, y - 6, x, y); g.quadraticCurveTo(x + 10, y + 6, x + 20, y); g.stroke(); }
      g.globalAlpha = 1;
    }
    paperOverlaySolid(g, 256, 256, 0.35);
    return c;
  }
  function roadPattern(theme, th) {
    const c = mk(128, 128), g = c.getContext('2d');
    g.fillStyle = th.road; g.fillRect(0, 0, 128, 128);
    if (theme === 'grave') { // cobbles
      for (let y = 0; y < 8; y++) for (let x = 0; x < 6; x++) { g.fillStyle = (x + y) % 3 ? th.road2 : '#4e4a57'; g.beginPath(); g.ellipse(x * 22 + (y % 2) * 11 + 6, y * 16 + 8, 9, 6.5, 0, 0, TAU); g.fill(); }
    } else if (theme === 'pit') {
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if ((x + y) % 2) { g.fillStyle = th.road2; g.fillRect(x * 32, y * 32, 32, 32); }
    } else {
      for (let i = 0; i < 90; i++) { g.fillStyle = i % 2 ? th.road2 : 'rgba(0,0,0,0.25)'; g.fillRect(hash(i * 3) * 128, hash(i * 5) * 128, 2 + hash(i) * 4, 2 + hash(i * 7) * 3); }
    }
    paperOverlaySolid(g, 128, 128, 0.3);
    return c;
  }
  function dashed(g, tr, off, width, dash, colA, colB) {
    g.lineWidth = width; g.lineCap = 'butt';
    g.setLineDash([dash, dash]); g.strokeStyle = colA; centrePath(g, tr, off); g.stroke();
    g.lineDashOffset = dash; g.strokeStyle = colB; centrePath(g, tr, off); g.stroke();
    g.setLineDash([]); g.lineDashOffset = 0;
  }
  function paintTrack(tr) {
    const th = THEMES[tr.theme], W = T.WORLD;
    const c = mk(W, W), g = c.getContext('2d');
    g.lineJoin = 'round'; g.lineCap = 'round';
    // the table the paper sits on
    g.fillStyle = th.wall; g.fillRect(0, 0, W, W);
    const offP = g.createPattern(offPattern(tr.theme, th), 'repeat'), roadP = g.createPattern(roadPattern(tr.theme, th), 'repeat');
    if (tr.arena) {
      const [x0, x1] = tr.floor;
      g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(x0 + 8, x0 + 10, x1 - x0, x1 - x0);
      g.fillStyle = roadP; g.fillRect(x0, x0, x1 - x0, x1 - x0);
      // gold rail and a big printed roulette wheel in the middle
      g.strokeStyle = th.wallEdge; g.lineWidth = 8; g.strokeRect(x0 + 4, x0 + 4, x1 - x0 - 8, x1 - x0 - 8);
      for (let i = 0; i < 18; i++) { g.fillStyle = i % 2 ? '#e23b3b' : '#0d0b10'; g.beginPath(); g.moveTo(1024, 1024); g.arc(1024, 1024, 330, i / 18 * TAU, (i + 1) / 18 * TAU); g.closePath(); g.globalAlpha = 0.55; g.fill(); }
      g.globalAlpha = 1; g.strokeStyle = th.wallEdge; g.lineWidth = 5; g.beginPath(); g.arc(1024, 1024, 330, 0, TAU); g.stroke();
      for (const [px, py] of tr.pillars) { const s = px === 1024 ? 70 : 52; cut(g, rectPts(px - s, py - s, s * 2, s * 2), '#1a1620', px + py); g.strokeStyle = th.neonB; g.lineWidth = 4; g.strokeRect(px - s + 6, py - s + 6, s * 2 - 12, s * 2 - 12); }
      paperOverlaySolid(g, W, W, 0.22);
      return c;
    }
    const half = tr.half, band = tr.def.band;
    if (tr.theme === 'pier') {
      g.fillStyle = offP; g.fillRect(0, 0, W, W);
      // pier: shadow, planks, rails
      g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = half * 2 + 16; g.save(); g.translate(6, 9); centrePath(g, tr); g.stroke(); g.restore();
      g.strokeStyle = roadP; g.lineWidth = half * 2 + 12; centrePath(g, tr); g.stroke();
      // plank seams across the boards
      g.strokeStyle = 'rgba(40,20,10,0.7)'; g.lineWidth = 2;
      for (let i = 0; i < tr.N; i += 2) { const p = tr.c[i]; g.beginPath(); g.moveTo(p[0] - tr.ty[i] * (half + 6), p[1] + tr.tx[i] * (half + 6)); g.lineTo(p[0] + tr.ty[i] * (half + 6), p[1] - tr.tx[i] * (half + 6)); g.stroke(); }
      for (let i = 0; i < tr.N; i += 9) for (const s of [-1, 1]) { const p = tr.c[i], x = p[0] - tr.ty[i] * (half + 6) * s, y = p[1] + tr.tx[i] * (half + 6) * s; g.fillStyle = (i / 9) % 2 ? th.rumbleA : th.rumbleB; g.beginPath(); g.arc(x, y, 5, 0, TAU); g.fill(); }
    } else {
      // off-road sheet with a dark drop shadow under it, then the rumble strip and the road
      g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = (half + band) * 2 + 10; g.save(); g.translate(7, 10); centrePath(g, tr); g.stroke(); g.restore();
      g.strokeStyle = offP; g.lineWidth = (half + band) * 2; centrePath(g, tr); g.stroke();
      g.strokeStyle = th.wallEdge; g.lineWidth = 3; g.globalAlpha = 0.9;
      for (const s of [-1, 1]) { centrePath(g, tr, s * (half + band - 1)); g.stroke(); }
      g.globalAlpha = 1;
      g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = half * 2 + 18; g.save(); g.translate(4, 6); centrePath(g, tr); g.stroke(); g.restore();
      dashed(g, tr, 0, half * 2 + 14, 16, th.rumbleA, th.rumbleB);
      g.strokeStyle = roadP; g.lineWidth = half * 2; centrePath(g, tr); g.stroke();
      // centre line, cut strips of tape
      g.strokeStyle = th.line; g.globalAlpha = 0.5; g.lineWidth = 3; g.setLineDash([26, 30]); centrePath(g, tr); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
      // fences where two parts of the track nearly meet
      g.fillStyle = th.wall; for (const k of tr.fence) { const gx = k % T.GN, gy = Math.floor(k / T.GN); g.fillRect(gx * T.CELL - 2, gy * T.CELL - 2, T.CELL + 4, T.CELL + 4); }
      g.fillStyle = th.wallEdge; for (const k of tr.fence) { const gx = k % T.GN, gy = Math.floor(k / T.GN); g.fillRect(gx * T.CELL + 2, gy * T.CELL + 2, 4, 4); }
    }
    // start line: a chequered strip of cut squares
    {
      const i = 0, p = tr.c[i], a = Math.atan2(tr.ty[i], tr.tx[i]);
      g.save(); g.translate(p[0], p[1]); g.rotate(a);
      for (let r = 0; r < 2; r++) for (let s = -Math.ceil(half / 8); s < Math.ceil(half / 8); s++) { g.fillStyle = (r + s) % 2 ? '#0d0b10' : '#f4f1ea'; g.fillRect(-8 + r * 8, s * 8, 8, 8); }
      g.restore();
    }
    // boost pads: neon chevrons
    for (const i0 of tr.pads) {
      const p = tr.c[(i0 + 3) % tr.N], a = Math.atan2(tr.ty[(i0 + 3) % tr.N], tr.tx[(i0 + 3) % tr.N]);
      g.save(); g.translate(p[0], p[1]); g.rotate(a);
      g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(-22, -22, 48, 48);
      g.fillStyle = '#0d0b10'; g.fillRect(-24, -24, 48, 48);
      for (let j = 0; j < 3; j++) { g.fillStyle = j === 1 ? th.neonB : th.neonA; g.beginPath(); g.moveTo(-18 + j * 14, -16); g.lineTo(-6 + j * 14, 0); g.lineTo(-18 + j * 14, 16); g.lineTo(-12 + j * 14, 16); g.lineTo(0 + j * 14, 0); g.lineTo(-12 + j * 14, -16); g.closePath(); g.fill(); }
      g.restore();
    }
    // a few big painted words on the road
    const words = { strip: ['DEGEN', 'VEGAS'], ravine: ['RUG', 'PULL'], grave: ['RIP', 'HODL'], pier: ['PIER', 'DEGEN'] }[tr.theme] || [];
    words.forEach((w, j) => {
      const i = Math.floor(tr.N * (0.3 + j * 0.35)), p = tr.c[i], a = Math.atan2(tr.ty[i], tr.tx[i]);
      g.save(); g.translate(p[0], p[1]); g.rotate(a + Math.PI / 2); g.globalAlpha = 0.28; g.fillStyle = '#f4f1ea';
      g.font = '40px "Bowlby One SC", Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(w, 0, 0); g.restore();
    });
    paperOverlaySolid(g, W, W, 0.25);
    return c;
  }
  // smaller copies for far rows, so distant ground doesn't shimmer
  function mips(tex) {
    const out = [tex]; let cur = tex;
    while (cur.width > 256) { const n = mk(cur.width / 2, cur.height / 2), g = n.getContext('2d'); g.imageSmoothingEnabled = true; g.drawImage(cur, 0, 0, n.width, n.height); out.push(n); cur = n; }
    return out;
  }
  function minimap(tr, size) {
    const c = mk(size, size), g = c.getContext('2d'), s = size / T.WORLD;
    g.scale(s, s); g.lineJoin = g.lineCap = 'round';
    if (tr.arena) { const [x0, x1] = tr.floor; g.fillStyle = 'rgba(244,241,234,0.85)'; g.fillRect(x0, x0, x1 - x0, x1 - x0); g.fillStyle = '#0d0b10'; for (const [px, py] of tr.pillars) { const h = px === 1024 ? 70 : 52; g.fillRect(px - h, py - h, h * 2, h * 2); } return c; }
    g.strokeStyle = 'rgba(0,0,0,0.8)'; g.lineWidth = tr.half * 2 + 60; centrePath(g, tr); g.stroke();
    g.strokeStyle = 'rgba(244,241,234,0.9)'; g.lineWidth = tr.half * 2; centrePath(g, tr); g.stroke();
    const p = tr.c[0]; g.fillStyle = '#ff4fa3'; g.fillRect(p[0] - 30, p[1] - 30, 60, 60);
    return c;
  }

  // ---------- scenery cut-outs (anchored bottom centre, drawn at 256 px tall) ----------
  function signCanvas(text, col) {
    const c = mk(10, 10); let g = c.getContext('2d');
    g.font = '44px "Bowlby One SC", Impact, sans-serif';
    const w = Math.ceil(g.measureText(text).width) + 50; c.width = w; c.height = 96; g = c.getContext('2d');
    cut(g, rectPts(6, 8, w - 14, 80), '#0d0b10', w, true);
    g.font = '44px "Bowlby One SC", Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = col; g.globalAlpha = 0.35; g.fillText(text, w / 2 + 2, 52); g.globalAlpha = 1; g.fillText(text, w / 2, 50);
    g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillText(text, w / 2, 48.5);
    return c;
  }
  function propSprite(kind, th, seed) {
    const c = mk(200, 256), g = c.getContext('2d'); g.lineJoin = 'round';
    const A = th.neonA, B = th.neonB;
    switch (kind) {
      case 'palm': {
        cut(g, [[92, 256], [108, 256], [112, 120], [104, 70], [96, 70], [90, 120]], '#3a2418', seed);
        for (let i = 0; i < 7; i++) { const a = -Math.PI / 2 + (i - 3) * 0.5, x2 = 100 + Math.cos(a) * 95, y2 = 70 + Math.sin(a) * 60 + 30;
          cut(g, [[100, 66], [(100 + x2) / 2 + 10 * Math.sin(a), (66 + y2) / 2 - 18], [x2, y2], [(100 + x2) / 2, (66 + y2) / 2 + 4]], i % 2 ? '#1f5a3a' : '#2a7a4a', seed + i); }
        g.fillStyle = A; g.fillRect(96, 160, 8, 96); break;
      }
      case 'cactus': {
        cut(g, [[84, 256], [116, 256], [116, 40], [100, 24], [84, 40]], '#2f6b3a', seed);
        cut(g, [[116, 150], [150, 150], [150, 80], [138, 70], [132, 80], [132, 132], [116, 132]], '#3a7a44', seed + 1);
        cut(g, [[84, 170], [54, 170], [54, 110], [64, 100], [70, 110], [70, 152], [84, 152]], '#3a7a44', seed + 2);
        g.strokeStyle = '#1d4a28'; g.lineWidth = 2; g.beginPath(); g.moveTo(100, 50); g.lineTo(100, 250); g.stroke(); break;
      }
      case 'mesa': {
        const c2 = mk(256, 256), g2 = c2.getContext('2d');
        cut(g2, [[0, 256], [20, 120], [60, 100], [200, 96], [236, 130], [256, 256]], '#8a3a2a', seed);
        cut(g2, [[30, 256], [40, 170], [220, 160], [240, 256]], '#6b2f2a', seed + 3);
        g2.fillStyle = '#b5543a'; g2.fillRect(40, 118, 170, 6); return c2;
      }
      case 'billboard': case 'sign': case 'marquee': {
        const text = th.signs[Math.floor(hash(seed) * th.signs.length)], col = hash(seed + 1) < 0.5 ? A : B;
        const s = signCanvas(text, col);
        const w = Math.min(s.width, 380), h2 = s.height * w / s.width;
        const c2 = mk(w + 20, 256), g2 = c2.getContext('2d');
        const top = kind === 'marquee' ? 30 : 60;
        cut(g2, rectPts(w / 2 - 4, top + h2 - 6, 10, 256 - top - h2 + 6), '#1a1620', seed);
        if (kind === 'billboard') cut(g2, rectPts(w / 2 + 40, top + h2 - 6, 10, 256 - top - h2 + 6), '#1a1620', seed + 2);
        g2.drawImage(s, 10, top, w, h2);
        if (kind === 'marquee') { for (let i = 0; i < 12; i++) { g2.fillStyle = i % 2 ? '#ffd23f' : '#f4f1ea'; g2.beginPath(); g2.arc(14 + i * (w - 8) / 11, top - 6, 4, 0, TAU); g2.fill(); } }
        return c2;
      }
      case 'slot': {
        cut(g, rectPts(50, 60, 100, 196), '#2a2f8a', seed);
        cut(g, rectPts(60, 90, 80, 50), '#f4f1ea', seed + 1, false);
        g.fillStyle = '#e23b3b'; g.font = '30px "Bowlby One SC", Impact'; g.textAlign = 'center'; g.fillText('7 7 7', 100, 126);
        cut(g, rectPts(150, 90, 8, 60), '#8d96a8', seed + 2); g.fillStyle = '#e23b3b'; g.beginPath(); g.arc(154, 86, 9, 0, TAU); g.fill();
        g.fillStyle = A; g.fillRect(56, 66, 88, 8); g.fillStyle = B; g.fillRect(56, 200, 88, 6); break;
      }
      case 'chipstack': {
        const cols = ['#e23b3b', '#f4f1ea', '#2a2f8a', '#1f7a45', '#ffd23f'];
        for (let st = 0; st < 3; st++) { const x = 60 + st * 40, n = 5 + Math.floor(hash(seed + st) * 7);
          for (let q = 0; q < n; q++) { const y = 246 - q * 14 - (st === 1 ? 0 : 0); g.fillStyle = 'rgba(0,0,0,0.4)'; g.beginPath(); g.ellipse(x + 3, y + 4, 24, 8, 0, 0, TAU); g.fill();
            g.fillStyle = cols[(q + st) % cols.length]; g.beginPath(); g.ellipse(x, y, 24, 8, 0, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,255,255,0.5)'; for (let d = -2; d <= 2; d++) g.fillRect(x + d * 9 - 2, y + 2, 4, 5); } }
        break;
      }
      case 'skull': {
        cut(g, [[60, 256], [60, 200], [70, 170], [130, 170], [140, 200], [140, 256]], '#e8dcc8', seed);
        cut(g, [[70, 180], [20, 150], [30, 140], [74, 168]], '#e8dcc8', seed + 1); cut(g, [[130, 180], [180, 150], [170, 140], [126, 168]], '#e8dcc8', seed + 2);
        g.fillStyle = '#1a1014'; g.beginPath(); g.arc(84, 205, 9, 0, TAU); g.arc(116, 205, 9, 0, TAU); g.fill(); break;
      }
      case 'tomb': {
        const w = 70 + hash(seed) * 30, h = 90 + hash(seed + 1) * 60, x = 100 - w / 2;
        const pts = [[x, 256], [x, 256 - h + w / 2]]; for (let i = 0; i <= 8; i++) { const a = Math.PI + i / 8 * Math.PI; pts.push([100 + Math.cos(a) * w / 2, 256 - h + w / 2 + Math.sin(a) * w / 2]); } pts.push([x + w, 256]);
        g.save(); g.translate(100, 256); g.rotate((hash(seed + 5) - 0.5) * 0.25); g.translate(-100, -256);
        cut(g, pts, hash(seed + 2) < 0.5 ? '#7a7684' : '#5e5a68', seed);
        g.fillStyle = '#2a2830'; g.font = '22px "Bowlby One SC", Impact'; g.textAlign = 'center';
        g.fillText(['RIP', 'HODL', 'REKT', 'GG'][Math.floor(hash(seed + 3) * 4)], 100, 256 - h * 0.45);
        g.fillStyle = A; g.globalAlpha = 0.55; g.fillRect(x + 6, 250, w - 12, 6); g.restore(); break;
      }
      case 'cross': { cut(g, [[92, 256], [108, 256], [108, 120], [140, 120], [140, 104], [108, 104], [108, 70], [92, 70], [92, 104], [60, 104], [60, 120], [92, 120]], '#4a4656', seed); break; }
      case 'tree': {
        cut(g, [[90, 256], [110, 256], [106, 150], [150, 80], [160, 40], [146, 44], [132, 86], [104, 120], [100, 60], [84, 20], [78, 30], [90, 70], [92, 130], [60, 100], [40, 70], [34, 80], [56, 120], [94, 160]], '#1a1418', seed);
        g.fillStyle = B; g.beginPath(); g.arc(150, 60, 4, 0, TAU); g.fill(); break;
      }
      case 'lamp': {
        g.save(); g.translate(100, 256); g.rotate((hash(seed) - 0.5) * 0.3); g.translate(-100, -256);
        cut(g, [[95, 256], [105, 256], [104, 60], [96, 60]], '#1a1620', seed);
        cut(g, [[84, 66], [116, 66], [110, 34], [90, 34]], '#2a2530', seed + 1);
        const gr = g.createRadialGradient(100, 50, 2, 100, 50, 60); gr.addColorStop(0, 'rgba(255,240,200,0.9)'); gr.addColorStop(0.3, A); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.globalAlpha = 0.55; g.fillStyle = gr; g.fillRect(40, 0, 120, 110); g.globalAlpha = 1; g.fillStyle = '#fff6d0'; g.fillRect(92, 42, 16, 18); g.restore(); break;
      }
      case 'block': { // a giant slot cabinet standing in the pit
        cut(g, rectPts(20, 40, 160, 216), '#1a1620', seed);
        cut(g, rectPts(34, 70, 132, 70), '#f4f1ea', seed + 1, false);
        g.fillStyle = '#e23b3b'; g.font = '48px "Bowlby One SC", Impact'; g.textAlign = 'center'; g.fillText('7 7 7', 100, 124);
        g.fillStyle = A; g.fillRect(26, 48, 148, 10); g.fillStyle = B; g.fillRect(26, 236, 148, 8);
        for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#ffd23f' : '#f4f1ea'; g.beginPath(); g.arc(36 + i * 18.5, 170, 5, 0, TAU); g.fill(); }
        break;
      }
      case 'post': { cut(g, [[88, 256], [112, 256], [110, 130], [90, 130]], '#5a3a26', seed); g.fillStyle = '#d8cfb8'; g.fillRect(86, 160, 28, 6); g.fillRect(86, 190, 28, 6); break; }
      case 'buoy': { cut(g, [[70, 256], [130, 256], [120, 190], [80, 190]], '#e23b3b', seed); cut(g, rectPts(80, 210, 40, 14), '#f4f1ea', seed + 1, false); g.fillStyle = B; g.beginPath(); g.arc(100, 180, 7, 0, TAU); g.fill(); break; }
      default: cut(g, rectPts(70, 120, 60, 136), '#333', seed);
    }
    paperOverlay(g, c.width, c.height, 0.25);
    return c;
  }
  // world heights for each scenery kind
  const PROP_H = { palm: 150, cactus: 80, mesa: 190, billboard: 110, sign: 90, marquee: 110, slot: 70, chipstack: 60, block: 120, skull: 38, tomb: 48, cross: 60, tree: 130, lamp: 90, post: 42, buoy: 30 };

  function spriteSet(theme) {
    const th = THEMES[theme], out = {};
    const kinds = Object.keys(PROP_H);
    for (const k of kinds) { out[k] = []; for (let v = 0; v < 3; v++) out[k].push(propSprite(k, th, v * 131 + k.length * 17)); }
    return out;
  }

  // ---------- pickups and hazards ----------
  function diceFrames() { // a paper die, turning, 12 frames
    const frames = [];
    for (let f = 0; f < 12; f++) {
      const c = mk(96, 112), g = c.getContext('2d'), a = f / 12 * Math.PI / 2;
      const s = 34, cx = 48, cy = 56, ca = Math.cos(a), sa = Math.sin(a);
      // two visible side faces and the top, isometric-ish
      const L = [[cx - s * ca - s * sa * 0 , cy], [cx, cy + 16], [cx, cy + 16 + 2 * s * 0.9], [cx - s * ca, cy + 2 * s * 0.9]];
      const R = [[cx, cy + 16], [cx + s * sa + s * 0.1, cy], [cx + s * sa + s * 0.1, cy + 2 * s * 0.9], [cx, cy + 16 + 2 * s * 0.9]];
      const Tp = [[cx - s * ca, cy], [cx, cy - 16], [cx + s * sa + s * 0.1, cy], [cx, cy + 16]];
      cut(g, [[cx - s * ca, cy], [cx, cy - 16], [cx + s * sa + 3, cy], [cx + s * sa + 3, cy + 2 * s * 0.9], [cx, cy + 16 + 2 * s * 0.9], [cx - s * ca, cy + 2 * s * 0.9]], '#f4f1ea', f, true);
      g.fillStyle = '#ffd23f'; tornPoly(g, Tp, 1.5, f + 3); g.fill();
      g.fillStyle = '#ff4fa3'; tornPoly(g, L, 1.5, f + 5); g.fill();
      g.fillStyle = '#5ff3e0'; tornPoly(g, R, 1.5, f + 7); g.fill();
      g.fillStyle = '#0d0b10';
      const pip = (x, y) => { g.beginPath(); g.arc(x, y, 4, 0, TAU); g.fill(); };
      pip(cx, cy); pip((L[0][0] + L[2][0]) / 2, (L[0][1] + L[2][1]) / 2 + 6); pip((L[0][0] + L[1][0]) / 2 + 2, cy + 14);
      pip((R[1][0] + R[3][0]) / 2, (R[1][1] + R[3][1]) / 2 - 4); pip((R[1][0] + R[3][0]) / 2, (R[1][1] + R[3][1]) / 2 + 16);
      g.font = '22px "Bowlby One SC", Impact'; g.textAlign = 'center'; g.fillStyle = '#0d0b10'; g.fillText('?', cx, cy - 20);
      frames.push(c);
    }
    return frames;
  }
  function chipFrames() {
    const frames = [];
    for (let f = 0; f < 10; f++) {
      const c = mk(64, 64), g = c.getContext('2d'), w = Math.abs(Math.cos(f / 10 * Math.PI)) * 26 + 3;
      g.fillStyle = 'rgba(0,0,0,0.45)'; g.beginPath(); g.ellipse(34, 35, w, 26, 0, 0, TAU); g.fill();
      g.fillStyle = '#ffd23f'; g.beginPath(); g.ellipse(32, 32, w, 26, 0, 0, TAU); g.fill();
      g.fillStyle = '#e23b3b'; for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; g.beginPath(); g.ellipse(32 + Math.cos(a) * w * 0.78, 32 + Math.sin(a) * 20, Math.max(1, w * 0.18), 4, 0, 0, TAU); g.fill(); }
      g.fillStyle = '#f4f1ea'; g.beginPath(); g.ellipse(32, 32, w * 0.55, 14, 0, 0, TAU); g.fill();
      if (w > 14) { g.fillStyle = '#0d0b10'; g.font = '16px "Bowlby One SC", Impact'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('$', 32, 33); }
      frames.push(c);
    }
    return frames;
  }
  function rugSprite() {
    const c = mk(128, 80), g = c.getContext('2d');
    cut(g, rectPts(8, 8, 112, 64), '#6b1f3a', 5);
    g.strokeStyle = '#ffd23f'; g.lineWidth = 4; g.strokeRect(18, 18, 92, 44);
    g.fillStyle = '#5ff3e0'; g.beginPath(); g.moveTo(64, 24); g.lineTo(86, 40); g.lineTo(64, 56); g.lineTo(42, 40); g.closePath(); g.fill();
    g.fillStyle = '#f4f1ea'; for (let i = 0; i < 14; i++) { g.fillRect(8 + i * 8, 2, 3, 8); g.fillRect(8 + i * 8, 70, 3, 8); }
    paperOverlay(g, 128, 80, 0.3); return c;
  }
  function candleSprite() {
    const c = mk(48, 128), g = c.getContext('2d');
    g.fillStyle = '#f4f1ea'; g.fillRect(22, 4, 4, 120);
    cut(g, rectPts(10, 26, 28, 76), '#e23b3b', 9);
    g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(14, 30, 5, 66);
    return c;
  }
  function planeSprite() {
    const c = mk(96, 64), g = c.getContext('2d');
    cut(g, [[4, 40], [92, 8], [40, 60]], '#f4f1ea', 3); cut(g, [[40, 60], [92, 8], [52, 44]], '#d8d1c4', 4, false);
    g.fillStyle = '#e23b3b'; g.font = '14px "Bowlby One SC", Impact'; g.fillText('CALL', 30, 38);
    return c;
  }
  function shieldSprite() {
    const c = mk(128, 128), g = c.getContext('2d');
    cut(g, [[64, 6], [120, 48], [64, 122], [8, 48]], 'rgba(95,243,224,0.35)', 8, false);
    g.strokeStyle = '#5ff3e0'; g.lineWidth = 5; tornPoly(g, [[64, 6], [120, 48], [64, 122], [8, 48]], 2, 8); g.stroke();
    g.strokeStyle = 'rgba(244,241,234,0.7)'; g.lineWidth = 2; g.beginPath(); g.moveTo(8, 48); g.lineTo(120, 48); g.moveTo(40, 48); g.lineTo(64, 122); g.lineTo(88, 48); g.moveTo(40, 48); g.lineTo(64, 6); g.lineTo(88, 48); g.stroke();
    return c;
  }
  // item icons for the HUD slot and the shop
  function itemIcon(id) {
    const c = mk(96, 96), g = c.getContext('2d');
    const chev = (x, col) => { g.fillStyle = col; g.beginPath(); g.moveTo(x, 20); g.lineTo(x + 22, 48); g.lineTo(x, 76); g.lineTo(x + 10, 76); g.lineTo(x + 32, 48); g.lineTo(x + 10, 20); g.closePath(); g.fill(); };
    switch (id) {
      case 'pump': cut(g, rectPts(34, 18, 28, 62), '#39ff88', 1); g.fillStyle = '#f4f1ea'; g.fillRect(46, 6, 4, 86); cut(g, rectPts(34, 18, 28, 62), '#39ff88', 1, false); break;
      case 'pump3': for (let j = 0; j < 3; j++) { g.fillStyle = '#f4f1ea'; g.fillRect(18 + j * 26, 10, 3, 76); cut(g, rectPts(10 + j * 26, 22 + (2 - j) * 6, 20, 50 - (2 - j) * 6), '#39ff88', j); } break;
      case 'rug': g.drawImage(rugSprite(), 4, 20, 88, 56); break;
      case 'candle': g.drawImage(candleSprite(), 30, 6, 36, 84); break;
      case 'margin': g.drawImage(planeSprite(), 4, 16, 88, 60); break;
      case 'diamond': g.drawImage(shieldSprite(), 12, 12, 72, 72); break;
      case 'airdrop': { cut(g, [[14, 40], [48, 10], [82, 40]], '#f4f1ea', 2); g.strokeStyle = '#f4f1ea'; g.lineWidth = 2; g.beginPath(); g.moveTo(16, 40); g.lineTo(44, 66); g.moveTo(80, 40); g.lineTo(52, 66); g.stroke(); const ch = chipFrames()[0]; g.drawImage(ch, 30, 56, 36, 36); break; }
      case 'whale': { cut(g, [[8, 56], [24, 34], [60, 30], [84, 44], [92, 30], [92, 66], [80, 58], [60, 72], [24, 72]], '#2a4a8a', 3); g.fillStyle = '#f4f1ea'; g.beginPath(); g.arc(34, 48, 4, 0, TAU); g.fill(); g.strokeStyle = '#5ff3e0'; g.lineWidth = 3; g.beginPath(); g.moveTo(40, 30); g.quadraticCurveTo(36, 14, 28, 10); g.moveTo(40, 30); g.quadraticCurveTo(46, 12, 56, 10); g.stroke(); break; }
      default: chev(30, '#ffd23f');
    }
    return c;
  }

  // ---------- the kart (seen from behind; turn skews it to show the side) ----------
  // draws centred on (0,0) = ground under the rear axle; w = world-scaled width in px
  function drawKart(g, o) {
    const { w, kart, paint, img, turn, bounce, tilt, shadow } = o;
    const base = paint || kart.base, trim = kart.trim, h = w * 0.55;
    const sk = Math.max(-1, Math.min(1, turn)) * w * 0.35;
    g.save(); g.rotate(tilt || 0);
    if (shadow !== false) { g.fillStyle = 'rgba(0,0,0,0.45)'; g.beginPath(); g.ellipse(sk * 0.3, 2, w * 0.62, w * 0.12, 0, 0, TAU); g.fill(); }
    const y0 = -(bounce || 0);
    // side of the kart showing when turned
    if (Math.abs(sk) > 1) { g.fillStyle = shade(base, -0.35); g.beginPath(); g.moveTo(sk > 0 ? w * 0.42 : -w * 0.42, y0 - h * 0.2); g.lineTo(sk > 0 ? w * 0.42 + sk : -w * 0.42 + sk, y0 - h * 0.35); g.lineTo(sk > 0 ? w * 0.42 + sk : -w * 0.42 + sk, y0 - h * 0.85); g.lineTo(sk > 0 ? w * 0.42 : -w * 0.42, y0 - h * 0.95); g.closePath(); g.fill(); }
    // driver, paper doll sticking up out of the seat
    if (img && img.naturalWidth) {
      const dh = w * 1.05, dw = dh * img.naturalWidth / img.naturalHeight;
      g.save(); g.beginPath(); g.rect(-w, y0 - h * 0.55 - dh * 1.1, w * 2, dh * 1.1); g.clip();
      const a0 = g.globalAlpha; g.globalAlpha = 0.4 * a0; g.drawImage(img, -dw / 2 + sk * 0.4 + 3, y0 - h * 0.6 - dh * 0.98 + 3, dw, dh);
      g.globalAlpha = a0; g.drawImage(img, -dw / 2 + sk * 0.4, y0 - h * 0.6 - dh * 0.98, dw, dh); g.restore();
    }
    // body by shape
    const shape = kart.shape;
    g.fillStyle = base;
    g.beginPath();
    if (shape === 'cart') { // a wire basket
      g.moveTo(-w * 0.48, y0 - h); g.lineTo(w * 0.48, y0 - h); g.lineTo(w * 0.4, y0 - h * 0.2); g.lineTo(-w * 0.4, y0 - h * 0.2); g.closePath(); g.fill();
      g.strokeStyle = shade(base, -0.4); g.lineWidth = Math.max(1, w * 0.02);
      for (let i = 1; i < 6; i++) { const x = -w * 0.46 + i * w * 0.155; g.beginPath(); g.moveTo(x, y0 - h); g.lineTo(x * 0.85, y0 - h * 0.2); g.stroke(); }
      for (let j = 1; j < 4; j++) { const y = y0 - h + j * h * 0.2; g.beginPath(); g.moveTo(-w * 0.47 + j * 0.02 * w, y); g.lineTo(w * 0.47 - j * 0.02 * w, y); g.stroke(); }
    } else if (shape === 'coffin') {
      g.moveTo(-w * 0.32, y0 - h * 1.05); g.lineTo(w * 0.32, y0 - h * 1.05); g.lineTo(w * 0.48, y0 - h * 0.6); g.lineTo(w * 0.36, y0 - h * 0.15); g.lineTo(-w * 0.36, y0 - h * 0.15); g.lineTo(-w * 0.48, y0 - h * 0.6); g.closePath(); g.fill();
      g.fillStyle = trim; g.fillRect(-w * 0.04, y0 - h * 0.95, w * 0.08, h * 0.6); g.fillRect(-w * 0.16, y0 - h * 0.78, w * 0.32, h * 0.1);
    } else if (shape === 'slot') {
      g.rect(-w * 0.46, y0 - h * 1.1, w * 0.92, h * 0.95); g.fill();
      g.fillStyle = '#f4f1ea'; g.fillRect(-w * 0.34, y0 - h * 0.95, w * 0.68, h * 0.32);
      g.fillStyle = '#e23b3b'; g.font = Math.max(6, w * 0.16) + 'px "Bowlby One SC", Impact'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('777', 0, y0 - h * 0.78);
      g.fillStyle = trim; g.fillRect(-w * 0.46, y0 - h * 0.3, w * 0.92, h * 0.08);
    } else if (shape === 'chair') {
      g.moveTo(-w * 0.44, y0 - h * 0.75); g.quadraticCurveTo(0, y0 - h * 1.25, w * 0.44, y0 - h * 0.75); g.lineTo(w * 0.36, y0 - h * 0.2); g.lineTo(-w * 0.36, y0 - h * 0.2); g.closePath(); g.fill();
      g.fillStyle = trim; for (let i = -2; i <= 2; i++) { g.beginPath(); g.arc(i * w * 0.15, y0 - h * 0.72, w * 0.025, 0, TAU); g.fill(); }
    } else if (shape === 'rocket') {
      g.moveTo(0, y0 - h * 1.25); g.lineTo(w * 0.32, y0 - h * 0.8); g.lineTo(w * 0.36, y0 - h * 0.2); g.lineTo(-w * 0.36, y0 - h * 0.2); g.lineTo(-w * 0.32, y0 - h * 0.8); g.closePath(); g.fill();
      g.fillStyle = trim; g.beginPath(); g.moveTo(w * 0.32, y0 - h * 0.5); g.lineTo(w * 0.55, y0 - h * 0.15); g.lineTo(w * 0.3, y0 - h * 0.2); g.fill(); g.beginPath(); g.moveTo(-w * 0.32, y0 - h * 0.5); g.lineTo(-w * 0.55, y0 - h * 0.15); g.lineTo(-w * 0.3, y0 - h * 0.2); g.fill();
    } else { // cardboard box with tape
      g.moveTo(-w * 0.46, y0 - h * 0.9); g.lineTo(w * 0.46, y0 - h * 0.95); g.lineTo(w * 0.44, y0 - h * 0.18); g.lineTo(-w * 0.45, y0 - h * 0.15); g.closePath(); g.fill();
      g.fillStyle = 'rgba(255,240,180,0.55)'; g.fillRect(-w * 0.08, y0 - h * 0.95, w * 0.16, h * 0.8);
      g.fillStyle = shade(base, -0.3); g.fillRect(-w * 0.46, y0 - h * 0.95, w * 0.92, h * 0.07);
    }
    // bumper, number plate, exhausts
    g.fillStyle = '#0d0b10'; g.fillRect(-w * 0.42, y0 - h * 0.32, w * 0.84, h * 0.14);
    g.fillStyle = trim; g.fillRect(-w * 0.13, y0 - h * 0.3, w * 0.26, h * 0.1);
    g.fillStyle = '#4a4656'; g.fillRect(-w * 0.3, y0 - h * 0.2, w * 0.09, h * 0.1); g.fillRect(w * 0.21, y0 - h * 0.2, w * 0.09, h * 0.1);
    // wheels: fat paper circles
    for (const s of [-1, 1]) {
      const wx = s * w * 0.42 + sk * 0.15, wy = y0 - h * 0.2, r = w * 0.17;
      g.fillStyle = '#0d0b10'; g.beginPath(); g.ellipse(wx, wy, r * 0.8, r * 1.15, 0, 0, TAU); g.fill();
      g.fillStyle = '#3a3642'; g.beginPath(); g.ellipse(wx, wy, r * 0.35, r * 0.5, 0, 0, TAU); g.fill();
      g.fillStyle = trim; g.fillRect(wx - r * 0.1, wy - r * 0.1, r * 0.2, r * 0.2);
    }
    g.restore();
  }
  function hex(c) { const n = parseInt(c.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function shade(c, k) { if (!c || c[0] !== '#') return c; const A = hex(c); return 'rgb(' + A.map(v => Math.max(0, Math.min(255, Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k))))).join(',') + ')'; }

  // skyline strip for the horizon, repeated as the camera turns
  function skyline(theme, w, h) {
    const th = THEMES[theme], c = mk(w, h), g = c.getContext('2d');
    const far = [], near = [];
    let x = 0, s = theme.length * 31;
    while (x < w) {
      const bw = 30 + hash(s++) * 80, bh = theme === 'ravine' ? 30 + hash(s++) * 70 : theme === 'pier' ? 10 + hash(s++) * 40 : 40 + hash(s++) * 110;
      far.push([x, bw, bh]); x += bw * (0.8 + hash(s++) * 0.4);
    }
    g.fillStyle = th.far;
    for (const [bx, bw, bh] of far) {
      if (theme === 'ravine') tornPoly(g, [[bx - 10, h], [bx + bw * 0.2, h - bh], [bx + bw * 0.8, h - bh * 0.95], [bx + bw + 10, h]], 3, bx);
      else if (theme === 'grave') { tornPoly(g, [[bx, h], [bx + bw * 0.5 - 4, h - bh], [bx + bw * 0.5, h - bh - 30], [bx + bw * 0.5 + 4, h - bh], [bx + bw, h]], 3, bx); }
      else tornPoly(g, rectPts(bx, h - bh, bw, bh), 3, bx);
      g.fill();
    }
    // the near row with lit windows; neon signs go on last so no building covers them
    const neon = []; let signEnd = 0;
    x = 0;
    while (x < w) {
      const bw = 40 + hash(s++) * 70, bh = theme === 'ravine' ? 10 + hash(s++) * 30 : 20 + hash(s++) * 60;
      g.fillStyle = th.near;
      if (theme === 'grave') { // a church, then crooked trees and the gate
        if (hash(s++) < 0.2) { tornPoly(g, [[x, h], [x, h - 60], [x + 20, h - 90], [x + 40, h - 60], [x + 40, h]], 2, x); g.fill(); g.fillStyle = th.neonA; g.fillRect(x + 17, h - 70, 6, 10); }
        else { tornPoly(g, [[x + 20, h], [x + 24, h - bh], [x + 10, h - bh - 20], [x + 26, h - bh + 6], [x + 40, h - bh - 24], [x + 30, h - bh], [x + 30, h]], 2, x); g.fill(); }
      } else {
        tornPoly(g, rectPts(x, h - bh, bw, bh), 2.5, x + 7); g.fill();
        if (theme !== 'ravine') for (let wy = h - bh + 8; wy < h - 6; wy += 10) for (let wx = x + 6; wx < x + bw - 6; wx += 9) if (hash(wx * 3 + wy) < 0.3) { g.fillStyle = hash(wx + wy * 7) < 0.6 ? '#ffd7a8' : th.neonB; g.globalAlpha = 0.7; g.fillRect(wx, wy, 4, 5); g.globalAlpha = 1; }
        if (hash(s++) < 0.25 && theme !== 'ravine') { const txt = th.signs[Math.floor(hash(s++) * th.signs.length)]; g.font = '13px "Bowlby One SC", Impact'; const col = hash(s++) < 0.5 ? th.neonA : th.neonB, end = x + 4 + g.measureText(txt).width; if (x > signEnd && end < w) { neon.push([txt, col, x + 4, h - bh - 4]); signEnd = end + 8; } }
      }
      x += bw + hash(s++) * 20;
    }
    g.font = '13px "Bowlby One SC", Impact';
    for (const [txt, col, nx, ny] of neon) { g.fillStyle = col; g.fillText(txt, nx, ny); }
    paperOverlay(g, w, h, 0.25);
    return c;
  }

  root.DPKPaint = { THEMES, paintTrack, mips, minimap, spriteSet, PROP_H, diceFrames, chipFrames, rugSprite, candleSprite, planeSprite, shieldSprite, itemIcon, drawKart, skyline, grain, shade, cut, tornPoly, rectPts, mk };
})(typeof window !== 'undefined' ? window : globalThis);
