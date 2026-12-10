import { store, on, companyById, isFounderOf } from '../services/realtime.js';
import { icon, renderIcons } from '../components/icons.js';
import { logo, changeBadge } from '../components/stock-card.js';
import { drawPriceChart, PERIODS, periodStart } from '../components/stock-chart.js';
import { openTradeModal } from '../components/trade-modal.js';
import { esc, price, money, num, pct, trendClass, ago, dateTime } from '../utils/format.js';
import { changeRate, totalReturn, marketCap, METRICS, METRIC_LABELS, basePrice } from '../utils/calculations.js';

export function metricBars(metrics) {
  return `<div class="metric-bars">${METRICS.map((m) => {
    const v = Number(metrics?.[m] ?? 50);
    return `<div class="metric-row"><span>${METRIC_LABELS[m]}</span><div class="bar"><span class="m-${m}" style="width:${v}%"></span></div><b>${v}</b></div>`;
  }).join('')}</div>`;
}

export function actionItem(a, cards = []) {
  const card = cards.find((c) => c.id === a.cardId);
  const ok = a.status === 'executed';
  const label = {
    executed: `${a.cardName || card?.name} 실행`, skipped_tie: '동률로 미실행', skipped_no_votes: '투표 없음', skipped_funds: '자금 부족으로 미실행', skipped_no_offers: '선택 가능 카드 없음',
  }[a.status];
  return `
    <div class="action-item ${ok ? 'ok' : ''}">
      <span class="action-ico">${icon(ok ? card?.icon || 'sparkles' : 'minus')}</span>
      <div><b>${esc(label)}</b>
        <small>${esc(a.dayId)} · ${ok ? `${METRIC_LABELS[a.metric]} +${a.effect} · 비용 ${money(a.cost)} · 점수 ${Number(a.scoreBefore).toFixed(1)} → ${Number(a.scoreAfter).toFixed(1)} · 주가 ${price(a.priceBefore)} → ${price(a.priceAfter)}` : `득표 ${Object.entries(a.tally || {}).map(([k, v]) => `${cards.find((c) => c.id === k)?.name || k} ${v}`).join(', ') || '없음'}`}</small>
      </div>
    </div>`;
}

export default {
  title: '기업 상세',
  mount(el, id) {
    let period = 'day';
    let ticksCache = [];
    el.innerHTML = '<div id="co-root"></div>';
    const root = el.querySelector('#co-root');

    const skeleton = () => {
      const c = companyById(id);
      if (!c) { root.innerHTML = `<div class="empty">${icon('building-2')}<p>기업을 찾을 수 없습니다.</p><a class="btn btn-ghost" href="#/exchange">거래소로</a></div>`; return false; }
      root.innerHTML = `
        <a class="back" href="#/exchange">${icon('chevron-right', 'flip')} 거래소</a>
        <section class="co-hero card" id="co-hero"></section>
        <section class="grid-main">
          <div class="card chart-card">
            <div class="card-head"><h3>${icon('chart-line')} 주가 차트</h3>
              <div class="seg seg-sm" id="co-periods">${PERIODS.map((p) => `<button data-p="${p.key}" class="${p.key === period ? 'active' : ''}">${p.label}</button>`).join('')}</div></div>
            <div class="chart-wrap"><canvas id="co-chart"></canvas></div>
          </div>
          <div class="card"><div class="card-head"><h3>${icon('gauge')} 기업 평가 지표</h3><span class="score big" id="co-score"></span></div><div id="co-metrics"></div><p class="muted small" id="co-base"></p></div>
        </section>
        <section class="grid-2">
          <div class="card"><div class="card-head"><h3>${icon('info')} 기업 소개</h3></div><div id="co-about"></div></div>
          <div class="card"><div class="card-head"><h3>${icon('briefcase-business')} 최근 경영 활동</h3></div><div id="co-actions" class="action-list"></div></div>
        </section>
        <section class="card"><div class="card-head"><h3>${icon('history')} 최근 거래 기록</h3></div><div class="table-scroll"><table class="table"><thead><tr><th>시각</th><th>투자자</th><th>구분</th><th class="r">수량</th><th class="r">체결가</th><th class="r">거래 금액</th><th class="r">거래 후 주가</th></tr></thead><tbody id="co-trades"></tbody></table></div></section>`;
      el.querySelector('#co-periods').addEventListener('click', (e) => {
        const b = e.target.closest('[data-p]');
        if (!b) return;
        period = b.dataset.p;
        el.querySelectorAll('#co-periods button').forEach((x) => x.classList.toggle('active', x === b));
        loadChart();
      });
      root.addEventListener('click', (e) => {
        const b = e.target.closest('[data-trade-side]');
        if (b) openTradeModal(id, b.dataset.tradeSide);
      });
      return true;
    };

    const hero = () => {
      const c = companyById(id);
      if (!c) return;
      const r = changeRate(c);
      const mine = isFounderOf(c.id);
      const h = store.holdings.find((x) => x.companyId === c.id);
      root.querySelector('#co-hero').innerHTML = `
        <div class="co-id">
          ${logo(c, 'lg')}
          <div><h2>${esc(c.name)} <small>${esc(c.ticker)}</small></h2><p class="muted">${esc(c.sector || '')}${c.status === 'halted' ? ' · <span class="down">거래 정지</span>' : ''}</p></div>
        </div>
        <div class="co-price">
          <b class="${trendClass(r)}">${price(c.currentPrice)}</b>
          <span>${changeBadge(r)} <small class="muted">하루 시작가 ${price(c.dayOpenPrice)}</small></span>
          <small class="muted">상장 후 ${pct(totalReturn(c))}</small>
        </div>
        <div class="co-stats">
          <div><small>거래량(오늘)</small><b>${num(c.volumeToday)}주</b></div>
          <div><small>기업 가치</small><b>${money(marketCap(c))}</b></div>
          <div><small>운영 자금</small><b>${money(c.capital)}</b></div>
          <div><small>거래소 잔여</small><b>${num(c.exchangeShares)}주</b></div>
          <div><small>내 보유</small><b>${num(h?.quantity || 0)}주</b></div>
        </div>
        <div class="co-actions">
          ${mine ? `<span class="pill pill-accent">${icon('crown')} 내가 창업한 기업 · 거래 불가</span><a class="btn btn-ghost" href="#/management">${icon('briefcase-business')} 경영 센터</a>` : `
          <button class="btn btn-buy" data-trade-side="buy" ${c.status !== 'approved' ? 'disabled' : ''}>매수</button>
          <button class="btn btn-sell" data-trade-side="sell" ${c.status !== 'approved' || !h?.quantity ? 'disabled' : ''}>매도</button>`}
        </div>`;
      root.querySelector('#co-score').textContent = Number(c.compositeScore).toFixed(1);
      root.querySelector('#co-metrics').innerHTML = metricBars(c.metrics);
      root.querySelector('#co-base').textContent = `기본 주가(기업 가치 기준) ${price(basePrice(c.compositeScore, store.settings))} · 종합 점수는 6개 지표의 평균입니다.`;
      root.querySelector('#co-about').innerHTML = `
        <p class="about">${esc(c.description || '소개가 아직 없습니다.')}</p>
        <h4 class="sub">공동 창업자 <small class="muted">창업자 지분 ${num(c.founderShares)}주 (거래 불가)</small></h4>
        <ul class="founder-list">${(c.founders || []).map((f) => `<li><span class="avatar sm">${esc(f.nickname.slice(0, 1))}</span>${esc(f.nickname)}<small>${num(f.shares)}주</small></li>`).join('') || '<li class="muted">등록된 창업자가 없습니다.</li>'}</ul>
        <dl class="kv small"><dt>발행 주식</dt><dd>${num(c.totalShares)}주</dd><dt>투자자 보유</dt><dd>${num(c.investorShares)}주</dd><dt>초기 주가</dt><dd>${price(c.initialPrice)}</dd></dl>`;
      renderIcons();
    };

    const loadLists = async () => {
      const [trades, actions] = await Promise.all([
        store.backend.getTrades({ companyId: id, limit: 30 }).catch(() => []),
        store.backend.getActions({ companyId: id, limit: 10 }).catch(() => []),
      ]);
      const tb = root.querySelector('#co-trades');
      if (!tb) return;
      tb.innerHTML = trades.map((t) => `
        <tr><td>${dateTime(t.createdAt)}</td><td>${esc(t.nickname)}</td><td><span class="tf-side ${t.side}">${t.side === 'buy' ? '매수' : '매도'}</span></td>
        <td class="r num">${num(t.quantity)}</td><td class="r num">${price(t.price)}</td><td class="r num">${money(t.amount)}</td><td class="r num ${trendClass(t.priceAfter - t.price)}">${price(t.priceAfter)}</td></tr>`).join('')
        || '<tr><td colspan="7" class="empty-sm">거래 기록이 없습니다.</td></tr>';
      root.querySelector('#co-actions').innerHTML = actions.map((a) => actionItem(a, store.cards)).join('') || '<p class="empty-sm">아직 경영 활동이 없습니다.</p>';
      renderIcons();
    };

    const loadChart = async () => {
      ticksCache = await store.backend.getTicks({ companyId: id, sinceMs: periodStart(period) }).catch(() => []);
      drawChart();
    };
    const drawChart = () => {
      const c = companyById(id);
      const canvas = root.querySelector('#co-chart');
      if (!c || !canvas) return;
      const pts = ticksCache.map((k) => ({ t: k.t, price: k.price }));
      if (!pts.length) pts.push({ t: periodStart(period) || Date.now() - 3600000, price: c.currentPrice });
      pts.push({ t: Date.now(), price: c.currentPrice });
      drawPriceChart(canvas, pts, { baseline: period === 'day' ? c.dayOpenPrice : pts[0].price });
    };

    if (!skeleton()) return () => {};
    hero(); loadChart(); loadLists();
    let t = null;
    const offs = [
      on('companies', () => {
        if (!root.querySelector('#co-hero')) { if (skeleton()) { hero(); loadChart(); loadLists(); } return; }
        hero();
        clearTimeout(t);
        t = setTimeout(() => { loadChart(); loadLists(); }, 500);
      }),
      on('holdings', hero),
      on('resync', () => { hero(); loadChart(); loadLists(); }),
    ];
    return () => { offs.forEach((f) => f()); clearTimeout(t); };
  },
};
