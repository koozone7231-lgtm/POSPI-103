import './styles/main.css';
import './styles/dashboard.css';
import './styles/exchange.css';
import './styles/management.css';
import './styles/responsive.css';

import { MODE, APP } from './config.js';
import { loadBackend } from './services/backend.js';
import { store, on, startRealtime, stopRealtime, isAdmin, myCompany } from './services/realtime.js';
import { renderSidebar } from './components/sidebar.js';
import { renderHeader, headerStatus, demoBanner } from './components/header.js';
import { renderIcons, icon } from './components/icons.js';
import { toast, toastError } from './components/notification.js';
import { destroyCharts, rethemeCharts } from './components/stock-chart.js';
import { initTheme } from './utils/theme.js';
import { money } from './utils/format.js';
import { renderLogin } from './pages/login.js';
import dashboard from './pages/dashboard.js';
import exchange from './pages/exchange.js';
import company from './pages/company.js';
import management from './pages/management.js';
import portfolio from './pages/portfolio.js';
import ranking from './pages/ranking.js';
import feed from './pages/feed.js';
import admin from './pages/admin.js';

const app = document.getElementById('app');

const ROUTES = [
  { pattern: /^\/$/, page: dashboard, nav: '/' },
  { pattern: /^\/exchange$/, page: exchange, nav: '/exchange' },
  { pattern: /^\/company\/([\w-]+)$/, page: company, nav: '/exchange' },
  { pattern: /^\/management$/, page: management, nav: '/management' },
  { pattern: /^\/portfolio$/, page: portfolio, nav: '/portfolio' },
  { pattern: /^\/ranking$/, page: ranking, nav: '/ranking' },
  { pattern: /^\/feed$/, page: feed, nav: '/feed' },
  { pattern: /^\/admin$/, page: admin, nav: '/admin', admin: true },
];

let cleanupPage = null;
let shellMounted = false;
let offShell = [];

function currentPath() {
  const h = location.hash.replace(/^#/, '') || '/';
  return h.split('?')[0];
}

function mountShell() {
  app.innerHTML = `
    <div class="layout ${MODE === 'demo' ? 'is-demo' : ''}">
      <div id="sidebar-slot"></div>
      <div class="main-col">
        ${MODE === 'demo' ? demoBanner() : ''}
        <div class="offline-banner" id="offline-banner" hidden>${icon('wifi-off')} 서버와 연결이 끊겼습니다. 다시 연결되면 자동으로 최신 데이터로 동기화합니다.</div>
        <div id="header-slot"></div>
        <main id="page" class="page"></main>
      </div>
    </div>`;
  shellMounted = true;

  app.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-action]');
    if (!a) return;
    const act = a.dataset.action;
    if (act === 'logout') {
      await store.backend.signOut();
      location.hash = '#/';
    } else if (act === 'open-sidebar') document.body.classList.add('sidebar-open');
    else if (act === 'close-sidebar') document.body.classList.remove('sidebar-open');
  });

  offShell.forEach((f) => f());
  offShell = [
    on('*', (key) => {
      if (['settings', 'connected', 'profile'].includes(key)) updateHeader();
      if (key === 'companies' || key === 'profile') updateSidebarUser();
    }),
    on('connected', (ok) => {
      const b = document.getElementById('offline-banner');
      if (b) b.hidden = ok;
    }),
    on('resync', () => toast('다시 연결되었습니다. 최신 데이터로 동기화했습니다.', 'success')),
  ];
}

function updateHeader() {
  const st = document.getElementById('topbar-status');
  if (st) st.innerHTML = headerStatus({ settings: store.settings, connected: store.connected, mode: MODE });
  const cash = document.getElementById('topbar-cash');
  if (cash && store.profile && store.profile.role !== 'admin') cash.innerHTML = `<span class="muted hide-sm">보유 현금</span><b>${money(store.profile.cash)}</b><small>원</small>`;
  renderIcons();
}

let lastSidebarKey = '';
function updateSidebarUser(force = false) {
  const nav = ROUTES.find((r) => r.pattern.test(currentPath()))?.nav || '/';
  const c = myCompany();
  const key = `${nav}|${store.profile?.nickname}|${c?.id}|${isAdmin()}`;
  if (!force && key === lastSidebarKey) return;
  lastSidebarKey = key;
  document.getElementById('sidebar-slot').innerHTML = renderSidebar({ current: nav, isAdmin: isAdmin(), nickname: store.profile?.nickname, company: c });
  renderIcons();
}

function route() {
  if (!store.profile) return;
  if (!shellMounted) mountShell();
  document.body.classList.remove('sidebar-open');
  const path = currentPath();
  let match = null;
  let params = [];
  for (const r of ROUTES) {
    const m = path.match(r.pattern);
    if (m) { match = r; params = m.slice(1); break; }
  }
  if (!match || (match.admin && !isAdmin())) {
    location.hash = '#/';
    return;
  }
  const pageEl = document.getElementById('page');
  if (cleanupPage) { try { cleanupPage(); } catch (e) { console.error(e); } }
  destroyCharts(pageEl);
  pageEl.innerHTML = '';
  pageEl.scrollTop = 0;
  window.scrollTo(0, 0);
  document.getElementById('header-slot').innerHTML = renderHeader({
    title: match.page.title, profile: store.profile, settings: store.settings, connected: store.connected, mode: MODE,
  });
  updateSidebarUser(true);
  document.title = `${match.page.title} · ${APP.name}`;
  try {
    cleanupPage = match.page.mount(pageEl, ...params) || null;
  } catch (e) {
    console.error(e);
    pageEl.innerHTML = `<div class="empty">${icon('circle-alert')}<p>화면을 표시하는 중 오류가 발생했습니다.</p></div>`;
  }
  renderIcons();
}

async function onUser(user) {
  store.user = user;
  if (!user) {
    stopRealtime();
    if (cleanupPage) cleanupPage();
    cleanupPage = null;
    shellMounted = false;
    store.profile = null;
    renderLogin(app, { backend: store.backend, onDone: () => onUser(store.user) });
    return;
  }
  let profile = null;
  try {
    profile = await store.backend.getMyProfile();
  } catch (e) {
    toastError(e);
  }
  if (!profile) {
    renderLogin(app, { backend: store.backend, complete: true, user, onDone: () => onUser(store.user) });
    return;
  }
  if (profile.suspended) {
    toast('정지된 계정입니다. 관리자에게 문의하세요.', 'error', 6000);
    await store.backend.signOut();
    return;
  }
  store.profile = profile;
  startRealtime(user.uid);
  shellMounted = false;
  route();
}

initTheme();
window.addEventListener('sx-theme', rethemeCharts);

async function boot() {
  app.innerHTML = `<div class="splash"><div class="brand-mark big">${icon('chart-line')}</div><p>POSPI 103 불러오는 중…</p></div>`;
  renderIcons();
  try {
    store.backend = await loadBackend();
    await store.backend.init();
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="splash"><p>초기화에 실패했습니다: ${e.message}</p></div>`;
    return;
  }
  window.addEventListener('hashchange', route);
  store.backend.onAuth(onUser);
}

boot();
