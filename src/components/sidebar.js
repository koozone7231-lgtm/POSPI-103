import { icon } from './icons.js';
import { esc } from '../utils/format.js';
import { APP } from '../config.js';

export const NAV = [
  { path: '/', label: '대시보드', icon: 'layout-dashboard', mobile: true },
  { path: '/exchange', label: '주식 거래소', short: '거래소', icon: 'candlestick-chart', mobile: true },
  { path: '/management', label: '기업 경영 센터', short: '경영', icon: 'briefcase-business', mobile: true },
  { path: '/portfolio', label: '내 포트폴리오', short: '포트폴리오', icon: 'wallet', mobile: true },
  { path: '/ranking', label: '순위', icon: 'trophy', mobile: true },
  { path: '/feed', label: '공지·거래 피드', icon: 'rss' },
  { path: '/admin', label: '관리자', icon: 'shield', admin: true },
];

export function renderSidebar({ current, isAdmin, nickname, company }) {
  const items = NAV.filter((n) => !n.admin || isAdmin);
  return `
    <aside class="sidebar" id="sidebar">
      <a href="#/" class="brand">
        <span class="brand-mark">${icon('chart-line')}</span>
        <span class="brand-text"><b>STARTUP</b> EXCHANGE</span>
      </a>
      <nav class="side-nav">
        ${items.map((n) => `
          <a href="#${n.path}" class="side-link ${current === n.path ? 'active' : ''}">
            ${icon(n.icon)}<span>${n.label}</span>
          </a>`).join('')}
      </nav>
      <div class="side-foot">
        <div class="side-user">
          <div class="avatar">${esc((nickname || '?').slice(0, 1))}</div>
          <div class="side-user-info">
            <b>${esc(nickname || '')}</b>
            <small>${company ? `${esc(company.name)} 공동 창업자` : isAdmin ? '관리자' : '투자자'}</small>
          </div>
        </div>
        <button class="btn btn-ghost btn-sm w-full" data-action="logout">${icon('log-out')} 로그아웃</button>
        <p class="slogan">${APP.slogan}</p>
      </div>
    </aside>
    <div class="sidebar-scrim" data-action="close-sidebar"></div>
    <nav class="bottom-nav">
      ${items.filter((n) => n.mobile).map((n) => `
        <a href="#${n.path}" class="bottom-link ${current === n.path ? 'active' : ''}">${icon(n.icon)}<span>${n.short || n.label}</span></a>`).join('')}
    </nav>`;
}
