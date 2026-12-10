/**
 * 관리자 전용 작업. 하나의 callable(`admin`)이 action 이름으로 분기한다.
 * 모든 작업은 requireAdmin으로 권한을 검증하고 adminLogs에 기록한다.
 */
import { randomInt } from 'node:crypto';
import {
  db, auth, refs, FieldValue, requireAdmin, getSettings, getCards, addEvent, addAdminLog, ensureBootstrap, str,
  superAdminEmails, ALLOWED_EMAIL_DOMAIN,
} from './common.js';
import {
  MarketError, newCompany, splitFounderShares, validateCompanyInput, withDefaults, DEFAULT_SETTINGS, kstParts, round2,
  defaultMetrics, compositeScore, METRICS,
} from './engine.js';
import { openDay, closeVoting, setMarketStatus } from './market.js';

const ts = () => FieldValue.serverTimestamp();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeCode = (n = 6) => Array.from({ length: n }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');

// 관리자가 수정할 수 있는 설정 키와 검증 규칙
const SETTING_RULES = {
  initialCash: (v) => v >= 0,
  initialCompanyCapital: (v) => v >= 0,
  initialPrice: (v) => v > 0,
  totalShares: (v) => Number.isInteger(v) && v > 0,
  founderRatio: (v) => v >= 0 && v < 1,
  dailyTradeLimit: (v) => Number.isInteger(v) && v > 0 && v <= 100,
  maxTradeAmount: (v) => v > 0,
  feeRate: (v) => v >= 0 && v < 0.5,
  impactPer100k: (v) => v >= 0 && v <= 1,
  maxImpact: (v) => v >= 0 && v <= 0.5,
  dailyLimit: (v) => v > 0 && v <= 1,
  minPrice: (v) => v > 0,
  scoreCoef: (v) => v >= 0 && v <= 0.1,
  maxCardUses: (v) => Number.isInteger(v) && v > 0 && v <= 7,
  randomEnabled: (v) => typeof v === 'boolean',
  randomMaxPct: (v) => v >= 0 && v <= 10,
  randomIntervalMin: (v) => Number.isInteger(v) && v >= 5 && v <= 1440,
  voteCloseTime: (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
  dayOpenTime: (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
  marketCloseTime: (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
  startDate: (v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v),
  endDate: (v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v),
};
const STRUCTURE_KEYS = ['initialPrice', 'totalShares', 'founderRatio']; // 개장 후 변경 불가

/** 공동 창업자 추가(지분 재분배) */
export async function addFounder(companyId, uid, actor) {
  const c = await refs.company(companyId).get();
  if (!c.exists) throw new MarketError('not-found', '기업이 없습니다.');
  const uids = [...new Set([...(c.data().founderUids || []), uid])];
  return setFounders(companyId, uids, actor);
}

/** 창업자 목록을 지정하고 창업자 지분(기본 20,000주)을 균등 분배 */
export async function setFounders(companyId, uids, actor) {
  if (!Array.isArray(uids) || uids.length > 10) throw new MarketError('invalid-argument', '창업자 목록이 올바르지 않습니다.');
  uids = [...new Set(uids.map((u) => str(u, 128)).filter(Boolean))];
  return db.runTransaction(async (tx) => {
    const cref = refs.company(companyId);
    const csnap = await tx.get(cref);
    if (!csnap.exists) throw new MarketError('not-found', '기업이 없습니다.');
    const company = csnap.data();
    const removed = (company.founderUids || []).filter((u) => !uids.includes(u));
    const profSnaps = await Promise.all(uids.map((u) => tx.get(refs.profile(u))));
    const holdSnaps = await Promise.all(uids.map((u) => tx.get(refs.holding(u, companyId))));
    const remSnaps = await Promise.all(removed.map((u) => tx.get(refs.profile(u))));
    profSnaps.forEach((p, i) => {
      if (!p.exists) throw new MarketError('not-found', '존재하지 않는 사용자입니다.');
      const d = p.data();
      if (d.classroomId !== company.classroomId) throw new MarketError('failed-precondition', `${d.nickname}님은 다른 학급 소속입니다.`);
      if (d.companyId && d.companyId !== companyId) throw new MarketError('failed-precondition', `${d.nickname}님은 이미 다른 기업의 창업자입니다.`);
      if (holdSnaps[i].exists && holdSnaps[i].data().quantity > 0) throw new MarketError('failed-precondition', `${d.nickname}님은 이 기업 주식을 투자자로 보유 중이라 창업자로 지정할 수 없습니다.`);
    });
    const shares = splitFounderShares(company.founderShares, uids.length);
    const founders = uids.map((u, i) => ({ uid: u, nickname: profSnaps[i].data().nickname, shares: shares[i] }));
    tx.update(cref, { founders, founderUids: uids, updatedAt: ts() });
    uids.forEach((u) => {
      tx.update(refs.profile(u), { companyId });
      tx.update(refs.publicProfile(u), { companyId });
    });
    remSnaps.forEach((p, i) => {
      if (p.exists && p.data().companyId === companyId) {
        tx.update(refs.profile(removed[i]), { companyId: null });
        tx.update(refs.publicProfile(removed[i]), { companyId: null });
      }
    });
    addAdminLog(tx, actor, 'set_founders', { companyId, uids });
    return { founders };
  });
}

async function upsertCompany(data, actor) {
  const { name, ticker } = validateCompanyInput(data);
  const s = await getSettings();
  if (data.id) {
    const ref = refs.company(str(data.id, 64));
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new MarketError('not-found', '기업이 없습니다.');
      const dup = await tx.get(db.collection('companies').where('classroomId', '==', snap.data().classroomId).where('ticker', '==', ticker));
      if (dup.docs.some((d) => d.id !== ref.id)) throw new MarketError('already-exists', '이미 사용 중인 종목 코드입니다.');
      const patch = {
        name, ticker, logoUrl: str(data.logoUrl, 500), description: str(data.description, 1000), sector: str(data.sector, 40), updatedAt: ts(),
      };
      if (data.initialCapital != null && s.status === 'preparing') {
        patch.initialCapital = round2(data.initialCapital);
        patch.capital = round2(data.initialCapital);
      }
      tx.update(ref, patch);
      addAdminLog(tx, actor, 'update_company', { id: ref.id, ...patch, updatedAt: null });
      return { id: ref.id };
    });
  }
  const classroomId = str(data.classroomId, 64);
  const cls = await refs.classroom(classroomId).get();
  if (!cls.exists) throw new MarketError('not-found', '학급을 선택하세요.');
  const dup = await db.collection('companies').where('classroomId', '==', classroomId).where('ticker', '==', ticker).get();
  if (!dup.empty) throw new MarketError('already-exists', '이미 사용 중인 종목 코드입니다.');
  const ref = db.collection('companies').doc();
  const company = newCompany({ ...data, name, ticker, classroomId, isDemo: !!cls.data().isDemo, status: 'pending' }, s);
  await db.runTransaction(async (tx) => {
    tx.set(ref, { ...company, createdAt: ts(), updatedAt: ts() });
    tx.set(db.collection('ticks').doc(), { companyId: ref.id, classroomId, price: company.currentPrice, reason: 'init', createdAt: ts() });
    addAdminLog(tx, actor, 'create_company', { id: ref.id, name, ticker });
  });
  return { id: ref.id };
}

async function resetMarket(confirm, actor) {
  if (confirm !== '시장 초기화') throw new MarketError('invalid-argument', "확인 문구 '시장 초기화'를 정확히 입력하세요.");
  const s = await getSettings();
  if (s.status === 'open') throw new MarketError('failed-precondition', '개장 중에는 초기화할 수 없습니다. 먼저 일시 정지 또는 폐장하세요.');
  // 거래·기록 삭제
  for (const col of ['trades', 'ticks', 'ledger', 'holdings', 'offers', 'votes', 'actions', 'dailyStats', 'days', 'events']) {
    let snap;
    do {
      snap = await db.collection(col).limit(400).get();
      const batch = db.batch();
      snap.docs.forEach((d) => batch.delete(d.ref));
      if (!snap.empty) await batch.commit();
    } while (!snap.empty);
  }
  // 기업 초기화
  const companies = await db.collection('companies').get();
  for (const c of companies.docs) {
    const d = c.data();
    const metrics = defaultMetrics();
    await c.ref.update({
      capital: d.initialCapital, metrics, compositeScore: compositeScore(metrics), cardUses: {},
      exchangeShares: d.totalShares - d.founderShares, investorShares: 0,
      currentPrice: d.initialPrice, dayOpenPrice: d.initialPrice,
      volumeToday: 0, amountToday: 0, tradesToday: 0, volumeTotal: 0, updatedAt: ts(),
    });
    await db.collection('ticks').add({ companyId: c.id, classroomId: d.classroomId, price: d.initialPrice, reason: 'init', createdAt: ts() });
  }
  // 학생 현금 초기화 + 초기 자금 재지급(1건)
  const profiles = await db.collection('profiles').get();
  for (const p of profiles.docs) {
    const d = p.data();
    // 학급에 참여하지 않은 관리자만 0원, 학급에 참여한 관리자는 학생과 같이 초기 자금
    const participant = d.role !== 'admin' || !!d.classroomId;
    const cash = participant ? s.initialCash : 0;
    await p.ref.update({ cash, initialCash: cash, realizedPnl: 0, tradeCount: null });
    if (participant) {
      await refs.grant(p.id).set({ userId: p.id, delta: cash, balanceAfter: cash, reason: 'initial_grant', classroomId: d.classroomId, createdAt: ts() });
    }
  }
  await refs.settings().update({ status: 'preparing', currentDay: null, votingPaused: false, updatedAt: ts() });
  await addAdminLog(null, actor, 'reset_market', {});
  return { ok: true };
}

async function importRoster({ classroomId, rows }, actor) {
  classroomId = str(classroomId, 64);
  const cls = await refs.classroom(classroomId).get();
  if (!cls.exists) throw new MarketError('not-found', '학급을 선택하세요.');
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 300) throw new MarketError('invalid-argument', 'CSV 행이 없거나 너무 많습니다(최대 300행).');
  const s = await getSettings();
  const existing = await db.collection('companies').where('classroomId', '==', classroomId).get();
  const byTicker = Object.fromEntries(existing.docs.map((d) => [d.data().ticker, d.id]));
  let createdCompanies = 0;
  let rosterCount = 0;
  const assign = [];
  for (const raw of rows) {
    const email = str(raw.email, 200).toLowerCase();
    const nickname = str(raw.nickname, 20);
    const ticker = str(raw.ticker, 8).toUpperCase();
    if (ticker && !byTicker[ticker]) {
      const name = str(raw.companyName, 40) || ticker;
      const r = await upsertCompany({
        classroomId, name, ticker, sector: raw.sector, description: raw.description, initialCapital: s.initialCompanyCapital,
      }, actor);
      byTicker[ticker] = r.id;
      createdCompanies += 1;
    }
    if (email) {
      await refs.roster(classroomId, email).set({ classroomId, email, nickname: nickname || null, companyTicker: ticker || null, createdAt: ts() }, { merge: true });
      rosterCount += 1;
      // 이미 가입한 학생이면 바로 창업팀 배정
      if (ticker) {
        const p = await db.collection('profiles').where('email', '==', email).limit(1).get();
        if (!p.empty && p.docs[0].data().classroomId === classroomId) assign.push([byTicker[ticker], p.docs[0].id]);
      }
    }
  }
  const errors = [];
  for (const [companyId, uid] of assign) {
    try { await addFounder(companyId, uid, actor); } catch (e) { errors.push(e.message); }
  }
  await addAdminLog(null, actor, 'import_roster', { classroomId, rows: rows.length, createdCompanies, rosterCount });
  return { createdCompanies, rosterCount, assigned: assign.length - errors.length, errors };
}

/**
 * 관리자(교사)도 학급 참여자로 등록: 초기 자금 1회 지급, 거래·순위·창업팀 참여 가능. 관리자 권한은 유지.
 * 한 번 참여하면 다른 학급으로 옮길 수 없다(자산이 섞이지 않도록).
 */
async function joinClassroom(uid, classroomId) {
  const cref = refs.classroom(classroomId);
  const profile = await db.runTransaction(async (tx) => {
    const [psnap, csnap, gsnap] = await Promise.all([tx.get(refs.profile(uid)), tx.get(cref), tx.get(refs.grant(uid))]);
    if (!csnap.exists) throw new MarketError('not-found', '학급이 없습니다.');
    const p = psnap.data();
    if (p.classroomId === classroomId) return p;
    if (p.classroomId) throw new MarketError('failed-precondition', '이미 다른 학급에 참여 중입니다.');
    const s = await getSettings(tx);
    const cls = csnap.data();
    // 이미 지급 기록이 있으면(예: 초기화 전 참여) 다시 지급하지 않는다
    const cash = gsnap.exists ? p.cash : s.initialCash;
    const patch = { classroomId, isDemo: !!cls.isDemo, cash, initialCash: gsnap.exists ? p.initialCash : s.initialCash };
    tx.update(refs.profile(uid), patch);
    tx.set(refs.publicProfile(uid), { nickname: p.nickname, classroomId, isDemo: !!cls.isDemo, role: p.role, companyId: p.companyId ?? null }, { merge: true });
    if (!gsnap.exists) {
      tx.create(refs.grant(uid), { userId: uid, delta: cash, balanceAfter: cash, reason: 'initial_grant', classroomId, createdAt: ts() });
    }
    tx.set(db.doc(`classrooms/${classroomId}/members/${uid}`), { uid, joinedAt: ts() });
    return { ...p, ...patch };
  });
  await auth.setCustomUserClaims(uid, { classroomId, admin: true });
  await addAdminLog(null, uid, 'join_classroom', { classroomId });
  return { ok: true, classroomId, cash: profile.cash };
}

/**
 * 관리자 권한 부여·회수
 *  - uid 지정: 이미 가입한 회원의 역할을 바꾼다(커스텀 클레임도 즉시 갱신, 상대는 새로고침하면 적용).
 *  - email 지정: 아직 가입하지 않은 사람도 관리자로 예약(adminEmails/{이메일}), 처음 로그인할 때 관리자로 가입된다.
 *  - ADMIN_EMAILS(최초 관리자)는 해제할 수 없고, 자기 자신의 권한도 해제할 수 없다.
 */
async function setAdmin(actor, p) {
  const grant = p.admin !== false;
  let uid = str(p.uid, 128);
  const email = str(p.email, 200).toLowerCase();
  if (!uid && !email) throw new MarketError('invalid-argument', '회원 또는 이메일을 지정하세요.');
  if (!uid) {
    const domain = ALLOWED_EMAIL_DOMAIN.value().trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new MarketError('invalid-argument', '이메일 형식이 올바르지 않습니다.');
    if (domain && domain !== 'none' && !email.endsWith(`@${domain}`)) throw new MarketError('invalid-argument', `학교 계정(@${domain})만 관리자로 지정할 수 있습니다.`);
    const q = await db.collection('profiles').where('email', '==', email).limit(1).get();
    if (!q.empty) uid = q.docs[0].id;
  }
  const snap = uid ? await refs.profile(uid).get() : null;
  if (uid && !snap.exists) throw new MarketError('not-found', '회원을 찾을 수 없습니다.');
  const prof = snap?.data();
  const targetEmail = (prof?.email || email).toLowerCase();

  if (!grant) {
    if (superAdminEmails().includes(targetEmail)) throw new MarketError('failed-precondition', '최초 관리자(배포 설정 ADMIN_EMAILS)는 화면에서 해제할 수 없습니다.');
    if (uid === actor) throw new MarketError('failed-precondition', '자기 자신의 관리자 권한은 해제할 수 없습니다.');
    if (prof && !prof.classroomId) throw new MarketError('failed-precondition', '학급에 참여하지 않은 관리자는 해제하면 사용할 수 있는 화면이 없습니다. 해당 관리자가 먼저 학급에 참여해야 합니다.');
  }
  if (targetEmail) {
    if (grant) await db.doc(`adminEmails/${targetEmail}`).set({ email: targetEmail, addedBy: actor, createdAt: ts() });
    else await db.doc(`adminEmails/${targetEmail}`).delete();
  }
  if (prof) {
    const role = grant ? 'admin' : 'student';
    await refs.profile(uid).update({ role });
    await refs.publicProfile(uid).set({ role }, { merge: true });
    await auth.setCustomUserClaims(uid, { classroomId: prof.classroomId || null, ...(grant ? { admin: true } : {}) });
  }
  await addAdminLog(null, actor, grant ? 'grant_admin' : 'revoke_admin', { uid: uid || null, email: targetEmail || null });
  return { ok: true, uid: uid || null, email: targetEmail, pending: !prof };
}

export async function adminAction(req) {
  const actor = await requireAdmin(req);
  await ensureBootstrap();
  const { action, ...p } = req.data || {};
  switch (action) {
    case 'joinClassroom': return joinClassroom(actor, str(p.classroomId, 64));
    case 'createClassroom': {
      const name = str(p.name, 60);
      if (!name) throw new MarketError('invalid-argument', '학급 이름을 입력하세요.');
      let code;
      for (let i = 0; i < 5; i += 1) {
        code = makeCode();
        const dup = await db.collection('classrooms').where('inviteCode', '==', code).get();
        if (dup.empty) break;
      }
      const ref = await db.collection('classrooms').add({ name, inviteCode: code, isActive: true, isDemo: !!p.isDemo, createdAt: ts() });
      await addAdminLog(null, actor, 'create_classroom', { id: ref.id, name });
      return { id: ref.id, inviteCode: code };
    }
    case 'setInviteActive': {
      await refs.classroom(str(p.classroomId, 64)).update({ isActive: !!p.active });
      await addAdminLog(null, actor, 'set_invite_active', { classroomId: p.classroomId, active: !!p.active });
      return { ok: true };
    }
    case 'regenerateInvite': {
      const code = makeCode();
      await refs.classroom(str(p.classroomId, 64)).update({ inviteCode: code, isActive: true });
      await addAdminLog(null, actor, 'regenerate_invite', { classroomId: p.classroomId });
      return { inviteCode: code };
    }
    case 'setAdmin': return setAdmin(actor, p);
    case 'suspendUser': {
      const uid = str(p.uid, 128);
      await refs.profile(uid).update({ suspended: !!p.suspended });
      await auth.updateUser(uid, { disabled: !!p.suspended }).catch(() => {});
      await addAdminLog(null, actor, 'suspend_user', { uid, suspended: !!p.suspended });
      return { ok: true };
    }
    case 'upsertCompany':
      return upsertCompany(p.company || {}, actor);
    case 'setFounders':
      return setFounders(str(p.companyId, 64), p.uids, actor);
    case 'setCompanyStatus': {
      const status = p.status;
      if (!['pending', 'approved', 'halted'].includes(status)) throw new MarketError('invalid-argument', '상태 값이 올바르지 않습니다.');
      const ref = refs.company(str(p.companyId, 64));
      await db.runTransaction(async (tx) => {
        const c = await tx.get(ref);
        if (!c.exists) throw new MarketError('not-found', '기업이 없습니다.');
        tx.update(ref, { status, updatedAt: ts() });
        const msg = { approved: '상장 승인되어 거래가 가능합니다.', halted: '거래가 정지되었습니다.', pending: '상장 대기 상태로 전환되었습니다.' }[status];
        addEvent(tx, { classroomId: c.data().classroomId, companyId: ref.id, type: 'notice', message: `${c.data().name}(${c.data().ticker}) ${msg}` });
        addAdminLog(tx, actor, 'set_company_status', { companyId: ref.id, status });
      });
      return { ok: true };
    }
    case 'updateSettings': {
      const patch = {};
      const s = await getSettings();
      for (const [k, v] of Object.entries(p.patch || {})) {
        if (!(k in SETTING_RULES)) continue;
        const t = typeof DEFAULT_SETTINGS[k];
        const val = t === 'number' ? Number(v) : t === 'boolean' ? (v === true || v === 'true') : (v === '' ? null : v);
        if (!SETTING_RULES[k](val)) throw new MarketError('invalid-argument', `설정 값이 올바르지 않습니다: ${k}`);
        if (STRUCTURE_KEYS.includes(k) && s.status !== 'preparing' && val !== s[k]) throw new MarketError('failed-precondition', '시장 개장 후에는 주식 구조(초기 주가·발행 주식·창업자 비율)를 바꿀 수 없습니다.');
        patch[k] = val;
      }
      const merged = withDefaults({ ...s, ...patch });
      if (merged.startDate && merged.endDate && merged.endDate < merged.startDate) throw new MarketError('invalid-argument', '종료일은 시작일 이후여야 합니다.');
      await refs.settings().update({ ...patch, updatedAt: ts() });
      await addAdminLog(null, actor, 'update_settings', patch);
      return { ok: true, patch };
    }
    case 'updateCard': {
      const id = str(p.id, 40);
      const cards = await getCards();
      const card = cards.find((c) => c.id === id);
      if (!card) throw new MarketError('not-found', '카드가 없습니다.');
      const cost = Number(p.cost);
      const effect = Number(p.effect);
      if (!(cost >= 0) || !(Number.isInteger(effect) && effect >= 1 && effect <= 100)) throw new MarketError('invalid-argument', '비용 또는 효과 값이 올바르지 않습니다.');
      const patch = { cost, effect, isActive: p.isActive !== false };
      if (p.name) patch.name = str(p.name, 20);
      if (p.description) patch.description = str(p.description, 200);
      if (p.metric && METRICS.includes(p.metric)) patch.metric = p.metric;
      await refs.card(id).set(patch, { merge: true });
      await addAdminLog(null, actor, 'update_card', { id, ...patch });
      return { ok: true };
    }
    case 'setMarketStatus': {
      if (!['open', 'paused', 'closed'].includes(p.status)) throw new MarketError('invalid-argument', '상태 값이 올바르지 않습니다.');
      await setMarketStatus(p.status, actor);
      return { ok: true };
    }
    case 'setVotingPaused': {
      await refs.settings().update({ votingPaused: !!p.paused, updatedAt: ts() });
      await addAdminLog(null, actor, 'set_voting_paused', { paused: !!p.paused });
      await addEventDirect({ type: 'market', message: p.paused ? '경영 투표가 일시 정지되었습니다.' : '경영 투표가 재개되었습니다.' });
      return { ok: true };
    }
    case 'runDailyOpen': {
      const s = await getSettings();
      if (s.status === 'preparing' || s.status === 'closed') throw new MarketError('failed-precondition', '먼저 시장을 개장하세요.');
      const date = p.date && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? p.date : kstParts().date;
      return openDay(date, actor);
    }
    case 'runVoteClose': {
      const s = await getSettings();
      if (!s.currentDay) throw new MarketError('failed-precondition', '진행 중인 운영일이 없습니다.');
      return closeVoting(s.currentDay.date, actor);
    }
    case 'resetMarket':
      return resetMarket(p.confirm, actor);
    case 'importRoster':
      return importRoster(p, actor);
    case 'postNotice': {
      const message = str(p.message, 300);
      if (!message) throw new MarketError('invalid-argument', '공지 내용을 입력하세요.');
      await addEventDirect({ type: 'notice', message, classroomId: p.classroomId || null });
      await addAdminLog(null, actor, 'post_notice', { message });
      return { ok: true };
    }
    default:
      throw new MarketError('invalid-argument', `알 수 없는 작업: ${action}`);
  }
}

async function addEventDirect(e) {
  await db.runTransaction(async (tx) => { addEvent(tx, e); });
}
