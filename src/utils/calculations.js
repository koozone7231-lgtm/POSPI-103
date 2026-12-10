/** 화면 계산용 헬퍼. 실제 거래 검증은 서버(엔진)에서 다시 수행한다. */
export {
  METRICS, METRIC_LABELS, compositeScore, basePrice, priceImpact, quoteTrade, maxBuyQuantity, maxSellQuantity,
  kstParts, kstDate, withDefaults,
} from '../../functions/src/engine.js';

export const changeRate = (c) => (c?.dayOpenPrice ? (c.currentPrice - c.dayOpenPrice) / c.dayOpenPrice : 0);
export const totalReturn = (c) => (c?.initialPrice ? (c.currentPrice - c.initialPrice) / c.initialPrice : 0);
export const marketCap = (c) => (c?.currentPrice || 0) * (c?.totalShares || 0);

export function portfolioSummary({ profile, holdings, companies }) {
  const byId = Object.fromEntries(companies.map((c) => [c.id, c]));
  const rows = holdings
    .filter((h) => h.quantity > 0)
    .map((h) => {
      const c = byId[h.companyId];
      const cur = c?.currentPrice || 0;
      const value = h.quantity * cur;
      const cost = h.quantity * h.avgPrice;
      return { ...h, company: c, currentPrice: cur, value, cost, pnl: value - cost, pnlRate: cost ? (value - cost) / cost : 0 };
    })
    .sort((a, b) => b.value - a.value);
  const stockValue = rows.reduce((s, r) => s + r.value, 0);
  const cash = profile?.cash || 0;
  const total = cash + stockValue;
  const initial = profile?.initialCash || 0;
  return {
    rows, cash, stockValue, total,
    pnl: total - initial,
    returnRate: initial ? (total - initial) / initial : 0,
    unrealized: rows.reduce((s, r) => s + r.pnl, 0),
  };
}

/** 여러 기업 틱 → 시장 종합 지수(초기가 대비 평균 × 1000) */
export function marketIndexSeries(ticks, companies) {
  const init = Object.fromEntries(companies.map((c) => [c.id, c.initialPrice || 1000]));
  const last = {};
  const series = [];
  const sorted = [...ticks].sort((a, b) => a.t - b.t);
  for (const k of sorted) {
    if (!(k.companyId in init)) continue;
    last[k.companyId] = k.price;
    const ids = Object.keys(last);
    if (ids.length < Object.keys(init).length) continue; // 모든 기업 가격이 모인 뒤부터 지수 계산
    const v = (ids.reduce((s, id) => s + last[id] / init[id], 0) / ids.length) * 1000;
    series.push({ t: k.t, price: Math.round(v * 100) / 100 });
  }
  return series;
}
