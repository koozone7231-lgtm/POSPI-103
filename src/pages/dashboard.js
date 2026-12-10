import { store, on } from '../services/realtime.js';
import { icon, renderIcons } from '../components/icons.js';
import { miniRow, logo } from '../components/stock-card.js';
import { drawPriceChart, PERIODS, periodStart } from '../components/stock-chart.js';
import { esc, money, num, pct, price, trendClass, ago, MARKET_STATUS } from '../utils/format.js';
import { changeRate, marketCap, portfolioSummary, marketIndexSeries } from '../utils/calculations.js';
import { feedItem } from './feed.js';

export default {
  title: '대시보드',
  mount(el) {
    let period = 'day';
    el.innerHTML = `
      <section class="stat-grid" id="d-stats"></section>
      <section class="grid-main">
        <div class="card chart-card">
          <div class="card-head">
            <h3>${icon('activity')} 시장 종합 지수 <small class="muted">상장 기업 평균 (초기가 = 1,000)</small></h3>
            <div class="seg seg-sm" id="d-periods">${PERIODS.map((p) => `<button data-p="${p.key}" class="${p.key === period ? 'active' : ''}">${p.label}</button>`).join('')}</div>
          </div>
          <div class="chart-wrap"><canvas id="d-chart"></canvas><div class="chart-empty" id="d-chart-empty" hidden>아직 표시할 주가 기록이 없습니다.</div></div>
        </div>
        <div class="card">
          <div class="card-head"><h3>${icon('rss')} 최신 거래 내역</h3><a class="link" href="#/feed">전체 피드 ${icon('chevron-right')}</a></div>
          <div class="trade-feed" id="d-trades"></div>
        </div>
      </section>
      <section class="grid-3">
        <div class="card"><div class="card-head"><h3>${icon('trending-up', 'up')} 상승률 상위</h3></div><div id="d-gainers"></div></div>
        <div class="card"><div class="card-head"><h3>${icon('trending-down', 'down')} 하락률 상위</h3></div><div id="d-losers"></div></div>
        <div class="card"><div class="card-head"><h3>${icon('layers')} 거래량 상위</h3></div><div id="d-volume"></div></div>
      </section>`;

    const stats = () => {
      const cs = store.companies.filter((c) => c.status !== 'pending');
      const s = store.settings;
      const st = MARKET_STATUS[s?.status || 'preparing'];
      const vol = cs.reduce((a, c) => a + (c.volumeToday || 0), 0);
      const amt = cs.reduce((a, c) => a + (c.amountToday || 0), 0);
      const avg = cs.length ? cs.reduce((a, c) => a + changeRate(c), 0) / cs.length : 0;
      const cap = cs.reduce((a, c) => a + marketCap(c), 0);
      const me = portfolioSummary({ profile: store.profile, holdings: store.holdings, companies: store.companies });
      const admin = store.profile?.role === 'admin';
      el.querySelector('#d-stats').innerHTML = `
        <div class="stat"><small>${icon('gauge')} 시장 상태</small><b class="${st.cls}">${st.label}</b><span class="muted">${s?.currentDay ? `${s.currentDay.dayNumber}일차 · ${s.startDate || ''} ~ ${s.endDate || ''}` : '운영일 대기'}</span></div>
        <div class="stat"><small>${icon('building-2')} 상장 기업</small><b>${num(cs.length)}<em>개</em></b><span class="muted">거래 정지 ${cs.filter((c) => c.status === 'halted').length}개</span></div>
        <div class="stat"><small>${icon('layers')} 오늘 거래량</small><b>${num(vol)}<em>주</em></b><span class="muted">거래대금 ${money(amt)}</span></div>
        <div class="stat"><small>${icon('activity')} 평균 변동률</small><b class="${trendClass(avg)}">${pct(avg)}</b><span class="muted">하루 시작가 대비</span></div>
        <div class="stat"><small>${icon('landmark')} 전체 시장 가치</small><b>${money(cap)}</b><span class="muted">주가 × 발행 주식</span></div>
        <div class="stat stat-accent"><small>${icon('wallet')} 내 보유 자산</small>${admin ? '<b>-</b><span class="muted">관리자 계정</span>' : `<b>${money(me.total)}</b><span class="${trendClass(me.returnRate)}">${pct(me.returnRate)} · 현금 ${money(me.cash)}</span>`}</div>`;
    };

    const lists = () => {
      const cs = store.companies.filter((c) => c.status !== 'pending');
      const empty = '<p class="empty-sm">상장된 기업이 없습니다.</p>';
      const by = (f) => [...cs].sort(f).slice(0, 5);
      el.querySelector('#d-gainers').innerHTML = by((a, b) => changeRate(b) - changeRate(a)).map((c) => miniRow(c)).join('') || empty;
      el.querySelector('#d-losers').innerHTML = by((a, b) => changeRate(a) - changeRate(b)).map((c) => miniRow(c)).join('') || empty;
      el.querySelector('#d-volume').innerHTML = by((a, b) => (b.volumeToday || 0) - (a.volumeToday || 0)).map((c) => miniRow(c, `${num(c.volumeToday)}주`)).join('') || empty;
    };

    const trades = () => {
      const items = store.trades.slice(0, 12);
      el.querySelector('#d-trades').innerHTML = items.length
        ? items.map((t) => `
          <div class="tf-row">
            <span class="tf-side ${t.side}">${t.side === 'buy' ? '매수' : '매도'}</span>
            <span class="tf-main"><b>${esc(t.companyName)}</b> <small>${esc(t.nickname)} · ${num(t.quantity)}주</small></span>
            <span class="tf-price"><b>${price(t.price)}</b><small>${ago(t.createdAt)}</small></span>
          </div>`).join('')
        : (store.events.slice(0, 8).map(feedItem).join('') || '<p class="empty-sm">아직 거래가 없습니다.</p>');
    };

    let chartTimer = null;
    const chart = async () => {
      const since = periodStart(period);
      const ticks = await store.backend.getTicks({ sinceMs: since }).catch(() => []);
      const ids = store.companies.filter((c) => c.status !== 'pending').map((c) => c.id);
      let series = marketIndexSeries(ticks, store.companies.filter((c) => ids.includes(c.id)));
      if (!series.length && store.companies.length) {
        const cs = store.companies.filter((c) => ids.includes(c.id));
        const v = cs.length ? (cs.reduce((s, c) => s + c.currentPrice / c.initialPrice, 0) / cs.length) * 1000 : 1000;
        series = [{ t: since || Date.now() - 3600000, price: v }, { t: Date.now(), price: v }];
      }
      const canvas = el.querySelector('#d-chart');
      if (!canvas) return;
      el.querySelector('#d-chart-empty').hidden = series.length > 0;
      drawPriceChart(canvas, series, { label: '지수', baseline: series[0]?.price });
    };
    const scheduleChart = () => { clearTimeout(chartTimer); chartTimer = setTimeout(chart, 600); };

    el.querySelector('#d-periods').addEventListener('click', (e) => {
      const b = e.target.closest('[data-p]');
      if (!b) return;
      period = b.dataset.p;
      el.querySelectorAll('#d-periods button').forEach((x) => x.classList.toggle('active', x === b));
      chart();
    });

    const all = () => { stats(); lists(); trades(); renderIcons(); };
    all();
    chart();
    const offs = [
      on('companies', () => { stats(); lists(); renderIcons(); scheduleChart(); }),
      on('settings', () => { stats(); renderIcons(); }),
      on('profile', stats), on('holdings', stats),
      on('trades', () => { trades(); renderIcons(); }),
      on('events', () => { if (!store.trades.length) trades(); }),
      on('resync', () => { all(); chart(); }),
    ];
    return () => { offs.forEach((f) => f()); clearTimeout(chartTimer); };
  },
};

export { logo };
