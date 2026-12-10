import { store, on } from '../services/realtime.js';
import { icon, renderIcons } from '../components/icons.js';
import { logo, changeBadge } from '../components/stock-card.js';
import { esc, money, num, pct, signed, trendClass } from '../utils/format.js';
import { totalReturn } from '../utils/calculations.js';

const INV_SORTS = [
  { key: 'totalAssets', label: '총자산' },
  { key: 'returnRate', label: '수익률' },
  { key: 'realizedPnl', label: '실현 손익' },
];
const CO_SORTS = [
  { key: 'score', label: '종합 점수', fn: (c) => c.compositeScore },
  { key: 'growth', label: '성장률', fn: (c) => (c.compositeScore - 50) / 50 },
  { key: 'return', label: '주가 상승률', fn: (c) => totalReturn(c) },
  { key: 'volume', label: '거래량', fn: (c) => c.volumeTotal || 0 },
];

const medal = (i) => (i < 3 ? `<span class="medal m${i + 1}">${i + 1}</span>` : `<span class="rank">${i + 1}</span>`);

export default {
  title: '순위',
  mount(el) {
    let inv = 'totalAssets';
    let co = 'score';
    let rows = [];
    el.innerHTML = `
      <section class="grid-2">
        <div class="card">
          <div class="card-head"><h3>${icon('trophy')} 투자자 순위</h3><div class="seg seg-sm" id="r-inv">${INV_SORTS.map((s) => `<button data-k="${s.key}" class="${s.key === inv ? 'active' : ''}">${s.label}</button>`).join('')}</div></div>
          <div id="r-inv-list" class="rank-list"><p class="empty-sm">불러오는 중…</p></div>
          <p class="muted small">닉네임·총자산·수익률만 공개됩니다. 창업자 지분은 총자산에 포함되지 않습니다.</p>
        </div>
        <div class="card">
          <div class="card-head"><h3>${icon('building-2')} 기업 순위</h3><div class="seg seg-sm" id="r-co">${CO_SORTS.map((s) => `<button data-k="${s.key}" class="${s.key === co ? 'active' : ''}">${s.label}</button>`).join('')}</div></div>
          <div id="r-co-list" class="rank-list"></div>
        </div>
      </section>`;

    const drawInv = () => {
      const sorted = [...rows].sort((a, b) => b[inv] - a[inv]);
      el.querySelector('#r-inv-list').innerHTML = sorted.map((r, i) => `
        <div class="rank-row ${r.uid === store.user.uid ? 'me' : ''}">
          ${medal(i)}
          <span class="avatar sm">${esc(r.nickname.slice(0, 1))}</span>
          <span class="rank-name"><b>${esc(r.nickname)}</b>${r.uid === store.user.uid ? '<small>나</small>' : ''}</span>
          <span class="rank-val">
            <b>${inv === 'returnRate' ? pct(r.returnRate) : inv === 'realizedPnl' ? signed(r.realizedPnl) : money(r.totalAssets)}</b>
            <small class="${trendClass(r.returnRate)}">${inv === 'returnRate' ? money(r.totalAssets) : pct(r.returnRate)}</small>
          </span>
        </div>`).join('') || '<p class="empty-sm">순위 정보가 없습니다.</p>';
    };
    const drawCo = () => {
      const s = CO_SORTS.find((x) => x.key === co);
      const list = store.companies.filter((c) => c.status !== 'pending').sort((a, b) => s.fn(b) - s.fn(a));
      el.querySelector('#r-co-list').innerHTML = list.map((c, i) => `
        <a class="rank-row" href="#/company/${c.id}">
          ${medal(i)}${logo(c, 'sm')}
          <span class="rank-name"><b>${esc(c.name)}</b><small>${esc(c.ticker)}</small></span>
          <span class="rank-val">
            <b>${co === 'score' ? Number(c.compositeScore).toFixed(1) : co === 'growth' ? pct(s.fn(c)) : co === 'return' ? pct(totalReturn(c)) : `${num(c.volumeTotal || 0)}주`}</b>
            ${changeBadge(totalReturn(c))}
          </span>
        </a>`).join('') || '<p class="empty-sm">상장된 기업이 없습니다.</p>';
      renderIcons();
    };

    let busy = false; let again = false;
    const load = async () => {
      if (busy) { again = true; return; }
      busy = true;
      try {
        const r = await store.backend.getLeaderboard();
        rows = r.rows || [];
        drawInv();
      } catch (e) {
        el.querySelector('#r-inv-list').innerHTML = `<p class="empty-sm">${esc(e.message)}</p>`;
      } finally {
        busy = false;
        if (again) { again = false; setTimeout(load, 1500); }
      }
    };

    el.querySelector('#r-inv').addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      inv = b.dataset.k; el.querySelectorAll('#r-inv button').forEach((x) => x.classList.toggle('active', x === b)); drawInv();
    });
    el.querySelector('#r-co').addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      co = b.dataset.k; el.querySelectorAll('#r-co button').forEach((x) => x.classList.toggle('active', x === b)); drawCo();
    });
    drawCo(); load();
    // 새 거래/주가 변동이 들어오면 자동 재계산(서버 호출은 2초 단위로 묶음)
    let t = null;
    const schedule = () => { clearTimeout(t); t = setTimeout(load, 2000); };
    const offs = [on('companies', () => { drawCo(); schedule(); }), on('trades', schedule), on('resync', load)];
    return () => { offs.forEach((f) => f()); clearTimeout(t); };
  },
};
