/* store.js - the save file: chips, what you own, dares, challenges and the local leaderboard.
   Pure logic around a storage object (localStorage in the page, a fake in the tests). */
(function (root) {
  'use strict';
  const D = (typeof module !== 'undefined' && module.exports) ? require('./data.js') : root.DPDData;
  const KEY = 'dpd.save.v1';

  function today(d) { // local date, YYYY-MM-DD
    d = d || new Date();
    const m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }

  function fresh() {
    return {
      v: 1, chips: 0, totalChips: 0, runs: 0, bestScore: 0, bestDist: 0,
      rider: 'kham', board: 'cardboard', trail: 'none', biome: 'snow',
      owned: { riders: D.RIDERS.filter(r => r.price === 0).map(r => r.slug), boards: ['cardboard'], trails: ['none'] },
      upgrades: { magnet: 0, suit: 0, double: 0, charm: 0 },
      stock: { charm: 0, headstart: 0, insurance: 0 },
      armed: { charm: false, headstart: false, insurance: false },
      dares: { open: ['d0', 'd1', 'd2'], next: 3, done: 0, level: 1 },
      challenges: {},           // id -> { cleared: bool, best: number }
      top: [],                  // local leaderboard: { name, rider, score, dist, at }
      daily: {},                // date -> [{ name, rider, score, dist, at }]
      name: '', muted: false, lowfx: false,
    };
  }

  class Store {
    constructor(storage) {
      this.storage = storage || null;
      this.s = fresh();
      this.load();
    }
    load() {
      try {
        const raw = this.storage && this.storage.getItem(KEY);
        if (raw) {
          const got = JSON.parse(raw);
          const base = fresh();
          // merge so new fields appear on old saves
          this.s = Object.assign(base, got, {
            owned: Object.assign(base.owned, got.owned), upgrades: Object.assign(base.upgrades, got.upgrades),
            stock: Object.assign(base.stock, got.stock), armed: Object.assign(base.armed, got.armed),
            dares: Object.assign(base.dares, got.dares),
          });
        }
      } catch (e) { /* private mode or a broken save: play on with a fresh one */ }
    }
    save() { try { this.storage && this.storage.setItem(KEY, JSON.stringify(this.s)); } catch (e) { } }

    // ---------- shop ----------
    rider(slug) { return D.RIDERS.find(r => r.slug === (slug || this.s.rider)) || D.RIDERS[0]; }
    owns(kind, id) { return this.s.owned[kind].includes(id); }
    spend(n) { if (this.s.chips < n) return false; this.s.chips -= n; return true; }
    buy(kind, id) {
      // kind: riders | boards | trails | upgrade | consumable
      if (kind === 'upgrade') {
        const u = D.UPGRADES.find(x => x.id === id); const lvl = this.s.upgrades[id];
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
      const list = kind === 'riders' ? D.RIDERS : kind === 'boards' ? D.BOARDS : D.TRAILS;
      const key = kind === 'riders' ? 'slug' : 'id';
      const item = list.find(x => x[key] === id);
      if (!item) return { ok: false, why: 'missing' };
      if (this.owns(kind, id)) return { ok: false, why: 'owned' };
      if (!this.spend(item.price)) return { ok: false, why: 'chips' };
      this.s.owned[kind].push(id); this.equip(kind, id); this.save(); return { ok: true };
    }
    equip(kind, id) {
      if (!this.owns(kind, id)) return false;
      if (kind === 'riders') this.s.rider = id; else if (kind === 'boards') this.s.board = id; else this.s.trail = id;
      this.save(); return true;
    }

    // ---------- starting a run ----------
    // returns the options for new Run(); spends any armed consumables
    runOptions(mode, rng) {
      const s = this.s;
      const rider = this.rider();
      let perkId = rider.perk;
      if (perkId === 'chaos') { const ids = Object.keys(D.PERKS).filter(k => k !== 'chaos'); perkId = ids[Math.floor((rng || Math.random)() * ids.length)]; }
      const stats = Object.assign({}, D.PERKS[perkId].stats);
      const loadout = {};
      for (const k of ['charm', 'headstart', 'insurance']) if (s.armed[k] && s.stock[k] > 0) { loadout[k] = true; s.stock[k]--; if (!s.stock[k]) s.armed[k] = false; }
      let rules = { charmWeight: 1 + 0.2 * s.upgrades.charm }, seed, biome = s.biome, label = 'Free ride';
      if (mode && mode.type === 'challenge') {
        const c = D.CHALLENGES.find(x => x.id === mode.id);
        rules = Object.assign(rules, c.rules); biome = c.biome; label = c.name;
        seed = Math.floor((rng || Math.random)() * 2 ** 31);
      } else if (mode && mode.type === 'daily') {
        const d = this.daily(mode.date);
        rules = Object.assign(rules, d.twist.rules); biome = d.biome; seed = d.seed; label = 'Daily: ' + d.twist.name;
      } else seed = Math.floor((rng || Math.random)() * 2 ** 31);
      this.save();
      return { seed, biome, rules, stats, upgrades: Object.assign({}, s.upgrades), loadout, perk: perkId, label, mode: mode || { type: 'free' } };
    }
    daily(date) {
      date = date || today();
      const W = (typeof module !== 'undefined' && module.exports) ? require('./world.js') : root.DPDWorld;
      const h = W.hashString('dpd-daily-' + date);
      const twist = D.DAILY_TWISTS[h % D.DAILY_TWISTS.length];
      return { date, seed: h, twist, biome: (h >>> 8) % 2 ? 'snow' : 'sand' };
    }

    // ---------- after a run ----------
    finish(summary, mode, riderName) {
      const s = this.s, out = { dares: [], levelUp: false, challenge: null, best: false, rank: 0, dailyRank: 0, earned: summary.chips };
      s.runs++;
      s.chips += summary.chips; s.totalChips += summary.chips;
      if (summary.score > s.bestScore) { s.bestScore = summary.score; out.best = true; }
      s.bestDist = Math.max(s.bestDist, summary.dist);
      // dares
      for (const id of s.dares.open.slice()) {
        const d = D.DARES.find(x => x.id === id);
        if (d && (summary[d.kind] || 0) >= d.n) {
          out.dares.push(d); s.chips += d.reward; out.earned += d.reward;
          s.dares.open.splice(s.dares.open.indexOf(id), 1);
          s.dares.done++;
          if (s.dares.next < D.DARES.length) s.dares.open.push(D.DARES[s.dares.next++].id);
        }
      }
      if (out.dares.length && s.dares.done >= s.dares.level * 3) { s.dares.level++; out.levelUp = true; s.chips += 100; out.earned += 100; }
      // challenges
      if (mode && mode.type === 'challenge') {
        const c = D.CHALLENGES.find(x => x.id === mode.id);
        const rec = s.challenges[c.id] || { cleared: false, best: 0 };
        const val = summary[c.goal[0]] || 0;
        rec.best = Math.max(rec.best, val);
        const hit = val >= c.goal[1];
        if (hit && !rec.cleared) { rec.cleared = true; s.chips += c.prize; out.earned += c.prize; out.challenge = { c, firstClear: true }; }
        else out.challenge = { c, firstClear: false, hit, val };
        s.challenges[c.id] = rec;
      }
      // leaderboards
      const entry = { name: s.name || riderName, rider: s.rider, score: summary.score, dist: summary.dist, at: Date.now() };
      if (mode && mode.type === 'daily') {
        const list = s.daily[mode.date] = (s.daily[mode.date] || []);
        list.push(entry); list.sort((a, b) => b.score - a.score); list.length = Math.min(list.length, 10);
        out.dailyRank = list.indexOf(entry) + 1;
        // keep only the last week of daily boards
        const keys = Object.keys(s.daily).sort(); while (keys.length > 7) delete s.daily[keys.shift()];
      } else if (!mode || mode.type === 'free') {
        s.top.push(entry); s.top.sort((a, b) => b.score - a.score); s.top.length = Math.min(s.top.length, 10);
        out.rank = s.top.indexOf(entry) + 1;
      }
      this.save();
      return out;
    }
    dareProgress() { return this.s.dares.open.map(id => D.DARES.find(d => d.id === id)).filter(Boolean); }
  }

  const api = { Store, KEY, today, fresh };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DPDStore = api;
})(typeof window !== 'undefined' ? window : globalThis);
