/**
 * 예시 데이터 생성(Firebase 에뮬레이터 전용)
 *   1) functions/.env.local 에 ADMIN_EMAILS=admin@gclass.ice.go.kr 작성
 *   2) npm run emulators      3) npm run seed:emulator      4) npm run dev (VITE_USE_EMULATORS=true)
 *
 * 예시 학급(isDemo: true), 예시 스타트업 4개, 학생 명단(roster)을 만듭니다.
 * 앱에서 "Google 계정으로 로그인" → 에뮬레이터 창에서 "Add new account"로 student1@gclass.ice.go.kr 같은
 * 이메일을 입력해 로그인하고 초대 코드 DEMO2026을 입력하면, 명단에 따라 닉네임과 창업팀이 자동 배정됩니다.
 * 예시 학급의 데이터는 실제 학급과 섞이지 않으며 예시 학생은 실제 학급의 순위에 포함되지 않습니다.
 */
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { DEFAULT_SETTINGS, DEFAULT_CARDS, newCompany } from '../functions/src/engine.js';

process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
if (!/^(127\.0\.0\.1|localhost)/.test(process.env.FIRESTORE_EMULATOR_HOST)) {
  console.error('에뮬레이터에서만 실행할 수 있습니다.');
  process.exit(1);
}

initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-startup-exchange' });
const db = getFirestore();
const ts = FieldValue.serverTimestamp();

const TEAMS = [
  { name: '넥스트에듀', ticker: 'NEDU', sector: '에듀테크', description: 'AI 튜터로 맞춤형 학습 경로를 설계합니다.', team: ['김하늘', '이도윤', '박서연', '최지호'] },
  { name: '그린루프', ticker: 'GRLP', sector: '친환경', description: '교내 플라스틱을 재활용해 굿즈로 만듭니다.', team: ['정민준', '강예린', '조우진', '윤채원'] },
  { name: '푸드브릿지', ticker: 'FDBG', sector: '푸드테크', description: '지역 농가와 학교 매점을 잇는 직거래 플랫폼입니다.', team: ['장서준', '임지안', '한유나', '오시우'] },
  { name: '메디온', ticker: 'MDON', sector: '헬스케어', description: '청소년 수면 데이터를 분석하는 웨어러블 기업입니다.', team: ['서지민', '신하준', '권다은', '황준서', '안소율'] },
];

await db.doc('settings/market').set({ ...DEFAULT_SETTINGS, currentDay: null, updatedAt: ts });
for (const c of DEFAULT_CARDS) await db.doc(`cards/${c.id}`).set({ ...c, isActive: true });
await db.doc('classrooms/demo').set({ name: '예시 학급', inviteCode: 'DEMO2026', isActive: true, isDemo: true, createdAt: ts });
let n = 1;
for (const t of TEAMS) {
  const id = `demo_${t.ticker.toLowerCase()}`;
  const company = newCompany({ ...t, classroomId: 'demo', isDemo: true, status: 'approved' }, DEFAULT_SETTINGS);
  await db.doc(`companies/${id}`).set({ ...company, createdAt: ts, updatedAt: ts });
  await db.collection('ticks').add({ companyId: id, classroomId: 'demo', price: company.currentPrice, reason: 'init', createdAt: ts });
  for (const nickname of t.team) {
    const email = `student${n}@gclass.ice.go.kr`;
    await db.doc(`roster/demo_${encodeURIComponent(email)}`).set({ classroomId: 'demo', email, nickname, companyTicker: t.ticker, createdAt: ts });
    n += 1;
  }
}
for (const nickname of ['송태윤', '문지우']) {
  const email = `student${n}@gclass.ice.go.kr`;
  await db.doc(`roster/demo_${encodeURIComponent(email)}`).set({ classroomId: 'demo', email, nickname, companyTicker: null, createdAt: ts });
  n += 1;
}
console.log(`예시 데이터 생성 완료: 학급 초대 코드 DEMO2026, 명단 student1~${n - 1}@gclass.ice.go.kr`);
console.log('관리자: functions/.env.local 의 ADMIN_EMAILS 이메일(예: admin@gclass.ice.go.kr)로 Google 로그인하세요.');
process.exit(0);
