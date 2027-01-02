/* online.js - talks to the leaderboard server when the game is hosted next to it.
   On the claude.ai page there is no server (the page can't reach other sites), so it stays off
   and the leaderboard screen says so. */
(function (root) {
  'use strict';
  const cfg = root.DPD_CONFIG || {};
  const api = cfg.api || '';
  function tg() { return root.Telegram && root.Telegram.WebApp; }
  const Online = {
    enabled: !!api,
    async submit(board, entry) {
      if (!api) return { ok: false, why: 'off' };
      try {
        const res = await fetch(api + '/score', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ board, score: entry.score, dist: entry.dist, rider: entry.rider, name: entry.name, time: entry.time, initData: (tg() && tg().initData) || '' }),
        });
        return await res.json();
      } catch (e) { return { ok: false, why: 'network' }; }
    },
    async top(board) {
      if (!api) return { ok: false, why: 'off', rows: [] };
      try {
        const res = await fetch(api + '/top?board=' + encodeURIComponent(board));
        return await res.json();
      } catch (e) { return { ok: false, why: 'network', rows: [] }; }
    },
  };
  root.DPDOnline = Online;
})(typeof window !== 'undefined' ? window : globalThis);
