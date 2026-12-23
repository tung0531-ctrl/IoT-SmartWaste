import { test } from 'node:test';
import assert from 'node:assert/strict';
import { empty, newSim, step } from '../src/sim.ts';

const cfg = { height_cm: 32, full_dist_cm: 5, warn_pct: 30, full_pct: 70, period_s: 60, change_pct: 5, site: 'PUBLIC' as const };
const seeded = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const T0 = new Date(2026, 11, 23, 12, 0).getTime();

test('mô phỏng: mọi bản tin hợp lệ, khoảng cách khớp mức đầy theo mốc của thùng', () => {
  const rand = seeded(7);
  const sim = newSim(T0, rand);
  let sent = 0, lid = 0, ok = 0;
  for (let i = 1; i <= 2000; i++) {
    const t = step(sim, cfg, T0 + i * 10_000, 30, 10_000, rand);
    if (sim.fill > 95) empty(sim, T0 + i * 10_000, 10_000, rand); // có người tới thu
    if (!t) continue;
    sent++;
    if (t.lid_open) { lid++; assert.equal(t.fill_pct, null); continue; }
    if (t.quality === 'SUSPECT') { assert.equal(t.distance_cm, null); continue; }
    ok++;
    assert.ok(t.fill_pct! >= 0 && t.fill_pct! <= 100);
    const expected = Math.min(100, Math.max(0, ((cfg.height_cm - t.distance_cm!) / 27) * 100)); // kẹp 0–100 như firmware
    assert.ok(Math.abs(t.fill_pct! - expected) < 0.6);
    assert.ok(t.rssi <= -45 && t.rssi >= -85 && t.battery_v >= 3.4);
  }
  assert.ok(ok > 50 && lid > 5 && sent < 2000, `gửi ${sent}, OK ${ok}, nắp mở ${lid}`);
});

test('mô phỏng: lần đầu luôn gửi, đổ rác thì mẫu sau nắp mở về gần 0%', () => {
  const rand = seeded(3);
  const sim = newSim(T0, rand);
  sim.fill = 80;
  assert.ok(step(sim, cfg, T0, 30, 10_000, () => 0.5));
  empty(sim, T0 + 10_000, 10_000, rand);
  assert.equal(step(sim, cfg, T0 + 10_000, 30, 10_000, () => 0.5)?.lid_open, true);
  const after = step(sim, cfg, T0 + 20_000, 30, 10_000, () => 0.5);
  assert.ok(after && after.fill_pct! < 6);
});

test('mô phỏng: thùng HUST chờ sinh viên: mức đầy không tự giảm', () => {
  const sim = newSim(T0, seeded(5));
  sim.fill = 30;
  const rand = seeded(9);
  for (let i = 1; i <= 3000; i++) {
    const before = sim.fill;
    step(sim, { ...cfg, site: 'HUST' }, T0 + i * 10_000, 30, 10_000, rand);
    assert.ok(sim.fill >= before, `tự giảm ${before} → ${sim.fill}`);
  }
});
