/* sim.js - one race or battle: kart physics, hop-drift boosts, chips, dice and items, CPU rivals, laps and places.
   Pure logic on a fixed 60 Hz step, seeded, so the page, the daily challenge and the Node tests all run the same thing.
   Reads input from race.input[kartIndex] = { steer: -1..1, gas, brake, drift (held), use (pressed) }. */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const T = isNode ? require('./tracks.js') : root.DPKTracks;
  const D = isNode ? require('./data.js') : root.DPKData;
  const { S, CELL, GN } = T;
  const DT = 1 / 60, TAU = Math.PI * 2;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const wrapA = a => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };

  const BASE_TOP = 300, BASE_ACC = 230, TURN = 2.35, KART_R = 12, MAX_COINS = 10;

  function perkStats(perkId, rand) {
    if (perkId === 'chaos') { const keys = Object.keys(D.PERKS).filter(k => k !== 'chaos'); perkId = keys[Math.floor(rand() * keys.length)]; }
    return { id: perkId, ...D.PERKS[perkId].stats };
  }

  function makeKart(i, spec, race) {
    const driver = D.DRIVERS.find(d => d.slug === spec.slug) || D.DRIVERS[0];
    const kart = D.KARTS.find(k => k.id === spec.kart) || D.KARTS[0];
    const perk = perkStats(driver.perk, race.rand);
    const up = spec.upgrades || {};
    const st = {
      top: (perk.top || 1) * kart.stats.top * (1 + 0.012 * (up.engine || 0)),
      accel: (perk.accel || 1) * kart.stats.accel,
      turn: (perk.turn || 1) * kart.stats.turn * (1 + 0.015 * (up.tires || 0)),
      grip: 1 + 0.04 * (up.tires || 0),
      mass: (perk.mass || 1) * kart.stats.mass,
      charge: perk.charge || 1, offroad: perk.offroad || 1, grab: perk.grab || 1, chipMult: perk.chipMult || 1,
      luck: (perk.luck || 0) + 0.25 * (up.luck || 0), shot: perk.shot || 1, turbo: 1 + 0.08 * (up.turbo || 0),
    };
    const g = race.track.grid[(spec.grid != null ? spec.grid : i) % race.track.grid.length];
    return {
      i, slug: driver.slug, name: driver.name, perk: perk.id, kartId: kart.id, paint: spec.paint || 'stock', exhaust: spec.exhaust || 'none',
      cpu: spec.cpu ? { skill: spec.skill || 0.9, lane: (race.rand() - 0.5) * 0.9, look: 14 + race.rand() * 8, think: race.rand(), useT: 1 + race.rand() * 3, driftBias: race.rand() } : null,
      st, x: g.x, y: g.y, a: g.a, m: g.a, v: 0, z: 0, vz: 0, steerVis: 0,
      drift: 0, charge: 0, driftHeld: false, boostT: 0, boostPow: 1.32, spinT: 0, spinDir: 1, fallT: 0, squashT: 0,
      coins: 0, chips: 0, item: null, itemCount: 0, rollT: 0, shieldT: 0, armor: !!spec.armor,
      prog: 0, idx: 0, lap: 1, finished: false, time: 0, lapStart: 0, lapTimes: [], best: 0, place: i + 1, offroad: false,
      stacks: race.mode === 'battle' ? 3 : 0, out: false, hits: 0, hitsGiven: 0, lastHitBy: -1, wallT: 0,
    };
  }

  class Race {
    // opts: { track (built), mode: 'race'|'battle'|'trial', karts: [{slug, kart, paint, exhaust, cpu, skill, upgrades, armor, headstart, pocket}],
    //         classId, seed, rules: {items, chipValue, rugs, cpu}, laps }
    constructor(opts) {
      this.opts = opts;
      this.track = opts.track;
      this.mode = opts.mode || 'race';
      this.cls = D.CLASSES.find(c => c.id === opts.classId) || D.CLASSES[1];
      this.rules = opts.rules || {};
      this.seed = opts.seed || 1;
      this.rand = T.rng(this.seed);
      this.laps = opts.laps || this.track.laps || 3;
      this.t = 0; this.countdown = opts.countdown == null ? 3 : opts.countdown; this.goT = -1;
      this.karts = opts.karts.map((s, i) => makeKart(i, s, this));
      this.input = this.karts.map(() => ({ steer: 0, gas: true, brake: false, drift: false, use: false }));
      this.shots = []; this.rugs = []; this.events = [];
      this.dice = this.track.dice.map(d => ({ ...d, t: 0 }));
      this.chips = this.track.chips.map(c => ({ ...c, t: 0 }));
      this.over = false; this.endT = 0; this.finishOrder = [];
      this.battleTime = opts.battleTime || 150;
      for (const k of this.karts) {
        if (this.mode !== 'battle') { const i = this.nearIdx(k.x, k.y, this.track.N - 10); k.idx = i; k.prog = i - this.track.N; }
        if (this.opts.karts[k.i].pocket) this.giveItem(k, this.rollItem(k));
        if (this.mode === 'trial') { k.item = 'pump3'; k.itemCount = 3; }
      }
      const nr = this.rules.rugs || 0;
      for (let j = 0; j < nr; j++) {
        const tr = this.track, i = Math.floor(this.rand() * tr.N), lat = (this.rand() - 0.5) * tr.half * 1.4;
        if (i > tr.N - 60 || i < 30) continue;
        this.rugs.push({ x: tr.c[i][0] - tr.ty[i] * lat, y: tr.c[i][1] + tr.tx[i] * lat, owner: -1, t: 0 });
      }
    }
    get player() { return this.karts[0]; }
    emit(e) { this.events.push(e); }
    nearIdx(x, y, fallback) {
      const tr = this.track; if (!tr.near) return 0;
      const k = T.cellIndex(x, y); const v = k < 0 ? -1 : tr.near[k];
      return v < 0 ? fallback : v;
    }
    surf(x, y) { return T.surfAt(this.track, x, y); }

    // ---------- items ----------
    bucket(k) {
      if (this.mode === 'battle') return 1;
      const n = this.karts.length, p = k.place;
      if (p === 1) return 0;
      if (p >= n - 1) return 3;
      return p <= n / 2 ? 1 : 2;
    }
    rollItem(k) {
      let pool = Object.keys(D.ITEMS);
      if (this.rules.items) pool = pool.filter(id => this.rules.items.includes(id));
      if (this.mode === 'battle') pool = pool.filter(id => id !== 'whale' && id !== 'pump3');
      if (!pool.length) return null;
      let b = this.bucket(k);
      if (k.st.luck && this.rand() < k.st.luck * 0.25) b = Math.min(3, b + 1); // loaded dice lean a little toward catch-up items
      let tot = 0; const w = pool.map(id => { const x = D.ITEMS[id].w[b] + 0.001; tot += x; return x; });
      let r = this.rand() * tot;
      for (let j = 0; j < pool.length; j++) { r -= w[j]; if (r <= 0) return pool[j]; }
      return pool[pool.length - 1];
    }
    giveItem(k, id) { if (!id) return; k.item = id; k.itemCount = id === 'pump3' ? 3 : 1; }
    useItem(k) {
      const id = k.item; if (!id || k.rollT > 0) return;
      const fx = Math.cos(k.a), fy = Math.sin(k.a);
      k.itemCount--; if (k.itemCount <= 0) { k.item = null; k.itemCount = 0; }
      this.emit({ type: 'use', k: k.i, item: id, x: k.x, y: k.y });
      switch (id) {
        case 'pump': case 'pump3': this.boost(k, 1.15 * k.st.turbo, 1.38); break;
        case 'rug':
          this.rugs.push({ x: k.x - fx * 26, y: k.y - fy * 26, owner: k.i, t: 0 });
          if (this.rugs.length > 24) this.rugs.shift();
          break;
        case 'candle': this.shots.push({ kind: 'candle', x: k.x + fx * 20, y: k.y + fy * 20, vx: fx * 560 * k.st.shot + Math.cos(k.m) * k.v * 0.5, vy: fy * 560 * k.st.shot + Math.sin(k.m) * k.v * 0.5, owner: k.i, t: 0, life: 5, bounces: 0 }); break;
        case 'margin': {
          const tgt = this.targetAhead(k);
          this.shots.push({ kind: 'margin', x: k.x, y: k.y, vx: fx * 420, vy: fy * 420, owner: k.i, target: tgt ? tgt.i : -1, t: 0, life: 8, z: 18 });
          break;
        }
        case 'diamond': k.shieldT = 8; break;
        case 'airdrop':
          k.coins = Math.min(MAX_COINS, k.coins + 5); k.chips += 5; this.boost(k, 0.4, 1.2);
          this.emit({ type: 'airdrop', k: k.i, x: k.x, y: k.y }); break;
        case 'whale': {
          const ahead = this.karts.filter(o => o !== k && !o.finished && o.place < k.place);
          for (const o of ahead) o.pendingHit = 0.45;
          this.emit({ type: 'splash', k: k.i, n: ahead.length }); break;
        }
      }
    }
    targetAhead(k) {
      let best = null, bd = 1e9;
      for (const o of this.karts) {
        if (o === k || o.out || o.finished) continue;
        if (this.mode === 'battle') { const d = Math.hypot(o.x - k.x, o.y - k.y); if (d < bd) { bd = d; best = o; } }
        else if (o.place === k.place - 1) return o;
      }
      if (!best && this.mode !== 'battle') { // the leader throws at whoever is second
        for (const o of this.karts) if (o !== k && o.place === 2 && !o.finished) return o;
      }
      return best;
    }
    boost(k, time, pow) { k.boostT = Math.max(k.boostT, time); k.boostPow = Math.max(pow, k.boostT > time ? k.boostPow : pow); this.emit({ type: 'boost', k: k.i }); }
    hit(k, by, kind) {
      if (k.out || k.finished || k.fallT > 0) return false;
      if (k.spinT > 0.3) return false;
      if (k.shieldT > 0) { k.shieldT = 0; this.emit({ type: 'block', k: k.i, by }); return false; }
      if (k.armor) { k.armor = false; this.emit({ type: 'block', k: k.i, by, armor: true }); return false; }
      k.spinT = kind === 'splash' ? 1.4 : 1.15; k.spinDir = this.rand() < 0.5 ? -1 : 1; k.drift = 0; k.charge = 0; k.boostT = 0;
      const lose = Math.min(k.coins, 2); k.coins -= lose;
      k.hits++; if (by >= 0 && this.karts[by]) this.karts[by].hitsGiven++;
      k.lastHitBy = by;
      if (this.mode === 'battle') { k.stacks--; if (k.stacks <= 0) { k.out = true; this.emit({ type: 'out', k: k.i, by }); } }
      this.emit({ type: 'hit', k: k.i, by, kind, x: k.x, y: k.y, lost: lose });
      return true;
    }

    // ---------- one fixed step ----------
    step() {
      this.events.length = 0;
      this.t += DT;
      const started = this.t >= this.countdown;
      if (started && this.goT < 0) {
        this.goT = this.t; this.emit({ type: 'go' });
        for (const k of this.karts) if (this.opts.karts[k.i].headstart) this.boost(k, 1.2, 1.4);
      }
      if (!started) {
        // rev on the grid: a hop in the last half second before GO earns a launch
        for (const k of this.karts) {
          const inp = this.input[k.i];
          if (inp.drift && !k.driftHeld && this.countdown - this.t < 0.5) k.launch = true;
          if (inp.drift && !k.driftHeld && this.countdown - this.t >= 0.5) k.launch = false;
          k.driftHeld = inp.drift;
        }
        if (Math.abs(this.t - this.countdown) < DT) for (const k of this.karts) if (k.launch) this.boost(k, 0.8, 1.3);
        this.countMsg();
        return;
      }
      for (const k of this.karts) if (k.cpu && !k.cpu.auto && !k.finished && !k.out) this.think(k);
      for (const k of this.karts) this.move(k);
      this.collideKarts();
      this.updateShots();
      this.updatePickups();
      if (this.mode === 'battle') this.battleRules(); else this.places();
      if (!this.over) this.checkOver();
    }
    countMsg() { const left = Math.ceil(this.countdown - this.t); if (left !== this.lastCount) { this.lastCount = left; if (left > 0) this.emit({ type: 'count', n: left }); } }

    move(k) {
      const inp = this.input[k.i];
      const cls = this.cls.speed;
      if (k.out) { k.v *= 0.95; return; }
      if (k.pendingHit != null) { k.pendingHit -= DT; if (k.pendingHit <= 0) { k.pendingHit = null; this.hit(k, -1, 'splash'); } }
      k.boostT = Math.max(0, k.boostT - DT); k.shieldT = Math.max(0, k.shieldT - DT); k.wallT = Math.max(0, k.wallT - DT); k.squashT = Math.max(0, k.squashT - DT);
      if (k.rollT > 0) { k.rollT -= DT; if (k.rollT <= 0) { this.giveItem(k, k.rolling); k.rolling = null; this.emit({ type: 'got', k: k.i, item: k.item }); } }
      if (k.finished) { inp.steer = 0; inp.drift = false; inp.use = false; }
      // falling off the pier: fished out after a moment, minus chips
      if (k.fallT > 0) {
        k.fallT -= DT; k.z -= 200 * DT; k.v *= 0.9;
        if (k.fallT <= 0) {
          const tr = this.track, i = ((k.idx % tr.N) + tr.N) % tr.N;
          k.x = tr.c[i][0]; k.y = tr.c[i][1]; k.a = k.m = Math.atan2(tr.ty[i], tr.tx[i]); k.z = 0; k.v = 40;
          this.emit({ type: 'respawn', k: k.i });
        }
        return;
      }
      if (!k.finished) k.time = this.t - this.goT;
      const surf = this.surf(k.x, k.y);
      const grounded = k.z <= 0;
      k.offroad = grounded && surf === S.OFF;
      // --- speed ---
      let top = BASE_TOP * cls * k.st.top * (1 + 0.01 * k.coins);
      if (k.cpu) top *= k.cpu.rubber || 1;
      if (k.offroad && k.boostT <= 0) top *= clamp(0.5 * k.st.offroad, 0.4, 0.7);
      if (k.boostT > 0) top *= k.boostPow;
      if (grounded && surf === S.BOOST && !k.finished) { if (k.boostT < 0.5) this.emit({ type: 'pad', k: k.i }); k.boostT = Math.max(k.boostT, 0.75); k.boostPow = Math.max(k.boostPow, 1.35); }
      let acc = BASE_ACC * k.st.accel * cls;
      if (k.spinT > 0) {
        k.spinT -= DT; k.a += k.spinDir * 11 * DT; k.v = Math.max(0, k.v - 420 * DT);
      } else {
        const gas = inp.gas && !inp.brake;
        if (k.boostT > 0) { if (k.v < top) k.v = Math.min(top, k.v + acc * 2.2 * DT); }
        else if (gas) k.v += acc * (1.2 - 0.9 * clamp(k.v / top, 0, 1)) * DT;
        else k.v -= (inp.brake ? 420 : 90) * DT;
        if (k.v > top) k.v = Math.max(top, k.v - 260 * DT);
        if (inp.brake && k.v < 5) k.v = Math.max(-60, k.v - 100 * DT);
        if (!inp.brake) k.v = Math.max(0, k.v);
      }
      // --- hop and drift ---
      const steer = clamp(inp.steer, -1, 1);
      if (inp.drift && !k.driftHeld && grounded && k.spinT <= 0) { k.vz = 150; k.z = 0.01; this.emit({ type: 'hop', k: k.i }); }
      if (k.z > 0 || k.vz > 0) { k.vz -= 900 * DT; k.z += k.vz * DT; if (k.z <= 0) { k.z = 0; k.vz = 0; this.emit({ type: 'land', k: k.i });
        if (inp.drift && Math.abs(steer) > 0.25 && k.v > 110 && !k.drift) { k.drift = Math.sign(steer); k.charge = 0; this.emit({ type: 'drift', k: k.i }); } } }
      if (k.drift) {
        if (!inp.drift || k.v < 90 || k.spinT > 0) {
          const lvl = k.charge >= 2.6 ? 3 : k.charge >= 1.6 ? 2 : k.charge >= 0.8 ? 1 : 0;
          if (lvl && k.spinT <= 0 && inp.drift === false) this.boost(k, [0, 0.45, 0.8, 1.2][lvl] * k.st.turbo, 1.28 + lvl * 0.04), this.emit({ type: 'turbo', k: k.i, lvl });
          k.drift = 0; k.charge = 0;
        } else {
          const into = steer * k.drift; // pushing into the drift charges faster
          const before = k.charge;
          k.charge += DT * k.st.charge * (0.75 + 0.55 * clamp(into, -0.3, 1));
          for (const th of [0.8, 1.6, 2.6]) if (before < th && k.charge >= th) this.emit({ type: 'spark', k: k.i, lvl: th < 1 ? 1 : th < 2 ? 2 : 3 });
        }
      }
      k.driftHeld = inp.drift;
      // --- turning ---
      if (k.spinT <= 0) {
        const sp = clamp(Math.abs(k.v) / 90, 0, 1) * (k.v < 0 ? -1 : 1);
        let turn;
        if (k.drift) turn = (k.drift * 0.62 + steer * 0.5) * TURN * 1.18 * k.st.turn;
        else turn = steer * TURN * k.st.turn * (1 - 0.18 * clamp(k.v / (BASE_TOP * 1.3), 0, 1));
        if (k.z > 0 && !k.drift) turn *= 0.6;
        k.a += turn * sp * DT;
      }
      k.a = wrapA(k.a);
      // travel direction follows the nose: loose in a drift, sticky otherwise
      const grip = (k.drift ? 3.2 : 11) * k.st.grip * (k.offroad ? 0.8 : 1);
      const da = wrapA(k.a - k.m);
      k.m = wrapA(k.m + da * clamp(grip * DT, 0, 1));
      if (Math.abs(da) > 1.2 && !k.drift && k.spinT <= 0) k.v *= 0.99; // scrubbing sideways
      k.steerVis += (steer - k.steerVis) * clamp(10 * DT, 0, 1);
      // --- move and collide with the world ---
      const nx = k.x + Math.cos(k.m) * k.v * DT, ny = k.y + Math.sin(k.m) * k.v * DT;
      const s2 = this.surf(nx, ny);
      if (s2 === S.WALL) {
        // bounce off along the wall normal
        const n = this.wallNormal(nx, ny);
        const vx = Math.cos(k.m) * k.v, vy = Math.sin(k.m) * k.v;
        const dot = vx * n[0] + vy * n[1];
        const rx = vx - 1.6 * dot * n[0], ry = vy - 1.6 * dot * n[1];
        const sp = Math.hypot(rx, ry) * 0.55;
        k.m = Math.atan2(ry, rx); k.v = sp;
        k.x += n[0] * 2; k.y += n[1] * 2;
        if (this.surf(k.x, k.y) === S.WALL) { k.x += n[0] * 6; k.y += n[1] * 6; }
        k.drift = 0; k.charge = 0;
        if (k.wallT <= 0 && Math.abs(dot) > 60) { this.emit({ type: 'wall', k: k.i, x: nx, y: ny, power: Math.abs(dot) }); k.wallT = 0.25; }
      } else { k.x = nx; k.y = ny; }
      if (s2 === S.VOID && k.z <= 0 && !k.finished) {
        k.fallT = 1.2; k.drift = 0; k.charge = 0; k.boostT = 0; const lose = Math.min(k.coins, 3); k.coins -= lose;
        this.emit({ type: 'fall', k: k.i, x: k.x, y: k.y, lost: lose });
      }
      // --- progress round the lap ---
      if (this.mode !== 'battle') this.progress(k);
    }
    wallNormal(x, y) {
      let nx = 0, ny = 0;
      for (let a = 0; a < 8; a++) {
        const ax = Math.cos(a / 8 * TAU), ay = Math.sin(a / 8 * TAU);
        if (this.surf(x + ax * 14, y + ay * 14) !== S.WALL) { nx += ax; ny += ay; }
      }
      const L = Math.hypot(nx, ny);
      if (L < 1e-3) { // deep in a wall: head back to the track
        if (this.track.near) { const i = this.nearIdx(x, y, 0); const c = this.track.c[i]; const dx = c[0] - x, dy = c[1] - y, l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; }
        const dx = 1024 - x, dy = 1024 - y, l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l];
      }
      return [nx / L, ny / L];
    }
    progress(k) {
      const N = this.track.N;
      const ni = this.nearIdx(k.x, k.y, k.idx);
      let d = ni - k.idx; if (d > N / 2) d -= N; if (d < -N / 2) d += N;
      if (Math.abs(d) < N / 5) { k.prog += d; k.idx = ni; }
      const lap = Math.floor(k.prog / N) + 1;
      if (lap > k.lap && !k.finished) {
        const lt = k.time - k.lapStart; k.lapTimes.push(lt); k.lapStart = k.time;
        if (!k.best || lt < k.best) k.best = lt;
        if (lap > this.laps) {
          k.finished = true; k.finishT = k.time; this.finishOrder.push(k.i);
          this.emit({ type: 'finish', k: k.i, place: this.finishOrder.length, time: k.time });
        } else { k.lap = lap; this.emit({ type: 'lap', k: k.i, lap }); }
      }
    }
    collideKarts() {
      const ks = this.karts;
      for (let a = 0; a < ks.length; a++) for (let b = a + 1; b < ks.length; b++) {
        const A = ks[a], B = ks[b];
        if (A.out || B.out || A.fallT > 0 || B.fallT > 0) continue;
        const dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy);
        if (d >= KART_R * 2 || d < 1e-4) continue;
        const nx = dx / d, ny = dy / d, over = KART_R * 2 - d;
        const wa = B.st.mass / (A.st.mass + B.st.mass), wb = 1 - wa;
        A.x -= nx * over * wa; A.y -= ny * over * wa; B.x += nx * over * wb; B.y += ny * over * wb;
        // a shove sideways, only while closing in, and never faster than they were going
        const avx0 = Math.cos(A.m) * A.v, avy0 = Math.sin(A.m) * A.v, bvx0 = Math.cos(B.m) * B.v, bvy0 = Math.sin(B.m) * B.v;
        const closing = (bvx0 - avx0) * nx + (bvy0 - avy0) * ny;
        if (closing < 0) {
          const j = -closing * 0.9 + 25;
          const avx = avx0 - nx * j * wa, avy = avy0 - ny * j * wa, bvx = bvx0 + nx * j * wb, bvy = bvy0 + ny * j * wb;
          A.m = Math.atan2(avy, avx); A.v = Math.min(A.v, Math.hypot(avx, avy));
          B.m = Math.atan2(bvy, bvx); B.v = Math.min(B.v, Math.hypot(bvx, bvy));
        }
        if (this.surf(A.x, A.y) === S.WALL) { A.x += nx * over; A.y += ny * over; }
        if (this.surf(B.x, B.y) === S.WALL) { B.x -= nx * over; B.y -= ny * over; }
        if (over > 3 && (a === 0 || b === 0)) this.emit({ type: 'bump', k: a === 0 ? b : a });
      }
    }
    updateShots() {
      for (const s of this.shots) {
        s.t += DT;
        if (s.kind === 'margin') {
          const tg = this.karts[s.target];
          if (tg && !tg.out) {
            const want = Math.atan2(tg.y - s.y, tg.x - s.x), cur = Math.atan2(s.vy, s.vx);
            const na = cur + clamp(wrapA(want - cur), -5 * DT, 5 * DT), sp = Math.min(620, Math.hypot(s.vx, s.vy) + 300 * DT);
            s.vx = Math.cos(na) * sp; s.vy = Math.sin(na) * sp;
          }
        }
        const nx = s.x + s.vx * DT, ny = s.y + s.vy * DT;
        if (s.kind === 'candle' && this.surf(nx, ny) === S.WALL) {
          const n = this.wallNormal(nx, ny); const dot = s.vx * n[0] + s.vy * n[1];
          s.vx -= 2 * dot * n[0]; s.vy -= 2 * dot * n[1]; s.bounces++; if (s.bounces > 4) s.dead = true;
        } else { s.x = nx; s.y = ny; }
        if (s.t > s.life) s.dead = true;
        for (const k of this.karts) {
          if (k.out || k.finished || k.fallT > 0) continue;
          if (k.i === s.owner && s.t < 0.4) continue;
          if (s.kind === 'margin' && s.target >= 0 && k.i !== s.target && s.t < 2) continue;
          if (Math.hypot(k.x - s.x, k.y - s.y) < KART_R + 9) { if (this.hit(k, s.owner, s.kind) || k.shieldT <= 0) s.dead = true; break; }
        }
      }
      this.shots = this.shots.filter(s => !s.dead);
      for (const r of this.rugs) {
        r.t += DT;
        for (const k of this.karts) {
          if (k.out || k.z > 6 || k.fallT > 0) continue;
          if (k.i === r.owner && r.t < 0.5) continue;
          if (Math.hypot(k.x - r.x, k.y - r.y) < KART_R + 10) { if (this.hit(k, r.owner, 'rug')) r.dead = true; else if (k.shieldT <= 0) r.dead = true; }
        }
        if (r.dead) this.emit({ type: 'rugGone', x: r.x, y: r.y });
      }
      this.rugs = this.rugs.filter(r => !r.dead);
    }
    updatePickups() {
      const cv = this.rules.chipValue || 1;
      for (const c of this.chips) {
        if (c.t > 0) { c.t -= DT; continue; }
        for (const k of this.karts) {
          if (k.out || k.fallT > 0) continue;
          if (Math.hypot(k.x - c.x, k.y - c.y) < 15 * k.st.grab) {
            c.t = 9; k.coins = Math.min(MAX_COINS, k.coins + 1); k.chips += cv;
            this.emit({ type: 'coin', k: k.i, x: c.x, y: c.y }); break;
          }
        }
      }
      for (const d of this.dice) {
        if (d.t > 0) { d.t -= DT; continue; }
        for (const k of this.karts) {
          if (k.out || k.fallT > 0 || k.finished) continue;
          if (Math.hypot(k.x - d.x, k.y - d.y) < 18 * Math.min(1.3, k.st.grab)) {
            d.t = 3;
            this.emit({ type: 'dice', k: k.i, x: d.x, y: d.y });
            if (!k.item && k.rollT <= 0) { k.rolling = this.rollItem(k); if (k.rolling) k.rollT = k.cpu ? 0.6 : 1.1; }
            break;
          }
        }
      }
    }
    places() {
      const ks = this.karts.slice().sort((A, B) => {
        if (A.finished && B.finished) return A.finishT - B.finishT;
        if (A.finished) return -1; if (B.finished) return 1;
        return B.prog - A.prog;
      });
      ks.forEach((k, j) => { if (k.place !== j + 1 && k.i === 0 && this.t > this.countdown + 1) this.emit({ type: 'place', from: k.place, to: j + 1 }); k.place = j + 1; });
      // rivals ease off when they are miles ahead of you and try harder when they are behind
      const p = this.player;
      for (const k of this.karts) if (k.cpu && !k.cpu.auto) {
        const gap = (k.prog - p.prog) / this.track.N; // laps ahead of the player
        const sk = k.cpu.skill * (this.rules.cpu || 1);
        k.cpu.rubber = clamp(sk * (1 - clamp(gap, -0.5, 0.5) * 0.14), 0.7, 1.12);
      }
    }
    battleRules() {
      const alive = this.karts.filter(k => !k.out);
      this.karts.forEach(k => { k.place = 1 + this.karts.filter(o => o.stacks > k.stacks).length; if (k.cpu) k.cpu.rubber = k.cpu.skill * 0.95; });
      if (this.t - this.countdown > this.battleTime || alive.length <= 1 || this.player.out) this.finishBattle();
    }
    finishBattle() {
      if (this.over) return;
      this.over = true; this.endT = this.t;
      const order = this.karts.slice().sort((a, b) => (b.stacks - a.stacks) || (b.hitsGiven - a.hitsGiven) || (a.hits - b.hits));
      order.forEach((k, j) => { k.place = j + 1; k.finished = true; });
      this.emit({ type: 'over' });
    }
    checkOver() {
      if (this.mode === 'battle') return;
      const p = this.player;
      const solo = this.karts.length === 1;
      if (solo && p.finished) { this.over = true; this.endT = this.t; this.emit({ type: 'over' }); return; }
      if (p.finished) {
        if (!this.pFinishAt) this.pFinishAt = this.t;
        const allDone = this.karts.every(k => k.finished);
        if (allDone || this.t - this.pFinishAt > 5) { this.settle(); this.over = true; this.endT = this.t; this.emit({ type: 'over' }); }
      }
      if (this.t > 60 * 12) { this.settle(); this.over = true; this.emit({ type: 'over' }); } // a safety net
    }
    // everyone still driving gets a finish time guessed from their pace
    settle() {
      const N = this.track.N, goal = this.laps * N;
      const rest = this.karts.filter(k => !k.finished);
      for (const k of rest) {
        const done = Math.max(1, k.prog + N * 0.0), pace = done / Math.max(1, k.time);
        k.finishT = k.time + Math.max(0, goal - k.prog) / Math.max(pace, 5);
        if (k.i === 0) k.finishT = Math.max(k.finishT, k.time);
        k.finished = true; k.estimated = true;
      }
      rest.sort((a, b) => a.finishT - b.finishT).forEach(k => this.finishOrder.push(k.i));
      this.places();
    }
    results() {
      const ks = this.karts.slice().sort((a, b) => a.place - b.place);
      return ks.map(k => ({ i: k.i, slug: k.slug, name: k.name, place: k.place, time: k.finishT || k.time, best: k.best, chips: k.chips, stacks: k.stacks, hitsGiven: k.hitsGiven, estimated: !!k.estimated }));
    }

    // ---------- the rivals ----------
    think(k) {
      const inp = this.input[k.i];
      const tr = this.track;
      inp.gas = true; inp.brake = false; inp.use = false;
      if (this.mode === 'battle') return this.thinkBattle(k, inp);
      const N = tr.N;
      const sk = k.cpu.skill;
      const ahead = Math.round(k.cpu.look + k.v / 30);
      const i = ((k.idx + ahead) % N + N) % N;
      // aim at a point on the line, shifted toward the inside of the coming turn
      let cv = 0; for (let j = 4; j < 40; j += 6) cv += tr.curve[(k.idx + j) % N];
      const edge = tr.theme === 'pier' ? 0.35 : 0.75;
      const lat = clamp(k.cpu.lane * tr.half * 0.7 - Math.sign(cv) * Math.min(1, Math.abs(cv) * 0.6) * tr.half * 0.45, -tr.half * edge, tr.half * edge);
      // lift off for sharp corners coming up (the pier has no run-off at all)
      let sharp = 0; for (let j = 3; j < 34; j += 3) sharp = Math.max(sharp, Math.abs(tr.curve[(k.idx + j) % N]));
      const vmax = (k.drift ? 300 : 235) / Math.max(0.5, sharp) * (tr.theme === 'pier' ? 0.9 : 1) * (0.9 + 0.1 * sk);
      if (k.v > vmax && k.boostT <= 0) inp.gas = false;
      if (k.v > vmax * 1.25 && k.boostT <= 0) inp.brake = true;
      const tx = tr.c[i][0] - tr.ty[i] * lat, ty = tr.c[i][1] + tr.tx[i] * lat;
      const want = Math.atan2(ty - k.y, tx - k.x);
      const err = wrapA(want - k.a);
      inp.steer = clamp(err * 2.6, -1, 1);
      // drift through long bends
      const bend = Math.abs(cv);
      if (!k.drift && !inp.drift && bend > (tr.theme === 'pier' ? 1.5 : 1.1) && k.v > 170 && this.rand() < 0.08 * sk + k.cpu.driftBias * 0.02) inp.drift = true;
      else if (k.drift) {
        if (Math.sign(cv) !== k.drift || bend < 0.35 || (k.charge > 1.7 && this.rand() < 0.05)) inp.drift = false;
        else inp.drift = true;
        if (Math.abs(err) > 0.9) inp.drift = false;
      } else if (inp.drift && k.z <= 0 && !k.drift && k.vz === 0 && k.driftHeld) inp.drift = false;
      // pull out of walls
      if (k.v < 30 && this.t - this.countdown > 2) { k.stuckT = (k.stuckT || 0) + DT; if (k.stuckT > 1.5) { inp.brake = true; inp.steer = -inp.steer; if (k.stuckT > 2.5) k.stuckT = 0; } } else k.stuckT = 0;
      // items
      if (k.item) {
        k.cpu.useT -= DT;
        const it = k.item;
        let go = false;
        if (it === 'pump' || it === 'pump3' || it === 'airdrop' || it === 'whale') go = k.cpu.useT < 0 && Math.abs(err) < 0.3;
        else if (it === 'rug') go = k.cpu.useT < 0 && this.karts.some(o => o !== k && o.place === k.place + 1 && Math.hypot(o.x - k.x, o.y - k.y) < 160) || k.cpu.useT < -6;
        else if (it === 'candle') go = this.karts.some(o => o !== k && !o.finished && Math.hypot(o.x - k.x, o.y - k.y) < 300 && Math.abs(wrapA(Math.atan2(o.y - k.y, o.x - k.x) - k.a)) < 0.2) || k.cpu.useT < -8;
        else if (it === 'margin') go = k.cpu.useT < 0 && k.place > 1;
        else if (it === 'diamond') go = this.shots.some(s => s.owner !== k.i && Math.hypot(s.x - k.x, s.y - k.y) < 120) || k.cpu.useT < -5;
        if (go) { inp.use = true; this.useItem(k); k.cpu.useT = 1 + this.rand() * 3; }
      }
    }
    thinkBattle(k, inp) {
      // chase the nearest degen with chips if holding something, else the nearest dice
      let tgt = null, bd = 1e9;
      if (k.item) for (const o of this.karts) { if (o === k || o.out) continue; const d = Math.hypot(o.x - k.x, o.y - k.y); if (d < bd) { bd = d; tgt = o; } }
      else for (const d of this.dice) { if (d.t > 0) continue; const dd = Math.hypot(d.x - k.x, d.y - k.y); if (dd < bd) { bd = dd; tgt = d; } }
      if (!tgt) tgt = { x: 1024, y: 1024 };
      let want = Math.atan2(tgt.y - k.y, tgt.x - k.x);
      // feelers: steer away from walls
      for (const off of [0.35, -0.35]) { const a = k.a + off; if (this.surf(k.x + Math.cos(a) * 70, k.y + Math.sin(a) * 70) === S.WALL) want -= off * 2.2; }
      if (this.surf(k.x + Math.cos(k.a) * 50, k.y + Math.sin(k.a) * 50) === S.WALL) want += 1.2;
      inp.steer = clamp(wrapA(want - k.a) * 2.2, -1, 1);
      if (k.v < 25 && this.t - this.countdown > 2) { k.stuckT = (k.stuckT || 0) + DT; if (k.stuckT > 1) { inp.brake = true; inp.steer = 1; if (k.stuckT > 2) k.stuckT = 0; } } else k.stuckT = 0;
      if (k.item) {
        k.cpu.useT -= DT;
        const it = k.item; let go = false;
        if (it === 'candle') go = tgt && tgt.i != null && bd < 320 && Math.abs(wrapA(Math.atan2(tgt.y - k.y, tgt.x - k.x) - k.a)) < 0.18;
        else if (it === 'margin') go = tgt && bd < 700;
        else if (it === 'rug') go = this.karts.some(o => o !== k && !o.out && Math.hypot(o.x - k.x, o.y - k.y) < 120 && Math.abs(wrapA(Math.atan2(o.y - k.y, o.x - k.x) - k.a)) > 2.2);
        else go = k.cpu.useT < 0;
        if (go || k.cpu.useT < -7) { this.useItem(k); k.cpu.useT = 1 + this.rand() * 2; }
      }
    }

    // player's own item button: handled as an edge by the caller
    pressUse(i) { const k = this.karts[i]; if (k && !k.finished && !k.out && k.spinT <= 0 && k.fallT <= 0) this.useItem(k); }
  }

  // The autopilot: the same brain the rivals use, driving the player's kart (tests and the menu demo).
  function autopilot(race, i, skill) {
    const k = race.karts[i];
    if (!k.cpu) k.cpu = { skill: skill || 1, lane: 0, look: 16, think: 0, useT: 1, driftBias: 0.5, rubber: 1, auto: true };
    const inp = race.input[i];
    if (race.t < race.countdown) { inp.drift = race.countdown - race.t < 0.3; k.cpu.rubber = 1; return; }
    const before = k.item;
    race.think(k);
    k.cpu.rubber = 1;
    if (before && !k.item) inp.used = true;
  }

  const api = { Race, autopilot, DT, BASE_TOP, KART_R, MAX_COINS };
  if (isNode) module.exports = api; else root.DPKSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
