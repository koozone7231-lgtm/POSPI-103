/**
 * POSPI 103 시장 엔진 (순수 함수)
 *
 * 서버(Cloud Functions 트랜잭션)와 로컬 데모 모드가 같은 규칙을 쓰도록
 * 모든 계산과 검증을 이 파일에 모아 둔다. 이 파일은 DB에 접근하지 않는다.
 * 호출하는 쪽이 문서를 읽어 넘기고, 반환된 변경 사항을 원자적으로 기록한다.
 * 금액·주가는 정수(원) 단위다.
 */

export const METRICS = ['technology', 'product', 'brand', 'satisfaction', 'reputation', 'scalability'];

export const METRIC_LABELS = {
  technology: '기술력',
  product: '제품 경쟁력',
  brand: '브랜드 인지도',
  satisfaction: '고객 만족도',
  reputation: '기업 평판',
  scalability: '사업 확장성',
};

export const DEFAULT_SETTINGS = Object.freeze({
  status: 'preparing',          // preparing | open | paused | closed
  votingPaused: false,
  startDate: null,              // 'YYYY-MM-DD' (Asia/Seoul)
  endDate: null,
  dayOpenTime: '00:05',
  voteCloseTime: '21:00',
  marketCloseTime: '21:00',     // 마지막 날 폐장 시각
  initialCash: 100000,
  initialCompanyCapital: 100000,
  initialPrice: 10000,
  totalShares: 100,
  founderRatio: 0.2,
  dailyTradeLimit: 5,
  maxTradeAmount: 50000,
  feeRate: 0.01,
  impactPer100k: 0.01,          // 거래 금액 10만 원당 1%
  maxImpact: 0.005,             // 1회 최대 0.5%
  dailyLimit: 0.1,              // 하루 시작가 대비 ±10%
  minPrice: 10,
  scoreCoef: 0.005,             // 기본주가 = 초기가 × [1 + coef × (종합점수 − 50)]
  maxCardUses: 2,
  randomEnabled: false,         // 주가 무작위 변동 사용 여부(관리자 설정)
  randomMaxPct: 1,              // 1회 최대 변동 폭(%) — 1이면 ±1% 안에서 무작위
  randomIntervalMin: 10,        // 변동 간격(분). 예약 실행이 5분마다 돌므로 5분 단위로 맞춰진다
});

export const DEFAULT_CARDS = Object.freeze([
  { id: 'rnd', name: '연구개발', description: '핵심 기술 연구에 투자해 경쟁사와의 기술 격차를 벌립니다.', icon: 'flask-conical', cost: 18000, metric: 'technology', effect: 10, order: 1 },
  { id: 'new_product', name: '신제품 개발', description: '시장의 요구를 반영한 신제품 라인업을 출시합니다.', icon: 'package-plus', cost: 15000, metric: 'product', effect: 10, order: 2 },
  { id: 'marketing', name: '마케팅 캠페인', description: 'SNS와 오프라인 캠페인으로 브랜드를 널리 알립니다.', icon: 'megaphone', cost: 12000, metric: 'brand', effect: 8, order: 3 },
  { id: 'cs', name: '고객 서비스 개선', description: '응대 프로세스를 개선해 고객 경험을 끌어올립니다.', icon: 'headset', cost: 10000, metric: 'satisfaction', effect: 8, order: 4 },
  { id: 'partnership', name: '기업 제휴', description: '전략적 파트너와 손잡고 새로운 시장으로 확장합니다.', icon: 'handshake', cost: 15000, metric: 'scalability', effect: 10, order: 5 },
  { id: 'csr', name: '사회공헌 활동', description: '지역 사회와 함께하는 활동으로 기업 신뢰를 쌓습니다.', icon: 'heart-handshake', cost: 10000, metric: 'reputation', effect: 8, order: 6 },
]);

export class MarketError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** 금액·주가는 정수 원 단위 */
export const won = (n) => Math.round(Number(n));
export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export function withDefaults(settings) {
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

// ───────────────────────── 시간 (Asia/Seoul) ─────────────────────────

/** Date → { date: 'YYYY-MM-DD', time: 'HH:MM' } (KST) */
export function kstParts(now = new Date()) {
  const k = new Date(now.getTime() + 9 * 3600 * 1000);
  const iso = k.toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

/** 'YYYY-MM-DD' + 'HH:MM'(KST) → Date */
export function kstDate(date, time = '00:00') {
  return new Date(`${date}T${time}:00+09:00`);
}

export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function dayNumber(settings, date) {
  if (!settings.startDate) return 1;
  const diff = (new Date(`${date}T00:00:00Z`) - new Date(`${settings.startDate}T00:00:00Z`)) / 86400000;
  return Math.round(diff) + 1;
}

// ───────────────────────── 기업 가치 ─────────────────────────

export function defaultMetrics() {
  return Object.fromEntries(METRICS.map((m) => [m, 50]));
}

export function compositeScore(metrics) {
  const sum = METRICS.reduce((s, m) => s + Number(metrics?.[m] ?? 50), 0);
  return round2(sum / METRICS.length);
}

export function basePrice(score, settings) {
  const s = withDefaults(settings);
  return s.initialPrice * (1 + s.scoreCoef * (score - 50));
}

/** 거래 금액에 따른 주가 변동률(0 ~ maxImpact) */
export function priceImpact(amount, settings) {
  const s = withDefaults(settings);
  return Math.min(s.maxImpact, (amount / 100000) * s.impactPer100k);
}

/** 일일 ±제한과 최저가를 적용한 뒤 정수(원)로 반올림 */
export function clampPrice(price, dayOpenPrice, settings) {
  const s = withDefaults(settings);
  const hi = dayOpenPrice * (1 + s.dailyLimit);
  const lo = Math.max(s.minPrice, dayOpenPrice * (1 - s.dailyLimit));
  return Math.round(Math.min(hi, Math.max(lo, price)));
}

// ───────────────────────── 기업 생성 / 창업자 지분 ─────────────────────────

export function newCompany(input, settings) {
  const s = withDefaults(settings);
  const totalShares = s.totalShares;
  const founderShares = Math.round(totalShares * s.founderRatio);
  const capital = won(input.initialCapital ?? s.initialCompanyCapital);
  const metrics = defaultMetrics();
  return {
    classroomId: input.classroomId,
    name: String(input.name).trim(),
    ticker: String(input.ticker).trim().toUpperCase(),
    logoUrl: input.logoUrl || '',
    description: input.description || '',
    sector: input.sector || '',
    status: input.status || 'pending',
    initialCapital: capital,
    capital,
    totalShares,
    founderShares,
    exchangeShares: totalShares - founderShares,
    investorShares: 0,
    initialPrice: s.initialPrice,
    currentPrice: s.initialPrice,
    dayOpenPrice: s.initialPrice,
    metrics,
    compositeScore: compositeScore(metrics),
    founders: [],
    founderUids: [],
    cardUses: {},
    volumeToday: 0,
    amountToday: 0,
    tradesToday: 0,
    volumeTotal: 0,
    isDemo: !!input.isDemo,
  };
}

/** 창업자 지분을 팀원에게 균등 분배(나머지는 앞 순서부터 1주씩) */
export function splitFounderShares(founderShares, n) {
  if (n <= 0) return [];
  const base = Math.floor(founderShares / n);
  let rem = founderShares - base * n;
  return Array.from({ length: n }, () => base + (rem-- > 0 ? 1 : 0));
}

export function validateCompanyInput(input) {
  const name = String(input?.name ?? '').trim();
  const ticker = String(input?.ticker ?? '').trim().toUpperCase();
  if (name.length < 1 || name.length > 40) throw new MarketError('invalid-argument', '기업명은 1~40자로 입력하세요.');
  if (!/^[A-Z0-9]{2,8}$/.test(ticker)) throw new MarketError('invalid-argument', '종목 코드는 영문 대문자/숫자 2~8자입니다.');
  if (input.initialCapital != null && !(Number(input.initialCapital) >= 0)) throw new MarketError('invalid-argument', '초기 자금이 올바르지 않습니다.');
  return { name, ticker };
}

export function supplyIsValid(company) {
  return company.founderShares + company.investorShares + company.exchangeShares === company.totalShares;
}

// ───────────────────────── 주식 거래 ─────────────────────────

/** 매수/매도 화면용 미리보기(검증 없이 계산만) */
export function quoteTrade({ side, quantity, price, settings }) {
  const s = withDefaults(settings);
  const amount = quantity * price;
  const fee = Math.round(amount * s.feeRate);
  const total = side === 'buy' ? amount + fee : amount - fee;
  return { amount, fee, total };
}

/** 현재 조건에서 매수 가능한 최대 수량 */
export function maxBuyQuantity({ cash, price, exchangeShares, settings }) {
  const s = withDefaults(settings);
  if (!(price > 0)) return 0;
  let q = Math.min(
    Math.floor(s.maxTradeAmount / price),
    Math.floor(cash / (price * (1 + s.feeRate))),
    exchangeShares,
  );
  q = Math.max(0, q);
  // 반올림 오차 보정
  while (q > 0) {
    const { amount, total } = quoteTrade({ side: 'buy', quantity: q, price, settings: s });
    if (total <= cash && amount <= s.maxTradeAmount) break;
    q -= 1;
  }
  return q;
}

export function maxSellQuantity({ holdingQty, price, settings }) {
  const s = withDefaults(settings);
  if (!(price > 0)) return 0;
  let q = Math.min(holdingQty, Math.floor(s.maxTradeAmount / price));
  while (q > 0 && q * price > s.maxTradeAmount) q -= 1;
  return Math.max(0, q);
}

/**
 * 거래 실행(검증 → 계산). 상태를 바꾸지 않고 새 상태를 반환한다.
 * @param ctx.settings  시장 설정
 * @param ctx.day       현재 운영일 { id, date } | null
 * @param ctx.company   기업 문서
 * @param ctx.profile   거래자 프로필(cash, tradeCount, classroomId, suspended …)
 * @param ctx.holding   보유 문서 { quantity, avgPrice } | null
 * @param ctx.uid       거래자 uid
 */
export function executeTrade({ settings, day, company, profile, holding, uid, side, quantity }) {
  const s = withDefaults(settings);

  // 1~3. 인증·시장·기업 확인
  if (!uid || !profile) throw new MarketError('unauthenticated', '로그인이 필요합니다.');
  if (profile.suspended) throw new MarketError('permission-denied', '정지된 계정은 거래할 수 없습니다.');
  if (side !== 'buy' && side !== 'sell') throw new MarketError('invalid-argument', '거래 종류가 올바르지 않습니다.');
  if (!Number.isInteger(quantity) || quantity < 1) throw new MarketError('invalid-argument', '거래 수량은 1주 이상의 정수여야 합니다.');
  if (s.status !== 'open') throw new MarketError('failed-precondition', s.status === 'paused' ? '시장이 일시 정지되었습니다.' : '시장이 개장되어 있지 않습니다.');
  if (!day) throw new MarketError('failed-precondition', '오늘의 운영일이 아직 시작되지 않았습니다.');
  if (!company) throw new MarketError('not-found', '존재하지 않는 기업입니다.');
  if (company.status !== 'approved') throw new MarketError('failed-precondition', '현재 거래할 수 없는 기업입니다.');
  if (company.classroomId !== profile.classroomId) throw new MarketError('permission-denied', '다른 학급의 기업은 거래할 수 없습니다.');
  if ((company.founderUids || []).includes(uid)) throw new MarketError('permission-denied', '자신이 창업한 기업의 주식은 거래할 수 없습니다.');

  // 4~5. 거래 횟수
  const tc = profile.tradeCount && profile.tradeCount.dayId === day.id ? profile.tradeCount.count : 0;
  if (tc >= s.dailyTradeLimit) throw new MarketError('resource-exhausted', `하루 거래 횟수(${s.dailyTradeLimit}회)를 모두 사용했습니다.`);

  // 6. 가격·수수료
  const price = company.currentPrice;
  const { amount, fee, total } = quoteTrade({ side, quantity, price, settings: s });
  if (amount > s.maxTradeAmount) throw new MarketError('invalid-argument', `1회 거래 한도(${s.maxTradeAmount.toLocaleString('ko-KR')}원)를 초과했습니다.`);

  const held = holding?.quantity ?? 0;
  const avg = holding?.avgPrice ?? 0;
  let cash = profile.cash;
  let newQty;
  let newAvg;
  let realized = 0;
  let exchangeShares = company.exchangeShares;
  let investorShares = company.investorShares;

  if (side === 'buy') {
    if (exchangeShares < quantity) throw new MarketError('failed-precondition', `거래소 잔여 물량이 부족합니다. (남은 물량 ${exchangeShares}주)`);
    if (cash < total) throw new MarketError('failed-precondition', '보유 현금이 부족합니다.');
    cash -= total;
    newQty = held + quantity;
    newAvg = round2((avg * held + amount) / newQty);
    exchangeShares -= quantity;
    investorShares += quantity;
  } else {
    if (held < quantity) throw new MarketError('failed-precondition', `보유 수량(${held}주)보다 많이 매도할 수 없습니다.`);
    cash += total;
    newQty = held - quantity;
    newAvg = newQty === 0 ? 0 : avg;
    realized = Math.round((price - avg) * quantity - fee);
    exchangeShares += quantity;
    investorShares -= quantity;
  }

  // 9~10. 주가 변동
  const impact = priceImpact(amount, s);
  const raw = side === 'buy' ? price * (1 + impact) : price * (1 - impact);
  const priceAfter = clampPrice(raw, company.dayOpenPrice, s);

  const nextCompany = {
    exchangeShares,
    investorShares,
    currentPrice: priceAfter,
    volumeToday: (company.volumeToday || 0) + quantity,
    amountToday: (company.amountToday || 0) + amount,
    tradesToday: (company.tradesToday || 0) + 1,
    volumeTotal: (company.volumeTotal || 0) + quantity,
  };
  if (!supplyIsValid({ ...company, ...nextCompany })) {
    throw new MarketError('internal', '주식 총량 검증에 실패했습니다.');
  }

  const changeBefore = (price - company.dayOpenPrice) / company.dayOpenPrice;
  const changeAfter = (priceAfter - company.dayOpenPrice) / company.dayOpenPrice;
  let movement = null;
  const crossed = (t) => Math.abs(changeBefore) < t && Math.abs(changeAfter) >= t;
  if (crossed(s.dailyLimit - 1e-9)) movement = changeAfter > 0 ? 'limit-up' : 'limit-down';
  else if (crossed(0.05)) movement = changeAfter > 0 ? 'surge' : 'plunge';

  return {
    company: nextCompany,
    profile: {
      cash,
      realizedPnl: Math.round((profile.realizedPnl || 0) + realized),
      tradeCount: { dayId: day.id, count: tc + 1 },
    },
    holding: { quantity: newQty, avgPrice: newAvg },
    trade: {
      userId: uid,
      nickname: profile.nickname,
      companyId: company.id,
      companyName: company.name,
      ticker: company.ticker,
      classroomId: company.classroomId,
      dayId: day.id,
      side,
      quantity,
      price,
      amount,
      fee,
      total,
      priceAfter,
      realizedPnl: realized,
      isDemo: !!company.isDemo,
    },
    ledger: { delta: side === 'buy' ? -total : total, balanceAfter: cash, reason: side },
    tick: { companyId: company.id, classroomId: company.classroomId, price: priceAfter, reason: 'trade' },
    movement,
    remainingTrades: s.dailyTradeLimit - (tc + 1),
  };
}

// ───────────────────────── 무작위 주가 변동 ─────────────────────────

/**
 * 무작위 주가 변동(관리자가 켠 경우에만, 서버에서 실행)
 * @param rand 0 이상 1 미만의 난수(서버: crypto)
 * 변동률은 −최대폭 ~ +최대폭 사이에서 고르게 고르고, 일일 ±한도와 최저가를 그대로 적용한다.
 */
export function randomMove({ company, settings, rand }) {
  const s = withDefaults(settings);
  const max = Math.max(0, Number(s.randomMaxPct) || 0) / 100;
  const rate = (rand * 2 - 1) * max;
  const priceAfter = clampPrice(company.currentPrice * (1 + rate), company.dayOpenPrice || company.currentPrice, s);
  return { rate, priceAfter };
}

/** 지금 무작위 변동을 실행할 때인지(마지막 실행 후 간격이 지났는지) */
export function randomMoveDue({ settings, nowMs, lastMs }) {
  const s = withDefaults(settings);
  if (!s.randomEnabled || s.status !== 'open' || !s.currentDay || !(s.randomMaxPct > 0)) return false;
  const interval = Math.max(5, Number(s.randomIntervalMin) || 10) * 60000;
  return !lastMs || nowMs - lastMs >= interval - 60000; // 예약 실행 시각의 오차(최대 1분) 허용
}

// ───────────────────────── 경영 카드 ─────────────────────────

/** 오늘 제공 가능한 카드(활성, 사용 횟수 미만, 자금 충분) */
export function eligibleCards({ cards, cardUses, capital, settings }) {
  const s = withDefaults(settings);
  return cards.filter((c) => c.isActive !== false && (cardUses?.[c.id] || 0) < s.maxCardUses && c.cost <= capital);
}

/**
 * 서버 난수로 서로 다른 카드 최대 3장 선택
 * @param randomInt (max) => 0..max-1 정수 (서버: crypto.randomInt)
 */
export function pickOffers({ cards, cardUses, capital, settings, randomInt }) {
  const pool = eligibleCards({ cards, cardUses, capital, settings }).map((c) => c.id);
  // Fisher–Yates
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, 3);
}

/** 투표 집계 결과 */
export function tallyVotes(votes, offerCardIds) {
  const tally = Object.fromEntries(offerCardIds.map((id) => [id, 0]));
  for (const cardId of Object.values(votes || {})) {
    if (cardId in tally) tally[cardId] += 1;
  }
  return tally;
}

/**
 * 투표 결과로 실행할 카드 결정
 * 최다 득표 → 동률이면 저렴한 카드 → 표와 비용 모두 같으면 실행하지 않음
 */
export function decideWinner({ tally, cards }) {
  const byId = Object.fromEntries(cards.map((c) => [c.id, c]));
  const entries = Object.entries(tally).filter(([id, n]) => n > 0 && byId[id]);
  if (entries.length === 0) return { status: 'skipped_no_votes', cardId: null };
  const maxVotes = Math.max(...entries.map(([, n]) => n));
  const top = entries.filter(([, n]) => n === maxVotes).map(([id]) => byId[id]);
  const minCost = Math.min(...top.map((c) => c.cost));
  const cheapest = top.filter((c) => c.cost === minCost);
  if (cheapest.length > 1) return { status: 'skipped_tie', cardId: null };
  return { status: 'executed', cardId: cheapest[0].id };
}

/** 경영 카드 실행 결과(기업 상태 변경) */
export function applyCard({ company, card, settings }) {
  const s = withDefaults(settings);
  if (company.capital < card.cost) return { status: 'skipped_funds' };
  const metrics = { ...defaultMetrics(), ...company.metrics };
  const scoreBefore = compositeScore(metrics);
  metrics[card.metric] = Math.min(100, Math.max(0, metrics[card.metric] + card.effect));
  const scoreAfter = compositeScore(metrics);
  const priceBefore = company.currentPrice;
  const baseBefore = basePrice(scoreBefore, s);
  const baseAfter = basePrice(scoreAfter, s);
  const priceAfter = Math.max(s.minPrice, Math.round(priceBefore * (baseAfter / baseBefore)));
  return {
    status: 'executed',
    company: {
      capital: company.capital - card.cost,
      metrics,
      compositeScore: scoreAfter,
      currentPrice: priceAfter,
      cardUses: { ...(company.cardUses || {}), [card.id]: (company.cardUses?.[card.id] || 0) + 1 },
    },
    action: {
      cardId: card.id,
      cardName: card.name,
      cost: card.cost,
      metric: card.metric,
      effect: card.effect,
      scoreBefore,
      scoreAfter,
      priceBefore,
      priceAfter,
    },
  };
}

/** 투표 가능 여부(마감 시각 검사 포함) */
export function assertCanVote({ settings, day, company, uid, offer, cardId, now = new Date() }) {
  const s = withDefaults(settings);
  if (!uid) throw new MarketError('unauthenticated', '로그인이 필요합니다.');
  if (!company) throw new MarketError('not-found', '존재하지 않는 기업입니다.');
  if (!(company.founderUids || []).includes(uid)) throw new MarketError('permission-denied', '해당 기업의 창업자만 투표할 수 있습니다.');
  if (s.status === 'closed' || s.status === 'preparing') throw new MarketError('failed-precondition', '시장이 운영 중이 아닙니다.');
  if (s.votingPaused) throw new MarketError('failed-precondition', '경영 투표가 일시 정지되었습니다.');
  if (!day) throw new MarketError('failed-precondition', '오늘의 운영일이 아직 시작되지 않았습니다.');
  if (day.voteClosedAt || day.voteProcessedAt) throw new MarketError('failed-precondition', '오늘의 투표는 이미 마감되었습니다.');
  if (now >= kstDate(day.date, s.voteCloseTime)) throw new MarketError('failed-precondition', '투표 마감 시간이 지났습니다.');
  if (!offer || !offer.cards.includes(cardId)) throw new MarketError('invalid-argument', '오늘 배정된 카드만 선택할 수 있습니다.');
}

// ───────────────────────── 스케줄러 판단 ─────────────────────────

/**
 * 지금 해야 할 예약 작업을 결정한다(브라우저 타이머가 아니라 서버 스케줄러에서 호출).
 * @returns {{openMarket:boolean, openDay:string|null, closeVoteDay:string|null, closeMarket:boolean}}
 */
export function planSchedule({ settings, now = new Date(), latestDay }) {
  const s = withDefaults(settings);
  const { date, time } = kstParts(now);
  const plan = { openMarket: false, openDay: null, closeVoteDay: null, closeMarket: false };
  if (!s.startDate || !s.endDate) return plan;
  const inPeriod = date >= s.startDate && date <= s.endDate;

  if (s.status === 'preparing' && inPeriod && time >= s.dayOpenTime) {
    plan.openMarket = true;
  }
  const active = s.status === 'open' || s.status === 'paused' || plan.openMarket;
  if (!active) return plan;

  // 지난 운영일의 투표가 아직 처리되지 않았다면 먼저 처리
  if (latestDay && !latestDay.voteProcessedAt && !s.votingPaused) {
    const due = latestDay.date < date || (latestDay.date === date && time >= s.voteCloseTime);
    if (due) plan.closeVoteDay = latestDay.date;
  }
  const pastEnd = date > s.endDate || (date === s.endDate && time >= s.marketCloseTime);
  if (pastEnd) {
    plan.closeMarket = s.status !== 'closed';
    return plan;
  }
  if (inPeriod && time >= s.dayOpenTime && (!latestDay || latestDay.date < date)) {
    plan.openDay = date;
  }
  return plan;
}
