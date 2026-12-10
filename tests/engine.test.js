// 시장 엔진 단위 테스트: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS, DEFAULT_CARDS, executeTrade, priceImpact, clampPrice, basePrice, compositeScore, newCompany,
  splitFounderShares, pickOffers, tallyVotes, decideWinner, applyCard, assertCanVote, planSchedule, quoteTrade,
  maxBuyQuantity, supplyIsValid, kstParts, MarketError,
} from '../functions/src/engine.js';

const S = { ...DEFAULT_SETTINGS, status: 'open' };
const day = { id: '2026-12-10', date: '2026-12-10', dayNumber: 1 };
const company = () => ({ id: 'A', ...newCompany({ name: '에이', ticker: 'AAA', classroomId: 'c1', status: 'approved' }, S), founderUids: ['f1'] });
const profile = (cash = 100000) => ({ nickname: '학생', classroomId: 'c1', cash, realizedPnl: 0, tradeCount: null });
const code = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof MarketError, e.message); return e.code; } return 'ok'; };

test('기본 설정: 초기 주가 10,000원, 발행 100주, 창업자 20주 / 거래소 80주', () => {
  const c = company();
  assert.equal(c.currentPrice, 10000);
  assert.equal(c.totalShares, 100);
  assert.equal(c.founderShares, 20);
  assert.equal(c.exchangeShares, 80);
  assert.ok(supplyIsValid(c));
});

test('창업자 지분 균등 분배: 4명 5주씩, 5명 4주씩', () => {
  assert.deepEqual(splitFounderShares(20, 4), [5, 5, 5, 5]);
  assert.deepEqual(splitFounderShares(20, 5), [4, 4, 4, 4, 4]);
  assert.deepEqual(splitFounderShares(20, 3), [7, 7, 6]);
  assert.deepEqual(splitFounderShares(20000, 4), [5000, 5000, 5000, 5000]);
});

test('주가 변동률 = min(0.5%, 거래금액/100,000 × 1%)', () => {
  assert.equal(priceImpact(10000, S), 0.001);
  assert.ok(Math.abs(priceImpact(30000, S) - 0.003) < 1e-12);
  assert.equal(priceImpact(50000, S), 0.005);
  assert.equal(priceImpact(90000, S), 0.005);
});

test('기본 주가 공식(초기 주가 기준)', () => {
  assert.equal(basePrice(50, S), 10000);
  assert.equal(basePrice(60, S), 10500);
  assert.equal(basePrice(100, S), 12500);
  assert.equal(basePrice(50, { initialPrice: 1000 }), 1000);
  assert.equal(basePrice(60, { initialPrice: 1000 }), 1050);
});

test('일일 ±10% 제한과 최저가', () => {
  assert.equal(clampPrice(12000, 10000, S), 11000);
  assert.equal(clampPrice(8000, 10000, S), 9000);
  assert.equal(clampPrice(5, 10, S), 10);
});

test('매수: 현금·물량·보유량·주가가 정확히 변한다', () => {
  const c = company();
  const r = executeTrade({ settings: S, day, company: c, profile: profile(), holding: null, uid: 'u1', side: 'buy', quantity: 3 });
  assert.equal(r.trade.amount, 30000);
  assert.equal(r.trade.fee, 300);
  assert.equal(r.profile.cash, 100000 - 30300);
  assert.equal(r.company.exchangeShares, 77);
  assert.equal(r.company.investorShares, 3);
  assert.equal(r.holding.quantity, 3);
  assert.equal(r.trade.priceAfter, 10030); // +0.3%
  assert.equal(r.profile.tradeCount.count, 1);
});

test('매도: 수수료를 뺀 금액이 입금되고 주가가 내려간다', () => {
  const c = { ...company(), exchangeShares: 77, investorShares: 3 };
  const r = executeTrade({ settings: S, day, company: c, profile: profile(0), holding: { quantity: 3, avgPrice: 10000 }, uid: 'u1', side: 'sell', quantity: 3 });
  assert.equal(r.profile.cash, 30000 - 300);
  assert.equal(r.trade.priceAfter, 9970);
  assert.equal(r.holding.quantity, 0);
  assert.equal(r.trade.realizedPnl, -300);
});

test('거래 검증 오류 코드', () => {
  const c = company();
  const base = { settings: S, day, company: c, profile: profile(), holding: null, uid: 'u1', side: 'buy', quantity: 1 };
  assert.equal(code(() => executeTrade({ ...base, profile: profile(5000) })), 'failed-precondition'); // 잔액 부족
  assert.equal(code(() => executeTrade({ ...base, quantity: 6 })), 'invalid-argument'); // 1회 한도 50,000 초과
  assert.equal(code(() => executeTrade({ ...base, quantity: 1.5 })), 'invalid-argument'); // 소수점 주식
  assert.equal(code(() => executeTrade({ ...base, side: 'sell', quantity: 1 })), 'failed-precondition'); // 공매도
  assert.equal(code(() => executeTrade({ ...base, uid: 'f1' })), 'permission-denied'); // 자기 회사
  assert.equal(code(() => executeTrade({ ...base, settings: { ...S, status: 'closed' } })), 'failed-precondition');
  assert.equal(code(() => executeTrade({ ...base, day: null })), 'failed-precondition');
  assert.equal(code(() => executeTrade({ ...base, company: { ...c, status: 'halted' } })), 'failed-precondition');
  assert.equal(code(() => executeTrade({ ...base, company: { ...c, classroomId: 'other' } })), 'permission-denied');
  assert.equal(code(() => executeTrade({ ...base, company: { ...c, exchangeShares: 0, investorShares: 80 } })), 'failed-precondition');
  assert.equal(code(() => executeTrade({ ...base, profile: { ...profile(), tradeCount: { dayId: day.id, count: 5 } } })), 'resource-exhausted');
  // 날짜가 바뀌면 거래 횟수 초기화
  assert.equal(code(() => executeTrade({ ...base, profile: { ...profile(), tradeCount: { dayId: '2026-12-09', count: 5 } } })), 'ok');
});

test('1회 거래 금액 기준은 수수료 제외 금액', () => {
  const c = { ...company(), currentPrice: 10000 };
  const r = executeTrade({ settings: S, day, company: c, profile: profile(), holding: null, uid: 'u1', side: 'buy', quantity: 5 });
  assert.equal(r.trade.amount, 50000);
  assert.equal(r.profile.cash, 100000 - 50500);
  assert.equal(maxBuyQuantity({ cash: 100000, price: 10000, exchangeShares: 80, settings: S }), 5);
  assert.deepEqual(quoteTrade({ side: 'sell', quantity: 2, price: 10000, settings: S }), { amount: 20000, fee: 200, total: 19800 });
});

test('카드 배정: 서로 다른 3장, 2회 사용 카드·자금 부족 카드 제외, 남은 카드만', () => {
  let i = 0;
  const rnd = (n) => (i++ * 7) % n;
  const three = pickOffers({ cards: DEFAULT_CARDS, cardUses: {}, capital: 100000, settings: S, randomInt: rnd });
  assert.equal(three.length, 3);
  assert.equal(new Set(three).size, 3);
  const used = pickOffers({ cards: DEFAULT_CARDS, cardUses: { rnd: 2, marketing: 2, cs: 2, csr: 2 }, capital: 100000, settings: S, randomInt: rnd });
  assert.deepEqual(used.sort(), ['new_product', 'partnership']);
  const poor = pickOffers({ cards: DEFAULT_CARDS, cardUses: {}, capital: 11000, settings: S, randomInt: rnd });
  assert.deepEqual(poor.sort(), ['cs', 'csr']);
  assert.deepEqual(pickOffers({ cards: DEFAULT_CARDS, cardUses: {}, capital: 9000, settings: S, randomInt: rnd }), []);
});

test('투표 집계: 최다 득표 → 저렴한 카드 → 같으면 미실행', () => {
  const cards = DEFAULT_CARDS;
  assert.deepEqual(decideWinner({ tally: { rnd: 2, marketing: 1, partnership: 0 }, cards }), { status: 'executed', cardId: 'rnd' });
  assert.deepEqual(decideWinner({ tally: { rnd: 2, marketing: 2 }, cards }), { status: 'executed', cardId: 'marketing' });
  assert.deepEqual(decideWinner({ tally: { new_product: 1, partnership: 1 }, cards }), { status: 'skipped_tie', cardId: null });
  assert.deepEqual(decideWinner({ tally: { rnd: 0 }, cards }), { status: 'skipped_no_votes', cardId: null });
  assert.deepEqual(tallyVotes({ a: 'rnd', b: 'rnd', c: 'cs', d: 'nope' }, ['rnd', 'cs', 'csr']), { rnd: 2, cs: 1, csr: 0 });
});

test('카드 실행: 자금 차감, 지표 상승(최대 100), 주가 = 이전 주가 × 기본주가 비율', () => {
  const c = { ...company(), currentPrice: 10200 };
  const rndCard = DEFAULT_CARDS.find((x) => x.id === 'rnd');
  const r = applyCard({ company: c, card: rndCard, settings: S });
  assert.equal(r.status, 'executed');
  assert.equal(r.company.capital, 82000);
  assert.equal(r.company.metrics.technology, 60);
  assert.equal(r.company.compositeScore, compositeScore({ ...c.metrics, technology: 60 }));
  const expected = Math.round(10200 * (basePrice(r.company.compositeScore, S) / basePrice(50, S)));
  assert.equal(r.company.currentPrice, expected);
  assert.equal(r.company.cardUses.rnd, 1);
  const capped = applyCard({ company: { ...c, metrics: { ...c.metrics, technology: 95 } }, card: rndCard, settings: S });
  assert.equal(capped.company.metrics.technology, 100);
  assert.equal(applyCard({ company: { ...c, capital: 1000 }, card: rndCard, settings: S }).status, 'skipped_funds');
});

test('투표 권한·마감 검사', () => {
  const c = company();
  const offer = { cards: ['rnd', 'cs', 'csr'] };
  const base = { settings: S, day, company: c, uid: 'f1', offer, cardId: 'rnd', now: new Date('2026-12-10T20:00:00+09:00') };
  assert.equal(code(() => assertCanVote(base)), 'ok');
  assert.equal(code(() => assertCanVote({ ...base, uid: 'x' })), 'permission-denied');
  assert.equal(code(() => assertCanVote({ ...base, cardId: 'marketing' })), 'invalid-argument');
  assert.equal(code(() => assertCanVote({ ...base, now: new Date('2026-12-10T21:00:00+09:00') })), 'failed-precondition');
  assert.equal(code(() => assertCanVote({ ...base, day: { ...day, voteClosedAt: 1 } })), 'failed-precondition');
  assert.equal(code(() => assertCanVote({ ...base, settings: { ...S, votingPaused: true } })), 'failed-precondition');
});

test('스케줄러 판단(Asia/Seoul)', () => {
  const s = { ...S, status: 'preparing', startDate: '2026-12-10', endDate: '2026-12-16' };
  assert.deepEqual(planSchedule({ settings: s, now: new Date('2026-12-10T00:04:00+09:00') }), { openMarket: false, openDay: null, closeVoteDay: null, closeMarket: false });
  assert.equal(planSchedule({ settings: s, now: new Date('2026-12-10T00:05:00+09:00') }).openMarket, true);
  const open = { ...s, status: 'open' };
  const d1 = { date: '2026-12-10', voteProcessedAt: null };
  assert.equal(planSchedule({ settings: open, now: new Date('2026-12-10T21:00:30+09:00'), latestDay: d1 }).closeVoteDay, '2026-12-10');
  assert.equal(planSchedule({ settings: open, now: new Date('2026-12-10T20:59:00+09:00'), latestDay: d1 }).closeVoteDay, null);
  const next = planSchedule({ settings: open, now: new Date('2026-12-11T00:06:00+09:00'), latestDay: { ...d1, voteProcessedAt: 1 } });
  assert.equal(next.openDay, '2026-12-11');
  const end = planSchedule({ settings: open, now: new Date('2026-12-16T21:00:00+09:00'), latestDay: { date: '2026-12-16', voteProcessedAt: null } });
  assert.equal(end.closeVoteDay, '2026-12-16');
  assert.equal(end.closeMarket, true);
  assert.deepEqual(kstParts(new Date('2026-12-10T15:30:00Z')), { date: '2026-12-11', time: '00:30' });
});

test('무작위 주가 변동: ±최대 폭 안, 일일 한도·최저가 유지, 간격·사용 여부 확인', async () => {
  const { randomMove, randomMoveDue } = await import('../functions/src/engine.js');
  const S2 = { ...S, randomEnabled: true, randomMaxPct: 2, randomIntervalMin: 10, status: 'open', currentDay: { id: '2026-12-10' } };
  const c = { currentPrice: 10000, dayOpenPrice: 10000 };
  assert.equal(randomMove({ company: c, settings: S2, rand: 0.5 }).priceAfter, 10000);
  assert.equal(randomMove({ company: c, settings: S2, rand: 0 }).priceAfter, 9800);
  assert.equal(randomMove({ company: c, settings: S2, rand: 0.999999 }).priceAfter, 10200);
  for (let i = 0; i < 200; i += 1) {
    const p = randomMove({ company: c, settings: S2, rand: Math.random() }).priceAfter;
    assert.ok(p >= 9800 && p <= 10200);
  }
  // 일일 상한(+10%)에 붙어 있으면 더 오르지 않는다
  assert.equal(randomMove({ company: { currentPrice: 11000, dayOpenPrice: 10000 }, settings: S2, rand: 0.99 }).priceAfter, 11000);
  // 최저가
  assert.equal(randomMove({ company: { currentPrice: 10, dayOpenPrice: 10 }, settings: { ...S2, randomMaxPct: 10 }, rand: 0 }).priceAfter, 10);
  const now = Date.UTC(2026, 11, 10, 3, 0);
  assert.equal(randomMoveDue({ settings: S2, nowMs: now, lastMs: 0 }), true);
  assert.equal(randomMoveDue({ settings: S2, nowMs: now, lastMs: now - 5 * 60000 }), false);
  assert.equal(randomMoveDue({ settings: S2, nowMs: now, lastMs: now - 10 * 60000 }), true);
  assert.equal(randomMoveDue({ settings: { ...S2, randomEnabled: false }, nowMs: now, lastMs: 0 }), false);
  assert.equal(randomMoveDue({ settings: { ...S2, status: 'paused' }, nowMs: now, lastMs: 0 }), false);
});
