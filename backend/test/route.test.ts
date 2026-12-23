import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestOrder } from '../src/route.ts';

const seeded = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const matrix = (n: number, rand: () => number) => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 0 : 1 + rand() * 99)));
const total = (M: number[][], order: number[]) => [0, ...order, M.length - 1].reduce((s, x, i, p) => (i ? s + M[p[i - 1]][x] : 0), 0);
const permutations = (xs: number[]): number[][] => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => permutations(xs.toSpliced(i, 1)).map((p) => [x, ...p])));

test('lộ trình: quy hoạch động cho đúng kết quả như thử mọi hoán vị (đường một chiều)', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const M = matrix(8, seeded(seed));
    const { order, exact } = bestOrder(M);
    const brute = Math.min(...permutations([1, 2, 3, 4, 5, 6]).map((p) => total(M, p)));
    assert.ok(exact && Math.abs(total(M, order) - brute) < 1e-9);
  }
});

test('lộ trình: tìm kiếm cục bộ đi qua đủ mọi điểm và đạt lời giải tối ưu với 12 thùng', () => {
  for (let seed = 1; seed <= 3; seed++) {
    const M = matrix(14, seeded(seed));
    const { order, exact } = bestOrder(M, 0);
    assert.equal(exact, false);
    assert.deepEqual([...order].sort((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i + 1));
    assert.ok(Math.abs(total(M, order) - total(M, bestOrder(M).order)) < 1e-9);
  }
});

test('lộ trình: không có hoặc chỉ có một thùng', () => {
  assert.deepEqual(bestOrder(matrix(2, seeded(1))).order, []);
  assert.deepEqual(bestOrder(matrix(3, seeded(1))).order, [1]);
});
