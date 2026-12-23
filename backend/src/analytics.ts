// Các phép tính thuần (không chạm CSDL) để dễ kiểm thử.

export type Point = { t: number; fill: number }; // t: mili giây
export type BinState = 'FULL' | 'WARN' | 'NORMAL' | 'UNKNOWN' | 'OFFLINE';

export const COLLECTION_MERGE_MS = 10 * 60_000; // các ghi nhận thu gom trong 10 phút được gộp làm một

// Quá 2 chu kỳ gửi không có tin thì coi là offline (bộ kiểm tra chạy mỗi 5 s nên trừ 5 s)
export const offlineAfterMs = (periodS: number) => 2 * periodS * 1000 - 5000;

// Mức đầy giảm: từ dropPct trở lên là một lần thu gom; từ minPct tới dưới dropPct là giảm bất thường (rác không tự vơi)
export function classifyDrop(before: number, after: number, dropPct: number, minPct: number): 'COLLECTION' | 'DROP' | null {
  const drop = before - after;
  return drop >= dropPct ? 'COLLECTION' : drop >= minPct ? 'DROP' : null;
}

// Tốc độ đầy (%/giờ) bằng hồi quy tuyến tính; cần >= 3 điểm trải >= 10 phút
export function fillRatePerHour(points: Point[]): number | null {
  if (points.length < 3 || points.at(-1)!.t - points[0].t < 10 * 60_000) return null;
  const n = points.length;
  const meanT = points.reduce((s, p) => s + p.t, 0) / n;
  const meanF = points.reduce((s, p) => s + p.fill, 0) / n;
  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.t - meanT) * (p.fill - meanF);
    den += (p.t - meanT) ** 2;
  }
  return den === 0 ? null : (num / den) * 3_600_000;
}

// Thời điểm dự kiến đạt ngưỡng đầy (ms), null nếu không tăng
export function etaToFull(fill: number | null, ratePerHour: number | null, fullPct: number, now: number): number | null {
  if (fill === null) return null;
  if (fill >= fullPct) return now;
  if (ratePerHour === null || ratePerHour <= 0.01) return null;
  return now + ((fullPct - fill) / ratePerHour) * 3_600_000;
}

export function binState(fill: number | null, warnPct: number, fullPct: number, connection: string): BinState {
  if (connection === 'OFFLINE') return 'OFFLINE';
  if (fill === null) return 'UNKNOWN';
  if (fill >= fullPct) return 'FULL';
  if (fill >= warnPct) return 'WARN';
  return 'NORMAL';
}

const RANK: Record<BinState, number> = { FULL: 0, WARN: 1, NORMAL: 2, UNKNOWN: 3, OFFLINE: 4 };

// Đầy trước, sắp đầy sau; cùng nhóm thì thùng sắp chạm ngưỡng sớm hơn, rồi thùng đầy hơn
export function priorityOrder<T extends { state: BinState; eta: number | null; fill_pct: number | null }>(items: T[]): T[] {
  return [...items].sort((a, b) =>
    RANK[a.state] - RANK[b.state] ||
    (a.eta ?? Infinity) - (b.eta ?? Infinity) ||
    (b.fill_pct ?? -1) - (a.fill_pct ?? -1));
}

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

// Gợi ý thứ tự đi: từ điểm xuất phát, luôn tới thùng gần nhất chưa ghé.
// shortcut: láng giềng gần nhất, không tối ưu lộ trình (ngoài phạm vi báo cáo); thùng thiếu toạ độ xếp cuối.
export function routeOrder<T extends { lat: number | null; lng: number | null }>(
  start: { lat: number; lng: number } | null, stops: T[]): T[] {
  const located = stops.filter((s) => s.lat !== null && s.lng !== null);
  const rest = stops.filter((s) => s.lat === null || s.lng === null);
  const route: T[] = [];
  let here = start ?? (located[0] ? { lat: located[0].lat!, lng: located[0].lng! } : null);
  while (located.length && here) {
    let best = 0;
    for (let i = 1; i < located.length; i++) {
      if (distanceKm(here, located[i] as any) < distanceKm(here, located[best] as any)) best = i;
    }
    const [next] = located.splice(best, 1);
    route.push(next);
    here = { lat: next.lat!, lng: next.lng! };
  }
  return [...route, ...rest];
}
