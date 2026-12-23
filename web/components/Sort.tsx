'use client';
import { useState } from 'react';

type Dir = 'asc' | 'desc';
type Value = number | string | null;

// Sắp xếp bảng theo cột: bấm tiêu đề lần 1 tăng dần, lần 2 giảm dần, lần 3 về thứ tự gốc. Ô trống luôn xếp cuối.
export function useSort<T>(rows: T[], getters: Record<string, (row: T) => Value>) {
  const [sort, setSort] = useState<{ key: string; dir: Dir } | null>(null);
  const sorted = !sort ? rows : [...rows].sort((a, b) => {
    const x = getters[sort.key](a), y = getters[sort.key](b);
    if (x === y) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'vi', { numeric: true });
    return sort.dir === 'asc' ? c : -c;
  });
  const th = (key: string, label: string) => (
    <th aria-sort={sort?.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button className="sort" onClick={() => setSort((s) => (s?.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : null))}>
        {label}{sort?.key === key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
      </button>
    </th>
  );
  return { sorted, th };
}
