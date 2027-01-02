/* locks.js - Degen Park degen locks inside the games (bowling, Downhill, Go Kart).
   Same rule as the player card: everyone can play Kyro and Nasty. Your own degen opens at 10 Park XP.
   Nobody plays someone else's degen. Degens you have open are free in every game; locked ones can't be bought.
   Each game copy loads this file with one script tag, so the games themselves stay untouched:
   - bowling: in <head>, before the game script. Bowler 1 (you) and your online seat follow your locks.
     Extra bowlers on the same phone are guests and can borrow any degen for that game.
   - Downhill and Go Kart: after store.js, before game.js. It swaps in a store that knows the locks.
   Hosted (window.DPG_API set): reads your card from the server with your Telegram sign-in.
   Outside Telegram on the hosted site: Kyro and Nasty only. Preview page (no server): the sample card,
   where Bender is "your" degen at 7 of 10 XP. Play chips only: nothing here holds or moves money. */
(function () {
  'use strict';
  var STARTERS = ['kyro', 'nasty'];
  var API = window.DPG_API || '';
  var tg = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData ? window.Telegram.WebApp : null;
  var KEY = 'dpg_locks';
  var SAMPLE = { open: STARTERS.slice(), own: 'bender', ownAt: 10, xp: 7, sample: true };
  var GUEST = { open: STARTERS.slice(), own: null, ownAt: 10, xp: 0, guest: true };

  function read() {
    if (!API) return SAMPLE;
    if (!tg) return GUEST;
    try { var c = JSON.parse(localStorage.getItem(KEY) || 'null'); if (c && c.open && c.open.length) return c; } catch (e) {}
    return GUEST;
  }
  var L = read();
  var listeners = [];
  function isOpen(slug) { return L.open.indexOf(slug) >= 0; }
  function label(slug) { return L.own === slug && !isOpen(slug) ? 'Yours \u00b7 ' + L.xp + '/' + L.ownAt + ' XP' : 'Locked'; }
  function set(next) {
    L = next;
    try { if (!next.sample && !next.guest) localStorage.setItem(KEY, JSON.stringify(next)); } catch (e) {}
    listeners.forEach(function (f) { try { f(L); } catch (e) {} });
  }
  // fresh copy from the server (hosted, inside Telegram)
  if (API && tg && window.fetch) {
    fetch(API + '/card', { headers: { 'x-init': tg.initData } }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok && j.card && j.card.unlock) set({ open: j.card.unlock.open, own: j.card.unlock.own, ownAt: j.card.unlock.ownAt, xp: j.card.xp || 0 });
    }).catch(function () {});
  }
  window.DPGLocks = { get: function () { return L; }, isOpen: isOpen, label: label, starters: STARTERS, onChange: function (f) { listeners.push(f); } };

  var css = '.dpg-lk img{filter:grayscale(1) brightness(.35)!important}.dpg-lk{cursor:not-allowed!important}' +
    '.dpg-lkt{display:block;font:700 10px/1.2 system-ui,sans-serif;color:#ffc83d;letter-spacing:.02em;margin-top:2px}';
  function addCss() { var st = document.createElement('style'); st.textContent = css; (document.head || document.documentElement).appendChild(st); }
  addCss();
  function firstOpen(list, key) { for (var i = 0; i < list.length; i++) if (isOpen(list[i][key])) return list[i][key]; return STARTERS[0]; }

  // ---- Downhill and Go Kart: a store that knows the locks -------------------------------------
  function patchStore(api, kind, slotKey, list) {
    if (!api || !api.Store || api.Store.__dpgLocked) return;
    var Base = api.Store, last = null;
    function fix(st) {
      if (st && st.s && !isOpen(st.s[slotKey])) { st.s[slotKey] = firstOpen(list(), 'slug'); try { st.save(); } catch (e) {} }
    }
    class Locked extends Base {
      constructor(storage) { super(storage); last = this; fix(this); }
      owns(k, id) { return k === kind ? isOpen(id) : super.owns(k, id); }
      buy(k, id) {
        if (k !== kind) return super.buy(k, id);
        if (!isOpen(id)) return { ok: false, why: 'locked' };
        this.s[slotKey] = id; this.save(); return { ok: true };
      }
      equip(k, id) { if (k === kind && !isOpen(id)) return false; return super.equip(k, id); }
    }
    Locked.__dpgLocked = true;
    api.Store = Locked;
    window.DPGLocks.onChange(function () { fix(last); });
  }
  if (window.DPDStore && window.DPDData) patchStore(window.DPDStore, 'riders', 'rider', function () { return window.DPDData.RIDERS; });
  if (window.DPKStore && window.DPKData) patchStore(window.DPKStore, 'drivers', 'driver', function () { return window.DPKData.DRIVERS; });

  // mark locked degens wherever a game draws them
  function mark(btn, slug, textEl) {
    if (btn.dataset.dpglk === slug + '|' + label(slug)) return;
    btn.dataset.dpglk = slug + '|' + label(slug);
    btn.classList.add('dpg-lk'); btn.disabled = true; btn.setAttribute('aria-disabled', 'true');
    if (textEl) textEl.textContent = label(slug);
    else { var t = btn.querySelector('.dpg-lkt'); if (!t) { t = document.createElement('span'); t.className = 'dpg-lkt'; btn.appendChild(t); } t.textContent = label(slug); }
  }
  function unmark(btn) { if (!btn.dataset.dpglk) return; delete btn.dataset.dpglk; btn.classList.remove('dpg-lk'); }
  function scanKartDownhill(root) {
    // Downhill shop: Ride/buy buttons. Go Kart shop: buy buttons. Go Kart race picker: driver tiles.
    root.querySelectorAll('button[data-buy="riders"][data-id],button[data-act="buy"][data-kind="drivers"][data-id]').forEach(function (b) {
      if (!isOpen(b.dataset.id)) mark(b, b.dataset.id, b);
    });
    root.querySelectorAll('button.pick[data-act="shopdriver"][data-id]').forEach(function (b) {
      if (!isOpen(b.dataset.id)) mark(b, b.dataset.id, b.querySelector('span'));
    });
  }

  // ---- bowling: the character picker -------------------------------------------------------------
  var onlinePick = false;
  function bowlingLocked() {
    if (onlinePick) return true;
    var t = document.getElementById('ptitle');
    return !!t && /\b1$/.test(t.textContent.trim()); // "Pick bowler 1" is you; 2 to 4 are guests on your phone
  }
  function scanBowling() {
    var g = document.getElementById('pgrid'); if (!g) return;
    var lock = bowlingLocked();
    g.querySelectorAll('button[data-slug]').forEach(function (b) {
      if (lock && !isOpen(b.dataset.slug)) mark(b, b.dataset.slug, null);
      else if (b.dataset.dpglk) { unmark(b); var t = b.querySelector('.dpg-lkt'); if (t) t.remove(); if (!b.classList.contains('taken')) b.disabled = false; }
    });
    var note = document.getElementById('dpg-lknote');
    if (lock && !note && g.parentNode) {
      note = document.createElement('p'); note.id = 'dpg-lknote';
      note.style.cssText = 'margin:6px 0 10px;font:600 12.5px/1.35 system-ui,sans-serif;color:#ffc83d';
      g.parentNode.insertBefore(note, g);
    }
    if (note) {
      var txt = L.own && !isOpen(L.own) ? 'Kyro and Nasty are open. Play to unlock your own degen.' : 'Kyro, Nasty and your own degen are open. The rest are locked.';
      if (note.hidden !== !lock) note.hidden = !lock;
      if (note.textContent !== txt) note.textContent = txt; // only on change, or the watcher below would loop
    }
  }
  // the saved lineup from last time: bowler 1 can't start on a locked degen
  (function fixLineup() {
    try {
      var v = JSON.parse(localStorage.getItem('dpl_lineup') || 'null');
      if (Array.isArray(v) && v.length && v[0] && !isOpen(v[0])) {
        v[0] = isOpen('kyro') && v.indexOf('kyro') < 1 ? 'kyro' : (v.indexOf('nasty') < 1 ? 'nasty' : 'kyro');
        for (var i = 1; i < v.length; i++) if (v[i] === v[0]) v[i] = null;
        localStorage.setItem('dpl_lineup', JSON.stringify(v.filter(function (x, i) { return i === 0 || x; })));
      }
    } catch (e) {}
  })();
  function wireBowling() {
    var slots = document.getElementById('slots'), lpick = document.getElementById('lpick'), prand = document.getElementById('prand'), start = document.getElementById('start');
    if (!document.getElementById('pgrid')) return;
    if (slots) slots.addEventListener('click', function () { onlinePick = false; }, true);
    if (lpick) lpick.addEventListener('click', function () { onlinePick = true; }, true);
    // random pick for bowler 1 picks from what's open
    if (prand) prand.addEventListener('click', function (e) {
      if (!bowlingLocked()) return;
      e.stopImmediatePropagation(); e.preventDefault();
      var ok = [].slice.call(document.querySelectorAll('#pgrid button[data-slug]')).filter(function (b) { return !b.disabled && isOpen(b.dataset.slug); });
      if (ok.length) ok[Math.floor(Math.random() * ok.length)].click();
    }, true);
    // belt and braces: never start with bowler 1 on a locked degen
    if (start) start.addEventListener('click', function (e) {
      try {
        var v = JSON.parse(localStorage.getItem('dpl_lineup') || 'null');
        if (v && v[0] && !isOpen(v[0])) { e.stopImmediatePropagation(); e.preventDefault(); var p = document.querySelector('[data-pk="0"]'); if (p) p.click(); }
      } catch (err) {}
    }, true);
  }

  function scan() { scanKartDownhill(document); scanBowling(); }
  function boot() {
    wireBowling(); scan();
    var busy = false;
    new MutationObserver(function () { if (busy) return; busy = true; try { scan(); } finally { busy = false; } })
      .observe(document.body, { childList: true, subtree: true });
    window.DPGLocks.onChange(function () { document.querySelectorAll('[data-dpglk]').forEach(function (b) { unmark(b); }); scan(); });
  }
  if (document.body) boot(); else document.addEventListener('DOMContentLoaded', boot);
})();
