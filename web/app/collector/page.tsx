'use client';
import Link from 'next/link';
import { useState } from 'react';
import { BinMap } from '@/components/BinMap';
import { FillBar, Shell, StateBadge } from '@/components/Shell';
import { type Bin, fmtAgo, fmtEta, useLive } from '@/lib/api';

const PAGE_SIZE = 10;
const NO_AREA = '— chưa gán —';

// Trang thu gom cho nhân viên và quản trị: bản đồ và danh sách mọi thùng đang dùng (không gồm thùng ẩn),
// lọc theo khu vực, sắp theo mức đầy, chia trang. Xác nhận đã thu ở trang chi tiết thùng.
export default function CollectorPage() {
  return <Shell><Collector /></Shell>;
}

function Collector() {
  const { data, error } = useLive<{ items: Bin[] }>('/priority');
  const [area, setArea] = useState('');
  const [order, setOrder] = useState<'priority' | 'desc' | 'asc'>('priority');
  const [page, setPage] = useState(1);

  const items = data?.items ?? [];
  const areas = [...new Set(items.map((b) => b.area_name ?? NO_AREA))].sort((a, b) => a.localeCompare(b, 'vi'));
  const filtered = items.filter((b) => !area || (b.area_name ?? NO_AREA) === area);
  // Thùng chưa có số đo luôn xếp cuối
  const sorted = order === 'priority' ? filtered : [...filtered].sort((a, b) =>
    a.fill_pct === null ? 1 : b.fill_pct === null ? -1 : order === 'asc' ? a.fill_pct - b.fill_pct : b.fill_pct - a.fill_pct);
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const shown = sorted.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  return (
    <>
      <h1>Thu gom</h1>
      {error && <div className="error">{error}</div>}
      <div className="card"><h2>Bản đồ thùng rác</h2><BinMap bins={filtered} height={300} fitKey={area} /></div>
      <div className="card">
        <h2>Danh sách các thùng ({sorted.length})</h2>
        <div className="row" style={{ marginBottom: 8 }}>
          <label>Khu vực{' '}
            <select value={area} onChange={(e) => { setArea(e.target.value); setPage(1); }}>
              <option value="">Tất cả</option>
              {areas.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
          <label>Sắp xếp{' '}
            <select value={order} onChange={(e) => { setOrder(e.target.value as typeof order); setPage(1); }}>
              <option value="priority">Ưu tiên thu gom</option>
              <option value="desc">Mức đầy giảm dần</option>
              <option value="asc">Mức đầy tăng dần</option>
            </select>
          </label>
        </div>
        <div className="scroll">
          <table>
            <tbody>
              {shown.map((b) => (
                <tr key={b.id}>
                  <td><Link href={`/bins/${b.id}`}>{b.name}</Link><div className="muted">{b.code} · {b.area_name ?? NO_AREA}</div></td>
                  <td><StateBadge state={b.state} /></td>
                  <td><FillBar fill={b.fill_pct} warn={b.warn_pct} full={b.full_pct} /></td>
                  <td className="muted">đầy {fmtEta(b)} · {fmtAgo(b.last_seen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!shown.length && <p className="muted">Không có thùng nào.</p>}
        <div className="pager">
          <button disabled={current <= 1} onClick={() => setPage(current - 1)}>‹ Trước</button>
          <span>Trang {current} / {pages}</span>
          <button disabled={current >= pages} onClick={() => setPage(current + 1)}>Sau ›</button>
        </div>
      </div>
    </>
  );
}
