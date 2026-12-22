'use client';
import { type FormEvent, useState } from 'react';
import { Shell, StateBadge } from '@/components/Shell';
import { api, type Bin, useLive, useSocket } from '@/lib/api';

type Area = { id: number; name: string; description: string; center_lat: number | null; center_lng: number | null };
type UserRow = { id: number; name: string; email: string; role: string };

const num = (v: FormDataEntryValue | null) => (v === null || v === '' ? null : Number(v));

export default function AdminPage() {
  return <Shell adminOnly><Admin /></Shell>;
}

function Admin() {
  const { data: bins, reload: reloadBins } = useLive<Bin[]>('/bins?all=1');
  const { data: areas, reload: reloadAreas } = useLive<Area[]>('/areas');
  const { data: users, reload: reloadUsers } = useLive<UserRow[]>('/users');
  const [editing, setEditing] = useState<Bin | null>(null);
  const [editingArea, setEditingArea] = useState<Area | null>(null);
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
      code: f.get('code'), name: f.get('name'), area_id: num(f.get('area_id')), lat: num(f.get('lat')), lng: num(f.get('lng')),
      height_cm: num(f.get('height_cm')), full_dist_cm: num(f.get('full_dist_cm')), warn_pct: num(f.get('warn_pct')),
      full_pct: num(f.get('full_pct')), period_s: num(f.get('period_s')), source: f.get('source'),
      status: f.get('status') ?? 'ACTIVE', image_url: f.get('image_url') || null,
    };
    const form = e.currentTarget;
    run(async () => {
      if (editing) await api(`/bins/${editing.id}`, { method: 'PUT', json: body });
      else await api('/bins', { method: 'POST', json: body });
      setEditing(null);
      form.reset();
      reloadBins();
    });
  }

  function saveArea(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { name: f.get('name'), description: f.get('description') ?? '', center_lat: num(f.get('lat')), center_lng: num(f.get('lng')) };
    const form = e.currentTarget;
    run(async () => {
      if (editingArea) await api(`/areas/${editingArea.id}`, { method: 'PUT', json: body });
      else await api('/areas', { method: 'POST', json: body });
      setEditingArea(null);
      form.reset();
      reloadAreas();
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
        <form className="form" onSubmit={saveBin} key={b?.id ?? 'new'}>
          <label>Mã thùng (= tài khoản MQTT)<input name="code" required defaultValue={b?.code} disabled={!!b} pattern="[A-Za-z0-9_\-]{1,32}" /></label>
          <label>Tên<input name="name" required defaultValue={b?.name} /></label>
          <label>Khu vực<select name="area_id" defaultValue={b?.area_id ?? ''}>
            <option value="">— chưa gán —</option>{areas?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select></label>
          <label>Vĩ độ<input name="lat" type="number" step="any" defaultValue={b?.lat ?? ''} /></label>
          <label>Kinh độ<input name="lng" type="number" step="any" defaultValue={b?.lng ?? ''} /></label>
          <label>Khoảng cách tới đáy khi rỗng (cm)<input name="height_cm" type="number" step="0.1" required defaultValue={b?.height_cm ?? 50} /></label>
          <label>Khoảng cách tới vạch đầy (cm)<input name="full_dist_cm" type="number" step="0.1" required defaultValue={b?.full_dist_cm ?? 10} /></label>
          <label>Ngưỡng sắp đầy (%)<input name="warn_pct" type="number" required defaultValue={b?.warn_pct ?? 70} /></label>
          <label>Ngưỡng đầy (%)<input name="full_pct" type="number" required defaultValue={b?.full_pct ?? 85} /></label>
          <label>Chu kỳ gửi (giây)<input name="period_s" type="number" required defaultValue={b?.period_s ?? 60} /></label>
          <label>Nguồn<select name="source" defaultValue={b?.source ?? 'REAL'}><option value="REAL">Thùng thật</option><option value="SIMULATED">Mô phỏng</option></select></label>
          {b && <label>Hiển thị<select name="status" defaultValue={b.status}><option value="ACTIVE">Đang dùng</option><option value="HIDDEN">Ẩn</option></select></label>}
          <label>Ảnh minh hoạ (URL)<input name="image_url" type="url" defaultValue={b?.image_url ?? ''} /></label>
          <div className="row">
            <button className="primary">{b ? 'Lưu' : 'Thêm'}</button>
            {b && <button type="button" onClick={() => setEditing(null)}>Huỷ</button>}
          </div>
        </form>
      </div>

      <div className="card">
        <h2>Danh sách thùng</h2>
        <div className="scroll">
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
                    {bin.status === 'ACTIVE' && <button className="danger" onClick={() => run(async () => { await api(`/bins/${bin.id}`, { method: 'DELETE' }); reloadBins(); })}>Ẩn</button>}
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
      </div>

      <div className="grid">
        <div className="card">
          <h2>{editingArea ? `Sửa khu vực ${editingArea.name}` : 'Khu vực'}</h2>
          <form className="form" onSubmit={saveArea} key={editingArea?.id ?? 'new'}>
            <label>Tên<input name="name" required defaultValue={editingArea?.name} /></label>
            <label>Mô tả<input name="description" defaultValue={editingArea?.description} /></label>
            <label>Vĩ độ tâm<input name="lat" type="number" step="any" defaultValue={editingArea?.center_lat ?? ''} /></label>
            <label>Kinh độ tâm<input name="lng" type="number" step="any" defaultValue={editingArea?.center_lng ?? ''} /></label>
            <div className="row"><button className="primary">{editingArea ? 'Lưu' : 'Thêm'}</button>
              {editingArea && <button type="button" onClick={() => setEditingArea(null)}>Huỷ</button>}</div>
          </form>
          <table style={{ marginTop: 12 }}><tbody>
            {areas?.map((a) => <tr key={a.id}><td>{a.name}</td><td className="muted">{a.description}</td>
              <td><button onClick={() => setEditingArea(a)}>Sửa</button></td></tr>)}
          </tbody></table>
        </div>
        <div className="card">
          <h2>Tài khoản</h2>
          <form className="form" onSubmit={saveUser}>
            <label>Tên<input name="name" required /></label>
            <label>Email<input name="email" type="email" required /></label>
            <label>Mật khẩu (≥ 8 ký tự)<input name="password" type="password" minLength={8} required /></label>
            <label>Vai trò<select name="role"><option value="COLLECTOR">Nhân viên thu gom</option><option value="ADMIN">Quản trị</option></select></label>
            <button className="primary">Tạo tài khoản</button>
          </form>
          <table style={{ marginTop: 12 }}><tbody>
            {users?.map((u) => <tr key={u.id}><td>{u.name}</td><td>{u.email}</td><td>{u.role === 'ADMIN' ? 'Quản trị' : 'Nhân viên'}</td></tr>)}
          </tbody></table>
        </div>
      </div>
    </>
  );
}
