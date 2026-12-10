import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { HttpsError } from 'firebase-functions/v2/https';
import { defineString } from 'firebase-functions/params';
import { MarketError, withDefaults, DEFAULT_SETTINGS, DEFAULT_CARDS } from './engine.js';

if (!getApps().length) initializeApp();

export const db = getFirestore();
export const auth = getAuth();
export { FieldValue, Timestamp };

export const REGION = 'asia-northeast3'; // 서울

export const refs = {
  settings: () => db.doc('settings/market'),
  card: (id) => db.doc(`cards/${id}`),
  classroom: (id) => db.doc(`classrooms/${id}`),
  profile: (uid) => db.doc(`profiles/${uid}`),
  publicProfile: (uid) => db.doc(`publicProfiles/${uid}`),
  company: (id) => db.doc(`companies/${id}`),
  holding: (uid, companyId) => db.doc(`holdings/${uid}_${companyId}`),
  day: (date) => db.doc(`days/${date}`),
  offer: (companyId, date) => db.doc(`offers/${companyId}_${date}`),
  vote: (companyId, date, uid) => db.doc(`votes/${companyId}_${date}_${uid}`),
  action: (companyId, date) => db.doc(`actions/${companyId}_${date}`),
  dailyStats: (companyId, date) => db.doc(`dailyStats/${companyId}_${date}`),
  grant: (uid) => db.doc(`ledger/grant_${uid}`),
  roster: (classroomId, email) => db.doc(`roster/${classroomId}_${encodeURIComponent(email.toLowerCase())}`),
};

/** 엔진 오류 → 클라이언트가 받는 HttpsError */
export function toHttpsError(err) {
  if (err instanceof HttpsError) return err;
  if (err instanceof MarketError) return new HttpsError(err.code, err.message);
  console.error(err);
  return new HttpsError('internal', '서버 오류가 발생했습니다. 잠시 후 다시 시도하세요.');
}

/** 핸들러를 감싸 오류를 일관되게 변환 */
export const handle = (fn) => async (req) => {
  try {
    return await fn(req);
  } catch (err) {
    throw toHttpsError(err);
  }
};

/** 로그인 허용 도메인(학교 Google Workspace). 'none'이면 제한 없음. firestore.rules 의 allowedEmail() 과 맞춘다 */
export const ALLOWED_EMAIL_DOMAIN = defineString('ALLOWED_EMAIL_DOMAIN', { default: 'gclass.ice.go.kr' });

/** 최초(최고) 관리자 이메일 목록(쉼표 구분). 배포 설정 functions/.env.<프로젝트ID> 의 ADMIN_EMAILS. 화면에서 해제할 수 없다 */
export const ADMIN_EMAILS = defineString('ADMIN_EMAILS', { default: '' });
export const superAdminEmails = () => ADMIN_EMAILS.value().split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);

/** 관리자로 지정될 이메일인지: ADMIN_EMAILS 또는 관리자 화면에서 추가한 adminEmails/{이메일} */
export async function isAdminEmail(email) {
  if (!email) return false;
  if (superAdminEmails().includes(email)) return true;
  return (await db.doc(`adminEmails/${email}`).get()).exists;
}

export function emailAllowed(token) {
  const domain = ALLOWED_EMAIL_DOMAIN.value().trim().toLowerCase();
  if (!domain || domain === 'none') return true;
  const email = String(token?.email || '').toLowerCase();
  const verified = token?.email_verified === true || process.env.FUNCTIONS_EMULATOR === 'true';
  return verified && email.endsWith(`@${domain}`);
}

export function requireAuth(req) {
  if (!req.auth?.uid) throw new MarketError('unauthenticated', '로그인이 필요합니다.');
  if (!emailAllowed(req.auth.token)) {
    throw new MarketError('permission-denied', `학교 계정(@${ALLOWED_EMAIL_DOMAIN.value()})으로만 이용할 수 있습니다.`);
  }
  return req.auth.uid;
}

export async function requireAdmin(req) {
  const uid = requireAuth(req);
  // 토큰의 custom claim과 DB의 역할을 모두 확인(권한 상승 방지)
  if (req.auth.token?.admin !== true) throw new MarketError('permission-denied', '관리자만 사용할 수 있습니다.');
  const snap = await refs.profile(uid).get();
  if (!snap.exists || snap.data().role !== 'admin') throw new MarketError('permission-denied', '관리자만 사용할 수 있습니다.');
  return uid;
}

export async function getSettings(tx) {
  const ref = refs.settings();
  const snap = tx ? await tx.get(ref) : await ref.get();
  return withDefaults(snap.exists ? snap.data() : {});
}

export async function getCards(tx) {
  const q = db.collection('cards');
  const snap = tx ? await tx.get(q) : await q.get();
  if (snap.empty) return DEFAULT_CARDS.map((c) => ({ ...c, isActive: true }));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/** 설정/카드 문서가 없으면 기본값으로 생성 */
export async function ensureBootstrap() {
  const sref = refs.settings();
  const snap = await sref.get();
  if (!snap.exists) {
    await sref.set({ ...DEFAULT_SETTINGS, currentDay: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  }
  const cards = await db.collection('cards').limit(1).get();
  if (cards.empty) {
    const batch = db.batch();
    for (const c of DEFAULT_CARDS) batch.set(refs.card(c.id), { ...c, isActive: true });
    await batch.commit();
  }
}

export function addEvent(tx, { classroomId = null, companyId = null, type, message, payload = {} }) {
  const ref = db.collection('events').doc();
  tx.set(ref, { classroomId, companyId, type, message, payload, createdAt: FieldValue.serverTimestamp() });
}

export function addAdminLog(tx, adminId, action, payload = {}) {
  const ref = db.collection('adminLogs').doc();
  const data = { adminId: adminId || 'system', action, payload, createdAt: FieldValue.serverTimestamp() };
  if (tx) tx.set(ref, data);
  else return ref.set(data);
}

export function str(v, max = 200) {
  return String(v ?? '').trim().slice(0, max);
}
