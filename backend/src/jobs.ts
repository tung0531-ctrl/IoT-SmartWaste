// Phiên bản HUST: sinh viên nhận việc thu rác, check-in tại thùng (nút + camera), check-out tại điểm đổ.
// Vòng đời: CLAIMED -> CHECKED_IN -> DONE; quá hạn thì EXPIRED hoặc NO_CHECKOUT. Đặc tả: PHIEN-BAN-HUST.md
import { q } from './db.ts';
import { broadcast } from './ws.ts';
import { sendCommand } from './mqtt.ts';
import { simPhoto } from './sim.ts';
import { distanceKm } from './analytics.ts';
import { type Bin, binSummaries, getBin, recordCollection } from './state.ts';
import { walkSeconds } from './route.ts';

export const CHECKIN_MS = 5 * 60_000;
const BLINK_MS = 5000;             // đèn nháy trước khi chụp, khớp CHECKIN_BLINK_MS trong firmware
const MAX_PHOTO = 5 * 1024 * 1024;
const FAR_M = 100;                 // check-out xa điểm đổ hơn mức này thì ghi 1 cảnh báo
const ACTIVE = `status IN ('CLAIMED', 'CHECKED_IN')`;

export class JobError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export const isJpeg = (b: Buffer) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

// Lý do bị 1 tick khi check-out; null = không có gì bất thường
export function checkoutWarning(dump: { lat: number; lng: number }, at: { lat: number; lng: number } | null): string | null {
  if (!at) return 'Thiếu tọa độ check-out';
  const m = Math.round(distanceKm(dump, at) * 1000);
  return m > FAR_M ? `Check-out cách điểm đổ ${m.toLocaleString('vi-VN')} m` : null;
}

// Đóng các việc quá hạn; thùng còn đỏ thì tự nhận lại được
export async function sweepJobs() {
  const rows = await q<{ bin_id: number; status: string }>(
    `UPDATE jobs SET ended_at = now(),
       status = CASE status WHEN 'CLAIMED' THEN 'EXPIRED' ELSE 'NO_CHECKOUT' END,
       warning = CASE status WHEN 'CLAIMED' THEN warning ELSE 'Không có tọa độ và ảnh check-out trước hạn' END
     WHERE (status = 'CLAIMED' AND checkin_deadline < now()) OR (status = 'CHECKED_IN' AND checkout_deadline < now())
     RETURNING bin_id, status`);
  for (const r of rows) {
    const bin = await getBin(r.bin_id);
    if (bin) sendCommand(bin, { cmd: 'checkin', on: false });
    broadcast({ type: 'changed', bin_id: r.bin_id });
  }
}

export async function claimJob(binId: number, userId: number) {
  await sweepJobs();
  const [b] = await binSummaries({ id: binId, site: 'HUST' });
  if (!b) throw new JobError(404, 'Không có thùng này');
  if (b.state !== 'FULL') throw new JobError(409, 'Chỉ nhận được việc ở thùng đang đỏ');
  if (b.lat === null || b.lng === null || !b.dump_name || b.dump_lat === null || b.dump_lng === null) {
    throw new JobError(409, 'Thùng chưa có tọa độ hoặc vị trí cần đổ, báo Nhân viên HUST');
  }
  const from = { lat: b.lat, lng: b.lng }, to = { lat: b.dump_lat, lng: b.dump_lng };
  const description = `Thu rác ${b.name} (${b.code}), đầy ${Math.round(b.fill_pct!)}%, đổ tại ${b.dump_name} (${to.lat}, ${to.lng})`;
  const roughS = Math.ceil((distanceKm(from, to) * 1000 * 1.4) / 1.25);
  const [job] = await q<{ id: number }>(
    `INSERT INTO jobs (bin_id, user_id, description, dump_lat, dump_lng, fill_before, checkin_deadline, walk_s)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7), $8) ON CONFLICT DO NOTHING RETURNING id`,
    [b.id, userId, description, to.lat, to.lng, b.fill_pct, CHECKIN_MS / 1000, Math.max(1, roughS)]);
  if (!job) {
    throw new JobError(409, (await currentJob(userId)) ? 'Bạn đang có một việc chưa xong' : 'Đã có người nhận việc này');
  }
  broadcast({ type: 'changed', bin_id: b.id });
  // Thay ước tính đường thẳng bằng đường đi bộ thật; chỉ cần xong trước lúc check-in nên không bắt người dùng chờ
  walkSeconds(from, to).then((s) => q('UPDATE jobs SET walk_s = $2 WHERE id = $1 AND checkin_at IS NULL', [job.id, Math.max(1, Math.ceil(s))]))
    .catch((e) => console.warn('[viec] dung uoc tinh duong thang:', (e as Error).message));
  return currentJob(userId);
}

// Việc đang làm của chính người gọi. Thời gian còn lại tính bằng ms để không phụ thuộc đồng hồ điện thoại.
export async function currentJob(userId: number) {
  const [job] = await q<any>(
    `SELECT j.id, j.bin_id, j.description, j.status, j.collected_at IS NOT NULL AS collected, j.walk_s,
            j.checkin_photo IS NOT NULL AS has_checkin_photo, b.camera_url IS NOT NULL AS has_camera, b.source,
            j.dump_lat, j.dump_lng, b.dump_name,
            GREATEST(0, extract(epoch FROM COALESCE(j.checkout_deadline, j.checkin_deadline) - now()) * 1000)::int AS remaining_ms
     FROM jobs j JOIN bins b ON b.id = j.bin_id WHERE j.user_id = $1 AND j.${ACTIVE}`, [userId]);
  return job ? { ...job, capturing: capturing.has(job.id) } : null;
}

export const activeJob = async (binId: number) =>
  (await q<{ id: number; user_id: number; status: string; claimed_at: Date; collected_at: Date | null; fill_before: number | null }>(
    `SELECT id, user_id, status, claimed_at, collected_at, fill_before FROM jobs WHERE bin_id = $1 AND ${ACTIVE}`, [binId]))[0];

// Mức đầy đã về xanh khi có người nhận việc: ghi lịch sử thu gom, báo còi và đèn để người thu bấm nút
export async function jobCollected(bin: Bin, job: { id: number; user_id: number; fill_before: number | null }, at: Date, fill: number) {
  await recordCollection(bin, 'AUTO_DETECT', at, job.fill_before, fill, job.user_id);
  await q('UPDATE jobs SET collected_at = $2 WHERE id = $1', [job.id, at]);
  sendCommand(bin, { cmd: 'checkin', on: true });
}

// Nút trên thùng HUST = check-in. Bấm lại được khi lần chụp trước không ra ảnh.
export async function jobButton(bin: Bin, at: Date) {
  const [job] = await q<{ id: number; sim_no: number | null }>(
    `UPDATE jobs SET status = 'CHECKED_IN', checkin_at = COALESCE(checkin_at, $2),
       checkout_deadline = COALESCE(checkout_deadline, $2::timestamptz + make_interval(secs => 2 * walk_s))
     WHERE bin_id = $1 AND ((status = 'CLAIMED' AND collected_at IS NOT NULL AND checkin_deadline >= $2)
                         OR (status = 'CHECKED_IN' AND checkin_photo IS NULL))
     RETURNING id, (SELECT sim_no FROM users WHERE users.id = user_id) AS sim_no`, [bin.id, at]);
  if (!job) return console.log(`[viec] ${bin.code}: nut duoc bam nhung khong co viec cho check-in`);
  void capture(bin, job.id, at, job.sim_no); // không chờ: hàng đợi MQTT phải tiếp tục xử lý
}

const capturing = new Set<number>();
// simNo: người mô phỏng đứng trước thùng thì ảnh là nhân vật của họ
async function capture(bin: Bin, jobId: number, pressedAt: Date, simNo: number | null) {
  if (capturing.has(jobId) || !(simNo || bin.camera_url)) return;
  capturing.add(jobId);
  try {
    await new Promise((r) => setTimeout(r, Math.max(0, pressedAt.getTime() + BLINK_MS - Date.now())));
    const photo = simNo ? await simPhoto(simNo, 'checkin', 1 + (jobId % 3)) : await snapshot(bin.camera_url!);
    await q('UPDATE jobs SET checkin_photo = $2 WHERE id = $1', [jobId, photo]);
  } catch (e) {
    console.error(`[camera] ${bin.code}:`, (e as Error).message);
    sendCommand(bin, { cmd: 'checkin', on: true }); // kêu lại để người thu bấm lần nữa
  } finally {
    capturing.delete(jobId);
    broadcast({ type: 'changed', bin_id: bin.id });
  }
}

async function snapshot(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (!res.ok) throw new Error(`camera trả về ${res.status}`);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of res.body!) { // đọc dần: địa chỉ nhầm sang luồng video sẽ không bao giờ kết thúc
    chunks.push(Buffer.from(c));
    if ((size += c.length) > MAX_PHOTO) throw new Error('ảnh lớn hơn 5 MB (địa chỉ có phải ảnh /shot.jpg không?)');
  }
  const photo = Buffer.concat(chunks);
  if (!isJpeg(photo)) throw new Error('camera không trả về ảnh JPEG');
  return photo;
}

export async function checkoutJob(userId: number, photo: Buffer, at: { lat: number; lng: number } | null) {
  if (!isJpeg(photo)) throw new JobError(400, 'Ảnh phải là JPEG');
  const [open] = await q<{ id: number; dump_lat: number; dump_lng: number }>(
    `SELECT id, dump_lat, dump_lng FROM jobs WHERE user_id = $1 AND status = 'CHECKED_IN'`, [userId]);
  const [done] = open ? await q<{ bin_id: number; warning: string | null }>(
    `UPDATE jobs SET status = 'DONE', checkout_at = now(), ended_at = now(), checkout_photo = $2, checkout_lat = $3, checkout_lng = $4, warning = $5
     WHERE id = $1 AND status = 'CHECKED_IN' AND checkout_deadline >= now() RETURNING bin_id, warning`,
    [open.id, photo, at?.lat ?? null, at?.lng ?? null, checkoutWarning({ lat: open.dump_lat, lng: open.dump_lng }, at)]) : [];
  if (!done) throw new JobError(409, 'Không có việc nào đang chờ check-out, hoặc đã quá hạn');
  const bin = await getBin(done.bin_id);
  if (bin) sendCommand(bin, { cmd: 'checkin', on: false });
  broadcast({ type: 'changed', bin_id: done.bin_id });
  return { warning: done.warning };
}

export const jobHistory = () => q(
  `SELECT j.id, j.description, j.status, j.warning, j.claimed_at, j.collected_at, j.checkin_at, j.checkout_at, j.checkout_lat, j.checkout_lng,
          j.checkin_photo IS NOT NULL AS has_checkin_photo, j.checkout_photo IS NOT NULL AS has_checkout_photo,
          u.name AS user_name, u.email AS user_email, u.sim_no IS NOT NULL AS simulated, count(j.warning) OVER (PARTITION BY j.user_id)::int AS user_warnings
   FROM jobs j JOIN users u ON u.id = j.user_id ORDER BY j.claimed_at DESC LIMIT 500`);

export async function jobPhoto(id: number, kind: 'checkin' | 'checkout') {
  return (await q<{ photo: Buffer | null }>(`SELECT ${kind}_photo AS photo FROM jobs WHERE id = $1`, [id]))[0]?.photo ?? null;
}
