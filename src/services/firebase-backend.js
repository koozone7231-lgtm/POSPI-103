/**
 * Firebase 백엔드 — 실제 다중 사용자 모드
 * 읽기: Firestore 실시간 구독(onSnapshot)
 * 쓰기: 전부 Cloud Functions(callable)로 요청 → 서버에서 검증·트랜잭션 처리
 */
import { initializeApp } from 'firebase/app';
import {
  getAuth, onAuthStateChanged, signInWithPopup, signInWithRedirect, getRedirectResult, GoogleAuthProvider,
  setPersistence, browserLocalPersistence, browserSessionPersistence, signOut as fbSignOut, connectAuthEmulator,
} from 'firebase/auth';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator, doc, collection,
  query, where, orderBy, limit as qlimit, onSnapshot, getDoc, getDocs, Timestamp,
} from 'firebase/firestore';
import { getFunctions, httpsCallable, connectFunctionsEmulator } from 'firebase/functions';
import { firebaseConfig, functionsRegion, useEmulators, allowedEmailDomain } from '../config.js';

let app; let auth; let db; let fns;
let classroomId = null;
let isAdmin = false;

const callable = (name) => async (data) => {
  try {
    const res = await httpsCallable(fns, name)(data);
    return res.data;
  } catch (e) {
    const err = new Error(e.message?.replace(/^.*?:\s*/, '') || '요청을 처리하지 못했습니다.');
    err.code = (e.code || '').replace('functions/', '');
    throw err;
  }
};

const emailAllowed = (email) => !allowedEmailDomain || String(email || '').toLowerCase().endsWith(`@${allowedEmailDomain}`);
const domainError = () => {
  const err = new Error(`학교 계정(@${allowedEmailDomain})으로만 로그인할 수 있습니다. 개인 Gmail 계정은 사용할 수 없습니다.`);
  err.code = 'auth/domain-not-allowed';
  return err;
};

const withId = (d) => ({ id: d.id, ...d.data() });
const tsMs = (t) => (t?.toMillis ? t.toMillis() : typeof t === 'number' ? t : Date.now());

function authError(e) {
  const map = {
    'auth/cancelled-popup-request': 'Google 로그인 창이 닫혔습니다.',
    'auth/operation-not-allowed': 'Google 로그인이 Firebase에서 사용 설정되어 있지 않습니다. 관리자에게 문의하세요.',
    'auth/user-disabled': '정지된 계정입니다. 관리자에게 문의하세요.',
    'auth/popup-closed-by-user': 'Google 로그인 창이 닫혔습니다.',
    'auth/too-many-requests': '시도가 너무 많습니다. 잠시 후 다시 시도하세요.',
    'auth/network-request-failed': '네트워크 연결을 확인하세요.',
    'auth/unauthorized-domain': '이 도메인은 Firebase 인증에 등록되어 있지 않습니다. 관리자에게 문의하세요.',
  };
  const err = new Error(map[e.code] || e.message);
  err.code = e.code;
  return err;
}

async function applyPersistence(remember) {
  // 로그인 상태 유지: 체크 시 브라우저를 닫아도 유지(local), 해제 시 탭을 닫으면 로그아웃(session)
  await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
}

async function refreshClaims(user) {
  const t = await user.getIdTokenResult(true);
  classroomId = t.claims.classroomId || null;
  isAdmin = t.claims.admin === true;
}

export const firebaseBackend = {
  mode: 'firebase',

  async init() {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    auth.languageCode = 'ko';
    db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
    fns = getFunctions(app, functionsRegion);
    if (useEmulators) {
      connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
      connectFirestoreEmulator(db, '127.0.0.1', 8080);
      connectFunctionsEmulator(fns, '127.0.0.1', 5001);
    }
    try { await getRedirectResult(auth); } catch (e) { console.warn(authError(e).message); }
    if (auth.currentUser && !emailAllowed(auth.currentUser.email)) await fbSignOut(auth);
  },

  onAuth(cb) {
    return onAuthStateChanged(auth, async (user) => {
      if (!user) { classroomId = null; isAdmin = false; cb(null); return; }
      if (!emailAllowed(user.email)) { await fbSignOut(auth); return; }
      try { await refreshClaims(user); } catch { /* 오프라인 */ }
      cb({ uid: user.uid, email: user.email, provider: 'google', displayName: user.displayName });
    });
  },

  async signInGoogle(remember) {
    try {
      await applyPersistence(remember);
      const provider = new GoogleAuthProvider();
      // hd: Google 계정 선택 화면에서 학교 도메인 계정만 보이도록 하는 힌트(최종 확인은 아래·서버 함수·보안 규칙에서)
      provider.setCustomParameters({ prompt: 'select_account', ...(allowedEmailDomain ? { hd: allowedEmailDomain } : {}) });
      try {
        const cred = await signInWithPopup(auth, provider);
        if (!emailAllowed(cred.user.email)) { await fbSignOut(auth); throw domainError(); }
      } catch (e) {
        // 팝업이 차단되는 환경(일부 모바일 인앱 브라우저)에서는 리디렉션 방식으로 전환
        if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') {
          await signInWithRedirect(auth, provider);
          return;
        }
        throw e;
      }
    } catch (e) { throw e.code === 'auth/domain-not-allowed' ? e : authError(e); }
  },

  async completeProfile({ nickname, inviteCode }) {
    const r = await callable('registerProfile')({ nickname, inviteCode });
    await refreshClaims(auth.currentUser);
    return r.profile;
  },

  async signOut() { await fbSignOut(auth); },

  async getMyProfile() {
    const u = auth.currentUser;
    if (!u) return null;
    const snap = await getDoc(doc(db, 'profiles', u.uid));
    if (!snap.exists()) return null;
    if (!classroomId && snap.data().classroomId) {
      // 기존 가입자의 클레임이 없으면 서버에서 다시 동기화
      await callable('registerProfile')({}).catch(() => {});
      await refreshClaims(u);
    }
    return withId(snap);
  },

  watch(uid, h) {
    const unsubs = [];
    const sub = (ref, fn, onErr) => unsubs.push(onSnapshot(ref, { includeMetadataChanges: false }, fn, (e) => { console.warn('구독 오류', e.code, e.message); onErr?.(e); }));
    const cls = classroomId;

    // 연결 상태: settings 문서의 fromCache 여부 + 브라우저 온라인 상태
    unsubs.push(onSnapshot(doc(db, 'settings', 'market'), { includeMetadataChanges: true }, (s) => {
      h.status?.(navigator.onLine && !s.metadata.fromCache);
      if (s.exists()) h.settings?.(s.data());
    }, () => h.status?.(false)));
    const online = () => h.status?.(true);
    const offline = () => h.status?.(false);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    unsubs.push(() => { window.removeEventListener('online', online); window.removeEventListener('offline', offline); });

    sub(collection(db, 'cards'), (s) => h.cards?.(s.docs.map(withId).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))));
    sub(doc(db, 'profiles', uid), (s) => s.exists() && h.profile?.(withId(s)));
    sub(query(collection(db, 'holdings'), where('userId', '==', uid)), (s) => h.holdings?.(s.docs.map(withId)));

    const companiesQ = isAdmin
      ? collection(db, 'companies')
      : query(collection(db, 'companies'), where('classroomId', '==', cls), where('status', 'in', ['approved', 'halted']));
    sub(companiesQ, (s) => h.companies?.(s.docs.map(withId)));

    if (cls || isAdmin) {
      const tq = isAdmin
        ? query(collection(db, 'trades'), orderBy('createdAt', 'desc'), qlimit(60))
        : query(collection(db, 'trades'), where('classroomId', '==', cls), orderBy('createdAt', 'desc'), qlimit(60));
      sub(tq, (s) => h.trades?.(s.docs.map((d) => ({ ...withId(d), createdAt: tsMs(d.data().createdAt) }))));

      // 피드: 학급 이벤트 + 전체 공지를 합쳐서 전달
      let classEvents = []; let globalEvents = [];
      const pushEvents = () => h.events?.([...classEvents, ...globalEvents].sort((a, b) => b.createdAt - a.createdAt).slice(0, 60));
      const mapE = (s) => s.docs.map((d) => ({ ...withId(d), createdAt: tsMs(d.data().createdAt) }));
      if (isAdmin) {
        sub(query(collection(db, 'events'), orderBy('createdAt', 'desc'), qlimit(60)), (s) => { classEvents = mapE(s); pushEvents(); });
      } else {
        sub(query(collection(db, 'events'), where('classroomId', '==', cls), orderBy('createdAt', 'desc'), qlimit(60)), (s) => { classEvents = mapE(s); pushEvents(); });
        sub(query(collection(db, 'events'), where('classroomId', '==', null), orderBy('createdAt', 'desc'), qlimit(30)), (s) => { globalEvents = mapE(s); pushEvents(); });
      }
    }
    return () => unsubs.forEach((u) => u());
  },

  async getTicks({ companyId, sinceMs = 0 } = {}) {
    const cons = [];
    if (!isAdmin || classroomId) cons.push(where('classroomId', '==', classroomId));
    if (companyId) cons.push(where('companyId', '==', companyId));
    cons.push(where('createdAt', '>=', Timestamp.fromMillis(sinceMs)), orderBy('createdAt', 'asc'), qlimit(5000));
    const s = await getDocs(query(collection(db, 'ticks'), ...cons));
    return s.docs.map((d) => ({ companyId: d.data().companyId, price: d.data().price, reason: d.data().reason, t: tsMs(d.data().createdAt) }));
  },

  async getTrades({ companyId, userId, limit = 50 } = {}) {
    const cons = [];
    if (!isAdmin || classroomId) cons.push(where('classroomId', '==', classroomId));
    if (companyId) cons.push(where('companyId', '==', companyId));
    if (userId) cons.push(where('userId', '==', userId));
    cons.push(orderBy('createdAt', 'desc'), qlimit(limit));
    const s = await getDocs(query(collection(db, 'trades'), ...cons));
    return s.docs.map((d) => ({ ...withId(d), createdAt: tsMs(d.data().createdAt) }));
  },

  async getActions({ companyId, limit = 30 } = {}) {
    const cons = [];
    if (!isAdmin || classroomId) cons.push(where('classroomId', '==', classroomId));
    if (companyId) cons.push(where('companyId', '==', companyId));
    cons.push(orderBy('createdAt', 'desc'), qlimit(limit));
    const s = await getDocs(query(collection(db, 'actions'), ...cons));
    return s.docs.map((d) => ({ ...withId(d), createdAt: tsMs(d.data().createdAt) }));
  },

  watchOffer(companyId, dayId, cb) {
    const uid = auth.currentUser?.uid;
    let offer = null; let myVote = null;
    const push = () => cb(offer, myVote);
    const u1 = onSnapshot(doc(db, 'offers', `${companyId}_${dayId}`), (s) => { offer = s.exists() ? s.data() : null; push(); }, () => cb(null, null));
    const u2 = onSnapshot(doc(db, 'votes', `${companyId}_${dayId}_${uid}`), (s) => { myVote = s.exists() ? s.data().cardId : null; push(); }, () => {});
    return () => { u1(); u2(); };
  },

  placeTrade: (companyId, side, quantity) => callable('placeTrade')({ companyId, side, quantity: Number(quantity) }),
  castVote: (companyId, cardId) => callable('castVote')({ companyId, cardId }),
  getLeaderboard: (opts = {}) => callable('getLeaderboard')(opts),

  async adminList(kind, opts = {}) {
    switch (kind) {
      case 'classrooms': return (await getDocs(collection(db, 'classrooms'))).docs.map(withId);
      case 'profiles': {
        const q = opts.classroomId ? query(collection(db, 'profiles'), where('classroomId', '==', opts.classroomId)) : collection(db, 'profiles');
        return (await getDocs(q)).docs.map(withId);
      }
      case 'companies': return (await getDocs(collection(db, 'companies'))).docs.map(withId);
      case 'logs': return (await getDocs(query(collection(db, 'adminLogs'), orderBy('createdAt', 'desc'), qlimit(100)))).docs.map((d) => ({ ...withId(d), createdAt: tsMs(d.data().createdAt) }));
      case 'roster': return (await getDocs(collection(db, 'roster'))).docs.map(withId);
      case 'admins': {
        const [ps, pending] = await Promise.all([
          getDocs(query(collection(db, 'profiles'), where('role', '==', 'admin'))),
          getDocs(collection(db, 'adminEmails')),
        ]);
        const admins = ps.docs.map(withId);
        const joined = new Set(admins.map((a) => (a.email || '').toLowerCase()));
        return { admins, pending: pending.docs.map((d) => d.id).filter((e) => !joined.has(e)) };
      }
      default: return [];
    }
  },

  admin: (action, payload = {}) => callable('admin')({ action, ...payload }),
};
