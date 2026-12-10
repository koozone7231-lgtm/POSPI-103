import { icon, renderIcons } from '../components/icons.js';
import { toast, toastError, withBusy } from '../components/notification.js';
import { esc } from '../utils/format.js';
import { validateNickname, validateInvite } from '../utils/validation.js';
import { MODE, APP, allowedEmailDomain } from '../config.js';
import { themeToggle } from '../utils/theme.js';

const REMEMBER_KEY = 'sx-remember';
const rememberDefault = () => localStorage.getItem(REMEMBER_KEY) !== 'false';

const googleSvg = `<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 38.2 44 33 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;

function hero() {
  return `
    <section class="auth-hero">
      <div class="brand"><span class="brand-mark">${icon('chart-line')}</span><span class="brand-text">${APP.subtitle}</span></div>
      <h1 class="hero-title">${APP.name}</h1>
      <p class="hero-slogan">${APP.slogan}</p>
      <p>우리 반 스타트업에 투자하고, 내 회사를 키우고, 시장을 움직여 보세요. 7일 동안 운영되는 실시간 모의 주식시장입니다.</p>
      <ul class="hero-points">
        <li>${icon('candlestick-chart')}<span><b>실시간 거래</b> 친구들의 매수·매도가 즉시 주가에 반영됩니다</span></li>
        <li>${icon('briefcase-business')}<span><b>경영 카드</b> 매일 배정되는 카드 3장 중 하나를 팀이 투표로 선택합니다</span></li>
        <li>${icon('trophy')}<span><b>순위 경쟁</b> 총자산과 수익률로 최고의 투자자를 가립니다</span></li>
      </ul>
      <div class="hero-ticker" aria-hidden="true">
        <span>NEDU <em class="up">▲ 2.4%</em></span><span>GRLP <em class="down">▼ 0.8%</em></span><span>FDBG <em class="up">▲ 1.1%</em></span><span>MDON <em class="up">▲ 3.0%</em></span>
      </div>
    </section>`;
}

function demoAccounts(backend) {
  if (MODE !== 'demo' || !backend.listDemoAccounts) return '';
  const list = backend.listDemoAccounts();
  return `
    <div class="demo-accounts">
      <div class="demo-accounts-head">${icon('database')}<b>데모 계정으로 바로 체험</b><small>새 학생 초대 코드 DEMO2026</small></div>
      <div class="demo-account-list">
        ${list.map((a) => `
          <button class="demo-account" data-demo="${esc(a.email)}">
            <span class="avatar sm">${esc(a.nickname.slice(0, 1))}</span>
            <span><b>${esc(a.nickname)}</b><small>${a.role === 'admin' ? '관리자' : a.company ? `${esc(a.company)} 창업자` : '투자자'}</small></span>
          </button>`).join('')}
      </div>
      <button class="btn btn-ghost btn-sm" data-reset-demo>${icon('rotate-ccw')} 데모 데이터 초기화</button>
    </div>`;
}

export function renderLogin(root, { backend, complete = false, user = null, onDone }) {
  const draw = () => {
    root.innerHTML = `
      <div class="auth-page">
        ${hero()}
        <section class="auth-panel">
          <div class="auth-tools">${themeToggle(true)}</div>
          ${MODE === 'demo' ? `<div class="alert alert-info">${icon('info')}<div><b>로컬 데모 모드</b><br/>Firebase 설정이 없어 이 브라우저 안에서만 동작합니다. 다른 사용자와의 실시간 거래는 불가능하며, Google 로그인은 가상 계정으로 흉내 냅니다.</div></div>` : ''}
          ${complete ? completeForm(user) : `
            <div class="auth-welcome">
              <h2>시작하기</h2>
              <p class="muted">학교 Google 계정(<b>@${allowedEmailDomain || 'gclass.ice.go.kr'}</b>)으로 로그인하세요. 처음이라면 닉네임과 학급 초대 코드를 한 번만 입력하면 됩니다.</p>
            </div>
            <button class="btn btn-google w-full" data-google>${googleSvg}<span>Google 계정으로 로그인</span></button>
            <div class="form-row">${rememberBox()}</div>
            <p class="muted small">체크를 해제하면 브라우저 탭을 닫을 때 자동으로 로그아웃됩니다. 공용 컴퓨터에서는 해제하세요.</p>
            ${demoAccounts(backend)}`}
        </section>
      </div>`;
    renderIcons();
    bind();
  };

  const rememberBox = () => `
    <label class="check"><input type="checkbox" name="remember" ${rememberDefault() ? 'checked' : ''} /><span>로그인 상태 유지</span></label>`;

  const completeForm = (u) => `
    <div class="auth-complete">
      <h2>${icon('sparkles')} 가입을 마무리하세요</h2>
      <p class="muted">${esc(u?.email || '')} 계정으로 로그인했습니다. 닉네임과 선생님께 받은 학급 초대 코드를 입력하면 초기 자금 100,000원을 받고 바로 시작할 수 있어요.</p>
      <form class="auth-form" data-form="complete" novalidate>
        <label class="field"><span>닉네임 <small>(순위표에 공개)</small></span><div class="input-ico">${icon('user')}<input class="input" name="nickname" maxlength="20" value="${esc(u?.displayName || '')}" required /></div></label>
        <label class="field"><span>학급 초대 코드</span><div class="input-ico">${icon('key-round')}<input class="input upper" name="inviteCode" autocomplete="off" placeholder="선생님(관리자) 계정은 비워 두세요" /></div></label>
        <p class="form-error" data-error></p>
        <button class="btn btn-primary btn-lg w-full" type="submit">${icon('rocket')} 시작하기</button>
        <button class="btn btn-ghost w-full" type="button" data-cancel>다른 Google 계정으로 로그인</button>
        <p class="muted small">이메일은 다른 학생에게 공개되지 않습니다. 닉네임·총자산·수익률·순위만 공개됩니다.</p>
      </form>
    </div>`;

  const bind = () => {
    root.querySelector('[data-cancel]')?.addEventListener('click', () => backend.signOut());

    const form = root.querySelector('[data-form="complete"]');
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(form));
      const errEl = form.querySelector('[data-error]');
      const first = [validateNickname(fd.nickname), String(fd.inviteCode || '').trim() ? validateInvite(fd.inviteCode) : null].find(Boolean);
      if (first) { errEl.textContent = first; return; }
      errEl.textContent = '';
      await withBusy(form.querySelector('[type=submit]'), async () => {
        try {
          await backend.completeProfile({ nickname: fd.nickname.trim(), inviteCode: fd.inviteCode.trim().toUpperCase() });
          toast('가입을 환영합니다! 초기 자금 100,000원이 지급되었습니다.', 'success');
          onDone();
        } catch (err) {
          errEl.textContent = err.message;
        }
      });
    });

    root.querySelector('[data-google]')?.addEventListener('click', async (e) => {
      const remember = !!root.querySelector('[name=remember]')?.checked;
      localStorage.setItem(REMEMBER_KEY, String(remember));
      await withBusy(e.currentTarget, async () => {
        try { await backend.signInGoogle(remember); } catch (err) { toastError(err); }
      });
    });

    root.querySelectorAll('[data-demo]').forEach((b) => {
      b.onclick = async () => {
        const remember = root.querySelector('[name=remember]')?.checked ?? rememberDefault();
        try { await backend.signInDemo(b.dataset.demo, remember); } catch (err) { toastError(err); }
      };
    });
    root.querySelector('[data-reset-demo]')?.addEventListener('click', async () => {
      await backend.resetDemo();
      toast('데모 데이터를 새로 만들었습니다.', 'success');
      draw();
    });
  };

  draw();
}
