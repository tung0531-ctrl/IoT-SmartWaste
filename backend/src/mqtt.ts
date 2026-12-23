// Nhận dữ liệu từ thùng qua MQTT, kiểm tra schema, chống trùng, lưu PostgreSQL; gửi cấu hình và lệnh xuống thùng.
import mqtt from 'mqtt';
import { z } from 'zod';
import { q } from './db.ts';
import { broadcast } from './ws.ts';
import { classifyDrop } from './analytics.ts';
import { activeJob, jobButton, jobCollected } from './jobs.ts';
import {
  type Bin, clock, evaluateAlerts, getBinByCode, lastSeen, lwt, num1, openAlert, recordCollection, resolveAlerts,
} from './state.ts';

const TOPIC = /^smartwaste\/bins\/([A-Za-z0-9_-]{1,32})\/(telemetry|event|status|reply)$/;
const MAX_AGE_MS = 7 * 86_400_000;

const counter = z.number().int().min(0).max(2 ** 53);
const telemetrySchema = z.object({
  boot_id: counter, seq: counter, age_ms: z.number().int().min(0).max(MAX_AGE_MS),
  distance_cm: z.number().min(0).max(500).nullable(),
  fill_pct: z.number().min(0).max(100).nullable(),
  lid_open: z.boolean(),
  quality: z.enum(['OK', 'SUSPECT']),
  rssi: z.number().int().min(-127).max(0).nullable().optional(),
  battery_v: z.number().min(0).max(20).nullable().optional(),
  source: z.enum(['REAL', 'SIMULATED']).optional(),
});
const eventSchema = z.object({ boot_id: counter, seq: counter, age_ms: z.number().int().min(0).max(MAX_AGE_MS), type: z.literal('COLLECTION') });
const replySchema = z.object({ cmd: z.string().max(20) }).passthrough();

let client: mqtt.MqttClient;

export function startMqtt() {
  client = mqtt.connect(process.env.MQTT_URL!, {
    username: process.env.MQTT_USER, password: process.env.MQTT_PASSWORD,
    clientId: 'smartwaste-backend', reconnectPeriod: 2000,
    // MQTT 5 + phiên bền 7 ngày: broker giữ bản tin QoS 1 khi backend tắt
    protocolVersion: 5, clean: false, properties: { sessionExpiryInterval: 7 * 86_400 },
    // Chỉ gửi PUBACK sau khi đã ghi CSDL xong (mqtt.js chỉ hỗ trợ việc này với MQTT 5)
    customHandleAcks: (topic, payload, _packet, done) => enqueue(topic, payload, () => done(0)),
  });
  client.on('connect', async () => {
    console.log('[mqtt] da ket noi broker');
    client.subscribe('smartwaste/bins/+/+', { qos: 1 });
    for (const bin of await q<Bin>(`SELECT * FROM bins WHERE status = 'ACTIVE'`)) publishConfig(bin);
  });
  client.on('message', (topic, payload, packet) => { if (packet.qos === 0) enqueue(topic, payload, () => {}); });
  client.on('error', (e) => console.error('[mqtt]', e.message));
}

// Xử lý tuần tự; lỗi CSDL thì thử lại cho tới khi được (bản tin chưa được PUBACK nên không mất)
let chain = Promise.resolve();
function enqueue(topic: string, payload: Buffer, ack: () => void) {
  chain = chain.then(async () => {
    for (;;) {
      try {
        await handle(topic, payload.toString('utf8'));
        break;
      } catch (e) {
        console.error('[mqtt] loi xu ly, thu lai sau 2 s:', (e as Error).message);
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    ack();
  });
}

async function handle(topic: string, text: string) {
  const match = TOPIC.exec(topic);
  if (!match) return;
  const [, code, kind] = match;
  const bin = await getBinByCode(code);
  if (!bin || bin.status !== 'ACTIVE') return console.warn(`[mqtt] bo qua ban tin cua thung chua dang ky: ${code}`);
  const now = Date.now();

  if (kind === 'status') {
    if (text !== 'online' && text !== 'offline') return;
    lwt.set(bin.id, { state: text, at: now });
    if (text === 'offline') {
      if (lastSeen.has(bin.id)) {
        await openAlert(bin, 'OFFLINE', `Broker báo thùng ngắt kết nối lúc ${clock(now)} (bản tin LWT); tin cuối lúc ${clock(lastSeen.get(bin.id)!)}`);
      }
    } else {
      lastSeen.set(bin.id, now);
      await resolveAlerts(bin.id, ['OFFLINE']);
    }
    return broadcast({ type: 'changed', bin_id: bin.id });
  }

  const data = parseJson(text);
  if (kind === 'reply') {
    const reply = replySchema.safeParse(data);
    if (reply.success) await handleReply(bin, reply.data);
    return;
  }

  const parsed = (kind === 'telemetry' ? telemetrySchema : eventSchema).safeParse(data);
  if (!parsed.success) return console.warn(`[mqtt] ${code}/${kind} sai dinh dang:`, parsed.error.issues[0]?.message);
  lastSeen.set(bin.id, now);
  await resolveAlerts(bin.id, ['OFFLINE']);
  const measuredAt = new Date(now - parsed.data.age_ms);

  if (kind === 'event') {
    // Thùng HUST: nút là check-in, thu rác chỉ tính khi cảm biến đo về xanh
    if (bin.site === 'HUST') await jobButton(bin, measuredAt);
    else await recordCollection(bin, 'BUTTON', measuredAt, null, null);
    return broadcast({ type: 'changed', bin_id: bin.id });
  }

  const t = parsed.data as z.infer<typeof telemetrySchema>;
  const inserted = await q(
    `INSERT INTO telemetry (bin_id, boot_id, seq, measured_at, distance_cm, fill_pct, lid_open, rssi, battery_v, quality)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (bin_id, boot_id, seq) DO NOTHING RETURNING id`,
    [bin.id, t.boot_id, t.seq, measuredAt, t.distance_cm, t.fill_pct, t.lid_open, t.rssi ?? null, t.battery_v ?? null, t.quality]);
  if (!inserted.length) return; // bản tin trùng

  if (t.quality === 'OK' && !t.lid_open && t.fill_pct !== null) {
    const [prev] = await q<{ fill_pct: number }>(
      `SELECT fill_pct FROM telemetry WHERE bin_id = $1 AND quality = 'OK' AND NOT lid_open AND fill_pct IS NOT NULL
       AND measured_at < $2 ORDER BY measured_at DESC LIMIT 1`, [bin.id, measuredAt]);
    const kind = prev ? classifyDrop(prev.fill_pct, t.fill_pct, bin.drop_pct, bin.change_pct) : null;
    const green = t.fill_pct < bin.warn_pct;
    const job = bin.site === 'HUST' ? await activeJob(bin.id) : undefined;
    if (job?.status === 'CLAIMED' && !job.collected_at && green && job.claimed_at <= measuredAt) {
      await jobCollected(bin, job, measuredAt, t.fill_pct);
    } else if (kind === 'COLLECTION' && (bin.site === 'PUBLIC' || green)) {
      await recordCollection(bin, 'AUTO_DETECT', measuredAt, prev.fill_pct, t.fill_pct);
    } else if (kind && !job) { // đang có người nhận việc thì rác vơi dần là bình thường
      await openAlert(bin, 'DROP', `Lúc ${clock(measuredAt)} mức đầy giảm ${num1(prev.fill_pct)}% → ${num1(t.fill_pct)}% ` +
        `(−${num1(prev.fill_pct - t.fill_pct)}%, khoảng cách ${num1(t.distance_cm ?? 0)} cm), ` +
        (kind === 'DROP' ? `chưa tới ngưỡng thu gom ${num1(bin.drop_pct)}%` : `chưa về mức xanh (dưới ${bin.warn_pct}%)`));
    }
  }
  await evaluateAlerts(bin);
  broadcast({ type: 'changed', bin_id: bin.id });
}

async function handleReply(bin: Bin, reply: Record<string, unknown>) {
  if (reply.cmd === 'calibrate' && (reply.target === 'empty' || reply.target === 'full')) {
    const d = reply.distance_cm;
    if (typeof d !== 'number' || d < 2 || d > 400) {
      return broadcast({ type: 'reply', bin_id: bin.id, data: { ...reply, error: 'Không đo được (nắp mở hoặc cảm biến lỗi)' } });
    }
    const column = reply.target === 'empty' ? 'height_cm' : 'full_dist_cm';
    try {
      const [updated] = await q<Bin>(`UPDATE bins SET ${column} = $2 WHERE id = $1 RETURNING *`, [bin.id, Math.round(d * 10) / 10]);
      publishConfig(updated);
    } catch {
      return broadcast({ type: 'reply', bin_id: bin.id, data: { ...reply, error: 'Mốc rỗng phải xa hơn mốc đầy ít nhất 2 cm' } });
    }
  }
  broadcast({ type: 'reply', bin_id: bin.id, data: reply });
}

function parseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return null; }
}

export function publishConfig(bin: Bin) {
  if (!client?.connected || bin.status !== 'ACTIVE') return;
  const config = {
    empty_cm: bin.height_cm, full_cm: bin.full_dist_cm, warn_pct: bin.warn_pct, full_pct: bin.full_pct, period_s: bin.period_s,
    sample_s: bin.sample_s, change_pct: bin.change_pct, jump_pct: bin.jump_pct, confirm_pct: bin.confirm_pct, tolerance_cm: bin.tolerance_cm,
    level_beep: bin.site === 'PUBLIC', // bản HUST dành còi cho check-in
  };
  client.publish(`smartwaste/bins/${bin.code}/config`, JSON.stringify(config), { qos: 1, retain: true });
}

export const mqttReady = () => !!client?.connected;

// Bộ mô phỏng trong backend gửi thay cho thùng SIMULATED (tài khoản backend được ghi mọi topic smartwaste/#)
export function publishAs(code: string, kind: 'telemetry' | 'event' | 'status', payload: string, retain = false) {
  if (client?.connected) client.publish(`smartwaste/bins/${code}/${kind}`, payload, { qos: 1, retain });
}

// Xoá bản tin cấu hình retained để thiết bị kết nối sau không nhận cấu hình của thùng đã xoá
export function clearConfig(code: string) {
  if (client?.connected) client.publish(`smartwaste/bins/${code}/config`, '', { qos: 1, retain: true });
}

export function sendCommand(bin: Bin, command: object) {
  if (!client?.connected) return false;
  client.publish(`smartwaste/bins/${bin.code}/cmd`, JSON.stringify(command), { qos: 1 });
  return true;
}
