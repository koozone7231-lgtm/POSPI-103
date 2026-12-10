import { store, on, myCompany, companyById, isAdmin } from '../services/realtime.js';
import { icon, renderIcons } from '../components/icons.js';
import { logo } from '../components/stock-card.js';
import { managementCard } from '../components/management-card.js';
import { votePanel } from '../components/vote-panel.js';
import { toast, toastError, withBusy } from '../components/notification.js';
import { esc, money, countdown, price } from '../utils/format.js';
import { kstDate, withDefaults } from '../utils/calculations.js';
import { metricBars, actionItem } from './company.js';

export default {
  title: '기업 경영 센터',
  mount(el) {
    let companyId = myCompany()?.id || null;
    let offer = null;
    let myVote = null;
    let selected = null;
    let unOffer = null;
    let offerKey = '';
    let tickTimer = null;

    const watchOffer = () => {
      const day = store.settings?.currentDay;
      const key = `${companyId}|${day?.id}`;
      if (key === offerKey) return;
      offerKey = key;
      unOffer?.();
      offer = null; myVote = null; selected = null;
      if (!companyId || !day) { draw(); return; }
      unOffer = store.backend.watchOffer(companyId, day.id, (o, v) => {
        offer = o; myVote = v;
        if (!selected) selected = v;
        draw();
      });
    };

    const draw = () => {
      if (!companyId && isAdmin() && store.companies.length) companyId = store.companies[0].id;
      const c = companyId ? companyById(companyId) : null;
      if (!c) {
        el.innerHTML = `
          <div class="empty">${icon('briefcase-business')}
            <h3>창업자 전용 페이지입니다</h3>
            <p>기업 경영 센터는 공동 창업자만 사용할 수 있습니다. 창업팀 등록은 관리자(선생님)에게 문의하세요.</p>
            <a class="btn btn-primary" href="#/exchange">거래소에서 투자하기</a>
          </div>`;
        renderIcons();
        return;
      }
      const s = withDefaults(store.settings);
      const day = s.currentDay;
      const closeAt = day ? kstDate(day.date, s.voteCloseTime) : null;
      const closed = !day || !!day.voteClosedAt || !!day.voteProcessedAt || (closeAt && Date.now() >= closeAt.getTime());
      const founder = c.founderUids?.includes(store.user.uid);
      const canVote = founder && !closed && !s.votingPaused && s.status !== 'closed' && s.status !== 'preparing';
      const byId = Object.fromEntries(store.cards.map((x) => [x.id, x]));
      const offerCards = (offer?.cards || []).map((cid) => byId[cid]).filter(Boolean);
      const tally = offer?.tally || {};
      const total = Object.values(tally).reduce((a, b) => a + b, 0);

      el.innerHTML = `
        ${isAdmin() ? `<div class="toolbar"><label class="select-wrap">${icon('building-2')}<select class="input" id="m-company">${store.companies.map((x) => `<option value="${x.id}" ${x.id === companyId ? 'selected' : ''}>${esc(x.name)} (${esc(x.ticker)})</option>`).join('')}</select></label><span class="muted small">관리자 보기 — 투표는 창업자만 할 수 있습니다.</span></div>` : ''}
        <section class="m-hero card">
          <div class="co-id">${logo(c, 'lg')}<div><h2>${esc(c.name)} <small>${esc(c.ticker)}</small></h2><p class="muted">공동 창업자 ${(c.founders || []).map((f) => esc(f.nickname)).join(' · ')}</p></div></div>
          <div class="m-kpis">
            <div class="stat"><small>${icon('coins')} 기업 운영 자금</small><b>${money(c.capital)}</b><span class="muted">초기 ${money(c.initialCapital)}</span></div>
            <div class="stat"><small>${icon('gauge')} 종합 점수</small><b>${Number(c.compositeScore).toFixed(1)}</b><span class="muted">6개 지표 평균</span></div>
            <div class="stat"><small>${icon('chart-line')} 현재 주가</small><b>${price(c.currentPrice)}</b><span class="muted">경영 성과가 주가에 반영</span></div>
            <div class="stat"><small>${icon('clock')} 남은 투표 시간</small><b id="m-countdown">${closed ? '마감' : countdown(closeAt - Date.now())}</b><span class="muted">${day ? `${day.dayNumber}일차 · 마감 ${s.voteCloseTime}` : '운영일 대기 중'}</span></div>
          </div>
        </section>

        <section class="card">
          <div class="card-head">
            <h3>${icon('layers')} 오늘의 경영 카드</h3>
            <span class="muted small">서버가 매일 무작위로 배정 · 같은 카드는 최대 ${s.maxCardUses}회 실행</span>
          </div>
          ${!day ? '<p class="empty-sm">운영일이 시작되면 카드 3장이 배정됩니다.</p>'
            : !offer ? '<p class="empty-sm">오늘의 카드를 불러오는 중이거나 아직 배정되지 않았습니다.</p>'
              : !offerCards.length ? '<p class="empty-sm">오늘 선택 가능한 카드가 없습니다. (사용 횟수 소진 또는 운영 자금 부족)</p>'
                : `<div class="mcard-grid">${offerCards.map((card) => managementCard(card, {
                  capital: c.capital, votes: tally[card.id] || 0, totalVotes: total, selected: selected === card.id && !offer.status,
                  myVote: myVote === card.id, winner: offer.finalCardId === card.id, disabled: !canVote,
                  uses: c.cardUses?.[card.id] || 0, maxUses: s.maxCardUses,
                })).join('')}</div>
                ${founder ? `<div class="vote-actions">
                  <p class="muted small">${canVote ? (myVote ? `현재 <b>${esc(byId[myVote]?.name)}</b>에 투표했습니다. 마감 전까지 바꿀 수 있습니다.` : '카드를 선택한 뒤 투표하기를 누르세요.') : s.votingPaused ? '관리자가 투표를 일시 정지했습니다.' : '투표가 마감되었습니다.'}</p>
                  <button class="btn btn-primary btn-lg" id="m-vote" ${canVote && selected && selected !== myVote ? '' : 'disabled'}>${icon('vote')} ${myVote ? '투표 변경하기' : '투표하기'}</button>
                </div>` : ''}`}
        </section>

        <section class="grid-2">
          ${offer ? votePanel({ offer, cards: store.cards, founders: c.founders || [], myVote, closeAt, closed, paused: s.votingPaused }) : '<div class="card"><p class="empty-sm">투표 정보가 없습니다.</p></div>'}
          <div class="card"><div class="card-head"><h3>${icon('gauge')} 6가지 평가 지표</h3></div>${metricBars(c.metrics)}</div>
        </section>
        <section class="card"><div class="card-head"><h3>${icon('history')} 이전 경영 활동 내역</h3></div><div id="m-history" class="action-list"><p class="empty-sm">불러오는 중…</p></div></section>`;
      renderIcons();
      bind(c);
      loadHistory();
    };

    const loadHistory = async () => {
      const list = await store.backend.getActions({ companyId, limit: 14 }).catch(() => []);
      const h = el.querySelector('#m-history');
      if (h) { h.innerHTML = list.map((a) => actionItem(a, store.cards)).join('') || '<p class="empty-sm">아직 실행된 경영 활동이 없습니다.</p>'; renderIcons(); }
    };

    const bind = (c) => {
      el.querySelector('#m-company')?.addEventListener('change', (e) => { companyId = e.target.value; offerKey = ''; watchOffer(); draw(); });
      el.querySelectorAll('.mcard[data-card]').forEach((b) => {
        b.onclick = () => { selected = b.dataset.card; draw(); };
      });
      el.querySelector('#m-vote')?.addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
        try {
          const r = await store.backend.castVote(c.id, selected);
          toast(r.changed ? '투표를 변경했습니다.' : '투표했습니다.', 'success');
        } catch (err) { toastError(err); }
      }));
    };

    tickTimer = setInterval(() => {
      const cd = el.querySelector('#m-countdown');
      const s = store.settings;
      const day = s?.currentDay;
      if (!cd || !day || day.voteClosedAt || day.voteProcessedAt) return;
      const ms = kstDate(day.date, withDefaults(s).voteCloseTime) - Date.now();
      cd.textContent = countdown(ms);
      const vc = el.querySelector('#vote-countdown');
      if (vc) vc.textContent = countdown(ms);
      if (ms <= 0) draw();
    }, 1000);

    watchOffer();
    draw();
    const offs = [
      on('settings', () => { watchOffer(); draw(); }),
      on('companies', () => { if (!companyId && myCompany()) { companyId = myCompany().id; offerKey = ''; watchOffer(); } draw(); }),
      on('cards', draw),
      on('resync', () => { offerKey = ''; watchOffer(); }),
    ];
    return () => { offs.forEach((f) => f()); unOffer?.(); clearInterval(tickTimer); };
  },
};
