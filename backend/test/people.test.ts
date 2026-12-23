import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { distanceKm } from '../src/analytics.ts';
import { checkoutWarning } from '../src/jobs.ts';
import { offset, pickTrip, plan } from '../src/people.ts';

const dump = { lat: 21.00649, lng: 105.84625 };

test('sinh viên mô phỏng: đủ mọi kết cục, đúng hạn, tọa độ khớp kết cục', () => {
  const seen = new Map<string, number>();
  for (let id = 1; id <= 2000; id++) {
    const p = plan(id, 300);
    assert.deepEqual(p, plan(id, 300)); // khởi động lại vẫn giữ ý định cũ
    seen.set(p.outcome, (seen.get(p.outcome) ?? 0) + 1);
    assert.ok(p.arriveS + 20 + p.pressS < 300 && p.walkS < 600);
    const at = p.outcome === 'NO_GPS' ? null : offset(dump, p.awayM, p.angle);
    if (at) assert.ok(Math.abs(distanceKm(dump, at) * 1000 - p.awayM) < 2);
    if (p.outcome === 'OK') assert.equal(checkoutWarning(dump, at), null);
    if (p.outcome === 'FAR' || p.outcome === 'NO_GPS') assert.ok(checkoutWarning(dump, at));
  }
  assert.equal(seen.size, 6);
  assert.ok(seen.get('OK')! > 1000 && Math.min(...seen.values()) > 50, JSON.stringify([...seen]));
});

test('ảnh nhân vật có đủ cho 6 sinh viên', () => {
  for (let n = 1; n <= 6; n++) for (const k of ['checkin', 'checkout']) for (let v = 1; v <= 3; v++) {
    assert.ok(existsSync(new URL(`../sim-photos/${n}-${k}-${v}.jpg`, import.meta.url)));
  }
});

test('nhân viên mô phỏng: chỉ đi khi có thùng đỏ, theo một khu vực, bỏ thùng thật và thùng vừa thu', () => {
  const now = Date.now();
  const bin = (id: number, state: string, area_name: string, extra = {}) =>
    ({ id, state, area_name, source: 'SIMULATED', lat: 21 + id / 1000, lng: 105.8, last_collected_at: null, ...extra }) as any;
  assert.deepEqual(pickTrip([bin(1, 'WARN', 'A')], new Set(), null, now), []);
  const bins = [bin(1, 'FULL', 'A'), bin(2, 'WARN', 'A'), bin(3, 'FULL', 'A', { source: 'REAL' }), bin(4, 'FULL', 'A', { last_collected_at: new Date(now - 60_000) }),
    bin(5, 'FULL', 'A'), bin(6, 'FULL', 'B'), bin(7, 'NORMAL', 'A')];
  assert.deepEqual(pickTrip(bins, new Set(), null, now).map((b) => b.id), [1, 2, 5]);
  assert.deepEqual(pickTrip(bins, new Set([1, 5]), null, now).map((b) => b.id), [6]);
});
