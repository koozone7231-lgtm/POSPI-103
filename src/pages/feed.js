import { store, on } from '../services/realtime.js';
import { icon, renderIcons } from '../components/icons.js';
import { esc, ago } from '../utils/format.js';

const TYPES = {
  buy: { icon: 'arrow-up-right', cls: 'up', label: '매수' },
  sell: { icon: 'arrow-down-right', cls: 'down', label: '매도' },
  action: { icon: 'briefcase-business', cls: 'accent', label: '경영' },
  surge: { icon: 'trending-up', cls: 'up', label: '급등' },
  plunge: { icon: 'trending-down', cls: 'down', label: '급락' },
  market: { icon: 'bell', cls: 'accent', label: '시장' },
  notice: { icon: 'megaphone', cls: 'warn', label: '공지' },
};

export function feedItem(e) {
  const t = TYPES[e.type] || TYPES.market;
  return `
    <div class="feed-item feed-${e.type}">
      <span class="feed-ico ${t.cls}">${icon(t.icon)}</span>
      <div class="feed-body"><p>${esc(e.message)}</p><small>${t.label} · ${ago(e.createdAt)}</small></div>
    </div>`;
}

const FILTERS = [
  { key: 'all', label: '전체' },
  { key: 'trade', label: '매매', types: ['buy', 'sell'] },
  { key: 'action', label: '경영 활동', types: ['action'] },
  { key: 'move', label: '급등·급락', types: ['surge', 'plunge'] },
  { key: 'notice', label: '공지·시장', types: ['notice', 'market'] },
];

export default {
  title: '공지 및 거래 피드',
  mount(el) {
    let filter = 'all';
    el.innerHTML = `
      <div class="card">
        <div class="card-head">
          <h3>${icon('rss')} 실시간 피드</h3>
          <div class="seg seg-sm" id="f-filters">${FILTERS.map((f) => `<button data-f="${f.key}" class="${f.key === filter ? 'active' : ''}">${f.label}</button>`).join('')}</div>
        </div>
        <div class="feed-list" id="f-list"></div>
      </div>`;
    const draw = () => {
      const f = FILTERS.find((x) => x.key === filter);
      const items = store.events.filter((e) => !f.types || f.types.includes(e.type));
      el.querySelector('#f-list').innerHTML = items.map(feedItem).join('') || '<p class="empty-sm">표시할 소식이 없습니다.</p>';
      renderIcons();
    };
    el.querySelector('#f-filters').addEventListener('click', (e) => {
      const b = e.target.closest('[data-f]');
      if (!b) return;
      filter = b.dataset.f;
      el.querySelectorAll('#f-filters button').forEach((x) => x.classList.toggle('active', x === b));
      draw();
    });
    draw();
    const timer = setInterval(draw, 30000); // 'n분 전' 갱신
    const off = on('events', draw);
    return () => { off(); clearInterval(timer); };
  },
};
