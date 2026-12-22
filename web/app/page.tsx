'use client';
import Link from 'next/link';
import { BinMap } from '@/components/BinMap';
import { FillBar, Shell, StateBadge } from '@/components/Shell';
import { type Alert, ALERT_LABEL, api, type Bin, fmtAgo, fmtEta, fmtPct, fmtTime, useLive } from '@/lib/api';

type Stats = {
  areas: { area: string; bins: number; avg_fill: number | null; avg_rate_pct_h: number | null; collections_7d: number }[];
  collections_per_day: { day: string; collections: number }[];
  by_hour: { hour: number; avg_fill: number; samples: number }[];
  collections_by_hour: { hour: number; collections: number }[];
};

export default function Dashboard() {
  return <Shell adminOnly><DashboardBody /></Shell>;
}

function DashboardBody() {
  const { data: pr, error } = useLive<{ items: Bin[] }>('/priority');
  const { data: alerts, reload: reloadAlerts } = useLive<Alert[]>('/alerts');
  const { data: stats } = useLive<Stats>('/stats');
  const bins = pr?.items ?? [];
  const count = (s: string) => bins.filter((b) => b.state === s).length;

  async function resolve(id: number) {
    await api(`/alerts/${id}/resolve`, { method: 'POST' });
    reloadAlerts();
  }

  async function exportCsv() {
    const res = await fetch('/api/export/telemetry.csv', { headers: { authorization: `Bearer ${localStorage.getItem('token')}` } });
    const url = URL.createObjectURL(await res.blob());
    Object.assign(document.createElement('a'), { href: url, download: 'telemetry.csv' }).click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <h1>Tổng quan</h1>
      {error && <div className="error">{error}</div>}
      <div className="kpis">
        <div className="kpi"><b>{bins.length}</b><span>Thùng đang theo dõi</span></div>
        <div className="kpi"><b style={{ color: '#d64545' }}>{count('FULL')}</b><span>Đầy (≥ ngưỡng đầy)</span></div>
        <div className="kpi"><b style={{ color: '#e0a100' }}>{count('WARN')}</b><span>Sắp đầy</span></div>
        <div className="kpi"><b style={{ color: '#495057' }}>{count('OFFLINE')}</b><span>Mất kết nối</span></div>
        <div className="kpi"><b>{alerts?.length ?? 0}</b><span>Cảnh báo đang mở</span></div>
      </div>

      <div className="grid">
        <div className="card"><h2>Bản đồ thùng rác</h2><BinMap bins={bins} /></div>
        <div className="card">
          <h2>Cảnh báo đang mở</h2>
          {!alerts?.length && <p className="muted">Không có cảnh báo.</p>}
          {alerts?.map((a) => (
            <div key={a.id} className="alert-item">
              <div>
                <span className={`badge s-${a.type === 'FULL' ? 'FULL' : a.type === 'WARN' ? 'WARN' : 'OFFLINE'}`}>{ALERT_LABEL[a.type]}</span>{' '}
                <Link href={`/bins/${a.bin_id}`}>{a.bin_name}</Link> <span className="muted">({a.bin_code}) · {fmtTime(a.created_at)}</span>
              </div>
              <button onClick={() => resolve(a.id)}>Đã xử lý</button>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2>Danh sách ưu tiên thu gom</h2>
          <button onClick={exportCsv}>Xuất CSV 7 ngày</button>
        </div>
        <div className="scroll">
          <table>
            <thead><tr><th>#</th><th>Thùng</th><th>Khu vực</th><th>Trạng thái</th><th>Mức đầy</th><th>Tốc độ</th><th>Dự kiến đầy</th><th>Cập nhật</th><th>Nguồn</th></tr></thead>
            <tbody>
              {bins.map((b, i) => (
                <tr key={b.id}>
                  <td>{i + 1}</td>
                  <td><Link href={`/bins/${b.id}`}>{b.name}</Link><div className="muted">{b.code}</div></td>
                  <td>{b.area_name ?? '—'}</td>
                  <td><StateBadge state={b.state} />{b.open_alerts.includes('SENSOR_FAULT') && <div className="muted">⚠ cảm biến</div>}{b.lid_open && <div className="muted">nắp đang mở</div>}</td>
                  <td><FillBar fill={b.fill_pct} warn={b.warn_pct} full={b.full_pct} /></td>
                  <td>{b.rate_pct_h === null ? '—' : `${b.rate_pct_h} %/giờ`}</td>
                  <td>{fmtEta(b)}</td>
                  <td>{fmtAgo(b.last_seen)}</td>
                  <td>{b.source === 'REAL' ? 'Thật' : 'Mô phỏng'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {stats && (
        <div className="grid">
          <div className="card">
            <h2>Theo khu vực</h2>
            <table>
              <thead><tr><th>Khu vực</th><th>Số thùng</th><th>Đầy TB</th><th>Tốc độ TB</th><th>Thu gom 7 ngày</th></tr></thead>
              <tbody>
                {stats.areas.map((a) => (
                  <tr key={a.area}><td>{a.area}</td><td>{a.bins}</td><td>{fmtPct(a.avg_fill)}</td>
                    <td>{a.avg_rate_pct_h === null ? '—' : `${a.avg_rate_pct_h} %/giờ`}</td><td>{a.collections_7d}</td></tr>
                ))}
              </tbody>
            </table>
            <h2 style={{ marginTop: 16 }}>Số lần thu gom mỗi ngày</h2>
            {!stats.collections_per_day.length && <p className="muted">Chưa có lần thu gom nào.</p>}
            {stats.collections_per_day.map((d) => <div key={d.day} className="row"><span style={{ width: 90 }}>{d.day}</span><b>{d.collections}</b></div>)}
          </div>
          <div className="card">
            <h2>Mức đầy trung bình theo giờ trong ngày (7 ngày)</h2>
            <HourBars values={stats.by_hour.map((h) => [h.hour, h.avg_fill])} max={100} unit="%" />
            <h2 style={{ marginTop: 16 }}>Số lần thu gom theo giờ (7 ngày)</h2>
            <HourBars values={stats.collections_by_hour.map((h) => [h.hour, h.collections])}
              max={Math.max(1, ...stats.collections_by_hour.map((h) => h.collections))} unit=" lần" />
          </div>
        </div>
      )}
    </>
  );
}

function HourBars({ values, max, unit }: { values: [number, number][]; max: number; unit: string }) {
  const byHour = new Map(values);
  const hours = Array.from({ length: 24 }, (_, h) => h);
  return (
    <>
      <div className="bars">
        {hours.map((h) => <div key={h} style={{ height: `${((byHour.get(h) ?? 0) / max) * 100}%` }} title={`${h} giờ: ${byHour.get(h) ?? 0}${unit}`} />)}
      </div>
      <div className="bars-x">{hours.map((h) => <span key={h}>{h % 3 === 0 ? h : ''}</span>)}</div>
    </>
  );
}
