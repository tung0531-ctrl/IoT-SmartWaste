'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

export type State = 'FULL' | 'WARN' | 'NORMAL' | 'UNKNOWN' | 'OFFLINE';
export type Bin = {
  id: number; code: string; name: string; area_id: number | null; area_name: string | null;
  lat: number | null; lng: number | null; height_cm: number; full_dist_cm: number; warn_pct: number; full_pct: number;
  period_s: number; sample_s: number; change_pct: number; jump_pct: number; confirm_pct: number; tolerance_cm: number; drop_pct: number;
  source: 'REAL' | 'SIMULATED'; status: 'ACTIVE' | 'HIDDEN';
  fill_pct: number | null; fill_at: string | null; awaiting_reading: boolean; last_seen: string | null;
  lid_open: boolean | null; last_quality: string | null; last_collected_at: string | null; last_collected_pct: number | null;
  connection: 'ONLINE' | 'OFFLINE' | 'UNKNOWN'; state: State; rate_pct_h: number | null; eta: number | null;
  open_alerts: string[];
};
export type Place = { lat: number; lng: number; label: string; binId?: number };
export type RoutePlan = {
  order: number[]; exact: boolean; distance_m: number; duration_s: number;
  legs: { distance_m: number; duration_s: number }[]; path: [number, number][];
};
export type Alert = {
  id: number; bin_id: number; bin_code: string; bin_name: string; type: string; created_at: string;
  resolved_at: string | null; resolved_by_name: string | null; detail: string | null;
};
export type User = { id: number; name: string; role: 'ADMIN' | 'COLLECTOR' };

export const STATE_LABEL: Record<State, string> = {
  FULL: 'Đầy', WARN: 'Sắp đầy', NORMAL: 'Bình thường', UNKNOWN: 'Chưa có dữ liệu', OFFLINE: 'Mất kết nối',
};
export const ALERT_LABEL: Record<string, string> = {
  WARN: 'Sắp đầy', FULL: 'Đầy', OFFLINE: 'Mất kết nối', SENSOR_FAULT: 'Cảm biến bất thường', DROP: 'Giảm bất thường',
};
export const METHOD_LABEL: Record<string, string> = {
  AUTO_DETECT: 'Tự phát hiện', BUTTON: 'Nút trên thùng', MANUAL: 'Xác nhận trên web',
};

export const getUser = (): User | null => {
  try { return JSON.parse(localStorage.getItem('user') ?? 'null'); } catch { return null; }
};

export function logout() {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  location.href = '/login';
}

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch('/api' + path, {
    ...rest,
    headers: {
      ...(json !== undefined ? { 'content-type': 'application/json' } : {}),
      authorization: `Bearer ${localStorage.getItem('token') ?? ''}`,
    },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (res.status === 401 && path !== '/auth/login') logout();
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `Lỗi ${res.status}`);
  return res.status === 204 ? (undefined as T) : res.json();
}

// Kênh WebSocket dùng chung: backend báo "có thay đổi", trang tự tải lại dữ liệu
type Listener = (msg: any) => void;
const listeners = new Set<Listener>();
let socket: WebSocket | null = null;

function connectSocket() {
  const port = process.env.NEXT_PUBLIC_BACKEND_PORT ?? '4000';
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}:${port}/ws`);
  socket.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    listeners.forEach((l) => l(msg));
  };
  socket.onclose = () => {
    socket = null;
    setTimeout(() => { if (listeners.size) connectSocket(); }, 3000);
  };
}

export function useSocket(listener: Listener) {
  const ref = useRef(listener);
  ref.current = listener;
  useEffect(() => {
    const l: Listener = (m) => ref.current(m);
    listeners.add(l);
    if (!socket) connectSocket();
    return () => { listeners.delete(l); };
  }, []);
}

// Tải dữ liệu và tự làm mới khi có thay đổi (WebSocket), dự phòng 30 s/lần
export function useLive<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const load = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api<T>(path));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [path]);
  useEffect(() => {
    load();
    const id = setInterval(load, 30_000);
    return () => clearInterval(id);
  }, [load]);
  useSocket((msg) => {
    if (msg.type === 'reply') return;
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 300);
  });
  return { data, error, reload: load };
}

export const fmtTime = (v: string | number | null) =>
  v === null ? '—' : new Date(v).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });

export function fmtAgo(v: string | null) {
  if (!v) return '—';
  const s = Math.round((Date.now() - new Date(v).getTime()) / 1000);
  if (s < 60) return `${Math.max(s, 0)} giây trước`;
  if (s < 3600) return `${Math.round(s / 60)} phút trước`;
  if (s < 86400) return `${Math.round(s / 3600)} giờ trước`;
  return fmtTime(v);
}

export function fmtEta(bin: Bin) {
  if (bin.state === 'FULL') return 'Đã đầy';
  if (bin.eta === null) return '—';
  const h = (bin.eta - Date.now()) / 3_600_000;
  return h < 1 ? `~${Math.max(1, Math.round(h * 60))} phút` : h < 48 ? `~${h.toFixed(1)} giờ` : fmtTime(bin.eta);
}

export const fmtPct = (v: number | null) => (v === null ? '—' : `${Math.round(v)}%`);
