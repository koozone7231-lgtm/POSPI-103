/**
 * Firebase 에뮬레이터 통합 테스트 (실제 Cloud Functions + Firestore 트랜잭션 + 보안 규칙)
 * 실행: npm run test:emulator   (Java 11+ 필요, firebase-tools 설치 필요)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, getDoc, setDoc, updateDoc, addDoc, collection } from 'firebase/firestore';

const PROJECT = process.env.GCLOUD_PROJECT || 'demo-startup-exchange';
const REGION = 'asia-northeast3';
const AUTH = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099'}`;
const FN = `http://127.0.0.1:5001/${PROJECT}/${REGION}`;

initializeApp({ projectId: PROJECT });
const db = getFirestore();
const auth = getAuth();

async function signUp(email, password = 'pass1234') {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!j.idToken) throw new Error(JSON.stringify(j));
  return { uid: j.localId, email, password };
}
async function token(u) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: u.email, password: u.password, returnSecureToken: true }),
  });
  return (await r.json()).idToken;
}
async function call(u, name, data = {}) {
  const r = await fetch(`${FN}/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(u ? { Authorization: `Bearer ${await token(u)}` } : {}) },
    body: JSON.stringify({ data }),
  });
  const j = await r.json();
  if (j.error) { const e = new Error(j.error.message); e.code = String(j.error.status || '').toLowerCase().replace(/_/g, '-'); throw e; }
  return j.result;
}
const codeOf = async (p) => { try { await p; return 'ok'; } catch (e) { return e.code; } };
const company = async (id) => (await db.doc(`companies/${id}`).get()).data();
const profile = async (uid) => (await db.doc(`profiles/${uid}`).get()).data();

const ctx = {};

test('준비: 관리자·학급·학생·기업 생성 및 개장', async () => {
  const admin = await signUp('admin@gclass.ice.go.kr');
  await db.doc(`profiles/${admin.uid}`).set({ nickname: '선생님', email: admin.email, role: 'admin', classroomId: null, cash: 0, initialCash: 0, realizedPnl: 0, suspended: false });
  await auth.setCustomUserClaims(admin.uid, { admin: true, classroomId: null });
  ctx.admin = admin;

  const cls = await call(admin, 'admin', { action: 'createClassroom', name: '1학년 3반' });
  ctx.invite = cls.inviteCode;
  ctx.classroomId = cls.id;

  // 학교 도메인이 아닌 계정은 서버 함수도 거부
  const gm = await signUp('someone@gmail.com');
  assert.equal(await codeOf(call(gm, 'registerProfile', { nickname: 'g', inviteCode: ctx.invite })), 'permission-denied');

  // 잘못된 초대 코드
  const bad = await signUp('bad@gclass.ice.go.kr');
  assert.equal(await codeOf(call(bad, 'registerProfile', { nickname: 'bad', inviteCode: 'NOPE99' })), 'invalid-argument');

  ctx.s = [];
  for (let i = 1; i <= 8; i += 1) {
    const u = await signUp(`s${i}@gclass.ice.go.kr`);
    await call(u, 'registerProfile', { nickname: `학생${i}`, inviteCode: ctx.invite });
    ctx.s.push(u);
  }
  // 중복 가입 요청 → 초기 자금 1회
  await call(ctx.s[0], 'registerProfile', { nickname: '다시', inviteCode: ctx.invite });
  assert.equal((await profile(ctx.s[0].uid)).cash, 100000);
  assert.equal((await db.collection('ledger').where('userId', '==', ctx.s[0].uid).where('reason', '==', 'initial_grant').get()).size, 1);

  // 학생은 관리자 기능 불가
  assert.equal(await codeOf(call(ctx.s[0], 'admin', { action: 'setMarketStatus', status: 'open' })), 'permission-denied');

  const a = await call(admin, 'admin', { action: 'upsertCompany', company: { classroomId: ctx.classroomId, name: '에이컴퍼니', ticker: 'ACOM', sector: '테크' } });
  const b = await call(admin, 'admin', { action: 'upsertCompany', company: { classroomId: ctx.classroomId, name: '비랩스', ticker: 'BLAB', sector: '바이오' } });
  ctx.A = a.id; ctx.B = b.id;
  await call(admin, 'admin', { action: 'setFounders', companyId: ctx.A, uids: ctx.s.slice(0, 4).map((u) => u.uid) });
  await call(admin, 'admin', { action: 'setFounders', companyId: ctx.B, uids: ctx.s.slice(4, 6).map((u) => u.uid) });
  const ca = await company(ctx.A);
  assert.deepEqual(ca.founders.map((f) => f.shares), [5, 5, 5, 5]);
  assert.equal(ca.exchangeShares, 80);

  await call(admin, 'admin', { action: 'setCompanyStatus', companyId: ctx.A, status: 'approved' });
  await call(admin, 'admin', { action: 'setCompanyStatus', companyId: ctx.B, status: 'approved' });
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  // 투표 마감 시각은 실행 시각과 상관없이 테스트 중 열려 있도록 '지금 + 1시간'(최대 23:59, KST)
  const kstNow = new Date(Date.now() + 9 * 3600e3);
  const mins = Math.min(23 * 60 + 59, kstNow.getUTCHours() * 60 + kstNow.getUTCMinutes() + 60);
  const voteCloseTime = `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  await call(admin, 'admin', { action: 'updateSettings', patch: { startDate: today, endDate: '2099-12-31', voteCloseTime, marketCloseTime: '23:59' } });
  await call(admin, 'admin', { action: 'setMarketStatus', status: 'open' });
  const s = (await db.doc('settings/market').get()).data();
  assert.equal(s.status, 'open');
  assert.equal(s.currentDay.date, today);
  ctx.day = today;
  const offer = (await db.doc(`offers/${ctx.A}_${today}`).get()).data();
  assert.equal(offer.cards.length, 3);
  assert.equal(new Set(offer.cards).size, 3);
});

test('시나리오 1: 두 사용자가 같은 기업 주식을 동시에 매수', async () => {
  const [u7, u8] = [ctx.s[6], ctx.s[7]];
  const before = await company(ctx.A);
  const results = await Promise.all([
    call(u7, 'placeTrade', { companyId: ctx.A, side: 'buy', quantity: 2 }),
    call(u8, 'placeTrade', { companyId: ctx.A, side: 'buy', quantity: 2 }),
    call(ctx.s[4], 'placeTrade', { companyId: ctx.A, side: 'buy', quantity: 1 }),
  ]);
  assert.equal(results.length, 3);
  const after = await company(ctx.A);
  assert.equal(after.exchangeShares, before.exchangeShares - 5);
  assert.equal(after.investorShares, 5);
  assert.equal(after.founderShares + after.investorShares + after.exchangeShares, 100);
  // 체결가는 순차 처리된 결과여야 한다: 각 거래의 price는 이전 거래의 priceAfter
  const trades = (await db.collection('trades').where('companyId', '==', ctx.A).get()).docs.map((d) => d.data());
  const chain = new Set(trades.map((t) => t.price));
  const afters = trades.map((t) => t.priceAfter);
  assert.equal(trades.filter((t) => t.price === before.currentPrice).length, 1, '첫 거래만 시작가로 체결');
  assert.equal(afters.filter((p) => chain.has(p)).length, 2, '나머지는 앞 거래의 거래 후 주가로 체결');
  assert.equal(after.currentPrice, afters.find((p) => !chain.has(p)));
  for (const t of trades) {
    const p = await profile(t.userId);
    const spent = trades.filter((x) => x.userId === t.userId).reduce((s, x) => s + x.amount + x.fee, 0);
    assert.ok(Math.abs(p.cash - (100000 - spent)) < 0.01);
  }
  const ticks = await db.collection('ticks').where('companyId', '==', ctx.A).where('reason', '==', 'trade').get();
  assert.equal(ticks.size, 3);
});

test('시나리오 2·3·4·5: 잔액 부족, 초과 매도, 하루 5회, 자기 회사', async () => {
  const u = ctx.s[6];
  await db.doc(`profiles/${u.uid}`).update({ cash: 1000 });
  assert.equal(await codeOf(call(u, 'placeTrade', { companyId: ctx.B, side: 'buy', quantity: 1 })), 'failed-precondition');
  await db.doc(`profiles/${u.uid}`).update({ cash: 100000 });
  assert.equal(await codeOf(call(u, 'placeTrade', { companyId: ctx.A, side: 'sell', quantity: 3 })), 'failed-precondition');
  // u는 이미 1회 거래. 4회 더 → 5회, 6번째 거부
  for (let i = 0; i < 4; i += 1) await call(u, 'placeTrade', { companyId: ctx.B, side: 'buy', quantity: 1 });
  assert.equal(await codeOf(call(u, 'placeTrade', { companyId: ctx.B, side: 'buy', quantity: 1 })), 'resource-exhausted');
  assert.equal(await codeOf(call(ctx.s[0], 'placeTrade', { companyId: ctx.A, side: 'buy', quantity: 1 })), 'permission-denied');
  assert.equal(await codeOf(call(ctx.s[7], 'placeTrade', { companyId: ctx.A, side: 'buy', quantity: 6 })), 'invalid-argument');
});

test('시나리오 6·7·9: 비창업자 투표 거부, 중복 투표·변경, 카드 고정', async () => {
  const offer = (await db.doc(`offers/${ctx.A}_${ctx.day}`).get()).data();
  const [c1, c2] = offer.cards;
  assert.equal(await codeOf(call(ctx.s[6], 'castVote', { companyId: ctx.A, cardId: c1 })), 'permission-denied');
  assert.equal(await codeOf(call(ctx.s[4], 'castVote', { companyId: ctx.A, cardId: c1 })), 'permission-denied');
  await call(ctx.s[0], 'castVote', { companyId: ctx.A, cardId: c1 });
  await call(ctx.s[0], 'castVote', { companyId: ctx.A, cardId: c1 });
  await call(ctx.s[1], 'castVote', { companyId: ctx.A, cardId: c1 });
  await call(ctx.s[2], 'castVote', { companyId: ctx.A, cardId: c2 });
  await call(ctx.s[2], 'castVote', { companyId: ctx.A, cardId: c1 });
  const o2 = (await db.doc(`offers/${ctx.A}_${ctx.day}`).get()).data();
  assert.equal(o2.tally[c1], 3);
  assert.equal(o2.tally[c2], 0);
  assert.equal((await db.collection('votes').where('companyId', '==', ctx.A).where('dayId', '==', ctx.day).get()).size, 3);
  // 같은 날 운영일 시작을 다시 실행해도 카드가 바뀌지 않는다
  await call(ctx.admin, 'admin', { action: 'runDailyOpen', date: ctx.day });
  assert.deepEqual((await db.doc(`offers/${ctx.A}_${ctx.day}`).get()).data().cards, offer.cards);
  ctx.winner = c1;
});

test('시나리오 8·14: 마감 후 투표 거부, 결과 중복 실행 방지', async () => {
  const before = await company(ctx.A);
  await call(ctx.admin, 'admin', { action: 'runVoteClose' });
  assert.equal(await codeOf(call(ctx.s[3], 'castVote', { companyId: ctx.A, cardId: ctx.winner })), 'failed-precondition');
  const after = await company(ctx.A);
  const card = (await db.doc(`cards/${ctx.winner}`).get()).data();
  assert.equal(after.capital, before.capital - card.cost);
  assert.equal(after.metrics[card.metric], 50 + card.effect);
  assert.equal(after.cardUses[ctx.winner], 1);
  await call(ctx.admin, 'admin', { action: 'runVoteClose' });
  const again = await company(ctx.A);
  assert.equal(again.capital, after.capital);
  assert.equal(again.currentPrice, after.currentPrice);
  assert.equal((await db.collection('actions').where('companyId', '==', ctx.A).get()).size, 1);
  const actB = (await db.doc(`actions/${ctx.B}_${ctx.day}`).get()).data();
  assert.equal(actB.status, 'skipped_no_votes');
});

test('시나리오 10·11: 최대 사용 카드·자금 부족 카드 제외', async () => {
  await db.doc(`companies/${ctx.A}`).update({ cardUses: { rnd: 2, new_product: 2, marketing: 2, partnership: 2 } });
  await db.doc(`companies/${ctx.B}`).update({ capital: 9000 });
  const next = new Date(`${ctx.day}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
  ctx.day2 = next.toISOString().slice(0, 10);
  await call(ctx.admin, 'admin', { action: 'runDailyOpen', date: ctx.day2 });
  assert.deepEqual([...(await db.doc(`offers/${ctx.A}_${ctx.day2}`).get()).data().cards].sort(), ['cs', 'csr']);
  assert.deepEqual((await db.doc(`offers/${ctx.B}_${ctx.day2}`).get()).data().cards, []);
  // 새 운영일 → 거래 횟수 초기화
  assert.equal(await codeOf(call(ctx.s[6], 'placeTrade', { companyId: ctx.B, side: 'buy', quantity: 1 })), 'ok');
  // 투표 후 자금이 부족해지면 실행하지 않음
  await call(ctx.s[0], 'castVote', { companyId: ctx.A, cardId: 'cs' });
  await db.doc(`companies/${ctx.A}`).update({ capital: 0 });
  await call(ctx.admin, 'admin', { action: 'runVoteClose' });
  assert.equal((await db.doc(`actions/${ctx.A}_${ctx.day2}`).get()).data().status, 'skipped_funds');
});

test('관리자도 학급 참여자로 등록: 초기 자금 1회, 거래, 순위 포함, 다른 학급 이동 불가', async () => {
  const admin = ctx.admin;
  assert.equal(await codeOf(call(ctx.s[0], 'admin', { action: 'joinClassroom', classroomId: ctx.classroomId })), 'permission-denied');
  const r = await call(admin, 'admin', { action: 'joinClassroom', classroomId: ctx.classroomId });
  assert.equal(r.cash, 100000);
  const p = await profile(admin.uid);
  assert.equal(p.role, 'admin');
  assert.equal(p.classroomId, ctx.classroomId);
  assert.equal(p.cash, 100000);
  // 다시 눌러도 초기 자금은 한 번만
  await call(admin, 'admin', { action: 'joinClassroom', classroomId: ctx.classroomId });
  assert.equal((await profile(admin.uid)).cash, 100000);
  assert.equal((await db.collection('ledger').where('userId', '==', admin.uid).where('reason', '==', 'initial_grant').get()).size, 1);
  const other = await call(admin, 'admin', { action: 'createClassroom', name: '다른 반' });
  assert.equal(await codeOf(call(admin, 'admin', { action: 'joinClassroom', classroomId: other.id })), 'failed-precondition');
  // 학생처럼 거래 가능, 관리자 권한 유지
  await call(admin, 'placeTrade', { companyId: ctx.B, side: 'buy', quantity: 1 });
  assert.ok((await profile(admin.uid)).cash < 100000);
  const lb = await call(admin, 'getLeaderboard', {});
  assert.ok(lb.rows.some((x) => x.uid === admin.uid));
  assert.equal((await call(admin, 'admin', { action: 'postNotice', message: '참여 후에도 관리자' })).ok, true);
});

test('관리자 권한 부여·회수: 가입한 회원, 이메일 예약, 자기 자신 해제 불가, 학생은 불가', async () => {
  const admin = ctx.admin;
  const u = ctx.s[7];
  assert.equal(await codeOf(call(ctx.s[0], 'admin', { action: 'setAdmin', uid: u.uid, admin: true })), 'permission-denied');
  await call(admin, 'admin', { action: 'setAdmin', uid: u.uid, admin: true });
  assert.equal((await profile(u.uid)).role, 'admin');
  assert.equal((await call(u, 'admin', { action: 'postNotice', message: '새 관리자 공지' })).ok, true);
  assert.equal(await codeOf(call(u, 'admin', { action: 'setAdmin', uid: u.uid, admin: false })), 'failed-precondition');
  await call(admin, 'admin', { action: 'setAdmin', uid: u.uid, admin: false });
  assert.equal((await profile(u.uid)).role, 'student');
  assert.equal(await codeOf(call(u, 'admin', { action: 'postNotice', message: 'x' })), 'permission-denied');
  // 가입 전 이메일로 지정 → 처음 로그인 시 초대 코드 없이 관리자로 가입
  assert.equal(await codeOf(call(admin, 'admin', { action: 'setAdmin', email: 'x@gmail.com', admin: true })), 'invalid-argument');
  const r = await call(admin, 'admin', { action: 'setAdmin', email: 'newteacher@gclass.ice.go.kr', admin: true });
  assert.equal(r.pending, true);
  const t = await signUp('newteacher@gclass.ice.go.kr');
  await call(t, 'registerProfile', { nickname: '새선생님', inviteCode: '' });
  const tp = await profile(t.uid);
  assert.equal(tp.role, 'admin');
  assert.equal(tp.classroomId, null);
  assert.equal(tp.cash, 0);
  // 학급 미참여 관리자는 해제 불가(사용할 화면이 없어짐)
  assert.equal(await codeOf(call(admin, 'admin', { action: 'setAdmin', uid: t.uid, admin: false })), 'failed-precondition');
  const logs = await db.collection('adminLogs').where('action', 'in', ['grant_admin', 'revoke_admin']).get();
  assert.ok(logs.size >= 3);
});

test('무작위 주가 변동: 관리자 설정, 간격 확인, 일일 한도 유지, 가격 기록', async () => {
  assert.equal(await codeOf(call(ctx.admin, 'admin', { action: 'updateSettings', patch: { randomMaxPct: 50 } })), 'invalid-argument');
  await call(ctx.admin, 'admin', { action: 'updateSettings', patch: { randomEnabled: true, randomMaxPct: 5, randomIntervalMin: 5 } });
  const s = (await db.doc('settings/market').get()).data();
  assert.equal(s.randomEnabled, true);
  const { runRandomMoves } = await import('../../functions/src/market.js');
  const before = { [ctx.A]: await company(ctx.A), [ctx.B]: await company(ctx.B) };
  const moved = await runRandomMoves(new Date());
  assert.ok(moved >= 0);
  for (const id of [ctx.A, ctx.B]) {
    const c = await company(id);
    assert.ok(Math.abs(c.currentPrice - before[id].currentPrice) <= Math.ceil(before[id].currentPrice * 0.05) + 1);
    assert.ok(c.currentPrice <= Math.round(c.dayOpenPrice * 1.1) && c.currentPrice >= Math.round(c.dayOpenPrice * 0.9));
    assert.ok(Number.isInteger(c.currentPrice));
  }
  const ticks = await db.collection('ticks').where('reason', '==', 'random').get();
  assert.equal(ticks.size, moved);
  // 간격(5분)이 지나기 전에는 다시 실행되지 않는다
  assert.equal(await runRandomMoves(new Date()), 0);
  await call(ctx.admin, 'admin', { action: 'updateSettings', patch: { randomEnabled: false } });
  assert.equal(await runRandomMoves(new Date(Date.now() + 3600e3)), 0);
});

test('시나리오 12: 폐장 후 거래 거부', async () => {
  await call(ctx.admin, 'admin', { action: 'setMarketStatus', status: 'closed' });
  assert.equal(await codeOf(call(ctx.s[7], 'placeTrade', { companyId: ctx.B, side: 'buy', quantity: 1 })), 'failed-precondition');
  const logs = await db.collection('adminLogs').get();
  assert.ok(logs.size > 5);
});

test('보안 규칙: 클라이언트는 잔액·보유·거래를 직접 쓰거나 남의 정보를 읽을 수 없다', async () => {
  const env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8080 },
  });
  const me = ctx.s[6].uid;
  const other = ctx.s[7].uid;
  const cdb = env.authenticatedContext(me, { classroomId: ctx.classroomId, email: 's7@gclass.ice.go.kr', email_verified: true }).firestore();
  await assertSucceeds(getDoc(doc(cdb, 'profiles', me)));
  await assertFails(getDoc(doc(cdb, 'profiles', other)));
  await assertFails(updateDoc(doc(cdb, 'profiles', me), { cash: 99999999 }));
  await assertFails(updateDoc(doc(cdb, 'profiles', me), { role: 'admin' }));
  await assertFails(setDoc(doc(cdb, 'holdings', `${me}_${ctx.A}`), { userId: me, companyId: ctx.A, quantity: 80 }));
  await assertFails(addDoc(collection(cdb, 'trades'), { userId: me, companyId: ctx.A }));
  await assertFails(updateDoc(doc(cdb, 'companies', ctx.A), { currentPrice: 1 }));
  await assertFails(setDoc(doc(cdb, 'actions', `${ctx.A}_x`), { status: 'executed' }));
  await assertFails(getDoc(doc(cdb, 'holdings', `${other}_${ctx.B}`)));
  await assertSucceeds(getDoc(doc(cdb, 'companies', ctx.A)));
  await assertFails(getDoc(doc(cdb, 'offers', `${ctx.A}_${ctx.day}`))); // 비창업자
  const founder = env.authenticatedContext(ctx.s[0].uid, { classroomId: ctx.classroomId, email: 's1@gclass.ice.go.kr', email_verified: true }).firestore();
  await assertSucceeds(getDoc(doc(founder, 'offers', `${ctx.A}_${ctx.day}`)));
  await assertFails(getDoc(doc(cdb, 'adminLogs', 'x')));
  const outsider = env.authenticatedContext('zzz', { classroomId: 'other', email: 'z@gclass.ice.go.kr', email_verified: true }).firestore();
  await assertFails(getDoc(doc(outsider, 'companies', ctx.A)));
  // 학교 도메인이 아닌 계정(개인 Gmail)·미인증 이메일은 같은 학급 클레임이 있어도 읽기 불가
  const gmail = env.authenticatedContext(me, { classroomId: ctx.classroomId, email: 'someone@gmail.com', email_verified: true }).firestore();
  await assertFails(getDoc(doc(gmail, 'companies', ctx.A)));
  const unverified = env.authenticatedContext(me, { classroomId: ctx.classroomId, email: 's7@gclass.ice.go.kr', email_verified: false }).firestore();
  await assertFails(getDoc(doc(unverified, 'settings', 'market')));
  await env.cleanup();
});
