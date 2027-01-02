/* back.js - the way home from a game to the Degen Park Games menu.
   Each game copy in games/<name>/ loads this with one script tag, so the games themselves stay untouched.
   Inside Telegram it uses Telegram's own Back button. In a browser it adds a small paper tab on the left edge:
   first tap opens "Back to games?", second tap within 3 seconds leaves (so a stray tap mid-race does nothing). */
(function () {
  'use strict';
  var home = '../../index.html';
  function go() { location.href = home; }
  var tg = window.Telegram && window.Telegram.WebApp;
  if (tg && tg.initData && tg.BackButton) {
    try { tg.BackButton.show(); tg.BackButton.onClick(go); } catch (e) {}
    return;
  }
  var css = '#dpg-back{position:fixed;left:0;top:38%;z-index:2147483000;display:flex;align-items:center;gap:6px;' +
    'font:400 13px/1 "Bowlby One SC",Impact,sans-serif;color:#0d0b10;background:#f4f1ea;border:0;border-radius:0 3px 3px 0;' +
    'padding:10px 9px 10px 6px;min-height:44px;box-shadow:3px 4px 0 rgba(0,0,0,.55);opacity:.72;cursor:pointer;' +
    'transition:opacity .15s,padding .15s;-webkit-tap-highlight-color:transparent;touch-action:manipulation}' +
    '#dpg-back:hover,#dpg-back:focus-visible,#dpg-back.ask{opacity:1}' +
    '#dpg-back.ask{background:#ff4fa3;padding-right:14px}' +
    '#dpg-back:focus-visible{outline:3px solid #5ff3e0;outline-offset:2px}' +
    '#dpg-back span{display:none}#dpg-back.ask span{display:inline}';
  function add() {
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    var b = document.createElement('button');
    b.id = 'dpg-back'; b.type = 'button'; b.setAttribute('aria-label', 'Back to Degen Park Games');
    b.innerHTML = '&#9664;<span>Back to games?</span>';
    var t = 0;
    function stop(e) { e.stopPropagation(); }
    ['pointerdown', 'touchstart', 'mousedown', 'keydown'].forEach(function (k) { b.addEventListener(k, stop); });
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      if (b.classList.contains('ask')) { go(); return; }
      b.classList.add('ask'); clearTimeout(t);
      t = setTimeout(function () { b.classList.remove('ask'); }, 3000);
    });
    document.body.appendChild(b);
  }
  if (document.body) add(); else document.addEventListener('DOMContentLoaded', add);
})();
