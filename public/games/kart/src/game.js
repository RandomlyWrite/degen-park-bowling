/* game.js - screens, controls and the loop for Degen Park Go Kart. */
(function () {
  'use strict';
  const D = window.DPKData, T = window.DPKTracks, Sim = window.DPKSim, ST = window.DPKStore, P = window.DPKPaint;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtT = t => { if (!t || !isFinite(t)) return '-'; const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(2); };
  const ord = n => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
  const pickOne = a => a[Math.floor(Math.random() * a.length)];

  // ---------- errors show on screen, so a frozen page says why ----------
  function showError(msg) { const e = $('err'); e.hidden = false; e.textContent = 'Something broke: ' + msg + ' (reload to try again)'; }
  window.addEventListener('error', e => showError(e.message || 'script error'));
  window.addEventListener('unhandledrejection', e => showError(String(e.reason && e.reason.message || e.reason)));

  let storage = null; try { storage = window.localStorage; storage.getItem('x'); } catch (e) { storage = null; }
  const store = new ST.Store(storage);
  const sound = new window.DPKSound(); sound.muted = store.s.muted;
  const images = {};
  const cv = $('cv');
  const renderer = new window.DPKRender.Renderer(cv, images);
  renderer.lowfx = store.s.lowfx;

  function loadImages() {
    let done = 0;
    return Promise.all(D.DRIVERS.map(r => new Promise(res => {
      const img = new Image();
      img.onload = img.onerror = () => { done++; $('loadbar').style.width = Math.round(done / D.DRIVERS.length * 100) + '%'; $('loadtext').textContent = 'Cutting out degens ' + done + ' of ' + D.DRIVERS.length; res(); };
      img.src = 'assets/cutouts/' + r.slug + '.webp';
      images[r.slug] = img;
    })));
  }

  // ---------- tracks, built once each ----------
  const built = {};
  function getTrack(id, mirror) {
    const key = id + (mirror ? '-m' : '');
    if (built[key]) return built[key];
    return (built[key] = id === 'pit' ? T.buildArena() : T.build(T.DEFS.find(d => d.id === id), { mirror }));
  }

  // ---------- state ----------
  let mode = 'loading'; // loading | menu | race | paused | results
  let race = null, ctx = null, cup = null, attract = null, overShownAt = 0;
  let pickState = null;
  const keys = { left: false, right: false, brake: false, drift: false, use: false };
  let usePrev = false;

  function show(id) {
    for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
    const racing = id === null;
    $('hud').hidden = !racing; $('pads').hidden = !racing || !isTouch();
  }
  function isTouch() { return ('ontouchstart' in window) || navigator.maxTouchPoints > 0; }
  function toast(big, small) {
    const t = $('toast'); t.innerHTML = esc(big) + (small ? '<small>' + esc(small) + '</small>' : '');
    t.classList.remove('pop'); void t.offsetWidth; t.classList.add('pop');
  }
  const icons = {}; function icon(id) { if (!icons[id]) icons[id] = P.itemIcon(id).toDataURL(); return icons[id]; }

  // ---------- the field ----------
  function rivals(n, cls, exclude) {
    const pool = D.DRIVERS.map(d => d.slug).filter(s => s !== exclude);
    const out = [];
    for (let i = 0; i < n; i++) {
      const slug = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
      out.push({ slug, kart: pickOne(D.KARTS).id, paint: pickOne(D.PAINTS).id, exhaust: pickOne(D.EXHAUSTS).id, cpu: true, skill: cls.cpu * (0.95 + Math.random() * 0.08) });
    }
    return out;
  }
  function newAttract() {
    const id = pickOne(T.DEFS).id, tr = getTrack(id, false);
    const cls = D.CLASSES[1];
    const field = rivals(8, cls, null);
    attract = new Sim.Race({ track: tr, mode: 'race', karts: field, classId: 'dollar', seed: Math.floor(Math.random() * 1e9), countdown: 0.2 });
    renderer.reset(); renderer.fog = false;
  }

  function startRace(c) {
    ctx = c;
    const cls = D.CLASSES.find(x => x.id === c.classId) || D.CLASSES[1];
    const me = store.playerSpec(c.kind !== 'trial');
    let field;
    if (c.kind === 'trial') field = [Object.assign(me, { grid: 0 })];
    else if (c.kind === 'battle') field = [me].concat(rivals(3, cls, me.slug));
    else if (c.kind === 'cup') {
      // grid by standings: the leader starts at the back
      const specs = [me].concat(cup.rivals.map(r => Object.assign({}, r)));
      const order = specs.map((s, i) => ({ s, pts: cup.points[s.slug] || 0, i })).sort((a, b) => (a.pts - b.pts) || (b.i - a.i));
      order.forEach((o, gi) => { o.s.grid = cup.idx === 0 ? (o.i === 0 ? 7 : o.i - 1) : gi; });
      field = specs;
    } else {
      field = [me].concat(rivals(7, cls, me.slug));
      field[0].grid = 5; field.slice(1).forEach((r, i) => { r.grid = i < 5 ? i : i + 1; });
    }
    if (c.rules && c.rules.cpu) field.forEach(f => { if (f.cpu) f.skill *= c.rules.cpu; });
    const tr = getTrack(c.trackId, !!c.mirror);
    race = new Sim.Race({ track: tr, mode: c.kind === 'battle' ? 'battle' : c.kind === 'trial' ? 'trial' : 'race', karts: field, classId: c.classId, seed: c.seed || Math.floor(Math.random() * 1e9), rules: c.rules || {} });
    renderer.reset(); renderer.fog = !!(c.rules && c.rules.fog);
    mode = 'race'; overShownAt = 0; usePrev = false;
    for (const k in keys) keys[k] = false;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); // so Space can't press a menu button
    show(null);
    $('hstacks').hidden = c.kind !== 'battle'; $('hcoins').hidden = false;
    $('keys').hidden = isTouch(); setTimeout(() => { $('keys').hidden = true; }, 7000);
    sound.start(); sound.music(true, false);
  }

  // ---------- loop ----------
  let last = 0, acc = 0, slowT = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    try {
      const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now;
      if (mode === 'race' || mode === 'results') {
        if (mode === 'race') {
          acc += dt;
          let n = 0;
          while (acc >= Sim.DT && n < 6) { tick(); acc -= Sim.DT; n++; }
          if (n >= 6) acc = 0;
        } else if (!race.over || true) { // keep the world moving behind the results card
          acc += dt; while (acc >= Sim.DT) { Sim.autopilot(race, 0, 1); race.step(); acc -= Sim.DT; }
        }
        renderer.draw(race, dt, { follow: 0, minimap: mode === 'race' });
        if (mode === 'race') hud();
        const k = race.player;
        sound.drive(Math.min(1.5, Math.abs(k.v) / Sim.BASE_TOP), k.drift ? (k.charge >= 2.6 ? 3 : k.charge >= 1.6 ? 2 : k.charge >= 0.8 ? 1 : 0) : -1, mode === 'race' && race.t > race.countdown && !k.finished, k.offroad);
      } else if (mode === 'menu' || mode === 'paused') {
        if (mode === 'menu') {
          if (!attract || attract.over || attract.t > 75) newAttract();
          acc += dt; while (acc >= Sim.DT) { Sim.autopilot(attract, 0, 1); attract.step(); acc -= Sim.DT; }
          renderer.draw(attract, dt, { follow: 0, minimap: false, noTags: true });
        } else if (race) renderer.draw(race, 0, { follow: 0 });
        sound.drive(0, -1, false, false);
      }
      // a slow device gets the lighter effects automatically
      if (dt > 0.034) slowT += dt; else slowT = Math.max(0, slowT - dt * 0.5);
      if (slowT > 2.5 && !renderer.lowfx) { renderer.lowfx = true; store.s.lowfx = true; store.save(); }
    } catch (e) { showError(e.message || String(e)); mode = 'menu'; }
  }
  function tick() {
    const inp = race.input[0];
    if (api.auto) Sim.autopilot(race, 0, 1); // tests let the autopilot drive
    else {
      inp.steer = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
      inp.gas = true; inp.brake = keys.brake; inp.drift = keys.drift;
      if (keys.use && !usePrev) race.pressUse(0);
      usePrev = keys.use;
    }
    race.step();
    renderer.onEvents(race, 0);
    for (const e of race.events) { sound.event(e, 0); onEvent(e); }
    if (race.over && !overShownAt) { overShownAt = performance.now(); setTimeout(() => finishRace(), 1600); }
  }
  function onEvent(e) {
    const me = race.player;
    switch (e.type) {
      case 'count': $('count').textContent = e.n; break;
      case 'go': $('count').textContent = 'GO!'; setTimeout(() => { if ($('count').textContent === 'GO!') $('count').textContent = ''; }, 800); break;
      case 'lap': if (e.k === 0) { if (e.lap === race.laps) { toast('FINAL LAP', 'Nothing to lose but everything'); sound.finalLap(); sound.music(true, true); } else toast('LAP ' + e.lap); } break;
      case 'hit':
        if (e.k === 0) toast(pickOne(D.LINES.hit), (race.mode === 'battle' ? 'Lost a chip stack' : e.lost ? '-' + e.lost + ' chips' : '') + (e.by > 0 ? ' · ' + race.karts[e.by].name : ''));
        else if (e.by === 0) toast('Got ' + race.karts[e.k].name + '!');
        break;
      case 'block': if (e.k === 0) toast(e.armor ? 'Vest took it' : 'Diamond hands', 'Blocked'); break;
      case 'fall': if (e.k === 0) toast('Fished out', e.lost ? '-' + e.lost + ' chips' : 'Watch the edge'); break;
      case 'splash': toast('WHALE SPLASH', e.k === 0 ? 'Everyone ahead got soaked' : race.karts[e.k].name + ' moved the market'); break;
      case 'finish': if (e.k === 0) toast(ord(e.place).toUpperCase(), fmtT(e.time)); break;
      case 'out': if (e.k === 0) toast('OUT OF CHIPS', 'Busted'); else if (e.by === 0) toast('Busted ' + race.karts[e.k].name + '!'); break;
      case 'turbo': if (e.k === 0 && e.lvl === 3) toast('MAX TURBO'); break;
    }
    if (e.type === 'place' && e.to < e.from && e.to <= 3) { /* quiet: the big number says it */ }
  }
  let rollFrame = 0;
  function hud() {
    const k = race.player;
    const pl = k.place;
    $('hplace').innerHTML = race.mode === 'trial' ? '' : pl + '<sup>' + ord(pl).slice(-2) + '</sup>';
    $('hplace').className = pl === 1 ? 'place1' : '';
    if (race.mode === 'battle') {
      const left = Math.max(0, race.battleTime - Math.max(0, race.t - race.countdown));
      $('hlap').textContent = Math.floor(left / 60) + ':' + String(Math.floor(left % 60)).padStart(2, '0');
      $('htime').textContent = race.karts.filter(x => !x.out).length + ' degens left';
      $('hstacks').innerHTML = '<i></i>'.repeat(Math.max(0, k.stacks));
    } else {
      $('hlap').textContent = 'LAP ' + Math.min(k.lap, race.laps) + '/' + race.laps;
      $('htime').textContent = fmtT(Math.max(0, k.finished ? k.finishT : k.time)) + (race.mode === 'trial' && k.best ? '  best ' + fmtT(k.best) : '');
    }
    $('hcoinn').textContent = k.coins;
    const box = $('hitem');
    $('padItem').classList.toggle('empty', !k.item);
    if (k.rollT > 0) {
      rollFrame++;
      const ids = Object.keys(D.ITEMS); const id = ids[Math.floor(rollFrame / 4) % ids.length];
      box.className = 'rolling'; box.innerHTML = '<img alt="" src="' + icon(id) + '">';
    } else if (k.item) {
      box.className = ''; const want = '<img alt="' + esc(D.ITEMS[k.item].name) + '" src="' + icon(k.item) + '">' + (k.itemCount > 1 ? '<em>x' + k.itemCount + '</em>' : '');
      if (box.dataset.k !== k.item + k.itemCount) { box.innerHTML = want; box.dataset.k = k.item + k.itemCount; }
    } else if (box.dataset.k !== '') { box.className = ''; box.innerHTML = ''; box.dataset.k = ''; }
  }

  // ---------- results ----------
  function finishRace() {
    if (mode !== 'race') return;
    mode = 'results';
    sound.music(false);
    const res = race.results(), me = res.find(r => r.i === 0), k = race.player;
    const chipMult = k.st.chipMult;
    let html = '', pay = 0, extra = '';
    const trackName = race.track.name + (race.track.mirror ? ' (mirror)' : '');
    const table = rows => '<table class="standings"><tr><th>#</th><th>Degen</th><th>' + (race.mode === 'battle' ? 'Stacks' : 'Time') + '</th></tr>' + rows + '</table>';
    const row = r => `<tr class="${r.i === 0 ? 'me' : ''}"><td>${r.place}</td><td class="who"><img alt="" src="assets/cutouts/${esc(r.slug)}.webp">${esc(r.name)}</td><td>${race.mode === 'battle' ? r.stacks : fmtT(r.time) + (r.estimated ? '*' : '')}</td></tr>`;
    if (ctx.kind === 'trial') {
      const rec = store.record(race.track.id + (race.track.mirror ? '-m' : ''), me.time, k.best, 'trial', me.slug);
      pay = store.earn(k.chips * 2 * chipMult + (rec.newRace ? 50 : 0));
      html = `<p class="line">Time trial</p><h2>${fmtT(me.time)}</h2><p>Best lap ${fmtT(k.best)} · ${esc(trackName)}</p>` +
        (rec.newRace ? '<p class="badge">New track record</p>' : '') + (rec.newLap && !rec.newRace ? '<p class="badge">New best lap</p>' : '') +
        `<p class="stats-line">Laps: ${k.lapTimes.map(fmtT).join(' · ')}</p>`;
    } else if (ctx.kind === 'battle') {
      const place = me.place;
      store.battleDone(place, me.slug, k.stacks, k.hitsGiven);
      pay = store.earn([100, 60, 40, 20][place - 1] + k.hitsGiven * 10 + k.chips);
      html = `<p class="line">${place === 1 ? 'Last degen standing' : 'Busted'}</p><h2>${ord(place)}</h2><p>You knocked off ${k.hitsGiven} stack${k.hitsGiven === 1 ? '' : 's'}.</p>` + table(res.map(row).join(''));
    } else {
      const place = me.place;
      const line = place === 1 ? pickOne(D.LINES.win) : place <= 3 ? pickOne(D.LINES.podium) : place >= 7 ? pickOne(D.LINES.last) : pickOne(D.LINES.mid);
      const rec = store.record(race.track.id + (race.track.mirror ? '-m' : ''), me.estimated ? 0 : me.time, k.best, ctx.kind, me.slug);
      store.s.races++; if (place === 1) store.s.wins++; store.save();
      if (ctx.kind === 'daily') {
        const d = store.dailyDone(ctx.daily.date, place, me.time, me.slug);
        pay = d.pay + store.earn(k.chips * 2 * chipMult);
        extra = `<p class="stats-line">Daily challenge: ${esc(ctx.daily.twist.name)}. ${d.better ? 'Your best today.' : 'Your best today is still ' + ord(store.s.daily[ctx.daily.date].best.place) + '.'}</p>`;
      } else if (ctx.kind === 'cup') {
        res.forEach(r => { cup.points[r.slug] = (cup.points[r.slug] || 0) + D.POINTS[r.place - 1]; });
        cup.history.push(place);
        pay = store.earn(store.racePay(place, k.chips, ctx.classId, chipMult) * 0.6);
      } else pay = store.earn(store.racePay(place, k.chips, ctx.classId, chipMult));
      html = `<p class="line">${esc(line)}</p><h2 class="${place === 1 ? 'place1' : ''}">${ord(place)}</h2><p>${esc(trackName)} · ${fmtT(me.time)}${me.estimated ? ' (estimated)' : ''} · best lap ${fmtT(k.best)}</p>` +
        (rec.newRace ? '<p class="badge">New track record</p>' : '') + extra;
      if (ctx.kind === 'cup') {
        const all = [race.karts[0]].concat(race.karts.slice(1)).map(x => ({ slug: x.slug, name: x.name, i: x.i, pts: cup.points[x.slug] || 0 })).sort((a, b) => b.pts - a.pts);
        html += `<h3>Degen Cup after race ${cup.idx + 1} of ${cup.order.length}</h3><table class="standings"><tr><th>#</th><th>Degen</th><th>Points</th></tr>` +
          all.map((a, j) => `<tr class="${a.i === 0 ? 'me' : ''}"><td>${j + 1}</td><td class="who"><img alt="" src="assets/cutouts/${esc(a.slug)}.webp">${esc(a.name)}</td><td>${a.pts}</td></tr>`).join('') + '</table>';
        cup.standing = all.findIndex(a => a.i === 0) + 1;
      } else html += table(res.map(row).join(''));
    }
    const O = window.DPKOnline, tid = race.track.id + (race.track.mirror ? '-m' : '');
    if (O && O.enabled && race.mode !== 'battle' && !me.estimated) {
      if (ctx.kind === 'daily') O.submit('daily-' + ctx.daily.date, me.place * 10000000 + Math.round(me.time * 1000), me.slug, store.s.name);
      else { O.submit('race-' + tid, me.time * 1000, me.slug, store.s.name); if (k.best) setTimeout(() => O.submit('lap-' + tid, k.best * 1000, me.slug, store.s.name), 5200); }
    }
    html += `<p class="chips">+${pay} chips</p><p class="stats-line">You have ${store.s.chips} chips.</p>`;
    let btns = '';
    if (ctx.kind === 'cup') {
      if (cup.idx + 1 < cup.order.length) btns = '<button class="big go" data-act="cupnext">Next race</button><button data-act="menu">Quit the cup</button>';
      else btns = '<button class="big go" data-act="cupend">See the trophy</button>';
    } else btns = '<button class="big go" data-act="again">Race again</button><button data-act="shop">Garage</button><button data-act="menu">Menu</button>';
    $('results').innerHTML = `<div class="card over">${html}<div class="row">${btns}</div></div>`;
    show('results'); $('hud').hidden = true;
  }
  function cupEnd() {
    const place = cup.standing || 8;
    const medal = store.cupDone(cup.classId, place);
    const cls = D.CLASSES.find(c => c.id === cup.classId);
    const bonus = medal ? store.earn({ gold: 500, silver: 300, bronze: 150 }[medal] * cls.prize) : 0;
    $('results').innerHTML = `<div class="card over"><p class="line">Degen Cup · ${esc(cls.name)}</p><h2 class="${medal || ''}">${medal ? medal.toUpperCase() + ' TROPHY' : ord(place) + ' overall'}</h2>
      <p>${medal ? 'A paper trophy. Worth exactly nothing, which is more than most of your bags.' : 'No trophy this time. The cup will be here tomorrow. So will your debts.'}</p>
      ${bonus ? `<p class="chips">+${bonus} chips</p>` : ''}<p class="stats-line">Finishes: ${cup.history.map(ord).join(', ')}</p>
      <div class="row"><button class="big go" data-act="menu">Menu</button></div></div>`;
    cup = null;
  }

  // ---------- menus ----------
  function chipsTag() { return `<span class="chips">${store.s.chips} chips</span>`; }
  function renderMenu() {
    mode = 'menu';
    const dl = ST.daily(), dtr = T.DEFS.find(d => d.id === dl.track), dd = store.s.daily[dl.date];
    const tro = D.CLASSES.map(c => { const m = store.s.trophies[c.id]; return `<span>${esc(c.name)}: <b class="${m || ''}">${m ? m : '-'}</b></span>`; }).join('');
    $('menu').innerHTML = `
      <div class="top"><button class="icon" data-act="sound">${store.s.muted ? 'Sound off' : 'Sound on'}</button>${chipsTag()}</div>
      <h1 class="title"><span class="cut" style="background:#ff4fa3;color:#0d0b10">DEGEN</span><span class="sp"></span><span class="cut" style="background:#5ff3e0;color:#0d0b10">PARK</span><br><span class="cut" style="background:#ffd23f;color:#0d0b10">GO</span><span class="sp"></span><span class="cut" style="background:#f4f1ea;color:#0d0b10">KART</span></h1>
      <div class="menu-grid">
        <button class="go wide" data-act="pick" data-kind="cup">Degen Cup<small>Four tracks, eight degens, points for every finish</small></button>
        <button data-act="pick" data-kind="quick">Quick race<small>One track, your stakes</small></button>
        <button data-act="pick" data-kind="trial">Time trial<small>Just you, three pumps and the clock</small></button>
        <button data-act="pick" data-kind="battle">Chip stack battle<small>Knock the stacks off their backs</small></button>
        <button class="daily" data-act="pick" data-kind="daily">Daily challenge<small>${esc(dtr.name)}: ${esc(dl.twist.name)}${dd && dd.best ? ' · best ' + ord(dd.best.place) : ''}</small></button>
        <button data-act="shop">Garage<small>Drivers, karts, paint, upgrades</small></button>
        <button data-act="records">Records<small>Best times and trophies</small></button>
      </div>
      <div class="trophies">${tro}</div>
      <div class="row"><button class="small" data-act="howto">How to play</button><button class="small" data-act="lowfx">${store.s.lowfx ? 'Light effects: on' : 'Light effects: off'}</button></div>
      <label class="name">Your name on the records<input id="nameIn" maxlength="16" value="${esc(store.s.name)}" placeholder="Degen"></label>
      <p class="note">Play chips only. No real money, nothing to buy.</p>`;
    show('menu');
    const inp = $('nameIn'); inp.addEventListener('change', () => store.setName(inp.value));
  }
  function kartThumb(kart, paint, slug) {
    const c = P.mk(152, 112), g = c.getContext('2d');
    g.translate(76, 104); P.drawKart(g, { w: 74, kart, paint: paint || null, img: slug ? images[slug] : null, turn: 0.35, bounce: 0, tilt: 0 });
    return c.toDataURL();
  }
  const thumbCache = {};
  function thumb(kartId, paintId, slug) {
    const key = kartId + '|' + paintId + '|' + (slug || '');
    if (!thumbCache[key]) thumbCache[key] = kartThumb(D.KARTS.find(k => k.id === kartId), (D.PAINTS.find(p => p.id === paintId) || {}).color, slug);
    return thumbCache[key];
  }
  function miniTrack(id) { const c = P.minimap(getTrack(id, false), 200); return c.toDataURL(); }
  const miniCache = {};
  function renderPick() {
    const ps = pickState, s = store.s;
    const title = { cup: 'Degen Cup', quick: 'Quick race', trial: 'Time trial', battle: 'Chip stack battle', daily: 'Daily challenge' }[ps.kind];
    const drivers = D.DRIVERS.map(d => {
      const own = store.owns('drivers', d.slug);
      return `<button class="pick ${s.driver === d.slug ? 'on' : ''} ${own ? '' : 'locked'}" data-act="${own ? 'driver' : 'shopdriver'}" data-id="${d.slug}"><img alt="" src="assets/cutouts/${d.slug}.webp" loading="lazy"><b>${esc(d.name)}</b><span>${own ? esc(D.PERKS[d.perk].name) : d.price + ' chips'}</span></button>`;
    }).join('');
    const karts = D.KARTS.filter(k => store.owns('karts', k.id)).map(k => `<button class="pick ${s.kart === k.id ? 'on' : ''}" data-act="kart" data-id="${k.id}"><img alt="" src="${thumb(k.id, s.paint)}" style="height:56px;width:76px"><b>${esc(k.name)}</b></button>`).join('');
    let extra = '';
    if (ps.kind === 'cup' || ps.kind === 'quick') extra += `<h3>Stakes</h3><div class="seg">${D.CLASSES.map(c => `<button class="${s.classId === c.id ? 'on' : ''}" data-act="cls" data-id="${c.id}">${esc(c.name)}</button>`).join('')}</div>`;
    if (ps.kind === 'quick' || ps.kind === 'trial') {
      extra += `<h3>Track</h3><div class="tracks">${T.DEFS.map(d => { miniCache[d.id] = miniCache[d.id] || miniTrack(d.id); const rec = s.records[d.id]; return `<button class="tcard ${ps.track === d.id ? 'on' : ''}" data-act="track" data-id="${d.id}"><img alt="" src="${miniCache[d.id]}" style="width:100%;aspect-ratio:1;background:#0d0b10;display:block;margin-bottom:6px"><b>${esc(d.name)}</b><span>${esc(d.text)}${rec && rec.race ? '<br>Record ' + fmtT(rec.race) : ''}</span></button>`; }).join('')}</div>
        <div class="seg"><button class="${ps.mirror ? '' : 'on'}" data-act="mirror" data-id="0">Normal</button><button class="${ps.mirror ? 'on' : ''}" data-act="mirror" data-id="1">Mirror</button></div>`;
    }
    if (ps.kind === 'daily') { const dl = ST.daily(); const d = T.DEFS.find(x => x.id === dl.track); extra += `<div class="card"><h3>${esc(d.name)} · ${esc(dl.twist.name)}</h3><p class="lede">${esc(dl.twist.text)}. Same track, twist and rivals' luck for everyone today. First finish of the day pays 150 chips, more for a podium.</p></div>`; }
    if (ps.kind === 'battle') extra += '<div class="card"><p class="lede">You and three rivals in The Pit, three chip stacks each. Every hit knocks one off. Last degen with chips wins, or whoever has most when the 2:30 clock runs out.</p></div>';
    if (ps.kind === 'cup') extra += `<div class="card"><p class="lede">${T.DEFS.map(d => esc(d.name)).join(' · ')}. Points for every finish: ${D.POINTS.join(', ')}. Most points takes the trophy.</p></div>`;
    const armed = D.CONSUMABLES.filter(c => s.stock[c.id] > 0).map(c => `<button class="small ${s.armed[c.id] ? 'on' : ''}" data-act="arm" data-id="${c.id}">${esc(c.name)} x${s.stock[c.id]}: ${s.armed[c.id] ? 'armed' : 'off'}</button>`).join('');
    $('pick').innerHTML = `<div class="top"><button class="icon" data-act="menu">Back</button>${chipsTag()}</div><h2>${title}</h2>
      <h3>Driver</h3><div class="picker">${drivers}</div>
      <h3>Kart</h3><div class="picker">${karts}</div>${extra}
      ${armed && ps.kind !== 'trial' ? '<h3>Bring along</h3><div class="row">' + armed + '</div>' : ''}
      <button class="big go" data-act="start">Race</button>`;
    show('pick');
  }
  function openPick(kind) {
    pickState = { kind, track: pickState && pickState.track || T.DEFS[0].id, mirror: false };
    renderPick();
  }
  function startFromPick() {
    const ps = pickState, s = store.s;
    sound.start();
    if (ps.kind === 'cup') {
      const cls = D.CLASSES.find(c => c.id === s.classId);
      cup = { classId: s.classId, idx: 0, order: T.DEFS.map(d => d.id), rivals: rivals(7, cls, s.driver), points: {}, history: [] };
      startRace({ kind: 'cup', trackId: cup.order[0], classId: s.classId });
    } else if (ps.kind === 'quick') startRace({ kind: 'quick', trackId: ps.track, classId: s.classId, mirror: ps.mirror });
    else if (ps.kind === 'trial') startRace({ kind: 'trial', trackId: ps.track, classId: 'dollar', mirror: ps.mirror });
    else if (ps.kind === 'battle') startRace({ kind: 'battle', trackId: 'pit', classId: 'dollar' });
    else if (ps.kind === 'daily') { const dl = ST.daily(); startRace({ kind: 'daily', trackId: dl.track, classId: dl.classId, seed: dl.seed, rules: dl.twist.rules, mirror: !!dl.twist.rules.mirror, daily: dl }); }
  }

  // ---------- garage ----------
  let shopTab = 'drivers';
  function renderShop() {
    const s = store.s;
    const tabs = [['drivers', 'Drivers'], ['karts', 'Karts'], ['paints', 'Paint'], ['exhausts', 'Exhaust'], ['upgrades', 'Upgrades'], ['extras', 'Extras']];
    let body = '';
    const buyBtn = (kind, id, price, own, on) => own ? (on ? '<button disabled>Using it</button>' : `<button data-act="equip" data-kind="${kind}" data-id="${id}">Use</button>`) : `<button class="go" data-act="buy" data-kind="${kind}" data-id="${id}" ${s.chips < price ? 'disabled' : ''}>${price} chips</button>`;
    if (shopTab === 'drivers') body = D.DRIVERS.map(d => `<div class="item ${s.driver === d.slug ? 'on' : ''}"><img alt="" src="assets/cutouts/${d.slug}.webp" loading="lazy"><b>${esc(d.name)}</b><span>${esc(D.PERKS[d.perk].name)}: ${esc(D.PERKS[d.perk].text)}</span>${buyBtn('drivers', d.slug, d.price, store.owns('drivers', d.slug), s.driver === d.slug)}</div>`).join('');
    if (shopTab === 'karts') body = D.KARTS.map(k => `<div class="item ${s.kart === k.id ? 'on' : ''}"><img alt="" src="${thumb(k.id, s.paint, s.driver)}"><b>${esc(k.name)}</b><span>${esc(k.text)}</span><span>Speed ${bar(k.stats.top)} Accel ${bar(k.stats.accel)} Turn ${bar(k.stats.turn)} Weight ${bar(k.stats.mass)}</span>${buyBtn('karts', k.id, k.price, store.owns('karts', k.id), s.kart === k.id)}</div>`).join('');
    if (shopTab === 'paints') body = D.PAINTS.map(p => `<div class="item ${s.paint === p.id ? 'on' : ''}"><img alt="" src="${thumb(s.kart, p.id)}"><b>${esc(p.name)}</b>${buyBtn('paints', p.id, p.price, store.owns('paints', p.id), s.paint === p.id)}</div>`).join('');
    if (shopTab === 'exhausts') body = D.EXHAUSTS.map(x => `<div class="item ${s.exhaust === x.id ? 'on' : ''}"><span class="swatch" style="background:${x.color === 'rainbow' ? 'linear-gradient(90deg,#5ff3e0,#ff4fa3,#ffd23f)' : x.color}"></span><b>${esc(x.name)}</b><span>Boost smoke</span>${buyBtn('exhausts', x.id, x.price, store.owns('exhausts', x.id), s.exhaust === x.id)}</div>`).join('');
    if (shopTab === 'upgrades') body = D.UPGRADES.map(u => { const lvl = s.upgrades[u.id], price = u.prices[lvl]; return `<div class="item wide"><b>${esc(u.name)}</b><span>${esc(u.text)}</span><div class="pips">${u.prices.map((_, i) => `<i class="${i < lvl ? 'on' : ''}"></i>`).join('')}</div>${lvl >= u.prices.length ? '<button disabled>Maxed</button>' : `<button class="go" data-act="buy" data-kind="upgrade" data-id="${u.id}" ${s.chips < price ? 'disabled' : ''}>Level ${lvl + 1}: ${price} chips</button>`}</div>`; }).join('');
    if (shopTab === 'extras') body = D.CONSUMABLES.map(c => `<div class="item"><b>${esc(c.name)}</b><span>${esc(c.text)}. You have ${s.stock[c.id]}${s.stock[c.id] ? (s.armed[c.id] ? ', armed for the next race' : ', not armed') : ''}.</span><button class="go" data-act="buy" data-kind="consumable" data-id="${c.id}" ${s.chips < c.price ? 'disabled' : ''}>${c.price} chips</button></div>`).join('') +
      `<div class="item wide"><b>Items on the track</b><span>${Object.keys(D.ITEMS).map(id => `<img alt="" src="${icon(id)}" style="width:34px;height:34px;display:inline-block;vertical-align:middle"> <b style="font-size:14px">${esc(D.ITEMS[id].name)}</b>: ${esc(D.ITEMS[id].text)}`).join('<br>')}</span></div>`;
    $('shop').innerHTML = `<div class="top"><button class="icon" data-act="${pickState && pickState.fromPick ? 'backpick' : 'menu'}">Back</button>${chipsTag()}</div><h2>Garage</h2>
      <div class="tabs">${tabs.map(([id, n]) => `<button class="${shopTab === id ? 'on' : ''}" data-act="tab" data-id="${id}">${n}</button>`).join('')}</div>
      <div class="grid">${body}</div>`;
    show('shop');
  }
  function bar(v) { const n = Math.max(1, Math.min(5, Math.round((v - 0.8) / 0.08))); return '<b style="color:var(--gold);letter-spacing:-1px">' + '▮'.repeat(n) + '</b><b style="color:#3a3344;letter-spacing:-1px">' + '▮'.repeat(5 - n) + '</b>'; }

  // ---------- records and help ----------
  function renderRecords() {
    const s = store.s;
    const sect = T.DEFS.map(d => {
      const r = s.records[d.id] || { top: [] };
      return `<h3>${esc(d.name)}</h3><p class="stats-line">Best race ${fmtT(r.race)} · best lap ${fmtT(r.lap)}</p>` +
        (r.top.length ? '<table><tr><th>#</th><th>Degen</th><th>Time</th></tr>' + r.top.slice(0, 5).map((e, i) => `<tr><td>${i + 1}</td><td class="who"><img alt="" src="assets/cutouts/${esc(e.driver)}.webp">${esc(e.name)}</td><td>${fmtT(e.time)}</td></tr>`).join('') + '</table>' : '');
    }).join('');
    const days = Object.keys(s.daily).sort().reverse().slice(0, 7).map(k => { const d = s.daily[k]; return `<tr><td>${esc(k)}</td><td>${d.best ? ord(d.best.place) : '-'}</td><td>${d.best ? fmtT(d.best.time) : '-'}</td></tr>`; }).join('');
    $('records').innerHTML = `<div class="top"><button class="icon" data-act="menu">Back</button>${chipsTag()}</div><h2>Records</h2>
      <div class="card"><p>Races ${s.races} · wins ${s.wins} · battles won ${s.battle.wins} of ${s.battle.played} · chips earned ${s.earned}</p>
      <div class="trophies">${D.CLASSES.map(c => `<span>${esc(c.name)}: <b class="${s.trophies[c.id] || ''}">${s.trophies[c.id] || '-'}</b></span>`).join('')}</div></div>
      ${sect}${days ? '<h3>Daily challenge</h3><table><tr><th>Day</th><th>Best</th><th>Time</th></tr>' + days + '</table>' : ''}
      <div id="onlineRecs">${window.DPKOnline && window.DPKOnline.enabled ? '<h3>Online</h3><p class="stats-line">Loading...</p>' : '<p class="note">These records live on this device. An online board for everyone is built but switched off until the game is hosted.</p>'}</div>`;
    show('records');
    if (window.DPKOnline && window.DPKOnline.enabled) Promise.all(T.DEFS.map(d => window.DPKOnline.top('race-' + d.id))).then(all => {
      const el = $('onlineRecs'); if (!el) return;
      el.innerHTML = '<h3>Online</h3>' + T.DEFS.map((d, i) => '<p class="stats-line">' + esc(d.name) + ': ' + ((all[i].rows || []).slice(0, 5).map(r => esc(r.name) + ' ' + fmtT(r.ms / 1000)).join(' · ') || 'no times yet') + '</p>').join('');
    });
  }
  function renderHow() {
    $('howto').innerHTML = `<div class="top"><button class="icon" data-act="menu">Back</button></div><h2>How to play</h2>
      <div class="card"><ol class="how">
        <li><b>Gas is automatic.</b> Just steer. On a phone, hold the left and right arrows. On a laptop, use the arrow keys or A and D.</li>
        <li><b>Hop and drift.</b> Press HOP (Space or Shift) while turning, and keep holding it. Sparks go white, then teal, pink and gold. Let go for a boost: the longer the drift, the bigger the boost.</li>
        <li><b>Launch.</b> Tap HOP just before GO for a rocket start.</li>
        <li><b>Chips</b> on the road make your kart a little faster (up to 10) and pay out after the race. Getting hit drops some.</li>
        <li><b>Paper dice</b> roll you an item. Press ITEM (X or E) to use it. The further back you are, the better the rolls.</li>
        <li><b>Neon arrows</b> on the road are boost pads. Off the road is slow. On the pier, the water takes your chips.</li>
        <li><b>Degen Cup:</b> four races, points for every finish, a trophy for the top three.</li>
      </ol></div>
      <div class="card"><h3>The items</h3>${Object.keys(D.ITEMS).map(id => `<p style="display:flex;gap:10px;align-items:center;margin:6px 0"><img alt="" src="${icon(id)}" style="width:40px;height:40px"><span><b>${esc(D.ITEMS[id].name)}</b>: ${esc(D.ITEMS[id].text)}</span></p>`).join('')}</div>`;
    show('howto');
  }

  // ---------- clicks ----------
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    sound.start();
    const act = b.dataset.act, id = b.dataset.id;
    sound.ui();
    switch (act) {
      case 'menu': cup = null; renderMenu(); break;
      case 'pick': openPick(b.dataset.kind); break;
      case 'driver': store.equip('drivers', id); renderPick(); break;
      case 'kart': store.equip('karts', id); renderPick(); break;
      case 'shopdriver': shopTab = 'drivers'; pickState.fromPick = true; renderShop(); break;
      case 'backpick': pickState.fromPick = false; renderPick(); break;
      case 'cls': store.s.classId = id; store.save(); renderPick(); break;
      case 'track': pickState.track = id; renderPick(); break;
      case 'mirror': pickState.mirror = id === '1'; renderPick(); break;
      case 'arm': store.arm(id, !store.s.armed[id]); renderPick(); break;
      case 'start': startFromPick(); break;
      case 'again': startRace(Object.assign({}, ctx, { seed: ctx.kind === 'daily' ? ctx.seed : 0 })); break;
      case 'cupnext': cup.idx++; startRace({ kind: 'cup', trackId: cup.order[cup.idx], classId: cup.classId }); break;
      case 'cupend': cupEnd(); break;
      case 'shop': if (pickState) pickState.fromPick = false; renderShop(); break;
      case 'tab': shopTab = id; renderShop(); break;
      case 'buy': { const r = store.buy(b.dataset.kind, id); if (r.ok) sound.buy(); else sound.nope(); renderShop(); break; }
      case 'equip': store.equip(b.dataset.kind, id); renderShop(); break;
      case 'records': renderRecords(); break;
      case 'howto': renderHow(); break;
      case 'sound': store.s.muted = !store.s.muted; store.save(); sound.setMuted(store.s.muted); renderMenu(); break;
      case 'lowfx': store.s.lowfx = !store.s.lowfx; renderer.lowfx = store.s.lowfx; store.save(); renderMenu(); break;
    }
  });
  function pause() { if (mode !== 'race') return; mode = 'paused'; show('pause'); sound.music(false); }
  function resume() { if (mode !== 'paused') return; mode = 'race'; show(null); last = performance.now(); sound.music(true, race.player.lap === race.laps); }
  $('pausebtn').addEventListener('click', e => { e.stopPropagation(); pause(); });
  $('resume').addEventListener('click', resume);
  $('quit').addEventListener('click', () => { cup = null; renderMenu(); });
  $('restart').addEventListener('click', () => { if (ctx.kind === 'cup') { cup.idx = Math.max(0, cup.idx); } startRace(Object.assign({}, ctx)); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

  // ---------- keyboard ----------
  const KEYMAP = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowDown: 'brake', KeyS: 'brake', Space: 'drift', ShiftLeft: 'drift', ShiftRight: 'drift', KeyZ: 'drift', KeyX: 'use', KeyE: 'use', Enter: 'use', ControlLeft: 'use', ControlRight: 'use' };
  window.addEventListener('keydown', e => {
    if (e.target && e.target.tagName === 'INPUT') return;
    if ((e.code === 'KeyP' || e.code === 'Escape') && mode === 'race') { pause(); e.preventDefault(); return; }
    if ((e.code === 'KeyP' || e.code === 'Escape') && mode === 'paused') { resume(); e.preventDefault(); return; }
    const k = KEYMAP[e.code]; if (!k || mode !== 'race') return;
    keys[k] = true; e.preventDefault(); sound.start();
  });
  window.addEventListener('keyup', e => { const k = KEYMAP[e.code]; if (k) keys[k] = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

  // ---------- touch pads: each pad tracks its own pointers, so two thumbs work ----------
  for (const pad of document.querySelectorAll('.pad')) {
    const k = pad.dataset.k, held = new Set();
    const set = () => { keys[k] = held.size > 0; pad.classList.toggle('down', held.size > 0); };
    pad.addEventListener('pointerdown', e => { e.preventDefault(); sound.start(); held.add(e.pointerId); try { pad.setPointerCapture(e.pointerId); } catch (x) { } set(); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(ev, e => { held.delete(e.pointerId); set(); });
    pad.addEventListener('contextmenu', e => e.preventDefault());
  }

  // ---------- size ----------
  function fit() { renderer.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1); }
  window.addEventListener('resize', fit);

  // ---------- go ----------
  (async function boot() {
    fit();
    const fontsReady = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    await Promise.race([Promise.all([loadImages(), fontsReady]), new Promise(r => setTimeout(r, 12000))]); // never hang on a slow picture
    $('loadtext').textContent = 'Laying out the tracks';
    await new Promise(r => setTimeout(r, 30));
    getTrack(T.DEFS[0].id, false);
    $('loading').hidden = true;
    renderMenu();
    requestAnimationFrame(frame);
  })();

  // handy for tests and for poking at it from the console
  const api = window.DPKGame = { auto: false, store, get race() { return race; }, get mode() { return mode; }, keys, startRace, finishRace, renderMenu, openPick, startFromPick, get cup() { return cup; }, renderer };
})();
