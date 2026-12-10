import { esc } from '../utils/format.js';
import { icon, renderIcons } from './icons.js';

export function toast(message, type = 'info', ms = 3200) {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  const ic = { success: 'circle-check', error: 'circle-alert', info: 'info', warn: 'circle-alert' }[type] || 'info';
  el.innerHTML = `${icon(ic)}<span>${esc(message)}</span>`;
  root.appendChild(el);
  renderIcons();
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, ms);
}

export const toastError = (e) => toast(e?.message || String(e), 'error', 4500);

/** 모달 열기. render(body, close)로 내용을 채운다. */
export function openModal({ title, render, wide = false, onClose }) {
  const root = document.getElementById('modal-root');
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `
    <div class="modal ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close aria-label="닫기">${icon('x')}</button></div>
      <div class="modal-body"></div>
    </div>`;
  root.appendChild(wrap);
  document.body.classList.add('modal-open');
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    wrap.classList.remove('show');
    document.removeEventListener('keydown', onKey);
    setTimeout(() => { wrap.remove(); if (!root.children.length) document.body.classList.remove('modal-open'); }, 180);
    onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  wrap.querySelector('[data-close]').addEventListener('click', close);
  render(wrap.querySelector('.modal-body'), close);
  renderIcons();
  requestAnimationFrame(() => wrap.classList.add('show'));
  return close;
}

/** 확인 창. requireText를 주면 해당 문구를 입력해야 확인 버튼이 활성화된다. */
export function confirmDialog({ title, message, confirmText = '확인', danger = false, requireText = null }) {
  return new Promise((resolve) => {
    let result = false;
    openModal({
      title,
      onClose: () => resolve(result),
      render: (body, close) => {
        body.innerHTML = `
          <p class="confirm-msg">${message}</p>
          ${requireText ? `<label class="field"><span>계속하려면 <b>${esc(requireText)}</b> 를 입력하세요</span><input class="input" data-req autocomplete="off" /></label>` : ''}
          <div class="modal-actions">
            <button class="btn btn-ghost" data-cancel>취소</button>
            <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok ${requireText ? 'disabled' : ''}>${esc(confirmText)}</button>
          </div>`;
        const ok = body.querySelector('[data-ok]');
        body.querySelector('[data-req]')?.addEventListener('input', (e) => { ok.disabled = e.target.value.trim() !== requireText; });
        body.querySelector('[data-cancel]').onclick = close;
        ok.onclick = () => { result = requireText ? body.querySelector('[data-req]').value.trim() : true; close(); };
      },
    });
  });
}

/** 버튼 비동기 작업 중 로딩 표시 */
export async function withBusy(btn, fn) {
  if (!btn) return fn();
  const html = btn.innerHTML;
  btn.disabled = true;
  btn.classList.add('busy');
  try { return await fn(); } finally {
    btn.disabled = false;
    btn.classList.remove('busy');
    btn.innerHTML = html;
    renderIcons();
  }
}
