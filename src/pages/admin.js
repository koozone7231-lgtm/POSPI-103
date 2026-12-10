import { store, on } from '../services/realtime.js';
import { icon, renderIcons } from '../components/icons.js';
import { logo } from '../components/stock-card.js';
import { toast, toastError, withBusy, confirmDialog, openModal } from '../components/notification.js';
import { esc, money, num, price, dateTime, MARKET_STATUS } from '../utils/format.js';
import { withDefaults, METRIC_LABELS, METRICS } from '../utils/calculations.js';
import { parseCsv } from '../utils/validation.js';

const TABS = [
  { key: 'market', label: '시장 운영', icon: 'gavel' },
  { key: 'settings', label: '시장 설정', icon: 'settings' },
  { key: 'cards', label: '경영 카드', icon: 'layers' },
  { key: 'members', label: '학급·회원', icon: 'users' },
  { key: 'companies', label: '기업 관리', icon: 'building-2' },
  { key: 'logs', label: '관리자 로그', icon: 'history' },
];

const SETTING_FIELDS = [
  ['initialCash', '개인 초기 자금', 'number', 1],
  ['initialCompanyCapital', '기업 초기 운영 자금', 'number', 1],
  ['initialPrice', '초기 주가', 'number', 1, true],
  ['totalShares', '기업 발행 주식', 'number', 1, true],
  ['founderRatio', '창업자 지분 비율 (0.2 = 20%)', 'number', 0.01, true],
  ['dailyTradeLimit', '하루 거래 횟수', 'number', 1],
  ['maxTradeAmount', '1회 최대 거래 금액', 'number', 1000],
  ['feeRate', '거래 수수료 (0.01 = 1%)', 'number', 0.001],
  ['impactPer100k', '주가 변동 계수 (10만 원당)', 'number', 0.001],
  ['maxImpact', '1회 최대 주가 변동 (0.005 = 0.5%)', 'number', 0.001],
  ['dailyLimit', '일일 가격 변동 제한 (0.1 = ±10%)', 'number', 0.01],
  ['minPrice', '최저 주가', 'number', 1],
  ['scoreCoef', '기본 주가 계수 (0.005)', 'number', 0.001],
  ['maxCardUses', '같은 카드 최대 실행 횟수', 'number', 1],
  ['randomEnabled', '주가 무작위 변동 사용', 'checkbox'],
  ['randomMaxPct', '무작위 변동 최대 폭 (%, 1 = ±1%)', 'number', 0.1],
  ['randomIntervalMin', '무작위 변동 간격 (분, 5 이상)', 'number', 5],
  ['startDate', '시장 시작일', 'date'],
  ['endDate', '시장 종료일', 'date'],
  ['dayOpenTime', '운영일 시작 시각 (KST)', 'time'],
  ['voteCloseTime', '카드 투표 종료 시각 (KST)', 'time'],
  ['marketCloseTime', '마지막 날 폐장 시각 (KST)', 'time'],
];

export default {
  title: '관리자',
  mount(el) {
    let tab = sessionStorage.getItem('sx-admin-tab') || 'market';
    let classroomId = null;
    const api = (action, payload) => store.backend.admin(action, payload);
    const run = (btn, fn, ok) => withBusy(btn, async () => {
      try { const r = await fn(); if (ok) toast(typeof ok === 'function' ? ok(r) : ok, 'success'); return r; } catch (e) { toastError(e); return null; }
    });

    el.innerHTML = `
      <div class="tabs" id="a-tabs">${TABS.map((t) => `<button data-t="${t.key}" class="${t.key === tab ? 'active' : ''}">${icon(t.icon)}<span>${t.label}</span></button>`).join('')}</div>
      <div id="a-body"></div>`;
    const body = el.querySelector('#a-body');

    // ───── 시장 운영 ─────
    const market = () => {
      const s = withDefaults(store.settings);
      const st = MARKET_STATUS[s.status];
      const day = s.currentDay;
      body.innerHTML = `
        <section class="grid-2">
          <div class="card">
            <div class="card-head"><h3>${icon('gavel')} 시장 운영 제어</h3><span class="pill pill-${st.cls}"><span class="dot"></span>${st.label}</span></div>
            <dl class="kv">
              <dt>운영 기간</dt><dd>${s.startDate || '미설정'} ~ ${s.endDate || '미설정'}</dd>
              <dt>현재 운영일</dt><dd>${day ? `${day.dayNumber}일차 (${day.date})` : '없음'}</dd>
              <dt>오늘 투표</dt><dd>${!day ? '-' : day.voteProcessedAt ? '집계 완료' : day.voteClosedAt ? '마감 처리 중' : s.votingPaused ? '일시 정지' : `진행 중 (마감 ${s.voteCloseTime})`}</dd>
            </dl>
            <div class="btn-grid">
              <button class="btn btn-buy" data-status="open" ${s.status === 'open' ? 'disabled' : ''}>${icon('play')} ${s.status === 'paused' ? '시장 재개' : '시장 개장'}</button>
              <button class="btn btn-warn" data-status="paused" ${s.status !== 'open' ? 'disabled' : ''}>${icon('pause')} 일시 정지</button>
              <button class="btn btn-sell" data-status="closed" ${s.status === 'closed' || s.status === 'preparing' ? 'disabled' : ''}>${icon('square')} 시장 폐장</button>
              <button class="btn btn-ghost" data-vote-pause="${s.votingPaused ? '0' : '1'}">${icon(s.votingPaused ? 'play' : 'pause')} 경영 투표 ${s.votingPaused ? '재개' : '일시 정지'}</button>
            </div>
          </div>
          <div class="card">
            <div class="card-head"><h3>${icon('clock')} 자동 처리 / 수동 실행</h3></div>
            <p class="muted small">실제 서비스에서는 서버 스케줄러(Cloud Scheduler)가 5분마다 확인해 <b>${s.dayOpenTime}</b>에 운영일을 시작하고 <b>${s.voteCloseTime}</b>에 투표를 마감·실행합니다. 같은 날 작업은 중복 실행되지 않습니다. 스케줄러가 없는 개발 환경에서는 아래 버튼으로 수동 실행하세요(서버에서 관리자 권한을 다시 검사합니다).</p>
            <div class="btn-grid">
              <button class="btn btn-primary" data-run="open">${icon('calendar-days')} 오늘 운영일 시작</button>
              <button class="btn btn-ghost" data-run="next">${icon('rocket')} 다음 날 운영일 시작(테스트)</button>
              <button class="btn btn-primary" data-run="close">${icon('vote')} 투표 마감·경영 결과 처리</button>
            </div>
          </div>
        </section>
        <section class="grid-2">
          <div class="card">
            <div class="card-head"><h3>${icon('megaphone')} 관리자 공지</h3></div>
            <textarea class="input" id="a-notice" rows="3" maxlength="300" placeholder="모든 학생의 피드에 표시됩니다."></textarea>
            <button class="btn btn-primary mt" id="a-notice-btn">${icon('megaphone')} 공지 게시</button>
          </div>
          <div class="card danger-zone">
            <div class="card-head"><h3>${icon('rotate-ccw')} 시장 초기화</h3></div>
            <p class="muted small">모든 거래·주가 기록·보유 주식·투표·경영 활동을 삭제하고 학생 현금과 기업 상태를 초기값으로 되돌립니다. 학생 계정·학급·기업·창업팀 구성은 유지됩니다. 개장 중에는 실행할 수 없습니다.</p>
            <button class="btn btn-danger" id="a-reset" ${s.status === 'open' ? 'disabled' : ''}>${icon('rotate-ccw')} 시장 초기화</button>
          </div>
        </section>`;
      body.querySelectorAll('[data-status]').forEach((b) => b.onclick = async () => {
        const status = b.dataset.status;
        if (status === 'closed') {
          const ok = await confirmDialog({ title: '시장 폐장', message: '모든 매수·매도가 중단되고 최종 주가가 확정됩니다. 오늘 투표가 남아 있으면 먼저 처리됩니다. 계속할까요?', confirmText: '폐장', danger: true });
          if (!ok) return;
        }
        run(b, () => api('setMarketStatus', { status }), '시장 상태를 변경했습니다.');
      });
      body.querySelector('[data-vote-pause]').onclick = (e) => run(e.currentTarget, () => api('setVotingPaused', { paused: e.currentTarget.dataset.votePause === '1' }), '투표 상태를 변경했습니다.');
      body.querySelectorAll('[data-run]').forEach((b) => b.onclick = async () => {
        const k = b.dataset.run;
        if (k === 'open') run(b, () => api('runDailyOpen', {}), (r) => (r.created ? `${r.date} 운영일을 시작했습니다.` : `${r.date} 운영일은 이미 시작되어 있습니다(카드 ${r.offered}개 기업 추가 배정).`));
        else if (k === 'next') {
          const cur = store.settings?.currentDay?.date;
          if (!cur) { toast('먼저 오늘 운영일을 시작하세요.', 'warn'); return; }
          const d = new Date(`${cur}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1);
          const date = d.toISOString().slice(0, 10);
          const ok = await confirmDialog({ title: '다음 날 운영일 시작', message: `테스트용으로 <b>${date}</b> 운영일을 지금 시작합니다. 오늘 투표가 남아 있으면 먼저 집계됩니다.`, confirmText: '시작' });
          if (ok) run(b, () => api('runDailyOpen', { date }), `${date} 운영일을 시작했습니다.`);
        } else {
          const ok = await confirmDialog({ title: '투표 마감 처리', message: '오늘 투표를 지금 마감하고 기업별 선정 카드를 실행합니다. 이미 처리된 기업은 다시 실행되지 않습니다.', confirmText: '마감·실행' });
          if (ok) run(b, () => api('runVoteClose', {}), (r) => `투표를 마감했습니다. 경영 활동 ${r.executed}건 실행`);
        }
      });
      body.querySelector('#a-notice-btn').onclick = (e) => {
        const ta = body.querySelector('#a-notice');
        run(e.currentTarget, async () => { await api('postNotice', { message: ta.value }); ta.value = ''; }, '공지를 게시했습니다.');
      };
      body.querySelector('#a-reset').onclick = async (e) => {
        const text = await confirmDialog({ title: '시장 초기화', message: '<b class="down">되돌릴 수 없습니다.</b> 모든 거래 기록과 주가 기록이 삭제됩니다.', confirmText: '초기화', danger: true, requireText: '시장 초기화' });
        if (text) run(e.currentTarget, () => api('resetMarket', { confirm: text }), '시장을 초기화했습니다.');
      };
      renderIcons();
    };

    // ───── 시장 설정 ─────
    const settings = () => {
      const s = withDefaults(store.settings);
      const locked = s.status !== 'preparing';
      body.innerHTML = `
        <div class="card">
          <div class="card-head"><h3>${icon('settings')} 시장 설정</h3><span class="muted small">모든 시간은 Asia/Seoul 기준</span></div>
          ${locked ? `<div class="alert alert-info">${icon('info')}<div>시장이 개장된 이후에는 주식 구조(초기 주가·발행 주식·창업자 비율)를 바꿀 수 없습니다. 이미 등록된 기업에는 새 구조가 적용되지 않습니다.</div></div>` : ''}
          <form id="a-settings" class="settings-grid">
            ${SETTING_FIELDS.map(([k, label, type, step, structure]) => (type === 'checkbox' ? `
              <label class="field"><span>${label}</span>
                <span class="check input-like"><input type="checkbox" name="${k}" ${s[k] ? 'checked' : ''} /><span><b data-state-for="${k}">${s[k] ? '켜짐' : '꺼짐'}</b> — 개장 중에 정해진 간격마다 서버가 각 기업 주가를 ± 최대 폭 안에서 무작위로 바꿉니다(일일 ±한도·최저가 유지)</span></span>
              </label>` : `
              <label class="field"><span>${label}</span>
                <input class="input" name="${k}" type="${type}" ${step ? `step="${step}"` : ''} value="${esc(s[k] ?? '')}" ${structure && locked ? 'disabled' : ''} />
              </label>`)).join('')}
            <div class="form-actions"><button class="btn btn-primary" type="submit">${icon('check')} 설정 저장</button></div>
          </form>
        </div>`;
      body.querySelectorAll('#a-settings input[type=checkbox]').forEach((cb) => cb.addEventListener('change', () => {
        const label = body.querySelector(`[data-state-for="${cb.name}"]`);
        if (label) label.textContent = cb.checked ? '켜짐' : '꺼짐';
      }));
      body.querySelector('#a-settings').onsubmit = (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const patch = {};
        for (const [k, , type] of SETTING_FIELDS) {
          if (type === 'checkbox') { patch[k] = fd.has(k); continue; }
          if (!fd.has(k)) continue;
          const v = fd.get(k);
          patch[k] = type === 'number' ? Number(v) : (v || null);
        }
        run(e.submitter, () => api('updateSettings', { patch }), '설정을 저장했습니다.');
      };
      renderIcons();
    };

    // ───── 경영 카드 ─────
    const cards = () => {
      body.innerHTML = `
        <div class="card table-card">
          <div class="card-head"><h3>${icon('layers')} 경영 카드 비용·효과</h3><span class="muted small">변경 내용은 다음 카드 배정·실행부터 적용됩니다.</span></div>
          <div class="table-scroll"><table class="table"><thead><tr><th>카드</th><th>상승 지표</th><th class="r">비용</th><th class="r">효과</th><th>사용</th><th></th></tr></thead>
          <tbody>${store.cards.map((c) => `
            <tr data-card="${c.id}">
              <td><b>${icon(c.icon)} ${esc(c.name)}</b><br/><small class="muted">${esc(c.description)}</small></td>
              <td><select class="input input-sm" name="metric">${METRICS.map((m) => `<option value="${m}" ${m === c.metric ? 'selected' : ''}>${METRIC_LABELS[m]}</option>`).join('')}</select></td>
              <td class="r"><input class="input input-sm r" name="cost" type="number" step="1000" value="${c.cost}" /></td>
              <td class="r"><input class="input input-sm r" name="effect" type="number" min="1" max="100" value="${c.effect}" /></td>
              <td><label class="check"><input type="checkbox" name="isActive" ${c.isActive !== false ? 'checked' : ''} /><span>활성</span></label></td>
              <td class="r"><button class="btn btn-sm btn-primary" data-save>저장</button></td>
            </tr>`).join('')}</tbody></table></div>
        </div>`;
      body.querySelectorAll('[data-save]').forEach((b) => b.onclick = () => {
        const tr = b.closest('tr');
        const get = (n) => tr.querySelector(`[name=${n}]`);
        run(b, () => api('updateCard', { id: tr.dataset.card, cost: Number(get('cost').value), effect: Number(get('effect').value), metric: get('metric').value, isActive: get('isActive').checked }), '카드를 저장했습니다.');
      });
      renderIcons();
    };

    // ───── 학급·회원 ─────
    const members = async () => {
      body.innerHTML = '<div class="card"><p class="empty-sm">불러오는 중…</p></div>';
      const [classrooms, companies] = await Promise.all([store.backend.adminList('classrooms'), store.backend.adminList('companies')]);
      if (!classroomId || !classrooms.some((c) => c.id === classroomId)) classroomId = classrooms[0]?.id || null;
      const [profiles, adminInfo] = await Promise.all([
        classroomId ? store.backend.adminList('profiles', { classroomId }) : [],
        store.backend.adminList('admins'),
      ]);
      const me = store.user?.uid;
      const coName = Object.fromEntries(companies.map((c) => [c.id, `${c.name}`]));
      body.innerHTML = `
        <section class="grid-2">
          <div class="card">
            <div class="card-head"><h3>${icon('users')} 학급 및 초대 코드</h3></div>
            <div class="class-list">${classrooms.map((c) => `
              <div class="class-row ${c.id === classroomId ? 'active' : ''}" data-class="${c.id}">
                <div><b>${esc(c.name)}</b>${c.isDemo ? ' <span class="pill pill-muted">예시 데이터</span>' : ''}<br/><code class="invite ${c.isActive ? '' : 'off'}">${esc(c.inviteCode)}</code> <small class="muted">${c.isActive ? '사용 가능' : '비활성'}</small></div>
                <div class="row-actions">
                  ${store.profile?.classroomId === c.id ? `<span class="pill pill-accent">${icon('user')}내 학급</span>` : !store.profile?.classroomId ? `<button class="btn btn-sm btn-primary" data-join="${c.id}" data-name="${esc(c.name)}">${icon('user-plus')} 나도 참여</button>` : ''}
                  <button class="btn btn-sm btn-ghost" data-toggle="${c.id}" data-active="${c.isActive ? '0' : '1'}">${c.isActive ? '비활성화' : '활성화'}</button>
                  <button class="btn btn-sm btn-ghost" data-regen="${c.id}">${icon('refresh-cw')} 재발급</button>
                </div>
              </div>`).join('') || '<p class="empty-sm">학급이 없습니다.</p>'}</div>
            <form id="a-class" class="inline-form">
              <input class="input" name="name" placeholder="새 학급 이름 (예: 1학년 3반)" required />
              <label class="check"><input type="checkbox" name="isDemo" /><span>예시/테스트용</span></label>
              <button class="btn btn-primary" type="submit">${icon('plus')} 학급 생성</button>
            </form>
          </div>
          <div class="card">
            <div class="card-head"><h3>${icon('upload')} CSV로 학생·팀 가져오기</h3></div>
            <p class="muted small">헤더: <code>email,nickname,ticker,companyName,sector,description</code><br/>종목 코드(ticker)가 없는 기업은 '상장 대기'로 새로 만들어집니다. 학생이 해당 이메일로 가입하면 닉네임과 창업팀이 자동 배정되고, 이미 가입한 학생은 바로 배정됩니다.</p>
            <input type="file" accept=".csv,text/csv" id="a-csv-file" class="input" />
            <textarea class="input mt" id="a-csv" rows="5" placeholder="email,nickname,ticker,companyName,sector&#10;kim@school.kr,김하늘,NEDU,넥스트에듀,에듀테크"></textarea>
            <button class="btn btn-primary mt" id="a-csv-btn" ${classroomId ? '' : 'disabled'}>${icon('upload')} 선택한 학급으로 가져오기</button>
          </div>
        </section>
        <section class="card table-card">
          <div class="card-head"><h3>${icon('user')} 회원 목록 <small class="muted">${esc(classrooms.find((c) => c.id === classroomId)?.name || '')} · ${profiles.length}명</small></h3></div>
          <div class="table-scroll"><table class="table"><thead><tr><th>닉네임</th><th>이메일</th><th>역할</th><th>창업팀</th><th class="r">보유 현금</th><th class="r">실현 손익</th><th>상태</th><th></th></tr></thead>
          <tbody>${profiles.sort((a, b) => a.nickname.localeCompare(b.nickname, 'ko')).map((p) => `
            <tr>
              <td><b>${esc(p.nickname)}</b></td><td class="muted">${esc(p.email || '-')}</td><td>${p.role === 'admin' ? '관리자' : '학생'}</td>
              <td>${p.companyId ? esc(coName[p.companyId] || '-') : '<span class="muted">-</span>'}</td>
              <td class="r num">${money(p.cash)}</td><td class="r num">${money(p.realizedPnl || 0)}</td>
              <td>${p.suspended ? '<span class="pill pill-down">정지</span>' : '<span class="pill pill-up">정상</span>'}</td>
              <td class="r nowrap">${p.role === 'admin' ? '' : `<button class="btn btn-sm btn-ghost" data-grant="${p.id}" data-name="${esc(p.nickname)}">${icon('shield')} 관리자 지정</button> <button class="btn btn-sm ${p.suspended ? 'btn-ghost' : 'btn-sell'}" data-suspend="${p.id}" data-v="${p.suspended ? '0' : '1'}">${p.suspended ? '정지 해제' : '계정 정지'}</button>`}</td>
            </tr>`).join('') || '<tr><td colspan="8" class="empty-sm">가입한 학생이 없습니다.</td></tr>'}</tbody></table></div>
        </section>
        <section class="card">
          <div class="card-head"><h3>${icon('shield')} 관리자 <small class="muted">${adminInfo.admins.length}명${adminInfo.pending.length ? ` · 가입 대기 ${adminInfo.pending.length}명` : ''}</small></h3></div>
          <p class="muted small">관리자는 시장 운영·설정·회원 관리를 모두 할 수 있습니다. 아직 가입하지 않은 사람도 학교 이메일로 지정해 두면 처음 로그인할 때 관리자로 가입됩니다(초대 코드 불필요). 최초 관리자와 자기 자신은 해제할 수 없습니다.</p>
          <div class="admin-list">
            ${adminInfo.admins.map((a) => `
              <div class="admin-row">
                <span class="avatar sm">${esc((a.nickname || '?').slice(0, 1))}</span>
                <div><b>${esc(a.nickname)}</b>${a.id === me ? ' <span class="pill pill-accent">나</span>' : ''}<br/><small class="muted">${esc(a.email || '')}${a.classroomId ? ' · 학급 참여 중' : ''}</small></div>
                ${a.id === me ? '' : `<button class="btn btn-sm btn-danger" data-revoke="${a.id}" data-name="${esc(a.nickname)}">권한 해제</button>`}
              </div>`).join('')}
            ${adminInfo.pending.map((e) => `
              <div class="admin-row">
                <span class="avatar sm">${icon('mail')}</span>
                <div><b>${esc(e)}</b><br/><small class="muted">가입 대기(처음 로그인하면 관리자)</small></div>
                <button class="btn btn-sm btn-ghost" data-revoke-email="${esc(e)}">지정 취소</button>
              </div>`).join('')}
          </div>
          <form id="a-admin" class="inline-form mt">
            <input class="input" name="email" type="email" placeholder="관리자로 지정할 학교 이메일" required />
            <button class="btn btn-primary" type="submit">${icon('user-plus')} 관리자 추가</button>
          </form>
        </section>`;
      body.querySelectorAll('[data-class]').forEach((r) => r.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        classroomId = r.dataset.class; members();
      }));
      body.querySelectorAll('[data-grant]').forEach((b) => b.onclick = async () => {
        const ok = await confirmDialog({ title: '관리자 지정', message: `<b>${esc(b.dataset.name)}</b>님에게 관리자 권한을 줍니다. 시장 운영·설정·회원 관리를 모두 할 수 있게 됩니다. 계속할까요?`, confirmText: '지정' });
        if (ok) run(b, async () => { await api('setAdmin', { uid: b.dataset.grant, admin: true }); members(); }, '관리자로 지정했습니다. 해당 회원이 새로고침하면 적용됩니다.');
      });
      body.querySelectorAll('[data-revoke]').forEach((b) => b.onclick = async () => {
        const ok = await confirmDialog({ title: '관리자 권한 해제', message: `<b>${esc(b.dataset.name)}</b>님의 관리자 권한을 해제합니다.`, confirmText: '해제', danger: true });
        if (ok) run(b, async () => { await api('setAdmin', { uid: b.dataset.revoke, admin: false }); members(); }, '관리자 권한을 해제했습니다.');
      });
      body.querySelectorAll('[data-revoke-email]').forEach((b) => b.onclick = () => run(b, async () => { await api('setAdmin', { email: b.dataset.revokeEmail, admin: false }); members(); }, '관리자 지정을 취소했습니다.'));
      body.querySelector('#a-admin').onsubmit = (e) => {
        e.preventDefault();
        const email = new FormData(e.target).get('email');
        run(e.submitter, async () => { const r = await api('setAdmin', { email, admin: true }); members(); return r; }, (r) => (r.pending ? `${r.email}을(를) 관리자로 지정했습니다. 처음 로그인하면 관리자로 가입됩니다.` : '관리자로 지정했습니다. 해당 회원이 새로고침하면 적용됩니다.'));
      };
      body.querySelectorAll('[data-join]').forEach((b) => b.onclick = async () => {
        const ok = await confirmDialog({
          title: '학급 참여',
          message: `'${esc(b.dataset.name)}' 학급에 참여자로 등록합니다. 초기 자금을 받아 학생처럼 거래하고 순위에 표시되며, 창업팀에도 들어갈 수 있습니다. 관리자 권한은 그대로 유지됩니다. 한 번 참여하면 다른 학급으로 옮길 수 없습니다.`,
          confirmText: '참여하기',
        });
        if (!ok) return;
        run(b, async () => {
          await api('joinClassroom', { classroomId: b.dataset.join });
          setTimeout(() => location.reload(), 900); // 학급 권한이 담긴 로그인 정보를 새로 받기 위해 새로고침
        }, '학급에 참여했습니다. 화면을 새로 불러옵니다.');
      });
      body.querySelectorAll('[data-toggle]').forEach((b) => b.onclick = () => run(b, async () => { await api('setInviteActive', { classroomId: b.dataset.toggle, active: b.dataset.active === '1' }); members(); }, '초대 코드 상태를 변경했습니다.'));
      body.querySelectorAll('[data-regen]').forEach((b) => b.onclick = () => run(b, async () => { const r = await api('regenerateInvite', { classroomId: b.dataset.regen }); members(); return r; }, (r) => `새 초대 코드: ${r.inviteCode}`));
      body.querySelector('#a-class').onsubmit = (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        run(e.submitter, async () => { const r = await api('createClassroom', { name: fd.get('name'), isDemo: !!fd.get('isDemo') }); classroomId = r.id; members(); return r; }, (r) => `학급을 만들었습니다. 초대 코드: ${r.inviteCode}`);
      };
      body.querySelector('#a-csv-file').onchange = async (e) => {
        const f = e.target.files[0];
        if (f) body.querySelector('#a-csv').value = await f.text();
      };
      body.querySelector('#a-csv-btn').onclick = (e) => {
        const rows = parseCsv(body.querySelector('#a-csv').value);
        if (!rows.length) { toast('CSV 내용이 없습니다(첫 줄은 헤더).', 'warn'); return; }
        run(e.currentTarget, async () => { const r = await api('importRoster', { classroomId, rows }); members(); return r; },
          (r) => `가져오기 완료: 명단 ${r.rosterCount}명, 새 기업 ${r.createdCompanies}개${r.errors?.length ? ` (오류 ${r.errors.length}건: ${r.errors[0]})` : ''}`);
      };
      body.querySelectorAll('[data-suspend]').forEach((b) => b.onclick = async () => {
        const suspend = b.dataset.v === '1';
        if (suspend && !(await confirmDialog({ title: '계정 정지', message: '정지된 학생은 로그인과 거래를 할 수 없습니다. 계속할까요?', confirmText: '정지', danger: true }))) return;
        run(b, async () => { await api('suspendUser', { uid: b.dataset.suspend, suspended: suspend }); members(); }, '계정 상태를 변경했습니다.');
      });
      renderIcons();
    };

    // ───── 기업 관리 ─────
    const companies = async () => {
      body.innerHTML = '<div class="card"><p class="empty-sm">불러오는 중…</p></div>';
      const [list, classrooms] = await Promise.all([store.backend.adminList('companies'), store.backend.adminList('classrooms')]);
      const clsName = Object.fromEntries(classrooms.map((c) => [c.id, c.name]));
      const STATUS = { pending: ['상장 대기', 'warn'], approved: ['거래 중', 'up'], halted: ['거래 정지', 'down'] };
      body.innerHTML = `
        <div class="toolbar"><button class="btn btn-primary" id="a-new-co">${icon('plus')} 기업 등록</button><span class="muted small">등록 후 '승인'해야 학생에게 공개되고 거래가 가능합니다.</span></div>
        <div class="card table-card"><div class="table-scroll"><table class="table">
          <thead><tr><th>기업</th><th>학급</th><th>창업자</th><th class="r">주가</th><th class="r">운영 자금</th><th class="r">종합 점수</th><th>지표</th><th>상태</th><th></th></tr></thead>
          <tbody>${list.map((c) => `
            <tr>
              <td><div class="cell-company">${logo(c, 'sm')}<div><b>${esc(c.name)}</b><small>${esc(c.ticker)} · ${esc(c.sector || '')}</small></div></div></td>
              <td class="muted">${esc(clsName[c.classroomId] || '-')}</td>
              <td>${(c.founders || []).map((f) => esc(f.nickname)).join(', ') || '<span class="muted">없음</span>'}</td>
              <td class="r num">${price(c.currentPrice)}</td><td class="r num">${money(c.capital)}</td><td class="r num">${Number(c.compositeScore).toFixed(1)}</td>
              <td class="small muted">${METRICS.map((m) => `${METRIC_LABELS[m].slice(0, 2)} ${c.metrics?.[m] ?? 50}`).join(' · ')}</td>
              <td><span class="pill pill-${STATUS[c.status][1]}">${STATUS[c.status][0]}</span></td>
              <td class="r nowrap">
                <button class="btn btn-sm btn-ghost" data-edit="${c.id}">${icon('pencil')}</button>
                <button class="btn btn-sm btn-ghost" data-founders="${c.id}">${icon('users')}</button>
                ${c.status === 'pending' ? `<button class="btn btn-sm btn-buy" data-st="${c.id}" data-v="approved">승인</button>`
                  : c.status === 'approved' ? `<button class="btn btn-sm btn-sell" data-st="${c.id}" data-v="halted">거래 정지</button>`
                    : `<button class="btn btn-sm btn-buy" data-st="${c.id}" data-v="approved">거래 재개</button>`}
              </td>
            </tr>`).join('') || '<tr><td colspan="9" class="empty-sm">등록된 기업이 없습니다.</td></tr>'}</tbody></table></div></div>`;
      body.querySelector('#a-new-co').onclick = () => companyForm(null, classrooms);
      body.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => companyForm(list.find((c) => c.id === b.dataset.edit), classrooms));
      body.querySelectorAll('[data-founders]').forEach((b) => b.onclick = () => founderForm(list.find((c) => c.id === b.dataset.founders)));
      body.querySelectorAll('[data-st]').forEach((b) => b.onclick = () => run(b, async () => { await api('setCompanyStatus', { companyId: b.dataset.st, status: b.dataset.v }); companies(); }, '기업 상태를 변경했습니다.'));
      renderIcons();
    };

    const companyForm = (c, classrooms) => openModal({
      title: c ? '기업 정보 수정' : '기업 등록',
      render: (mb, close) => {
        mb.innerHTML = `
          <form class="form-grid" id="co-form">
            ${c ? '' : `<label class="field"><span>학급</span><select class="input" name="classroomId">${classrooms.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label>`}
            <label class="field"><span>기업명</span><input class="input" name="name" maxlength="40" required value="${esc(c?.name || '')}" /></label>
            <label class="field"><span>종목 코드 (영문 대문자·숫자 2~8자)</span><input class="input upper" name="ticker" maxlength="8" required value="${esc(c?.ticker || '')}" /></label>
            <label class="field"><span>사업 분야</span><input class="input" name="sector" maxlength="40" value="${esc(c?.sector || '')}" /></label>
            <label class="field"><span>로고 이미지 URL (선택)</span><input class="input" name="logoUrl" type="url" value="${esc(c?.logoUrl || '')}" /></label>
            <label class="field"><span>기업 초기 자금</span><input class="input" name="initialCapital" type="number" step="1000" value="${c?.initialCapital ?? withDefaults(store.settings).initialCompanyCapital}" ${c && store.settings?.status !== 'preparing' ? 'disabled' : ''} /></label>
            <label class="field span-2"><span>기업 소개</span><textarea class="input" name="description" rows="3" maxlength="1000">${esc(c?.description || '')}</textarea></label>
            <div class="modal-actions span-2"><button type="button" class="btn btn-ghost" data-x>취소</button><button class="btn btn-primary" type="submit">${c ? '저장' : '등록'}</button></div>
          </form>`;
        mb.querySelector('[data-x]').onclick = close;
        mb.querySelector('#co-form').onsubmit = (e) => {
          e.preventDefault();
          const fd = Object.fromEntries(new FormData(e.target));
          if (fd.initialCapital !== undefined) fd.initialCapital = Number(fd.initialCapital);
          fd.ticker = String(fd.ticker).toUpperCase();
          run(e.submitter, async () => { await api('upsertCompany', { company: { ...fd, id: c?.id } }); close(); companies(); }, c ? '기업 정보를 저장했습니다.' : '기업을 등록했습니다. 승인 후 공개됩니다.');
        };
      },
    });

    const founderForm = async (c) => {
      const profiles = await store.backend.adminList('profiles', { classroomId: c.classroomId });
      const students = profiles; // 학급 참여자 전원(학급에 참여한 관리자 포함)
      openModal({
        title: `${c.name} 창업자 관리`,
        render: (mb, close) => {
          mb.innerHTML = `
            <p class="muted small">창업자 지분 ${num(c.founderShares)}주를 선택한 팀원에게 균등 분배합니다(4명: 5,000주, 5명: 4,000주). 다른 기업의 창업자이거나 이 기업 주식을 이미 투자자로 보유한 학생은 지정할 수 없습니다.</p>
            <div class="check-list">${students.map((p) => {
              const other = p.companyId && p.companyId !== c.id;
              return `<label class="check ${other ? 'disabled' : ''}"><input type="checkbox" value="${p.id}" ${c.founderUids?.includes(p.id) ? 'checked' : ''} ${other ? 'disabled' : ''} /><span>${esc(p.nickname)} <small class="muted">${esc(p.email || '')}${other ? ' · 다른 기업 창업자' : ''}</small></span></label>`;
            }).join('') || '<p class="empty-sm">이 학급에 가입한 학생이 없습니다.</p>'}</div>
            <div class="modal-actions"><button class="btn btn-ghost" data-x>취소</button><button class="btn btn-primary" data-ok>저장</button></div>`;
          mb.querySelector('[data-x]').onclick = close;
          mb.querySelector('[data-ok]').onclick = (e) => {
            const uids = [...mb.querySelectorAll('input:checked')].map((i) => i.value);
            run(e.currentTarget, async () => { await api('setFounders', { companyId: c.id, uids }); close(); companies(); }, '창업자 구성을 저장했습니다.');
          };
        },
      });
    };

    // ───── 로그 ─────
    const logs = async () => {
      const list = await store.backend.adminList('logs');
      body.innerHTML = `
        <div class="card table-card"><div class="card-head"><h3>${icon('history')} 관리자 작업 기록 (최근 100건)</h3></div>
        <div class="table-scroll"><table class="table"><thead><tr><th>시각</th><th>작업</th><th>수행자</th><th>내용</th></tr></thead>
        <tbody>${list.map((l) => `<tr><td class="nowrap">${dateTime(l.createdAt)}</td><td><code>${esc(l.action)}</code></td><td class="muted">${esc(l.adminId === 'system' ? '스케줄러' : l.adminId)}</td><td class="small muted mono">${esc(JSON.stringify(l.payload || {})).slice(0, 200)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty-sm">기록이 없습니다.</td></tr>'}</tbody></table></div></div>`;
    };

    const VIEWS = { market, settings, cards, members, companies, logs };
    const show = () => { VIEWS[tab](); };
    el.querySelector('#a-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-t]');
      if (!b) return;
      tab = b.dataset.t;
      sessionStorage.setItem('sx-admin-tab', tab);
      el.querySelectorAll('#a-tabs button').forEach((x) => x.classList.toggle('active', x === b));
      show();
    });
    show();
    const offs = [
      on('settings', () => { if (tab === 'market') market(); }),
      on('cards', () => { if (tab === 'cards') cards(); }),
    ];
    return () => offs.forEach((f) => f());
  },
};
