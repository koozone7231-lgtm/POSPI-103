// 시나리오 13: 연결이 끊겼다가 다시 연결되면 resync 이벤트로 서버 데이터를 다시 조회한다
import test from 'node:test';
import assert from 'node:assert/strict';
import { store, on, startRealtime, stopRealtime } from '../src/services/realtime.js';

test('연결 끊김 → 상태 표시, 재연결 → resync 발생', () => {
  let h;
  store.backend = { watch: (uid, handlers) => { h = handlers; return () => {}; } };
  const seen = [];
  on('connected', (v) => seen.push(`connected:${v}`));
  on('resync', () => seen.push('resync'));
  startRealtime('u1');
  h.status(true);
  h.status(false);
  assert.equal(store.connected, false);
  h.companies([{ id: 'a' }]);
  h.status(true);
  assert.equal(store.connected, true);
  assert.deepEqual(seen, ['connected:false', 'connected:true', 'resync']);
  assert.deepEqual(store.companies, [{ id: 'a' }]);
  stopRealtime();
});
