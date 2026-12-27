(() => {
  'use strict';

  const appShell = document.getElementById('app-shell');
  const entryScreen = document.getElementById('entry-screen');
  const dashboardScreen = document.getElementById('dashboard-screen');
  const floorScreen = document.getElementById('floor-screen');
  const floorList = document.getElementById('floor-list');
  const enterButton = document.getElementById('enter-lounge');
  const backButton = document.getElementById('back-to-entry');
  const connectButton = document.getElementById('connect-wallet');
  const walletStatus = document.getElementById('wallet-live-status');
  const statusRegion = document.getElementById('status-region');
  const donateButton = document.getElementById('donate-button');
  const viewHistory = document.getElementById('view-history');
  const viewEvent = document.getElementById('view-event');
  const donationDialog = document.getElementById('donation-dialog');
  const closeDonation = document.getElementById('close-donation');
  const confirmDonation = document.getElementById('confirm-donation');
  const customAmount = document.getElementById('custom-amount');
  const toast = document.getElementById('toast');
  const telegramSessionCopy = document.getElementById('telegram-session-copy');
  const telegramUserCopy = document.getElementById('telegram-user-copy');
  const amountOptions = [...document.querySelectorAll('.amount-option')];
  const telegram = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  const authEndpoint = document.querySelector('meta[name="telegram-auth-endpoint"]')?.content || '/api/telegram/auth';
  const walletConnectUrl = document.querySelector('meta[name="wallet-connect-url"]')?.content || '';
  let transitionRunning = false;
  let toastTimer;
  let walletState = 'disconnected';
  let telegramSession = null;

  function haptic(type = 'impact', style = 'light') {
    try {
      const feedback = telegram && telegram.HapticFeedback;
      if (!feedback) return;
      if (type === 'notification') feedback.notificationOccurred(style);
      else if (type === 'selection') feedback.selectionChanged();
      else feedback.impactOccurred(style);
    } catch (_) {
      // Haptics are enhancement-only and must never block the task.
    }
  }

  function setTelegramTheme() {
    if (!telegram) return;
    const params = telegram.themeParams || {};
    const root = document.documentElement;
    const map = {
      '--tg-theme-bg-color': params.bg_color,
      '--tg-theme-text-color': params.text_color,
      '--tg-theme-hint-color': params.hint_color,
      '--tg-theme-link-color': params.link_color,
      '--tg-theme-button-color': params.button_color,
      '--tg-theme-button-text-color': params.button_text_color
    };
    Object.entries(map).forEach(([key, value]) => { if (value) root.style.setProperty(key, value); });
  }

  function telegramReady() {
    if (!telegram) {
      telegramSessionCopy.textContent = 'Standalone browser preview. Telegram authentication is unavailable here.';
      return;
    }
    setTelegramTheme();
    if (typeof telegram.ready === 'function') telegram.ready();
    if (!telegram.isExpanded && typeof telegram.expand === 'function') telegram.expand();
    if (typeof telegram.onEvent === 'function') telegram.onEvent('themeChanged', setTelegramTheme);
    if (typeof telegram.onEvent === 'function') telegram.onEvent('viewportChanged', (event) => {
      if (event?.isStateStable !== false) {
        const stableHeight = telegram.viewportStableHeight || telegram.viewportHeight;
        if (stableHeight) document.documentElement.style.setProperty('--tg-stable-height', `${stableHeight}px`);
      }
    });
    if (telegram.BackButton) telegram.BackButton.hide();
    telegramSessionCopy.textContent = 'Telegram session detected. Signed init data is ready for secure server validation.';
    const user = telegram.initDataUnsafe && telegram.initDataUnsafe.user;
    telegramUserCopy.textContent = user ? `Telegram user detected: ${user.first_name || ''}${user.last_name ? ` ${user.last_name}` : ''}. Identity must still be validated on the server.` : 'Telegram session detected; user identity is awaiting server validation.';
    authenticateTelegramSession();
  }

  async function authenticateTelegramSession() {
    if (!telegram || !telegram.initData) return;
    try {
      const response = await fetch(authEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ initData: telegram.initData })
      });
      if (!response.ok) throw new Error(`auth_${response.status}`);
      telegramSession = await response.json();
      telegramUserCopy.textContent = telegramSession.user?.first_name ? `Authenticated as ${telegramSession.user.first_name}.` : 'Telegram session authenticated.';
    } catch (_) {
      // Static preview has no auth server. Keep the app usable, but never call this authenticated.
      telegramUserCopy.textContent = 'Telegram session detected. Backend validation is required before trusting identity or funds.';
    }
  }

  function setTelegramDashboardControls(isDashboard) {
    if (!telegram) return;
    if (isDashboard) {
      if (telegram.BackButton) {
        telegram.BackButton.show();
        telegram.BackButton.offClick(showEntry);
        telegram.BackButton.onClick(showEntry);
      }
      if (telegram.MainButton) telegram.MainButton.hide();
    } else {
      if (telegram.BackButton) telegram.BackButton.hide();
      telegram.MainButton.hide();
    }
  }

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 3400);
  }

  function showStatus(message, type = 'error') {
    statusRegion.innerHTML = '';
    const status = document.createElement('p');
    status.className = `status-message ${type === 'success' ? 'status-message--success' : ''}`;
    status.textContent = message;
    statusRegion.append(status);
  }

  function clearStatus() { statusRegion.innerHTML = ''; }

  const DEFAULT_GAMES = [{ id: 'lanes', name: 'Degen Park Lanes', tag: 'Bowling \u00b7 1 to 4 players \u00b7 live in your group', path: '/lanes/', live: true }];
  const FACES = ['dicey', 'cryptodiva', 'kham'];
  function esc(v) { return String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
  function renderFloor(games) {
    const cards = games.map((g) => g.live
      ? `<a class="gcard" href="${esc(g.path)}"><span class="art">${g.id === 'lanes' ? FACES.map((f) => `<img src="/lanes/assets/thumbs/${f}.jpg" alt="">`).join('') : ''}</span><span><h3>${esc(g.name)}</h3><p>${esc(g.tag)}</p><span class="go">Play &rsaquo;</span></span><span class="badge live">LIVE</span></a>`
      : `<div class="gcard soon"><span class="art">?</span><span><h3>${esc(g.name)}</h3><p>${esc(g.tag || 'Coming soon.')}</p></span><span class="badge soon">SOON</span></div>`);
    cards.push(`<button class="gcard" type="button" id="open-lounge"><span class="art lounge"></span><span><h3>The Lounge</h3><p>Group pot, rains and sponsored nights. Preview only, no real money moves.</p><span class="go">Step in &rsaquo;</span></span></button>`);
    cards.push(`<div class="gcard soon"><span class="art">?</span><span><h3>Next table</h3><p>More games are on the way. The chairs are warm.</p></span><span class="badge soon">SOON</span></div>`);
    floorList.innerHTML = cards.join('');
    document.getElementById('open-lounge').addEventListener('click', showDashboard);
  }
  function loadGames() {
    renderFloor(DEFAULT_GAMES);
    fetch('/api/games').then((r) => r.ok ? r.json() : null).then((j) => { if (j && Array.isArray(j.games) && j.games.length) renderFloor(j.games); }).catch(() => {});
  }

  function showFloor() {
    entryScreen.hidden = true;
    dashboardScreen.hidden = true;
    floorScreen.hidden = false;
    floorScreen.classList.add('dashboard-enter');
    window.setTimeout(() => floorScreen.classList.remove('dashboard-enter'), 1100);
    try { sessionStorage.setItem('dv_entered', '1'); } catch (_) { /* private mode */ }
    if (telegram && telegram.BackButton) { telegram.BackButton.show(); telegram.BackButton.offClick(showDashboard); telegram.BackButton.offClick(showFloor); telegram.BackButton.onClick(showEntry); }
    if (telegram && telegram.MainButton) telegram.MainButton.hide();
    clearStatus();
    window.scrollTo({ top: 0 });
  }

  function showDashboard() {
    entryScreen.hidden = true;
    floorScreen.hidden = true;
    dashboardScreen.hidden = false;
    dashboardScreen.classList.add('dashboard-enter');
    if (telegram && telegram.BackButton) { telegram.BackButton.show(); telegram.BackButton.offClick(showEntry); telegram.BackButton.onClick(showFloor); }
    haptic('impact', 'medium');
    window.setTimeout(() => dashboardScreen.classList.remove('dashboard-enter'), 1100);
    window.scrollTo({ top: 0 });
  }

  function startTransition() {
    if (transitionRunning) return;
    transitionRunning = true;
    haptic('selection');
    enterButton.disabled = true;
    appShell.classList.add('transitioning');
    const revealDelay = 1950;
    window.setTimeout(showFloor, revealDelay);
    window.setTimeout(() => {
      appShell.classList.remove('transitioning');
      transitionRunning = false;
      enterButton.disabled = false;
    }, revealDelay + 700);
  }

  function showEntry() {
    if (transitionRunning) return;
    dashboardScreen.hidden = true;
    floorScreen.hidden = true;
    entryScreen.hidden = false;
    clearStatus();
    setTelegramDashboardControls(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    enterButton.focus({ preventScroll: true });
  }

  function setWalletVisual(state, address = '') {
    walletState = state;
    walletStatus.classList.toggle('is-connected', state === 'connected');
    walletStatus.classList.toggle('is-error', state === 'error');
    walletStatus.textContent = state === 'connected' ? `Connected · ${address || '0x84A9…C2D1'}` : state === 'loading' ? 'Connecting…' : state === 'error' ? 'Connection failed' : 'Not connected';
    connectButton.setAttribute('aria-label', state === 'connected' ? 'Disconnect wallet' : state === 'error' ? 'Retry wallet connection' : 'Connect wallet');
    connectButton.classList.toggle('is-loading', state === 'loading');
    connectButton.setAttribute('aria-busy', String(state === 'loading'));
  }

  function connectWallet() {
    if (walletState === 'loading') return;
    if (walletState === 'connected') {
      setWalletVisual('disconnected');
      showToast('Wallet disconnected.');
      return;
    }
    clearStatus();
    setWalletVisual('loading');
    haptic('impact', 'light');
    requestWalletConnection();
  }

  async function requestWalletConnection() {
    try {
      if (window.DegenPotChain && window.DegenPotChain.isConfigured()) {
        const client = await window.DegenPotChain.connectWallet();
        setWalletVisual('connected', `${client.address.slice(0, 6)}…${client.address.slice(-4)}`);
        showStatus('Wallet connected on the configured pot network.', 'success');
        haptic('notification', 'success');
        return;
      }
      const provider = window.ethereum;
      if (provider && typeof provider.request === 'function') {
        const accounts = await provider.request({ method: 'eth_requestAccounts' });
        const address = accounts && accounts[0];
        if (!address) throw new Error('no_account');
        setWalletVisual('connected', `${address.slice(0, 6)}…${address.slice(-4)}`);
        showStatus('Wallet connected. Contribution tracking is ready.', 'success');
        haptic('notification', 'success');
        return;
      }
      if (telegram && walletConnectUrl && typeof telegram.openLink === 'function') {
        telegram.openLink(walletConnectUrl);
        setWalletVisual('disconnected');
        showStatus('Wallet link opened. Return here after approving the connection.');
        return;
      }
      throw new Error('provider_unavailable');
    } catch (_) {
      setWalletVisual('error');
      showStatus('No compatible wallet was found. Open this Mini App from a wallet-enabled Telegram client or install a browser wallet, then retry.');
      haptic('notification', 'error');
    }
  }

  function openDonation() {
    if (typeof donationDialog.showModal === 'function') {
      donationDialog.showModal();
      customAmount.focus();
    } else showToast('Donation preview is available in a modern browser.');
  }

  function closeDonationDialog() { if (donationDialog.open) donationDialog.close(); }

  function confirmContribution() {
    const amount = Number(customAmount.value);
    if (!Number.isFinite(amount) || amount <= 0) {
      customAmount.focus();
      showToast('Enter a contribution amount greater than zero.');
      return;
    }
    closeDonationDialog();
    showStatus(`Contribution preview ready for $${amount.toFixed(2)}. No transaction was sent.`, 'success');
    showToast(`Contribution preview: $${amount.toFixed(2)}`);
  }

  enterButton.addEventListener('click', startTransition);
  backButton.addEventListener('click', showFloor);
  document.getElementById('back-to-floor').addEventListener('click', showFloor);
  connectButton.addEventListener('click', connectWallet);
  donateButton.addEventListener('click', openDonation);
  viewHistory.addEventListener('click', () => showToast('Full contribution history would open here.'));
  viewEvent.addEventListener('click', () => showToast('Sponsored event details would open here.'));
  closeDonation.addEventListener('click', closeDonationDialog);
  confirmDonation.addEventListener('click', confirmContribution);
  amountOptions.forEach((button) => button.addEventListener('click', () => { customAmount.value = button.dataset.amount; customAmount.focus(); }));
  donationDialog.addEventListener('click', (event) => { if (event.target === donationDialog) closeDonationDialog(); });

  setWalletVisual('disconnected');
  telegramReady();
  loadGames();
  const who = telegram && telegram.initDataUnsafe && telegram.initDataUnsafe.user;
  if (who && who.first_name) document.getElementById('floor-who').textContent = `Evening, ${who.first_name}. Pick a table. The house is watching.`;
  // coming back from a game skips the doors
  try { if (sessionStorage.getItem('dv_entered') === '1') showFloor(); } catch (_) { /* fine */ }
})();
