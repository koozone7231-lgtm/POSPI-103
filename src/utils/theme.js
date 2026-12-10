/**
 * 화면 테마: 라이트(화이트, 기본) / 다크(블랙)
 * 선택은 이 기기 브라우저(localStorage 'sx-theme')에 저장된다. 첫 화면 깜빡임을 막기 위해 index.html 에서도 먼저 적용한다.
 */
import { icon, renderIcons } from '../components/icons.js';

const KEY = 'sx-theme';
const META = { light: '#ffffff', dark: '#0b1220' };

export function getTheme() {
  try { return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
}

export function applyTheme(theme) {
  const t = theme === 'dark' ? 'dark' : 'light';
  if (t === 'dark') document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', META[t]);
  return t;
}

export function setTheme(theme) {
  const t = applyTheme(theme);
  try { localStorage.setItem(KEY, t); } catch { /* 저장 불가(사생활 보호 모드) */ }
  document.querySelectorAll('[data-theme-toggle]').forEach((b) => { b.outerHTML = themeToggle(b.classList.contains('with-label')); });
  renderIcons();
  window.dispatchEvent(new CustomEvent('sx-theme', { detail: t }));
}

/** 테마 전환 버튼 HTML. 클릭 처리는 initTheme() 의 문서 전체 리스너가 맡는다 */
export function themeToggle(withLabel = false) {
  const dark = getTheme() === 'dark';
  const label = dark ? '라이트 모드로 전환' : '다크 모드로 전환';
  return `<button type="button" class="${withLabel ? 'btn btn-ghost btn-sm with-label' : 'icon-btn'} theme-toggle" data-theme-toggle aria-label="${label}" title="${label}">${icon(dark ? 'sun' : 'moon')}${withLabel ? `<span>${dark ? '라이트 모드' : '다크 모드'}</span>` : ''}</button>`;
}

export function initTheme() {
  applyTheme(getTheme());
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-theme-toggle]')) setTheme(getTheme() === 'dark' ? 'light' : 'dark');
  });
}
