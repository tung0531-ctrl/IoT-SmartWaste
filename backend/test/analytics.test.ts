import assert from 'node:assert/strict';
import { test } from 'node:test';
import { binState, etaToFull, fillRatePerHour, classifyDrop, priorityOrder, routeOrder } from '../src/analytics.ts';

const HOUR = 3_600_000;

test('tốc độ đầy khớp dữ liệu mô phỏng có tốc độ biết trước (F7)', () => {
  const points = Array.from({ length: 13 }, (_, i) => ({ t: i * 5 * 60_000, fill: 20 + 6 * (i * 5 / 60) }));
  assert.ok(Math.abs(fillRatePerHour(points)! - 6) < 1e-9);
});

test('tốc độ đầy cần đủ điểm và đủ thời gian', () => {
  assert.equal(fillRatePerHour([{ t: 0, fill: 1 }, { t: HOUR, fill: 2 }]), null);
  assert.equal(fillRatePerHour([{ t: 0, fill: 1 }, { t: 60_000, fill: 2 }, { t: 120_000, fill: 3 }]), null);
});

test('thời điểm dự kiến đầy', () => {
  assert.equal(etaToFull(55, 10, 85, 0), 3 * HOUR);
  assert.equal(etaToFull(90, 10, 85, 7), 7);
  assert.equal(etaToFull(50, -1, 85, 0), null);
  assert.equal(etaToFull(null, 10, 85, 0), null);
});

test('trạng thái thùng theo ngưỡng 70/85 và offline', () => {
  assert.equal(binState(69.9, 70, 85, 'ONLINE'), 'NORMAL');
  assert.equal(binState(70, 70, 85, 'ONLINE'), 'WARN');
  assert.equal(binState(85, 70, 85, 'ONLINE'), 'FULL');
  assert.equal(binState(95, 70, 85, 'OFFLINE'), 'OFFLINE');
  assert.equal(binState(null, 70, 85, 'UNKNOWN'), 'UNKNOWN');
});

test('giảm từ 30% là thu gom, giảm 5–30% là bất thường, dưới 5% là nhiễu', () => {
  assert.equal(classifyDrop(80, 50, 30, 5), 'COLLECTION');
  assert.equal(classifyDrop(80, 51, 30, 5), 'DROP');
  assert.equal(classifyDrop(80, 75, 30, 5), 'DROP');
  assert.equal(classifyDrop(80, 76, 30, 5), null);
  assert.equal(classifyDrop(50, 60, 30, 5), null);
});

test('thùng đầy và sắp đầy luôn đứng đầu danh sách ưu tiên (F8)', () => {
  const bins = [
    { id: 1, state: 'NORMAL' as const, eta: 1, fill_pct: 60 },
    { id: 2, state: 'OFFLINE' as const, eta: null, fill_pct: 99 },
    { id: 3, state: 'WARN' as const, eta: 5 * HOUR, fill_pct: 72 },
    { id: 4, state: 'FULL' as const, eta: 0, fill_pct: 86 },
    { id: 5, state: 'WARN' as const, eta: HOUR, fill_pct: 71 },
    { id: 6, state: 'FULL' as const, eta: 0, fill_pct: 95 },
  ];
  assert.deepEqual(priorityOrder(bins).map((b) => b.id), [6, 4, 5, 3, 1, 2]);
});

test('gợi ý lộ trình đi tới thùng gần nhất trước', () => {
  const stops = [
    { id: 'xa', lat: 21.01, lng: 105.80 },
    { id: 'khong-toa-do', lat: null, lng: null },
    { id: 'gan', lat: 21.0001, lng: 105.8001 },
    { id: 'giua', lat: 21.005, lng: 105.80 },
  ];
  assert.deepEqual(routeOrder({ lat: 21, lng: 105.8 }, stops).map((s) => s.id), ['gan', 'giua', 'xa', 'khong-toa-do']);
});
