// Người mô phỏng: nhân viên vệ sinh môi trường đi thu theo tuyến (bản Thường) và sinh viên nhận việc (bản HUST).
// Họ chỉ đứng thay người ở hai đầu: thao tác tại thùng (mở nắp, đổ, bấm nút → bản tin MQTT của thùng mô phỏng) và thao tác
// trên web (gọi đúng hàm của API). Mọi ghi nhận, thời hạn, cảnh báo, lịch sử đều do hệ thống tự tính như với người thật.
// Chỉ đụng tới thùng nguồn SIMULATED. Tắt cùng bộ mô phỏng bằng SIMULATOR=off.
import { randomUUID } from 'node:crypto';
import { hashPassword } from './auth.ts';
import { distanceKm, routeOrder } from './analytics.ts';
import { q } from './db.ts';
import { checkoutJob, claimJob, JobError } from './jobs.ts';
import { mqttReady } from './mqtt.ts';
import { simButton, simCollected, simPartial, simPhoto } from './sim.ts';
import { binSummaries, type BinSummary, getBin, recordCollection } from './state.ts';

type Point = { lat: number; lng: number };
const COLLECTORS = ['Nguyễn Văn Hùng', 'Trần Thị Mai', 'Lê Quang Dũng', 'Phạm Thị Hoa', 'Đỗ Văn Thắng'];
const STUDENTS = ['Trần Minh Đức', 'Nguyễn Thu Trang', 'Lê Hoàng Nam', 'Phạm Khánh Linh', 'Vũ Quốc Bảo', 'Đặng Ngọc Hân']; // thứ tự khớp ảnh trong sim-photos/

// ---------- Sinh viên HUST ----------
export type Outcome = 'OK' | 'FAR' | 'NO_GPS' | 'NO_SHOW' | 'NO_BUTTON' | 'NO_CHECKOUT';

// Sinh viên sẽ làm gì với một việc. Chỉ phụ thuộc mã việc, nên backend khởi động lại vẫn làm tiếp đúng ý định cũ.
export function plan(jobId: number, walkS: number) {
  let s = Math.imul(jobId, 2654435761) >>> 0;
  const rand = () => { // mulberry32
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const r = rand();
  const outcome: Outcome = r < 0.6 ? 'OK' : r < 0.7 ? 'FAR' : r < 0.78 ? 'NO_GPS' : r < 0.88 ? 'NO_SHOW' : r < 0.93 ? 'NO_BUTTON' : 'NO_CHECKOUT';
  return {
    outcome,
    arriveS: 40 + rand() * 190,               // đi tới thùng; cộng lúc chờ đo và bấm nút vẫn trong hạn 5 phút
    pressS: 8 + rand() * 22,                  // nghe còi rồi mới bấm nút
    walkS: walkS * (0.8 + rand() * 0.7),      // hạn là 2 lần thời gian ước tính
    restS: 60 + rand() * 240,
    awayM: outcome === 'FAR' ? 150 + rand() * 1350 : Math.sqrt(rand()) * 70, // cách điểm đổ, gồm sai số GPS
    angle: rand() * 2 * Math.PI,
    photo: 1 + Math.floor(rand() * 3),
  };
}

export const offset = (p: Point, m: number, angle: number): Point => ({
  lat: p.lat + (m * Math.cos(angle)) / 111_195, lng: p.lng + (m * Math.sin(angle)) / (111_195 * Math.cos((p.lat * Math.PI) / 180)),
});

const emptied = new Map<number, number>(); // sinh viên → việc đã đổ rác, đang chờ thùng đo lại
export async function studentsTick(now = Date.now(), rand = Math.random) {
  const rows = await q<any>(
    `SELECT u.id AS user_id, u.sim_no, j.*, j.checkin_photo IS NOT NULL AS has_photo FROM users u
     LEFT JOIN LATERAL (SELECT id AS job_id, bin_id, status, claimed_at, collected_at, checkin_at, checkin_photo, walk_s, ended_at, dump_lat, dump_lng
       FROM jobs WHERE user_id = u.id ORDER BY id DESC LIMIT 1) j ON true
     WHERE u.role = 'STUDENT' AND u.sim_no IS NOT NULL ORDER BY u.id`);
  for (const r of rows) {
    const p = plan(r.job_id ?? 0, r.walk_s ?? 0);
    const after = (t: Date | null, s: number) => t !== null && now >= t.getTime() + s * 1000;
    try {
      if (r.status === 'CLAIMED' || r.status === 'CHECKED_IN') {
        const bin = await getBin(r.bin_id);
        if (bin?.source !== 'SIMULATED') continue; // nguồn thùng bị đổi giữa chừng: để việc tự hết hạn
        if (r.status === 'CLAIMED' && !r.collected_at) {
          if (p.outcome !== 'NO_SHOW' && after(r.claimed_at, p.arriveS) && emptied.get(r.user_id) !== r.job_id && simCollected(bin)) emptied.set(r.user_id, r.job_id);
        } else if (r.status === 'CLAIMED') {
          if (p.outcome !== 'NO_BUTTON' && after(r.collected_at, p.pressS)) simButton(bin);
        } else if (!r.has_photo) {
          if (after(r.checkin_at, 20)) simButton(bin); // chưa có ảnh (vd. backend vừa khởi động lại): bấm lại
        } else if (p.outcome !== 'NO_CHECKOUT' && after(r.checkin_at, p.walkS)) {
          const at = p.outcome === 'NO_GPS' ? null : offset({ lat: r.dump_lat, lng: r.dump_lng }, p.awayM, p.angle);
          await checkoutJob(r.user_id, await simPhoto(r.sim_no, 'checkout', p.photo), at);
        }
      } else if ((!r.job_id || after(r.ended_at, p.restS)) && rand() < 0.05) {
        const free = (await binSummaries({ site: 'HUST' })).filter((b) => b.source === 'SIMULATED' && b.state === 'FULL' && !b.job_taken);
        if (free.length) await claimJob(free[Math.floor(rand() * free.length)].id, r.user_id);
      }
    } catch (e) {
      if (!(e instanceof JobError)) throw e; // người khác nhận trước, hoặc vừa quá hạn: như ngoài đời
    }
  }
}

// ---------- Nhân viên vệ sinh môi trường (bản Thường) ----------
type Trip = { stops: BinSummary[]; phase: 'GO' | 'AT_BIN'; nextAt: number; confirm: boolean };
const trips = new Map<number, Trip>();
const restUntil = new Map<number, number>();
const here = new Map<number, Point>();
const RECENT_MS = 11 * 60_000; // vừa thu dưới 10 phút thì server gộp vào lần trước, nên chưa quay lại
const TRIP_MAX = 6;

// Đi khu vực có nhiều thùng đỏ nhất, tiện đường thu luôn thùng sắp đầy
export function pickTrip(bins: BinSummary[], busy: Set<number>, from: Point | null, now: number) {
  const ready = bins.filter((b) => b.source === 'SIMULATED' && !busy.has(b.id) && (b.state === 'FULL' || b.state === 'WARN')
    && now - (b.last_collected_at?.getTime() ?? 0) > RECENT_MS);
  const full = new Map<string | null, number>();
  for (const b of ready) if (b.state === 'FULL') full.set(b.area_name, (full.get(b.area_name) ?? 0) + 1);
  if (!full.size) return [];
  const [area] = [...full].sort((a, b) => b[1] - a[1])[0];
  return routeOrder(from, ready.filter((b) => b.area_name === area)).slice(0, TRIP_MAX);
}

const pointOf = (b: { lat: number | null; lng: number | null }): Point | null => (b.lat === null || b.lng === null ? null : { lat: b.lat, lng: b.lng });
// Xe rác 20 km/h, đường thật dài hơn đường thẳng 1,4 lần; thời gian chạy nhanh theo SIM_SPEED như mức đầy
const travelMs = (a: Point | null, b: Point | null, speed: number) => Math.max(5000, ((a && b ? distanceKm(a, b) : 1) * 1.4 / 20) * 3_600_000 / speed);

export async function collectorsTick(speed: number, now = Date.now(), rand = Math.random) {
  const crew = await q<{ id: number }>(`SELECT id FROM users WHERE role = 'COLLECTOR' AND sim_no IS NOT NULL ORDER BY id`);
  let bins: BinSummary[] | undefined;
  for (const { id } of crew) {
    const trip = trips.get(id);
    if (!trip) {
      if (now < (restUntil.get(id) ?? 0)) continue;
      restUntil.set(id, now + 10_000);
      bins ??= await binSummaries({ site: 'PUBLIC' });
      const stops = pickTrip(bins, new Set([...trips.values()].flatMap((t) => t.stops.map((b) => b.id))), here.get(id) ?? null, now);
      if (stops.length) trips.set(id, { stops, phase: 'GO', nextAt: now + travelMs(here.get(id) ?? null, pointOf(stops[0]), speed), confirm: false });
      continue;
    }
    if (now < trip.nextAt) continue;
    const bin = await getBin(trip.stops[0].id);
    const usable = bin?.status === 'ACTIVE' && bin.source === 'SIMULATED' && bin.site === 'PUBLIC';
    if (trip.phase === 'GO') {
      trip.confirm = false;
      if (usable && rand() < 0.06) simPartial(bin);            // đổ dở rồi đi: server cảnh báo giảm bất thường
      else if (usable && simCollected(bin)) {
        if (rand() < 0.5) simButton(bin);
        trip.confirm = rand() < 0.85;                          // số còn lại quên xác nhận: lịch sử không có tên người thu
      }
      trip.phase = 'AT_BIN';
      trip.nextAt = now + 10_000 + rand() * 25_000;
      continue;
    }
    if (usable && trip.confirm) await recordCollection(bin, 'MANUAL', new Date(now), null, null, id); // nút "Đã thu" trên web
    const at = pointOf(trip.stops.shift()!);
    if (at) here.set(id, at);
    if (!trip.stops.length || rand() < 0.05) {                 // hết tuyến, hoặc xe đầy nên bỏ dở phần còn lại
      trips.delete(id);
      restUntil.set(id, now + 20_000 + rand() * 70_000);
    } else {
      trip.phase = 'GO';
      trip.nextAt = now + travelMs(at, pointOf(trip.stops[0]), speed);
    }
  }
}

// sim_no khác NULL = người mô phỏng (và là số thứ tự ảnh). Mật khẩu ngẫu nhiên không lưu lại nên không ai đăng nhập được.
export async function ensurePeople() {
  const people = [
    ...COLLECTORS.map((name, i) => ({ name, email: `nv${i + 1}.mophong@smartwaste.local`, role: 'COLLECTOR', no: i + 1 })),
    ...STUDENTS.map((name, i) => ({ name, email: `sv${i + 1}.mophong@hust.local`, role: 'STUDENT', no: i + 1 })),
  ];
  const have = new Set((await q<{ email: string }>('SELECT email FROM users WHERE sim_no IS NOT NULL')).map((u) => u.email));
  for (const p of people.filter((x) => !have.has(x.email))) {
    await q('INSERT INTO users (name, email, password_hash, role, sim_no) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (email) DO NOTHING',
      [p.name, p.email, hashPassword(randomUUID()), p.role, p.no]);
  }
}

export async function startPeople() {
  if (process.env.SIMULATOR === 'off') return;
  await ensurePeople();
  const speed = Number(process.env.SIM_SPEED ?? 30);
  let running = false; // nhịp trước chưa xong thì bỏ qua nhịp này
  setInterval(async () => {
    if (running || !mqttReady()) return;
    running = true;
    // Hai nhóm độc lập: nhóm này lỗi không làm nhóm kia đứng
    for (const r of await Promise.allSettled([collectorsTick(speed), studentsTick()])) {
      if (r.status === 'rejected') console.error('[nguoi mo phong]', r.reason?.message);
    }
    running = false;
  }, 2000);
}
