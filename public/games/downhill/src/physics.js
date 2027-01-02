/* physics.js - one downhill run: the rider, board physics, tricks, pickups and scoring.
   Pure logic, no drawing. The page feeds it hold/release and steps it at 120 Hz.
   Everything the screen or the speakers need to know comes out of run.events. */
(function (root) {
  'use strict';
  const W = (typeof module !== 'undefined' && module.exports) ? require('./world.js') : root.DPDWorld;
  const { World, wireY, wireSlope, wallY, UNITS_PER_M } = W;

  const TAU = Math.PI * 2;
  const G = 1400;
  const JUMP = 520;
  const SPIN = 7.6;             // rad/s while holding in the air (one backflip in about 0.9 s)
  const VMIN = 300, VMAX = 860;
  const BASE = 360, MOMENTUM_MAX = 520;
  const wrap = a => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
  const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;

  const DEFAULT_STATS = { topSpeed: 1, spin: 1, landTol: 1, coinRadius: 1, chipMult: 1, jump: 1, cleanTol: 1 };

  const FLIP_NAMES = ['', 'Backflip', 'Double backflip', 'Triple backflip', 'Quad backflip', 'Quint backflip', 'Hexa backflip'];
  const FLIP_POINTS = [0, 250, 700, 1400, 2400, 3600, 5000];

  class Run {
    /* opts: seed, biome, rules (course + physics modifiers), stats (rider perk), upgrades {magnet,suit,charm,double},
       loadout {charm:bool, insurance:bool, headstart:bool} */
    constructor(opts) {
      opts = opts || {};
      this.rules = Object.assign({ gravity: 1, speed: 1, rampUp: 0, suitAlways: false, mustFlip: false, timeLimit: 0, chipValue: 1 }, opts.rules || {});
      this.world = new World(opts.seed || 1, opts.biome || 'snow', this.rules);
      this.stats = Object.assign({}, DEFAULT_STATS, opts.stats || {});
      this.up = Object.assign({ magnet: 0, suit: 0, charm: 0, double: 0 }, opts.upgrades || {});
      const lo = opts.loadout || {};
      const startX = 120;
      const p = this.p = {
        x: startX, y: this.world.groundY(startX), vx: 0, vy: 0, v: 340, rot: 0, state: 'ground',
        airT: 0, holdT: 0, jumpHoldT: 9, spinAcc: 0, pitchAcc: 0, slip: 0, wire: null, wall: null,
        suitT: this.rules.suitAlways ? 1e9 : 0, magnetT: 0, doubleT: 0, charm: lo.charm ? 1 : 0, insurance: lo.insurance ? 1 : 0,
        invuln: 0, boost: 0, groundT: 0, lastSolidY: 0, dead: false, deathCause: '', hadFlip: false,
        grindRun: 0, wallRun: 0, suitRun: 0,
      };
      p.lastSolidY = p.y;
      this.startX = startX;
      this.hold = false; this.pressed = false;
      this.t = 0;
      this.score = 0; this.trickPts = 0; this.chips = 0; this.chipFrac = 0;
      this.combo = { n: 0, pts: 0, names: [] };
      this.stat = { flips: 0, maxFlips: 0, cleans: 0, grind: 0, wall: 0, suit: 0, bigAirs: 0, loops: 0, maxCombo: 0, items: 0, hops: 0, rocksSmashed: 0, revives: 0 };
      this.events = [];
      this.over = false;
      if (lo.headstart) { p.suitT = Math.max(p.suitT, 6); p.v = 700; p.boost = 320; this.jump(true); p.vy = -900; this.headstart = true; }
      this.world.ensure(p.x + 3000);
    }

    get distM() { return Math.max(0, (this.p.x - this.startX) / UNITS_PER_M); }
    emit(type, data) { this.events.push(Object.assign({ type, t: this.t }, data || {})); }

    press() { if (!this.hold) this.pressed = true; this.hold = true; }
    release() { this.hold = false; }

    jump(force) {
      const p = this.p, w = this.world;
      const th = p.state === 'ground' ? w.slopeAt(p.x) : p.state === 'grind' ? wireSlope(p.wire, p.x) : 0;
      if (p.state === 'grind') this.endGrind();
      p.vx = p.v * Math.cos(th);
      p.vy = p.v * Math.sin(th) - JUMP * this.stats.jump;
      p.state = 'air'; p.airT = 0; p.spinAcc = 0; p.pitchAcc = 0; p.jumpHoldT = 0; p.hadFlip = false;
      if (!force) this.emit('jump');
    }

    // speed you can land or catch a wire at: your trick-earned cruise speed
    minV() { return BASE * this.rules.speed * (1 + this.rules.rampUp * this.t) * 0.85; }
    capV() { const base = BASE * this.rules.speed * (1 + this.rules.rampUp * this.t); return Math.min((base + MOMENTUM_MAX) * this.stats.topSpeed + 80, base + this.p.boost * this.stats.topSpeed + 40); }

    // ---------- scoring ----------
    trick(name, pts, boost) {
      const c = this.combo;
      c.n++; c.names.push(name);
      const mult = Math.min(10, c.n);
      c.pts += pts * mult;
      // landed tricks are the only thing that builds speed; it bleeds off slowly while you just ride
      this.p.boost = Math.min(MOMENTUM_MAX, this.p.boost + (boost || 60) * 1.2);
      this.stat.maxCombo = Math.max(this.stat.maxCombo, c.n);
      this.emit('trick', { name, pts: pts * mult, mult });
    }
    bankCombo() {
      const c = this.combo;
      if (c.n > 0) {
        this.trickPts += c.pts;
        if (c.n >= 2) this.emit('combo', { n: c.n, pts: c.pts });
      }
      this.combo = { n: 0, pts: 0, names: [] };
    }
    addChips(n) {
      let v = n * this.stats.chipMult * this.rules.chipValue * (this.p.doubleT > 0 ? 2 : 1) + this.chipFrac;
      const whole = Math.floor(v);
      this.chipFrac = v - whole;
      this.chips += whole;
    }

    // ---------- crashing ----------
    crash(cause) {
      const p = this.p;
      if (p.invuln > 0) return false;
      if (p.charm > 0) {
        p.charm--; p.invuln = 1.0;
        this.emit('charm', { cause });
        return false;
      }
      if (p.insurance > 0) {
        p.insurance--; this.stat.revives++;
        this.emit('revive', { cause });
        this.combo = { n: 0, pts: 0, names: [] };
        this.respawn();
        return false;
      }
      p.dead = true; p.deathCause = cause; this.over = true;
      this.combo = { n: 0, pts: 0, names: [] };
      this.emit('crash', { cause });
      return true;
    }
    respawn() {
      const p = this.p, w = this.world;
      let x = p.x + 200;
      w.ensure(x + 2000);
      for (let i = 0; i < 400; i++) { // find solid ground with no rock right there
        const y = w.groundY(x);
        if (y === y && !w.isGap(x + 300) && !w.rocks.some(r => Math.abs(r.x - x) < 120)) break;
        x += 24;
      }
      p.x = x; p.y = w.groundY(x); p.state = 'ground'; p.v = 420; p.boost = Math.min(p.boost, 120); p.rot = w.slopeAt(x);
      p.invuln = 1.6; p.wire = null; p.wall = null; p.lastSolidY = p.y;
    }

    // ---------- main step ----------
    step(dt) {
      if (this.over) { this.events.length = 0; return; }
      const p = this.p, w = this.world, R = this.rules;
      this.t += dt;
      const g = G * R.gravity;
      p.holdT = this.hold ? p.holdT + dt : 0;
      p.invuln = Math.max(0, p.invuln - dt);
      p.magnetT = Math.max(0, p.magnetT - dt);
      p.doubleT = Math.max(0, p.doubleT - dt);
      const suitWas = p.suitT > 0;
      if (!R.suitAlways) p.suitT = Math.max(0, p.suitT - dt);
      if (suitWas && p.suitT <= 0) { this.emit('suitOff'); p.levelT = 0.9; p.spinAcc = 0; }
      p.levelT = Math.max(0, (p.levelT || 0) - dt);
      const ramp = 1 + R.rampUp * this.t;
      const base = BASE * R.speed * ramp;
      const vmin = base * 0.85;
      const vmax = (base + MOMENTUM_MAX) * this.stats.topSpeed + 80;
      if (p.state === 'ground') p.boost = Math.max(0, p.boost - 11 * dt);
      const cruise = Math.min(vmax, base + p.boost * this.stats.topSpeed); // the speed you settle at
      const pressed = this.pressed; this.pressed = false;
      const prevY = p.y;

      if (p.state === 'ground') {
        const th = w.slopeAt(p.x);
        // slopes only nudge you a little; speed comes from tricks
        const target = cruise + 90 * Math.sin(th) - (w.biome === 'sand' ? 15 : 0);
        p.v = clamp(p.v + clamp(target - p.v, -150 * dt, 280 * dt), vmin, vmax);
        p.x += p.v * Math.cos(th) * dt;
        const gy = w.groundY(p.x);
        p.rot += wrap(th - p.rot) * Math.min(1, dt * 18);
        if (gy !== gy) { // rolled off a lip
          p.vx = p.v * Math.cos(th); p.vy = p.v * Math.sin(th);
          p.state = 'air'; p.airT = 0; p.spinAcc = 0; p.pitchAcc = 0; p.jumpHoldT = 9; p.hadFlip = false;
        } else {
          p.y = gy; p.lastSolidY = gy;
          p.groundT += dt;
          if (p.groundT > 1.0 && this.combo.n) this.bankCombo();
          for (const v of w.vents) if (p.x > v.x1 && p.x < v.x2) { this.jump(true); p.vy = -980; this.emit('vent'); break; }
          if (pressed && p.state === 'ground') this.jump();
        }
      } else if (p.state === 'air') {
        p.airT += dt;
        if (p.suitT > 0) this.stepSuit(dt, g);
        else {
          const lowGrav = this.hold && p.jumpHoldT < 0.2;
          p.jumpHoldT += dt;
          p.vy += g * dt * (lowGrav ? 0.42 : 1);
          p.vx -= p.vx * 0.03 * dt;
          if (this.hold && p.airT > 0.2 && !lowGrav) {
            const s = SPIN * this.stats.spin * dt;
            p.rot -= s; p.spinAcc += s;
          } else if (p.airT > 0.05) {
            // let go and the rider rights themself toward the slope they're about to land on.
            // Past halfway through a flip it finishes the flip; before halfway it rolls back.
            let th = 0.3;
            for (const look of [p.vx * 0.3, p.vx * 0.15, 40]) { const gy = w.groundY(p.x + look); if (gy === gy) { th = w.slopeAt(p.x + look); break; } }
            const d = wrap(th - p.rot);
            const rate = p.levelT > 0 ? 8 : 7;
            const turn = Math.max(-rate * dt, Math.min(rate * dt, d * Math.min(1, dt * 11)));
            p.rot += turn;
            p.spinAcc -= turn; // rolling backward counts toward a flip, forward takes it back
            if (p.spinAcc < 0) p.spinAcc = 0;
          }
        }
        p.x += p.vx * dt; p.y += p.vy * dt;
        // vents push you up while you're inside the column
        for (const v of w.vents) if (p.x > v.x1 - 20 && p.x < v.x2 + 20) {
          const gy = w.groundY(v.x);
          if (p.y > gy - v.top) { p.vy = Math.max(-820, p.vy - 3400 * dt); }
        }
        this.tryCatch(prevY);
        if (p.state === 'air') {
          const gy = w.groundY(p.x);
          if (gy === gy && p.y >= gy) this.land(gy);
          else if (gy !== gy && p.y > p.lastSolidY + 700) {
            if (p.charm > 0 && p.invuln <= 0) { p.charm--; p.invuln = 1.2; p.vy = -1150; p.vx = Math.max(p.vx, 520); this.emit('charm', { cause: 'fall' }); }
            else this.crash('fall');
          }
        }
      } else if (p.state === 'grind') {
        const wr = p.wire, th = wireSlope(wr, p.x);
        p.v = clamp(p.v + clamp(cruise + 60 * Math.sin(th) - p.v, -120 * dt, 220 * dt), vmin, vmax);
        const dx = p.v * Math.cos(th) * dt;
        p.x += dx; p.y = wireY(wr, p.x); p.rot = th;
        p.grindRun += dx;
        if (pressed) { this.jump(); this.emit('jump'); }
        else if (p.x >= wr.x2) {
          this.endGrind();
          p.vx = p.v * Math.cos(th); p.vy = p.v * Math.sin(th) - 120;
          p.state = 'air'; p.airT = 0; p.spinAcc = 0; p.jumpHoldT = 9; p.hadFlip = false;
        }
      } else if (p.state === 'wall') {
        const wl = p.wall;
        p.v = Math.max(vmin, p.v - 25 * dt);
        const dx = p.v * dt;
        p.x += dx;
        p.slip += (this.hold ? 26 : 200) * dt;
        p.y = wallY(wl, p.x) + p.slip;
        p.rot = Math.atan2(wl.y2 - wl.y1, wl.x2 - wl.x1) - 0.3;
        p.wallRun += dx;
        if (!this.hold || p.x >= wl.x2 || p.slip > 140) {
          this.endWall();
          p.vx = p.v + 40; p.vy = this.hold ? 0 : -560;
          p.state = 'air'; p.airT = 0.21; p.spinAcc = 0; p.jumpHoldT = 9; p.hadFlip = false;
          if (!this.hold) this.emit('jump');
        }
      }

      if (p.state !== 'air' || p.suitT <= 0) { if (p.state === 'ground') {} }
      this.collide(dt);
      this.collect(dt);

      // the course builds itself just ahead and forgets what's behind
      w.ensure(p.x + 2600);
      w.prune(p.x - 900);

      this.score = Math.floor(this.distM) + this.trickPts + this.combo.pts;
      if (R.timeLimit && this.t >= R.timeLimit && !this.over) { this.over = true; this.p.deathCause = 'time'; this.emit('timeup'); }
    }

    stepSuit(dt, g) {
      const p = this.p;
      let s = Math.hypot(p.vx, p.vy);
      let a = Math.atan2(p.vy, p.vx);
      if (p.airT < 0.25 && p.vy < 0) { // let the jump finish before gliding takes over
        p.vy += g * dt; p.rot += wrap(a - p.rot) * Math.min(1, dt * 8); return;
      }
      if (this.hold) { a -= 2.5 * dt; p.pitchAcc += 2.5 * dt; }
      else { const target = 0.5; a += clamp(target - a, -1.8 * dt, 1.8 * dt); if (p.pitchAcc > 0) p.pitchAcc = Math.max(0, p.pitchAcc - 3 * dt); }
      if (p.pitchAcc >= TAU) { p.pitchAcc -= TAU; this.stat.loops++; this.trick('Loop the loop', 500, 90); }
      s += (g * Math.sin(a) * 0.7 - 0.00045 * s * s) * dt;
      s = clamp(s, 200, 1150);
      p.vx = s * Math.cos(a); p.vy = s * Math.sin(a) + 30 * dt;
      p.rot = a;
      p.spinAcc = 0;
      if (p.vx > 0) p.suitRun += p.vx * dt;
    }

    tryCatch(prevY) {
      const p = this.p, w = this.world;
      if (p.vy >= 0) {
        for (const wr of w.wires) {
          if (p.x < wr.x1 || p.x > wr.x2 - 20) continue;
          const wy = wireY(wr, p.x);
          if (prevY <= wy + 4 && p.y >= wy - 2) {
            const th = wireSlope(wr, p.x);
            if (Math.abs(wrap(p.rot - th)) > 1.1) continue; // upside down: you just pass through
            this.landed(th, true);
            p.state = 'grind'; p.wire = wr; p.y = wy; p.grindRun = 0;
            p.v = clamp(p.vx * Math.cos(th) + p.vy * Math.sin(th), this.minV(), this.capV() + 40);
            this.emit('grindOn');
            return;
          }
        }
      }
      if (this.hold && p.suitT <= 0) {
        for (const wl of w.walls) {
          if (p.x < wl.x1 || p.x > wl.x2 - 60) continue;
          const wy = wallY(wl, p.x);
          if (Math.abs(p.y - wy) < 70) {
            if (p.spinAcc > 0.3) this.flipCredit(true);
            p.state = 'wall'; p.wall = wl; p.slip = p.y - wy; p.wallRun = 0;
            p.v = clamp(Math.max(p.vx, 360), this.minV(), this.capV() + 40);
            this.emit('wallOn');
            return;
          }
        }
      }
    }
    endGrind() {
      const p = this.p, m = p.grindRun / UNITS_PER_M;
      if (m > 1) { this.stat.grind += m; this.trick('Grind ' + Math.round(m) + ' m', Math.round(m * 10), 50); }
      p.wire = null; p.grindRun = 0;
    }
    endWall() {
      const p = this.p, m = p.wallRun / UNITS_PER_M;
      if (m > 1) { this.stat.wall += m; this.trick('Wall slide ' + Math.round(m) + ' m', Math.round(m * 14), 70); }
      p.wall = null; p.wallRun = 0;
    }
    // count backflips finished so far (used on landing, grind and wall catches)
    flipCredit(forgiving) {
      const p = this.p;
      const flips = Math.round(p.spinAcc / TAU);
      if (flips >= 1 && Math.abs(p.spinAcc - flips * TAU) < (forgiving ? 2.2 : 1.6)) {
        const f = Math.min(6, flips);
        this.stat.flips += f; this.stat.maxFlips = Math.max(this.stat.maxFlips, f);
        this.trick(FLIP_NAMES[f], FLIP_POINTS[f], 60 + 40 * f);
        p.hadFlip = true;
      }
      p.spinAcc = 0;
      return flips;
    }
    landed(th, onWire) {
      const p = this.p;
      if (p.suitT <= 0) this.flipCredit(false);
      if (p.airT > 1.6) { this.stat.bigAirs++; this.trick('Big air', 150, 40); }
      const diff = Math.abs(wrap(p.rot - th));
      if (diff < 0.16 * this.stats.cleanTol && p.airT > 0.35) { this.stat.cleans++; this.trick('Clean landing', 100, 70); }
      p.groundT = 0;
      if (!onWire) this.emit('land', { diff, hard: p.vy > 900 });
    }
    land(gy) {
      const p = this.p, w = this.world;
      const th = w.slopeAt(p.x);
      const diff = Math.abs(wrap(p.rot - th));
      const tol = (p.suitT > 0 ? 1.25 : 0.62) * this.stats.landTol;
      p.y = gy;
      const flipsBefore = Math.round(p.spinAcc / TAU);
      if (diff > tol || (p.suitT > 0 && p.vx < 0)) {
        if (this.crash('landing')) return;
        p.rot = th; // the charm saved you
      }
      if (this.rules.mustFlip && p.airT > 0.5 && flipsBefore < 1 && p.suitT <= 0 && !this.over) {
        if (this.crash('noflip')) return;
      }
      this.landed(th, false);
      p.state = 'ground';
      // a big drop doesn't make you permanently fast: you land at about your trick-earned speed
      p.v = clamp(p.vx * Math.cos(th) + p.vy * Math.sin(th), this.minV(), this.capV() + 60);
      if (p.suitRun > 0) { const m = p.suitRun / UNITS_PER_M; this.stat.suit += m; p.suitRun = 0; }
    }

    collide() {
      const p = this.p, w = this.world;
      if (p.state === 'grind' || p.state === 'wall') return;
      for (const r of w.rocks) {
        if (r.smashed || Math.abs(r.x - p.x) > r.r + 10) continue;
        const gy = w.groundY(r.x);
        if (gy !== gy) continue;
        const top = gy - r.r * 1.5;
        if (p.y > top) {
          if (p.invuln > 0) continue;
          // coming down on top of it with the board under you: hop off it instead of eating it
          // coming down on top of it: bounce off, whatever way you're facing
          if (p.state === 'air' && p.vy > 0 && p.y - p.vy / 120 <= top + 10) {
            if (Math.abs(wrap(p.rot - w.slopeAt(r.x))) < 1.0) this.flipCredit(false); else p.spinAcc = 0;
            p.y = top - 1; p.vy = -620; p.vx = Math.max(p.vx, this.minV()); p.airT = 0.2; p.jumpHoldT = 9; p.hadFlip = false;
            p.levelT = 0.5; // straighten up fast after the bounce
            this.stat.hops++; this.trick('Rock bounce', 150, 70); this.emit('hop', { x: r.x, y: top });
            continue;
          }
          if (p.charm > 0) { r.smashed = true; this.stat.rocksSmashed++; }
          if (!this.crash('rock')) { r.smashed = true; if (p.state === 'ground') { this.jump(true); p.vy = -420; } }
          return;
        }
      }
    }

    collect() {
      const p = this.p, w = this.world;
      const cx = p.x, cy = p.y - 42;
      const rad = 44 * this.stats.coinRadius;
      const mag = p.magnetT > 0 ? 320 : 0;
      for (const c of w.coins) {
        if (c.gone) continue;
        const dx = cx - c.x, dy = cy - c.y;
        if (dx > 400 || dx < -400) continue;
        const d2 = dx * dx + dy * dy;
        if (mag && d2 < mag * mag) { c.x += dx * 0.14; c.y += dy * 0.14; c.pulled = true; }
        if (d2 < rad * rad) { c.gone = true; this.addChips(1); this.emit('coin', { x: c.x, y: c.y }); }
      }
      for (const it of w.items) {
        if (it.gone) continue;
        const dx = cx - it.x, dy = cy - it.y;
        if (dx * dx + dy * dy < 56 * 56) {
          it.gone = true; this.stat.items++;
          if (it.kind === 'magnet') p.magnetT = 10 + 3 * this.up.magnet;
          if (it.kind === 'suit') { if (!this.rules.suitAlways) p.suitT = 9 + 2 * this.up.suit; }
          if (it.kind === 'charm') p.charm = Math.min(3, p.charm + 1);
          if (it.kind === 'double') p.doubleT = 12 + 3 * this.up.double;
          this.emit('item', { kind: it.kind, x: it.x, y: it.y });
        }
      }
    }

    // what the run did, for dares, challenges and the leaderboard
    summary() {
      return Object.assign({}, this.stat, {
        score: this.score, dist: Math.floor(this.distM), chips: this.chips, time: this.t, cause: this.p.deathCause,
      });
    }
  }

  // ---------- an autopilot: rides the attract screen and plays the headless tests ----------
  class Bot {
    constructor(run, skill) { this.run = run; this.skill = skill == null ? 1 : skill; this.state = 'idle'; this.rng = W.rng(run.world.seed ^ 0x5bd1e995); }
    // seconds until the board would touch ground or a wire if we stopped spinning now
    timeToLand() {
      const run = this.run, p = run.p, w = run.world, g = G * run.rules.gravity;
      let x = p.x, y = p.y, vx = p.vx, vy = p.vy;
      for (let t = 0; t < 3; t += 1 / 60) {
        vy += g / 60; x += vx / 60; y += vy / 60;
        const gy = w.groundY(x);
        if (gy === gy && y >= gy) return t;
        for (const wr of w.wires) if (x > wr.x1 && x < wr.x2 - 20 && vy > 0 && Math.abs(y - wireY(wr, x)) < 10) return t;
      }
      return 3;
    }
    tick() {
      const run = this.run, p = run.p, w = run.world;
      if (run.over) return;
      if (p.state === 'ground') {
        let jump = false;
        const look = 120 + p.v * 0.22;
        for (const r of w.rocks) if (!r.smashed && r.x > p.x + 20 && r.x - p.x < look) jump = true;
        if (w.isGap(p.x + 24 + p.v * 0.03)) jump = true;
        // jump off kickers and for fun
        if (!jump && w.slopeAt(p.x) < -0.3) jump = true;
        const rockSoon = w.rocks.some(r => !r.smashed && r.x > p.x && r.x - p.x < 1300);
        if (!jump && !rockSoon && this.rng() < 0.004 * this.skill) jump = true;
        // jump toward a wall if one is close
        for (const wl of w.walls) if (wl.x1 - p.x > 0 && wl.x1 - p.x < 140) jump = true;
        if (jump) { run.press(); this.state = 'jumped'; this.heldSince = run.t; }
        else run.release();
        return;
      }
      if (p.state === 'grind') { run.release(); if (p.x > p.wire.x2 - 90) run.press(); return; }
      if (p.state === 'wall') { run.press(); if (p.x > p.wall.x2 - 100) run.release(); return; }
      // in the air
      if (p.suitT > 0) {
        // glide: pull up when low, dive when high
        const gy = w.groundY(p.x + 200);
        const clear = gy === gy ? gy - p.y : 400;
        if (clear < 140 && p.vy > -100) run.press(); else run.release();
        return;
      }
      // near a wall: hold to catch it
      for (const wl of w.walls) if (p.x > wl.x1 - 10 && p.x < wl.x2 - 80 && Math.abs(p.y - wallY(wl, p.x)) < 90) { run.press(); return; }
      if (run.t - this.heldSince < 0.18) { run.press(); return; } // jump hold
      const tl = this.timeToLand();
      const rate = SPIN * run.stats.spin;
      const spun = p.spinAcc % TAU;
      // past halfway, letting go finishes the flip by itself; before that, keep holding
      if (spun > 1.0 && spun <= Math.PI + 0.3) { run.press(); return; }
      if (spun > Math.PI + 0.3) { run.release(); return; }
      if (this.skill > 0.3 && tl > TAU / rate + 0.22) { run.press(); return; }
      run.release();
    }
  }

  const api = { Run, Bot, TAU, G, JUMP, SPIN, VMIN, VMAX, wrap, FLIP_NAMES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DPDPhysics = api;
})(typeof window !== 'undefined' ? window : globalThis);
