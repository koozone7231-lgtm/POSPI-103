import { icon } from './icons.js';
import { esc, money } from '../utils/format.js';
import { METRIC_LABELS } from '../utils/calculations.js';

/**
 * 경영 카드(실제 카드 형태)
 * @param state 'selectable' | 'selected' | 'voted' | 'winner' | 'disabled'
 */
export function managementCard(card, { capital = null, votes = null, totalVotes = 0, selected = false, myVote = false, winner = false, disabled = false, uses = 0, maxUses = 2 } = {}) {
  const affordable = capital == null || capital >= card.cost;
  const share = totalVotes ? Math.round(((votes || 0) / totalVotes) * 100) : 0;
  return `
    <button type="button" class="mcard metric-${card.metric} ${selected ? 'selected' : ''} ${winner ? 'winner' : ''} ${disabled ? 'disabled' : ''}"
      data-card="${esc(card.id)}" ${disabled ? 'disabled' : ''} aria-pressed="${selected}">
      ${winner ? `<span class="mcard-ribbon">${icon('crown')} 최종 선정</span>` : ''}
      ${myVote ? `<span class="mcard-myvote">${icon('check')} 내 투표</span>` : ''}
      <div class="mcard-art">
        <div class="mcard-icon">${icon(card.icon || 'sparkles')}</div>
        <span class="mcard-metric">${METRIC_LABELS[card.metric]}</span>
      </div>
      <div class="mcard-body">
        <h4>${esc(card.name)}</h4>
        <p>${esc(card.description)}</p>
        <div class="mcard-stats">
          <div><small>비용</small><b class="${affordable ? '' : 'down'}">${money(card.cost)}</b></div>
          <div><small>기대 효과</small><b class="up">${METRIC_LABELS[card.metric]} +${card.effect}</b></div>
        </div>
        ${capital != null ? `<div class="mcard-capital"><small>현재 운영 자금</small><b>${money(capital)}</b></div>` : ''}
        <div class="mcard-uses"><small>사용 ${uses}/${maxUses}회</small></div>
      </div>
      ${votes != null ? `
        <div class="mcard-votes">
          <div class="bar"><span style="width:${share}%"></span></div>
          <b>${votes}표</b>
        </div>` : ''}
    </button>`;
}
