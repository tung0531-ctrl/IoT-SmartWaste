// Logic nghiệp vụ dùng chung cho MQTT và REST: kết nối, cảnh báo, thu gom, tổng hợp trạng thái thùng.
import type pg from 'pg';
import { q, tx } from './db.ts';
import { broadcast } from './ws.ts';
import type { Site } from './auth.ts';
import {
  type BinState, binState, COLLECTION_MERGE_MS, etaToFull, fillRatePerHour, offlineAfterMs, priorityOrder, routeOrder,
} from './analytics.ts';

export type Bin = {
  id: number; area_id: number | null; code: string; name: string; lat: number | null; lng: number | null;
  height_cm: number; full_dist_cm: number; warn_pct: number; full_pct: number; period_s: number;
  sample_s: number; change_pct: number; jump_pct: number; confirm_pct: number; tolerance_cm: number; drop_pct: number;
  source: 'REAL' | 'SIMULATED'; status: 'ACTIVE' | 'HIDDEN' | 'DELETED'; created_at: Date;
  deleted_at: Date | null;
  site: Site; dump_name: string | null; dump_lat: number | null; dump_lng: number | null; camera_url: string | null;
};
type AlertType = 'WARN' | 'FULL' | 'OFFLINE' | 'SENSOR_FAULT' | 'DROP';

// Lần liên lạc gần nhất và trạng thái LWT, giữ trong bộ nhớ (LWT là retained nên broker gửi lại khi backend khởi động)
export const lastSeen = new Map<number, number>();
export const lwt = new Map<number, { state: 'online' | 'offline'; at: number }>();

export async function loadLastSeen() {
  const rows = await q<{ bin_id: number; t: Date }>('SELECT bin_id, max(received_at) AS t FROM telemetry GROUP BY bin_id');
  for (const r of rows) lastSeen.set(r.bin_id, r.t.getTime());
}

export function connection(bin: Bin, now = Date.now()): 'ONLINE' | 'OFFLINE' | 'UNKNOWN' {
  const seen = lastSeen.get(bin.id);
  const will = lwt.get(bin.id);
  if (seen === undefined) return will?.state === 'offline' ? 'OFFLINE' : 'UNKNOWN';
  if (will?.state === 'offline' && will.at >= seen) return 'OFFLINE';
  return now - seen > offlineAfterMs(bin.period_s) ? 'OFFLINE' : 'ONLINE';
}

export const getBinByCode = async (code: string) =>
  (await q<Bin>("SELECT * FROM bins WHERE code = $1 AND status <> 'DELETED'", [code]))[0];
export const getBin = async (id: number) => (await q<Bin>("SELECT * FROM bins WHERE id = $1 AND status <> 'DELETED'", [id]))[0];

// ---------- Cảnh báo ----------
// Số và giờ dạng Việt Nam cho phần chi tiết cảnh báo
export const num1 = (x: number) => x.toLocaleString('vi-VN', { maximumFractionDigits: 1 });
export const clock = (t: Date | number) =>
  new Date(t).toLocaleTimeString('vi-VN', { timeZone: process.env.TZ_NAME || 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', second: '2-digit' });

// detail: số liệu gây ra cảnh báo (giữ của lần đầu khi cảnh báo còn mở)
export async function openAlert(bin: Bin, type: AlertType, detail: string | null = null) {
  const [alert] = await q(
    `INSERT INTO alerts (bin_id, type, detail) VALUES ($1, $2, $3)
     ON CONFLICT (bin_id, type) WHERE resolved_at IS NULL DO NOTHING RETURNING *`, [bin.id, type, detail]);
  if (alert) {
    console.log(`[canh bao] ${bin.code}: ${type}`);
    broadcast({ type: 'alert', alert: { ...alert, bin_code: bin.code, bin_name: bin.name } });
  }
}

export async function resolveAlerts(binId: number, types: AlertType[], userId: number | null = null) {
  const rows = await q(
    `UPDATE alerts SET resolved_at = now(), resolved_by = $3
     WHERE bin_id = $1 AND type = ANY($2) AND resolved_at IS NULL RETURNING id`, [binId, types, userId]);
  if (rows.length) broadcast({ type: 'changed', bin_id: binId });
}

// Đánh giá lại cảnh báo mức đầy và lỗi cảm biến theo các mẫu mới nhất (lúc nắp đóng)
export async function evaluateAlerts(bin: Bin) {
  const recent = await q<{ quality: string; fill_pct: number | null; distance_cm: number | null; measured_at: Date }>(
    `SELECT quality, fill_pct, distance_cm, measured_at FROM telemetry WHERE bin_id = $1 AND NOT lid_open
     ORDER BY measured_at DESC LIMIT 3`, [bin.id]);
  if (recent.length === 3 && recent.every((r) => r.quality === 'SUSPECT')) {
    const values = [...recent].reverse().map((r) => `${clock(r.measured_at)}: ${r.distance_cm === null ? 'không có tiếng vọng' : num1(r.distance_cm) + ' cm'}`);
    await openAlert(bin, 'SENSOR_FAULT', `3 lần đo liên tiếp không hợp lệ khi nắp đóng (${values.join('; ')}). ` +
      `Hợp lệ khi đo được và không gần cảm biến hơn ${num1(bin.full_dist_cm - bin.tolerance_cm)} cm`);
  }
  if (recent[0]?.quality === 'OK') await resolveAlerts(bin.id, ['SENSOR_FAULT']);

  const fill = await latestOkFill(bin.id);
  if (fill === null) return;
  if (fill >= bin.full_pct) {
    await openAlert(bin, 'FULL');
    await resolveAlerts(bin.id, ['WARN']);
  } else if (fill >= bin.warn_pct) {
    await openAlert(bin, 'WARN');
    await resolveAlerts(bin.id, ['FULL']);
  } else {
    await resolveAlerts(bin.id, ['WARN', 'FULL']);
  }
}

async function latestOkFill(binId: number) {
  const [row] = await q<{ fill_pct: number }>(
    `SELECT fill_pct FROM telemetry WHERE bin_id = $1 AND quality = 'OK' AND NOT lid_open AND fill_pct IS NOT NULL
     ORDER BY measured_at DESC LIMIT 1`, [binId]);
  return row?.fill_pct ?? null;
}

// ---------- Thu gom ----------
// Một lần thu gom có thể được báo bởi cả nút, ứng dụng và mức đầy giảm: gộp các ghi nhận cách nhau < 10 phút.
export async function recordCollection(bin: Bin, method: 'AUTO_DETECT' | 'BUTTON' | 'MANUAL', at: Date,
  fillBefore: number | null, fillAfter: number | null, userId: number | null = null) {
  const mergeMs = bin.site === 'HUST' ? 0 : COLLECTION_MERGE_MS; // thùng HUST chỉ ghi nhận bằng cảm biến nên không có gì để gộp
  const result = await tx(async (c: pg.PoolClient) => {
    await c.query('SELECT pg_advisory_xact_lock($1)', [bin.id]);
    const near = (await c.query(
      `SELECT * FROM collection_events WHERE bin_id = $1
       AND collected_at BETWEEN $2::timestamptz - make_interval(secs => $3::float8 / 1000)
                            AND $2::timestamptz + make_interval(secs => $3::float8 / 1000)
       ORDER BY collected_at LIMIT 1`, [bin.id, at, mergeMs])).rows[0];
    if (near) {
      if (near.fill_after === null && fillAfter !== null) {
        await c.query('UPDATE collection_events SET fill_after = $2 WHERE id = $1', [near.id, fillAfter]);
      }
      if (near.user_id === null && userId !== null) { // nút và cảm biến không biết ai thu; xác nhận trên web thì biết
        await c.query('UPDATE collection_events SET user_id = $2 WHERE id = $1', [near.id, userId]);
      }
      return { event: near, created: false };
    }
    const before = fillBefore ?? (await c.query(
      `SELECT fill_pct FROM telemetry WHERE bin_id = $1 AND quality = 'OK' AND NOT lid_open AND fill_pct IS NOT NULL
       AND measured_at <= $2 ORDER BY measured_at DESC LIMIT 1`, [bin.id, at])).rows[0]?.fill_pct ?? null;
    const event = (await c.query(
      `INSERT INTO collection_events (bin_id, user_id, collected_at, fill_before, fill_after, method)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`, [bin.id, userId, at, before, fillAfter, method])).rows[0];
    return { event, created: true };
  });
  if (!result.created) broadcast({ type: 'changed', bin_id: bin.id });
  else {
    console.log(`[thu gom] ${bin.code}: ${method}`);
    await resolveAlerts(bin.id, ['WARN', 'FULL', 'DROP']); // đã có người thu: giảm bất thường trước đó coi như đã xử lý
    broadcast({ type: 'changed', bin_id: bin.id });
  }
  return result;
}

// ---------- Tổng hợp trạng thái ----------
export type BinSummary = Bin & {
  area_name: string | null; fill_pct: number | null; fill_at: Date | null; awaiting_reading: boolean;
  last_seen: Date | null; lid_open: boolean | null; last_quality: string | null; last_collected_at: Date | null;
  last_collected_pct: number | null;
  connection: string; state: BinState; rate_pct_h: number | null; eta: number | null; open_alerts: AlertType[];
  job_taken: boolean;
};

export async function binSummaries(opts: { includeHidden?: boolean; id?: number; site?: Site } = {}): Promise<BinSummary[]> {
  const rows = await q(
    `SELECT b.*, a.name AS area_name, lo.fill_pct, lo.measured_at AS fill_at,
            ls.received_at AS last_seen, ls.lid_open, ls.quality AS last_quality, lc.collected_at AS last_collected_at,
            lc.fill_before - lc.fill_after AS last_collected_pct,
            COALESCE((SELECT array_agg(type) FROM alerts WHERE bin_id = b.id AND resolved_at IS NULL), '{}') AS open_alerts,
            EXISTS (SELECT 1 FROM jobs WHERE bin_id = b.id AND status IN ('CLAIMED', 'CHECKED_IN')) AS job_taken
     FROM bins b
     LEFT JOIN areas a ON a.id = b.area_id
     LEFT JOIN LATERAL (SELECT fill_pct, measured_at FROM telemetry
       WHERE bin_id = b.id AND quality = 'OK' AND NOT lid_open AND fill_pct IS NOT NULL
       ORDER BY measured_at DESC LIMIT 1) lo ON true
     LEFT JOIN LATERAL (SELECT received_at, lid_open, quality FROM telemetry
       WHERE bin_id = b.id ORDER BY received_at DESC LIMIT 1) ls ON true
     -- Lần thu gần nhất; nút/web không có mức sau thu thì lấy mẫu OK đầu tiên sau lúc thu
     LEFT JOIN LATERAL (SELECT c.collected_at, c.fill_before, COALESCE(c.fill_after, (SELECT fill_pct FROM telemetry
         WHERE bin_id = b.id AND quality = 'OK' AND NOT lid_open AND fill_pct IS NOT NULL AND measured_at > c.collected_at
         ORDER BY measured_at LIMIT 1)) AS fill_after
       FROM collection_events c WHERE c.bin_id = b.id ORDER BY c.collected_at DESC LIMIT 1) lc ON true
     WHERE ($1 OR b.status = 'ACTIVE') AND b.status <> 'DELETED' AND ($2::int IS NULL OR b.id = $2)
       AND ($3::text IS NULL OR b.site = $3)
     ORDER BY b.code`, [opts.includeHidden ?? false, opts.id ?? null, opts.site ?? null]);

  const now = Date.now();
  return Promise.all(rows.map(async (r: any) => {
    // Sau thu gom mà chưa có mẫu mới thì hiển thị 0% cho tới lần đo kế tiếp
    const awaiting = !!(r.last_collected_at && (!r.fill_at || r.last_collected_at > r.fill_at));
    const fill: number | null = awaiting ? 0 : r.fill_pct;
    const since = new Date(Math.max(now - 86_400_000, r.last_collected_at?.getTime() ?? 0));
    const points = (await q<{ measured_at: Date; fill_pct: number }>(
      `SELECT measured_at, fill_pct FROM telemetry
       WHERE bin_id = $1 AND quality = 'OK' AND NOT lid_open AND fill_pct IS NOT NULL AND measured_at > $2
       ORDER BY measured_at`, [r.id, since])).map((p) => ({ t: p.measured_at.getTime(), fill: p.fill_pct }));
    const rate = fillRatePerHour(points);
    const conn = connection(r, now);
    return {
      ...r, fill_pct: fill, awaiting_reading: awaiting, connection: conn,
      last_collected_pct: r.last_collected_pct === null ? null : Math.round(r.last_collected_pct),
      state: binState(fill, r.warn_pct, r.full_pct, conn),
      rate_pct_h: rate === null ? null : Math.round(rate * 10) / 10,
      eta: etaToFull(fill, rate, r.full_pct, now),
    };
  }));
}

export async function priority(start: { lat: number; lng: number } | null, site: Site) {
  const items = priorityOrder(await binSummaries({ site }));
  const route = routeOrder(start, items.filter((b) => b.state === 'FULL' || b.state === 'WARN'));
  return { items, route };
}
