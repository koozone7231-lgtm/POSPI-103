import { store, on, isFounderOf } from '../services/realtime.js';
import { icon, renderIcons } from '../components/icons.js';
import { logo, changeBadge, stockCard } from '../components/stock-card.js';
import { openTradeModal } from '../components/trade-modal.js';
import { esc, price, num, trendClass } from '../utils/format.js';
import { changeRate } from '../utils/calculations.js';

const SORTS = [
  { key: 'gain', label: '상승률순', fn: (a, b) => changeRate(b) - changeRate(a) },
  { key: 'loss', label: '하락률순', fn: (a, b) => changeRate(a) - changeRate(b) },
  { key: 'volume', label: '거래량순', fn: (a, b) => (b.volumeToday || 0) - (a.volumeToday || 0) },
  { key: 'price', label: '현재 주가순', fn: (a, b) => b.currentPrice - a.currentPrice },
  { key: 'score', label: '기업 종합 점수순', fn: (a, b) => b.compositeScore - a.compositeScore },
];

export default {
  title: '주식 거래소',
  mount(el) {
    let q = '';
    let sort = sessionStorage.getItem('sx-ex-sort') || 'gain';
    el.innerHTML = `
      <div class="toolbar">
        <div class="search">${icon('search')}<input class="input" id="ex-q" placeholder="기업명, 종목 코드, 창업자, 사업 분야 검색" autocomplete="off" /></div>
        <label class="select-wrap">${icon('arrow-up-down')}
          <select class="input" id="ex-sort">${SORTS.map((s) => `<option value="${s.key}" ${s.key === sort ? 'selected' : ''}>${s.label}</option>`).join('')}</select>
        </label>
      </div>
      <div class="card table-card">
        <table class="table ex-table">
          <thead><tr>
            <th>기업</th><th>창업자</th><th class="r">현재 주가</th><th class="r">변동률</th><th class="r">거래량</th><th class="r">종합 점수</th><th class="r">잔여 물량</th><th></th>
          </tr></thead>
          <tbody id="ex-body"></tbody>
        </table>
        <div class="stock-cards" id="ex-cards"></div>
      </div>`;

    const draw = () => {
      const needle = q.trim().toLowerCase();
      const list = store.companies
        .filter((c) => c.status !== 'pending')
        .filter((c) => !needle || [c.name, c.ticker, c.sector, ...(c.founders || []).map((f) => f.nickname)].some((v) => String(v || '').toLowerCase().includes(needle)))
        .sort(SORTS.find((s) => s.key === sort).fn);
      el.querySelector('#ex-body').innerHTML = list.map((c) => {
        const r = changeRate(c);
        const mine = isFounderOf(c.id);
        return `
          <tr data-go="${c.id}">
            <td><div class="cell-company">${logo(c)}<div><b>${esc(c.name)}</b><small>${esc(c.ticker)} · ${esc(c.sector || '-')}</small></div>${c.status === 'halted' ? `<span class="pill pill-down">거래정지</span>` : ''}${mine ? '<span class="pill pill-accent">내 기업</span>' : ''}</div></td>
            <td class="founders-cell">${(c.founders || []).map((f) => esc(f.nickname)).join(', ') || '<span class="muted">-</span>'}</td>
            <td class="r num ${trendClass(r)}"><b>${price(c.currentPrice)}</b></td>
            <td class="r">${changeBadge(r)}</td>
            <td class="r num">${num(c.volumeToday)}</td>
            <td class="r num"><span class="score">${Number(c.compositeScore).toFixed(1)}</span></td>
            <td class="r num muted">${num(c.exchangeShares)}</td>
            <td class="r"><button class="btn btn-sm ${mine ? 'btn-ghost' : 'btn-primary'}" data-trade="${c.id}" ${mine || c.status !== 'approved' ? 'disabled' : ''}>${mine ? '거래 불가' : '주문'}</button></td>
          </tr>`;
      }).join('') || `<tr><td colspan="8" class="empty-sm">${needle ? '검색 결과가 없습니다.' : '상장된 기업이 없습니다.'}</td></tr>`;
      el.querySelector('#ex-cards').innerHTML = list.map(stockCard).join('') || '<p class="empty-sm">표시할 기업이 없습니다.</p>';
      renderIcons();
    };

    el.querySelector('#ex-q').addEventListener('input', (e) => { q = e.target.value; draw(); });
    el.querySelector('#ex-sort').addEventListener('change', (e) => { sort = e.target.value; sessionStorage.setItem('sx-ex-sort', sort); draw(); });
    el.querySelector('#ex-body').addEventListener('click', (e) => {
      const t = e.target.closest('[data-trade]');
      if (t) { e.stopPropagation(); openTradeModal(t.dataset.trade); return; }
      const row = e.target.closest('[data-go]');
      if (row) location.hash = `#/company/${row.dataset.go}`;
    });
    draw();
    const offs = [on('companies', draw), on('profile', draw)];
    return () => offs.forEach((f) => f());
  },
};
