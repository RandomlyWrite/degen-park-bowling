/* world.js - Degen Park Downhill terrain and course features.
   Pure logic, no drawing. The same seed always builds the same course, so a daily
   challenge is the same mountain for everybody. Units: 1 unit ~ 2.5 cm, 40 units = 1 metre.
   y grows downward, so going downhill means y increases. */
(function (root) {
  'use strict';

  const STEP = 16;          // ground sample spacing
  const UNITS_PER_M = 40;

  // small fast seeded PRNG (mulberry32)
  function rng(seed) {
    let a = seed >>> 0;
    const r = function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    r.range = (lo, hi) => lo + r() * (hi - lo);
    r.int = (lo, hi) => Math.floor(lo + r() * (hi - lo + 1));
    r.pick = list => list[Math.floor(r() * list.length)];
    r.chance = p => r() < p;
    return r;
  }
  function hashString(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  // default course rules. Challenge modifiers override these.
  const BASE_RULES = {
    gapRate: 1, rockRate: 1, wireRate: 1, wallRate: 1, ventRate: 1, coinRate: 1, itemRate: 1,
    cliffRate: 1, steep: 1,
  };

  class World {
    constructor(seed, biome, rules) {
      this.seed = seed >>> 0;
      this.biome = biome || 'snow';
      this.rules = Object.assign({}, BASE_RULES, rules || {});
      this.r = rng(this.seed);
      this.baseX = 0;          // x of pts[0]
      this.pts = [];           // ground y per STEP; NaN means a gap
      this.genX = 0;
      this.genY = 0;
      this.lastSolidY = 0;
      this.rocks = []; this.wires = []; this.walls = []; this.vents = [];
      this.coins = []; this.items = []; this.decor = [];
      this.sectionCount = 0;
      this.uid = 1;
      // opening run-up: a long gentle slope with nothing on it
      this.emitSlope(900, 0.22, 0.04, 500);
    }

    // ---------- ground queries ----------
    groundY(x) {
      const f = (x - this.baseX) / STEP;
      const i = Math.floor(f);
      if (i < 0 || i + 1 >= this.pts.length) return NaN;
      const a = this.pts[i], b = this.pts[i + 1];
      if (a !== a || b !== b) return NaN; // NaN check
      return a + (b - a) * (f - i);
    }
    slopeAt(x) { // angle in radians, positive = downhill
      const a = this.groundY(x - 10), b = this.groundY(x + 10);
      if (a !== a || b !== b) {
        const c = this.groundY(x);
        if (c !== c) return 0;
        const d = this.groundY(x + 12);
        const e = this.groundY(x - 12);
        if (d === d) return Math.atan2(d - c, 12);
        if (e === e) return Math.atan2(c - e, 12);
        return 0;
      }
      return Math.atan2(b - a, 20);
    }
    // nearest solid ground below a gap, for drawing cliff walls and for fall checks
    isGap(x) { return this.groundY(x) !== this.groundY(x); }

    ensure(xMax) {
      let guard = 0;
      while (this.genX < xMax && guard++ < 200) this.nextSection();
    }
    prune(xMin) {
      const drop = Math.floor((xMin - this.baseX) / STEP) - 4;
      if (drop > 64) { this.pts.splice(0, drop); this.baseX += drop * STEP; }
      const keep = o => (o.x2 !== undefined ? o.x2 : o.x) > xMin - 200;
      this.rocks = this.rocks.filter(keep); this.wires = this.wires.filter(keep);
      this.walls = this.walls.filter(keep); this.vents = this.vents.filter(keep);
      this.coins = this.coins.filter(c => c.x > xMin - 200 && !c.gone);
      this.items = this.items.filter(c => c.x > xMin - 200 && !c.gone);
      this.decor = this.decor.filter(keep);
    }

    // ---------- emitting ground ----------
    pushPoint(y) {
      if (this.pts.length === 0) this.baseX = this.genX;
      this.pts.push(y);
      this.genX += STEP;
      if (y === y) { this.genY = y; this.lastSolidY = y; }
    }
    // slope s0 with a wobble of amplitude wob over wavelength p
    emitSlope(len, s0, wob, p) {
      const n = Math.max(2, Math.round(len / STEP));
      const phase = this.r() * 6.28;
      for (let i = 0; i < n; i++) {
        const s = s0 + wob * Math.sin(phase + (i * STEP) / p * 6.283);
        this.pushPoint(this.genY + s * STEP);
      }
    }
    emitCurve(len, sFrom, sTo) {
      const n = Math.max(2, Math.round(len / STEP));
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        const s = sFrom + (sTo - sFrom) * (t * t * (3 - 2 * t));
        this.pushPoint(this.genY + s * STEP);
      }
    }
    emitGap(len, drop) {
      const n = Math.max(2, Math.round(len / STEP));
      const y0 = this.genY;
      for (let i = 0; i < n; i++) this.pushPoint(NaN);
      this.genY = y0 + drop;
    }

    difficulty() { // 0 at start, 1 at about 3 km
      return Math.min(1, this.genX / (3000 * UNITS_PER_M) + 0.15);
    }

    // ---------- placing things ----------
    addCoinArc(x0, x1, yTop, lift) { // yTop(x) gives a baseline, lift = arc height
      const n = Math.max(3, Math.round((x1 - x0) / 46));
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        const x = x0 + (x1 - x0) * t;
        const by = yTop(x);
        if (by !== by) continue;
        this.coins.push({ id: this.uid++, x, y: by - 46 - lift * 4 * t * (1 - t), gone: false });
      }
    }
    addCoinLine(points) {
      for (const p of points) this.coins.push({ id: this.uid++, x: p[0], y: p[1], gone: false });
    }
    maybeItem(x, y) {
      const p = 0.16 * this.rules.itemRate;
      if (!this.r.chance(p)) return;
      const kinds = this.rules.itemKinds || ['magnet', 'suit', 'charm', 'double'];
      const weights = { magnet: 3, suit: 2.4, charm: 1.6 * (this.rules.charmWeight || 1), double: 2 };
      let tot = 0; for (const k of kinds) tot += weights[k] || 1;
      let roll = this.r() * tot, kind = kinds[0];
      for (const k of kinds) { roll -= weights[k] || 1; if (roll <= 0) { kind = k; break; } }
      this.items.push({ id: this.uid++, kind, x, y, gone: false });
    }
    addDecor(kind, x, extra) { this.decor.push(Object.assign({ kind, x, seed: this.r() }, extra || {})); }

    // ---------- sections ----------
    nextSection() {
      const R = this.r, rules = this.rules, d = this.difficulty();
      this.sectionCount++;
      const opts = [
        ['roll', 3.2],
        ['gap', 1.6 * rules.gapRate],
        ['cliff', 0.9 * rules.cliffRate],
        ['wire', 1.3 * rules.wireRate],
        ['wall', 0.9 * rules.wallRate],
        ['vent', 0.6 * rules.ventRate],
      ];
      let tot = 0; for (const o of opts) tot += o[1];
      let roll = R() * tot, kind = 'roll';
      for (const o of opts) { roll -= o[1]; if (roll <= 0) { kind = o[0]; break; } }
      if (this.lastKind && this.lastKind !== 'roll' && kind !== 'roll' && R.chance(0.45)) kind = 'roll';
      // you often arrive from a wall, vent or cliff still in the air, so never drop a gap right after one
      if (kind === 'gap' && ['wall', 'vent', 'cliff'].includes(this.lastKind)) kind = 'roll';
      this.lastKind = kind;
      this['sec_' + kind](d);
    }

    sec_roll(d) {
      const R = this.r, x0 = this.genX;
      const len = R.range(700, 1500);
      const s0 = R.range(0.16, 0.42) * this.rules.steep;
      this.emitSlope(len, s0, R.range(0.05, 0.2), R.range(260, 620));
      const x1 = this.genX;
      // decorations along the way
      for (let x = x0 + R.range(40, 200); x < x1; x += R.range(150, 420)) this.addDecor('tree', x, { size: R.range(0.7, 1.4) });
      if (R.chance(0.3)) this.addDecor('flag', x0 + R.range(100, len - 100));
      // rocks
      const rocks = R.chance(0.55 * this.rules.rockRate) ? R.int(1, 1 + Math.round(d * 2)) : 0;
      let last = x0 + 260;
      for (let i = 0; i < rocks; i++) {
        const x = last + R.range(260, 520);
        if (x > x1 - 120) break;
        this.rocks.push({ id: this.uid++, x, r: R.range(16, 26) + d * 6, smashed: false });
        last = x;
      }
      // coins
      if (R.chance(0.6 * this.rules.coinRate)) {
        const cx = x0 + R.range(150, len * 0.4);
        const span = R.range(220, 420);
        const rockNear = this.rocks.some(k => k.x > cx - 60 && k.x < cx + span + 60);
        this.addCoinArc(cx, cx + span, x => this.groundY(x), rockNear ? 120 : R.chance(0.5) ? 0 : 70);
      }
      this.maybeItem(x0 + R.range(200, len - 200), this.groundY(x0 + len * 0.5) - R.range(110, 170));
    }

    sec_gap(d) {
      const R = this.r;
      this.emitSlope(R.range(260, 420), 0.24, 0.02, 400);
      this.emitCurve(140, 0.2, -0.55);            // kicker
      const lipX = this.genX, lipY = this.genY;
      const width = R.range(160, 230) + d * R.range(40, 110); // clearable with a jump at base speed
      const drop = R.range(40, 160) + d * 80;
      this.emitGap(width, drop);
      const landX = this.genX;
      this.emitCurve(160, 0.55, 0.38);
      this.emitSlope(R.range(300, 600), 0.32, 0.05, 400);
      // chips over the gap, along a typical jump
      if (R.chance(0.85 * this.rules.coinRate)) {
        const pts = [];
        const vx = 470, vy = -560, g = 1400;
        for (let t = 0.12; t < 1.4; t += 0.09) {
          const x = lipX + vx * t, y = lipY + vy * t + 0.5 * g * t * t - 30;
          if (x > landX + 60) break;
          pts.push([x, y]);
        }
        this.addCoinLine(pts);
      }
      this.addDecor('gapsign', lipX - 90);
      this.maybeItem(lipX + width * 0.5, lipY - R.range(200, 260));
    }

    sec_cliff(d) {
      const R = this.r;
      this.emitSlope(R.range(240, 400), 0.25, 0.03, 400);
      this.emitCurve(90, 0.25, 1.6);
      this.emitSlope(R.range(60, 110 + d * 60), 1.6, 0, 400);
      this.emitCurve(200, 1.2, 0.35);
      this.emitSlope(R.range(300, 500), 0.3, 0.06, 400);
    }

    sec_wire(d) {
      const R = this.r, x0 = this.genX;
      const len = R.range(900, 1400);
      this.emitSlope(len, R.range(0.2, 0.32), 0.04, 500);
      const wx1 = x0 + R.range(120, 220), wx2 = Math.min(this.genX - 120, wx1 + R.range(420, 760));
      const h = R.range(110, 150);
      const y1 = this.groundY(wx1) - h, y2 = this.groundY(wx2) - h;
      const wire = { id: this.uid++, x: wx1, x1: wx1, x2: wx2, y1, y2, sag: R.range(18, 40), color: R.int(0, 3) };
      this.wires.push(wire);
      if (R.chance(0.9 * this.rules.coinRate)) {
        const pts = [];
        for (let x = wx1 + 50; x < wx2 - 30; x += 50) pts.push([x, wireY(wire, x) - 34]);
        this.addCoinLine(pts);
      }
      // a rock under the wire, so riding the wire matters
      if (R.chance(0.45 * this.rules.rockRate)) this.rocks.push({ id: this.uid++, x: (wx1 + wx2) / 2, r: 22, smashed: false });
    }

    sec_wall(d) {
      const R = this.r;
      this.emitSlope(R.range(200, 320), 0.24, 0.02, 400);
      this.emitCurve(120, 0.2, -0.45);           // kicker up to the wall
      const x0 = this.genX;
      const len = R.range(620, 1000);
      // a valley under the wall: drop away so the wall is the way through
      this.emitCurve(160, 0.6, 0.9);
      this.emitSlope(len - 300, 0.9, 0.08, 300);
      this.emitCurve(200, 0.9, 0.3);
      const x1 = x0 + 40, x2 = x0 + len - 60;
      const y1 = this.groundY(x0) - R.range(70, 110);
      const y2 = y1 + (x2 - x1) * R.range(0.18, 0.3);
      const wall = { id: this.uid++, x: x1, x1, x2, y1, y2, tone: R.int(0, 2) };
      this.walls.push(wall);
      if (R.chance(0.9 * this.rules.coinRate)) {
        const pts = [];
        for (let x = x1 + 60; x < x2 - 20; x += 48) pts.push([x, wallY(wall, x) - 26]);
        this.addCoinLine(pts);
      }
      this.emitSlope(R.range(260, 400), 0.3, 0.05, 400);
    }

    sec_vent(d) {
      const R = this.r;
      this.emitSlope(R.range(260, 380), 0.3, 0.02, 400);
      this.emitCurve(120, 0.3, -0.1);
      const vx = this.genX;
      this.emitSlope(80, 0, 0, 400);
      this.vents.push({ id: this.uid++, x: vx + 40, x1: vx, x2: vx + 80, w: 80, top: 520 });
      this.emitCurve(160, -0.05, 0.4);
      this.emitSlope(R.range(500, 800), 0.34, 0.06, 400);
      if (R.chance(0.8 * this.rules.coinRate)) {
        const pts = [];
        const gy = this.groundY(vx + 40);
        for (let h = 120; h < 480; h += 52) pts.push([vx + 40, gy - h]);
        this.addCoinLine(pts);
      }
    }
  }

  function wireY(w, x) {
    const t = Math.max(0, Math.min(1, (x - w.x1) / (w.x2 - w.x1)));
    return w.y1 + (w.y2 - w.y1) * t + w.sag * 4 * t * (1 - t);
  }
  function wireSlope(w, x) {
    const t = (x - w.x1) / (w.x2 - w.x1);
    const dy = (w.y2 - w.y1) + w.sag * 4 * (1 - 2 * t);
    return Math.atan2(dy, w.x2 - w.x1);
  }
  function wallY(w, x) {
    const t = Math.max(0, Math.min(1, (x - w.x1) / (w.x2 - w.x1)));
    return w.y1 + (w.y2 - w.y1) * t;
  }

  const api = { World, rng, hashString, wireY, wireSlope, wallY, STEP, UNITS_PER_M };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DPDWorld = api;
})(typeof window !== 'undefined' ? window : globalThis);
