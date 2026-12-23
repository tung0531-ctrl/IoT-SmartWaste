'use client';
import Link from 'next/link';
import { BinMap } from '@/components/BinMap';
import { FillBar, Shell, StateBadge } from '@/components/Shell';
import { useSort } from '@/components/Sort';
import { type Alert, ALERT_LABEL, api, type Bin, fmtAgo, fmtEta, fmtPct, fmtTime, useLive } from '@/lib/api';

const STATE_RANK = { FULL: 0, WARN: 1, NORMAL: 2, UNKNOWN: 3, OFFLINE: 4 };
const ANOMALY = ['SENSOR_FAULT', 'DROP', 'OFFLINE']; // cảnh báo không phải mức đầy

type Stats = {
  areas: { area: string; bins: number; avg_fill: number | null; avg_rate_pct_h: number | null; collections_7d: number }[];
  collections_per_day: { day: string; collections: number }[];
  by_hour: { hour: number; avg_fill: number; samples: number }[];
  collections_by_hour: { hour: number; collections: number }[];
};

export default function Dashboard() {
  return <Shell roles={['ADMIN', 'HUST_STAFF']}><DashboardBody /></Shell>;
}

function DashboardBody() {
  const { data: pr, error } = useLive<{ items: Bin[] }>('/priority');
  const { data: alerts, reload: reloadAlerts } = useLive<Alert[]>('/alerts');
  const { data: stats } = useLive<Stats>('/stats');
  const bins = pr?.items ?? [];
  const count = (s: string) => bins.filter((b) => b.state === s).length;
  const rank = new Map(bins.map((b, i) => [b.id, i + 1])); // thứ tự ưu tiên do server tính
  const binTable = useSort(bins, {
    rank: (b) => rank.get(b.id) ?? null, name: (b) => b.name, area: (b) => b.area_name, state: (b) => STATE_RANK[b.state],
    fill: (b) => b.fill_pct, rate: (b) => b.rate_pct_h, eta: (b) => b.eta, seen: (b) => (b.last_seen ? Date.parse(b.last_seen) : null),
    collected: (b) => (b.last_collected_at ? Date.parse(b.last_collected_at) : null),
    source: (b) => b.source,
  });
  const anomalyTable = useSort((alerts ?? []).filter((a) => ANOMALY.includes(a.type)), {
    type: (a) => ALERT_LABEL[a.type] ?? a.type, bin: (a) => a.bin_name, code: (a) => a.bin_code, at: (a) => Date.parse(a.created_at),
  });

  async function resolve(id: number) {
    await api(`/alerts/${id}/resolve`, { method: 'POST' });
    reloadAlerts();
  }

  const areaTable = useSort(stats?.areas ?? [], {
    area: (a) => a.area, bins: (a) => a.bins, fill: (a) => a.avg_fill, rate: (a) => a.avg_rate_pct_h, coll: (a) => a.collections_7d,
  });

  async function exportCsv() {
    const res = await fetch('/api/export/telemetry.csv', { headers: { authorization: `Bearer ${sessionStorage.getItem('token')}` } });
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
        <div className="kpi"><b style={{ color: '#2f9e44' }}>{count('NORMAL')}</b><span>Bình thường</span></div>
        <div className="kpi"><b style={{ color: '#d64545' }}>{count('FULL')}</b><span>Đầy (≥ ngưỡng đầy)</span></div>
        <div className="kpi"><b style={{ color: '#e0a100' }}>{count('WARN')}</b><span>Sắp đầy</span></div>
        <div className="kpi"><b style={{ color: '#495057' }}>{count('OFFLINE')}</b><span>Mất kết nối</span></div>
        <div className="kpi"><b>{alerts?.length ?? 0}</b><span>Cảnh báo đang mở</span></div>
      </div>

      <div className="card"><h2>Bản đồ thùng rác</h2><BinMap bins={bins} /></div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2>Danh sách thu gom</h2>
          <button onClick={exportCsv}>Xuất CSV 7 ngày</button>
        </div>
        <div className="table-box">
          <table>
            <thead><tr>{binTable.th('rank', '#')}{binTable.th('name', 'Thùng')}{binTable.th('area', 'Khu vực')}{binTable.th('state', 'Trạng thái')}
              {binTable.th('fill', 'Mức đầy')}{binTable.th('rate', 'Tốc độ')}{binTable.th('eta', 'Dự kiến đầy')}{binTable.th('collected', 'Lần thu gần nhất')}{binTable.th('seen', 'Cập nhật')}{binTable.th('source', 'Nguồn')}</tr></thead>
            <tbody>
              {binTable.sorted.map((b) => (
                <tr key={b.id}>
                  <td>{rank.get(b.id)}</td>
                  <td><Link href={`/bins/${b.id}`}>{b.name}</Link><div className="muted">{b.code}</div></td>
                  <td>{b.area_name ?? '—'}</td>
                  <td><StateBadge state={b.state} />{b.open_alerts.includes('SENSOR_FAULT') && <div className="muted">⚠ cảm biến</div>}{b.lid_open && <div className="muted">nắp đang mở</div>}</td>
                  <td><FillBar fill={b.fill_pct} warn={b.warn_pct} full={b.full_pct} /></td>
                  <td>{b.rate_pct_h === null ? '—' : `${b.rate_pct_h} %/giờ`}</td>
                  <td>{fmtEta(b)}</td>
                  <td>{b.last_collected_at ? <>{fmtAgo(b.last_collected_at)}{b.last_collected_pct !== null && <span className="muted"> (thu {b.last_collected_pct}%)</span>}</> : '—'}</td>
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
            <div className="table-box">
            <table>
              <thead><tr>{areaTable.th('area', 'Khu vực')}{areaTable.th('bins', 'Số thùng')}{areaTable.th('fill', 'Đầy TB')}
                {areaTable.th('rate', 'Tốc độ TB')}{areaTable.th('coll', 'Thu gom 7 ngày')}</tr></thead>
              <tbody>
                {areaTable.sorted.map((a) => (
                  <tr key={a.area}><td>{a.area}</td><td>{a.bins}</td><td>{fmtPct(a.avg_fill)}</td>
                    <td>{a.avg_rate_pct_h === null ? '—' : `${a.avg_rate_pct_h} %/giờ`}</td><td>{a.collections_7d}</td></tr>
                ))}
              </tbody>
            </table>
            </div>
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

      <div className="card">
        <h2>Bất thường ({anomalyTable.sorted.length})</h2>
        <p className="muted">Cảm biến nghi ngờ (3 mẫu SUSPECT liên tiếp khi nắp đóng), giảm bất thường (mức đầy giảm nhưng chưa tới ngưỡng tính là thu gom), mất kết nối.</p>
        {!anomalyTable.sorted.length ? <p className="muted">Không có trường hợp bất thường.</p> : (
          <div className="table-box">
            <table>
              <thead><tr>{anomalyTable.th('type', 'Loại')}{anomalyTable.th('bin', 'Thùng')}{anomalyTable.th('code', 'Mã')}{anomalyTable.th('at', 'Từ lúc')}<th>Nguyên nhân và số liệu đo</th><th /></tr></thead>
              <tbody>
                {anomalyTable.sorted.map((a) => (
                  <tr key={a.id}>
                    <td><span className={`badge s-${a.type}`}>{ALERT_LABEL[a.type] ?? a.type}</span></td>
                    <td><Link href={`/bins/${a.bin_id}`}>{a.bin_name}</Link></td>
                    <td>{a.bin_code}</td>
                    <td>{fmtTime(a.created_at)}</td>
                    <td style={{ minWidth: 260 }}>{a.detail ?? <span className="muted">Không có số liệu (cảnh báo tạo trước khi có tính năng này)</span>}</td>
                    <td><button onClick={() => resolve(a.id)}>Đã xử lý</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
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
