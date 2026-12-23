// Bộ mô phỏng chạy sẵn trong backend: mỗi thùng nguồn SIMULATED đang dùng tự sinh dữ liệu như ESP32
// (mức đầy, khoảng cách, nắp mở khi đổ rác, RSSI, pin, mẫu lỗi, thu gom khi đầy hoặc sắp đầy, nút "đã thu", đôi khi giảm bất thường)
// và gửi qua MQTT bằng tài khoản backend, nên đi đúng đường xử lý, cảnh báo và thống kê của thùng thật.
// Tham số đo (sample_s, period_s, change_pct, ngưỡng, mốc) lấy từ cấu hình thùng trên trang Quản trị.
// Tắt bằng SIMULATOR=off trong .env; SIM_SPEED = rác đầy nhanh gấp bao nhiêu lần thực tế (mặc định 30).
import { q } from './db.ts';
import { mqttReady, publishAs } from './mqtt.ts';
import type { Bin } from './state.ts';

type SimConfig = Pick<Bin, 'height_cm' | 'full_dist_cm' | 'warn_pct' | 'full_pct' | 'period_s' | 'change_pct'>;
export type Sim = {
  fill: number; rate: number; rssi: number; battery: number; seq: number;
  lastSampleAt: number; lastSentAt: number; lastSentFill: number | null; lastSentKind: string | null; lidUntil: number;
};
export type Telemetry = {
  distance_cm: number | null; fill_pct: number | null; lid_open: boolean; quality: 'OK' | 'SUSPECT'; rssi: number; battery_v: number;
};

const BOOT_ID = Math.floor(Date.now() / 1000); // mỗi lần backend chạy là một "lần khởi động" mới, không trùng seq cũ
const round1 = (x: number) => Math.round(x * 10) / 10;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

// Rác nhiều hơn vào giờ ăn trưa và chiều tối, rất ít về đêm
export const hourFactor = (hour: number) => (hour >= 11 && hour < 14) || (hour >= 17 && hour < 20) ? 2 : hour < 6 ? 0.2 : 1;

export function newSim(now: number, rand = Math.random): Sim {
  return {
    fill: 5 + rand() * 55, rate: 3 + rand() * 7, rssi: -50 - Math.round(rand() * 25), battery: 4.05 + rand() * 0.15, seq: 0,
    lastSampleAt: now, lastSentAt: 0, lastSentFill: null, lastSentKind: null, lidUntil: 0,
  };
}

// Đổ hết rác (nhân viên thu gom): mức về gần 0, nắp mở trong lần đo kế tiếp
export function empty(sim: Sim, now: number, sampleMs: number, rand = Math.random) {
  sim.fill = rand() * 4;
  sim.lidUntil = now + sampleMs;
}

// Một lần đo. Trả về bản tin cần gửi (theo đúng quy tắc gửi của firmware) và có bấm nút "đã thu" hay không.
export function step(sim: Sim, cfg: SimConfig, now: number, speed: number, sampleMs: number, rand = Math.random) {
  const hours = (now - sim.lastSampleAt) / 3_600_000;
  sim.lastSampleAt = now;
  sim.fill = Math.min(100, sim.fill + sim.rate * hourFactor(new Date(now).getHours()) * speed * hours);
  sim.rssi = clamp(sim.rssi + Math.round((rand() - 0.5) * 6), -85, -45);
  sim.battery = Math.max(3.4, sim.battery - 0.01 * hours);

  let button = false;
  if (now >= sim.lidUntil) {
    const r = rand();
    // Thu gom: đầy thì sớm muộn có người tới thu; sắp đầy thì thỉnh thoảng được thu theo tuyến
    if ((sim.fill >= cfg.full_pct && r < 0.03) || (sim.fill >= cfg.warn_pct && r < 0.004)) {
      empty(sim, now, sampleMs, rand);                      // giảm hết → server tính một lần thu
      button = rand() < 0.5;                                // một nửa số lần nhân viên bấm nút trên thùng
    } else if (sim.fill >= 25 && r > 0.997) {               // hiếm: rác bị lấy bớt một phần → server cảnh báo giảm bất thường
      sim.fill -= 8 + rand() * 15;
    } else if (rand() < 0.02) {                             // có người mở nắp bỏ rác
      sim.lidUntil = now + sampleMs;
      sim.fill = Math.min(100, sim.fill + 1 + rand() * 5);
    }
  }

  const lidOpen = now < sim.lidUntil;
  const span = cfg.height_cm - cfg.full_dist_cm;
  let t: Telemetry;
  if (lidOpen) {
    t = { distance_cm: null, fill_pct: null, lid_open: true, quality: 'SUSPECT', rssi: sim.rssi, battery_v: round1(sim.battery) };
  } else if (rand() < 0.01) {                               // thỉnh thoảng không nhận được tiếng vọng
    t = { distance_cm: null, fill_pct: null, lid_open: false, quality: 'SUSPECT', rssi: sim.rssi, battery_v: round1(sim.battery) };
  } else {
    const d = cfg.height_cm - (sim.fill / 100) * span + (rand() - 0.5) * 0.6; // nhiễu đo ±0,3 cm
    t = {
      distance_cm: round1(d), fill_pct: round1(clamp(((cfg.height_cm - d) / span) * 100, 0, 100)),
      lid_open: false, quality: 'OK', rssi: sim.rssi, battery_v: round1(sim.battery),
    };
  }

  const kind = lidOpen ? 'LID' : t.quality;
  const level = (f: number | null) => (f === null ? -1 : f >= cfg.full_pct ? 2 : f >= cfg.warn_pct ? 1 : 0);
  const due = now - sim.lastSentAt >= cfg.period_s * 1000;
  const changed = t.fill_pct !== null && (sim.lastSentFill === null || Math.abs(t.fill_pct - sim.lastSentFill) >= cfg.change_pct
    || level(t.fill_pct) !== level(sim.lastSentFill));
  if (!(due || changed || kind !== sim.lastSentKind)) return { telemetry: null, button };
  sim.lastSentAt = now;
  sim.lastSentKind = kind;
  if (t.fill_pct !== null) sim.lastSentFill = t.fill_pct;
  return { telemetry: t, button };
}

const sims = new Map<number, Sim>();

// Nút "Đã thu" trên web với thùng mô phỏng
export function simCollected(bin: Bin) {
  const sim = sims.get(bin.id);
  if (sim) empty(sim, Date.now(), bin.sample_s * 1000);
}

export function startSimulator() {
  if (process.env.SIMULATOR === 'off') return console.log('[mo phong] tat (SIMULATOR=off)');
  const speed = Number(process.env.SIM_SPEED ?? 30);
  console.log(`[mo phong] bat, toc do x${speed}`);
  setInterval(async () => {
    if (!mqttReady()) return; // chưa nối broker: chờ, để mẫu không bị đánh dấu đã gửi mà thực ra mất
    try {
      const bins = await q<Bin>(`SELECT * FROM bins WHERE source = 'SIMULATED' AND status = 'ACTIVE'`);
      for (const id of sims.keys()) if (!bins.some((b) => b.id === id)) sims.delete(id); // thùng bị ẩn/xoá/đổi nguồn
      const now = Date.now();
      for (const bin of bins) {
        const sampleMs = bin.sample_s * 1000;
        let sim = sims.get(bin.id);
        if (!sim) {
          sims.set(bin.id, (sim = newSim(now)));
          // Tiếp tục từ mức đầy cuối cùng, để khởi động lại backend không tạo "lần thu gom" giả
          const [last] = await q<{ fill_pct: number; emptied: boolean }>(`SELECT t.fill_pct, EXISTS (SELECT 1 FROM collection_events c
            WHERE c.bin_id = t.bin_id AND c.collected_at > t.measured_at) AS emptied FROM telemetry t WHERE t.bin_id = $1
            AND t.quality = 'OK' AND NOT t.lid_open AND t.fill_pct IS NOT NULL ORDER BY t.measured_at DESC LIMIT 1`, [bin.id]);
          if (last) sim.fill = last.emptied ? Math.random() * 4 : last.fill_pct; // vừa thu xong mà chưa kịp đo lại
          publishAs(bin.code, 'status', 'online', true);
        }
        if (sim.lastSentAt && now - sim.lastSampleAt < sampleMs) continue;
        const { telemetry, button } = step(sim, bin, now, speed, sampleMs);
        if (button) publishAs(bin.code, 'event', JSON.stringify({ boot_id: BOOT_ID, seq: ++sim.seq, age_ms: 0, type: 'COLLECTION' }));
        if (telemetry) {
          publishAs(bin.code, 'telemetry', JSON.stringify({ boot_id: BOOT_ID, seq: ++sim.seq, age_ms: 0, ...telemetry, source: 'SIMULATED' }));
        }
      }
    } catch (e) {
      console.error('[mo phong]', (e as Error).message);
    }
  }, 1000);
}
