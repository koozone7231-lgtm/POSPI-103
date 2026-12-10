import { store, on, myCompany } from '../services/realtime.js';
import { icon, renderIcons } from '../components/icons.js';
import { logo, changeBadge } from '../components/stock-card.js';
import { openTradeModal } from '../components/trade-modal.js';
import { esc, money, num, pct, price, signed, trendClass, dateTime } from '../utils/format.js';
import { portfolioSummary, changeRate } from '../utils/calculations.js';

export default {
  title: '내 포트폴리오',
  mount(el) {
    el.innerHTML = `
      <section class="stat-grid" id="p-stats"></section>
      <section class="card table-card">
        <div class="card-head"><h3>${icon('pie-chart')} 보유 기업</h3><small class="muted">일반 투자 계좌</small></div>
        <div class="table-scroll"><table class="table"><thead><tr><th>기업</th><th class="r">보유 수량</th><th class="r">평균 매입가</th><th class="r">현재가</th><th class="r">평가 금액</th><th class="r">평가 손익</th><th></th></tr></thead><tbody id="p-rows"></tbody></table></div>
      </section>
      <section class="card" id="p-founder"></section>
      <section class="card table-card">
        <div class="card-head"><h3>${icon('history')} 내 거래 내역</h3></div>
        <div class="table-scroll"><table class="table"><thead><tr><th>시각</th><th>기업</th><th>구분</th><th class="r">수량</th><th class="r">체결가</th><th class="r">거래 금액</th><th class="r">수수료</th><th class="r">정산 금액</th></tr></thead><tbody id="p-trades"></tbody></table></div>
      </section>`;

    const draw = () => {
      const sum = portfolioSummary({ profile: store.profile, holdings: store.holdings, companies: store.companies });
      el.querySelector('#p-stats').innerHTML = `
        <div class="stat stat-accent"><small>${icon('wallet')} 총자산</small><b>${money(sum.total)}</b><span class="muted">현금 + 보유 주식 평가 금액</span></div>
        <div class="stat"><small>${icon('coins')} 보유 현금</small><b>${money(sum.cash)}</b><span class="muted">원</span></div>
        <div class="stat"><small>${icon('pie-chart')} 주식 평가 금액</small><b>${money(sum.stockValue)}</b><span class="muted">${sum.rows.length}개 기업</span></div>
        <div class="stat"><small>${icon('activity')} 총 평가 손익</small><b class="${trendClass(sum.pnl)}">${signed(sum.pnl)}</b><span class="muted">미실현 ${signed(sum.unrealized)} · 실현 ${signed(store.profile?.realizedPnl || 0)}</span></div>
        <div class="stat"><small>${icon('trending-up')} 수익률</small><b class="${trendClass(sum.returnRate)}">${pct(sum.returnRate)}</b><span class="muted">초기 자금 ${money(store.profile?.initialCash || 0)} 기준</span></div>`;
      el.querySelector('#p-rows').innerHTML = sum.rows.map((r) => `
        <tr>
          <td><a class="cell-company" href="#/company/${r.companyId}">${logo(r.company || {}, 'sm')}<div><b>${esc(r.company?.name || '-')}</b><small>${esc(r.company?.ticker || '')}</small></div></a></td>
          <td class="r num">${num(r.quantity)}주</td>
          <td class="r num">${price(r.avgPrice)}</td>
          <td class="r num"><b>${price(r.currentPrice)}</b> ${changeBadge(changeRate(r.company))}</td>
          <td class="r num">${money(r.value)}</td>
          <td class="r num ${trendClass(r.pnl)}">${signed(r.pnl)}<small> (${pct(r.pnlRate)})</small></td>
          <td class="r"><button class="btn btn-sm btn-sell" data-sell="${r.companyId}">매도</button></td>
        </tr>`).join('') || `<tr><td colspan="7" class="empty-sm">보유 주식이 없습니다. <a href="#/exchange">거래소</a>에서 투자를 시작하세요.</td></tr>`;

      const c = myCompany();
      const f = c?.founders?.find((x) => x.uid === store.user.uid);
      el.querySelector('#p-founder').innerHTML = `
        <div class="card-head"><h3>${icon('crown')} 창업자 보유 지분</h3><small class="muted">총자산 및 수익률 계산에서 제외 · 운영 기간 동안 매매 불가</small></div>
        ${c && f ? `
          <div class="founder-equity">
            <a class="cell-company" href="#/company/${c.id}">${logo(c)}<div><b>${esc(c.name)}</b><small>${esc(c.ticker)}</small></div></a>
            <div><small>보유 지분</small><b>${num(f.shares)}주</b></div>
            <div><small>지분율</small><b>${((f.shares / c.totalShares) * 100).toFixed(2)}%</b></div>
            <div><small>현재 가치(참고)</small><b>${money(f.shares * c.currentPrice)}</b></div>
            <span class="pill pill-muted">${icon('lock')} 거래 불가</span>
          </div>` : '<p class="empty-sm">창업자로 등록된 기업이 없습니다.</p>'}`;
      renderIcons();
    };

    const loadTrades = async () => {
      const list = await store.backend.getTrades({ userId: store.user.uid, limit: 100 }).catch(() => []);
      const tb = el.querySelector('#p-trades');
      if (!tb) return;
      tb.innerHTML = list.map((t) => `
        <tr><td>${dateTime(t.createdAt)}</td><td>${esc(t.companyName)} <small class="muted">${esc(t.ticker)}</small></td>
        <td><span class="tf-side ${t.side}">${t.side === 'buy' ? '매수' : '매도'}</span></td>
        <td class="r num">${num(t.quantity)}</td><td class="r num">${price(t.price)}</td><td class="r num">${money(t.amount)}</td>
        <td class="r num muted">${money(t.fee)}</td><td class="r num ${t.side === 'buy' ? 'down' : 'up'}">${t.side === 'buy' ? '−' : '+'}${money(t.total ?? (t.side === 'buy' ? t.amount + t.fee : t.amount - t.fee))}</td></tr>`).join('')
        || '<tr><td colspan="8" class="empty-sm">거래 내역이 없습니다.</td></tr>';
    };

    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-sell]');
      if (b) openTradeModal(b.dataset.sell, 'sell');
    });
    draw();
    loadTrades();
    let t = null;
    const offs = [
      on('holdings', draw), on('companies', draw),
      on('profile', () => { draw(); clearTimeout(t); t = setTimeout(loadTrades, 300); }),
      on('resync', () => { draw(); loadTrades(); }),
    ];
    return () => { offs.forEach((f) => f()); clearTimeout(t); };
  },
};
