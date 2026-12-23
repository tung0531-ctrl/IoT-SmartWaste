'use client';
import { useEffect, useState } from 'react';
import { Shell } from '@/components/Shell';
import { fmtTime, useLive } from '@/lib/api';

type Row = {
  id: number; description: string; status: keyof typeof STATUS; warning: string | null; claimed_at: string; collected_at: string | null;
  checkin_at: string | null; checkout_at: string | null; checkout_lat: number | null; checkout_lng: number | null;
  has_checkin_photo: boolean; has_checkout_photo: boolean; user_name: string; user_email: string; user_warnings: number; simulated: boolean;
};
const STATUS = {
  CLAIMED: 'Đang chờ check-in', CHECKED_IN: 'Đang đi đổ', DONE: 'Hoàn thành', EXPIRED: 'Quá 5 phút, không check-in', NO_CHECKOUT: 'Không check-out',
};
const COLOR = { CLAIMED: 'WARN', CHECKED_IN: 'WARN', DONE: 'NORMAL', EXPIRED: 'OFFLINE', NO_CHECKOUT: 'FULL' };
const Empty = () => <span className="muted">trống</span>;

// Mọi việc thu rác của sinh viên, kể cả bỏ dở. Chỉ Nhân viên HUST xem được (backend cũng chặn).
export default function HistoryPage() {
  return <Shell roles={['HUST_STAFF']}><History /></Shell>;
}

function History() {
  const { data, error } = useLive<Row[]>('/jobs');
  return (
    <>
      <h1>Lịch sử nhận việc</h1>
      {error && <div className="error">{error}</div>}
      <div className="card">
        {data && !data.length && <p className="muted">Chưa có việc nào được nhận.</p>}
        {!!data?.length && (
          <div className="table-box" style={{ maxHeight: '75vh' }}>
            <table>
              <thead><tr><th>Sinh viên</th><th>Mô tả việc</th><th>Nhận lúc</th><th>Check-in</th><th>Check-out</th><th>Kết quả</th></tr></thead>
              <tbody>
                {data.map((r) => (
                  <tr key={r.id}>
                    <td>{r.user_name}{r.simulated && <span className="muted"> (mô phỏng)</span>}<div className="muted">{r.user_email}</div>{r.user_warnings > 0 && <div className="error" style={{ margin: 0 }}>⚠ {r.user_warnings} cảnh báo</div>}</td>
                    <td style={{ minWidth: 220 }}>{r.description}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtTime(r.claimed_at)}</td>
                    <td>{r.checkin_at ? fmtTime(r.checkin_at) : <Empty />}<Photo id={r.id} kind="checkin" exists={r.has_checkin_photo} /></td>
                    <td>{r.checkout_at ? fmtTime(r.checkout_at) : <Empty />}
                      <div>Tọa độ: {r.checkout_lat !== null
                        ? <a href={`https://www.openstreetmap.org/?mlat=${r.checkout_lat}&mlon=${r.checkout_lng}#map=18/${r.checkout_lat}/${r.checkout_lng}`} target="_blank" rel="noreferrer">{r.checkout_lat.toFixed(5)}, {r.checkout_lng!.toFixed(5)}</a>
                        : <Empty />}</div>
                      <Photo id={r.id} kind="checkout" exists={r.has_checkout_photo} /></td>
                    <td><span className={`badge s-${COLOR[r.status]}`}>{STATUS[r.status]}</span>{r.warning && <div className="error" style={{ margin: '4px 0 0' }}>⚠ {r.warning}</div>}</td>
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

// Ảnh cần token nên không dùng thẳng <img src="/api/...">; chỉ tải khi bấm xem
function Photo({ id, kind, exists }: { id: number; kind: 'checkin' | 'checkout'; exists: boolean }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  if (!exists) return <div>Ảnh: <Empty /></div>;
  async function load() {
    const res = await fetch(`/api/jobs/${id}/photo/${kind}`, { headers: { authorization: `Bearer ${sessionStorage.getItem('token')}` } });
    if (!res.ok) return setError('Không tải được ảnh');
    setUrl(URL.createObjectURL(await res.blob()));
  }
  return (
    <div>
      <button className="link" onClick={() => (url ? setUrl('') : load())}>{url ? 'Ẩn ảnh' : 'Xem ảnh'}</button>
      {error && <span className="error"> {error}</span>}
      {url && <img src={url} alt={kind === 'checkin' ? 'Ảnh lúc check-in tại thùng' : 'Ảnh lúc check-out tại điểm đổ'} style={{ display: 'block', width: 240, marginTop: 4, borderRadius: 6 }} />}
    </div>
  );
}
