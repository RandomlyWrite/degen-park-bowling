/* tracks.js - the four Degen Park circuits and the battle pit. Pure geometry, no drawing:
   a smooth centre line, a surface grid (road, off-road, boost, wall, water), where the dice, chips and scenery go.
   Works the same in the page and in Node tests. */
(function (root) {
  'use strict';
  const WORLD = 2048, CELL = 8, GN = WORLD / CELL;
  const S = { ROAD: 0, OFF: 1, BOOST: 2, WALL: 3, VOID: 4 };

  function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

  // Original layouts. Points run in driving order; the loop closes back to the first point.
  const DEFS = [
    { id: 'strip', name: 'Vegas Strip Loop', theme: 'strip', cup: 1, half: 58, band: 150, laps: 3,
      text: 'Neon, casino carpet and a hairpin outside the pawn shop.',
      pts: [[260, 1750], [260, 700], [380, 380], [700, 300], [1000, 420], [1060, 700], [900, 900], [1000, 1100], [1400, 1050], [1700, 800], [1830, 1100], [1760, 1500], [1500, 1790], [1000, 1700], [700, 1830], [420, 1870]],
      boosts: [0.06, 0.55, 0.83], dice: [0.15, 0.42, 0.7, 0.92], chips: [0.1, 0.28, 0.5, 0.62, 0.78, 0.88],
      props: ['palm', 'marquee', 'slot', 'palm', 'chipstack', 'sign'] },
    { id: 'ravine', name: 'Rug Pull Ravine', theme: 'ravine', cup: 2, half: 62, band: 170, laps: 3,
      text: 'Red dirt switchbacks. The sand is deep and the cliffs are closer than they look.',
      pts: [[1024, 1800], [500, 1800], [250, 1550], [350, 1250], [650, 1150], [600, 850], [300, 650], [350, 300], [700, 220], [950, 450], [1150, 300], [1500, 250], [1780, 450], [1700, 800], [1400, 900], [1450, 1200], [1800, 1350], [1750, 1700], [1400, 1820]],
      boosts: [0.2, 0.47, 0.77], dice: [0.1, 0.36, 0.6, 0.86], chips: [0.05, 0.25, 0.4, 0.55, 0.7, 0.95],
      props: ['cactus', 'mesa', 'billboard', 'cactus', 'skull', 'cactus'] },
    { id: 'graveyard', name: 'Graveyard Shift', theme: 'grave', cup: 3, half: 52, band: 130, laps: 3,
      text: 'A crooked cobble path through the Degen Park cemetery. Mind the headstones.',
      pts: [[300, 1000], [300, 400], [600, 250], [850, 450], [800, 750], [1050, 850], [1250, 600], [1250, 300], [1600, 250], [1800, 500], [1650, 800], [1800, 1100], [1750, 1500], [1450, 1500], [1300, 1250], [1050, 1350], [1100, 1700], [800, 1800], [500, 1650], [550, 1300]],
      boosts: [0.03, 0.4, 0.66], dice: [0.12, 0.33, 0.56, 0.8], chips: [0.08, 0.22, 0.45, 0.6, 0.74, 0.9],
      props: ['tomb', 'tree', 'lamp', 'tomb', 'cross', 'tomb'] },
    { id: 'pier', name: 'Degen Park Pier', theme: 'pier', cup: 4, half: 58, band: 0, laps: 3,
      text: 'Boardwalk planks over black water. Fall in and you get fished out with a loss.',
      pts: [[300, 1700], [300, 350], [650, 300], [700, 800], [1000, 850], [1050, 300], [1700, 300], [1750, 700], [1350, 800], [1350, 1150], [1750, 1250], [1750, 1750], [1000, 1750], [900, 1450], [650, 1450], [600, 1750]],
      boosts: [0.1, 0.35, 0.62, 0.88], dice: [0.05, 0.3, 0.52, 0.78], chips: [0.15, 0.24, 0.44, 0.58, 0.7, 0.95],
      props: ['post', 'lamp', 'post', 'buoy'] },
  ];
  const ARENA = { id: 'pit', name: 'The Pit', theme: 'pit', half: 0, text: 'A sunken casino floor. Last degen with chips wins.' };

  // centripetal-ish Catmull-Rom through closed points, then resampled every STEP units
  const STEP = 8;
  // how far wide scenery reaches to each side at scale 1, so it can stand clear of the road
  const REACH = { mesa: 95, billboard: 86, marquee: 86, sign: 70 };
  function smooth(pts) {
    const n = pts.length, raw = [];
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
      for (let t = 0; t < 1; t += 0.02) {
        const t2 = t * t, t3 = t2 * t;
        raw.push([
          0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
          0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
        ]);
      }
    }
    // resample evenly
    const out = []; let carry = 0;
    for (let i = 0; i < raw.length; i++) {
      const a = raw[i], b = raw[(i + 1) % raw.length];
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
      let d = carry;
      while (d < L) { out.push([a[0] + dx * d / L, a[1] + dy * d / L]); d += STEP; }
      carry = d - L;
    }
    return out;
  }

  function build(def, opts) {
    opts = opts || {};
    const mirror = !!opts.mirror;
    const pts = def.pts.map(p => [mirror ? WORLD - p[0] : p[0], p[1]]);
    const c = smooth(pts), N = c.length;
    const tx = new Float32Array(N), ty = new Float32Array(N), curve = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = c[(i - 1 + N) % N], b = c[(i + 1) % N];
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      tx[i] = dx / L; ty[i] = dy / L;
    }
    for (let i = 0; i < N; i++) { // signed turn rate over ~10 samples (positive = turning right on screen)
      const j = (i + 6) % N, k = (i - 6 + N) % N;
      curve[i] = Math.atan2(tx[k] * ty[j] - ty[k] * tx[j], tx[k] * tx[j] + ty[k] * ty[j]);
    }
    const half = def.half, band = def.band;
    const surf = new Uint8Array(GN * GN).fill(def.theme === 'pier' ? S.VOID : S.WALL);
    const near = new Int16Array(GN * GN).fill(-1);
    const dist = new Float32Array(GN * GN).fill(1e9);
    const reach = half + (band || 24) + CELL * 2;
    for (let i = 0; i < N; i++) {
      const [px, py] = c[i];
      const gx0 = Math.max(0, Math.floor((px - reach) / CELL)), gx1 = Math.min(GN - 1, Math.floor((px + reach) / CELL));
      const gy0 = Math.max(0, Math.floor((py - reach) / CELL)), gy1 = Math.min(GN - 1, Math.floor((py + reach) / CELL));
      for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) {
        const k = gy * GN + gx, d = Math.hypot((gx + 0.5) * CELL - px, (gy + 0.5) * CELL - py);
        if (d < dist[k]) { dist[k] = d; near[k] = i; }
      }
    }
    for (let k = 0; k < GN * GN; k++) {
      const d = dist[k];
      if (d <= half) surf[k] = S.ROAD;
      else if (def.theme === 'pier') surf[k] = d <= half + 6 ? S.ROAD : S.VOID;
      else if (d <= half + band) surf[k] = S.OFF;
    }
    // a fence wherever the off-road of two far-apart parts of the track meet, so nobody cuts across
    const fence = [];
    if (def.theme !== 'pier') {
      for (let gy = 0; gy < GN - 1; gy++) for (let gx = 0; gx < GN - 1; gx++) {
        const k = gy * GN + gx; if (surf[k] !== S.OFF) continue;
        for (const k2 of [k + 1, k + GN]) {
          if (surf[k2] === S.WALL || near[k2] < 0) continue;
          let d = Math.abs(near[k] - near[k2]); d = Math.min(d, N - d);
          if (d > 60) { surf[k] = S.WALL; if (surf[k2] === S.OFF) surf[k2] = S.WALL; fence.push(k); }
        }
      }
    }
    // boost pads: a strip down the middle of the road
    const pads = [];
    for (const f of def.boosts) {
      const i0 = Math.floor(f * N);
      pads.push(i0);
      for (let s = 0; s < 6; s++) {
        const i = (i0 + s) % N, [px, py] = c[i];
        for (let gy = Math.floor((py - 40) / CELL); gy <= Math.floor((py + 40) / CELL); gy++) for (let gx = Math.floor((px - 40) / CELL); gx <= Math.floor((px + 40) / CELL); gx++) {
          if (gx < 0 || gy < 0 || gx >= GN || gy >= GN) continue;
          const wx = (gx + 0.5) * CELL - px, wy = (gy + 0.5) * CELL - py;
          const lat = -wx * ty[i] + wy * tx[i], lon = wx * tx[i] + wy * ty[i];
          if (Math.abs(lat) < 22 && Math.abs(lon) < 6) surf[gy * GN + gx] = S.BOOST;
        }
      }
    }
    const at = (i, lat) => { i = ((i % N) + N) % N; return [c[i][0] - ty[i] * lat, c[i][1] + tx[i] * lat]; };
    // dice rows across the road, chip lines along it
    const dice = [];
    for (const f of def.dice) { const i = Math.floor(f * N); for (const lat of [-0.6, -0.2, 0.2, 0.6]) { const p = at(i, lat * half); dice.push({ x: p[0], y: p[1], t: 0, idx: i }); } }
    const chips = [];
    const r = rng(def.id.length * 7919 + N);
    for (const f of def.chips) {
      const i = Math.floor(f * N), lat = (r() - 0.5) * half * 1.1;
      for (let s = 0; s < 6; s++) { const p = at(i + s * 4, lat); chips.push({ x: p[0], y: p[1], t: 0 }); }
    }
    // scenery, seeded so every visit looks the same
    const props = [];
    if (def.props) {
      for (let i = 0; i < N; i += 11) for (const side of [-1, 1]) {
        if (r() < 0.35) continue;
        const kind = def.props[Math.floor(r() * def.props.length)];
        const off = def.theme === 'pier' ? half + 26 : half + 30 + r() * Math.max(20, band - 60);
        const s = 0.85 + r() * 0.35, clear = half + Math.max(14, (REACH[kind] || 0) * s + 6);
        const p = at(i, side * Math.max(off, clear));
        const g = surfAt({ surf }, p[0], p[1]);
        if (def.theme === 'pier' ? g !== S.ROAD && g !== S.VOID : g !== S.OFF) continue;
        // keep scenery off the road everywhere (corners fold the band back over the track)
        const kk = cellIndex(p[0], p[1]); if (kk < 0 || dist[kk] < clear - CELL) continue;
        props.push({ x: p[0], y: p[1], kind, s, r: 7 });
      }
    }
    // starting grid: two columns behind the line
    const grid = [];
    for (let k = 0; k < 8; k++) { const p = at(-6 - k * 5, (k % 2 ? 0.35 : -0.35) * half); grid.push({ x: p[0], y: p[1], a: Math.atan2(ty[(N - 6 - k * 5) % N], tx[(N - 6 - k * 5) % N]) }); }
    let len = N * STEP;
    return { def, id: def.id, name: def.name, theme: def.theme, half, N, c, tx, ty, curve, surf, near, dist, pads, dice, chips, props, grid, len, mirror, fence, laps: def.laps, arena: false };
  }

  function buildArena() {
    const surf = new Uint8Array(GN * GN).fill(S.WALL);
    const x0 = 424, x1 = 1624; // a 1200 square floor
    const pillars = [[760, 760], [1288, 760], [760, 1288], [1288, 1288], [1024, 1024]];
    for (let gy = 0; gy < GN; gy++) for (let gx = 0; gx < GN; gx++) {
      const x = (gx + 0.5) * CELL, y = (gy + 0.5) * CELL;
      if (x < x0 || x > x1 || y < x0 || y > x1) continue;
      let s = S.ROAD;
      for (const [px, py] of pillars) if (Math.abs(x - px) < (px === 1024 ? 70 : 52) && Math.abs(y - py) < (px === 1024 ? 70 : 52)) s = S.WALL;
      surf[gy * GN + gx] = s;
    }
    const dice = [];
    for (const [px, py] of [[1024, 560], [1024, 1488], [560, 1024], [1488, 1024], [760, 1024], [1288, 1024], [1024, 760], [1024, 1288]]) dice.push({ x: px, y: py, t: 0, idx: 0 });
    const grid = [
      { x: 560, y: 560, a: Math.PI / 4 }, { x: 1488, y: 560, a: 3 * Math.PI / 4 }, { x: 1488, y: 1488, a: -3 * Math.PI / 4 }, { x: 560, y: 1488, a: -Math.PI / 4 },
    ];
    const chips = [];
    for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; chips.push({ x: 1024 + Math.cos(a) * 400, y: 1024 + Math.sin(a) * 400, t: 0 }); }
    const props = [];
    for (let i = 0; i < 28; i++) { const a = i / 28 * Math.PI * 2; props.push({ x: 1024 + Math.cos(a) * 690, y: 1024 + Math.sin(a) * 690, kind: i % 2 ? 'slot' : 'marquee', s: 1, r: 0 }); }
    for (const [px, py] of pillars) props.push({ x: px, y: py, kind: 'block', s: px === 1024 ? 1.35 : 1, r: 0 });
    return { def: ARENA, id: 'pit', name: ARENA.name, theme: 'pit', half: 0, N: 1, c: [[1024, 1024]], tx: [1], ty: [0], curve: [0], surf, near: null, dist: null, pads: [], dice, chips, props, grid, pillars, floor: [x0, x1], len: 0, arena: true };
  }

  function cellIndex(x, y) { const gx = Math.floor(x / CELL), gy = Math.floor(y / CELL); return gx < 0 || gy < 0 || gx >= GN || gy >= GN ? -1 : gy * GN + gx; }
  function surfAt(t, x, y) { const k = cellIndex(x, y); return k < 0 ? S.WALL : t.surf[k]; }

  const api = { WORLD, CELL, GN, S, DEFS, ARENA, build, buildArena, surfAt, cellIndex, rng, STEP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DPKTracks = api;
})(typeof window !== 'undefined' ? window : globalThis);
