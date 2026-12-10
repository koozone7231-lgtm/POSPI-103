// 데모 백엔드(서버와 같은 엔진을 쓰는 로컬 '서버') 시나리오 테스트
import test from 'node:test';
import assert from 'node:assert/strict';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear() }; };
globalThis.localStorage = mem();
globalThis.sessionStorage = mem();
globalThis.BroadcastChannel = undefined;

// 시각 고정: 오늘(KST) 12:00. 실제 시각에 따라(예: 21시 투표 마감 이후) 결과가 달라지지 않도록 한다.
const RealDate = Date;
const FIXED = new RealDate(`${new RealDate(RealDate.now() + 9 * 3600e3).toISOString().slice(0, 10)}T12:00:00+09:00`).getTime();
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [FIXED])); }
  static now() { return FIXED; }
};

const { demoBackend: api, __demoInternals: D } = await import('../src/services/demo-backend.js');
const { kstParts } = await import('../functions/src/engine.js');

function fresh() {
  localStorage.clear();
  D.seed();
  const st = D.state;
  // 시드의 무작위 거래 대신 깨끗한 상태로 시작: 거래 기록 제거 후 오늘 운영일만 유지
  return st;
}
const as = (uid) => D.setSession(uid, false);
const codeOf = async (p) => { try { await p; return 'ok'; } catch (e) { return e.code; } };
const supplyOk = (c) => c.founderShares + c.investorShares + c.exchangeShares === c.totalShares;
const newStudent = async (email) => {
  D.setSession(null);
  await api.signInGoogle(false, email);
  await api.completeProfile({ nickname: email.split('@')[0], inviteCode: 'DEMO2026' });
  return Object.values(D.state.users).find((u) => u.email === email).uid;
};

test('Google 첫 로그인: 프로필 없음 → 초대 코드 필수, 초기 자금 1회 지급', async () => {
  fresh();
  D.setSession(null);
  await api.signInGoogle(false, 'x@a.kr');
  assert.equal(await api.getMyProfile(), null);
  assert.equal(await codeOf(api.completeProfile({ nickname: 'x', inviteCode: 'WRONG' })), 'invalid-argument');
  assert.equal(await api.getMyProfile(), null);
  const uid = await newStudent('n1@a.kr');
  assert.equal(D.state.profiles[uid].cash, 100000);
  await api.completeProfile({ nickname: 'again', inviteCode: 'DEMO2026' }); // 다시 호출해도
  assert.equal(D.state.ledger.filter((l) => l.userId === uid && l.reason === 'initial_grant').length, 1);
  assert.equal(D.state.profiles[uid].cash, 100000);
});

test('시나리오 2·3·5·12: 잔액 부족, 초과 매도, 자기 회사 매수, 폐장 후 거래', async () => {
  fresh();
  const uid = await newStudent('n2@a.kr');
  const c = D.state.companies.c_grlp;
  D.state.profiles[uid].cash = 5000;
  assert.equal(await codeOf(api.placeTrade(c.id, 'buy', 1)), 'failed-precondition');
  D.state.profiles[uid].cash = 100000;
  assert.equal(await codeOf(api.placeTrade(c.id, 'sell', 1)), 'failed-precondition');
  await api.placeTrade(c.id, 'buy', 2);
  assert.equal(await codeOf(api.placeTrade(c.id, 'sell', 3)), 'failed-precondition');
  as('u1'); // 넥스트에듀 창업자
  assert.equal(await codeOf(api.placeTrade('c_nedu', 'buy', 1)), 'permission-denied');
  as('admin');
  await api.admin('setMarketStatus', { status: 'closed' });
  as(uid);
  assert.equal(await codeOf(api.placeTrade(c.id, 'buy', 1)), 'failed-precondition');
});

test('시나리오 4: 하루 거래 5회 제한, 새 운영일에 초기화', async () => {
  fresh();
  const uid = await newStudent('n3@a.kr');
  for (let i = 0; i < 5; i += 1) await api.placeTrade('c_mdon', 'buy', 1);
  assert.equal(await codeOf(api.placeTrade('c_mdon', 'buy', 1)), 'resource-exhausted');
  as('admin');
  const next = D.state.settings.currentDay.date.replace(/\d+$/, (d) => String(Number(d) + 1).padStart(2, '0'));
  await api.admin('runDailyOpen', { date: next });
  as(uid);
  assert.equal(await codeOf(api.placeTrade('c_mdon', 'buy', 1)), 'ok');
});

test('공급량 불변식: 창업자 + 투자자 + 거래소 = 발행 주식', async () => {
  fresh();
  for (const c of Object.values(D.state.companies)) {
    assert.ok(supplyOk(c), c.ticker);
    const held = Object.values(D.state.holdings).filter((h) => h.companyId === c.id).reduce((s, h) => s + h.quantity, 0);
    assert.equal(held, c.investorShares);
    assert.equal(c.founders.reduce((s, f) => s + f.shares, 0), c.founderShares);
  }
});

test('시나리오 6·7·8: 비창업자 투표 거부, 1인 1표(변경), 마감 후 투표 거부', async () => {
  fresh();
  const day = D.state.settings.currentDay.id;
  const offer = D.state.offers[`c_nedu_${day}`];
  assert.ok(offer.cards.length >= 1);
  const [a, b] = offer.cards;
  as('u5'); // 그린루프 창업자
  assert.equal(await codeOf(api.castVote('c_nedu', a)), 'permission-denied');
  as('u1');
  await api.castVote('c_nedu', a);
  await api.castVote('c_nedu', a);
  assert.equal(D.state.offers[`c_nedu_${day}`].tally[a], 1);
  if (b) {
    await api.castVote('c_nedu', b);
    assert.equal(D.state.offers[`c_nedu_${day}`].tally[a], 0);
    assert.equal(D.state.offers[`c_nedu_${day}`].tally[b], 1);
  }
  assert.equal(Object.values(D.state.votes).filter((v) => v.companyId === 'c_nedu' && v.dayId === day && v.uid === 'u1').length, 1);
  as('admin');
  await api.admin('runVoteClose');
  as('u2');
  assert.equal(await codeOf(api.castVote('c_nedu', a)), 'failed-precondition');
});

test('시나리오 9·14: 카드는 다시 열어도 바뀌지 않고, 결과는 한 번만 실행된다', async () => {
  fresh();
  const day = D.state.settings.currentDay.id;
  const before = JSON.stringify(D.state.offers[`c_fdbg_${day}`].cards);
  as('admin');
  await api.admin('runDailyOpen', { date: day });
  assert.equal(JSON.stringify(D.state.offers[`c_fdbg_${day}`].cards), before);
  const card = D.state.offers[`c_fdbg_${day}`].cards[0];
  for (const u of ['u9', 'u10']) { as(u); await api.castVote('c_fdbg', card); }
  as('admin');
  await api.admin('runVoteClose');
  const capital = D.state.companies.c_fdbg.capital;
  const price = D.state.companies.c_fdbg.currentPrice;
  assert.equal(D.state.actions[`c_fdbg_${day}`].status, 'executed');
  await api.admin('runVoteClose');
  D.serverCloseVoting(day);
  assert.equal(D.state.companies.c_fdbg.capital, capital);
  assert.equal(D.state.companies.c_fdbg.currentPrice, price);
  assert.equal(Object.values(D.state.actions).filter((x) => x.companyId === 'c_fdbg' && x.dayId === day).length, 1);
});

test('시나리오 10·11: 최대 사용 카드와 자금 부족 카드는 제공되지 않는다', async () => {
  fresh();
  const c = D.state.companies.c_grlp;
  c.cardUses = { rnd: 2, new_product: 2, marketing: 2, partnership: 2 };
  c.capital = 50000;
  const m = D.state.companies.c_mdon;
  m.capital = 9000;
  as('admin');
  const day = D.state.settings.currentDay.date;
  const next = new Date(`${day}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
  const nd = next.toISOString().slice(0, 10);
  await api.admin('runDailyOpen', { date: nd });
  assert.deepEqual([...D.state.offers[`c_grlp_${nd}`].cards].sort(), ['cs', 'csr']);
  assert.deepEqual(D.state.offers[`c_mdon_${nd}`].cards, []);
  // 투표 후 실행 전에 자금이 부족해지면 실행하지 않는다
  const n = D.state.companies.c_nedu;
  const card = D.state.offers[`c_nedu_${nd}`].cards[0];
  as('u1'); await api.castVote('c_nedu', card);
  n.capital = 0;
  as('admin'); await api.admin('runVoteClose');
  assert.equal(D.state.actions[`c_nedu_${nd}`].status, 'skipped_funds');
  assert.equal(D.state.companies.c_nedu.capital, 0);
});

test('관리자 권한: 학생은 관리자 작업을 할 수 없다', async () => {
  fresh();
  as('u1');
  assert.equal(await codeOf(api.admin('setMarketStatus', { status: 'closed' })), 'permission-denied');
  assert.equal(await codeOf(api.adminList('profiles')), 'permission-denied');
});

test('시장 초기화: 확인 문구와 정지 상태가 필요하다', async () => {
  fresh();
  as('admin');
  assert.equal(await codeOf(api.admin('resetMarket', { confirm: '시장 초기화' })), 'failed-precondition');
  await api.admin('setMarketStatus', { status: 'paused' });
  assert.equal(await codeOf(api.admin('resetMarket', { confirm: '초기화' })), 'invalid-argument');
  await api.admin('resetMarket', { confirm: '시장 초기화' });
  assert.equal(D.state.trades.length, 0);
  for (const c of Object.values(D.state.companies)) { assert.equal(c.currentPrice, c.initialPrice); assert.equal(c.exchangeShares, 80); }
  for (const p of Object.values(D.state.profiles)) if (p.role !== 'admin') assert.equal(p.cash, 100000);
  assert.equal(D.state.settings.status, 'preparing');
});

test('kstParts 기준 오늘이 데모 운영일이다', () => {
  fresh();
  assert.equal(D.state.settings.currentDay.date, kstParts().date);
});
