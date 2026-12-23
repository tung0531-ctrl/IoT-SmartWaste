'use client';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { FillChart } from '@/components/FillChart';
import { FillBar, Shell, StateBadge } from '@/components/Shell';
import { ALERT_LABEL, api, type Bin, fmtAgo, fmtEta, fmtTime, METHOD_LABEL, useLive } from '@/lib/api';

type History = {
  points: { measured_at: string; fill_pct: number | null; quality: string; lid_open: boolean }[];
  collections: { id: number; collected_at: string; method: string; fill_before: number | null; fill_after: number | null; user_name: string | null; user_simulated: boolean }[];
};

export default function BinPage() {
  return <Shell><BinDetail /></Shell>;
}

function BinDetail() {
  const { id } = useParams<{ id: string }>();
  const [hours, setHours] = useState(24);
  const { data: bin, error, reload } = useLive<Bin>(`/bins/${id}`);
  const { data: history } = useLive<History>(`/bins/${id}/history?hours=${hours}`);
  const [message, setMessage] = useState('');

  async function collect() {
    const r = await api<{ created: boolean }>(`/bins/${id}/collections`, { method: 'POST' });
    setMessage(r.created ? 'Đã ghi nhận thu gom.' : 'Lần thu gom này đã được ghi nhận trước đó.');
    reload();
  }

  if (error) return <div className="error">{error}</div>;
  if (!bin) return <p className="muted">Đang tải…</p>;
  return (
    <>
      <h1>{bin.name} <span className="muted">({bin.code})</span> <StateBadge state={bin.state} /></h1>
      <div className="grid">
        <div className="card">
          <dl>
            <dt>Mức đầy hiện tại</dt><dd><FillBar fill={bin.fill_pct} warn={bin.warn_pct} full={bin.full_pct} />
              {bin.awaiting_reading && <span className="muted">Vừa thu gom, chờ số đo mới</span>}</dd>
            <dt>Tốc độ đầy</dt><dd>{bin.rate_pct_h === null ? 'Chưa đủ dữ liệu' : `${bin.rate_pct_h} %/giờ`}</dd>
            <dt>Dự kiến đạt {bin.full_pct}%</dt><dd>{fmtEta(bin)}</dd>
            <dt>Thu gom gần nhất</dt><dd>{fmtTime(bin.last_collected_at)}</dd>
            <dt>Lần liên lạc cuối</dt><dd>{fmtAgo(bin.last_seen)} ({bin.connection === 'ONLINE' ? 'trực tuyến' : bin.connection === 'OFFLINE' ? 'mất kết nối' : 'chưa kết nối'})</dd>
            <dt>Khu vực</dt><dd>{bin.area_name ?? '—'}</dd>
            <dt>Vị trí</dt><dd>{bin.lat !== null ? <a href={`https://www.google.com/maps?q=${bin.lat},${bin.lng}`} target="_blank" rel="noreferrer">{bin.lat}, {bin.lng}</a> : '—'}</dd>
            {bin.site === 'HUST' && <><dt>Vị trí cần đổ</dt><dd>{bin.dump_name ? `${bin.dump_name} (${bin.dump_lat}, ${bin.dump_lng})` : '—'}</dd></>}
            <dt>Ngưỡng cảnh báo</dt><dd>sắp đầy {bin.warn_pct}% · đầy {bin.full_pct}%</dd>
            <dt>Hiệu chuẩn</dt><dd>rỗng {bin.height_cm} cm · đầy {bin.full_dist_cm} cm</dd>
            <dt>Nguồn</dt><dd>{bin.source === 'REAL' ? 'Thùng thật (ESP32)' : 'Thùng mô phỏng'}</dd>
            <dt>Cảnh báo</dt><dd>{bin.open_alerts.map((a) => ALERT_LABEL[a]).join(', ') || 'Không'}</dd>
          </dl>
          {bin.site === 'HUST' ? <p className="muted">Thùng HUST chỉ ghi nhận thu rác khi cảm biến đo mức đầy về xanh.</p> : <div className="row" style={{ marginTop: 12 }}>
            <button className="primary" onClick={collect}>Xác nhận đã thu gom</button>
            {message && <span className="muted">{message}</span>}
          </div>}
        </div>
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2>Lịch sử mức đầy</h2>
            <select value={hours} onChange={(e) => setHours(Number(e.target.value))} style={{ width: 'auto' }}>
              <option value={6}>6 giờ</option><option value={24}>24 giờ</option><option value={168}>7 ngày</option>
            </select>
          </div>
          {history && <FillChart points={history.points} collections={history.collections} warn={bin.warn_pct} full={bin.full_pct} hours={hours} />}
          <p className="muted">Nét đứt vàng/đỏ: ngưỡng sắp đầy/đầy. Vạch xanh dương: lần thu gom. Chấm cam: mẫu nghi ngờ.</p>
        </div>
      </div>
      <div className="card">
        <h2>Các lần thu gom</h2>
        {!history?.collections.length && <p className="muted">Chưa có trong khoảng thời gian này.</p>}
        <table>
          <tbody>
            {[...(history?.collections ?? [])].reverse().map((c) => (
              <tr key={c.id}><td>{fmtTime(c.collected_at)}</td><td>{METHOD_LABEL[c.method]}</td>
                <td>{c.fill_before === null ? '—' : `${Math.round(c.fill_before)}%`} → {c.fill_after === null ? '—' : `${Math.round(c.fill_after)}%`}</td>
                <td>{c.user_name ?? ''}{c.user_simulated && <span className="muted"> (mô phỏng)</span>}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
