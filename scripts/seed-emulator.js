/**
 * 예시 데이터 생성(Firebase 에뮬레이터 전용)
 *   1) firebase emulators:start
 *   2) npm run seed:emulator
 * 예시 학급(isDemo: true)과 예시 학생·스타트업을 만듭니다. 예시 학급은 실제 학급과 데이터가 섞이지 않으며
 * 예시 학생은 실제 학급의 투자 순위에 포함되지 않습니다.
 */
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { DEFAULT_SETTINGS, DEFAULT_CARDS, newCompany, splitFounderShares } from '../functions/src/engine.js';

process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
if (!process.argv.includes('--emulator-only-ok') && !/^(127\.0\.0\.1|localhost)/.test(process.env.FIRESTORE_EMULATOR_HOST)) {
  console.error('에뮬레이터에서만 실행할 수 있습니다.');
  process.exit(1);
}

initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-startup-exchange' });
const db = getFirestore();
const auth = getAuth();
const ts = FieldValue.serverTimestamp();

const TEAMS = [
  { name: '넥스트에듀', ticker: 'NEDU', sector: '에듀테크', description: 'AI 튜터로 맞춤형 학습 경로를 설계합니다.', team: ['김하늘', '이도윤', '박서연', '최지호'] },
  { name: '그린루프', ticker: 'GRLP', sector: '친환경', description: '교내 플라스틱을 재활용해 굿즈로 만듭니다.', team: ['정민준', '강예린', '조우진', '윤채원'] },
  { name: '푸드브릿지', ticker: 'FDBG', sector: '푸드테크', description: '지역 농가와 학교 매점을 잇는 직거래 플랫폼입니다.', team: ['장서준', '임지안', '한유나', '오시우'] },
  { name: '메디온', ticker: 'MDON', sector: '헬스케어', description: '청소년 수면 데이터를 분석하는 웨어러블 기업입니다.', team: ['서지민', '신하준', '권다은', '황준서', '안소율'] },
];

async function user(email, nickname, classroomId, role = 'student') {
  let u;
  try { u = await auth.getUserByEmail(email); } catch { u = await auth.createUser({ email, password: 'demo1234', displayName: nickname }); }
  const cash = role === 'admin' ? 0 : DEFAULT_SETTINGS.initialCash;
  await db.doc(`profiles/${u.uid}`).set({ nickname, email, role, classroomId, isDemo: true, cash, initialCash: cash, realizedPnl: 0, suspended: false, tradeCount: null, companyId: null, createdAt: ts });
  await db.doc(`publicProfiles/${u.uid}`).set({ nickname, classroomId, isDemo: true, role, companyId: null });
  if (role !== 'admin') await db.doc(`ledger/grant_${u.uid}`).set({ userId: u.uid, delta: cash, balanceAfter: cash, reason: 'initial_grant', classroomId, createdAt: ts });
  await auth.setCustomUserClaims(u.uid, role === 'admin' ? { admin: true, classroomId } : { classroomId });
  return u.uid;
}

await db.doc('settings/market').set({ ...DEFAULT_SETTINGS, currentDay: null, updatedAt: ts });
for (const c of DEFAULT_CARDS) await db.doc(`cards/${c.id}`).set({ ...c, isActive: true });
await db.doc('classrooms/demo').set({ name: '예시 학급', inviteCode: 'DEMO2026', isActive: true, isDemo: true, createdAt: ts });
await user('admin@demo.local', '관리자(교사)', null, 'admin');
let n = 1;
for (const t of TEAMS) {
  const ref = db.collection('companies').doc(`demo_${t.ticker.toLowerCase()}`);
  const company = newCompany({ ...t, classroomId: 'demo', isDemo: true, status: 'approved' }, DEFAULT_SETTINGS);
  const uids = [];
  for (const nick of t.team) { uids.push(await user(`student${n}@demo.local`, nick, 'demo')); n += 1; }
  const shares = splitFounderShares(company.founderShares, uids.length);
  company.founders = uids.map((u, i) => ({ uid: u, nickname: t.team[i], shares: shares[i] }));
  company.founderUids = uids;
  await ref.set({ ...company, createdAt: ts, updatedAt: ts });
  for (const u of uids) { await db.doc(`profiles/${u}`).update({ companyId: ref.id }); await db.doc(`publicProfiles/${u}`).update({ companyId: ref.id }); }
  await db.collection('ticks').add({ companyId: ref.id, classroomId: 'demo', price: company.currentPrice, reason: 'init', createdAt: ts });
}
console.log('예시 데이터 생성 완료: 관리자 admin@demo.local / 학생 student1~17@demo.local (비밀번호 demo1234), 초대 코드 DEMO2026');
console.log('관리자 페이지에서 시장 시작일·종료일을 정하고 "시장 개장"을 누르세요.');
process.exit(0);
