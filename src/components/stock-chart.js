import {
  Chart, LineController, LineElement, PointElement, LinearScale, Filler, Tooltip,
} from 'chart.js';
import { price as fmtPrice } from '../utils/format.js';

Chart.register(LineController, LineElement, PointElement, LinearScale, Filler, Tooltip);

/** 현재 테마(CSS 변수)에서 차트 색을 읽는다 */
function palette() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  return {
    up: v('--up') || '#16a34a', down: v('--down') || '#dc2626', grid: v('--chart-grid'), tick: v('--chart-tick'),
    panel: v('--panel'), line: v('--line'), text: v('--text'), text2: v('--text-2'),
  };
}
const alpha = (hex, a) => {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
function fillGradient(canvas, color) {
  const g = canvas.getContext('2d').createLinearGradient(0, 0, 0, canvas.clientHeight || 260);
  g.addColorStop(0, alpha(color, 0.25));
  g.addColorStop(1, alpha(color, 0));
  return g;
}
function themeOptions(chart, pal) {
  const o = chart.options;
  if (o.plugins?.tooltip) Object.assign(o.plugins.tooltip, { backgroundColor: pal.panel, borderColor: pal.line, titleColor: pal.text2, bodyColor: pal.text });
  if (o.scales?.x?.grid && o.scales.x.display !== false) { o.scales.x.grid.color = pal.grid; o.scales.x.ticks.color = pal.tick; }
  if (o.scales?.y?.grid && o.scales.y.display !== false) { o.scales.y.grid.color = pal.grid; o.scales.y.ticks.color = pal.tick; }
}

/** 테마가 바뀌면 화면의 모든 차트 색을 다시 칠한다 */
export function rethemeCharts() {
  const pal = palette();
  Object.values(Chart.instances).forEach((c) => {
    const ds = c.data.datasets[0];
    if (!ds) return;
    if (c.data.datasets.length > 1 || ds._up === undefined) { themeOptions(c, pal); c.update('none'); return; }
    const color = ds._up === false ? pal.down : pal.up;
    ds.borderColor = color;
    if (ds.fill) ds.backgroundColor = fillGradient(c.canvas, color);
    themeOptions(c, pal);
    c.update('none');
  });
}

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
  const pal = palette();
  const color = up ? pal.up : pal.down;
  const spanMs = data.length > 1 ? data[data.length - 1].x - data[0].x : 0;
  const grad = fillGradient(canvas, color);

  if (existing) {
    existing.data.datasets[0].data = data;
    existing.data.datasets[0]._up = up;
    existing.data.datasets[0].borderColor = color;
    existing.data.datasets[0].backgroundColor = grad;
    existing.options.scales.x.ticks.callback = (v) => (spanMs > 86400000 ? tfmt : hfmt).format(new Date(v));
    existing.update('none');
    return existing;
  }
  return new Chart(canvas, {
    type: 'line',
    data: { datasets: [{ _up: up, label, data, borderColor: color, backgroundColor: grad, fill: true, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0.15, stepped: false }] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      parsing: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: pal.panel, borderColor: pal.line, borderWidth: 1, titleColor: pal.text2, bodyColor: pal.text,
          callbacks: { title: (items) => tfmt.format(new Date(items[0].parsed.x)), label: (item) => ` ${label} ${fmtPrice(item.parsed.y)}` },
        },
      },
      scales: {
        x: { type: 'linear', grid: { color: pal.grid }, ticks: { color: pal.tick, maxTicksLimit: 6, callback: (v) => (spanMs > 86400000 ? tfmt : hfmt).format(new Date(v)) } },
        y: { position: 'right', grid: { color: pal.grid }, ticks: { color: pal.tick, callback: (v) => fmtPrice(v) } },
      },
    },
  });
}

/** 작은 스파크라인(축 없음) */
export function drawSparkline(canvas, values, up) {
  const existing = Chart.getChart(canvas);
  const data = values.map((v, i) => ({ x: i, y: v }));
  const color = up ? palette().up : palette().down;
  if (existing) {
    existing.data.datasets[0].data = data;
    existing.data.datasets[0]._up = up;
    existing.data.datasets[0].borderColor = color;
    existing.update('none');
    return existing;
  }
  return new Chart(canvas, {
    type: 'line',
    data: { datasets: [{ _up: up, data, borderColor: color, borderWidth: 1.5, pointRadius: 0, tension: 0.2 }] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, parsing: false, events: [],
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
      scales: { x: { type: 'linear', display: false }, y: { display: false } },
    },
  });
}

/**
 * 여러 기업 비교 차트(하루 시작가 대비 등락률 %)
 * @param series [{ label, color, points: [{t, price}], base }]
 */
export function drawCompareChart(canvas, series) {
  const pal = palette();
  const datasets = series.map((s) => ({
    label: s.label,
    data: s.points.map((p) => ({ x: p.t, y: s.base ? ((p.price - s.base) / s.base) * 100 : 0 })),
    borderColor: s.color, backgroundColor: s.color, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0.15,
  }));
  const xs = datasets.flatMap((d) => d.data.map((p) => p.x));
  const spanMs = xs.length ? Math.max(...xs) - Math.min(...xs) : 0;
  const tickCb = (v) => (spanMs > 86400000 ? tfmt : hfmt).format(new Date(v));
  const existing = Chart.getChart(canvas);
  if (existing) {
    existing.data.datasets = datasets;
    existing.options.scales.x.ticks.callback = tickCb;
    existing.update('none');
    return existing;
  }
  return new Chart(canvas, {
    type: 'line',
    data: { datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, parsing: false,
      interaction: { mode: 'nearest', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: pal.panel, borderColor: pal.line, borderWidth: 1, titleColor: pal.text2, bodyColor: pal.text,
          callbacks: {
            title: (items) => tfmt.format(new Date(items[0].parsed.x)),
            label: (item) => ` ${item.dataset.label} ${item.parsed.y >= 0 ? '+' : ''}${item.parsed.y.toFixed(2)}%`,
          },
        },
      },
      scales: {
        x: { type: 'linear', grid: { color: pal.grid }, ticks: { color: pal.tick, maxTicksLimit: 6, callback: tickCb } },
        y: { position: 'right', grid: { color: pal.grid }, ticks: { color: pal.tick, callback: (v) => `${v > 0 ? '+' : ''}${Number(v).toFixed(1)}%` } },
      },
    },
  });
}

export function destroyCharts(root) {
  root?.querySelectorAll('canvas').forEach((c) => Chart.getChart(c)?.destroy());
}
