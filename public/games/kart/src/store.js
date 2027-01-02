/* store.js - the save file: chips, what you own, upgrades, cup trophies, local leaderboards and the daily challenge.
   Pure logic around a storage object (localStorage in the page, a fake in the tests). */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const D = isNode ? require('./data.js') : root.DPKData;
  const T = isNode ? require('./tracks.js') : root.DPKTracks;
  const KEY = 'dpk.save.v1';

  function today(d) { d = d || new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  // Today's challenge: same track, twist and seed for everyone on the same date.
  function daily(date) {
    date = date || today();
    const h = hashStr('dpk-' + date);
    return { date, seed: h || 1, track: T.DEFS[h % T.DEFS.length].id, twist: D.DAILY_TWISTS[(h >>> 8) % D.DAILY_TWISTS.length], classId: 'dollar' };
  }

  function fresh() {
    return {
      v: 1, chips: 150, earned: 0, races: 0, wins: 0,
      driver: 'kham', kart: 'box', paint: 'stock', exhaust: 'none', classId: 'penny',
      owned: { drivers: D.DRIVERS.filter(r => r.price === 0).map(r => r.slug), karts: ['box'], paints: ['stock'], exhausts: ['none'] },
      upgrades: { engine: 0, tires: 0, turbo: 0, luck: 0 },
      stock: { headstart: 0, pocket: 0, armor: 0 },
      armed: { headstart: false, pocket: false, armor: false },
      trophies: {},          // classId -> 'gold' | 'silver' | 'bronze' (best ever)
      records: {},           // trackId -> { race: seconds, lap: seconds, top: [{ name, driver, time, at, mode }] }
      battle: { wins: 0, played: 0, top: [] },
      daily: {},             // date -> { best: { place, time, driver }, paid: bool }
      name: '', muted: false, lowfx: false, seenHelp: false,
    };
  }

  class Store {
    constructor(storage) { this.storage = storage || null; this.s = fresh(); this.load(); }
    load() {
      try {
        const raw = this.storage && this.storage.getItem(KEY);
        if (!raw) return;
        const got = JSON.parse(raw), base = fresh();
        this.s = Object.assign(base, got, {
          owned: Object.assign(base.owned, got.owned), upgrades: Object.assign(base.upgrades, got.upgrades),
          stock: Object.assign(base.stock, got.stock), armed: Object.assign(base.armed, got.armed), battle: Object.assign(base.battle, got.battle),
        });
      } catch (e) { /* private mode or a broken save: play on with a fresh one */ }
    }
    save() { try { this.storage && this.storage.setItem(KEY, JSON.stringify(this.s)); } catch (e) { } }

    list(kind) { return kind === 'drivers' ? D.DRIVERS : kind === 'karts' ? D.KARTS : kind === 'paints' ? D.PAINTS : D.EXHAUSTS; }
    keyOf(kind) { return kind === 'drivers' ? 'slug' : 'id'; }
    slot(kind) { return kind === 'drivers' ? 'driver' : kind === 'karts' ? 'kart' : kind === 'paints' ? 'paint' : 'exhaust'; }
    owns(kind, id) { return this.s.owned[kind].includes(id); }
    spend(n) { if (this.s.chips < n) return false; this.s.chips -= n; return true; }
    buy(kind, id) {
      if (kind === 'upgrade') {
        const u = D.UPGRADES.find(x => x.id === id), lvl = this.s.upgrades[id];
        if (!u || lvl >= u.prices.length) return { ok: false, why: 'maxed' };
        if (!this.spend(u.prices[lvl])) return { ok: false, why: 'chips' };
        this.s.upgrades[id] = lvl + 1; this.save(); return { ok: true };
      }
      if (kind === 'consumable') {
        const c = D.CONSUMABLES.find(x => x.id === id);
        if (!c) return { ok: false, why: 'missing' };
        if (!this.spend(c.price)) return { ok: false, why: 'chips' };
        this.s.stock[id]++; this.s.armed[id] = true; this.save(); return { ok: true };
      }
      const item = this.list(kind).find(x => x[this.keyOf(kind)] === id);
      if (!item) return { ok: false, why: 'missing' };
      if (this.owns(kind, id)) return { ok: false, why: 'owned' };
      if (!this.spend(item.price)) return { ok: false, why: 'chips' };
      this.s.owned[kind].push(id); this.equip(kind, id); this.save(); return { ok: true };
    }
    equip(kind, id) { if (!this.owns(kind, id)) return false; this.s[this.slot(kind)] = id; this.save(); return true; }
    arm(id, on) { if (on && this.s.stock[id] <= 0) return false; this.s.armed[id] = !!on; this.save(); return true; }

    // what the player brings to the grid; armed items are used up here
    playerSpec(useItems) {
      const s = this.s, spec = { slug: s.driver, kart: s.kart, paint: s.paint, exhaust: s.exhaust, upgrades: { ...s.upgrades } };
      if (useItems) for (const id of ['headstart', 'pocket', 'armor']) {
        if (s.armed[id] && s.stock[id] > 0) { spec[id] = true; s.stock[id]--; if (s.stock[id] <= 0) s.armed[id] = false; }
      }
      this.save();
      return spec;
    }

    // ---------- results ----------
    earn(n) { n = Math.max(0, Math.round(n)); this.s.chips += n; this.s.earned += n; this.save(); return n; }
    // chips for one race: place prize times the stakes, plus chips grabbed on the road
    racePay(place, chipsGrabbed, classId, chipMult) {
      const c = D.CLASSES.find(x => x.id === classId) || D.CLASSES[0];
      return Math.round((D.PRIZE[place - 1] || 5) * c.prize + chipsGrabbed * 2 * (chipMult || 1));
    }
    record(trackId, time, lap, mode, driver) {
      const r = this.s.records[trackId] || (this.s.records[trackId] = { race: 0, lap: 0, top: [] });
      let newRace = false, newLap = false;
      if (time && (!r.race || time < r.race)) { r.race = time; newRace = true; }
      if (lap && (!r.lap || lap < r.lap)) { r.lap = lap; newLap = true; }
      if (time) {
        r.top.push({ name: this.s.name || 'You', driver, time: Math.round(time * 100) / 100, mode, at: today() });
        r.top.sort((a, b) => a.time - b.time); r.top = r.top.slice(0, 10);
      }
      this.save();
      return { newRace, newLap };
    }
    cupDone(classId, place) {
      const medal = place === 1 ? 'gold' : place === 2 ? 'silver' : place === 3 ? 'bronze' : null;
      const rank = { gold: 3, silver: 2, bronze: 1 };
      const had = this.s.trophies[classId];
      if (medal && (!had || rank[medal] > rank[had])) this.s.trophies[classId] = medal;
      if (place === 1) this.s.wins++;
      this.save(); return medal;
    }
    battleDone(place, driver, stacks, hits) {
      const b = this.s.battle; b.played++; if (place === 1) b.wins++;
      b.top.push({ name: this.s.name || 'You', driver, place, stacks, hits, at: today() });
      b.top.sort((a, c) => (a.place - c.place) || (c.hits - a.hits)); b.top = b.top.slice(0, 10);
      this.save();
    }
    dailyDone(date, place, time, driver) {
      const d = this.s.daily[date] || (this.s.daily[date] = { best: null, paid: false, tries: 0 });
      d.tries++;
      const better = !d.best || place < d.best.place || (place === d.best.place && time < d.best.time);
      if (better) d.best = { place, time: Math.round(time * 100) / 100, driver };
      let pay = 0;
      if (!d.paid) { d.paid = true; pay = 150 + (place === 1 ? 150 : place <= 3 ? 75 : 0); this.earn(pay); }
      // keep the last 30 days only
      const keys = Object.keys(this.s.daily).sort(); while (keys.length > 30) delete this.s.daily[keys.shift()];
      this.save();
      return { better, pay };
    }
    setName(n) { this.s.name = String(n || '').replace(/[<>]/g, '').slice(0, 16).trim(); this.save(); }
  }

  const api = { Store, today, daily, hashStr, KEY };
  if (isNode) module.exports = api; else root.DPKStore = api;
})(typeof window !== 'undefined' ? window : globalThis);
