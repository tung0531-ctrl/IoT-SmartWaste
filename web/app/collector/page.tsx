'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { BinMap } from '@/components/BinMap';
import { Countdown, JobCard } from '@/components/JobCard';
import { FillBar, Shell, StateBadge } from '@/components/Shell';
import { api, type Bin, fmtAgo, fmtEta, getUser, isHust, type Job, type Place, type RoutePlan, useLive } from '@/lib/api';

const PAGE_SIZE = 10;
const NO_AREA = '— chưa gán —';
const km = (m: number) => `${(m / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km`;
const minutes = (s: number) => {
  const m = Math.round(s / 60);
  return m < 60 ? `${m} phút` : `${Math.floor(m / 60)} giờ ${m % 60} phút`;
};

// Trang thu gom cho nhân viên và quản trị: bản đồ và danh sách mọi thùng đang dùng (không gồm thùng ẩn),
// lọc theo khu vực, sắp theo mức đầy, chia trang, tìm đường tối ưu qua các thùng đang hiện. Xác nhận đã thu ở trang chi tiết thùng.
// Bản HUST: thêm vị trí cần đổ; sinh viên nhận việc ở thùng đỏ, đang có việc thì bản đồ chỉ còn thùng đó và điểm đổ.
export default function CollectorPage() {
  return <Shell><Collector /></Shell>;
}

function Collector() {
  const role = getUser()!.role; // Shell đã chặn khi chưa đăng nhập
  const hust = isHust(role), student = role === 'STUDENT';
  const { data, error, reload } = useLive<{ items: Bin[] }>('/priority');
  const { data: job, reload: reloadJob } = useLive<Job | null>(student ? '/jobs/current' : null);
  const [notice, setNotice] = useState('');
  const [claiming, setClaiming] = useState(false);
  const lastJob = useRef<number | null>(null);
  useEffect(() => { // việc biến mất mà không phải do vừa check-out xong: đã quá hạn
    if (job) lastJob.current = job.id;
    else if (lastJob.current) { lastJob.current = null; setNotice('Việc bạn nhận đã quá hạn.'); }
  }, [job]);
  const [area, setArea] = useState('');
  const [order, setOrder] = useState<'priority' | 'desc' | 'asc'>('priority');
  const [page, setPage] = useState(1);
  const [planning, setPlanning] = useState(false);
  const [start, setStart] = useState<Place | null>(null);
  const [end, setEnd] = useState<Place | null>(null);
  const [picking, setPicking] = useState<'start' | 'end' | null>(null);
  const [route, setRoute] = useState<RoutePlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [routeError, setRouteError] = useState('');
  const mapCard = useRef<HTMLDivElement>(null);
  const search = useRef(0); // bỏ kết quả của lần tìm cũ khi người dùng đã đổi điểm hoặc bộ lọc

  const items = data?.items ?? [];
  const areas = [...new Set(items.map((b) => b.area_name ?? NO_AREA))].sort((a, b) => a.localeCompare(b, 'vi'));
  const filtered = items.filter((b) => !area || (b.area_name ?? NO_AREA) === area);
  // Thùng chưa có số đo luôn xếp cuối
  const sorted = order === 'priority' ? filtered : [...filtered].sort((a, b) =>
    a.fill_pct === null ? 1 : b.fill_pct === null ? -1 : order === 'asc' ? a.fill_pct - b.fill_pct : b.fill_pct - a.fill_pct);
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const shown = sorted.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const located = filtered.filter((b) => b.lat !== null && b.lng !== null);
  const stops = located.filter((b) => b.id !== start?.binId && b.id !== end?.binId);
  const names = route && start && end
    ? [start.label, ...route.order.map((id) => items.find((b) => b.id === id)?.name ?? `Thùng #${id}`), end.label] : [];

  async function claim(b: Bin) {
    setClaiming(true);
    setNotice('');
    try {
      await api(`/bins/${b.id}/claim`, { method: 'POST' });
      closePlanner();
      scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      setNotice((e as Error).message);
    }
    await Promise.all([reloadJob(), reload()]);
    setClaiming(false);
  }
  const jobBin = job && items.find((b) => b.id === job.bin_id);

  function closePlanner() {
    clearRoute();
    setPicking(null);
    setStart(null);
    setEnd(null);
    setPlanning(false);
  }
  function clearRoute() {
    search.current++;
    setRoute(null);
    setBusy(false);
    setRouteError('');
  }
  function setPlace(which: 'start' | 'end', place: Place | null) {
    (which === 'start' ? setStart : setEnd)(place);
    setPicking(null);
    clearRoute();
  }
  async function findRoute() {
    if (!start || !end) return;
    clearRoute();
    const id = search.current;
    setBusy(true);
    try {
      const plan = await api<RoutePlan>('/route', { method: 'POST', json: {
        start: { lat: start.lat, lng: start.lng }, end: { lat: end.lat, lng: end.lng }, bin_ids: stops.map((b) => b.id),
      } });
      if (id === search.current) setRoute(plan);
    } catch (e) {
      if (id === search.current) setRouteError((e as Error).message);
    }
    if (id === search.current) setBusy(false);
  }
  const placeField = (which: 'start' | 'end', label: string, place: Place | null) => (
    <div>
      <label>{label}
        <select value={place ? place.binId ?? 'map' : ''} onChange={(e) => {
          const b = located.find((x) => x.id === Number(e.target.value));
          if (e.target.value !== 'map') setPlace(which, b ? { lat: b.lat!, lng: b.lng!, label: b.name, binId: b.id } : null);
        }}>
          <option value="">— chọn thùng —</option>
          {place && !place.binId && <option value="map">{place.label}</option>}
          {[...located].sort((x, y) => x.code.localeCompare(y.code, 'vi', { numeric: true })).map((b) => <option key={b.id} value={b.id}>{b.name} ({b.code})</option>)}
        </select>
      </label>
      <button type="button" style={{ marginTop: 6 }} aria-pressed={picking === which} onClick={() => setPicking(picking === which ? null : which)}>
        {picking === which ? 'Bấm vào bản đồ… (huỷ)' : 'Chọn trên bản đồ'}
      </button>
    </div>
  );

  return (
    <>
      <h1>Thu gom</h1>
      {error && <div className="error">{error}</div>}
      {notice && <div className="card" role="status">{notice}</div>}
      {job && <JobCard key={job.id} job={job} onChange={reloadJob} onDone={(message) => { lastJob.current = null; setNotice(message); reloadJob(); reload(); }} />}
      <div className="card" ref={mapCard}>
        <h2>{job ? 'Thùng của bạn và điểm đổ' : 'Bản đồ thùng rác'}</h2>
        <BinMap bins={job ? (jobBin ? [jobBin] : []) : filtered} height={planning ? 440 : 300} fitKey={job ? `job-${job.id}` : area}
          dump={job ? { lat: job.dump_lat, lng: job.dump_lng, label: job.dump_name } : null} route={route} start={start} end={end}
          onPick={picking ? (p) => setPlace(picking, { ...p, label: `Điểm trên bản đồ (${p.lat.toFixed(4)}, ${p.lng.toFixed(4)})` }) : undefined} />
        {planning && (
          <div style={{ marginTop: 12 }}>
            <div className="form" style={{ alignItems: 'start' }}>
              {placeField('start', 'Điểm bắt đầu', start)}
              {placeField('end', 'Điểm kết thúc', end)}
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="primary" disabled={!start || !end || busy} onClick={findRoute}>{busy ? 'Đang tìm…' : 'Tìm đường'}</button>
              <button onClick={closePlanner}>Đóng</button>
              <span className="muted">Đi qua {located.length} thùng đang hiện ({area || 'tất cả khu vực'}).
                {filtered.length > located.length && ` Bỏ qua ${filtered.length - located.length} thùng chưa có tọa độ: ${filtered.filter((b) => !located.includes(b)).map((b) => b.name).join(', ')}.`}</span>
            </div>
            {routeError && <div className="error" role="alert">{routeError}</div>}
            {route && (
              <div style={{ marginTop: 12 }} aria-live="polite">
                <p style={{ margin: '0 0 6px' }}><b>{km(route.distance_m)}</b> · khoảng <b>{minutes(route.duration_s)}</b> chạy xe · {route.exact
                  ? 'thứ tự chắc chắn tối ưu' : 'thứ tự tốt nhất tìm được (nhiều thùng, không chứng minh được là tối ưu tuyệt đối)'}</p>
                <div className="table-box" style={{ maxHeight: 300 }}>
                  <table>
                    <thead><tr><th>Thứ tự</th><th>Điểm</th><th>Chặng tới đây</th></tr></thead>
                    <tbody>
                      {names.map((name, i) => (
                        <tr key={i}>
                          <td>{i === 0 ? 'Đầu' : i === names.length - 1 ? 'Cuối' : i}</td><td>{name}</td>
                          <td>{i === 0 ? '—' : `${km(route.legs[i - 1].distance_m)} · ${minutes(route.legs[i - 1].duration_s)}`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="muted">Thời gian chưa tính kẹt xe và lúc dừng đổ rác. Tuyến đường: <a href="https://project-osrm.org" target="_blank" rel="noreferrer">OSRM</a>, dữ liệu © OpenStreetMap (ODbL).</p>
              </div>
            )}
          </div>
        )}
      </div>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Danh sách các thùng ({sorted.length})</h2>
          <button className="primary" disabled={!!job} onClick={() => {
            setPlanning(true);
            setTimeout(() => mapCard.current?.scrollIntoView()); // chờ phần chọn điểm hiện ra rồi mới cuộn, nếu không sẽ lệch
          }}>Tìm đường tối ưu</button>
        </div>
        <div className="row" style={{ marginBottom: 8 }}>
          <label>Khu vực{' '}
            <select value={area} onChange={(e) => {
              setArea(e.target.value); setPage(1); clearRoute();
              // giữ điểm chọn trên bản đồ (vd. bãi xe), bỏ thùng có thể đã ra ngoài bộ lọc
              if (start?.binId) setStart(null);
              if (end?.binId) setEnd(null);
            }}>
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
                  <td><Link href={`/bins/${b.id}`}>{b.name}</Link><div className="muted">{b.code} · {b.area_name ?? NO_AREA}</div>
                    {hust && <div className="muted">Đổ tại: {b.dump_name ? `${b.dump_name} (${b.dump_lat}, ${b.dump_lng})` : 'chưa khai báo'}</div>}</td>
                  <td><StateBadge state={b.state} /></td>
                  <td><FillBar fill={b.fill_pct} warn={b.warn_pct} full={b.full_pct} /></td>
                  <td className="muted">đầy {fmtEta(b)} · {fmtAgo(b.last_seen)}</td>
                  {hust && <td>
                    {job?.bin_id === b.id ? <button className="primary" disabled><Countdown job={job} /></button>
                      : b.state !== 'FULL' ? null
                      : b.job_taken ? <button disabled>Đã có người nhận</button>
                      : student && <button className="primary" disabled={!!job || claiming} onClick={() => claim(b)}>Nhận việc này</button>}
                  </td>}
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
