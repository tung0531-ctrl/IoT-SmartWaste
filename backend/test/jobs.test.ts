import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkoutWarning, isJpeg } from '../src/jobs.ts';
import { siteOf } from '../src/auth.ts';

test('check-out: thiếu tọa độ hoặc xa điểm đổ quá 100 m thì có cảnh báo', () => {
  const dump = { lat: 21.00649, lng: 105.84625 };
  assert.equal(checkoutWarning(dump, null), 'Thiếu tọa độ check-out');
  assert.equal(checkoutWarning(dump, { lat: 21.0069, lng: 105.8464 }), null);          // khoảng 48 m
  assert.match(checkoutWarning(dump, { lat: 21.0085, lng: 105.84625 })!, /cách điểm đổ 22\d m/);
});

test('chỉ nhận ảnh JPEG', () => {
  assert.ok(isJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xe0])));
  assert.ok(!isJpeg(Buffer.from('<html>')) && !isJpeg(Buffer.alloc(0)));
});

test('vai trò quyết định phiên bản', () => {
  assert.deepEqual((['ADMIN', 'COLLECTOR', 'HUST_STAFF', 'STUDENT'] as const).map(siteOf), ['PUBLIC', 'PUBLIC', 'HUST', 'HUST']);
});
