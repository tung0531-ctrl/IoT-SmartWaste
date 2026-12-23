'use client';
import { type FormEvent, useState } from 'react';
import { Shell, StateBadge } from '@/components/Shell';
import { api, type Bin, getUser, isHust, type Role, ROLE_LABEL, useLive, useSocket } from '@/lib/api';

type Area = { id: number; name: string };
type UserRow = { id: number; name: string; email: string; role: Role; simulated: boolean };
type DeletedBin = { id: number; code: string; name: string; deleted_at: string };

const num = (v: FormDataEntryValue | null) => (v === null || v === '' ? null : Number(v));

export default function AdminPage() {
  return <Shell roles={['ADMIN', 'HUST_STAFF']}><Admin /></Shell>;
}

function Admin() {
  const { data: bins, reload: reloadBins } = useLive<Bin[]>('/bins?all=1');
  const { data: deleted, reload: reloadDeleted } = useLive<DeletedBin[]>('/bins/deleted');
  const { data: areas, reload: reloadAreas } = useLive<Area[]>('/areas');
  const { data: users, reload: reloadUsers } = useLive<UserRow[]>('/users');
  const hust = isHust(getUser()!.role); // Shell đã chặn khi chưa đăng nhập
  const [editing, setEditing] = useState<Bin | null>(null);
  const [error, setError] = useState('');
  const [replies, setReplies] = useState<string[]>([]);

  useSocket((msg) => {
    if (msg.type !== 'reply') return;
    const bin = bins?.find((b) => b.id === msg.bin_id);
    setReplies((r) => [`${new Date().toLocaleTimeString('vi-VN')} ${bin?.code ?? msg.bin_id}: ${JSON.stringify(msg.data)}`, ...r].slice(0, 8));
    reloadBins();
  });

  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    try { await fn(); } catch (e) { setError((e as Error).message); }
  };

  function saveBin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      code: f.get('code'), name: f.get('name'), area_name: String(f.get('area_name') ?? '').trim() || null, lat: num(f.get('lat')), lng: num(f.get('lng')),
      height_cm: num(f.get('height_cm')), full_dist_cm: num(f.get('full_dist_cm')), warn_pct: num(f.get('warn_pct')),
      full_pct: num(f.get('full_pct')), period_s: num(f.get('period_s')),
      sample_s: num(f.get('sample_s')), change_pct: num(f.get('change_pct')), jump_pct: num(f.get('jump_pct')),
      confirm_pct: num(f.get('confirm_pct')), tolerance_cm: num(f.get('tolerance_cm')), drop_pct: num(f.get('drop_pct')), source: f.get('source'),
      status: f.get('status') ?? 'ACTIVE', site: f.get('site'),
      dump_name: f.get('dump_name') || null, dump_lat: num(f.get('dump_lat')), dump_lng: num(f.get('dump_lng')), camera_url: f.get('camera_url') || null,
    };
    const form = e.currentTarget;
    run(async () => {
      if (editing) await api(`/bins/${editing.id}`, { method: 'PUT', json: body });
      else await api('/bins', { method: 'POST', json: body });
      setEditing(null);
      form.reset();
      reloadBins(); reloadAreas();
    });
  }

  function saveUser(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const form = e.currentTarget;
    run(async () => {
      await api('/users', { method: 'POST', json: Object.fromEntries(f) });
      form.reset();
      reloadUsers();
    });
  }

  const command = (bin: Bin, cmd: string, target?: string) =>
    run(() => api(`/bins/${bin.id}/command`, { method: 'POST', json: { cmd, target } }));

  const b = editing;
  return (
    <>
      <h1>Quản trị</h1>
      {error && <div className="card error">{error}</div>}

      <div className="card">
        <h2>{b ? `Sửa thùng ${b.code}` : 'Thêm thùng'}</h2>
        <form onSubmit={saveBin} key={b?.id ?? 'new'}>
          <h3 className="group">Thông tin thùng</h3>
          <div className="form">
            <label>Mã thùng (= tài khoản MQTT)<input name="code" required defaultValue={b?.code} disabled={!!b} pattern="[A-Za-z0-9_\-]{1,32}" /></label>
            <label>Tên<input name="name" required defaultValue={b?.name} /></label>
            <label>Khu vực (chọn hoặc gõ tên mới)<input name="area_name" list="area-list" defaultValue={b?.area_name ?? ''} placeholder="— chưa gán —" /></label>
            <datalist id="area-list">{areas?.map((a) => <option key={a.id} value={a.name} />)}</datalist>
            <label>Vĩ độ<input name="lat" type="number" step="any" defaultValue={b?.lat ?? ''} /></label>
            <label>Kinh độ<input name="lng" type="number" step="any" defaultValue={b?.lng ?? ''} /></label>
            <label>Nguồn<select name="source" defaultValue={b?.source ?? 'REAL'}><option value="REAL">Thùng thật</option><option value="SIMULATED">Mô phỏng</option></select></label>
            <label>Phiên bản<select name="site" defaultValue={b?.site ?? (hust ? 'HUST' : 'PUBLIC')}><option value="PUBLIC">Bên ngoài</option><option value="HUST">HUST only</option></select></label>
            {b && <label>Hiển thị<select name="status" defaultValue={b.status}><option value="ACTIVE">Đang dùng</option><option value="HIDDEN">Ẩn</option></select></label>}
          </div>
          <h3 className="group">Thùng HUST: vị trí cần đổ và camera</h3>
          <div className="form">
            <label>Tên vị trí cần đổ<input name="dump_name" maxLength={100} defaultValue={b?.dump_name ?? ''} /></label>
            <label>Vĩ độ điểm đổ<input name="dump_lat" type="number" step="any" defaultValue={b?.dump_lat ?? ''} /></label>
            <label>Kinh độ điểm đổ<input name="dump_lng" type="number" step="any" defaultValue={b?.dump_lng ?? ''} /></label>
            <label>Địa chỉ ảnh camera<input name="camera_url" type="url" defaultValue={b?.camera_url ?? ''} placeholder="http://192.168.0.105:8080/shot.jpg" /></label>
          </div>
          <h3 className="group">Hiệu chuẩn và ngưỡng</h3>
          <div className="form">
            <label>Khoảng cách tới đáy khi rỗng (cm)<input name="height_cm" type="number" step="0.1" required defaultValue={b?.height_cm ?? 50} /></label>
            <label>Khoảng cách tới vạch đầy (cm)<input name="full_dist_cm" type="number" step="0.1" required defaultValue={b?.full_dist_cm ?? 2} /></label>
            <label>Ngưỡng sắp đầy (%)<input name="warn_pct" type="number" required defaultValue={b?.warn_pct ?? 30} /></label>
            <label>Ngưỡng đầy (%)<input name="full_pct" type="number" required defaultValue={b?.full_pct ?? 80} /></label>
          </div>
          <h3 className="group">Thông số đo và gửi</h3>
          <div className="form">
            <label>Đo mỗi (giây)<input name="sample_s" type="number" min="2" required defaultValue={b?.sample_s ?? 10} /></label>
            <label>Chu kỳ gửi (giây)<input name="period_s" type="number" required defaultValue={b?.period_s ?? 60} /></label>
            <label>Gửi ngay khi mức đầy đổi từ (%)<input name="change_pct" type="number" step="0.1" min="1" required defaultValue={b?.change_pct ?? 5} /></label>
            <label>Mức nhảy cần xác nhận khi nắp không mở (%)<input name="jump_pct" type="number" step="0.1" min="5" required defaultValue={b?.jump_pct ?? 30} /></label>
            <label>Mẫu xác nhận lệch dưới (%)<input name="confirm_pct" type="number" step="0.1" min="1" required defaultValue={b?.confirm_pct ?? 5} /></label>
            <label>Sai số cho phép gần hơn vạch đầy (cm)<input name="tolerance_cm" type="number" step="0.1" min="0" required defaultValue={b?.tolerance_cm ?? 5} /></label>
            <label>Giảm từ ngần này thì tính là đã thu gom (%)<input name="drop_pct" type="number" step="0.1" min="5" required defaultValue={b?.drop_pct ?? 30} /></label>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="primary">{b ? 'Lưu' : 'Thêm'}</button>
            {b && <button type="button" onClick={() => setEditing(null)}>Huỷ</button>}
          </div>
        </form>
      </div>

      <div className="card">
        <h2>Danh sách thùng</h2>
        <div className="table-box">
          <table>
            <thead><tr><th>Mã</th><th>Tên</th><th>Khu vực</th><th>Trạng thái</th><th>Hiệu chuẩn</th><th>Ngưỡng</th><th></th></tr></thead>
            <tbody>
              {bins?.map((bin) => (
                <tr key={bin.id} style={{ opacity: bin.status === 'HIDDEN' ? 0.5 : 1 }}>
                  <td>{bin.code}</td><td>{bin.name}{bin.status === 'HIDDEN' && ' (ẩn)'}</td><td>{bin.area_name ?? '—'}</td>
                  <td><StateBadge state={bin.state} /></td>
                  <td>{bin.height_cm} / {bin.full_dist_cm} cm</td><td>{bin.warn_pct}% / {bin.full_pct}%</td>
                  <td className="row">
                    <button onClick={() => { setEditing(bin); scrollTo({ top: 0, behavior: 'smooth' }); }}>Sửa</button>
                    <button onClick={() => run(async () => {
                      await api(`/bins/${bin.id}/visibility`, { method: 'POST', json: { hidden: bin.status === 'ACTIVE' } });
                      reloadBins();
                    })}>{bin.status === 'ACTIVE' ? 'Ẩn' : 'Hiện lại'}</button>
                    <button className="danger" onClick={() => confirm(`Xoá thùng ${bin.code}? Lịch sử vẫn được giữ, khôi phục được ở mục "Thùng đã xoá".`) && run(async () => {
                      await api(`/bins/${bin.id}`, { method: 'DELETE' });
                      if (editing?.id === bin.id) setEditing(null);
                      reloadBins(); reloadDeleted();
                    })}>Xoá</button>
                    {bin.source === 'REAL' && bin.status === 'ACTIVE' && <>
                      <button onClick={() => command(bin, 'ping')}>Ping</button>
                      <button onClick={() => command(bin, 'calibrate', 'empty')} title="Thùng rỗng, nắp đóng">Đo mốc rỗng</button>
                      <button onClick={() => command(bin, 'calibrate', 'full')} title="Đặt vật phẳng ở vạch đầy, nắp đóng">Đo mốc đầy</button>
                    </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!!replies.length && <><h2 style={{ marginTop: 12 }}>Phản hồi từ thiết bị</h2>{replies.map((r) => <div key={r} className="muted">{r}</div>)}</>}
        {!!deleted?.length && <>
          <h2 style={{ marginTop: 12 }}>Thùng đã xoá</h2>
          <table><tbody>{deleted.map((d) => (
            <tr key={d.id}>
              <td>{d.code}</td><td>{d.name}</td><td className="muted">xoá lúc {new Date(d.deleted_at).toLocaleString('vi-VN')}</td>
              <td><button onClick={() => run(async () => {
                await api(`/bins/${d.id}/restore`, { method: 'POST' });
                reloadBins(); reloadDeleted();
              })}>Khôi phục</button></td>
            </tr>
          ))}</tbody></table>
        </>}
      </div>

        <div className="card">
          <h2>Tài khoản</h2>
          <form className="form" onSubmit={saveUser}>
            <label>Tên<input name="name" required /></label>
            <label>Email<input name="email" type="email" required /></label>
            <label>Mật khẩu (≥ 8 ký tự)<input name="password" type="password" minLength={8} required /></label>
            <label>Vai trò<select name="role">{(hust ? ['STUDENT', 'HUST_STAFF'] as const : ['COLLECTOR', 'ADMIN', 'HUST_STAFF'] as const).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></label>
            <button className="primary">Tạo tài khoản</button>
          </form>
          <div className="table-box" style={{ marginTop: 12 }}><table><tbody>
            {users?.map((u) => <tr key={u.id}><td>{u.name}</td><td>{u.email}</td><td>{ROLE_LABEL[u.role]}{u.simulated && <span className="muted"> (mô phỏng)</span>}</td></tr>)}
          </tbody></table></div>
        </div>
    </>
  );
}
