export function validateEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v).trim()) ? null : '올바른 이메일 주소를 입력하세요.';
}
export function validatePassword(v) {
  return String(v).length >= 6 ? null : '비밀번호는 6자 이상이어야 합니다.';
}
export function validateNickname(v) {
  const s = String(v).trim();
  if (s.length < 1 || s.length > 20) return '닉네임은 1~20자로 입력하세요.';
  return null;
}
export function validateInvite(v) {
  return /^[A-Za-z0-9-]{4,32}$/.test(String(v).trim()) ? null : '학급 초대 코드를 확인하세요.';
}
export function validateQuantity(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) return '수량은 1주 이상의 정수로 입력하세요.';
  return null;
}

/** 간단한 CSV 파서(따옴표 지원). 첫 줄은 헤더 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const clean = rows.filter((r) => r.some((c) => c.trim() !== ''));
  if (clean.length < 2) return [];
  const header = clean[0].map((h) => h.trim());
  return clean.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])));
}
