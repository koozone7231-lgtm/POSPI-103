import {
  Chart, LineController, LineElement, PointElement, LinearScale, Filler, Tooltip,
} from 'chart.js';
import { price as fmtPrice } from '../utils/format.js';

Chart.register(LineController, LineElement, PointElement, LinearScale, Filler, Tooltip);

const tfmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const hfmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });

export const PERIODS = [
  { key: 'day', label: '당일' },
  { key: '3d', label: '3일' },
  { key: '7d', label: '7일' },
  { key: 'all', label: '전체' },
];

/** 기간 → 시작 시각(ms). 당일은 KST 00:00 기준 */
export function periodStart(key) {
  const nowMs = Date.now();
  const kstMidnight = (() => {
    const k = new Date(nowMs + 9 * 3600000);
    k.setUTCHours(0, 0, 0, 0);
    return k.getTime() - 9 * 3600000;
  })();
  if (key === 'day') return kstMidnight;
  if (key === '3d') return kstMidnight - 2 * 86400000;
  if (key === '7d') return kstMidnight - 6 * 86400000;
  return 0;
}

/**
 * 가격 차트 생성/갱신
 * @param canvas HTMLCanvasElement
 * @param points [{t, price}]
 */
export function drawPriceChart(canvas, points, { baseline = null, label = '주가' } = {}) {
  const existing = Chart.getChart(canvas);
  const data = points.map((p) => ({ x: p.t, y: p.price }));
  if (data.length === 1) data.push({ x: Date.now(), y: data[0].y });
  const first = data[0]?.y ?? 0;
  const last = data[data.length - 1]?.y ?? 0;
  const ref = baseline ?? first;
  const up = last >= ref;
  const color = up ? '#22c55e' : '#ef4444';
  const spanMs = data.length > 1 ? data[data.length - 1].x - data[0].x : 0;

  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.clientHeight || 260);
  grad.addColorStop(0, up ? 'rgba(34,197,94,0.28)' : 'rgba(239,68,68,0.28)');
  grad.addColorStop(1, 'rgba(15,23,42,0)');

  if (existing) {
    existing.data.datasets[0].data = data;
    existing.data.datasets[0].borderColor = color;
    existing.data.datasets[0].backgroundColor = grad;
    existing.options.scales.x.ticks.callback = (v) => (spanMs > 86400000 ? tfmt : hfmt).format(new Date(v));
    existing.update('none');
    return existing;
  }
  return new Chart(canvas, {
    type: 'line',
    data: { datasets: [{ label, data, borderColor: color, backgroundColor: grad, fill: true, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0.15, stepped: false }] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      parsing: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#0f172a', borderColor: '#1e293b', borderWidth: 1, titleColor: '#94a3b8', bodyColor: '#e2e8f0',
          callbacks: { title: (items) => tfmt.format(new Date(items[0].parsed.x)), label: (item) => ` ${label} ${fmtPrice(item.parsed.y)}` },
        },
      },
      scales: {
        x: { type: 'linear', grid: { color: 'rgba(148,163,184,0.06)' }, ticks: { color: '#64748b', maxTicksLimit: 6, callback: (v) => (spanMs > 86400000 ? tfmt : hfmt).format(new Date(v)) } },
        y: { position: 'right', grid: { color: 'rgba(148,163,184,0.08)' }, ticks: { color: '#64748b', callback: (v) => fmtPrice(v) } },
      },
    },
  });
}

/** 작은 스파크라인(축 없음) */
export function drawSparkline(canvas, values, up) {
  const existing = Chart.getChart(canvas);
  const data = values.map((v, i) => ({ x: i, y: v }));
  const color = up ? '#22c55e' : '#ef4444';
  if (existing) {
    existing.data.datasets[0].data = data;
    existing.data.datasets[0].borderColor = color;
    existing.update('none');
    return existing;
  }
  return new Chart(canvas, {
    type: 'line',
    data: { datasets: [{ data, borderColor: color, borderWidth: 1.5, pointRadius: 0, tension: 0.2 }] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, parsing: false, events: [],
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
      scales: { x: { type: 'linear', display: false }, y: { display: false } },
    },
  });
}

export function destroyCharts(root) {
  root?.querySelectorAll('canvas').forEach((c) => Chart.getChart(c)?.destroy());
}
