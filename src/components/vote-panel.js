import { icon } from './icons.js';
import { esc, countdown } from '../utils/format.js';

const STATUS_TEXT = {
  executed: '선정된 카드가 실행되었습니다.',
  skipped_tie: '득표수와 비용이 같은 카드가 동률이라 오늘은 경영 활동을 실행하지 않았습니다.',
  skipped_no_votes: '투표가 없어 오늘은 경영 활동을 실행하지 않았습니다.',
  skipped_funds: '운영 자금이 부족해 선정된 카드를 실행하지 못했습니다.',
  skipped_no_offers: '선택 가능한 카드가 없었습니다.',
};

export function votePanel({ offer, cards, founders, myVote, closeAt, closed, paused }) {
  const byId = Object.fromEntries(cards.map((c) => [c.id, c]));
  const tally = offer?.tally || {};
  const total = Object.values(tally).reduce((s, n) => s + n, 0);
  const remain = closeAt ? closeAt.getTime() - Date.now() : 0;
  return `
    <div class="vote-panel card">
      <div class="card-head">
        <h3>${icon('vote')} 창업자 투표 현황</h3>
        <span class="pill ${closed ? 'pill-down' : paused ? 'pill-warn' : 'pill-up'}">${closed ? '마감' : paused ? '일시 정지' : '투표 중'}</span>
      </div>
      <div class="vote-timer">
        <small>${closed ? '투표가 마감되었습니다' : '남은 투표 시간'}</small>
        <b id="vote-countdown" data-close="${closeAt ? closeAt.getTime() : ''}">${closed ? '00:00:00' : countdown(remain)}</b>
      </div>
      <ul class="vote-list">
        ${(offer?.cards || []).map((id) => `
          <li class="${offer.finalCardId === id ? 'winner' : ''}">
            <span>${icon(byId[id]?.icon || 'sparkles')} ${esc(byId[id]?.name || id)}${myVote === id ? ' <em>(내 투표)</em>' : ''}</span>
            <b>${tally[id] || 0}표</b>
          </li>`).join('')}
      </ul>
      <p class="muted small">참여 ${total}/${founders.length}명 · 1인 1표 · 마감 전까지 변경 가능 · 동률이면 비용이 저렴한 카드 우선</p>
      ${offer?.status ? `<div class="vote-result ${offer.status === 'executed' ? 'ok' : 'warn'}">${icon(offer.status === 'executed' ? 'circle-check' : 'info')} ${STATUS_TEXT[offer.status] || ''}</div>` : ''}
    </div>`;
}
