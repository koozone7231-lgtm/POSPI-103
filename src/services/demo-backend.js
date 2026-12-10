/**
 * 로컬 데모 백엔드
 * - Firebase 설정이 없을 때 사용한다. 모든 데이터는 이 브라우저(localStorage)에만 저장된다.
 * - 다른 사용자와의 실시간 거래는 불가능하다(같은 브라우저의 다른 탭끼리만 동기화).
 * - 거래·투표·스케줄 규칙은 서버와 같은 엔진(functions/src/engine.js)을 그대로 사용한다.
 */
import {
  DEFAULT_SETTINGS, DEFAULT_CARDS, MarketError, executeTrade, assertCanVote, pickOffers, tallyVotes, decideWinner,
  applyCard, newCompany, splitFounderShares, validateCompanyInput, planSchedule, kstParts, addDays, dayNumber,
  withDefaults, round2, defaultMetrics, compositeScore, METRIC_LABELS, METRICS, randomMove, randomMoveDue,
} from '../../functions/src/engine.js';

const KEY = 'sx-demo-v1';
const SESSION_KEY = 'sx-demo-session';
export const DEMO_INVITE = 'DEMO2026';

let state = null;
const watchers = new Set();
const authListeners = new Set();
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('sx-demo') : null;
let idSeq = Date.now();
const nid = (p = 'id') => `${p}_${(idSeq++).toString(36)}`;
const now = () => Date.now();
const rnd = (max) => Math.floor(Math.random() * max); // 데모 '서버'의 난수

// ───────────────────────── 저장/동기화 ─────────────────────────
function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* 손상 시 새로 생성 */ }
  return null;
}
function save() {
  if (state.ticks.length > 6000) state.ticks = state.ticks.slice(-6000);
  if (state.events.length > 500) state.events = state.events.slice(-500);
  localStorage.setItem(KEY, JSON.stringify(state));
  channel?.postMessage('changed');
}
function emit() {
  watchers.forEach((w) => w());
}
function commit() {
  save();
  emit();
}
channel?.addEventListener('message', () => {
  state = load() || state;
  emit();
});

function err(code, msg) { return new MarketError(code, msg); }

// ───────────────────────── 시드 데이터 ─────────────────────────
const DEMO_COMPANIES = [
  { name: '넥스트에듀', ticker: 'NEDU', sector: '에듀테크', description: 'AI 튜터로 고등학생 맞춤형 학습 경로를 설계하는 에듀테크 스타트업입니다.', team: ['김하늘', '이도윤', '박서연', '최지호'] },
  { name: '그린루프', ticker: 'GRLP', sector: '친환경', description: '교내 플라스틱을 수거·재활용해 굿즈로 만드는 순환경제 스타트업입니다.', team: ['정민준', '강예린', '조우진', '윤채원'] },
  { name: '푸드브릿지', ticker: 'FDBG', sector: '푸드테크', description: '지역 농가와 학교 매점을 잇는 신선식품 직거래 플랫폼입니다.', team: ['장서준', '임지안', '한유나', '오시우'] },
  { name: '메디온', ticker: 'MDON', sector: '헬스케어', description: '청소년 수면·스트레스 데이터를 분석하는 웨어러블 헬스케어 기업입니다.', team: ['서지민', '신하준', '권다은', '황준서', '안소율'] },
];
const DEMO_INVESTORS = ['송태윤', '문지우'];

function seed() {
  const today = kstParts().date;
  const s = { ...DEFAULT_SETTINGS, status: 'open', startDate: addDays(today, -2), endDate: addDays(today, 4), currentDay: null };
  state = {
    version: 3, settings: s,
    cards: DEFAULT_CARDS.map((c) => ({ ...c, isActive: true })),
    classrooms: { demo: { id: 'demo', name: '데모 학급 (예시 데이터)', inviteCode: DEMO_INVITE, isActive: true, isDemo: true, createdAt: now() } },
    users: {}, profiles: {}, companies: {}, holdings: {}, trades: [], ticks: [], ledger: [],
    days: {}, offers: {}, votes: {}, actions: {}, dailyStats: {}, events: [], adminLogs: [], roster: {},
  };
  const mkUser = (uid, email, nickname, role = 'student') => {
    state.users[uid] = { uid, email, provider: 'google' };
    state.profiles[uid] = {
      id: uid, nickname, email, role, classroomId: role === 'admin' ? null : 'demo', isDemo: role !== 'admin',
      cash: role === 'admin' ? 0 : s.initialCash, initialCash: role === 'admin' ? 0 : s.initialCash,
      realizedPnl: 0, suspended: false, tradeCount: null, companyId: null, createdAt: now() - 3 * 86400000,
    };
    if (role !== 'admin') state.ledger.push({ id: `grant_${uid}`, userId: uid, delta: s.initialCash, balanceAfter: s.initialCash, reason: 'initial_grant', createdAt: now() - 3 * 86400000 });
  };
  mkUser('admin', 'admin@demo.local', '관리자(교사)', 'admin');
  let n = 1;
  for (const c of DEMO_COMPANIES) {
    const id = `c_${c.ticker.toLowerCase()}`;
    const company = { id, ...newCompany({ ...c, classroomId: 'demo', isDemo: true, status: 'approved' }, s), createdAt: now() - 3 * 86400000 };
    const uids = c.team.map((nick) => { const uid = `u${n}`; mkUser(uid, `student${n}@demo.local`, nick); n += 1; return uid; });
    const shares = splitFounderShares(company.founderShares, uids.length);
    company.founders = uids.map((u, i) => ({ uid: u, nickname: state.profiles[u].nickname, shares: shares[i] }));
    company.founderUids = uids;
    uids.forEach((u) => { state.profiles[u].companyId = id; });
    state.companies[id] = company;
    state.ticks.push({ companyId: id, price: company.currentPrice, reason: 'init', t: now() - 3 * 86400000 });
  }
  for (const nick of DEMO_INVESTORS) { mkUser(`u${n}`, `student${n}@demo.local`, nick); n += 1; }

  // 지난 이틀간의 시장 활동을 엔진으로 시뮬레이션(차트/순위가 비어 보이지 않도록)
  const students = Object.values(state.profiles).filter((p) => p.role === 'student');
  for (let d = -2; d <= 0; d += 1) {
    const date = addDays(today, d);
    const base = new Date(`${date}T00:05:00+09:00`).getTime();
    serverOpenDay(date, base);
    if (d === 0) break;
    const tradesCount = 26 + rnd(10);
    for (let i = 0; i < tradesCount; i += 1) {
      const p = students[rnd(students.length)];
      const pool = Object.values(state.companies).filter((c) => !c.founderUids.includes(p.id));
      const c = pool[rnd(pool.length)];
      const h = state.holdings[`${p.id}_${c.id}`];
      const sell = h && h.quantity > 0 && Math.random() < 0.35;
      const qty = sell ? 1 + rnd(h.quantity) : 1 + rnd(4);
      try { serverTrade(p.id, c.id, sell ? 'sell' : 'buy', qty, base + 3600000 * (1 + (i / tradesCount) * 19)); } catch { /* 한도 초과 등은 무시 */ }
    }
    // 창업자 투표 후 21:00 마감
    for (const c of Object.values(state.companies)) {
      const offer = state.offers[`${c.id}_${date}`];
      if (!offer?.cards.length) continue;
      c.founderUids.forEach((u, i) => {
        const pick = offer.cards[(i + d + 2) % offer.cards.length === 0 ? 0 : rnd(offer.cards.length)];
        state.votes[`${c.id}_${date}_${u}`] = { companyId: c.id, dayId: date, uid: u, cardId: pick, updatedAt: base };
        offer.tally[pick] = (offer.tally[pick] || 0) + 1;
      });
    }
    serverCloseVoting(date, new Date(`${date}T21:00:00+09:00`).getTime());
  }
  // 오늘 일부 거래
  const todayBase = new Date(`${today}T00:05:00+09:00`).getTime();
  const elapsed = Math.max(0, now() - todayBase);
  for (let i = 0; i < 8; i += 1) {
    const p = students[rnd(students.length)];
    const pool = Object.values(state.companies).filter((c) => !c.founderUids.includes(p.id));
    const c = pool[rnd(pool.length)];
    try { serverTrade(p.id, c.id, 'buy', 1 + rnd(3), todayBase + (elapsed * (i + 1)) / 10); } catch { /* 무시 */ }
  }
  state.events.push({ id: nid('e'), classroomId: null, type: 'notice', message: '데모 모드입니다. 모든 데이터는 이 브라우저에만 저장됩니다.', createdAt: now() });
  save();
}

// ───────────────────────── '서버' 로직(엔진 사용) ─────────────────────────
function addEvent(e, t = now()) {
  state.events.push({ id: nid('e'), classroomId: e.classroomId ?? null, companyId: e.companyId ?? null, type: e.type, message: e.message, payload: e.payload || {}, createdAt: t });
}
function adminLog(actor, action, payload = {}) {
  state.adminLogs.push({ id: nid('l'), adminId: actor, action, payload, createdAt: now() });
}
const S = () => withDefaults(state.settings);

function serverTrade(uid, companyId, side, quantity, t = now()) {
  const s = S();
  const company = state.companies[companyId];
  const profile = state.profiles[uid];
  const hk = `${uid}_${companyId}`;
  const r = executeTrade({ settings: s, day: s.currentDay, company, profile, holding: state.holdings[hk] || null, uid, side, quantity });
  Object.assign(company, r.company);
  Object.assign(profile, r.profile);
  state.holdings[hk] = { userId: uid, companyId, classroomId: company.classroomId, ...r.holding, updatedAt: t };
  const trade = { id: nid('t'), ...r.trade, createdAt: t };
  state.trades.push(trade);
  state.ledger.push({ id: nid('lg'), userId: uid, ...r.ledger, tradeId: trade.id, createdAt: t });
  state.ticks.push({ companyId, price: r.company.currentPrice, reason: 'trade', t });
  const st = state.dailyStats[`${companyId}_${s.currentDay.id}`];
  if (st) {
    st.closePrice = r.company.currentPrice;
    st.highPrice = Math.max(st.highPrice, r.company.currentPrice);
    st.lowPrice = Math.min(st.lowPrice, r.company.currentPrice);
    st.volume += quantity; st.amount = round2(st.amount + r.trade.amount); st.tradeCount += 1;
  }
  addEvent({ classroomId: company.classroomId, companyId, type: side, message: `${profile.nickname}님이 ${company.name}(${company.ticker}) ${quantity.toLocaleString('ko-KR')}주를 ${side === 'buy' ? '매수' : '매도'}했습니다.` }, t);
  if (r.movement) {
    const label = { 'limit-up': '상한가 도달', 'limit-down': '하한가 도달', surge: '급등(+5%)', plunge: '급락(−5%)' }[r.movement];
    addEvent({ classroomId: company.classroomId, companyId, type: r.movement === 'surge' || r.movement === 'limit-up' ? 'surge' : 'plunge', message: `${company.name}(${company.ticker}) ${label}! 현재가 ${r.company.currentPrice.toLocaleString('ko-KR')}` }, t);
  }
  return { ok: true, trade, cash: profile.cash, remainingTrades: r.remainingTrades };
}

function serverOpenDay(date, t = now()) {
  const s = S();
  if (s.currentDay && s.currentDay.date < date && !s.currentDay.voteProcessedAt) serverCloseVoting(s.currentDay.date, t);
  let created = false;
  if (!state.days[date]) {
    if (s.currentDay && s.currentDay.date > date) throw err('failed-precondition', '이미 더 늦은 운영일이 시작되었습니다.');
    const num = dayNumber(s, date);
    state.days[date] = { date, dayNumber: num, openedAt: t, voteClosedAt: null, voteProcessedAt: null };
    state.settings.currentDay = { id: date, date, dayNumber: num, voteClosedAt: null, voteProcessedAt: null };
    addEvent({ type: 'market', message: `${num}일차 운영이 시작되었습니다. 오늘의 경영 카드가 배정되었습니다.` }, t);
    created = true;
  }
  let offered = 0;
  for (const c of Object.values(state.companies)) {
    if (!['approved', 'halted'].includes(c.status)) continue;
    const ok = `${c.id}_${date}`;
    if (state.offers[ok]) continue;
    const cards = c.status === 'approved' ? pickOffers({ cards: state.cards, cardUses: c.cardUses, capital: c.capital, settings: s, randomInt: rnd }) : [];
    state.offers[ok] = { companyId: c.id, classroomId: c.classroomId, dayId: date, cards, tally: Object.fromEntries(cards.map((id) => [id, 0])), voteCount: 0, createdAt: t };
    Object.assign(c, { dayOpenPrice: c.currentPrice, volumeToday: 0, amountToday: 0, tradesToday: 0 });
    state.dailyStats[ok] = { companyId: c.id, dayId: date, openPrice: c.currentPrice, closePrice: c.currentPrice, highPrice: c.currentPrice, lowPrice: c.currentPrice, volume: 0, amount: 0, tradeCount: 0 };
    state.ticks.push({ companyId: c.id, price: c.currentPrice, reason: 'open', t });
    offered += 1;
  }
  return { date, created, offered };
}

function serverCloseVoting(date, t = now()) {
  const day = state.days[date];
  if (!day) throw err('not-found', `${date} 운영일이 없습니다.`);
  day.voteClosedAt = day.voteClosedAt || t;
  if (state.settings.currentDay?.id === date) state.settings.currentDay.voteClosedAt = state.settings.currentDay.voteClosedAt || t;
  const s = S();
  const byId = Object.fromEntries(state.cards.map((c) => [c.id, c]));
  let executed = 0;
  for (const offer of Object.values(state.offers).filter((o) => o.dayId === date)) {
    const ak = `${offer.companyId}_${date}`;
    if (state.actions[ak]) continue; // 멱등성
    const company = state.companies[offer.companyId];
    if (!company) continue;
    const votes = {};
    Object.values(state.votes).filter((v) => v.companyId === company.id && v.dayId === date && company.founderUids.includes(v.uid)).forEach((v) => { votes[v.uid] = v.cardId; });
    const tally = tallyVotes(votes, offer.cards);
    let status; let applied = null; let card = null;
    if (!offer.cards.length) status = 'skipped_no_offers';
    else {
      const dcs = decideWinner({ tally, cards: offer.cards.map((id) => byId[id]).filter(Boolean) });
      status = dcs.status;
      if (dcs.status === 'executed') { card = byId[dcs.cardId]; applied = applyCard({ company, card, settings: s }); status = applied.status; }
    }
    const a = applied?.action || {};
    state.actions[ak] = {
      id: ak, companyId: company.id, classroomId: company.classroomId, dayId: date, status, tally,
      cardId: a.cardId ?? null, cardName: a.cardName ?? null, cost: a.cost ?? 0, metric: a.metric ?? null, effect: a.effect ?? 0,
      scoreBefore: a.scoreBefore ?? company.compositeScore, scoreAfter: a.scoreAfter ?? company.compositeScore,
      priceBefore: a.priceBefore ?? company.currentPrice, priceAfter: a.priceAfter ?? company.currentPrice, createdAt: t,
    };
    Object.assign(offer, { tally, finalCardId: a.cardId ?? null, status });
    if (status === 'executed') {
      Object.assign(company, applied.company);
      state.ticks.push({ companyId: company.id, price: company.currentPrice, reason: 'action', t });
      const st = state.dailyStats[ak];
      if (st) { st.closePrice = company.currentPrice; st.highPrice = Math.max(st.highPrice, company.currentPrice); st.lowPrice = Math.min(st.lowPrice, company.currentPrice); }
      addEvent({ classroomId: company.classroomId, companyId: company.id, type: 'action', message: `${company.name}이(가) '${card.name}'을(를) 실행했습니다. ${METRIC_LABELS[card.metric]} +${card.effect}` }, t);
      executed += 1;
    } else {
      const why = { skipped_tie: '투표 동률(같은 비용)로', skipped_no_votes: '투표가 없어', skipped_funds: '운영 자금이 부족해', skipped_no_offers: '선택 가능한 카드가 없어' }[status];
      addEvent({ classroomId: company.classroomId, companyId: company.id, type: 'action', message: `${company.name}은(는) ${why} 오늘 경영 활동을 실행하지 않았습니다.` }, t);
    }
  }
  day.voteProcessedAt = t;
  if (state.settings.currentDay?.id === date) state.settings.currentDay.voteProcessedAt = t;
  return { date, executed };
}

function serverSetStatus(status, actor = 'system') {
  const s = S();
  if (status === 'closed' && s.currentDay && !s.currentDay.voteProcessedAt) serverCloseVoting(s.currentDay.date);
  if (s.status !== status) {
    state.settings.status = status;
    addEvent({ type: 'market', message: { open: '시장이 개장되었습니다.', paused: '시장이 일시 정지되었습니다.', closed: '시장이 폐장되었습니다. 최종 주가가 확정되었습니다.' }[status] });
    adminLog(actor, 'set_market_status', { from: s.status, to: status });
  }
  if (status === 'open') {
    const today = kstParts().date;
    if (!state.settings.currentDay || state.settings.currentDay.date < today) serverOpenDay(today);
  }
}

/** 데모의 '스케줄러' — 실제 서비스에서는 Cloud Scheduler가 5분마다 실행한다. */
function runScheduler() {
  const s = S();
  const plan = planSchedule({ settings: s, now: new Date(), latestDay: s.currentDay });
  let changed = false;
  if (plan.closeVoteDay) { serverCloseVoting(plan.closeVoteDay); changed = true; }
  if (plan.closeMarket) { serverSetStatus('closed'); changed = true; } else if (plan.openMarket) { serverSetStatus('open'); changed = true; } else if (plan.openDay) { serverOpenDay(plan.openDay); changed = true; }
  // 무작위 주가 변동(관리자 설정, 실제 서비스에서는 서버 예약 실행이 처리)
  const s2 = S();
  if (randomMoveDue({ settings: s2, nowMs: now(), lastMs: s2.lastRandomAt || 0 })) {
    state.settings.lastRandomAt = now();
    const rnd = new Uint32Array(1);
    for (const c of Object.values(state.companies)) {
      if (c.status !== 'approved') continue;
      crypto.getRandomValues(rnd);
      const { priceAfter } = randomMove({ company: c, settings: s2, rand: rnd[0] / 0x100000000 });
      if (priceAfter === c.currentPrice) continue;
      c.currentPrice = priceAfter;
      state.ticks.push({ companyId: c.id, price: priceAfter, reason: 'random', t: now() });
      const st = state.dailyStats[`${c.id}_${s2.currentDay.id}`];
      if (st) Object.assign(st, { closePrice: priceAfter, highPrice: Math.max(st.highPrice, priceAfter), lowPrice: Math.min(st.lowPrice, priceAfter) });
    }
    changed = true;
  }
  if (changed) commit();
}

// ───────────────────────── 인증 ─────────────────────────
let currentUid = null;
function readSession() {
  return localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY);
}
function setSession(uid, remember) {
  localStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(SESSION_KEY);
  if (uid) (remember ? localStorage : sessionStorage).setItem(SESSION_KEY, uid);
  currentUid = uid;
  const u = uid ? state.users[uid] : null;
  authListeners.forEach((cb) => cb(u ? { uid, email: u.email, provider: u.provider } : null));
}

function requireUid() {
  if (!currentUid) throw err('unauthenticated', '로그인이 필요합니다.');
  return currentUid;
}
function requireAdmin() {
  const uid = requireUid();
  if (state.profiles[uid]?.role !== 'admin') throw err('permission-denied', '관리자만 사용할 수 있습니다.');
  return uid;
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const delay = (v) => new Promise((r) => setTimeout(() => r(v), 120));
async function run(fn) {
  await delay();
  const r = fn();
  commit();
  return clone(r ?? { ok: true });
}

// ───────────────────────── 공개 인터페이스 ─────────────────────────
export const demoBackend = {
  mode: 'demo',

  async init() {
    state = load();
    if (!state || state.version !== 3) seed();
    runScheduler();
    setInterval(runScheduler, 30000);
    currentUid = readSession();
    if (currentUid && !state.users[currentUid]) currentUid = null;
  },

  onAuth(cb) {
    authListeners.add(cb);
    const u = currentUid ? state.users[currentUid] : null;
    setTimeout(() => cb(u ? { uid: currentUid, email: u.email, provider: u.provider } : null), 0);
    return () => authListeners.delete(cb);
  },

  /** 데모 계정 바로 로그인(실제 서비스에서는 Google 로그인만 사용) */
  async signInDemo(email, remember) {
    await delay();
    const u = Object.values(state.users).find((x) => x.email === String(email).trim().toLowerCase());
    if (!u) throw err('not-found', '데모 계정을 찾을 수 없습니다.');
    if (state.profiles[u.uid]?.suspended) throw err('permission-denied', '정지된 계정입니다. 관리자에게 문의하세요.');
    setSession(u.uid, remember);
  },

  /**
   * 데모: Google 로그인을 흉내 낸다. 처음 보는 계정이면 가입 마무리(닉네임·초대 코드) 단계로 이어진다.
   * demoEmail을 주면 그 이메일의 가상 Google 계정으로 로그인한다(테스트용).
   */
  async signInGoogle(remember, demoEmail) {
    await delay();
    const email = String(demoEmail || `google.user${Object.keys(state.users).length + 1}@gmail.example`).toLowerCase();
    let u = Object.values(state.users).find((x) => x.email === email);
    if (!u) {
      const uid = nid('g');
      u = state.users[uid] = { uid, email, provider: 'google' };
      save();
    }
    if (state.profiles[u.uid]?.suspended) throw err('permission-denied', '정지된 계정입니다. 관리자에게 문의하세요.');
    setSession(u.uid, remember);
  },

  async completeProfile({ nickname, inviteCode }) {
    const uid = requireUid();
    await delay();
    if (state.profiles[uid]) return clone(state.profiles[uid]);
    const cls = Object.values(state.classrooms).find((c) => c.inviteCode === String(inviteCode).trim().toUpperCase() && c.isActive);
    if (!cls) throw err('invalid-argument', '유효하지 않거나 비활성화된 초대 코드입니다.');
    createProfile(uid, state.users[uid].email, nickname, cls);
    commit();
    return clone(state.profiles[uid]);
  },

  async signOut() { setSession(null); },

  async getMyProfile() {
    return currentUid && state.profiles[currentUid] ? clone({ ...state.profiles[currentUid], id: currentUid }) : null;
  },

  listDemoAccounts() {
    return Object.values(state.profiles)
      .map((p) => ({ uid: p.id, email: state.users[p.id]?.email, nickname: p.nickname, role: p.role, companyId: p.companyId, company: state.companies[p.companyId]?.name }))
      .filter((a) => a.email);
  },

  async resetDemo() {
    localStorage.removeItem(KEY);
    seed();
    setSession(null);
    emit();
  },

  /** 실시간 구독(데모: 상태가 바뀔 때마다 호출) */
  watch(uid, h) {
    const push = () => {
      const p = state.profiles[uid];
      if (!p) return;
      const cls = p.classroomId;
      const isAdmin = p.role === 'admin';
      h.settings?.(clone(state.settings));
      h.cards?.(clone(state.cards));
      h.companies?.(clone(Object.values(state.companies).filter((c) => isAdmin || (c.classroomId === cls && c.status !== 'pending'))));
      h.profile?.(clone({ ...p, id: uid }));
      h.holdings?.(clone(Object.values(state.holdings).filter((x) => x.userId === uid)));
      h.events?.(clone(state.events.filter((e) => isAdmin || !e.classroomId || e.classroomId === cls).slice(-60).reverse()));
      h.trades?.(clone(state.trades.filter((t) => isAdmin || t.classroomId === cls).slice(-60).reverse()));
    };
    watchers.add(push);
    h.status?.(true);
    push();
    return () => watchers.delete(push);
  },

  async getTicks({ companyId, sinceMs = 0 } = {}) {
    return clone(state.ticks.filter((k) => (!companyId || k.companyId === companyId) && k.t >= sinceMs));
  },
  async getTrades({ companyId, userId, limit = 50 } = {}) {
    return clone(state.trades.filter((t) => (!companyId || t.companyId === companyId) && (!userId || t.userId === userId)).slice(-limit).reverse());
  },
  async getActions({ companyId, limit = 30 } = {}) {
    return clone(Object.values(state.actions).filter((a) => !companyId || a.companyId === companyId).sort((a, b) => b.createdAt - a.createdAt).slice(0, limit));
  },
  watchOffer(companyId, dayId, cb) {
    const push = () => {
      const uid = currentUid;
      const c = state.companies[companyId];
      const isAdmin = state.profiles[uid]?.role === 'admin';
      if (!c || (!isAdmin && !c.founderUids.includes(uid))) return cb(null, null);
      const o = state.offers[`${companyId}_${dayId}`] || null;
      const v = state.votes[`${companyId}_${dayId}_${uid}`] || null;
      cb(clone(o), v ? v.cardId : null);
    };
    watchers.add(push);
    push();
    return () => watchers.delete(push);
  },

  placeTrade: (companyId, side, quantity) => run(() => serverTrade(requireUid(), companyId, side, Number(quantity))),

  castVote: (companyId, cardId) => run(() => {
    const uid = requireUid();
    const s = S();
    const day = s.currentDay;
    const company = state.companies[companyId];
    const offer = day ? state.offers[`${companyId}_${day.id}`] : null;
    assertCanVote({ settings: s, day, company, uid, offer, cardId });
    const vk = `${companyId}_${day.id}_${uid}`;
    const prev = state.votes[vk]?.cardId;
    if (prev === cardId) return { ok: true, unchanged: true };
    if (prev) offer.tally[prev] = Math.max(0, offer.tally[prev] - 1);
    else offer.voteCount += 1;
    offer.tally[cardId] = (offer.tally[cardId] || 0) + 1;
    state.votes[vk] = { companyId, dayId: day.id, uid, cardId, updatedAt: now() };
    return { ok: true, tally: offer.tally, changed: !!prev };
  }),

  async getLeaderboard() {
    const me = state.profiles[requireUid()];
    const cls = me.classroomId;
    const rows = Object.values(state.profiles)
      .filter((p) => cls && p.classroomId === cls && !p.suspended)
      .map((p) => {
        const stock = Object.values(state.holdings).filter((h) => h.userId === p.id).reduce((s, h) => s + h.quantity * (state.companies[h.companyId]?.currentPrice || 0), 0);
        const total = round2(p.cash + stock);
        return { uid: p.id, nickname: p.nickname, isDemo: p.isDemo, totalAssets: total, returnRate: p.initialCash ? (total - p.initialCash) / p.initialCash : 0, realizedPnl: p.realizedPnl || 0 };
      })
      .sort((a, b) => b.totalAssets - a.totalAssets)
      .map((r, i) => ({ ...r, rank: i + 1 }));
    return { rows };
  },

  // ─── 관리자 조회 ───
  async adminList(kind, opts = {}) {
    requireAdmin();
    switch (kind) {
      case 'classrooms': return clone(Object.values(state.classrooms));
      case 'profiles': return clone(Object.values(state.profiles).filter((p) => !opts.classroomId || p.classroomId === opts.classroomId));
      case 'companies': return clone(Object.values(state.companies));
      case 'logs': return clone(state.adminLogs.slice(-100).reverse());
      case 'roster': return clone(Object.values(state.roster));
      case 'admins': {
        const admins = Object.values(state.profiles).filter((p) => p.role === 'admin');
        const joined = new Set(admins.map((a) => a.email));
        return clone({ admins, pending: Object.keys(state.adminEmails || {}).filter((e) => !joined.has(e)) });
      }
      default: return [];
    }
  },

  admin: (action, p = {}) => run(() => adminAction(requireAdmin(), action, p)),
};

function createProfile(uid, email, nickname, cls) {
  const s = S();
  const roster = state.roster[`${cls.id}_${email}`];
  state.profiles[uid] = {
    id: uid, nickname: roster?.nickname || String(nickname).trim().slice(0, 20), email, role: 'student', classroomId: cls.id, isDemo: !!cls.isDemo,
    cash: s.initialCash, initialCash: s.initialCash, realizedPnl: 0, suspended: false, tradeCount: null, companyId: null, createdAt: now(),
  };
  if (state.ledger.some((l) => l.id === `grant_${uid}`)) throw err('already-exists', '초기 자금이 이미 지급되었습니다.');
  state.ledger.push({ id: `grant_${uid}`, userId: uid, delta: s.initialCash, balanceAfter: s.initialCash, reason: 'initial_grant', createdAt: now() });
  if (roster) {
    roster.claimedBy = uid;
    const c = Object.values(state.companies).find((x) => x.classroomId === cls.id && x.ticker === roster.companyTicker);
    if (c) setFounders(c.id, [...c.founderUids, uid], 'roster');
  }
}

function setFounders(companyId, uids, actor) {
  const c = state.companies[companyId];
  if (!c) throw err('not-found', '기업이 없습니다.');
  uids = [...new Set(uids)];
  for (const u of uids) {
    const p = state.profiles[u];
    if (!p) throw err('not-found', '존재하지 않는 사용자입니다.');
    if (p.classroomId !== c.classroomId) throw err('failed-precondition', `${p.nickname}님은 다른 학급 소속입니다.`);
    if (p.companyId && p.companyId !== companyId) throw err('failed-precondition', `${p.nickname}님은 이미 다른 기업의 창업자입니다.`);
    if ((state.holdings[`${u}_${companyId}`]?.quantity || 0) > 0) throw err('failed-precondition', `${p.nickname}님은 이 기업 주식을 투자자로 보유 중이라 창업자로 지정할 수 없습니다.`);
  }
  c.founderUids.filter((u) => !uids.includes(u)).forEach((u) => { if (state.profiles[u]) state.profiles[u].companyId = null; });
  const shares = splitFounderShares(c.founderShares, uids.length);
  c.founders = uids.map((u, i) => ({ uid: u, nickname: state.profiles[u].nickname, shares: shares[i] }));
  c.founderUids = uids;
  uids.forEach((u) => { state.profiles[u].companyId = companyId; });
  adminLog(actor, 'set_founders', { companyId, uids });
  return { founders: c.founders };
}

function adminAction(actor, action, p) {
  const s = S();
  switch (action) {
    case 'setAdmin': {
      const grant = p.admin !== false;
      let target = p.uid ? state.profiles[p.uid] : Object.values(state.profiles).find((x) => x.email === String(p.email || '').trim().toLowerCase());
      const email = (target?.email || String(p.email || '').trim().toLowerCase());
      if (!target && !/^[^@\s]+@[^@\s]+$/.test(email)) throw err('invalid-argument', '이메일 형식이 올바르지 않습니다.');
      if (!grant && target?.id === actor) throw err('failed-precondition', '자기 자신의 관리자 권한은 해제할 수 없습니다.');
      if (!grant && target?.id === 'admin') throw err('failed-precondition', '최초 관리자(배포 설정 ADMIN_EMAILS)는 화면에서 해제할 수 없습니다.');
      if (!grant && target && !target.classroomId) throw err('failed-precondition', '학급에 참여하지 않은 관리자는 해제하면 사용할 수 있는 화면이 없습니다. 해당 관리자가 먼저 학급에 참여해야 합니다.');
      state.adminEmails ||= {};
      if (grant) state.adminEmails[email] = true; else delete state.adminEmails[email];
      if (target) target.role = grant ? 'admin' : 'student';
      adminLog(actor, grant ? 'grant_admin' : 'revoke_admin', { email });
      return { ok: true, email, pending: !target };
    }
    case 'joinClassroom': {
      const me = state.profiles[actor];
      const cls = state.classrooms[p.classroomId];
      if (!cls) throw err('not-found', '학급이 없습니다.');
      if (me.classroomId === cls.id) return { ok: true };
      if (me.classroomId) throw err('failed-precondition', '이미 다른 학급에 참여 중입니다.');
      const granted = state.ledger.some((l) => l.id === `grant_${actor}`);
      Object.assign(me, { classroomId: cls.id, isDemo: !!cls.isDemo, ...(granted ? {} : { cash: s.initialCash, initialCash: s.initialCash }) });
      if (!granted) state.ledger.push({ id: `grant_${actor}`, userId: actor, delta: s.initialCash, balanceAfter: s.initialCash, reason: 'initial_grant', createdAt: now() });
      adminLog(actor, 'join_classroom', p);
      return { ok: true, classroomId: cls.id };
    }
    case 'createClassroom': {
      const id = nid('cls');
      const code = Math.random().toString(36).slice(2, 8).toUpperCase();
      state.classrooms[id] = { id, name: String(p.name || '').trim() || '새 학급', inviteCode: code, isActive: true, isDemo: true, createdAt: now() };
      adminLog(actor, 'create_classroom', { id });
      return { id, inviteCode: code };
    }
    case 'setInviteActive': state.classrooms[p.classroomId].isActive = !!p.active; adminLog(actor, 'set_invite_active', p); return { ok: true };
    case 'regenerateInvite': {
      const code = Math.random().toString(36).slice(2, 8).toUpperCase();
      Object.assign(state.classrooms[p.classroomId], { inviteCode: code, isActive: true });
      adminLog(actor, 'regenerate_invite', p);
      return { inviteCode: code };
    }
    case 'suspendUser': state.profiles[p.uid].suspended = !!p.suspended; adminLog(actor, 'suspend_user', p); return { ok: true };
    case 'upsertCompany': {
      const input = p.company || {};
      const { name, ticker } = validateCompanyInput(input);
      if (input.id) {
        const c = state.companies[input.id];
        if (Object.values(state.companies).some((x) => x.id !== c.id && x.classroomId === c.classroomId && x.ticker === ticker)) throw err('already-exists', '이미 사용 중인 종목 코드입니다.');
        Object.assign(c, { name, ticker, logoUrl: input.logoUrl || '', description: input.description || '', sector: input.sector || '' });
        if (input.initialCapital != null && s.status === 'preparing') Object.assign(c, { initialCapital: round2(input.initialCapital), capital: round2(input.initialCapital) });
        adminLog(actor, 'update_company', { id: c.id });
        return { id: c.id };
      }
      const classroomId = input.classroomId || 'demo';
      if (Object.values(state.companies).some((x) => x.classroomId === classroomId && x.ticker === ticker)) throw err('already-exists', '이미 사용 중인 종목 코드입니다.');
      const id = nid('c');
      state.companies[id] = { id, ...newCompany({ ...input, name, ticker, classroomId, isDemo: true, status: 'pending' }, s), createdAt: now() };
      state.ticks.push({ companyId: id, price: state.companies[id].currentPrice, reason: 'init', t: now() });
      adminLog(actor, 'create_company', { id, name, ticker });
      return { id };
    }
    case 'setFounders': return setFounders(p.companyId, p.uids || [], actor);
    case 'setCompanyStatus': {
      const c = state.companies[p.companyId];
      c.status = p.status;
      const msg = { approved: '상장 승인되어 거래가 가능합니다.', halted: '거래가 정지되었습니다.', pending: '상장 대기 상태로 전환되었습니다.' }[p.status];
      addEvent({ classroomId: c.classroomId, companyId: c.id, type: 'notice', message: `${c.name}(${c.ticker}) ${msg}` });
      if (p.status === 'approved' && s.currentDay && !state.offers[`${c.id}_${s.currentDay.id}`]) serverOpenDay(s.currentDay.date);
      adminLog(actor, 'set_company_status', p);
      return { ok: true };
    }
    case 'updateSettings': {
      const patch = { ...p.patch };
      for (const k of Object.keys(patch)) {
        if (!(k in DEFAULT_SETTINGS) || k === 'status') { delete patch[k]; continue; }
        if (typeof DEFAULT_SETTINGS[k] === 'boolean') { patch[k] = patch[k] === true || patch[k] === 'true'; continue; }
        if (typeof DEFAULT_SETTINGS[k] === 'number') {
          patch[k] = Number(patch[k]);
          if (!Number.isFinite(patch[k]) || patch[k] < 0) throw err('invalid-argument', `설정 값이 올바르지 않습니다: ${k}`);
        }
        if (['initialPrice', 'totalShares', 'founderRatio'].includes(k) && s.status !== 'preparing' && patch[k] !== s[k]) throw err('failed-precondition', '시장 개장 후에는 주식 구조(초기 주가·발행 주식·창업자 비율)를 바꿀 수 없습니다.');
      }
      Object.assign(state.settings, patch);
      adminLog(actor, 'update_settings', patch);
      return { ok: true };
    }
    case 'updateCard': {
      const c = state.cards.find((x) => x.id === p.id);
      if (!c) throw err('not-found', '카드가 없습니다.');
      const cost = Number(p.cost); const effect = Number(p.effect);
      if (!(cost >= 0) || !(Number.isInteger(effect) && effect >= 1 && effect <= 100)) throw err('invalid-argument', '비용 또는 효과 값이 올바르지 않습니다.');
      Object.assign(c, { cost, effect, isActive: p.isActive !== false });
      if (p.metric && METRICS.includes(p.metric)) c.metric = p.metric;
      adminLog(actor, 'update_card', p);
      return { ok: true };
    }
    case 'setMarketStatus': serverSetStatus(p.status, actor); return { ok: true };
    case 'setVotingPaused':
      state.settings.votingPaused = !!p.paused;
      addEvent({ type: 'market', message: p.paused ? '경영 투표가 일시 정지되었습니다.' : '경영 투표가 재개되었습니다.' });
      adminLog(actor, 'set_voting_paused', p);
      return { ok: true };
    case 'runDailyOpen': {
      if (s.status === 'preparing' || s.status === 'closed') throw err('failed-precondition', '먼저 시장을 개장하세요.');
      const date = p.date || kstParts().date;
      const r = serverOpenDay(date);
      adminLog(actor, 'open_day', { date });
      return r;
    }
    case 'runVoteClose': {
      if (!s.currentDay) throw err('failed-precondition', '진행 중인 운영일이 없습니다.');
      const r = serverCloseVoting(s.currentDay.date);
      adminLog(actor, 'close_voting', r);
      return r;
    }
    case 'resetMarket': {
      if (p.confirm !== '시장 초기화') throw err('invalid-argument', "확인 문구 '시장 초기화'를 정확히 입력하세요.");
      if (s.status === 'open') throw err('failed-precondition', '개장 중에는 초기화할 수 없습니다. 먼저 일시 정지 또는 폐장하세요.');
      Object.assign(state, { trades: [], ticks: [], ledger: [], holdings: {}, offers: {}, votes: {}, actions: {}, dailyStats: {}, days: {}, events: [] });
      for (const c of Object.values(state.companies)) {
        const metrics = defaultMetrics();
        Object.assign(c, { capital: c.initialCapital, metrics, compositeScore: compositeScore(metrics), cardUses: {}, exchangeShares: c.totalShares - c.founderShares, investorShares: 0, currentPrice: c.initialPrice, dayOpenPrice: c.initialPrice, volumeToday: 0, amountToday: 0, tradesToday: 0, volumeTotal: 0 });
        state.ticks.push({ companyId: c.id, price: c.initialPrice, reason: 'init', t: now() });
      }
      for (const pr of Object.values(state.profiles)) {
        const participant = pr.role !== 'admin' || !!pr.classroomId;
        const cash = participant ? s.initialCash : 0;
        Object.assign(pr, { cash, initialCash: cash, realizedPnl: 0, tradeCount: null });
        if (participant) state.ledger.push({ id: `grant_${pr.id}`, userId: pr.id, delta: cash, balanceAfter: cash, reason: 'initial_grant', createdAt: now() });
      }
      Object.assign(state.settings, { status: 'preparing', currentDay: null, votingPaused: false });
      adminLog(actor, 'reset_market');
      return { ok: true };
    }
    case 'importRoster': {
      const classroomId = p.classroomId;
      let createdCompanies = 0; let rosterCount = 0; const errors = [];
      for (const r of p.rows || []) {
        const ticker = String(r.ticker || '').trim().toUpperCase();
        const email = String(r.email || '').trim().toLowerCase();
        if (ticker && !Object.values(state.companies).some((c) => c.classroomId === classroomId && c.ticker === ticker)) {
          adminAction(actor, 'upsertCompany', { company: { classroomId, name: r.companyName || ticker, ticker, sector: r.sector, description: r.description } });
          createdCompanies += 1;
        }
        if (email) {
          state.roster[`${classroomId}_${email}`] = { classroomId, email, nickname: r.nickname || null, companyTicker: ticker || null };
          rosterCount += 1;
          const prof = Object.values(state.profiles).find((x) => x.email === email && x.classroomId === classroomId);
          const c = Object.values(state.companies).find((x) => x.classroomId === classroomId && x.ticker === ticker);
          if (prof && c) { try { setFounders(c.id, [...c.founderUids, prof.id], actor); } catch (e) { errors.push(e.message); } }
        }
      }
      adminLog(actor, 'import_roster', { classroomId, createdCompanies, rosterCount });
      return { createdCompanies, rosterCount, errors };
    }
    case 'postNotice':
      if (!String(p.message || '').trim()) throw err('invalid-argument', '공지 내용을 입력하세요.');
      addEvent({ type: 'notice', message: String(p.message).trim().slice(0, 300), classroomId: p.classroomId || null });
      adminLog(actor, 'post_notice', p);
      return { ok: true };
    default:
      throw err('invalid-argument', `알 수 없는 작업: ${action}`);
  }
}

// 테스트에서 '서버' 함수에 직접 접근하기 위한 내부 API
export const __demoInternals = {
  get state() { return state; },
  set state(v) { state = v; },
  seed, serverTrade, serverOpenDay, serverCloseVoting, serverSetStatus, runScheduler, setSession,
};
