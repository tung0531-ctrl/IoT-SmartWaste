'use client';
import { useEffect, useRef } from 'react';
import type { Map as LeafletMap, LayerGroup } from 'leaflet';
import { type Bin, fmtPct, STATE_LABEL } from '@/lib/api';

const COLOR = { FULL: '#d64545', WARN: '#e0a100', NORMAL: '#2f9e44', UNKNOWN: '#868e96', OFFLINE: '#495057' };
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Bản đồ OpenStreetMap (cần Internet để tải nền bản đồ; không có mạng thì các điểm vẫn hiện trên nền trống)
// fitKey: đổi giá trị (vd. khu vực đang lọc) thì bản đồ tự căn lại theo các thùng đang hiện
export function BinMap({ bins, height = 360, fitKey = '' }: { bins: Bin[]; height?: number; fitKey?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const fitted = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    import('leaflet').then((L) => {
      if (cancelled || !box.current || map.current) return;
      map.current = L.map(box.current).setView([21.0055, 105.8433], 16);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '© OpenStreetMap',
      }).addTo(map.current);
      layer.current = L.layerGroup().addTo(map.current);
      draw(L);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (map.current) import('leaflet').then(draw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bins]);

  function draw(L: typeof import('leaflet')) {
    if (!map.current || !layer.current) return;
    layer.current.clearLayers();
    const points: [number, number][] = [];
    for (const b of bins) {
      if (b.lat === null || b.lng === null) continue;
      points.push([b.lat, b.lng]);
      L.circleMarker([b.lat, b.lng], { radius: 11, color: '#fff', weight: 2, fillColor: COLOR[b.state], fillOpacity: 0.95 })
        .bindPopup(`<b>${escape(b.name)}</b> (${escape(b.code)})<br>${STATE_LABEL[b.state]} · ${fmtPct(b.fill_pct)}<br><a href="/bins/${b.id}">Xem chi tiết</a>`)
        .bindTooltip(fmtPct(b.fill_pct), { permanent: true, direction: 'top', offset: [0, -10] })
        .addTo(layer.current);
    }
    if (points.length && fitted.current !== fitKey) {
      map.current.fitBounds(points, { padding: [40, 40], maxZoom: 18 });
      fitted.current = fitKey;
    }
  }

  return <div ref={box} className="map" style={{ height }} />;
}
