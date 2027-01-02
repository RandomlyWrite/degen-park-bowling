import { S3Client } from 'bun';
import { createHmac, randomBytes } from 'node:crypto';

/* physics.js */
/* Lane physics from Rein Check (Dec 25), loosened Dec 26 so pins scatter, hop and topple more. Top-down 2D sim in metres, no DOM.
   x: left(-)/right(+) across the lane, z: distance from the foul line.
   Works in the browser (window.ReinPhysics) and in Node (module.exports). */
(function (root) {
  'use strict';

  const C = {
    LANE_HALF: 0.532,   // 41.5 in lane
    GUTTER_OUT: 0.75,   // outer wall of the gutters / kickbacks
    HEAD_Z: 18.29,      // 60 ft to the head pin
    PIN_SP: 0.3048,     // 12 in between pin centres
    ROW: 0.264,         // row depth (sqrt(3)/2 * 12 in)
    PIT_Z: 19.45,       // past this, pins and ball drop into the pit
    KICK_Z: 16.6,       // kickback walls start here
    BALL_R: 0.108,
    PIN_R: 0.061,       // standing pin, belly radius
    DOWN_R: 0.078,      // a lying pin sweeps a wider path
    BALL_M: 7.0,
    PIN_M: 1.55,
    PIN_H: 0.381,
    HOOK: 1.45,         // lateral accel (m/s^2) at full spin on dry boards
    OIL_START: 7.5,
    OIL_END: 13.0,
    FALL_DV: 0.32,      // a standing pin hit harder than this goes down
    WOBBLE_DV: 0.04,    // below FALL_DV but above this, it teeters
    JITTER: 0.22,       // radians of chaos on every contact normal
    REST: 0.72,         // bounciness of every collision
    FR_UP: 9,           // how fast a nudged standing pin stops
    FR_DOWN: 1.7,       // how fast a fallen pin stops sliding
    KICK_REST: 0.7,     // bounce off the kickback walls
    POP: 0.75,          // how high a knocked pin jumps (per unit of hit)
    POP_MAX: 4.6,
    SPIN: 34,           // how fast a knocked pin spins
    NUDGE: 0.35,          // share of a light hit a standing pin keeps (0 = it doesn't budge)
    TILT_RATE: 6,       // how fast a pin tips over
    DT: 1 / 240,
    MAX_T: 9,
    DODGE_CHANCE: 0.22,  // share of throws where one pin sidesteps the ball
    SHOW_LOOP: 60,      // seconds in the sideshow's clock
  };

  const SPOTS = [];
  for (let r = 0; r < 4; r++) {
    for (let i = 0; i <= r; i++) SPOTS.push({ x: (i - r / 2) * C.PIN_SP, z: C.HEAD_Z + r * C.ROW });
  }
  // Pins that touch in the rack (used for split detection)
  const NEIGHBORS = SPOTS.map((a, i) => SPOTS.map((b, j) => j).filter(j => j !== i &&
    Math.hypot(SPOTS[j].x - a.x, SPOTS[j].z - a.z) < C.PIN_SP * 1.1));

  function smooth(a, b, x) {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  }

  /* thr: { x, speed (m/s), angle (rad, + = right), spin (-1..1, + hooks left), hookMul } */
  function createRoll(standing, thr, rand) {
    rand = rand || Math.random;
    const pins = [];
    for (let i = 0; i < 10; i++) {
      if (!standing[i]) continue;
      pins.push({ id: i, x: SPOTS[i].x, z: SPOTS[i].z, vx: 0, vz: 0, y: 0, vy: 0,
        down: false, gone: false, tilt: 0, tiltDir: rand() < 0.5 ? -1 : 1, spinA: 0, spinV: 0,
        wob: 0, teeter: -1, teeterFall: false, alpha: 1 });
    }
    const ball = { x: thr.x, z: 0.25, vx: thr.speed * Math.sin(thr.angle), vz: thr.speed * Math.cos(thr.angle),
      spin: thr.spin, hookMul: thr.hookMul || 1, gutter: false, inPit: false, roll: 0, y: C.BALL_R };
    // now and then one pin gets nervous and steps out of the way (seeded, so online replays match)
    let dodge = null;
    if (pins.length > 1 && rand() < (Number.isFinite(thr.dodge) ? thr.dodge : C.DODGE_CHANCE)) { // a perk can change the odds
      const p = pins[Math.floor(rand() * pins.length)];
      dodge = { id: p.id, left: 0.26, dir: 0, fired: false, trig: C.HEAD_Z - 2.4 - rand() * 1.2 };
    }
    const T0 = (Number(thr.phase) || 0) * C.SHOW_LOOP;
    return { pins, ball, t: 0, firstHitT: -1, events: [], rand, done: false, quietT: 0, dodge, T0, propHits: [], propT: {}, propAt: {} };
  }

  /* The sideshow: things off the lane you can hit with the ball if you aim and time it right.
     They never touch the pins or the score, only the side-hustle tally. Their spot is a pure function of time,
     so the thrower's clock (thr.phase) is all an online replay needs. */
  const PROPS = [
    { id: 'collector', pts: 3 }, // walks across the front of the lane with a briefcase
    { id: 'drunk', pts: 2 },     // passed out in the right gutter, now and then sits up on the ledge
    { id: 'rat', pts: 1 },       // runs up and down the left gutter
  ];
  const tri = u => { u = u - Math.floor(u); return u < 0.5 ? u * 2 : 2 - u * 2; };
  const ease = u => u * u * (3 - 2 * u);
  function propState(id, T) {
    if (id === 'collector') { const u = tri(T / 5.2); return { x: -0.98 + 1.96 * ease(u), z: 6.2, on: true, dir: (T / 5.2) % 1 < 0.5 ? 1 : -1 }; }
    if (id === 'rat') { // dashes between two drains in the left gutter, then hides
      const u = (T / 12 + 0.1) % 1, A = 5.2, B = 13.4;
      if (u < 0.36) return { x: -0.64, z: A + (B - A) * ease(u / 0.36), on: true, dir: 1 };
      if (u < 0.5) return { x: -0.64, z: B, on: false, dir: 1 };
      if (u < 0.86) return { x: -0.64, z: B + (A - B) * ease((u - 0.5) / 0.36), on: true, dir: -1 };
      return { x: -0.64, z: A, on: false, dir: -1 };
    }
    if (id === 'drunk') { const u = (T / 7) % 1; return { x: 0.64, z: 10.8, on: u < 0.58, up: u < 0.58 ? 0 : Math.min(1, (u - 0.58) / 0.06) * Math.min(1, (1 - u) / 0.06) }; }
    return null;
  }
  function checkProps(w) {
    const b = w.ball; if (b.inPit) return;
    const T = w.T0 + w.t;
    for (const pr of PROPS) {
      if (w.propT[pr.id] !== undefined) continue;
      const s = propState(pr.id, T); let hit = false;
      if (pr.id === 'collector') hit = Math.abs(b.z - s.z) < 0.16 && Math.abs(b.x - s.x) < 0.17;
      else if (pr.id === 'rat') hit = s.on && b.gutter && b.x < 0 && Math.abs(b.z - s.z) < 0.22;
      else if (pr.id === 'drunk') hit = s.on && b.gutter && b.x > 0 && Math.abs(b.z - s.z) < 0.42;
      if (hit) {
        w.propT[pr.id] = w.t; w.propAt[pr.id] = { x: s.x, z: s.z }; w.propHits.push(pr.id);
        w.events.push({ type: 'prop', id: pr.id, pts: pr.pts, x: s.x, z: s.z });
      }
    }
  }
  function propPoints(ids) { return (ids || []).reduce((a, id) => a + ((PROPS.find(p => p.id === id) || {}).pts || 0), 0); }

  function updDodge(w, dt) {
    const d = w.dodge, b = w.ball; if (!d || d.left <= 0) return;
    const p = w.pins.find(q => q.id === d.id);
    if (!p || p.down || p.gone || p.vx !== 0 || p.vz !== 0 || w.firstHitT >= 0 && !d.fired) { d.left = 0; return; }
    if (!d.fired) {
      if (b.inPit || b.gutter || b.z < d.trig) return;
      d.fired = true;
      d.dir = Math.abs(p.x - b.x) < 0.02 ? (w.rand() < 0.5 ? -1 : 1) : Math.sign(p.x - b.x);
      w.events.push({ type: 'dodge', id: p.id, x: p.x, z: p.z });
    }
    const v = 0.36, nx = p.x + d.dir * v * Math.min(dt, d.left);
    d.left -= dt;
    if (Math.abs(nx) < C.LANE_HALF - 0.08) p.x = nx; else d.left = 0;
    p.dodgeT = (p.dodgeT || 0) + dt;
  }

  function knock(w, p, dv) {
    if (p.down) return;
    p.down = true;
    p.teeter = -1;
    p.vy = Math.min(C.POP_MAX, dv * C.POP) * (0.45 + w.rand() * 0.8);
    p.spinV = (w.rand() - 0.5) * C.SPIN * Math.min(1, dv / 3);
    p.tiltDir = p.vx < -0.05 ? -1 : p.vx > 0.05 ? 1 : (w.rand() < 0.5 ? -1 : 1);
    w.events.push({ type: 'fall', id: p.id, s: dv, x: p.x, z: p.z });
  }

  function radius(p) { return p.down ? C.DOWN_R : C.PIN_R; }

  // Impulse collision between two discs. Returns impulse magnitude.
  function collide(w, a, ra, ma, b, rb, mb) {
    const dx = b.x - a.x, dz = b.z - a.z, d2 = dx * dx + dz * dz, R = ra + rb;
    if (d2 >= R * R || d2 === 0) return 0;
    const d = Math.sqrt(d2);
    let nx = dx / d, nz = dz / d;
    const ia = 1 / ma, ib = 1 / mb, pen = R - d;
    a.x -= nx * pen * ia / (ia + ib); a.z -= nz * pen * ia / (ia + ib);
    b.x += nx * pen * ib / (ia + ib); b.z += nz * pen * ib / (ia + ib);
    const j = (w.rand() - 0.5) * C.JITTER, cs = Math.cos(j), sn = Math.sin(j);
    const jx = nx * cs - nz * sn, jz = nx * sn + nz * cs;
    nx = jx; nz = jz;
    const vn = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
    if (vn >= 0) return 0;
    const J = -(1 + C.REST) * vn / (ia + ib);
    a.vx -= J * ia * nx; a.vz -= J * ia * nz;
    b.vx += J * ib * nx; b.vz += J * ib * nz;
    return J;
  }

  // A standing pin either falls, teeters, or absorbs the touch.
  function resolvePinHit(w, p, J, prevVx, prevVz) {
    if (p.down) return;
    const dv = J / C.PIN_M;
    if (dv >= C.FALL_DV) { knock(w, p, dv); return; }
    p.vx = prevVx + (p.vx - prevVx) * C.NUDGE; p.vz = prevVz + (p.vz - prevVz) * C.NUDGE;
    if (dv >= C.WOBBLE_DV) {
      p.wob = 1;
      if (p.teeter < 0) {
        p.teeter = 0.55 + w.rand() * 0.5;
        p.teeterFall = w.rand() < (dv - C.WOBBLE_DV) / (C.FALL_DV - C.WOBBLE_DV) * 0.8;
        w.events.push({ type: 'teeter', id: p.id });
      }
    }
  }

  function step(w, dt) {
    const b = w.ball;
    w.t += dt;
    if (!b.inPit) {
      if (!b.gutter) {
        const f = smooth(C.OIL_START, C.OIL_END, b.z);
        b.vx += -b.spin * C.HOOK * b.hookMul * f * dt;
        if (Math.abs(b.x) > C.LANE_HALF + 0.01 && b.z < C.PIT_Z && w.firstHitT < 0) {
          b.gutter = true;
          w.events.push({ type: 'gutter' });
        } else if (Math.abs(b.x) > C.GUTTER_OUT - C.BALL_R) {
          b.x = Math.sign(b.x) * (C.GUTTER_OUT - C.BALL_R);
          b.vx = -b.vx * 0.4;
        }
      } else {
        const side = b.x < 0 ? -1 : 1;
        b.x += (side * 0.64 - b.x) * Math.min(1, dt * 14);
        b.vx = 0;
      }
      b.vz *= 1 - 0.015 * dt;
      b.x += b.vx * dt; b.z += b.vz * dt;
      b.roll += Math.hypot(b.vx, b.vz) * dt / C.BALL_R;
      if (b.z > C.PIT_Z + 0.2) { b.inPit = true; w.events.push({ type: 'pit' }); }
    }

    checkProps(w);
    updDodge(w, dt);
    const pins = w.pins;
    for (const p of pins) {
      if (p.gone) continue;
      p.x += p.vx * dt; p.z += p.vz * dt;
      if (p.y > 0 || p.vy !== 0) {
        p.vy -= 9.8 * dt; p.y += p.vy * dt;
        if (p.y < 0) {
          p.y = 0;
          if (p.vy < -1.2) { w.events.push({ type: 'clunk', s: -p.vy, id: p.id }); p.vy = -p.vy * 0.28; }
          else p.vy = 0;
        }
      }
      const fr = p.y > 0.02 ? 0.25 : (p.down ? C.FR_DOWN : C.FR_UP);
      const k = Math.exp(-fr * dt);
      p.vx *= k; p.vz *= k;
      if (p.down) {
        p.tilt = Math.min(1, p.tilt + dt * C.TILT_RATE);
        p.spinA += p.spinV * dt;
        p.spinV *= Math.exp(-1.6 * dt);
      }
      if (p.wob > 0) p.wob = Math.max(0, p.wob - dt * 1.3);
      if (p.teeter >= 0) {
        p.teeter -= dt;
        if (p.teeter < 0) { p.teeter = -1; if (p.teeterFall) knock(w, p, 0.3); }
      }
      if (p.z > C.KICK_Z && Math.abs(p.x) > C.GUTTER_OUT - radius(p)) {
        p.x = Math.sign(p.x) * (C.GUTTER_OUT - radius(p));
        if (Math.abs(p.vx) > 0.3) w.events.push({ type: 'kick', s: Math.abs(p.vx), id: p.id });
        p.vx = -p.vx * C.KICK_REST;
      }
      if (!p.down && Math.abs(p.x) > C.LANE_HALF + 0.03) knock(w, p, 0.3);
      if (p.z > C.PIT_Z) { p.gone = true; if (!p.down) knock(w, p, 0.3); }
      if (p.z < C.HEAD_Z - 3) { p.gone = true; if (!p.down) knock(w, p, 0.3); }
    }

    // ball vs pins
    if (!b.inPit && !b.gutter) {
      for (const p of pins) {
        if (p.gone || p.y > 0.3) continue;
        const pvx = p.vx, pvz = p.vz;
        const J = collide(w, b, C.BALL_R, C.BALL_M, p, radius(p), C.PIN_M);
        if (J > 0) {
          if (w.firstHitT < 0) { w.firstHitT = w.t; w.events.push({ type: 'first', s: J / C.PIN_M, x: p.x, z: p.z }); }
          w.events.push({ type: 'hit', s: J / C.PIN_M, id: p.id, x: p.x, z: p.z, ball: true });
          resolvePinHit(w, p, J, pvx, pvz);
        }
      }
    }
    // pin vs pin
    for (let i = 0; i < pins.length; i++) {
      const a = pins[i];
      if (a.gone || a.y > 0.3) continue;
      for (let j = i + 1; j < pins.length; j++) {
        const c = pins[j];
        if (c.gone || c.y > 0.3) continue;
        if (!a.down && !c.down && a.vx === 0 && a.vz === 0 && c.vx === 0 && c.vz === 0) continue;
        const avx = a.vx, avz = a.vz, cvx = c.vx, cvz = c.vz;
        const J = collide(w, a, radius(a), C.PIN_M, c, radius(c), C.PIN_M);
        if (J > 0) {
          w.events.push({ type: 'hit', s: J / C.PIN_M, id: c.id, x: c.x, z: c.z });
          resolvePinHit(w, a, J, avx, avz);
          resolvePinHit(w, c, J, cvx, cvz);
        }
      }
    }

    // settle detection
    let moving = !b.inPit && !b.gutter ? true : (!b.inPit && b.gutter);
    for (const p of pins) {
      if (p.gone) continue;
      if (Math.hypot(p.vx, p.vz) > 0.05 || p.y > 0 || p.teeter >= 0) { moving = true; break; }
    }
    if (!moving) w.quietT += dt; else w.quietT = 0;
    const sinceHit = w.firstHitT < 0 ? 99 : w.t - w.firstHitT;
    if ((w.quietT > 0.35 && sinceHit > 1.1) || w.t > C.MAX_T) w.done = true;
  }

  function run(w, seconds) {
    const n = Math.round(seconds / C.DT);
    for (let i = 0; i < n && !w.done; i++) step(w, C.DT);
    return w;
  }

  function knockedIds(w) {
    return w.pins.filter(p => p.down || p.gone).map(p => p.id);
  }

  function simulate(standing, thr, rand) {
    const w = createRoll(standing, thr, rand);
    while (!w.done) step(w, C.DT);
    return { knocked: knockedIds(w), gutter: w.ball.gutter, props: w.propHits.slice(), side: propPoints(w.propHits), w };
  }

  const api = { C, SPOTS, NEIGHBORS, PROPS, propState, propPoints, createRoll, step, run, knockedIds, simulate };
  if (false) module.exports = api;
  else root.ReinPhysics = api;
})(typeof window !== 'undefined' ? window : globalThis);

/* logic.js */
/* Scoring, frame flow and roll classification, reused from Rein Check (Dec 25). No DOM.
   Only the end-of-game titles changed. */
(function (root) {
  'use strict';

  // Pins that touch in a full rack (index 0 = pin 1 ... 9 = pin 10)
  const ADJ = [
    [1, 2], [0, 2, 3, 4], [0, 1, 4, 5], [1, 4, 6, 7], [1, 2, 3, 5, 7, 8],
    [2, 4, 8, 9], [3, 7], [3, 4, 6, 8], [4, 5, 7, 9], [5, 8],
  ];

  /* Standard ten-pin scoring. rolls = pins per ball, in order.
     Returns { frames: [{ marks: [..], total: number|null }], total } */
  function scoreGame(rolls) {
    const frames = [];
    let i = 0, run = 0;
    for (let f = 0; f < 10; f++) {
      const fr = { marks: [], total: null };
      if (f < 9) {
        const a = rolls[i];
        if (a === undefined) { frames.push(fr); continue; }
        if (a === 10) {
          fr.marks = ['X'];
          const b1 = rolls[i + 1], b2 = rolls[i + 2];
          if (b1 !== undefined && b2 !== undefined) { run += 10 + b1 + b2; fr.total = run; }
          i += 1;
        } else {
          const b = rolls[i + 1];
          fr.marks = [a === 0 ? '-' : String(a)];
          if (b !== undefined) {
            fr.marks.push(a + b === 10 ? '/' : b === 0 ? '-' : String(b));
            if (a + b === 10) {
              const c = rolls[i + 2];
              if (c !== undefined) { run += 10 + c; fr.total = run; }
            } else { run += a + b; fr.total = run; }
          }
          i += 2;
        }
      } else {
        const t = rolls.slice(i, i + 3);
        let rackLeft = 10;
        t.forEach((n, k) => {
          let m;
          if (n === 10 && rackLeft === 10) m = 'X';
          else if (n === rackLeft && k > 0 && rackLeft < 10) m = '/';
          else m = n === 0 ? '-' : String(n);
          fr.marks.push(m);
          rackLeft = rackLeft - n === 0 ? 10 : rackLeft - n;
        });
        const done = t.length === 3 || (t.length === 2 && t[0] + t[1] < 10);
        if (done) { run += t.reduce((s, n) => s + n, 0); fr.total = run; }
      }
      frames.push(fr);
    }
    const last = frames.filter(fr => fr.total !== null).pop();
    return { frames, total: last ? last.total : 0 };
  }

  function newGame() {
    return { frame: 0, rolls: [], frameRolls: Array.from({ length: 10 }, () => []),
      standing: Array(10).fill(true), over: false };
  }

  function standingCount(st) { return st.reduce((s, v) => s + (v ? 1 : 0), 0); }

  // True when the head pin is down and the pins left form 2+ separate groups.
  function isSplit(st) {
    if (st[0]) return false;
    const left = [];
    for (let i = 0; i < 10; i++) if (st[i]) left.push(i);
    if (left.length < 2) return false;
    const seen = new Set([left[0]]), q = [left[0]];
    while (q.length) {
      const p = q.pop();
      for (const n of ADJ[p]) if (st[n] && !seen.has(n)) { seen.add(n); q.push(n); }
    }
    return seen.size < left.length;
  }

  /* Apply one ball. knocked = array of pin indices that went down this ball.
     Returns what happened so the game can react. Mutates g. */
  function recordRoll(g, knocked, opts) {
    opts = opts || {};
    if (g.over) throw new Error('game over');
    const before = standingCount(g.standing);
    const fullRack = before === 10;
    knocked.forEach(i => { g.standing[i] = false; });
    const after = standingCount(g.standing);
    const n = before - after;
    const fr = g.frameRolls[g.frame];
    fr.push(n);
    g.rolls.push(n);
    const ballInFrame = fr.length;
    const frameNo = g.frame;

    let kind;
    if (fullRack && n === 10) kind = 'strike';
    else if (!fullRack && after === 0) kind = 'spare';
    else if (opts.gutter && n === 0) kind = 'gutter';
    else if (fullRack && isSplit(g.standing)) kind = 'split';
    else if (n === 0) kind = 'miss';
    else if (fullRack && n === 9) kind = 'nine';
    else if (fullRack && n <= 3) kind = 'few';
    else if (fullRack) kind = 'some';
    else kind = 'open';

    let frameEnd = false, rerack = false;
    if (g.frame < 9) {
      if (ballInFrame === 1 && n === 10) frameEnd = true;
      else if (ballInFrame === 2) frameEnd = true;
    } else {
      if (ballInFrame === 1) rerack = after === 0;
      else if (ballInFrame === 2) {
        if (fr[0] === 10 || fr[0] + fr[1] === 10) rerack = after === 0;
        else frameEnd = true;
      } else frameEnd = true;
    }
    if (rerack) g.standing = Array(10).fill(true);
    if (frameEnd) {
      g.frame += 1;
      g.standing = Array(10).fill(true);
      if (g.frame === 10) g.over = true;
    }
    return { n, kind, frameEnd, rerack, over: g.over, frame: frameNo, ball: ballInFrame,
      leave: g.standing.slice() };
  }

  const TITLES = [
    [300, 'Perfect Game. Suspiciously.'],
    [250, 'Whale of the Lanes'],
    [200, 'High Roller'],
    [150, 'Regular at the Rail'],
    [100, 'Break-Even Bowler'],
    [60, 'Busted'],
    [0, 'The House Always Wins'],
  ];
  function titleFor(score) {
    for (const [min, t] of TITLES) if (score >= min) return t;
    return TITLES[TITLES.length - 1][1];
  }

  const api = { scoreGame, newGame, recordRoll, isSplit, standingCount, titleFor, ADJ };
  if (false) module.exports = api;
  else root.ReinLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);

/* match.js */
/* Degen Park Lanes - 2 to 4 players taking turns on one device. No DOM.
   Each player bowls a whole frame, then the next player is up. Ties share the win. */
(function (root) {
  'use strict';
  const L = root.ReinLogic;

  function createMatch(players) {
    if (!Array.isArray(players) || players.length < 1 || players.length > 4) throw new Error('1 to 4 players');
    return {
      players: players.map(p => ({ slug: p.slug, name: p.name, game: L.newGame(), strikes: 0, spares: 0, gutters: 0, pts: 0, perkOn: false })),
      cur: 0, over: false, balls: 0,
    };
  }

  function current(m) { return m.players[m.cur]; }

  function total(p) { return L.scoreGame(p.game.rolls).total; }

  // Best score still reachable if every ball from here is a strike.
  function maxPossible(p) {
    const g = JSON.parse(JSON.stringify(p.game));
    let guard = 0;
    while (!g.over && guard++ < 30) L.recordRoll(g, g.standing.map((v, i) => v ? i : -1).filter(i => i >= 0));
    return L.scoreGame(g.rolls).total;
  }

  /* Apply one ball for the player who is up. Returns the roll result plus who bowls next. */
  function recordBall(m, knocked, opts) {
    if (m.over) throw new Error('match over');
    const idx = m.cur, p = m.players[idx];
    const res = L.recordRoll(p.game, knocked, opts);
    m.balls++;
    if (res.kind === 'strike') p.strikes++;
    else if (res.kind === 'spare') p.spares++;
    else if (res.kind === 'gutter') p.gutters++;
    let turnEnd = false;
    if (res.frameEnd) {
      turnEnd = true;
      if (m.players.every(q => q.game.over)) m.over = true;
      else {
        // next player in order who still has frames to bowl
        let n = idx;
        do { n = (n + 1) % m.players.length; } while (m.players[n].game.over);
        m.cur = n;
      }
    }
    return Object.assign({}, res, { player: idx, turnEnd, matchOver: m.over, next: m.over ? -1 : m.cur });
  }

  /* Players sorted by score, best first. Equal totals share a rank. */
  function standings(m) {
    const rows = m.players.map((p, i) => ({ idx: i, name: p.name, slug: p.slug, total: total(p),
      frame: Math.min(10, p.game.frame + 1), max: maxPossible(p), over: p.game.over }));
    rows.sort((a, b) => b.total - a.total || a.idx - b.idx);
    rows.forEach((r, k) => { r.rank = k > 0 && rows[k - 1].total === r.total ? rows[k - 1].rank : k + 1; });
    return rows;
  }

  function winners(m) {
    const s = standings(m);
    return s.filter(r => r.total === s[0].total);
  }

  // A player who can no longer catch the leader, even with strikes the rest of the way.
  function eliminated(m, idx) {
    const s = standings(m), me = s.find(r => r.idx === idx);
    return s.some(r => r.idx !== idx && r.total > me.max);
  }

  /* Degen perks (Dec 30): every degen has one quirk, an upside with a catch.
     Throw effects are applied by whoever rolls the ball (the phone offline, the server online), so a replay of ev.thr matches.
     Aim effects (aim, spot) only change how fast the tap markers sweep on the bowler's phone. */
  const PERKS = {
    heavy:   { name: 'Heavy Bag',     up: 'Ball rolls faster and hits harder',  catch: 'Aim arrow swings faster',        speed: 1.12, aim: 1.2 },
    hook:    { name: 'Natural Hook',  up: 'Every ball curls toward the pocket', catch: 'Rolls a little slower',          speed: 0.96, spin: 0.12 },
    steady:  { name: 'Steady Hands',  up: 'Spot slider moves slower',           catch: 'Swipes can\'t hook',             spot: 0.75, hookMul: 0 },
    magnet:  { name: 'Pin Magnet',    up: 'Pins never dodge them',              catch: 'The bench heckles them extra',   dodge: 0, heckle: 2 },
    hustler: { name: 'Side Hustler',  up: 'Sideshow hits pay double',           catch: 'Rolls a little slower',          speed: 0.95, side: 2 },
    wobble:  { name: 'Wobbly Wrist',  up: 'Aim arrow swings slower',            catch: 'Ball drifts a hair off line',    aim: 0.75, drift: 0.012 },
    sniper:  { name: 'Sniper',        up: 'Spot and aim both sweep slower',     catch: 'Pins dodge them twice as often', spot: 0.85, aim: 0.85, dodge: 0.5 },
    chaos:   { name: 'Chaos Agent',   up: 'Ball rolls faster',                  catch: 'Pins dodge them more',           speed: 1.08, dodge: 0.4 },
  };
  const PERK_ORDER = ['heavy', 'hook', 'steady', 'magnet', 'hustler', 'wobble', 'sniper', 'chaos'];
  // a fixed perk per degen (the same table on the phone and the server); an unknown slug gets one from its name
  const CAST_PERKS = { // hand-picked Dec 30 from each degen's picture
    heavy: 'kyro bender klopp spitfire alex',             // the big, the bearded, the bear, the one with the cigarette
    hook: 'kham starr bandi jessica jhonny',              // curly tail, drummer's swing, rockstar hair, curls
    steady: 'fruitblood michelle mopp ayebae',            // glasses, braces and calm faces
    magnet: 'corn cam martin hazey adam',                 // the ones everybody aims at anyway
    hustler: 'cscore cryptodiva sunny lokusjay dicey',    // laptop, crypto, a hand of cards, a phone, a gambler's hat
    wobble: 'vibe loveme brad luckylady sib',             // drink in hand, or looks like it
    sniper: 'lazerpussy ren rivermama clariza',           // laser focus, dead stares, shades
    chaos: 'esi cait runutz sin nasty',                   // unicorn onesie, rainbow hair, green hair, bleached spikes
  };
  const PERK_OF = {};
  Object.keys(CAST_PERKS).forEach(id => CAST_PERKS[id].split(' ').forEach(sl => { PERK_OF[sl] = id; }));
  function perkId(slug) {
    if (PERK_OF[slug]) return PERK_OF[slug];
    let h = 0; for (const ch of String(slug)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return PERK_ORDER[h % PERK_ORDER.length];
  }
  function perkFor(slug) { const id = perkId(slug); return Object.assign({ id }, PERKS[id]); }
  /* change a throw by the bowler's perk. rand is only used for drift, and only when the perk has drift. */
  function applyPerk(slug, thr, rand) {
    const k = perkFor(slug), t = Object.assign({}, thr);
    if (k.speed) t.speed = +(t.speed * k.speed).toFixed(4);
    if (k.spin) t.spin = Math.max(-1, Math.min(1, (t.spin || 0) + k.spin));
    if (k.hookMul !== undefined) t.hookMul = k.hookMul;
    if (k.drift) t.angle = +((t.angle || 0) + (rand() * 2 - 1) * k.drift).toFixed(5);
    if (k.dodge !== undefined) t.dodge = k.dodge;
    t.perk = k.id;
    return t;
  }

  /* Perks are bought (Jan 1 2027): a degen starts plain, earns points during the game and spends them to switch the perk on
     for the rest of that game. Strike 3, spare 2, nine 1, plus every side hustle point. */
  const POINTS = { strike: 3, spare: 2, nine: 1 }, PERK_COST = 8;
  function earn(p, kind, side) { const add = (POINTS[kind] || 0) + (side || 0); p.pts = (p.pts || 0) + add; return add; }
  function canBuy(p) { return !!p && !p.perkOn && (p.pts || 0) >= PERK_COST; }
  function buyPerk(p) { if (!canBuy(p)) return false; p.pts -= PERK_COST; p.perkOn = true; return true; }
  function perkOf(p) { return p && p.perkOn ? perkFor(p.slug) : {}; } // the effects that are actually on
  function throwFor(p, thr, rand) { return p && p.perkOn ? applyPerk(p.slug, thr, rand) : Object.assign({}, thr); }

  const api = { createMatch, current, recordBall, standings, winners, total, maxPossible, eliminated, PERKS, PERK_ORDER, perkFor, applyPerk, POINTS, PERK_COST, earn, canBuy, buyPerk, perkOf, throwFor };
  if (false) module.exports = api;
  else root.DegenMatch = api;
})(typeof window !== 'undefined' ? window : globalThis);

/* lines.js */
/* Degen Park Lanes - trash talk. {name} is the bowler who just threw.
   HECKLE lines come from an opponent who is waiting. SELF lines are the bowler's own excuse. */
(function (root) {
  'use strict';
  const HECKLE = {
    strike: ['Lucky. Somebody check the seed on that.', 'Strike? Provably suspicious.', 'Enjoy it. It\'s downhill from here, {name}.',
      'That\'s the most effort {name} has put into anything all year.', 'Fine. Nice. I hate it.', 'Somebody audit {name}. Today.'],
    gutter: ['Gutter. The only line {name} can stay on.', 'House edge on that throw: one hundred percent.',
      'The gutter thanks you for your continued support.', 'Bold. Wrong, but bold.', 'Even the bonus terms have better odds than that.',
      'That ball had a better exit plan than {name} ever did.'],
    split: ['A split. Like your bankroll.', 'Two pins, zero chance.', 'Pick one, {name}. You\'ll miss both.', 'That gap is wider than your last losing streak.'],
    few: ['That\'s not a throw, that\'s a minimum bet.', 'The pins felt nothing. Same as me watching this.', 'Min bet energy, {name}.'],
    some: ['Half a job. Very on brand.', 'Partial payout. Don\'t spend it all at once.', 'Some pins. Some dignity. Not much of either.'],
    nine: ['Nine. Close, like a pending withdrawal.', 'One pin left and it\'s staring at you, {name}.', 'That last pin is the house. It doesn\'t fold.'],
    spare: ['A spare. Congrats on breaking even.', 'Cleaned up your own mess. Growth, {name}.', 'Spare. The participation trophy of bowling.'],
    miss: ['Zero. A clean, round, perfect zero.', 'Missed everything. Impressive, in a sad way.', 'The pins are embarrassed for you, {name}.'],
    open: ['Left one up. Leaving money on the table, as usual.', 'Open frame. Open wound.', 'Close isn\'t a score, {name}.'],
  };
  const SELF = {
    strike: ['Skill. Don\'t look it up.', 'Variance finally paid me back.', 'Screenshot that. Frame it. Pin it.', 'That\'s what peak degen looks like.'],
    gutter: ['The lane is rigged.', 'That was a test throw.', 'I meant that. It\'s for content.', 'Chat, that didn\'t happen.'],
    split: ['I\'ve been in worse spots. Mostly at 3am.', 'Two pins. Easy. Probably. Maybe.'],
    few: ['Warming up. Like my wallet before payday.', 'I\'m pacing myself.'],
    some: ['Half a revenge is still revenge.', 'That counts. Mostly.'],
    nine: ['One more. Always one more.', 'That last pin owes me money.'],
    spare: ['Break even is still even.', 'Recovered. Like a real one.'],
    miss: ['Nobody saw that. Right?', 'The ball slipped. So did my will to live.'],
    open: ['Close enough. Not according to the scoreboard, but still.', 'I\'ll get it back next frame. Famous last words.'],
  };
  const HANDOFF = ['Your turn. Try not to embarrass the park.', 'Step up. The lane forgets. The group chat doesn\'t.',
    'Up next. No refunds.', 'Bowl responsibly. Or don\'t. It\'s your score.', 'The pins have been reset. Your reputation hasn\'t.',
    'Deep breath. Nobody is judging. Everybody is judging.'];
  const LEAD = ['{name} takes the lead. Somebody check the seed.', 'New leader: {name}. Enjoy the view while it lasts.'];
  const ELIM = ['{name} can\'t catch the leader now. Bowling for vibes from here.', 'Mathematically, {name} is done. Emotionally, also done.'];
  const TURKEY = ['Three strikes in a row. {name} is a turkey and we\'re all dinner.'];
  const WIN = ['Winner winner, no dinner. The snack bar closed at nine.', 'Collect your winnings: absolutely nothing. Congrats.',
    'Champion of Degen Park Lanes. Tell nobody. They won\'t care.'];
  const TIE = ['A tie. Nobody wins. Very on brand for this group.', 'Dead heat. Split the pot. There is no pot.'];

  // the pins talk back while you line up. {name} is the bowler.
  const TAUNT = ['Throw it already, {name}. My liver is failing faster than you are.', 'Aim for me. Please. I want to feel something.',
    'Your form looks like a rug pull in slow motion.', 'I have been hit by worse. Mostly by my own decisions.',
    'Everyone here bet the under on you, {name}. Even me.', 'Nice grip. Hold your money like that and you\'d still be broke.',
    'Hurry up. I have a parole hearing at five.', 'Even the house feels bad for you.', 'Every throw you make is a cry for help, {name}.',
    'You bowl like you deposit. Fast and without thinking.', 'Gutter is that way. You know the route.', 'I\'m not scared. I\'m just tired.',
    'My ex hit harder than that. Emotionally.', 'Bowl, {name}. Your kids are watching. No wait, they left.',
    'I\'ll fall over if you ask nicely. Kidding. Eat shit.', 'This lane has seen things. You are the worst of them.',
    'I\'ve been standing here since 2019. Put me out of my misery.', 'Smell that? That\'s your score.',
    'Swing harder, {name}. Your therapist needs the business.', 'If you miss me I\'m telling the group chat.'];
  const MOON = ['Kiss it, {name}.', 'Aim here. Bullseye.', 'This is the only crack you\'ll find tonight.', 'Full moon. Bad luck for you.'];
  const POKE = ['Don\'t touch me. I bruise like a bad bet.', 'Hands off, {name}. Buy a pin first.', 'Poke me again and I\'m calling my lawyer. He\'s also a pin.',
    'That\'s assault. Also, cold hands.', 'Ow. Do it again, but with the ball.'];
  const STAND = ['Still standing. Unlike your credit score.', 'Missed me. Story of your life.', 'Nice try. Wasn\'t, but nice.',
    'Still here. Still judging.', 'Not even a scratch, {name}.'];
  const DODGE = ['Nope.', 'Not today.', 'Nah.', 'I have kids.', 'Hard pass.', 'Lol no.'];
  // the sideshow: what the bench says when you hit something that isn't a pin
  const PROP = {
    collector: ['{name} flattened the debt collector. The debt is still due.', 'Took out the collector. That\'s not how repayment works, {name}.',
      'The collector is down. The briefcase is fine. Your debt is also fine. Still owed.'],
    drunk: ['{name} ran over the drunk. Didn\'t even wake up.', 'The drunk felt that. Tomorrow, probably.', 'Hit the drunk in the gutter. Honestly, same.'],
    rat: ['{name} can\'t hit pins but murders wildlife.', 'Gutter ball, but the rat didn\'t make it. Net positive.', 'Rest in peace, gutter rat. You owed nobody.'],
  };
  const PROP_POKE = {
    collector: ['Touch me again and that\'s another twenty percent.', 'I\'m working. You owe me forty bucks.', 'Interest is compounding, {name}.'],
    drunk: ['Five more minutes.', 'Am I winning?', 'Who moved the bar?', 'I\'m not drunk, I\'m bowling.'],
    rat: ['Squeak. That means pay me.', 'Squeak.', 'I live here. You\'re the pest.'],
  };

  // ---- the feelings wheel (Gloria Willcox style): core feeling -> middle ring -> outer ring ----
  // After every ball the bowler's own bubble names how they feel, picked from the wheel to fit the result.
  const WHEEL = {
    happy: { Playful: ['Aroused', 'Cheeky'], Content: ['Free', 'Joyful'], Interested: ['Curious', 'Inquisitive'], Proud: ['Successful', 'Confident'],
      Accepted: ['Respected', 'Valued'], Powerful: ['Courageous', 'Creative'], Peaceful: ['Loving', 'Thankful'], Trusting: ['Sensitive', 'Intimate'], Optimistic: ['Hopeful', 'Inspired'] },
    sad: { Lonely: ['Isolated', 'Abandoned'], Vulnerable: ['Victimized', 'Fragile'], Despair: ['Grief', 'Powerless'], Guilty: ['Ashamed', 'Remorseful'],
      Depressed: ['Inferior', 'Empty'], Hurt: ['Embarrassed', 'Disappointed'] },
    angry: { 'Let down': ['Betrayed', 'Resentful'], Humiliated: ['Disrespected', 'Ridiculed'], Bitter: ['Indignant', 'Violated'], Mad: ['Furious', 'Jealous'],
      Aggressive: ['Provoked', 'Hostile'], Frustrated: ['Infuriated', 'Annoyed'], Distant: ['Withdrawn', 'Numb'], Critical: ['Skeptical', 'Dismissive'] },
    fearful: { Scared: ['Helpless', 'Frightened'], Anxious: ['Overwhelmed', 'Worried'], Insecure: ['Inadequate', 'Inferior'], Weak: ['Worthless', 'Insignificant'],
      Rejected: ['Excluded', 'Persecuted'], Threatened: ['Nervous', 'Exposed'] },
    surprised: { Startled: ['Shocked', 'Dismayed'], Confused: ['Disillusioned', 'Perplexed'], Amazed: ['Astonished', 'Awe'], Excited: ['Eager', 'Energetic'] },
    disgusted: { Disapproving: ['Judgmental', 'Embarrassed'], Disappointed: ['Appalled', 'Revolted'], Awful: ['Nauseated', 'Detestable'], Repelled: ['Horrified', 'Hesitant'] },
    bad: { Bored: ['Indifferent', 'Apathetic'], Busy: ['Pressured', 'Rushed'], Stressed: ['Overwhelmed', 'Out of control'], Tired: ['Sleepy', 'Unfocused'] },
  };
  // [core, wheel word (middle or outer ring), what the bowler says]
  const MOOD = {
    strike: [['happy', 'Confident', 'Write that down before it wears off.'], ['happy', 'Successful', 'First time for everything.'],
      ['happy', 'Powerful', 'Somebody clip that and send it to my ex.'], ['happy', 'Cheeky', 'Skill. Don\'t look it up.'],
      ['surprised', 'Astonished', 'Mostly that it worked.'], ['surprised', 'Energetic', 'That\'s the most cardio I\'ve done all year.'],
      ['happy', 'Inspired', 'Variance finally paid me back.'], ['happy', 'Valued', 'The pins respect me now. Briefly.']],
    gutter: [['angry', 'Ridiculed', 'The gutter has a better reputation than me.'], ['angry', 'Humiliated', 'Chat, that didn\'t happen.'],
      ['sad', 'Embarrassed', 'I meant that. It\'s for content.'], ['angry', 'Betrayed', 'The lane is rigged. I can feel it.'],
      ['fearful', 'Exposed', 'Everyone saw that. Everyone.'], ['fearful', 'Worthless', 'Like my last airdrop.'],
      ['angry', 'Numb', 'I don\'t even feel the shame anymore.'], ['angry', 'Infuriated', 'That ball had one job.']],
    miss: [['sad', 'Empty', 'Same as the ten pins I didn\'t touch.'], ['fearful', 'Insignificant', 'The pins didn\'t even notice me.'],
      ['surprised', 'Disillusioned', 'I thought I was good at this.'], ['sad', 'Powerless', 'The ball slipped. So did my will to live.'],
      ['bad', 'Apathetic', 'Nobody saw that. Right?'], ['surprised', 'Dismayed', 'How do you miss ten things at once?']],
    split: [['surprised', 'Perplexed', 'Two pins, two zip codes.'], ['angry', 'Frustrated', 'That gap is wider than my losing streak.'],
      ['angry', 'Annoyed', 'Pick one, they said. I\'ll miss both.'], ['fearful', 'Overwhelmed', 'I\'ve been in worse spots. Mostly at 3am.'],
      ['angry', 'Skeptical', 'Somebody check the seed on this rack.'], ['fearful', 'Worried', 'Two pins. Easy. Probably. Maybe.']],
    few: [['fearful', 'Inadequate', 'Min bet energy.'], ['sad', 'Disappointed', 'Warming up. Like my wallet before payday.'],
      ['bad', 'Indifferent', 'I\'m pacing myself.'], ['bad', 'Unfocused', 'I was thinking about my bankroll.'],
      ['fearful', 'Insecure', 'Was that a throw or a cry for help?'], ['angry', 'Resentful', 'Those pins are laughing. I can tell.']],
    some: [['happy', 'Content', 'Half a revenge is still revenge.'], ['disgusted', 'Hesitant', 'That counts. Mostly.'],
      ['angry', 'Distant', 'I\'ll be in the snack bar.'], ['happy', 'Hopeful', 'Partial payout, full delusion.'],
      ['happy', 'Curious', 'What happens if I actually aim?'], ['sad', 'Remorseful', 'Should have bet the under on myself.']],
    nine: [['angry', 'Jealous', 'That last pin has more stability than me.'], ['angry', 'Hostile', 'That last pin owes me money.'],
      ['angry', 'Provoked', 'It\'s staring at me.'], ['surprised', 'Eager', 'One more. Always one more.'],
      ['bad', 'Pressured', 'Spare or shame. No middle.'], ['happy', 'Optimistic', 'Nine is basically ten if you squint.']],
    spare: [['happy', 'Thankful', 'Broke even. Calling it a win.'], ['happy', 'Free', 'Cleaned up my own mess. Growth.'],
      ['happy', 'Respected', 'A spare is still a paycheck.'], ['happy', 'Courageous', 'Went back for the leftovers.'],
      ['happy', 'Joyful', 'Participation trophy. I\'ll take it.'], ['happy', 'Hopeful', 'Recovered. Like a real one.']],
    open: [['angry', 'Let down', 'Close isn\'t a score, apparently.'], ['angry', 'Disrespected', 'One pin stayed up just to spite me.'],
      ['sad', 'Guilty', 'Left money on the table. As usual.'], ['sad', 'Fragile', 'Don\'t talk to me for one frame.'],
      ['bad', 'Stressed', 'I\'ll get it back next frame. Famous last words.'], ['angry', 'Dismissive', 'Pins are a social construct.'],
      ['bad', 'Tired', 'Open frame. Open wound.']],
  };
  // where a word sits on the wheel: [core, middle, outer] (outer is null for a middle-ring word)
  function wheelPath(core, word) {
    const ring = WHEEL[core] || {};
    if (ring[word]) return [core, word, null];
    for (const mid in ring) if (ring[mid].includes(word)) return [core, mid, word];
    return [core, word, null];
  }
  // each result gets a shuffled deck, so a mood line never repeats until every line for that result has come up
  const decks = {};
  function draw(kind) {
    const list = MOOD[kind] || MOOD.open;
    let d = decks[kind];
    if (!d || !d.length) {
      const last = d && d.last;
      d = list.map((_, i) => i).sort(() => Math.random() - 0.5);
      if (d.length > 1 && d[d.length - 1] === last) d.unshift(d.pop()); // no back-to-back repeat across reshuffles
      decks[kind] = d;
    }
    const i = d.pop(); d.last = i;
    return list[i];
  }
  function mood(kind) {
    const [core, word, text] = draw(kind);
    const path = wheelPath(core, word);
    return { core, word, path: path.filter(Boolean), text };
  }

  // every list is dealt like a shuffled deck, so a line never comes back until the rest of its list has been used
  const dealt = new Map();
  function pick(list) {
    if (list.length < 2) return list[0];
    let d = dealt.get(list);
    if (!d || !d.length) {
      const last = d && d.last;
      d = list.map((_, i) => i).sort(() => Math.random() - 0.5);
      if (d[d.length - 1] === last) d.unshift(d.pop());
      dealt.set(list, d);
    }
    const i = d.pop(); d.last = i; return list[i];
  }
  function fill(s, name) { return s.split('{name}').join(name); }
  const api = {
    heckle: (kind, name) => fill(pick(HECKLE[kind] || HECKLE.open), name),
    self: kind => pick(SELF[kind] || SELF.open),
    mood, wheelPath,
    handoff: () => pick(HANDOFF),
    lead: name => fill(pick(LEAD), name),
    elim: name => fill(pick(ELIM), name),
    turkey: name => fill(pick(TURKEY), name),
    win: () => pick(WIN), tie: () => pick(TIE),
    taunt: name => fill(pick(TAUNT), name), moon: name => fill(pick(MOON), name), poke: name => fill(pick(POKE), name),
    stand: name => fill(pick(STAND), name), dodge: () => pick(DODGE),
    prop: (id, name) => fill(pick(PROP[id] || PROP.rat), name),
    propPoke: (id, name) => fill(pick(PROP_POKE[id] || PROP_POKE.rat), name),
    HECKLE, SELF, TAUNT, PROP, WHEEL, MOOD,
  };
  if (false) module.exports = api;
  else root.DegenLines = api;
})(typeof window !== 'undefined' ? window : globalThis);

/* ===== Degen Park Lanes online server (Railway Function, Bun) =====
   The game modules above this line (physics, logic, match, lines) are pasted in by build-server.py.
   Env: BOT_TOKEN, WEBHOOK_SECRET, PUBLIC_URL (https://...), APP_LINK (https://t.me/<bot>/<app>),
        ALLOW_GUEST=1 (testing only), S3/AWS bucket variables, or STORE_DIR for local disk. */

const P = globalThis.ReinPhysics, L = globalThis.ReinLogic, M = globalThis.DegenMatch, T = globalThis.DegenLines;
const env = Bun.env;
const BOT = env.BOT_TOKEN || '';
const SECRET = env.WEBHOOK_SECRET || '';
const PUBLIC_URL = (env.PUBLIC_URL || '').replace(/\/$/, '');
const APP_LINK = (env.APP_LINK || '').replace(/\/$/, '');
const GUEST = env.ALLOW_GUEST === '1';
const AFK_MS = 75000;
const ROSTER_SLUGS = new Set((env.ROSTER || '').split(',').filter(Boolean));

// ---- storage: Railway bucket, or a folder when testing locally -----------------
const s3cfg = {
  accessKeyId: env.S3_ACCESS_KEY_ID || env.AWS_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY || env.AWS_SECRET_ACCESS_KEY,
  bucket: env.S3_BUCKET || env.AWS_S3_BUCKET_NAME || env.BUCKET, endpoint: env.S3_ENDPOINT || env.AWS_ENDPOINT_URL || env.ENDPOINT,
  region: env.S3_REGION || env.AWS_DEFAULT_REGION || env.REGION || 'auto', virtualHostedStyle: env.S3_VIRTUAL === '1',
};
const ADMIN = env.ADMIN_SECRET || '';
const s3 = s3cfg.accessKeyId && s3cfg.bucket ? new S3Client(s3cfg) : null;
const DIR = env.STORE_DIR || './store';
const store = {
  file: k => s3 ? s3.file(k) : Bun.file(DIR + '/' + k),
  async getJSON(k) { try { const f = store.file(k); if (!(await f.exists())) return null; return JSON.parse(await f.text()); } catch (e) { return null; } },
  async putJSON(k, v) { try { if (s3) await s3.write(k, JSON.stringify(v), { type: 'application/json' }); else await Bun.write(DIR + '/' + k, JSON.stringify(v)); } catch (e) { console.error('store', k, e.message); } },
  async bytes(k) { try { const f = store.file(k); if (!(await f.exists())) return null; return new Uint8Array(await f.arrayBuffer()); } catch (e) { return null; } },
};
const staticCache = new Map();
async function serveStatic(key, type) {
  let b = staticCache.get(key);
  if (!b) {
    const local = Bun.file('./public/' + key);   // files shipped with the repo
    b = (await local.exists()) ? new Uint8Array(await local.arrayBuffer()) : await store.bytes('public/' + key);
    if (!b) return new Response('Not found', { status: 404 }); staticCache.set(key, b);
  }
  return new Response(b, { headers: { 'content-type': type, 'cache-control': key.endsWith('.html') ? 'no-cache' : 'public, max-age=86400' } });
}

// ---- Telegram ------------------------------------------------------------------
async function tg(method, body) {
  if (!BOT) return null;
  try {
    const r = await fetch('https://api.telegram.org/bot' + BOT + '/' + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json(); if (!j.ok) console.error('tg', method, j.description); return j.result;
  } catch (e) { console.error('tg', method, e.message); return null; }
}
const escH = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function checkInitData(raw) {
  if (!raw || !BOT) return null;
  const p = new URLSearchParams(raw), hash = p.get('hash'); if (!hash) return null;
  p.delete('hash');
  const dcs = [...p.entries()].map(([k, v]) => k + '=' + v).sort().join('\n');
  const key = createHmac('sha256', 'WebAppData').update(BOT).digest();
  if (createHmac('sha256', key).update(dcs).digest('hex') !== hash) return null;
  if (Date.now() / 1000 - Number(p.get('auth_date') || 0) > 86400 * 2) return null;
  try { const u = JSON.parse(p.get('user')); return { id: String(u.id), name: u.first_name || u.username || 'Bowler' }; } catch (e) { return null; }
}
function whoIs(req) {
  const u = checkInitData(req.headers.get('x-init'));
  if (u) return u;
  const g = req.headers.get('x-guest');
  if (GUEST && g) { const [id, ...n] = g.split(':'); if (id) return { id: 'guest-' + id.slice(0, 24), name: (n.join(':') || 'Guest').slice(0, 24) }; }
  return null;
}

// ---- games ----------------------------------------------------------------------
const games = new Map();
const newId = () => randomBytes(5).toString('base64url').replace(/[-_]/g, 'x').slice(0, 6).toUpperCase();
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

async function getGame(id) {
  if (!id) return null;
  if (games.has(id)) return games.get(id);
  const g = await store.getJSON('games/' + id + '.json');
  if (g) games.set(id, g);
  return g;
}
const save = g => store.putJSON('games/' + g.id + '.json', g);
function bump(g, ev) { g.seq++; if (ev) { ev.seq = g.seq; g.events.push(ev); if (g.events.length > 40) g.events.shift(); } }

function createGame(chatId, host, chatTitle) {
  const g = { id: newId(), chatId: chatId ? String(chatId) : null, chatTitle: chatTitle || '', msgId: null, host, status: 'lobby',
    seats: [], match: null, events: [], seq: 1, turnAt: 0, created: Date.now(), next: null };
  games.set(g.id, g);
  return g;
}

function lobbyText(g) {
  const names = g.seats.map((s, i) => (i + 1) + '. ' + escH(s.name) + (s.slug ? ' as ' + escH(s.charName) : ' (picking)')).join('\n') || 'Nobody yet.';
  const st = g.status === 'lobby' ? 'Lobby open. Tap Play to join, pick your Degen Park bowler, then ' + escH(g.host.name) + ' starts it.'
    : g.status === 'playing' ? 'Game on. Tap Play to watch or take your turn.' : 'Game over.';
  return '<b>Degen Park Lanes</b> \u00b7 game ' + g.id + '\n' + st + '\n\n' + names;
}
function playUrl(g) { return APP_LINK ? APP_LINK + '?startapp=lanes_' + g.id : PUBLIC_URL + '/lanes/?g=' + g.id; }
async function postLobby(g) {
  if (!g.chatId) return;
  const kb = { inline_keyboard: [[{ text: g.status === 'over' ? 'See the scoreboard' : 'Play', url: playUrl(g) }]] };
  if (g.msgId) await tg('editMessageText', { chat_id: g.chatId, message_id: g.msgId, text: lobbyText(g), parse_mode: 'HTML', reply_markup: kb });
  else { const m = await tg('sendMessage', { chat_id: g.chatId, text: lobbyText(g), parse_mode: 'HTML', reply_markup: kb }); if (m) g.msgId = m.message_id; }
}

function startMatch(g) {
  g.seats = g.seats.filter(s => s.slug);
  g.match = M.createMatch(g.seats.map(s => ({ slug: s.slug, name: s.charName })));
  g.status = 'playing'; g.turnAt = Date.now(); g.elim = g.seats.map(() => false); g.streak = g.seats.map(() => 0);
  bump(g, { type: 'start' });
}

const rnd = (a, r) => a[Math.floor(r() * a.length)];
function leaderIdx(m) { const s = M.standings(m); return s.length > 1 && s[0].total > s[1].total ? s[0].idx : -1; }

function doThrow(g, thrIn, auto) {
  const m = g.match, me = m.cur, p = m.players[me];
  const c = (v, a, b, d) => Math.max(a, Math.min(b, Number.isFinite(+v) ? +v : d));
  const thr = { x: c(thrIn.x, -0.44, 0.44, 0), speed: c(thrIn.speed, 5.2, 10.2, 7), angle: c(thrIn.angle, -0.09, 0.09, 0), spin: c(thrIn.spin, -1, 1, 0), hookMul: 1, phase: c(thrIn.phase, 0, 0.9999, 0) };
  const seed = (Math.random() * 2 ** 31) | 0, r = mulberry(seed ^ 0x51ed);
  Object.assign(thr, M.throwFor(p, thr, r)); // degen perks: the server rolls the ball, so it applies the bowler's perk once it's bought
  const before = p.game.standing.slice();
  const leadBefore = leaderIdx(m);
  const sim = P.simulate(before, thr, mulberry(seed));
  const res = M.recordBall(m, sim.knocked, { gutter: sim.gutter });
  const sideGain = sim.side * (M.perkOf(p).side || 1);
  p.side = (p.side || 0) + sideGain;
  M.earn(p, res.kind, sideGain); // strikes, spares, nines and side hustle buy perks
  g.streak[me] = res.kind === 'strike' ? g.streak[me] + 1 : 0;
  const k = res.kind, others = m.players.map((_, i) => i).filter(i => i !== me), lines = [];
  if (auto) lines.push({ who: others.length ? rnd(others, r) : me, text: 'AFK. The house bowled for ' + p.name + '.', where: 'h' });
  else {
    const quiet = (k === 'open' || k === 'some') && r() < 0.45;
    if (others.length && !quiet) lines.push({ who: rnd(others, r), text: T.heckle(k, p.name), where: 'h' });
    if (others.length && M.perkOf(p).heckle && ['gutter', 'miss', 'few', 'split'].includes(k)) lines.push({ who: rnd(others, r), text: T.heckle(k, p.name), where: 'h' });
    const md = T.mood(k); // the bowler always says how they feel, straight off the feelings wheel
    lines.push({ who: me, text: md.text, where: 's', mood: md.path });
  }
  sim.props.forEach(id => lines.push({ who: others.length ? rnd(others, r) : me, text: T.prop(id, p.name), where: 'h' }));
  if (g.streak[me] === 3 && others.length) lines.push({ who: rnd(others, r), text: T.turkey(p.name), where: 'h' });
  if (res.turnEnd && m.players.length > 1) {
    const la = leaderIdx(m);
    if (la >= 0 && la !== leadBefore && la === me && M.total(p) > 0) lines.push({ who: rnd(others, r), text: T.lead(p.name), where: 'h' });
    m.players.forEach((q, i) => {
      if (!g.elim[i] && !res.matchOver && M.eliminated(m, i)) { g.elim[i] = true; const by = m.players.map((_, j) => j).filter(j => j !== i); lines.push({ who: rnd(by, r), text: T.elim(q.name), where: 'h' }); }
    });
  }
  g.turnAt = Date.now();
  const ev = { type: 'throw', player: me, before, thr, seed, knocked: sim.knocked, gutter: sim.gutter, props: sim.props, auto: !!auto,
    res: { kind: k, n: res.n, turnEnd: res.turnEnd, matchOver: res.matchOver, next: res.next, rerack: res.rerack, frameEnd: res.frameEnd },
    lines, match: JSON.parse(JSON.stringify(m)) };
  bump(g, ev);
  if (res.matchOver) finish(g);
  return ev;
}

async function finish(g) {
  g.status = 'over';
  await recordBowling(g);
  const st = M.standings(g.match), win = M.winners(g.match);
  if (g.chatId) {
    const lb = (await store.getJSON('lb/' + g.chatId + '.json')) || { players: {} };
    st.forEach(r => {
      const seat = g.seats[r.idx], key = seat.uid, e = lb.players[key] || { name: seat.name, games: 0, wins: 0, best: 0, strikes: 0 };
      e.name = seat.name; e.games++; e.best = Math.max(e.best, r.total); e.strikes += g.match.players[r.idx].strikes; e.side = (e.side || 0) + (g.match.players[r.idx].side || 0);
      if (g.seats.length > 1 && win.some(w => w.idx === r.idx)) e.wins++;
      lb.players[key] = e;
    });
    await store.putJSON('lb/' + g.chatId + '.json', lb);
    const rows = st.map(r => r.rank + '. ' + escH(g.seats[r.idx].name) + ' (' + escH(r.name) + ') \u2014 <b>' + r.total + '</b>').join('\n');
    const head = g.seats.length < 2 ? 'Solo game done.' : win.length > 1 ? 'Tie game. ' + escH(T.tie()) : '\ud83c\udfc6 ' + escH(g.seats[win[0].idx].name) + ' wins. ' + escH(T.win());
    await tg('sendMessage', { chat_id: g.chatId, text: '<b>Degen Park Lanes</b> \u00b7 game ' + g.id + '\n' + head + '\n\n' + rows, parse_mode: 'HTML' });
    await postLobby(g);
  }
  await save(g);
}

// a bowler who walks away gets one bowled for them
function checkAfk(g) {
  if (g.status === 'playing' && Date.now() - g.turnAt > AFK_MS) {
    doThrow(g, { x: 0, speed: 6, angle: (Math.random() - 0.5) * 0.1, spin: 0 }, true);
    save(g);
  }
}

function view(g, u, since) {
  const me = u ? g.seats.findIndex(s => s.uid === u.id) : -1;
  return { id: g.id, seq: g.seq, status: g.status, host: g.host.name, isHost: !!u && g.host.id === u.id, me,
    seats: g.seats.map(s => ({ name: s.name, slug: s.slug })), match: g.match, next: g.next, invite: (APP_LINK || PUBLIC_URL) ? playUrl(g) : null,
    afkIn: g.status === 'playing' ? Math.max(0, AFK_MS - (Date.now() - g.turnAt)) : null,
    events: since >= 0 ? g.events.filter(e => e.seq > since) : [] };
}

const json = (o, s) => Response.json(o, { status: s || 200, headers: { 'cache-control': 'no-store' } });
const err = (m, s) => json({ error: m }, s || 400);

async function api(req, path) {
  const u = whoIs(req);
  const url = new URL(req.url);
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
  if (path === '/api/lanes/new') {
    if (!u) return err('Open the game from Telegram to play.', 401);
    const n = createGame(null, u, ''); n.seats.push({ uid: u.id, name: u.name, slug: null, charName: null }); bump(n); await save(n);
    return json(view(n, u, -1));
  }
  const g = await getOrInvite(String(body.g || url.searchParams.get('g') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8));
  if (!g) return err('No such game. Start one with /bowl in your group.', 404);
  checkAfk(g);
  if (path === '/api/lanes/state') return json(view(g, u, +url.searchParams.get('since') || 0));
  if (!u) return err('Open the game from Telegram to play.', 401);
  const seat = g.seats.findIndex(s => s.uid === u.id);
  if (path === '/api/lanes/join') {
    if (g.status !== 'lobby') return err('This game already started.');
    if (seat < 0) { if (g.seats.length >= 4) return err('The lane is full (4 bowlers).'); g.seats.push({ uid: u.id, name: u.name, slug: null, charName: null }); bump(g); postLobby(g); }
  } else if (path === '/api/lanes/pick') {
    if (g.status !== 'lobby' || seat < 0) return err('Join first.');
    const slug = String(body.slug || ''), name = String(body.name || '').slice(0, 30);
    if (ROSTER_SLUGS.size && !ROSTER_SLUGS.has(slug)) return err('Unknown character.');
    if (!(await degenOpen(u, slug))) return err('That degen is locked for you. Kyro and Nasty are open, and your own unlocks as you play.');
    if (g.seats.some((s, i) => i !== seat && s.slug === slug)) return err('Someone already picked that one.');
    g.seats[seat].slug = slug; g.seats[seat].charName = name || slug; bump(g); postLobby(g);
  } else if (path === '/api/lanes/leave') {
    if (g.status === 'lobby' && seat >= 0) { g.seats.splice(seat, 1); bump(g); postLobby(g); }
  } else if (path === '/api/lanes/start') {
    if (g.host.id !== u.id) return err('Only ' + g.host.name + ' can start this game.');
    if (g.status !== 'lobby') return err('Already started.');
    if (!g.seats.some(s => s.slug)) return err('Somebody has to pick a bowler first.');
    startMatch(g); postLobby(g);
  } else if (path === '/api/lanes/throw') {
    if (g.status !== 'playing') return err('No game running.');
    if (seat !== g.match.cur) return err('Not your turn.');
    const ev = doThrow(g, body.thr || {});
    await save(g);
    return json({ event: ev, state: view(g, u, -1) });
  } else if (path === '/api/lanes/perk') {
    if (g.status !== 'playing' || seat < 0) return err('No game running.');
    if (!M.buyPerk(g.match.players[seat])) return err('Not enough points yet. It costs ' + M.PERK_COST + '.');
    bump(g);
  } else if (path === '/api/lanes/rematch') {
    if (g.status !== 'over' || seat < 0) return err('Not now.');
    if (!g.next) {
      const order = M.standings(g.match).slice().reverse().map(r => g.seats[r.idx]);
      const n = createGame(g.chatId, u, g.chatTitle); n.seats = order.map(s => ({ ...s }));
      startMatch(n); g.next = n.id; bump(g); await save(n); await postLobby(n);
    }
  } else return err('Unknown', 404);
  await save(g);
  return json(view(g, u, -1));
}

async function onUpdate(up) {
  if (up.inline_query) return onInline(up.inline_query);
  if (up.callback_query) { await onChipButton(up.callback_query); return; }
  const msg = up.message; if (!msg || !msg.text) return;
  const cmd = msg.text.trim().split(/\s+/)[0].split('@')[0].toLowerCase();
  const chat = msg.chat, user = { id: String(msg.from.id), name: msg.from.first_name || msg.from.username || 'Bowler' };
  if (cmd === '/bowl') {
    const g = createGame(chat.id, user, chat.title);
    await postLobby(g); await save(g);
  } else if (cmd === '/lanes' || cmd === '/leaderboard') {
    const lb = await store.getJSON('lb/' + chat.id + '.json');
    const rows = lb ? Object.values(lb.players).sort((a, b) => b.wins - a.wins || b.best - a.best).slice(0, 10)
      .map((e, i) => (i + 1) + '. ' + escH(e.name) + ' \u2014 ' + e.wins + ' wins, best ' + e.best + ', ' + e.strikes + ' strikes' + (e.side ? ', ' + e.side + ' side hustle' : '')) : [];
    await tg('sendMessage', { chat_id: chat.id, parse_mode: 'HTML', text: '<b>Degen Park Lanes leaderboard</b>\n' + (rows.join('\n') || 'No games yet. Type /bowl to start one.') });
  } else if (cmd === '/chips' && chat.type === 'private') {
    await chipList(chat.id, msg.from.id);
  } else if (cmd === '/start' || cmd === '/help') {
    const kb = APP_LINK ? { inline_keyboard: [[{ text: 'Open Degen Park Games', url: APP_LINK + '?startapp=hub' }]] } : undefined;
    await tg('sendMessage', { chat_id: chat.id, text: 'Degen Park Games: bowling, Downhill and Go Kart. Add me to a group and type /bowl to open a bowling lane for 1 to 4 players. /lanes shows the group leaderboard.', reply_markup: kb });
  }
}

let hooked = false;
async function ensureWebhook() {
  if (hooked || !BOT || !PUBLIC_URL || !SECRET) return; hooked = true;
  await tg('setWebhook', { url: PUBLIC_URL + '/tg/' + SECRET, allowed_updates: ['message', 'inline_query', 'callback_query'], drop_pending_updates: true });
  await tg('setMyCommands', { commands: [{ command: 'bowl', description: 'Open a bowling lane for this group' }, { command: 'lanes', description: 'Group leaderboard' }] });
}

const TYPES = { html: 'text/html; charset=utf-8', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', mp3: 'audio/mpeg', woff2: 'font/woff2', mp4: 'video/mp4', gif: 'image/gif' };
// the hub's game list; add a row here (and its files under public/) to drop in a new game
const GAMES = [
  { id: 'lanes', name: 'Degen Park Lanes', path: '/lanes/', live: true },
  { id: 'downhill', name: 'Degen Park Downhill', path: '/games/downhill/', live: true },
  { id: 'kart', name: 'Degen Park Go Kart', path: '/games/kart/', live: true },
];
// ---- Degen Park Games: Downhill and Go Kart online boards ------------------------------
// Downhill: POST /api/downhill/score {board, score, dist, rider, name, time, initData}, GET /api/downhill/top?board=
// Go Kart:  POST /api/kart/time {board, ms, driver, name, initData},                 GET /api/kart/top?board=
// One best entry per player per board, top 50 kept. Only players signed in through Telegram count
// (or anyone with ALLOW_GUEST=1, for testing in a browser).
const BOARD_KEEP = 50;
const BOARD_RX = /^[a-z0-9-]{1,40}$/;
const boardLocks = new Map();
function boardLocked(key, fn) {
  const prev = boardLocks.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  boardLocks.set(key, next.catch(() => {}));
  return next;
}
const cleanName = s => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
const cleanSlug = s => { const v = String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24); return ROSTER_SLUGS.size && !ROSTER_SLUGS.has(v) ? '' : v; };
const int = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
const BOARD_GAMES = {
  downhill: { post: 'score', better: (a, b) => a.score > b.score, sort: (a, b) => b.score - a.score || a.at - b.at,
    entry(b) { const score = int(b.score, 0, 1e8), dist = int(b.dist, 0, 1e7); if (score === null || dist === null) return null;
      return { score, dist, time: int(b.time, 0, 86400) || 0, rider: cleanSlug(b.rider) }; },
    row: e => ({ name: e.name, rider: e.rider, score: e.score, dist: e.dist, time: e.time }) },
  kart: { post: 'time', better: (a, b) => a.ms < b.ms, sort: (a, b) => a.ms - b.ms || a.at - b.at,
    entry(b) { const ms = int(b.ms, 1000, 1e9); if (ms === null) return null; return { ms, driver: cleanSlug(b.driver) }; },
    row: e => ({ name: e.name, driver: e.driver, ms: e.ms }) },
};
async function boardsApi(req, path) {
  const [, , game, op] = path.split('/');
  const G = BOARD_GAMES[game]; if (!G) return err('Unknown', 404);
  const url = new URL(req.url);
  if (op === 'top' && req.method === 'GET') {
    const board = url.searchParams.get('board') || ''; if (!BOARD_RX.test(board)) return json({ ok: false, why: 'board', rows: [] }, 400);
    const list = (await store.getJSON('boards/' + game + '/' + board + '.json')) || [];
    return json({ ok: true, rows: list.map(G.row) });
  }
  if (op === G.post && req.method === 'POST') {
    const b = await req.json().catch(() => ({}));
    const board = String(b.board || ''); if (!BOARD_RX.test(board)) return json({ ok: false, why: 'board' }, 400);
    let u = checkInitData(b.initData);
    if (!u && GUEST && cleanName(b.name)) u = { id: 'guest-' + cleanName(b.name).toLowerCase(), name: cleanName(b.name) };
    if (!u) return json({ ok: false, why: 'auth' }, 401);
    const e = G.entry(b); if (!e) return json({ ok: false, why: 'bad' }, 400);
    e.uid = u.id; e.name = cleanName(b.name) || cleanName(u.name) || 'Degen'; e.at = Date.now();
    recordBoard(game, board, u, e);
    const key = 'boards/' + game + '/' + board + '.json';
    return json(await boardLocked(key, async () => {
      const list = (await store.getJSON(key)) || [];
      const i = list.findIndex(x => x.uid === e.uid);
      if (i >= 0 && !G.better(e, list[i])) { list[i].name = e.name; await store.putJSON(key, list); return { ok: true, best: false, rank: i + 1 }; }
      if (i >= 0) list.splice(i, 1);
      list.push(e); list.sort(G.sort); list.length = Math.min(list.length, BOARD_KEEP);
      await store.putJSON(key, list);
      const rank = list.indexOf(e) + 1;
      return { ok: true, best: true, rank: rank || null };
    }));
  }
  return err('Unknown', 404);
}

// ---- Degen Park Games: inline invite cards ------------------------------------------
// Someone types @bot in any chat and picks a card. The card's button is a t.me Mini App link
// (APP_LINK?startapp=lanes_ROOM): a web_app button won't open in a group, this kind does.
// The room is only a small marker until the first person opens it; then the lane is made,
// with the person who sent the card as its host. Needs inline mode on (/setinline in BotFather).
const INVITE_DAYS = 7;
// one row per game that can be invited to. Putt-putt goes here once it's built and hosted.
const INVITES = [
  { id: 'lanes', title: 'Bowl: open a Degen Park lane', desc: '1 to 4 bowlers. Everyone who taps Join lands on the same lane.',
    thumb: '/lanes/assets/thumbs/bender.jpg', button: 'Join the lane',
    // short gameplay clips recorded from the real game (tools/clips.js); each becomes its own invite to pick from
    clips: [{ file: 'strike', title: 'Bowl: strike clip', w: 360, h: 640, s: 5 }, { file: 'gutter', title: 'Bowl: gutter clip', w: 360, h: 640, s: 5 }],
    text: (who, room) => '\ud83c\udfb3 <b>Degen Park Lanes</b>\n' + escH(who) + ' opened lane ' + room + '. Up to 4 bowlers. Tap Join, pick your degen, and ' + escH(who) + ' starts it.',
    link: room => APP_LINK ? APP_LINK + '?startapp=lanes_' + room : PUBLIC_URL + '/lanes/?g=' + room },
  // { id: 'putt', title: 'Putt: open a Degen Park course', ... link: room => APP_LINK + '?startapp=putt_' + room },
];
// the plain "open the hub" card: flyer picture plus one Play button. Typing @bot play (or nothing) offers it.
function hubInline() {
  if (!PUBLIC_URL) return null;
  const link = APP_LINK ? APP_LINK + '?startapp=hub' : PUBLIC_URL + '/';
  return { type: 'photo', id: 'hub-' + Date.now().toString(36), title: 'Open Degen Park Games', description: 'Flyer with a Play button',
    photo_url: PUBLIC_URL + '/invites/flyer-wide.jpg', thumbnail_url: PUBLIC_URL + '/invites/flyer-wide.jpg', photo_width: 1280, photo_height: 720,
    caption: '\ud83c\udfa1 <b>Degen Park Games</b>\nBowling, Downhill and Go Kart with the park\'s own degens.',
    parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Play Degen Park Games', url: link }]] } };
}
// the same gameplay clips with no lane behind them: the button opens the hub, so the card never goes stale
function hubClips() {
  if (!PUBLIC_URL) return [];
  const link = APP_LINK ? APP_LINK + '?startapp=hub' : PUBLIC_URL + '/';
  const x = INVITES.find(i => i.id === 'lanes');
  return (x && x.clips || []).map(c => ({ type: 'mpeg4_gif', id: 'show-' + c.file + '-' + Date.now().toString(36), title: 'Show the game: ' + c.file + ' clip',
    mpeg4_url: PUBLIC_URL + '/invites/' + c.file + '.mp4', mpeg4_width: c.w, mpeg4_height: c.h, mpeg4_duration: c.s,
    thumbnail_url: PUBLIC_URL + '/invites/' + c.file + '.jpg', thumbnail_mime_type: 'image/jpeg',
    caption: '\ud83c\udfb3 <b>Degen Park Games</b>\nBowling, Downhill and Go Kart with the park\'s own degens. Tap Play to pick a game.',
    parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Play Degen Park Games', url: link }]] } }));
}
async function onInline(q) {
  const who = (q.from && (q.from.first_name || q.from.username)) || 'A degen';
  const host = { id: String(q.from && q.from.id), name: who };
  const want = String(q.query || '').toLowerCase().trim();
  const rows = INVITES.filter(x => !want || x.id.startsWith(want.slice(0, 4)) || x.title.toLowerCase().includes(want));
  const results = [];
  const wantCard = /^(card|me|my)/.test(want);
  const wantHub = /^(play|hub|game|open|park)/.test(want);
  if (!want || wantHub) { const h = hubInline(); if (h) results.push(h); }
  if (!want || wantHub || /^(show|clip|gif)/.test(want)) results.push(...hubClips());
  for (const x of (wantCard || wantHub || /^(show|clip|gif)/.test(want) ? [] : rows.length ? rows : INVITES)) {
    const room = newId();
    await store.putJSON('invites/' + room + '.json', { game: x.id, host, at: Date.now() });
    const kb = { inline_keyboard: [[{ text: x.button, url: x.link(room) }]] };
    if (PUBLIC_URL && x.clips && x.clips.length) {
      // the same lane behind every clip: whichever one they send, the Join button opens this room
      for (const c of x.clips) results.push({ type: 'mpeg4_gif', id: x.id + '-' + c.file + '-' + room, title: c.title,
        mpeg4_url: PUBLIC_URL + '/invites/' + c.file + '.mp4', mpeg4_width: c.w, mpeg4_height: c.h, mpeg4_duration: c.s,
        thumbnail_url: PUBLIC_URL + '/invites/' + c.file + '.jpg', thumbnail_mime_type: 'image/jpeg',
        caption: x.text(who, room), parse_mode: 'HTML', reply_markup: kb });
    } else {
      results.push({ type: 'article', id: x.id + '-' + room, title: x.title, description: x.desc,
        thumbnail_url: PUBLIC_URL ? PUBLIC_URL + x.thumb : undefined,
        input_message_content: { message_text: x.text(who, room), parse_mode: 'HTML' }, reply_markup: kb });
    }
  }
  if (!want || wantCard) { const c = await cardInline(host.id); if (c) results.push(c); }
  await tg('answerInlineQuery', { inline_query_id: q.id, results, cache_time: 0, is_personal: true });
}
const inviteLocks = new Map();
async function getOrInvite(id) {
  const g = await getGame(id);
  if (g || !id) return g;
  if (inviteLocks.has(id)) return inviteLocks.get(id);
  const p = (async () => {
    const inv = await store.getJSON('invites/' + id + '.json');
    if (!inv || inv.game !== 'lanes' || Date.now() - inv.at > INVITE_DAYS * 86400000) return null;
    const again = await getGame(id); if (again) return again;
    const n = createGame(null, inv.host, ''); games.delete(n.id); n.id = id; games.set(id, n);
    await save(n);
    return n;
  })();
  inviteLocks.set(id, p);
  try { return await p; } finally { inviteLocks.delete(id); }
}

// ---- Degen Park Games: player cards ------------------------------------------------------
// One profile per Telegram player (players/<uid>.json), filled in as they play:
// bowling when a game ends, Downhill and Go Kart when they post a run to the online boards.
// GET  /api/card          your own card (Telegram sign-in in the x-init header)
// GET  /api/card?c=CARD   someone's card by its card code (no Telegram id in links)
// POST /api/card/degen    {slug} pick the degen on the front
// Cards evolve with Park XP: Paper, then Neon at 25, then Foil at 100. Locks: see unlocks() below.
// Inline: typing "card" after @bot offers your card as a message with a See the card button.
// Play chips only: nothing here holds or moves money.
// the degens a card can show: the 38 bowlers plus 9 cut out for the cards (same cast as the games)
const CARD_DEGENS = new Set('adam alex ayebae bandi bender brad brinny cait cam clariza clit corn cryptodiva cscore dicey esi fruitblood gemini hazey jessica jhonny kham klopp kyro lazerpussy lokusjay lori loveme luckylady martin michelle mopp nasty q remy ren rivermama runutz sammy sib sin spitfire starr sunny swan unholygod vibe'.split(' '));
// who plays which degen: DEGEN_MAP on Railway, "telegramId:slug,telegramId:slug". Kept out of the repo
// on purpose (it names real accounts). A mapped player's card starts on their own degen; they can still change it.
const DEGEN_MAP = new Map(String(env.DEGEN_MAP || '').split(',').map(x => x.trim().split(':')).filter(([i, s]) => /^\d{3,15}$/.test(i || '') && CARD_DEGENS.has(s)));
const CARD_ONLY_ART = new Set(['brinny', 'clit', 'gemini', 'lori', 'q', 'remy', 'sammy', 'swan', 'unholygod']); // art in public/cards/
const KART_TRACKS = { strip: 'Vegas Strip Loop', ravine: 'Rug Pull Ravine', graveyard: 'Graveyard Shift', pier: 'Degen Park Pier' };
// titles, first match wins. Placeholders: rename freely.
const TITLES = [
  [p => p.lanes.wins >= 25, 'Lane Landlord'],
  [p => p.lanes.strikes >= 50, 'Strike Dealer'],
  [p => p.lanes.wins >= 10, 'Lane Shark'],
  [p => p.downhill.dist >= 3000, 'Avalanche Risk'],
  [p => Object.keys(p.kart.best).length >= 4, 'Road Menace'],
  [p => p.lanes.games >= 5 && p.lanes.wins === 0, 'Professional Loser'],
  [p => p.lanes.games >= 1 && p.lanes.best < 60, 'Gutter Regular'],
  [p => p.lanes.games + p.downhill.runs + p.kart.races >= 1, 'Park Regular'],
  [() => true, 'Fresh Meat'],
];
const blankProfile = (uid, name) => ({ uid, name, cid: newId(), degen: null,
  lanes: { games: 0, wins: 0, best: 0, strikes: 0, spares: 0, bowled: {}, perks: {} },
  downhill: { runs: 0, best: 0, dist: 0 }, kart: { races: 0, best: {} }, putt: { rounds: 0, wins: 0, best: null }, at: Date.now() });
const profileLocks = new Map();
function withProfile(uid, name, fn) {
  const key = 'players/' + uid + '.json';
  const prev = profileLocks.get(key) || Promise.resolve();
  const next = prev.then(async () => {
    const p = (await store.getJSON(key)) || blankProfile(uid, name);
    if (name) p.name = name;
    const first = !p.saved, before = xpOf(p); fn(p); p.saved = true; p.at = Date.now();
    await store.putJSON(key, p);
    if (first) await store.putJSON('cards/' + p.cid + '.json', { uid });
    await noteChip(p); await noteRace(p, before);
    return p;
  });
  profileLocks.set(key, next.catch(() => {}));
  return next;
}
async function recordBowling(g) {
  try {
    const st = M.standings(g.match), win = M.winners(g.match);
    for (const r of st) {
      const seat = g.seats[r.idx], mp = g.match.players[r.idx]; if (!seat || !seat.uid) continue;
      await withProfile(seat.uid, seat.name, p => {
        const L = p.lanes; L.games++; L.best = Math.max(L.best, r.total); L.strikes += mp.strikes || 0; L.spares += mp.spares || 0;
        if (g.seats.length > 1 && win.some(w => w.idx === r.idx)) L.wins++;
        if (mp.slug) L.bowled[mp.slug] = (L.bowled[mp.slug] || 0) + 1;
        if (mp.perkOn && mp.slug) { const id = M.perkFor(mp.slug).id; L.perks[id] = (L.perks[id] || 0) + 1; }
      });
    }
  } catch (e) { console.error('card bowling', e.message); }
}
async function recordBoard(game, board, u, e) {
  try {
    await withProfile(u.id, u.name, p => {
      if (game === 'downhill') { p.downhill.runs++; p.downhill.best = Math.max(p.downhill.best, e.score); p.downhill.dist = Math.max(p.downhill.dist, e.dist); }
      if (game === 'kart' && board.startsWith('race-')) {
        const t = board.slice(5); p.kart.races++;
        if (KART_TRACKS[t] && (!p.kart.best[t] || e.ms < p.kart.best[t])) p.kart.best[t] = e.ms;
      }
    });
  } catch (err) { console.error('card board', err.message); }
}
// putt-putt feeds Park XP the same way once it joins the hub (see PARK-XP.md): one call per finished round.
// r = { strokes, par, won } where won is true only when it beat at least one other player.
async function recordPutt(u, r) {
  try {
    await withProfile(u.id, u.name, p => {
      const P = p.putt || (p.putt = { rounds: 0, wins: 0, best: null });
      P.rounds++; if (r && r.won) P.wins++;
      const d = r && Number.isFinite(r.strokes) && Number.isFinite(r.par) ? r.strokes - r.par : null;
      if (d !== null && (P.best === null || P.best === undefined || d < P.best)) P.best = d;
    });
  } catch (err) { console.error('card putt', err.message); }
}
const topKey = o => Object.keys(o || {}).sort((a, b) => o[b] - o[a])[0] || null;
// unlocks: everyone starts with Kyro and Nasty. A player's own degen (from DEGEN_MAP) unlocks at OWN_XP Park XP.
// Nobody can play as someone else's degen. Park XP: 1 per finished game, run or race, +2 per bowling win.
const STARTERS = ['kyro', 'nasty'];
const OWN_XP = 10;
// OPEN_NOW on Railway: Telegram ids whose own degen is open from the start, no XP wait (the park owner, say).
const OPEN_NOW = new Set(String(env.OPEN_NOW || '').split(',').map(x => x.trim()).filter(x => /^\d{3,15}$/.test(x)));
const xpOf = p => p.lanes.games + 2 * p.lanes.wins + p.downhill.runs + p.kart.races + ((p.putt && p.putt.rounds) || 0) + 2 * ((p.putt && p.putt.wins) || 0);
// card tiers by Park XP. Cosmetic only: a tier changes how the card looks, nothing else.
const TIERS = [{ id: 'paper', name: 'Paper', at: 0 }, { id: 'neon', name: 'Neon', at: 25 }, { id: 'foil', name: 'Foil', at: 100 }];
function tierOf(xp) {
  let i = 0; while (i + 1 < TIERS.length && xp >= TIERS[i + 1].at) i++;
  const t = TIERS[i], n = TIERS[i + 1];
  return { id: t.id, name: t.name, next: n ? { name: n.name, at: n.at } : null };
}
// chips. At 10 Park XP every player gets the official starter chip (the Degen Park Games sign with silver
// dice), the same for everyone. From 25 Park XP a player whose own degen is open can get their personal 3D chip,
// whose edge colour climbs with Park XP (standard casino colours). Nobody gets a personal chip automatically:
// the park owner (CHIP_BOSS, or OPEN_NOW if that's unset) gets a bot message with Give the chip / Not now,
// and /chips in the bot chat lists everyone still waiting. Until it's given, the card keeps the starter chip
// and says the personal one is waiting, and that degen's chip pictures stay off the web.
const STARTER_AT = 10, PERSONAL_AT = 25;
const CHIP_LEVELS = [{ id: 'green', name: 'Green', at: 25 }, { id: 'black', name: 'Black', at: 100 }, { id: 'purple', name: 'Purple', at: 500 }, { id: 'yellow', name: 'Yellow', at: 1000 }];
const CHIP_BOSS = new Set(String(env.CHIP_BOSS || env.OPEN_NOW || '').split(',').map(x => x.trim()).filter(x => /^\d{3,15}$/.test(x)));
let chipBook = null; // { ok: {uid: {slug, at}}, wait: {uid: {name, slug, at, held}}, race: [...] }, one file in the bucket
async function chips() { if (!chipBook) { const b = await store.getJSON('chips/book.json'); chipBook = { ok: (b && b.ok) || {}, wait: (b && b.wait) || {}, race: (b && b.race) || [] }; } return chipBook; }
const saveChips = () => store.putJSON('chips/book.json', chipBook);
const degenName = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
const dueChip = un => !!(un.own && un.open.includes(un.own) && un.xp >= PERSONAL_AT);
function chipOf(un, uid, book) {
  if (un.xp < STARTER_AT) return null;
  if (dueChip(un) && book && book.ok[String(uid)]) {
    let i = 0; while (i + 1 < CHIP_LEVELS.length && un.xp >= CHIP_LEVELS[i + 1].at) i++;
    const n = CHIP_LEVELS[i + 1];
    return { slug: un.own, id: CHIP_LEVELS[i].id, name: CHIP_LEVELS[i].name, next: n ? { name: n.name, at: n.at } : null };
  }
  return { slug: 'starter', id: '10', name: 'Starter', starter: true, waiting: dueChip(un), own: un.own || null, ownAt: PERSONAL_AT };
}
const chipButtons = uid => ({ inline_keyboard: [[{ text: 'Give the chip', callback_data: 'chip:y:' + uid }, { text: 'Not now', callback_data: 'chip:n:' + uid }]] });
// a player just became due a chip: put them on the waiting list and ask the park owner once
async function noteChip(p) {
  try {
    const un = unlocks(p); if (!dueChip(un)) return;
    const b = await chips(), uid = String(p.uid); if (b.ok[uid] || b.wait[uid]) return;
    b.wait[uid] = { name: p.name || 'A player', slug: un.own, at: Date.now() }; await saveChips();
    for (const boss of CHIP_BOSS) await tg('sendMessage', { chat_id: boss, parse_mode: 'HTML', reply_markup: chipButtons(uid),
      text: '<b>Chip check</b>\n' + escH(b.wait[uid].name) + ' reached ' + PERSONAL_AT + ' Park XP and is due their own 3D ' + escH(degenName(un.own)) + ' chip. Give it to them?' });
  } catch (e) { console.error('chip note', e.message); }
}
// race to 10: the first 3 players to reach 10 Park XP from now on take the last OG collector spots
// (the 1 and 5 chips). Jess, Starr and HotMamaJess already have theirs, so the park owner's own ids and the
// players mapped to OG_SLUGS don't count. This only keeps the list and tells the park owner; no chip is given here.
const RACE_AT = 10, RACE_SPOTS = 3, OG_SLUGS = new Set(String(env.OG_SLUGS || 'dicey,starr').split(',').map(x => x.trim()));
async function noteRace(p, before) {
  try {
    const xp = xpOf(p), uid = String(p.uid); if (before >= RACE_AT || xp < RACE_AT) return;
    if (CHIP_BOSS.has(uid) || OG_SLUGS.has(DEGEN_MAP.get(uid)) || /^guest-/.test(uid)) return;
    const b = await chips(); b.race = b.race || [];
    if (b.race.length >= RACE_SPOTS || b.race.some(r => r.uid === uid)) return;
    b.race.push({ uid, name: p.name || 'A player', at: Date.now() }); await saveChips();
    const n = b.race.length;
    for (const boss of CHIP_BOSS) await tg('sendMessage', { chat_id: boss, parse_mode: 'HTML',
      text: '<b>Race to 10</b>\n' + escH(p.name || 'A player') + ' just reached 10 Park XP and takes OG spot ' + n + ' of ' + RACE_SPOTS + '.' + (n === RACE_SPOTS ? ' That fills all three.' : '') });
  } catch (e) { console.error('race', e.message); }
}
// the Give the chip / Not now buttons, pressed by the park owner
async function onChipButton(q) {
  const m = /^chip:([yn]):(\d{3,15})$/.exec(q.data || ''); if (!m) return false;
  if (!CHIP_BOSS.has(String(q.from && q.from.id))) { await tg('answerCallbackQuery', { callback_query_id: q.id, text: 'Only the park owner can give chips.' }); return true; }
  const b = await chips(), uid = m[2], w = b.wait[uid] || (b.ok[uid] && { name: b.ok[uid].name, slug: b.ok[uid].slug });
  let text;
  if (!w) text = 'That player isn\'t waiting on a chip any more.';
  else if (m[1] === 'y') { b.ok[uid] = { name: w.name, slug: w.slug, at: Date.now() }; delete b.wait[uid]; await saveChips(); text = 'Chip given: ' + escH(w.name) + ' now has the ' + escH(degenName(w.slug)) + ' chip on their card.'; }
  else { if (b.wait[uid]) { b.wait[uid].held = true; await saveChips(); } text = 'Held: ' + escH(w.name) + '\'s ' + escH(degenName(w.slug)) + ' chip waits. Type /chips when you want to give it.'; }
  await tg('answerCallbackQuery', { callback_query_id: q.id });
  if (q.message) await tg('editMessageText', { chat_id: q.message.chat.id, message_id: q.message.message_id, text, parse_mode: 'HTML' });
  return true;
}
// /chips in the bot chat, park owner only: everyone waiting, one button each
async function chipList(chatId, fromId) {
  if (!CHIP_BOSS.has(String(fromId))) return false;
  const b = await chips(), rows = Object.entries(b.wait).sort((x, y) => x[1].at - y[1].at).slice(0, 20);
  const race = (b.race || []).map((r, i) => (i + 1) + '. ' + escH(r.name)).join('\n');
  const raceText = '<b>Race to 10 (OG spots)</b>\n' + (race || 'Nobody yet.') + ((b.race || []).length < RACE_SPOTS ? '\n' + (RACE_SPOTS - (b.race || []).length) + ' spot(s) open.' : '');
  if (!rows.length) { await tg('sendMessage', { chat_id: chatId, parse_mode: 'HTML', text: 'No chips waiting. You get a message here when someone reaches ' + PERSONAL_AT + ' Park XP with their own degen.\n\n' + raceText }); return true; }
  await tg('sendMessage', { chat_id: chatId, parse_mode: 'HTML', text: '<b>Chips waiting on you</b>\n' + rows.map(([, w], i) => (i + 1) + '. ' + escH(w.name) + ' \u00b7 ' + escH(degenName(w.slug))).join('\n') + '\n\n' + raceText,
    reply_markup: { inline_keyboard: rows.map(([uid, w], i) => [{ text: (i + 1) + '. Give ' + w.name.slice(0, 20) + ' the chip', callback_data: 'chip:y:' + uid }]) } });
  return true;
}
// chip pictures: /chips/<degen>-<level>.webp, served only for degens whose player was given the chip
async function chipFile(path) {
  if (path === '/chips/starter-10.webp') { const f = Bun.file('./chipart/starter-10.webp'); return (await f.exists()) ? new Response(f, { headers: { 'content-type': 'image/webp', 'cache-control': 'public, max-age=86400' } }) : new Response('Not found', { status: 404 }); }
  const m = /^\/chips\/([a-z0-9]+)-(red|green|black|purple|yellow)(-3d)?\.webp$/.exec(path); if (!m) return null;
  const b = await chips(); if (!Object.values(b.ok).some(o => o.slug === m[1])) return new Response('Not found', { status: 404 });
  const f = Bun.file('./chipart/' + m[1] + '-' + m[2] + (m[3] || '') + '.webp');
  return (await f.exists()) ? new Response(f, { headers: { 'content-type': 'image/webp', 'cache-control': 'public, max-age=86400' } }) : new Response('Not found', { status: 404 });
}
// used by the bowling lobby: can this player bowl as this degen?
async function degenOpen(u, slug) {
  if (!u || !u.id) return STARTERS.includes(slug);
  const p = (await store.getJSON('players/' + u.id + '.json')) || blankProfile(u.id, u.name);
  return unlocks(p).open.includes(slug);
}
function unlocks(p) {
  const own = DEGEN_MAP.get(String(p.uid)) || null, xp = xpOf(p);
  const open = STARTERS.slice(); if (own && (xp >= OWN_XP || OPEN_NOW.has(String(p.uid))) && !open.includes(own)) open.push(own);
  return { own, xp, open };
}
function cardView(p, mine, book) {
  const un = unlocks(p), chip = chipOf(un, p.uid, book);
  const degen = p.degen && un.open.includes(p.degen) ? p.degen : (un.own && un.open.includes(un.own) ? un.own : 'kyro');
  const perkId = topKey(p.lanes.perks), perk = perkId ? M.PERKS[perkId] : null;
  return { name: p.name, degen, title: TITLES.find(([t]) => t(p))[1],
    lanes: { games: p.lanes.games, wins: p.lanes.wins, best: p.lanes.best, strikes: p.lanes.strikes },
    downhill: { runs: p.downhill.runs, best: p.downhill.best, dist: p.downhill.dist },
    kart: { races: p.kart.races, best: Object.keys(p.kart.best).map(t => ({ track: KART_TRACKS[t], ms: p.kart.best[t] })) },
    perk: perk ? { name: perk.name, up: perk.up, catch: perk.catch, times: p.lanes.perks[perkId] } : null,
    card: p.cid, mine: !!mine, xp: un.xp, tier: tierOf(un.xp), chip: chip && chip.starter && !mine ? Object.assign({}, chip, { waiting: false, own: null }) : chip,
    unlock: mine ? { open: un.open, own: un.own, ownAt: OWN_XP } : undefined };
}
async function cardsApi(req, path) {
  const url = new URL(req.url);
  if (path === '/api/card' && req.method === 'GET') {
    const c = (url.searchParams.get('c') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (c) {
      const ref = await store.getJSON('cards/' + c + '.json'); const p = ref && await store.getJSON('players/' + ref.uid + '.json');
      if (!p) return json({ ok: false, why: 'none' }, 404);
      const u = whoIs(req); return json({ ok: true, card: cardView(p, u && u.id === p.uid, await chips()) });
    }
    const u = whoIs(req); if (!u) return json({ ok: false, why: 'auth' }, 401);
    const p = (await store.getJSON('players/' + u.id + '.json')) || blankProfile(u.id, u.name);
    p.name = u.name; await noteChip(p);
    return json({ ok: true, card: cardView(p, true, await chips()), fresh: !p.saved });
  }
  if (path === '/api/card/degen' && req.method === 'POST') {
    const u = whoIs(req); if (!u) return json({ ok: false, why: 'auth' }, 401);
    const b = await req.json().catch(() => ({})); const slug = String(b.slug || '');
    if (!CARD_DEGENS.has(slug)) return json({ ok: false, why: 'slug' }, 400);
    const cur = (await store.getJSON('players/' + u.id + '.json')) || blankProfile(u.id, u.name);
    if (!unlocks(cur).open.includes(slug)) return json({ ok: false, why: 'locked' }, 403);
    const p = await withProfile(u.id, u.name, q => { q.degen = slug; });
    return json({ ok: true, card: cardView(p, true, await chips()) });
  }
  return err('Unknown', 404);
}
const fmtMs = ms => { const s = ms / 1000, m = Math.floor(s / 60); return m + ':' + (s - m * 60).toFixed(2).padStart(5, '0'); };
async function cardInline(uid) {
  const p = await store.getJSON('players/' + uid + '.json'); if (!p || !p.saved) return null;
  const v = cardView(p), k = v.kart.best.sort((a, b) => a.ms - b.ms)[0];
  const lines = ['\ud83e\udeaa <b>' + escH(v.name) + '</b> \u00b7 ' + escH(v.title) + ' \u00b7 ' + v.tier.name + ' card',
    'Lanes: ' + v.lanes.wins + ' wins, best ' + v.lanes.best + ', ' + v.lanes.strikes + ' strikes',
    'Downhill: best ' + v.downhill.best + ', ' + v.downhill.dist + ' m',
    'Go Kart: ' + (k ? fmtMs(k.ms) + ' on ' + escH(k.track) : 'no races yet')];
  const link = APP_LINK ? APP_LINK + '?startapp=card_' + v.card : PUBLIC_URL + '/?card=' + v.card;
  return { type: 'article', id: 'card-' + v.card + '-' + Date.now().toString(36), title: 'Show my player card', description: v.tier.name + ' card \u00b7 ' + v.title + ' \u00b7 ' + v.lanes.wins + ' bowling wins',
    thumbnail_url: PUBLIC_URL ? PUBLIC_URL + (CARD_ONLY_ART.has(v.degen) ? '/cards/thumbs/' : '/lanes/assets/thumbs/') + v.degen + '.jpg' : undefined,
    input_message_content: { message_text: lines.join('\n'), parse_mode: 'HTML' },
    reply_markup: { inline_keyboard: [[{ text: 'See the card', url: link }]] } };
}

Bun.serve({
  port: Number(env.PORT || 3000),
  async fetch(req) {
    const url = new URL(req.url), path = url.pathname;
    try {
      ensureWebhook();
      if (path === '/health') return new Response('ok');
      // file updates for the hub: PUT /admin/put/<key> with the admin secret
      if (ADMIN && path.startsWith('/admin/') && req.headers.get('x-admin') === ADMIN) {
        if (path === '/admin/flush') { staticCache.clear(); return new Response('flushed'); }
        const key = decodeURIComponent(path.slice('/admin/put/'.length));
        if (req.method !== 'PUT' || !/^(public|server)\/[a-z0-9][a-z0-9._/-]*$/.test(key) || key.includes('..')) return err('bad key');
        const data = new Uint8Array(await req.arrayBuffer());
        if (s3) await s3.write(key, data); else await Bun.write(DIR + '/' + key, data);
        staticCache.delete(key.slice(7));
        return json({ ok: true, key, bytes: data.length });
      }
      if (SECRET && path === '/tg/' + SECRET && req.method === 'POST') { await onUpdate(await req.json()); return new Response('ok'); }
      if (path === '/api/telegram/auth' && req.method === 'POST') {
        const b = await req.json().catch(() => ({})), u = checkInitData(b.initData);
        return u ? json({ user: { id: u.id, first_name: u.name } }) : err('Not signed in', 401);
      }
      if (path === '/api/games') return json({ games: GAMES });
      if (path.startsWith('/api/lanes/')) return await api(req, path);
      if (path.startsWith('/chips/')) return (await chipFile(path)) || new Response('Not found', { status: 404 });
      if (path.startsWith('/api/downhill/') || path.startsWith('/api/kart/')) return await boardsApi(req, path);
      if (path === '/api/card' || path.startsWith('/api/card/')) return await cardsApi(req, path);
      let key = path.replace(/^\/+/, '');
      if (key === '' || key.endsWith('/')) key += 'index.html';
      if (key === 'lanes') return Response.redirect('/lanes/' + url.search, 302);
      const ext = (key.match(/\.([a-z0-9]+)$/) || [])[1];
      if (!/^[a-z0-9][a-z0-9._/-]*$/.test(key) || key.includes('..') || !TYPES[ext]) return new Response('Not found', { status: 404 });
      return await serveStatic(key, TYPES[ext]);
    } catch (e) { console.error(e); return err('Server error', 500); }
  },
});
console.log('Degen Park Lanes listening', env.PORT || 3000, s3 ? 'bucket' : 'disk', GUEST ? 'GUEST ON' : '');