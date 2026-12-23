// REST API cho web dashboard và giao diện nhân viên
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { q } from './db.ts';
import { type AuthUser, hashPassword, requireAuth, signToken, verifyPassword } from './auth.ts';
import { clearConfig, publishConfig, sendCommand } from './mqtt.ts';
import { type Bin, binSummaries, getBin, priority, recordCollection } from './state.ts';
import { broadcast } from './ws.ts';
import { simCollected } from './sim.ts';
import { MAX_STOPS, planRoute } from './route.ts';

export const api = express.Router();
const TZ = () => process.env.TZ_NAME || 'Asia/Ho_Chi_Minh';
const user = (res: Response) => res.locals.user as AuthUser;
const idParam = (req: Request) => z.coerce.number().int().positive().parse(req.params.id);

const coord = (min: number, max: number) => z.number().min(min).max(max).nullable();
const binFields = z.object({
  name: z.string().trim().min(1).max(100),
  area_id: z.number().int().positive().nullable().optional(),
  area_name: z.string().trim().max(100).nullable().optional(), // gõ tên khu vực: có rồi thì dùng, chưa có thì tạo
  lat: coord(-90, 90), lng: coord(-180, 180),
  height_cm: z.number().min(5).max(400),
  full_dist_cm: z.number().min(2).max(400),
  warn_pct: z.number().int().min(1).max(99),
  full_pct: z.number().int().min(2).max(100),
  period_s: z.number().int().min(10).max(3600),
  sample_s: z.number().int().min(2).max(3600).default(10),
  change_pct: z.number().min(1).max(50).default(5),
  jump_pct: z.number().min(5).max(100).default(30),
  confirm_pct: z.number().min(1).max(50).default(5),
  tolerance_cm: z.number().min(0).max(20).default(5),
  drop_pct: z.number().min(5).max(100).default(30),
  source: z.enum(['REAL', 'SIMULATED']),
  status: z.enum(['ACTIVE', 'HIDDEN']).default('ACTIVE'),
});
const binChecks = (b: { height_cm: number; full_dist_cm: number; warn_pct: number; full_pct: number; sample_s: number; period_s: number }) =>
  b.height_cm > b.full_dist_cm + 2 && b.warn_pct < b.full_pct && b.sample_s <= b.period_s;
const BIN_RULES = 'Mốc rỗng phải xa hơn mốc đầy ít nhất 2 cm và ngưỡng sắp đầy nhỏ hơn ngưỡng đầy, chu kỳ đo không dài hơn chu kỳ gửi';
const newBin = binFields.extend({ code: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/, 'Mã thùng chỉ gồm chữ, số, - và _') })
  .refine(binChecks, BIN_RULES);
const binUpdate = binFields.refine(binChecks, BIN_RULES);

// Khu vực nhập ngay trong form thùng: ưu tiên tên (không phân biệt hoa thường), sau đó mới tới area_id
async function resolveArea(b: { area_id?: number | null; area_name?: string | null }) {
  if (b.area_name === undefined) return b.area_id ?? null;
  if (!b.area_name) return null;
  const [found] = await q<{ id: number }>('SELECT id FROM areas WHERE lower(name) = lower($1) ORDER BY id LIMIT 1', [b.area_name]);
  return found?.id ?? (await q<{ id: number }>('INSERT INTO areas (name) VALUES ($1) RETURNING id', [b.area_name]))[0].id;
}
const areaInput = z.object({
  name: z.string().trim().min(1).max(100), description: z.string().max(500).default(''),
  center_lat: coord(-90, 90), center_lng: coord(-180, 180),
});

// ---------- Đăng nhập ----------
// Chặn dò mật khẩu: tối đa 10 lần sai mỗi 15 phút cho một địa chỉ IP
const failedLogins = new Map<string, { count: number; until: number }>();

api.post('/auth/login', async (req, res) => {
  const ip = req.ip ?? '?';
  const fails = failedLogins.get(ip);
  if (fails && fails.until > Date.now() && fails.count >= 10) {
    return res.status(429).json({ error: 'Sai quá nhiều lần, thử lại sau 15 phút' });
  }
  const body = z.object({ email: z.string().max(200), password: z.string().max(200) }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Thiếu email hoặc mật khẩu' });
  const [row] = await q('SELECT * FROM users WHERE lower(email) = lower($1)', [body.data.email]);
  if (!row || !verifyPassword(body.data.password, row.password_hash)) {
    const f = fails && fails.until > Date.now() ? fails : { count: 0, until: Date.now() + 15 * 60_000 };
    failedLogins.set(ip, { ...f, count: f.count + 1 });
    return res.status(401).json({ error: 'Sai email hoặc mật khẩu' });
  }
  failedLogins.delete(ip);
  const u: AuthUser = { id: row.id, name: row.name, role: row.role };
  res.json({ token: signToken(u), user: u });
});

api.use(requireAuth());
api.get('/me', (_req, res) => res.json(user(res)));

// ---------- Thùng rác ----------
api.get('/bins', async (req, res) => {
  res.json(await binSummaries({ includeHidden: req.query.all === '1' && user(res).role === 'ADMIN' }));
});

// Thùng đã xoá mềm (để khôi phục); khai báo trước /bins/:id
api.get('/bins/deleted', requireAuth('ADMIN'), async (_req, res) => {
  res.json(await q(`SELECT id, code, name, source, deleted_at FROM bins WHERE status = 'DELETED' ORDER BY deleted_at DESC`));
});

api.get('/bins/:id', async (req, res) => {
  const [bin] = await binSummaries({ id: idParam(req), includeHidden: true });
  if (!bin) return res.status(404).json({ error: 'Không có thùng này' });
  res.json(bin);
});

api.get('/bins/:id/history', async (req, res) => {
  const id = idParam(req);
  const hours = z.coerce.number().int().min(1).max(720).catch(24).parse(req.query.hours);
  const points = await q(
    `SELECT measured_at, fill_pct, distance_cm, quality, lid_open FROM telemetry
     WHERE bin_id = $1 AND measured_at > now() - make_interval(hours => $2) ORDER BY measured_at`, [id, hours]);
  const collections = await q(
    `SELECT c.*, u.name AS user_name FROM collection_events c LEFT JOIN users u ON u.id = c.user_id
     WHERE c.bin_id = $1 AND c.collected_at > now() - make_interval(hours => $2) ORDER BY c.collected_at`, [id, hours]);
  res.json({ points, collections });
});

api.post('/bins', requireAuth('ADMIN'), async (req, res) => {
  const body = newBin.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const b = body.data;
  try {
    const [bin] = await q<Bin>(
      `INSERT INTO bins (code, name, area_id, lat, lng, height_cm, full_dist_cm, warn_pct, full_pct, period_s, source, status,
         sample_s, change_pct, jump_pct, confirm_pct, tolerance_cm, drop_pct)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING *`,
      [b.code, b.name, await resolveArea(b), b.lat, b.lng, b.height_cm, b.full_dist_cm, b.warn_pct, b.full_pct, b.period_s, b.source, b.status,
       b.sample_s, b.change_pct, b.jump_pct, b.confirm_pct, b.tolerance_cm, b.drop_pct]);
    publishConfig(bin);
    broadcast({ type: 'changed', bin_id: bin.id });
    res.status(201).json(bin);
  } catch (e: any) {
    res.status(400).json({ error: e.code === '23505' ? 'Mã thùng đã tồn tại (kể cả thùng đã xoá). Chọn mã khác hoặc khôi phục thùng cũ' : 'Không lưu được thùng (kiểm tra khu vực)' });
  }
});

api.put('/bins/:id', requireAuth('ADMIN'), async (req, res) => {
  const body = binUpdate.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const b = body.data;
  const [bin] = await q<Bin>(
    `UPDATE bins SET name = $2, area_id = $3, lat = $4, lng = $5, height_cm = $6, full_dist_cm = $7, warn_pct = $8,
       full_pct = $9, period_s = $10, source = $11, status = $12, sample_s = $13, change_pct = $14,
       jump_pct = $15, confirm_pct = $16, tolerance_cm = $17, drop_pct = $18 WHERE id = $1 AND status <> 'DELETED' RETURNING *`,
    [idParam(req), b.name, await resolveArea(b), b.lat, b.lng, b.height_cm, b.full_dist_cm, b.warn_pct, b.full_pct, b.period_s, b.source, b.status,
     b.sample_s, b.change_pct, b.jump_pct, b.confirm_pct, b.tolerance_cm, b.drop_pct]);
  if (!bin) return res.status(404).json({ error: 'Không có thùng này' });
  publishConfig(bin); // cấu hình mới đẩy xuống ESP32 qua bản tin retained
  broadcast({ type: 'changed', bin_id: bin.id });
  res.json(bin);
});

// Ẩn / hiện lại: thùng ẩn không lên dashboard và bị bỏ qua dữ liệu, nhưng vẫn sửa được trên Quản trị
api.post('/bins/:id/visibility', requireAuth('ADMIN'), async (req, res) => {
  const body = z.object({ hidden: z.boolean() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Thiếu trường hidden' });
  const [bin] = await q<Bin>(`UPDATE bins SET status = $2 WHERE id = $1 AND status <> 'DELETED' RETURNING *`,
    [idParam(req), body.data.hidden ? 'HIDDEN' : 'ACTIVE']);
  if (!bin) return res.status(404).json({ error: 'Không có thùng này' });
  publishConfig(bin); // chỉ gửi khi đang dùng
  broadcast({ type: 'changed', bin_id: bin.id });
  res.json(bin);
});

// Xoá mềm: giữ lịch sử, khôi phục được; mã của thùng đã xoá không được dùng cho thùng mới
api.delete('/bins/:id', requireAuth('ADMIN'), async (req, res) => {
  const [bin] = await q<Bin>(
    `UPDATE bins SET status = 'DELETED', deleted_at = now() WHERE id = $1 AND status <> 'DELETED' RETURNING *`, [idParam(req)]);
  if (!bin) return res.status(404).json({ error: 'Không có thùng này' });
  await q('UPDATE alerts SET resolved_at = now(), resolved_by = $2 WHERE bin_id = $1 AND resolved_at IS NULL', [bin.id, user(res).id]);
  clearConfig(bin.code);
  broadcast({ type: 'changed', bin_id: bin.id });
  res.status(204).end();
});

// Khôi phục: mã thùng không bao giờ bị thùng khác dùng lại nên chỉ cần đổi trạng thái
api.post('/bins/:id/restore', requireAuth('ADMIN'), async (req, res) => {
  const [bin] = await q<Bin>(
    `UPDATE bins SET status = 'ACTIVE', deleted_at = NULL WHERE id = $1 AND status = 'DELETED' RETURNING *`, [idParam(req)]);
  if (!bin) return res.status(404).json({ error: 'Không có thùng đã xoá này' });
  publishConfig(bin);
  broadcast({ type: 'changed', bin_id: bin.id });
  res.json(bin);
});

api.post('/bins/:id/collections', async (req, res) => {
  const bin = await getBin(idParam(req));
  if (!bin) return res.status(404).json({ error: 'Không có thùng này' });
  const result = await recordCollection(bin, 'MANUAL', new Date(), null, null, user(res).id);
  if (bin.source === 'SIMULATED') { simCollected(bin); sendCommand(bin, { cmd: 'collected' }); } // thùng mô phỏng tự về 0%
  res.status(result.created ? 201 : 200).json(result);
});

api.post('/bins/:id/command', requireAuth('ADMIN'), async (req, res) => {
  const body = z.object({ cmd: z.enum(['ping', 'calibrate']), target: z.enum(['empty', 'full']).optional() })
    .refine((c) => c.cmd !== 'calibrate' || c.target, 'Hiệu chuẩn cần chọn mốc rỗng hoặc đầy').safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const bin = await getBin(idParam(req));
  if (!bin) return res.status(404).json({ error: 'Không có thùng này' });
  if (!sendCommand(bin, body.data)) return res.status(503).json({ error: 'Backend chưa kết nối MQTT broker' });
  res.status(202).json({ sent: true });
});

// ---------- Ưu tiên thu gom ----------
api.get('/priority', async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const start = Number.isFinite(lat) && Number.isFinite(lng) && req.query.lat && req.query.lng ? { lat, lng } : null;
  res.json(await priority(start));
});

// ---------- Tìm đường tối ưu ----------
const point = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
const routeInput = z.object({
  start: point, end: point,
  bin_ids: z.array(z.number().int().positive()).max(MAX_STOPS, `Mỗi tuyến tối đa ${MAX_STOPS} thùng, hãy lọc theo khu vực`),
});
api.post('/route', async (req, res) => {
  const body = routeInput.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const { start, end, bin_ids } = body.data;
  const stops = await q<{ id: number; lat: number; lng: number }>(
    `SELECT id, lat, lng FROM bins WHERE id = ANY($1) AND status = 'ACTIVE' AND lat IS NOT NULL AND lng IS NOT NULL ORDER BY id`, [bin_ids]);
  try {
    res.json(await planRoute(start, end, stops));
  } catch (e) {
    console.error('[tim duong]', (e as Error).message);
    res.status(502).json({ error: 'Không tìm được đường: máy chủ bản đồ không phản hồi hoặc có điểm không tới được. Thử lại sau.' });
  }
});

// ---------- Khu vực ----------
api.get('/areas', async (_req, res) => res.json(await q('SELECT * FROM areas ORDER BY id')));

api.post('/areas', requireAuth('ADMIN'), async (req, res) => {
  const body = areaInput.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const a = body.data;
  res.status(201).json((await q('INSERT INTO areas (name, description, center_lat, center_lng) VALUES ($1, $2, $3, $4) RETURNING *',
    [a.name, a.description, a.center_lat, a.center_lng]))[0]);
});

api.put('/areas/:id', requireAuth('ADMIN'), async (req, res) => {
  const body = areaInput.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const a = body.data;
  const [area] = await q('UPDATE areas SET name = $2, description = $3, center_lat = $4, center_lng = $5 WHERE id = $1 RETURNING *',
    [idParam(req), a.name, a.description, a.center_lat, a.center_lng]);
  if (!area) return res.status(404).json({ error: 'Không có khu vực này' });
  res.json(area);
});

// ---------- Cảnh báo ----------
api.get('/alerts', async (req, res) => {
  const open = req.query.status !== 'all';
  res.json(await q(
    `SELECT a.*, b.code AS bin_code, b.name AS bin_name, u.name AS resolved_by_name FROM alerts a
     JOIN bins b ON b.id = a.bin_id LEFT JOIN users u ON u.id = a.resolved_by
     WHERE NOT $1 OR a.resolved_at IS NULL ORDER BY a.created_at DESC LIMIT 200`, [open]));
});

api.post('/alerts/:id/resolve', async (req, res) => {
  const [alert] = await q(
    'UPDATE alerts SET resolved_at = now(), resolved_by = $2 WHERE id = $1 AND resolved_at IS NULL RETURNING *',
    [idParam(req), user(res).id]);
  if (!alert) return res.status(404).json({ error: 'Cảnh báo không tồn tại hoặc đã đóng' });
  broadcast({ type: 'changed', bin_id: alert.bin_id });
  res.json(alert);
});

// ---------- Thống kê ----------
api.get('/stats', async (_req, res) => {
  const bins = await binSummaries();
  const byArea = new Map<string, { area: string; bins: number; fills: number[]; rates: number[] }>();
  for (const b of bins) {
    const key = b.area_name ?? 'Chưa gán khu vực';
    const s = byArea.get(key) ?? { area: key, bins: 0, fills: [], rates: [] };
    s.bins++;
    if (b.fill_pct !== null) s.fills.push(b.fill_pct);
    if (b.rate_pct_h !== null) s.rates.push(b.rate_pct_h);
    byArea.set(key, s);
  }
  const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, x) => a + x, 0) / xs.length) * 10) / 10 : null);
  const collectionsByArea = await q(
    `SELECT COALESCE(a.name, 'Chưa gán khu vực') AS area, count(*)::int AS collections
     FROM collection_events c JOIN bins b ON b.id = c.bin_id LEFT JOIN areas a ON a.id = b.area_id
     WHERE c.collected_at > now() - interval '7 days' AND b.status <> 'DELETED' GROUP BY 1`);
  const perDay = await q(
    `SELECT to_char(collected_at AT TIME ZONE $1, 'YYYY-MM-DD') AS day, count(*)::int AS collections
     FROM collection_events c JOIN bins b ON b.id = c.bin_id
     WHERE collected_at > now() - interval '7 days' AND b.status <> 'DELETED' GROUP BY 1 ORDER BY 1`, [TZ()]);
  const byHour = await q(
    `SELECT extract(hour FROM measured_at AT TIME ZONE $1)::int AS hour, round(avg(fill_pct)::numeric, 1)::float AS avg_fill,
            count(*)::int AS samples
     FROM telemetry t JOIN bins b ON b.id = t.bin_id
     WHERE quality = 'OK' AND NOT lid_open AND fill_pct IS NOT NULL AND measured_at > now() - interval '7 days' AND b.status <> 'DELETED'
     GROUP BY 1 ORDER BY 1`, [TZ()]);
  const collectionsByHour = await q(
    `SELECT extract(hour FROM collected_at AT TIME ZONE $1)::int AS hour, count(*)::int AS collections
     FROM collection_events c JOIN bins b ON b.id = c.bin_id
     WHERE collected_at > now() - interval '7 days' AND b.status <> 'DELETED' GROUP BY 1 ORDER BY 1`, [TZ()]);
  res.json({
    areas: [...byArea.values()].map((s) => ({
      area: s.area, bins: s.bins, avg_fill: avg(s.fills), avg_rate_pct_h: avg(s.rates),
      collections_7d: collectionsByArea.find((c) => c.area === s.area)?.collections ?? 0,
    })),
    collections_per_day: perDay, by_hour: byHour, collections_by_hour: collectionsByHour,
  });
});

// ---------- Xuất CSV ----------
api.get('/export/telemetry.csv', requireAuth('ADMIN'), async (req, res) => {
  const range = z.object({ from: z.coerce.date(), to: z.coerce.date() }).safeParse({
    from: req.query.from ?? new Date(Date.now() - 7 * 86_400_000), to: req.query.to ?? new Date(),
  });
  if (!range.success) return res.status(400).json({ error: 'Khoảng thời gian không hợp lệ' });
  const rows = await q(
    `SELECT b.code, b.source, t.measured_at, t.received_at, t.distance_cm, t.fill_pct, t.lid_open, t.quality, t.rssi, t.battery_v
     FROM telemetry t JOIN bins b ON b.id = t.bin_id
     WHERE t.measured_at BETWEEN $1 AND $2 AND b.status <> 'DELETED' AND ($3::text IS NULL OR b.code = $3)
     ORDER BY b.code, t.measured_at LIMIT 200000`,
    [range.data.from, range.data.to, typeof req.query.bin === 'string' ? req.query.bin : null]);
  const cell = (v: unknown) => (v instanceof Date ? v.toISOString() : v === null ? '' : String(v));
  const header = 'bin_code,source,measured_at,received_at,distance_cm,fill_pct,lid_open,quality,rssi,battery_v';
  const lines = rows.map((r) => [r.code, r.source, r.measured_at, r.received_at, r.distance_cm, r.fill_pct, r.lid_open,
    r.quality, r.rssi, r.battery_v].map(cell).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="telemetry.csv"');
  res.send('\uFEFF' + [header, ...lines].join('\n')); // BOM để Excel hiển thị đúng tiếng Việt
});

// ---------- Người dùng ----------
api.get('/users', requireAuth('ADMIN'), async (_req, res) => {
  res.json(await q('SELECT id, name, email, role, created_at FROM users ORDER BY id'));
});

api.post('/users', requireAuth('ADMIN'), async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(1).max(100), email: z.email().max(200),
    password: z.string().min(8, 'Mật khẩu tối thiểu 8 ký tự').max(200), role: z.enum(['ADMIN', 'COLLECTOR']),
  }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  try {
    const [u] = await q('INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id, name, email, role',
      [body.data.name, body.data.email, hashPassword(body.data.password), body.data.role]);
    res.status(201).json(u);
  } catch (e: any) {
    res.status(400).json({ error: e.code === '23505' ? 'Email đã tồn tại' : 'Không tạo được tài khoản' });
  }
});
