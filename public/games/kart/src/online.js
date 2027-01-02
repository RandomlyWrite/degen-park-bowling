/* online.js - talks to the online boards when the game is hosted next to the server (see server/).
   On the claude.ai page there is no server, so it stays off and the records screen says so. */
(function (root) {
  'use strict';
  const api = (root.DPK_CONFIG || {}).api || '';
  const tg = () => root.Telegram && root.Telegram.WebApp;
  root.DPKOnline = {
    enabled: !!api,
    async submit(board, ms, driver, name) {
      if (!api) return { ok: false, why: 'off' };
      try { const r = await fetch(api + '/time', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ board, ms: Math.round(ms), driver, name, initData: (tg() && tg().initData) || '' }) }); return await r.json(); }
      catch (e) { return { ok: false, why: 'network' }; }
    },
    async top(board) {
      if (!api) return { ok: false, why: 'off', rows: [] };
      try { const r = await fetch(api + '/top?board=' + encodeURIComponent(board)); return await r.json(); } catch (e) { return { ok: false, why: 'network', rows: [] }; }
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
