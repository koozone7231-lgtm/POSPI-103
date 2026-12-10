import { store, on, isFounderOf } from '../services/realtime.js';
import { icon, renderIcons } from '../components/icons.js';
import { logo, changeBadge, stockCard, colorOf } from '../components/stock-card.js';
import { drawPriceChart, drawSparkline, drawCompareChart, destroyCharts, periodStart } from '../components/stock-chart.js';
import { openTradeModal } from '../components/trade-modal.js';
import { esc, price, num, pct, trendClass } from '../utils/format.js';
import { changeRate } from '../utils/calculations.js';

const VIEWS = [
  { key: 'list', label: '목록', icon: 'layers' },
  { key: 'card', label: '카드', icon: 'layout-dashboard' },
  { key: 'chart', label: '차트', icon: 'chart-line' },
];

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
    let view = localStorage.getItem('sx-ex-view') || 'list';
    if (!VIEWS.some((v) => v.key === view)) view = 'list';
    el.innerHTML = `
      <div class="toolbar">
        <div class="seg ex-views" role="tablist" aria-label="보기 방식">${VIEWS.map((v) => `<button type="button" data-view="${v.key}" class="${v.key === view ? 'active' : ''}">${icon(v.icon)}<span>${v.label}</span></button>`).join('')}</div>
        <div class="search">${icon('search')}<input class="input" id="ex-q" placeholder="기업명, 종목 코드, 창업자, 사업 분야 검색" autocomplete="off" /></div>
        <label class="select-wrap">${icon('arrow-up-down')}
          <select class="input" id="ex-sort">${SORTS.map((s) => `<option value="${s.key}" ${s.key === sort ? 'selected' : ''}>${s.label}</option>`).join('')}</select>
        </label>
      </div>
      <div class="card table-card" id="ex-list">
        <table class="table ex-table">
          <thead><tr>
            <th>기업</th><th>창업자</th><th class="r">현재 주가</th><th class="r">변동률</th><th class="r">거래량</th><th class="r">종합 점수</th><th class="r">잔여 물량</th><th></th>
          </tr></thead>
          <tbody id="ex-body"></tbody>
        </table>
        <div class="stock-cards" id="ex-cards"></div>
      </div>
      <div class="ex-grid" id="ex-grid" hidden></div>
      <div id="ex-chart" hidden>
        <section class="card">
          <div class="card-head"><h3>${icon('chart-line')} 기업별 등락률 비교 <small class="muted">오늘 시작가 대비</small></h3></div>
          <div class="chart-box compare-box"><canvas id="ex-compare"></canvas></div>
          <div class="compare-legend" id="ex-legend"></div>
        </section>
        <div class="ex-grid ex-chart-grid" id="ex-charts"></div>
      </div>`;

    // 오늘 가격 기록(한 번 조회 후, 기업 가격이 바뀔 때마다 현재가를 이어 붙인다 → 추가 조회 없음)
    let ticks = null;
    let loadingTicks = false;
    const series = (c) => {
      const pts = (ticks?.[c.id] || []).slice();
      if (!pts.length) pts.push({ t: periodStart('day'), price: c.dayOpenPrice || c.currentPrice });
      pts.push({ t: Math.max(Date.now(), pts[pts.length - 1].t + 1), price: c.currentPrice }); // 지금 시각까지 선을 이어 그린다
      return pts;
    };
    const loadTicks = async () => {
      if (ticks || loadingTicks) return;
      loadingTicks = true;
      const list = await store.backend.getTicks({ sinceMs: periodStart('day') }).catch(() => []);
      ticks = {};
      list.forEach((k) => { (ticks[k.companyId] ||= []).push({ t: k.t, price: k.price }); });
      loadingTicks = false;
      draw();
    };
    const trackPrices = () => {
      if (!ticks) return;
      store.companies.forEach((c) => {
        const arr = (ticks[c.id] ||= []);
        if (!arr.length || arr[arr.length - 1].price !== c.currentPrice) arr.push({ t: Date.now(), price: c.currentPrice });
      });
    };

    const tradeBtn = (c) => {
      const mine = isFounderOf(c.id);
      return `<button class="btn btn-sm ${mine ? 'btn-ghost' : 'btn-primary'}" data-trade="${c.id}" ${mine || c.status !== 'approved' ? 'disabled' : ''}>${mine ? '거래 불가' : '주문'}</button>`;
    };
    const gridCard = (c, withChart) => {
      const r = changeRate(c);
      return `
        <article class="card ex-card" data-go="${c.id}">
          <div class="ex-card-head">
            ${logo(c)}
            <div class="ex-card-name"><b>${esc(c.name)}</b><small>${esc(c.ticker)} · ${esc(c.sector || '-')}</small></div>
            ${c.status === 'halted' ? '<span class="pill pill-down">거래정지</span>' : ''}${isFounderOf(c.id) ? '<span class="pill pill-accent">내 기업</span>' : ''}
          </div>
          <div class="ex-card-price"><b class="${trendClass(r)}">${price(c.currentPrice)}<small>원</small></b>${changeBadge(r)}</div>
          <div class="${withChart ? 'chart-box ex-card-chart' : 'ex-spark'}"><canvas data-chart="${c.id}"></canvas></div>
          <div class="ex-card-stats">
            <div><small>거래량</small><b>${num(c.volumeToday)}주</b></div>
            <div><small>종합 점수</small><b>${Number(c.compositeScore).toFixed(1)}</b></div>
            <div><small>잔여 물량</small><b>${num(c.exchangeShares)}주</b></div>
          </div>
          <div class="ex-card-foot"><small class="muted">${(c.founders || []).map((f) => esc(f.nickname)).join(', ') || '창업자 미지정'}</small>${tradeBtn(c)}</div>
        </article>`;
    };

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

      el.querySelector('#ex-list').hidden = view !== 'list';
      el.querySelector('#ex-grid').hidden = view !== 'card';
      el.querySelector('#ex-chart').hidden = view !== 'chart';
      el.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
      const empty = `<p class="empty-sm">${needle ? '검색 결과가 없습니다.' : '상장된 기업이 없습니다.'}</p>`;
      if (view === 'card' || view === 'chart') {
        loadTicks();
        trackPrices();
        const box = el.querySelector(view === 'card' ? '#ex-grid' : '#ex-charts');
        const key = list.map((c) => c.id).join(',');
        if (box.dataset.key !== key) {
          destroyCharts(box);
          box.innerHTML = list.map((c) => gridCard(c, view === 'chart')).join('') || empty;
          box.dataset.key = key;
        } else {
          // 가격·통계만 갱신(차트 캔버스는 유지)
          list.forEach((c) => {
            const card = box.querySelector(`[data-go="${c.id}"]`);
            if (!card) return;
            const tmp = document.createElement('div');
            tmp.innerHTML = gridCard(c, view === 'chart');
            const fresh = tmp.firstElementChild;
            ['.ex-card-price', '.ex-card-stats', '.ex-card-foot'].forEach((sel) => card.querySelector(sel).replaceWith(fresh.querySelector(sel)));
          });
        }
        list.forEach((c) => {
          const cv = box.querySelector(`canvas[data-chart="${c.id}"]`);
          if (!cv) return;
          const pts = series(c);
          if (view === 'chart') drawPriceChart(cv, pts, { baseline: c.dayOpenPrice });
          else drawSparkline(cv, pts.map((p) => p.price), c.currentPrice >= (c.dayOpenPrice || c.currentPrice));
        });
        if (view === 'chart') {
          const ser = list.map((c) => ({ label: c.name, color: colorOf(c), points: series(c), base: c.dayOpenPrice || c.initialPrice }));
          const cv = el.querySelector('#ex-compare');
          if (list.length) drawCompareChart(cv, ser);
          el.querySelector('#ex-legend').innerHTML = list.map((c) => `<span><i style="background:${colorOf(c)}"></i>${esc(c.name)} <b class="${trendClass(changeRate(c))}">${pct(changeRate(c))}</b></span>`).join('');
        }
      } else {
        destroyCharts(el.querySelector('#ex-grid'));
        destroyCharts(el.querySelector('#ex-charts'));
        el.querySelector('#ex-grid').dataset.key = '';
        el.querySelector('#ex-charts').dataset.key = '';
      }
      renderIcons();
    };

    el.querySelector('#ex-q').addEventListener('input', (e) => { q = e.target.value; draw(); });
    el.querySelector('#ex-sort').addEventListener('change', (e) => { sort = e.target.value; sessionStorage.setItem('sx-ex-sort', sort); draw(); });
    el.querySelector('.ex-views').addEventListener('click', (e) => {
      const b = e.target.closest('[data-view]'); if (!b) return;
      view = b.dataset.view; localStorage.setItem('sx-ex-view', view); draw();
    });
    const gridClick = (e) => {
      const t = e.target.closest('[data-trade]');
      if (t) { e.stopPropagation(); openTradeModal(t.dataset.trade); return; }
      const card = e.target.closest('[data-go]');
      if (card) location.hash = `#/company/${card.dataset.go}`;
    };
    el.querySelector('#ex-grid').addEventListener('click', gridClick);
    el.querySelector('#ex-charts').addEventListener('click', gridClick);
    el.querySelector('#ex-body').addEventListener('click', (e) => {
      const t = e.target.closest('[data-trade]');
      if (t) { e.stopPropagation(); openTradeModal(t.dataset.trade); return; }
      const row = e.target.closest('[data-go]');
      if (row) location.hash = `#/company/${row.dataset.go}`;
    });
    draw();
    const offs = [on('companies', draw), on('profile', draw)];
    return () => { offs.forEach((f) => f()); destroyCharts(el); };
  },
};
