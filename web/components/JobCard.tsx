'use client';
import { useEffect, useMemo, useState } from 'react';
import { api, type Job } from '@/lib/api';

// Đếm ngược mm:ss. Tính từ số ms còn lại do server gửi nên không phụ thuộc đồng hồ của điện thoại.
export function Countdown({ job }: { job: Job }) {
  const until = useMemo(() => Date.now() + job.remaining_ms, [job]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  const s = Math.max(0, Math.ceil((until - now) / 1000));
  return <>{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</>;
}

// Thu nhỏ ảnh trước khi gửi (ảnh điện thoại 5–10 MB); vẽ lại cũng bỏ luôn thông tin kèm trong ảnh
async function toJpegBase64(file: File) {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
}

const locate = () => new Promise<{ lat: number; lng: number }>((resolve, reject) => {
  if (!window.isSecureContext) {
    return reject(new Error(`Trình duyệt chỉ cho lấy vị trí qua HTTPS. Mở https://${location.hostname}:3443 rồi gửi lại.`));
  }
  navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
    (e) => reject(new Error(e.code === e.PERMISSION_DENIED ? 'Bạn chưa cho phép lấy vị trí.' : 'Không lấy được vị trí, thử lại ở chỗ thoáng.')),
    { enableHighAccuracy: true, timeout: 15_000 });
});

// Việc sinh viên đang nhận: hướng dẫn theo từng bước và gửi check-out
export function JobCard({ job, onChange, onDone }: { job: Job; onChange: () => void; onDone: (message: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [noGps, setNoGps] = useState(false);
  const checkedIn = job.status === 'CHECKED_IN';

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await fn(); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  const checkout = (withoutGps: boolean) => run(async () => {
    const at = withoutGps ? null : await locate().catch((e) => { setNoGps(true); throw e; });
    const { warning } = await api<{ warning: string | null }>('/jobs/checkout', { method: 'POST', json: { photo: await toJpegBase64(file!), at } });
    onDone(warning ? `Đã check-out, có 1 cảnh báo: ${warning}.` : 'Hoàn thành. Cảm ơn bạn!');
  });
  const simulate = (action: string) => run(async () => {
    await api('/jobs/simulate', { method: 'POST', json: { action } });
    onChange();
  });

  return (
    <div className="card job" aria-live="polite">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>Việc của bạn</h2>
        <b className="clock"><Countdown job={job} /></b>
      </div>
      <p>{job.description}</p>
      {!checkedIn && !job.collected && <p><b>Bước 1.</b> Tới thùng, lấy hết rác rồi đóng nắp. Chờ còi kêu, đèn vàng và xanh cùng sáng (khoảng 10 giây). Mức đầy phải về xanh mới được ghi nhận.</p>}
      {!checkedIn && job.collected && <p><b>Bước 2.</b> Đã ghi nhận thu rác. Bấm nút trên thùng rồi nhìn vào camera, đèn nháy 5 giây là chụp.</p>}
      {checkedIn && <>
        <p><b>Bước 3.</b> Đã check-in. Mang rác tới <b>{job.dump_name}</b> (đi bộ khoảng {Math.max(1, Math.round(job.walk_s / 60))} phút), rồi chụp ảnh có mặt bạn và túi rác.</p>
        {job.capturing ? <p className="muted">Camera đang chụp, nhìn vào camera…</p>
          : !job.has_checkin_photo && <p className="error">{job.has_camera ? 'Chưa chụp được ảnh ở thùng. Bấm lại nút trên thùng nếu bạn còn ở đó.' : 'Thùng này chưa gắn camera nên không có ảnh check-in.'}</p>}
        <label>Ảnh có mặt và túi rác<input type="file" accept="image/*" capture="user" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="primary" disabled={!file || busy} onClick={() => checkout(false)}>{busy ? 'Đang gửi…' : 'Gửi vị trí và ảnh'}</button>
          {noGps && <button disabled={!file || busy} onClick={() => checkout(true)}>Gửi không có vị trí (bị 1 cảnh báo)</button>}
        </div>
      </>}
      {job.source === 'SIMULATED' && (!checkedIn || !job.has_checkin_photo) && (
        <div className="row" style={{ marginTop: 10 }}>
          <span className="muted">Thùng mô phỏng, thử không cần phần cứng:</span>
          {!checkedIn && <button disabled={busy || job.collected} onClick={() => simulate('empty')}>Giả lập đổ rác</button>}
          <button disabled={busy || !job.collected || job.capturing} onClick={() => simulate('button')}>Giả lập bấm nút</button>
        </div>
      )}
      {error && <div className="error" role="alert">{error}</div>}
    </div>
  );
}
