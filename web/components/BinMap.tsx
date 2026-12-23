'use client';
import { useEffect, useRef } from 'react';
import type { Map as LeafletMap, LayerGroup } from 'leaflet';
import { type Bin, fmtPct, type Place, type RoutePlan, STATE_LABEL } from '@/lib/api';

const COLOR = { FULL: '#d64545', WARN: '#e0a100', NORMAL: '#2f9e44', UNKNOWN: '#868e96', OFFLINE: '#495057' };
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Bản đồ OpenStreetMap (cần Internet để tải nền bản đồ; không có mạng thì các điểm vẫn hiện trên nền trống)
// fitKey: đổi giá trị (vd. khu vực đang lọc) thì bản đồ tự căn lại theo các thùng đang hiện
// dump: vị trí cần đổ của việc đang nhận (bản HUST)
// route: tô tuyến lên đường và đánh số thùng theo thứ tự đi; onPick: có thì bấm bản đồ sẽ trả về tọa độ
export function BinMap({ bins, height = 360, fitKey = '', route = null, start = null, end = null, dump = null, onPick }: {
  bins: Bin[]; height?: number; fitKey?: string; route?: RoutePlan | null; start?: Place | null; end?: Place | null; dump?: Place | null;
  onPick?: (p: { lat: number; lng: number }) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const routeLayer = useRef<LayerGroup | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const fitted = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    import('leaflet').then((L) => {
      if (cancelled || !box.current || map.current) return;
      map.current = L.map(box.current).setView([21.0055, 105.8433], 16);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '© OpenStreetMap',
      }).addTo(map.current);
      routeLayer.current = L.layerGroup().addTo(map.current); // dưới các điểm thùng
      layer.current = L.layerGroup().addTo(map.current);
      map.current.on('click', (e) => pick.current?.({ lat: e.latlng.lat, lng: e.latlng.lng }));
      draw(L);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (map.current) import('leaflet').then(draw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bins, route, dump]);

  useEffect(() => {
    import('leaflet').then((L) => {
      if (!map.current || !routeLayer.current) return;
      routeLayer.current.clearLayers();
      if (route) {
        L.polyline(route.path, { color: '#fff', weight: 10, opacity: 0.9, interactive: false }).addTo(routeLayer.current);
        const line = L.polyline(route.path, { color: '#1c64c4', weight: 6, interactive: false }).addTo(routeLayer.current);
        map.current.fitBounds(line.getBounds(), { padding: [30, 30] });
      }
      const same = start && end && start.lat === end.lat && start.lng === end.lng;
      for (const [p, text] of [[start, same ? 'Đầu & cuối' : 'Đầu'], [same ? null : end, 'Cuối']] as const) {
        if (p) L.marker([p.lat, p.lng], { icon: L.divIcon({ className: 'pin', html: `<span>${text}</span>`, iconSize: [0, 0] }), interactive: false, zIndexOffset: 1000 }).addTo(routeLayer.current);
      }
    });
  }, [route, start, end]);

  useEffect(() => { map.current?.invalidateSize(); }, [height]);

  function draw(L: typeof import('leaflet')) {
    if (!map.current || !layer.current) return;
    layer.current.clearLayers();
    const points: [number, number][] = [];
    for (const b of bins) {
      if (b.lat === null || b.lng === null) continue;
      points.push([b.lat, b.lng]);
      const stop = route ? route.order.indexOf(b.id) + 1 : 0;
      const marker = stop
        ? L.marker([b.lat, b.lng], { icon: L.divIcon({ className: 'stop-no', html: `<span style="background:${COLOR[b.state]}">${stop}</span>`, iconSize: [24, 24] }) })
        : L.circleMarker([b.lat, b.lng], { radius: 11, color: '#fff', weight: 2, fillColor: COLOR[b.state], fillOpacity: 0.95 });
      marker
        .bindPopup(`<b>${escape(b.name)}</b> (${escape(b.code)})<br>${STATE_LABEL[b.state]} · ${fmtPct(b.fill_pct)}<br><a href="/bins/${b.id}">Xem chi tiết</a>`)
        // có tuyến thì chỉ hiện khi rê chuột, để không che đường
        .bindTooltip(route ? `${escape(b.name)} · ${fmtPct(b.fill_pct)}` : fmtPct(b.fill_pct), { permanent: !route, direction: 'top', offset: [0, -10] })
        .addTo(layer.current);
    }
    if (dump) {
      points.push([dump.lat, dump.lng]);
      L.marker([dump.lat, dump.lng], { icon: L.divIcon({ className: 'pin', html: `<span>Điểm đổ: ${escape(dump.label)}</span>`, iconSize: [0, 0] }), interactive: false }).addTo(layer.current);
      L.circleMarker([dump.lat, dump.lng], { radius: 9, color: '#fff', weight: 2, fillColor: '#1c64c4', fillOpacity: 1, interactive: false }).addTo(layer.current);
    }
    if (points.length && fitted.current !== fitKey) {
      map.current.fitBounds(points, { padding: [40, 40], maxZoom: 18 });
      fitted.current = fitKey;
    }
  }

  // Lớp bọc riêng: đổi className của chính khung bản đồ sẽ xoá mất class của Leaflet
  return <div className={onPick ? 'picking' : undefined}><div ref={box} className="map" style={{ height }} /></div>;
}
