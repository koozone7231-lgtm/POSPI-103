import { openModal, toast, toastError, withBusy } from './notification.js';
import { icon, renderIcons } from './icons.js';
import { logo, changeBadge } from './stock-card.js';
import { store, on, companyById, isFounderOf } from '../services/realtime.js';
import { esc, money, price, num } from '../utils/format.js';
import { quoteTrade, maxBuyQuantity, maxSellQuantity, withDefaults, changeRate } from '../utils/calculations.js';

export function openTradeModal(companyId, initialSide = 'buy') {
  let side = initialSide;
  const offs = [];
  openModal({
    title: '주식 주문',
    onClose: () => offs.forEach((f) => f()),
    render: (body, close) => {
      body.innerHTML = '<div class="trade-modal"></div>';
      const root = body.firstElementChild;
      let qtyValue = '';

      const draw = () => {
        const prevInput = root.querySelector('[data-qty]');
        const hadFocus = prevInput && prevInput === document.activeElement;
        const c = companyById(companyId);
        if (!c) { root.innerHTML = '<p class="muted">기업 정보를 불러오는 중…</p>'; return; }
        const s = withDefaults(store.settings);
        const p = store.profile || { cash: 0 };
        const h = store.holdings.find((x) => x.companyId === companyId);
        const held = h?.quantity || 0;
        const founder = isFounderOf(companyId);
        const tc = p.tradeCount && s.currentDay && p.tradeCount.dayId === s.currentDay.id ? p.tradeCount.count : 0;
        const left = Math.max(0, s.dailyTradeLimit - tc);
        const maxBuy = maxBuyQuantity({ cash: p.cash, price: c.currentPrice, exchangeShares: c.exchangeShares, settings: s });
        const maxSell = maxSellQuantity({ holdingQty: held, price: c.currentPrice, settings: s });
        const q = Number(qtyValue) || 0;
        const quote = quoteTrade({ side, quantity: q, price: c.currentPrice, settings: s });

        const problems = [];
        if (s.status !== 'open') problems.push(s.status === 'paused' ? '시장이 일시 정지되었습니다.' : '시장이 개장되어 있지 않습니다.');
        else if (!s.currentDay) problems.push('오늘의 운영일이 아직 시작되지 않았습니다.');
        if (c.status !== 'approved') problems.push('거래가 정지된 기업입니다.');
        if (founder) problems.push('자신이 창업한 기업의 주식은 거래할 수 없습니다.');
        if (left <= 0) problems.push(`오늘 거래 횟수(${s.dailyTradeLimit}회)를 모두 사용했습니다.`);
        if (q) {
          if (!Number.isInteger(q) || q < 1) problems.push('수량은 1주 이상의 정수로 입력하세요.');
          if (quote.amount > s.maxTradeAmount) problems.push(`1회 거래 한도 ${money(s.maxTradeAmount)}원을 초과합니다.`);
          if (side === 'buy' && quote.total > p.cash) problems.push('보유 현금이 부족합니다.');
          if (side === 'buy' && q > c.exchangeShares) problems.push(`거래소 잔여 물량(${num(c.exchangeShares)}주)이 부족합니다.`);
          if (side === 'sell' && q > held) problems.push(`보유 수량(${num(held)}주)보다 많이 매도할 수 없습니다.`);
        }
        const after = side === 'buy' ? p.cash - quote.total : p.cash + quote.total;
        const canSubmit = q > 0 && problems.length === 0;

        root.innerHTML = `
          <div class="tm-head">
            ${logo(c)}
            <div><b>${esc(c.name)}</b><small>${esc(c.ticker)}</small></div>
            <div class="tm-price"><b>${price(c.currentPrice)}</b>${changeBadge(changeRate(c))}</div>
          </div>
          <div class="seg seg-trade">
            <button class="${side === 'buy' ? 'active buy' : ''}" data-side="buy">매수</button>
            <button class="${side === 'sell' ? 'active sell' : ''}" data-side="sell">매도</button>
          </div>
          <dl class="kv">
            <dt>현재 주가</dt><dd>${price(c.currentPrice)}원</dd>
            ${side === 'buy' ? `
              <dt>보유 현금</dt><dd>${money(p.cash)}</dd>
              <dt>매수 가능 수량</dt><dd>${num(maxBuy)}주 <small class="muted">(거래소 잔여 ${num(c.exchangeShares)}주)</small></dd>` : `
              <dt>보유 수량</dt><dd>${num(held)}주</dd>
              <dt>매도 가능 수량</dt><dd>${num(maxSell)}주</dd>`}
            <dt>오늘 남은 거래</dt><dd>${left} / ${s.dailyTradeLimit}회</dd>
          </dl>
          <label class="field">
            <span>${side === 'buy' ? '매수' : '매도'} 수량</span>
            <div class="qty-row">
              <input class="input" type="number" inputmode="numeric" min="1" step="1" placeholder="0" value="${esc(qtyValue)}" data-qty />
              <span class="suffix">주</span>
            </div>
          </label>
          <div class="quick">
            ${[0.1, 0.25, 0.5, 1].map((f) => `<button class="chip" data-frac="${f}">${f === 1 ? '최대' : `${f * 100}%`}</button>`).join('')}
          </div>
          <dl class="kv kv-total">
            <dt>예상 거래 금액</dt><dd>${money(quote.amount)}</dd>
            <dt>거래 수수료 (${(s.feeRate * 100).toFixed(1)}%)</dt><dd>${money(quote.fee)}</dd>
            <dt>${side === 'buy' ? '최종 차감 금액' : '최종 입금 금액'}</dt><dd class="strong">${money(quote.total)}</dd>
            <dt>${side === 'buy' ? '매수 후 예상 잔액' : '매도 후 예상 잔액'}</dt><dd>${money(after)}</dd>
          </dl>
          ${problems.length ? `<div class="alert alert-warn">${icon('circle-alert')}<div>${problems.map(esc).join('<br/>')}</div></div>` : ''}
          <p class="muted small">체결 가격은 서버에서 주문을 처리하는 시점의 주가로 확정됩니다. 거래 금액에 비례해 주가가 최대 ${(s.maxImpact * 100).toFixed(1)}% 움직입니다.</p>
          <button class="btn btn-lg w-full ${side === 'buy' ? 'btn-buy' : 'btn-sell'}" data-submit ${canSubmit ? '' : 'disabled'}>
            ${side === 'buy' ? '매수하기' : '매도하기'}
          </button>`;
        renderIcons();
        if (hadFocus) {
          const ni = root.querySelector('[data-qty]');
          ni.focus();
          const v = ni.value; ni.value = ''; ni.value = v;
        }

        root.querySelectorAll('[data-side]').forEach((b) => { b.onclick = () => { side = b.dataset.side; qtyValue = ''; draw(); }; });
        const input = root.querySelector('[data-qty]');
        input.oninput = () => { qtyValue = input.value; draw(); };
        root.querySelectorAll('[data-frac]').forEach((b) => {
          b.onclick = () => {
            const max = side === 'buy' ? maxBuy : maxSell;
            qtyValue = String(Math.max(0, Math.floor(max * Number(b.dataset.frac))) || '');
            draw();
          };
        });
        root.querySelector('[data-submit]').onclick = (e) => withBusy(e.currentTarget, async () => {
          try {
            const r = await store.backend.placeTrade(companyId, side, q);
            toast(`${c.name} ${num(q)}주 ${side === 'buy' ? '매수' : '매도'} 체결 · ${price(r.trade.price)} → ${price(r.trade.priceAfter)}`, 'success');
            close();
          } catch (err) { toastError(err); }
        });
      };

      draw();
      offs.push(on('companies', draw), on('profile', draw), on('holdings', draw), on('settings', draw));
    },
  });
}
