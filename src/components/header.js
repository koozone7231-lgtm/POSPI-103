import { icon } from './icons.js';
import { themeToggle } from '../utils/theme.js';
import { esc, money, MARKET_STATUS } from '../utils/format.js';
import { kstDate } from '../utils/calculations.js';

export function headerStatus({ settings, connected, mode }) {
  const st = MARKET_STATUS[settings?.status || 'preparing'];
  const day = settings?.currentDay;
  let dayText = '';
  if (day) {
    const closed = day.voteProcessedAt || day.voteClosedAt;
    dayText = `${day.dayNumber}일차 · ${closed ? '투표 마감됨' : `투표 마감 ${settings.voteCloseTime}`}`;
    const closeAt = kstDate(day.date, settings.voteCloseTime);
    if (!closed && Date.now() > closeAt.getTime()) dayText = `${day.dayNumber}일차 · 집계 대기`;
  }
  return `
    <span class="pill pill-${st.cls}"><span class="dot"></span>${st.label}</span>
    ${dayText ? `<span class="pill pill-muted hide-sm">${icon('calendar-days')}${esc(dayText)}</span>` : ''}
    ${settings?.votingPaused ? `<span class="pill pill-warn hide-sm">${icon('pause')}투표 정지</span>` : ''}
    <span class="conn ${connected ? 'ok' : 'bad'}" title="${connected ? '실시간 연결됨' : '연결 끊김 — 다시 연결 중'}">
      ${icon(connected ? 'wifi' : 'wifi-off')}<span class="hide-sm">${mode === 'demo' ? '로컬 데모' : connected ? '실시간' : '재연결 중'}</span>
    </span>`;
}

export function renderHeader({ title, profile, settings, connected, mode }) {
  return `
    <header class="topbar">
      <button class="icon-btn menu-btn" data-action="open-sidebar" aria-label="메뉴">${icon('menu')}</button>
      <h1 class="page-title">${esc(title)}</h1>
      <div class="topbar-status" id="topbar-status">${headerStatus({ settings, connected, mode })}</div>
      <div class="topbar-cash" id="topbar-cash">
        ${profile && (profile.role !== 'admin' || profile.classroomId) ? `<span class="muted hide-sm">보유 현금</span><b>${money(profile.cash)}</b><small>원</small>` : ''}
      </div>
      ${themeToggle()}
    </header>`;
}

export function demoBanner() {
  return `
    <div class="demo-banner">
      ${icon('info')}
      <span><b>로컬 데모 모드</b> — 데이터가 이 브라우저에만 저장되며, 다른 사용자와의 실시간 거래는 불가능합니다. 실제 운영은 Firebase 설정 후 사용하세요.</span>
    </div>`;
}
