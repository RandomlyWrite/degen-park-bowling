/* game.js - the page: loading, the loop, input, screens, shop, challenges and leaderboards. */
{
  'use strict';
  const { Run, Bot } = window.DPDPhysics;
  const D = window.DPDData;
  const { Store, today } = window.DPDStore;
  const Online = window.DPDOnline;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => Math.round(n).toLocaleString('en-US');
  const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  let storage = null; try { storage = window.localStorage; } catch (e) { }
  const store = new Store(storage);
  const sound = new window.DPDSound();
  sound.muted = store.s.muted;
  let tg = null; // Telegram's Mini App bridge, when the game is opened inside Telegram
  function hookTelegram() {
    tg = window.Telegram && window.Telegram.WebApp;
    if (!tg || !tg.initData) { tg = null; return; }
    try { tg.ready(); tg.expand(); tg.disableVerticalSwipes && tg.disableVerticalSwipes(); tg.setHeaderColor && tg.setHeaderColor('#0b0a10'); } catch (e) { }
    if (!store.s.name) { const u = tg.initDataUnsafe && tg.initDataUnsafe.user; if (u && u.first_name) store.s.name = u.first_name.slice(0, 16); }
  }
  function haptic(kind) {
    try { if (tg && tg.HapticFeedback) { kind === 'crash' ? tg.HapticFeedback.notificationOccurred('error') : tg.HapticFeedback.impactOccurred(kind === 'land' ? 'light' : 'medium'); } else if (navigator.vibrate && kind === 'crash') navigator.vibrate(60); } catch (e) { }
  }

  // if anything breaks, say so on screen instead of just freezing
  function showError(msg) { const el = $('err'); if (!el) return; el.hidden = false; el.textContent = 'Something broke: ' + msg + '. A screenshot of this helps fix it.'; }
  window.addEventListener('error', e => showError(e.message || 'script error'));
  window.addEventListener('unhandledrejection', e => showError(String(e.reason && e.reason.message || e.reason)));

  // ---------- load every rider up front so nothing pops in later ----------
  const images = {};
  const cv = $('cv');
  let renderer = null;
  function loadImages() {
    let done = 0;
    return Promise.all(D.RIDERS.map(r => new Promise(res => {
      const img = new Image();
      img.onload = img.onerror = () => { done++; $('loadbar').style.width = Math.round(done / D.RIDERS.length * 100) + '%'; $('loadtext').textContent = 'Cutting out degens ' + done + ' of ' + D.RIDERS.length; res(); };
      img.src = 'assets/cutouts/' + r.slug + '.webp';
      images[r.slug] = img;
    })));
  }

  // ---------- state ----------
  let mode = 'loading';       // loading | menu | play | over | paused
  let run = null, bot = null, runOpts = null, overAt = 0, result = null;
  let menuRun = null, menuBot = null;
  let lastT = 0, acc = 0, fpsAcc = 0, fpsN = 0;
  const STEP = 1 / 120;

  function boardDef() { return D.BOARDS.find(b => b.id === store.s.board) || D.BOARDS[0]; }
  function trailDef() { return D.TRAILS.find(t => t.id === store.s.trail) || D.TRAILS[0]; }

  function newMenuRun() {
    menuRun = new Run({ seed: Math.floor(Math.random() * 1e9), biome: store.s.biome, stats: D.PERKS[store.rider().perk].stats });
    menuBot = new Bot(menuRun, 1);
    if (renderer) { renderer.crash = null; renderer.trail = []; renderer.camInit = false; }
  }

  // ---------- screens ----------
  const screens = ['menu', 'shop', 'challenges', 'scores', 'over', 'pause', 'howto'];
  function show(name) {
    for (const s of screens) $(s).hidden = s !== name;
    $('hud').hidden = !(name === null || name === 'pause');
    if (name) { const f = $(name).querySelector('button'); if (f && !('ontouchstart' in window)) f.focus({ preventScroll: true }); }
  }

  function ransom(text) { // the title, cut letter by letter from different sheets of paper
    const cols = ['#f4f1ea', '#ff4fa3', '#5ff3e0', '#ffd23f', '#e23b3b', '#0d0b10', '#39ff88'];
    let i = 0;
    return text.split('').map(ch => {
      if (ch === ' ') return '<span class="sp"></span>';
      i++;
      const bg = cols[(i * 5 + ch.charCodeAt(0)) % cols.length];
      const fg = bg === '#0d0b10' || bg === '#e23b3b' ? '#f4f1ea' : '#0d0b10';
      const rot = ((i * 37) % 13 - 6) * 0.9;
      return '<span class="cut" style="background:' + bg + ';color:' + fg + ';transform:rotate(' + rot + 'deg)">' + esc(ch) + '</span>';
    }).join('');
  }

  function renderMenu() {
    const s = store.s, r = store.rider(), perk = D.PERKS[r.perk];
    const daily = store.daily();
    const dBest = (s.daily[daily.date] || [])[0];
    $('menu').innerHTML = `
      <div class="top"><span class="chips">${fmt(s.chips)} chips</span><button class="icon" id="mute" aria-label="${s.muted ? 'Sound off' : 'Sound on'}">${s.muted ? 'Sound off' : 'Sound on'}</button></div>
      <h1 class="title" aria-label="Degen Park Downhill">${ransom('DEGEN PARK')}<br>${ransom('DOWNHILL')}</h1>
      <div class="rider card">
        <img src="assets/cutouts/${r.slug}.webp" alt="">
        <div><b>${esc(r.name)}</b><span>${esc(perk.name)}: ${esc(perk.text)}</span>
        <div class="seg" role="group" aria-label="Mountain"><button data-biome="snow" class="${s.biome === 'snow' ? 'on' : ''}">Snow</button><button data-biome="sand" class="${s.biome === 'sand' ? 'on' : ''}">Sand</button></div></div>
        <button class="small" data-go="shop" data-tab="riders">Change</button>
      </div>
      <button class="big go" id="ride">Ride</button>
      <div class="row">
        <button data-daily>Daily: ${esc(daily.twist.name)}<small>${dBest ? 'Your best today ' + fmt(dBest.score) : 'Same mountain for everyone today'}</small></button>
        <button data-go="challenges">Special challenges<small>${Object.values(s.challenges).filter(c => c.cleared).length} of ${D.CHALLENGES.length} cleared</small></button>
      </div>
      <div class="row">
        <button data-go="shop" data-tab="upgrades">Degen shop</button>
        <button data-go="scores">Leaderboards</button>
        <button data-go="howto">How to ride</button>
      </div>
      <div class="dares card"><h3>Dares, degen level ${s.dares.level}</h3>${store.dareProgress().map(d => `<p>${esc(d.text)}<i>+${d.reward}</i></p>`).join('') || '<p>Every dare done. Touch grass.</p>'}</div>
      <p class="best">Best ${fmt(s.bestScore)} points, ${fmt(s.bestDist)} m</p>`;
  }

  let shopTab = 'riders';
  function renderShop() {
    const s = store.s;
    const tabs = [['riders', 'Riders'], ['boards', 'Boards'], ['trails', 'Trails'], ['upgrades', 'Upgrades'], ['items', 'Run items']];
    let body = '';
    if (shopTab === 'riders') body = D.RIDERS.map(r => {
      const own = store.owns('riders', r.slug), on = s.rider === r.slug;
      return `<div class="item ${on ? 'on' : ''}"><img src="assets/cutouts/${r.slug}.webp" alt=""><b>${esc(r.name)}</b><span>${esc(D.PERKS[r.perk].name)}</span>
        ${own ? `<button data-equip="riders" data-id="${r.slug}" ${on ? 'disabled' : ''}>${on ? 'Riding' : 'Ride'}</button>` : `<button data-buy="riders" data-id="${r.slug}">${fmt(r.price)} chips</button>`}</div>`;
    }).join('');
    if (shopTab === 'boards') body = D.BOARDS.map(b => {
      const own = store.owns('boards', b.id), on = s.board === b.id;
      return `<div class="item ${on ? 'on' : ''}"><i class="swatch" style="background:${b.base};box-shadow:0 0 12px ${b.edge};border-bottom:3px solid ${b.edge}"></i><b>${esc(b.name)}</b>
        ${own ? `<button data-equip="boards" data-id="${b.id}" ${on ? 'disabled' : ''}>${on ? 'Using' : 'Use'}</button>` : `<button data-buy="boards" data-id="${b.id}">${fmt(b.price)} chips</button>`}</div>`;
    }).join('');
    if (shopTab === 'trails') body = D.TRAILS.map(t => {
      const own = store.owns('trails', t.id), on = s.trail === t.id;
      return `<div class="item ${on ? 'on' : ''}"><i class="swatch" style="background:linear-gradient(90deg,${t.colors[0] || '#333'},${t.colors[1] || '#333'})"></i><b>${esc(t.name)}</b>
        ${own ? `<button data-equip="trails" data-id="${t.id}" ${on ? 'disabled' : ''}>${on ? 'Using' : 'Use'}</button>` : `<button data-buy="trails" data-id="${t.id}">${fmt(t.price)} chips</button>`}</div>`;
    }).join('');
    if (shopTab === 'upgrades') body = D.UPGRADES.map(u => {
      const lvl = s.upgrades[u.id], max = lvl >= u.prices.length;
      return `<div class="item wide"><b>${esc(u.name)}</b><span>${esc(u.text)}</span><span class="pips">${u.prices.map((_, i) => `<i class="${i < lvl ? 'on' : ''}"></i>`).join('')}</span>
        <button data-buy="upgrade" data-id="${u.id}" ${max ? 'disabled' : ''}>${max ? 'Maxed' : fmt(u.prices[lvl]) + ' chips'}</button></div>`;
    }).join('');
    if (shopTab === 'items') body = D.CONSUMABLES.map(c => `<div class="item wide"><b>${esc(c.name)}</b><span>${esc(c.text)}</span>
        <span>You have ${s.stock[c.id]}${s.stock[c.id] ? (s.armed[c.id] ? ', using it next run' : ', saved for later') : ''}</span>
        <div class="pair"><button data-buy="consumable" data-id="${c.id}">${fmt(c.price)} chips</button>${s.stock[c.id] ? `<button data-arm="${c.id}">${s.armed[c.id] ? 'Save it' : 'Use next run'}</button>` : ''}</div></div>`).join('');
    $('shop').innerHTML = `<div class="top"><button class="icon" data-go="menu">Back</button><span class="chips">${fmt(s.chips)} chips</span></div>
      <h2>Degen shop</h2><div class="tabs" role="tablist">${tabs.map(([id, n]) => `<button role="tab" aria-selected="${id === shopTab}" data-tab="${id}" class="${id === shopTab ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="grid">${body}</div><p class="note">Chips are play chips you collect on the mountain. They aren't money and can't be bought.</p>`;
  }

  function renderChallenges() {
    const s = store.s;
    $('challenges').innerHTML = `<div class="top"><button class="icon" data-go="menu">Back</button><span class="chips">${fmt(s.chips)} chips</span></div>
      <h2>Special challenges</h2><p class="lede">Each one changes the rules. Clear it once for the prize.</p>
      <div class="grid">${D.CHALLENGES.map(c => {
        const rec = s.challenges[c.id] || {};
        const unit = { dist: ' m', chips: ' chips', loops: ' loops', time: ' s', wall: ' m', maxFlips: '-flip best' }[c.goal[0]] || '';
        return `<div class="item wide ${rec.cleared ? 'done' : ''}"><b>${esc(c.name)} ${rec.cleared ? '<em>Cleared</em>' : ''}</b><span>${esc(c.text)}</span>
          <span>${c.biome === 'snow' ? 'Snow' : 'Sand'}. Prize ${fmt(c.prize)} chips${rec.best ? '. Your best ' + fmt(rec.best) + unit : ''}</span>
          <button data-challenge="${c.id}">${rec.cleared ? 'Ride again' : 'Take it on'}</button></div>`;
      }).join('')}</div>`;
  }

  let scoreTab = 'mine';
  async function renderScores() {
    const s = store.s, daily = store.daily();
    const tabs = [['mine', 'Your best runs'], ['daily', 'Today\'s daily'], ['online', 'Online']];
    const row = (e, i) => `<tr><td>${i + 1}</td><td class="who"><img src="assets/cutouts/${esc(e.rider)}.webp" alt="">${esc(e.name)}</td><td>${fmt(e.score)}</td><td>${fmt(e.dist)} m</td></tr>`;
    const table = rows => rows.length ? `<table><thead><tr><th>#</th><th>Rider</th><th>Score</th><th>Distance</th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table>` : '<p class="lede">No runs yet. The mountain is waiting.</p>';
    let body = '';
    if (scoreTab === 'mine') body = table(s.top);
    if (scoreTab === 'daily') body = `<p class="lede">${esc(daily.twist.name)} on ${daily.biome === 'snow' ? 'snow' : 'sand'}, ${esc(daily.date)}</p>` + table(s.daily[daily.date] || []);
    if (scoreTab === 'online') {
      if (!Online.enabled) body = '<p class="lede">The online leaderboard switches on when the game runs from its own server, like the Telegram version. On this page your scores stay on this device.</p>';
      else body = '<p class="lede">Loading the board...</p>';
    }
    $('scores').innerHTML = `<div class="top"><button class="icon" data-go="menu">Back</button></div><h2>Leaderboards</h2>
      <div class="tabs" role="tablist">${tabs.map(([id, n]) => `<button role="tab" aria-selected="${id === scoreTab}" data-stab="${id}" class="${id === scoreTab ? 'on' : ''}">${n}</button>`).join('')}</div>
      <label class="name">Name on the board <input id="pname" maxlength="16" value="${esc(s.name)}" placeholder="${esc(store.rider().name)}" autocomplete="nickname"></label>
      <div id="sbody">${body}</div>`;
    if (scoreTab === 'online' && Online.enabled) {
      const [all, day] = await Promise.all([Online.top('all'), Online.top('daily-' + daily.date)]);
      if (scoreTab !== 'online' || $('scores').hidden) return;
      $('sbody').innerHTML = (all.ok ? '<h3>All time</h3>' + table(all.rows || []) : '<p class="lede">The online board didn\'t answer. Try again in a bit.</p>') +
        (day.ok ? '<h3>Today\'s daily</h3>' + table(day.rows || []) : '');
    }
  }

  function renderHowto() {
    $('howto').innerHTML = `<div class="top"><button class="icon" data-go="menu">Back</button></div><h2>How to ride</h2>
      <ol class="how">
        <li><b>Tap</b> to jump. Hold a little longer to jump higher.</li>
        <li><b>Hold in the air</b> to backflip. Let go so your board lands flat on the slope.</li>
        <li><b>Speed only comes from landed tricks.</b> Every trick you land adds speed, and it drains slowly while you just ride. Chain tricks before you've been on the ground a second to build a combo.</li>
        <li><b>Land on a wire</b> to grind it. Tap to jump off.</li>
        <li><b>Hold near a rock wall</b> to wall-slide along it. Let go to kick off.</li>
        <li><b>Flight suit:</b> hold to climb or loop, let go to dive for speed.</li>
        <li><b>Power-ups:</b> red magnet pulls chips, green clover eats one crash, gold 2X doubles chips.</li>
        <li><b>Steam vents</b> launch you sky high. <b>Rocks</b> crash you if you ride into them, but land on top of one and you bounce off it.</li>
      </ol>
      <p class="lede">Space, up arrow or a tap all work. P pauses.</p>`;
  }

  function renderOver() {
    const sm = run.summary(), r = store.rider(), o = result;
    const line = (D.LINES[sm.cause] || D.LINES.rock)[Math.floor(Math.random() * (D.LINES[sm.cause] || D.LINES.rock).length)];
    const ch = o.challenge;
    $('over').innerHTML = `
      <div class="card over">
        <p class="line">${esc(line)}</p>
        <div class="big3"><div><b>${fmt(sm.score)}</b><span>points</span></div><div><b>${fmt(sm.dist)}</b><span>metres</span></div><div><b>+${fmt(o.earned)}</b><span>chips</span></div></div>
        ${o.best ? '<p class="badge">New personal best</p>' : ''}
        ${o.rank ? `<p>Number ${o.rank} on your board.</p>` : ''}${o.dailyRank ? `<p>Number ${o.dailyRank} on today's daily board.</p>` : ''}
        ${ch ? (ch.firstClear ? `<p class="badge">${esc(ch.c.name)} cleared. +${fmt(ch.c.prize)} chips</p>` : `<p>${esc(ch.c.name)}: not this time.</p>`) : ''}
        ${o.dares.length ? '<h3>Dares done</h3>' + o.dares.map(d => `<p>${esc(d.text)} <i>+${d.reward}</i></p>`).join('') : ''}
        ${o.levelUp ? `<p class="badge">Degen level ${store.s.dares.level}. +100 chips</p>` : ''}
        <p class="tricks">${sm.flips} backflips, ${Math.round(sm.grind)} m grinding, ${Math.round(sm.wall)} m on walls, ${Math.round(sm.suit)} m flying, best combo ${sm.maxCombo}x</p>
        <div class="row"><button class="big go" id="again">Ride again</button></div>
        <div class="row"><button data-go="menu">Menu</button><button id="brag">Copy brag</button></div>
        <p class="note" id="bragnote" aria-live="polite"></p>
      </div>`;
    if (Online.enabled && (!runOpts.mode || runOpts.mode.type !== 'challenge')) {
      const board = runOpts.mode.type === 'daily' ? 'daily-' + runOpts.mode.date : 'all';
      Online.submit(board, { score: sm.score, dist: sm.dist, rider: r.slug, name: store.s.name || r.name, time: sm.time });
    }
  }

  // ---------- running ----------
  function startRun(m) {
    sound.start();
    runOpts = store.runOptions(m);
    run = new Run(runOpts);
    bot = null;
    renderer.crash = null; renderer.trail = []; renderer.camInit = false; renderer.cam.zoom = 1;
    mode = 'play'; show(null);
    $('mode').textContent = runOpts.label;
    $('hint').hidden = store.s.runs > 2;
    $('hint').textContent = 'Tap to jump. Hold in the air to backflip.';
    toast(runOpts.label === 'Free ride' ? (store.rider().name + ' drops in') : runOpts.label, '');
  }

  let toastTimer = 0;
  function toast(text, sub) {
    const t = $('toast'); t.innerHTML = esc(text) + (sub ? '<small>' + esc(sub) + '</small>' : '');
    t.classList.remove('pop'); void t.offsetWidth; t.classList.add('pop'); toastTimer = 1.4;
  }

  function handleEvents(r, live) {
    for (const e of r.events) {
      renderer.onEvent(e, r, renderer.pal || {});
      if (!live) continue;
      sound.event(e);
      if (e.type === 'land') { renderer.land(); haptic('land'); }
      if (e.type === 'trick') toast(e.name, '+' + fmt(e.pts) + (e.mult > 1 ? '  x' + e.mult : ''));
      if (e.type === 'combo') toast(e.n + ' trick combo', '+' + fmt(e.pts));
      if (e.type === 'item') toast({ magnet: 'Whale Magnet', suit: 'Flight suit on', charm: 'Lucky charm', double: 'Double Up' }[e.kind], { magnet: 'Chips come to you', suit: 'Hold to climb, let go to dive', charm: 'One crash forgiven', double: 'Chips count twice' }[e.kind]);
      if (e.type === 'charm') { toast('Lucky charm used', D.LINES.charm[Math.floor(Math.random() * 3)]); haptic('land'); }
      if (e.type === 'revive') toast('Insurance paid out', D.LINES.revive[Math.floor(Math.random() * 2)]);
      if (e.type === 'wallOn' && store.s.runs < 4) toast('Wall slide', 'Keep holding');
      if (e.type === 'grindOn' && store.s.runs < 4) toast('Grinding', 'Tap to jump off');
      if (e.type === 'crash' || e.type === 'timeup') { haptic('crash'); overAt = performance.now(); }
      if (e.type === 'jump') $('hint').hidden = true;
    }
    r.events.length = 0;
  }

  function finishRun() {
    const r = store.rider();
    result = store.finish(run.summary(), runOpts.mode, r.name);
    mode = 'over';
    renderOver(); show('over');
    sound.ride(0, 'off');
  }

  function hud() {
    const p = run.p;
    $('score').textContent = fmt(run.score);
    $('dist').textContent = fmt(run.distM) + ' m';
    $('hchips').textContent = fmt(run.chips);
    const pu = [];
    if (p.suitT > 0 && p.suitT < 1e8) pu.push(['Flight suit', p.suitT / (9 + 2 * run.up.suit)]);
    if (p.magnetT > 0) pu.push(['Magnet', p.magnetT / (10 + 3 * run.up.magnet)]);
    if (p.doubleT > 0) pu.push(['2X chips', p.doubleT / (12 + 3 * run.up.double)]);
    if (p.charm > 0) pu.push(['Charm x' + p.charm, 1]);
    if (p.insurance > 0) pu.push(['Insured', 1]);
    if (run.rules.timeLimit) pu.push([Math.max(0, Math.ceil(run.rules.timeLimit - run.t)) + ' s left', 1 - run.t / run.rules.timeLimit]);
    const key = pu.map(x => x[0] + Math.round(x[1] * 20)).join('|');
    if (key !== hud.key) { hud.key = key; $('powers').innerHTML = pu.map(([n, f]) => `<span><i style="width:${Math.round(Math.max(0, Math.min(1, f)) * 100)}%"></i>${esc(n)}</span>`).join(''); }
    const c = run.combo;
    $('combo').textContent = c.n > 1 ? c.n + 'x combo  ' + fmt(c.pts) : '';
  }

  let frameErrors = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (!renderer) return;
    try { step(now); } catch (err) { if (frameErrors++ < 3) showError(err.message); }
  }
  function step(now) {
    const raw = (now - lastT) / 1000 || 0;
    let dt = Math.min(0.05, raw); lastT = now;
    // drop the effects if the screen is struggling (measured on real frame time)
    fpsAcc += Math.min(raw, 0.5); fpsN++;
    if (fpsAcc > 3) { const avg = fpsAcc / fpsN; if (avg > 0.028 && !renderer.lowfx) { renderer.lowfx = true; store.s.lowfx = true; store.save(); } fpsAcc = 0; fpsN = 0; }
    if (mode === 'paused') return;
    if (mode === 'menu' || mode === 'loading') {
      if (!menuRun) newMenuRun();
      acc += dt;
      menuBot.tick();
      while (acc >= STEP) { menuRun.step(STEP); acc -= STEP; }
      handleEvents(menuRun, false);
      if (menuRun.over && !menuRun.restartAt) menuRun.restartAt = now + 1600;
      if (menuRun.restartAt && now > menuRun.restartAt) newMenuRun();
      renderer.draw(menuRun, dt, { rider: store.s.rider, board: boardDef(), trail: trailDef(), camX: 0.42, camY: 0.6 });
      return;
    }
    if (mode === 'play' || mode === 'over') {
      if (mode === 'play') {
        acc += dt;
        while (acc >= STEP) { run.step(STEP); acc -= STEP; }
        handleEvents(run, true);
        const p = run.p;
        sound.ride(Math.min(1, (p.v - 300) / 600), run.over ? 'off' : p.state, run.world.biome);
        hud();
        if (run.over && performance.now() - overAt > 1300) finishRun();
      }
      renderer.draw(run, dt, { rider: store.s.rider, board: boardDef(), trail: trailDef() });
    }
  }

  // ---------- input ----------
  function down(e) {
    if (mode !== 'play') return;
    if (e && e.target && e.target.closest && e.target.closest('button,input,a')) return;
    if (e && e.cancelable) e.preventDefault();
    sound.start();
    run.press();
  }
  function up() { if (run) run.release(); }
  const stage = $('stage');
  stage.addEventListener('pointerdown', down, { passive: false });
  addEventListener('pointerup', up); addEventListener('pointercancel', up);
  addEventListener('keydown', e => {
    if (e.repeat) return;
    if ((e.code === 'Space' || e.code === 'ArrowUp') && mode === 'play') { e.preventDefault(); down(); }
    if ((e.code === 'KeyP' || e.code === 'Escape') && (mode === 'play' || mode === 'paused')) togglePause();
  });
  addEventListener('keyup', e => { if (e.code === 'Space' || e.code === 'ArrowUp') up(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'play') togglePause(); });
  function togglePause() {
    if (mode === 'play') { mode = 'paused'; run.release(); show('pause'); sound.ride(0, 'off'); }
    else if (mode === 'paused') { mode = 'play'; show(null); lastT = performance.now(); acc = 0; }
  }

  document.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id !== 'mute') sound.event({ type: 'ui' });
    if (b.id === 'ride') return startRun({ type: 'free' });
    if (b.id === 'again') return startRun(runOpts.mode);
    if (b.id === 'pausebtn') return togglePause();
    if (b.id === 'resume') return togglePause();
    if (b.id === 'quit') { run.over = true; mode = 'menu'; newMenuRun(); renderMenu(); show('menu'); return; }
    if (b.id === 'mute') { store.s.muted = !store.s.muted; store.save(); sound.setMuted(store.s.muted); if (!store.s.muted) sound.start(); renderMenu(); $('mute').focus(); return; }
    if (b.id === 'brag') {
      const sm = run.summary();
      const txt = `Degen Park Downhill: ${fmt(sm.score)} points and ${fmt(sm.dist)} m as ${store.rider().name}, ${sm.flips} backflips. ${D.LINES.combo[Math.floor(Math.random() * 4)]}`;
      try { await navigator.clipboard.writeText(txt); $('bragnote').textContent = 'Copied. Go flex.'; } catch (err) { $('bragnote').textContent = txt; }
      return;
    }
    if (b.dataset.biome) { store.s.biome = b.dataset.biome; store.save(); newMenuRun(); renderMenu(); return; }
    if (b.hasAttribute('data-daily')) return startRun({ type: 'daily', date: today() });
    if (b.dataset.challenge) return startRun({ type: 'challenge', id: b.dataset.challenge });
    if (b.dataset.go) {
      const go = b.dataset.go;
      if (go === 'menu') { if (mode === 'over') { mode = 'menu'; newMenuRun(); } renderMenu(); show('menu'); }
      if (go === 'shop') { if (b.dataset.tab) shopTab = b.dataset.tab; renderShop(); show('shop'); }
      if (go === 'challenges') { renderChallenges(); show('challenges'); }
      if (go === 'scores') { show('scores'); renderScores(); }
      if (go === 'howto') { renderHowto(); show('howto'); }
      return;
    }
    if (b.dataset.tab && !$('shop').hidden) { shopTab = b.dataset.tab; renderShop(); return; }
    if (b.dataset.stab) { scoreTab = b.dataset.stab; renderScores(); return; }
    if (b.dataset.buy) {
      const res = store.buy(b.dataset.buy, b.dataset.id);
      sound.event({ type: res.ok ? 'buy' : 'nope' });
      if (!res.ok && res.why === 'chips') { b.textContent = 'Not enough chips'; b.classList.add('shake'); setTimeout(renderShop, 900); return; }
      if (b.dataset.buy === 'riders') newMenuRun();
      renderShop(); return;
    }
    if (b.dataset.equip) { store.equip(b.dataset.equip, b.dataset.id); if (b.dataset.equip === 'riders') newMenuRun(); renderShop(); return; }
    if (b.dataset.arm) { store.s.armed[b.dataset.arm] = !store.s.armed[b.dataset.arm]; store.save(); renderShop(); return; }
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'pname') { store.s.name = e.target.value.trim().slice(0, 16); store.save(); }
  });

  // ---------- boot ----------
  function size() { renderer.resize(stage.clientWidth || innerWidth, stage.clientHeight || innerHeight, window.devicePixelRatio || 1); }
  (async function boot() {
    renderer = new window.DPDRender.Renderer(cv, images);
    renderer.lowfx = !!store.s.lowfx;
    if (reduced) { renderer.flakes.length = 20; renderer.noShake = true; }
    size(); addEventListener('resize', size);
    requestAnimationFrame(t => { lastT = t; requestAnimationFrame(frame); });
    const fontsReady = document.fonts && document.fonts.ready ? Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 2500))]) : Promise.resolve();
    await Promise.race([Promise.all([loadImages(), fontsReady]), new Promise(r => setTimeout(r, 12000))]); // never hang on a slow picture
    hookTelegram();
    renderer.signCache = {}; // re-cut neon signs now the display font has arrived
    $('loading').hidden = true;
    mode = 'menu'; renderMenu(); show('menu');
    // tests and curious people can poke at the game from the console
    window.DPD = { store, get run() { return run; }, get mode() { return mode; }, startRun, renderer };
  })();
}
