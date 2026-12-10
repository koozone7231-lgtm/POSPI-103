const nf0 = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export const num = (n) => nf0.format(Math.round(Number(n) || 0));
export const money = (n) => nf2.format(Number(n) || 0);
export const credit = (n) => `${money(n)}원`;
export const price = (n) => nf2.format(Number(n) || 0);

export function pct(r, digits = 2) {
  const v = (Number(r) || 0) * 100;
  const sign = v > 0 ? '+' : v < 0 ? '−' : '';
  return `${sign}${Math.abs(v).toFixed(digits)}%`;
}

export function signed(n) {
  const v = Number(n) || 0;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${money(Math.abs(v))}`;
}

export const trendClass = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
export const trendIcon = (v) => (v > 0 ? 'trending-up' : v < 0 ? 'trending-down' : 'minus');

/** Firestore Timestamp | Date | number | ISO → Date */
export function toDate(t) {
  if (!t) return null;
  if (t instanceof Date) return t;
  if (typeof t.toDate === 'function') return t.toDate();
  if (typeof t === 'number') return new Date(t);
  if (typeof t === 'string') return new Date(t);
  if (t.seconds != null) return new Date(t.seconds * 1000);
  return null;
}

const tf = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
const dtf = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

export const time = (t) => (toDate(t) ? tf.format(toDate(t)) : '-');
export const dateTime = (t) => (toDate(t) ? dtf.format(toDate(t)) : '-');

export function ago(t) {
  const d = toDate(t);
  if (!d) return '방금';
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 10) return '방금';
  if (s < 60) return `${s}초 전`;
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return dateTime(d);
}

export function countdown(ms) {
  if (ms <= 0) return '마감';
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export const MARKET_STATUS = {
  preparing: { label: '개장 준비', cls: 'muted' },
  open: { label: '거래 중', cls: 'up' },
  paused: { label: '일시 정지', cls: 'warn' },
  closed: { label: '폐장', cls: 'down' },
};
