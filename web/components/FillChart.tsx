'use client';
import { fmtTime, METHOD_LABEL } from '@/lib/api';

type Point = { measured_at: string; fill_pct: number | null; quality: string; lid_open: boolean };
type Collection = { collected_at: string; method: string };

// Biểu đồ lịch sử mức đầy: đường các mẫu OK, chấm cam = mẫu nghi ngờ, vạch xanh = lần thu gom
export function FillChart({ points, collections, warn, full, hours }: {
  points: Point[]; collections: Collection[]; warn: number; full: number; hours: number;
}) {
  const W = 760, H = 260, L = 40, R = 12, T = 12, B = 28;
  const end = Date.now();
  const start = end - hours * 3_600_000;
  const x = (t: number) => L + ((t - start) / (end - start)) * (W - L - R);
  const y = (f: number) => T + (1 - f / 100) * (H - T - B);
  const ok = points.filter((p) => p.quality === 'OK' && !p.lid_open && p.fill_pct !== null);
  const suspect = points.filter((p) => p.quality === 'SUSPECT' && !p.lid_open);
  const path = ok.map((p, i) => `${i ? 'L' : 'M'}${x(+new Date(p.measured_at)).toFixed(1)},${y(p.fill_pct!).toFixed(1)}`).join('');
  const ticks = Array.from({ length: 5 }, (_, i) => start + (i * (end - start)) / 4);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Biểu đồ lịch sử mức đầy">
      {[0, 25, 50, 75, 100].map((f) => (
        <g key={f}>
          <line x1={L} x2={W - R} y1={y(f)} y2={y(f)} stroke="#e9ecef" />
          <text x={L - 6} y={y(f) + 4} textAnchor="end" fontSize="11" fill="#868e96">{f}%</text>
        </g>
      ))}
      {ticks.map((t) => (
        <text key={t} x={x(t)} y={H - 8} textAnchor="middle" fontSize="11" fill="#868e96">{fmtTime(t)}</text>
      ))}
      <line x1={L} x2={W - R} y1={y(warn)} y2={y(warn)} stroke="#e0a100" strokeDasharray="5 4" />
      <line x1={L} x2={W - R} y1={y(full)} y2={y(full)} stroke="#d64545" strokeDasharray="5 4" />
      {collections.map((c) => (
        <line key={c.collected_at} x1={x(+new Date(c.collected_at))} x2={x(+new Date(c.collected_at))} y1={T} y2={H - B}
          stroke="#1c7ed6" strokeWidth="2"><title>{`Thu gom ${fmtTime(c.collected_at)} – ${METHOD_LABEL[c.method]}`}</title></line>
      ))}
      <path d={path} fill="none" stroke="#2f9e44" strokeWidth="2" />
      {ok.map((p) => (
        <circle key={p.measured_at} cx={x(+new Date(p.measured_at))} cy={y(p.fill_pct!)} r="2.5" fill="#2f9e44">
          <title>{`${fmtTime(p.measured_at)}: ${Math.round(p.fill_pct!)}%`}</title>
        </circle>
      ))}
      {suspect.map((p) => (
        <circle key={p.measured_at} cx={x(+new Date(p.measured_at))} cy={y(p.fill_pct ?? 0)} r="3.5" fill="#f08c00">
          <title>{`${fmtTime(p.measured_at)}: mẫu nghi ngờ (SUSPECT)`}</title>
        </circle>
      ))}
      {!ok.length && <text x={W / 2} y={H / 2} textAnchor="middle" fill="#868e96">Chưa có số đo trong khoảng này</text>}
    </svg>
  );
}
