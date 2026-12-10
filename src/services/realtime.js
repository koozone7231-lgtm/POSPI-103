/**
 * 전역 상태 저장소 + 실시간 구독 관리
 * - 로그인 사용자 기준으로 필요한 데이터만 구독한다.
 * - 연결이 끊기면 상태를 표시하고, 다시 연결되면 'resync' 이벤트로 화면이 서버 데이터를 재조회한다.
 */
export const store = {
  backend: null,
  user: null,        // 인증 사용자
  profile: null,     // 내 프로필(현금 포함)
  settings: null,
  cards: [],
  companies: [],
  holdings: [],
  events: [],
  trades: [],
  connected: true,
  ready: false,
};

const listeners = new Map(); // key → Set<fn>
let unwatch = null;
let wasConnected = true;

export function on(key, fn) {
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key).add(fn);
  return () => listeners.get(key)?.delete(fn);
}

export function emit(key, payload) {
  listeners.get(key)?.forEach((fn) => { try { fn(payload); } catch (e) { console.error(e); } });
  if (key !== '*') listeners.get('*')?.forEach((fn) => { try { fn(key); } catch (e) { console.error(e); } });
}

function set(key, value) {
  store[key] = value;
  emit(key, value);
}

export function startRealtime(uid) {
  stopRealtime();
  unwatch = store.backend.watch(uid, {
    settings: (v) => set('settings', v),
    cards: (v) => set('cards', v),
    companies: (v) => set('companies', v),
    profile: (v) => set('profile', v),
    holdings: (v) => set('holdings', v),
    events: (v) => set('events', v),
    trades: (v) => set('trades', v),
    status: (ok) => {
      if (ok === store.connected) return;
      set('connected', ok);
      if (ok && !wasConnected) emit('resync');
      wasConnected = ok;
    },
  });
}

export function stopRealtime() {
  if (unwatch) unwatch();
  unwatch = null;
  Object.assign(store, { settings: null, companies: [], holdings: [], events: [], trades: [], cards: [] });
}

export const companyById = (id) => store.companies.find((c) => c.id === id);
export const isFounderOf = (companyId) => !!store.user && !!companyById(companyId)?.founderUids?.includes(store.user.uid);
export const isAdmin = () => store.profile?.role === 'admin';
/** 학급 참여자(학생, 또는 학급에 참여한 관리자): 거래·순위·자산 표시 대상 */
export const isParticipantProfile = (p) => !!p && (p.role !== 'admin' || !!p.classroomId);
export const isParticipant = () => isParticipantProfile(store.profile);
export const myCompany = () => (store.user ? store.companies.find((c) => c.founderUids?.includes(store.user.uid)) || null : null);
