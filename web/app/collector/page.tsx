'use client';
import Link from 'next/link';
import { useState } from 'react';
import { FillBar, Shell, StateBadge } from '@/components/Shell';
import { api, type Bin, fmtAgo, fmtEta, useLive } from '@/lib/api';

// Giao diện điện thoại cho nhân viên: các thùng cần thu theo thứ tự gợi ý, bấm "Đã thu" sau khi đổ rác
export default function CollectorPage() {
  return <Shell><Collector /></Shell>;
}

function Collector() {
  const { data, error, reload } = useLive<{ items: Bin[]; route: Bin[] }>('/priority');
  const [done, setDone] = useState<Record<number, string>>({});

  async function collect(bin: Bin) {
    try {
      await api(`/bins/${bin.id}/collections`, { method: 'POST' });
      setDone((d) => ({ ...d, [bin.id]: 'Đã ghi nhận' }));
      reload();
    } catch (e) {
      setDone((d) => ({ ...d, [bin.id]: (e as Error).message }));
    }
  }

  const route = data?.route ?? [];
  const others = (data?.items ?? []).filter((b) => !route.some((r) => r.id === b.id));
  return (
    <>
      <h1>Cần thu gom ({route.length})</h1>
      {error && <div className="error">{error}</div>}
      {data && !route.length && <div className="card">Chưa có thùng nào cần thu. 👍</div>}
      {route.map((b, i) => (
        <div key={b.id} className="card stop">
          <div className="n">{i + 1}</div>
          <div>
            <Link href={`/bins/${b.id}`}><b>{b.name}</b></Link> <StateBadge state={b.state} />
            <div className="muted">{b.area_name ?? ''} · {b.code}</div>
            <div className="row" style={{ marginTop: 6 }}>
              <FillBar fill={b.fill_pct} warn={b.warn_pct} full={b.full_pct} />
              {b.lat !== null && <a href={`https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lng}`} target="_blank" rel="noreferrer">Chỉ đường</a>}
            </div>
            {done[b.id] && <div className="muted">{done[b.id]}</div>}
          </div>
          <button className="primary" onClick={() => collect(b)}>Đã thu</button>
        </div>
      ))}
      <div className="card">
        <h2>Các thùng khác</h2>
        <table>
          <tbody>
            {others.map((b) => (
              <tr key={b.id}>
                <td><Link href={`/bins/${b.id}`}>{b.name}</Link></td>
                <td><StateBadge state={b.state} /></td>
                <td><FillBar fill={b.fill_pct} warn={b.warn_pct} full={b.full_pct} /></td>
                <td className="muted">đầy {fmtEta(b)} · {fmtAgo(b.last_seen)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
