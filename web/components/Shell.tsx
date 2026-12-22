'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { getUser, logout, type State, STATE_LABEL, type User } from '@/lib/api';

// Khung trang: thanh điều hướng + chặn trang khi chưa đăng nhập
export function Shell({ children, adminOnly = false }: { children: ReactNode; adminOnly?: boolean }) {
  const [user, setUser] = useState<User | null>(null);
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    const u = getUser();
    if (!u || !localStorage.getItem('token')) router.replace('/login');
    else if (adminOnly && u.role !== 'ADMIN') router.replace('/collector');
    else setUser(u);
  }, [router, adminOnly]);
  if (!user) return null;
  const links = [
    ...(user.role === 'ADMIN' ? [{ href: '/', label: 'Tổng quan' }] : []),
    { href: '/collector', label: 'Thu gom' },
    ...(user.role === 'ADMIN' ? [{ href: '/admin', label: 'Quản trị' }] : []),
  ];
  return (
    <>
      <header className="topbar">
        <strong>♻ Smart Waste</strong>
        <nav>
          {links.map((l) => <Link key={l.href} href={l.href} className={path === l.href ? 'active' : ''}>{l.label}</Link>)}
        </nav>
        <span className="who">{user.name}</span>
        <button className="link" onClick={logout}>Đăng xuất</button>
      </header>
      <main>{children}</main>
    </>
  );
}

export const StateBadge = ({ state }: { state: State }) => (
  <span className={`badge s-${state}`}>{STATE_LABEL[state]}</span>
);

export function FillBar({ fill, warn, full }: { fill: number | null; warn: number; full: number }) {
  const level = fill === null ? 'UNKNOWN' : fill >= full ? 'FULL' : fill >= warn ? 'WARN' : 'NORMAL';
  return (
    <div className="fillbar" title={fill === null ? 'Chưa có dữ liệu' : `${Math.round(fill)}%`}>
      <div className={`fill s-${level}`} style={{ width: `${fill ?? 0}%` }} />
      <span>{fill === null ? '—' : `${Math.round(fill)}%`}</span>
    </div>
  );
}
