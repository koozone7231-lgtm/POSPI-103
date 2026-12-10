import { icon } from './icons.js';
import { esc, price, pct, num, trendClass } from '../utils/format.js';
import { changeRate } from '../utils/calculations.js';

const PALETTE = ['#3b82f6', '#8b5cf6', '#06b6d4', '#f59e0b', '#ec4899', '#10b981', '#f97316', '#6366f1'];

/** 기업별 고정 색(로고·비교 차트 공용) */
export const colorOf = (company) => PALETTE[[...(company?.ticker || 'X')].reduce((s, ch) => s + ch.charCodeAt(0), 0) % PALETTE.length];

export function logo(company, size = 'md') {
  const color = colorOf(company);
  if (company?.logoUrl) {
    return `<span class="logo logo-${size}"><img src="${esc(company.logoUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" /><b style="background:${color}">${esc((company.name || '?').slice(0, 1))}</b></span>`;
  }
  return `<span class="logo logo-${size}"><b style="background:${color}">${esc((company?.name || '?').slice(0, 1))}</b></span>`;
}

export function changeBadge(rate) {
  return `<span class="chg ${trendClass(rate)}">${pct(rate)}</span>`;
}

/** 대시보드의 간단한 순위 행 */
export function miniRow(c, value) {
  const r = changeRate(c);
  return `
    <a class="mini-row" href="#/company/${c.id}">
      ${logo(c, 'sm')}
      <span class="mini-name"><b>${esc(c.name)}</b><small>${esc(c.ticker)}</small></span>
      <span class="mini-val"><b>${value ?? price(c.currentPrice)}</b>${changeBadge(r)}</span>
    </a>`;
}

/** 모바일 거래소 카드 */
export function stockCard(c) {
  const r = changeRate(c);
  return `
    <a class="stock-card" href="#/company/${c.id}">
      <div class="stock-card-top">
        ${logo(c)}
        <div class="stock-card-name"><b>${esc(c.name)}</b><small>${esc(c.ticker)} · ${esc(c.sector || '')}</small></div>
        ${c.status === 'halted' ? `<span class="pill pill-down">${icon('ban')}거래정지</span>` : ''}
      </div>
      <div class="stock-card-bottom">
        <div><small>현재가</small><b class="${trendClass(r)}">${price(c.currentPrice)}</b></div>
        <div><small>변동률</small>${changeBadge(r)}</div>
        <div><small>거래량</small><b>${num(c.volumeToday)}</b></div>
        <div><small>종합점수</small><b>${Number(c.compositeScore).toFixed(1)}</b></div>
      </div>
    </a>`;
}
