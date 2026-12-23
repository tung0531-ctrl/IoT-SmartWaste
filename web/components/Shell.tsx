'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { getUser, isHust, isManager, logout, type Role, type State, STATE_LABEL, type User } from '@/lib/api';

// Khung trang: thanh điều hướng + chặn trang khi chưa đăng nhập
// roles: vai trò được mở trang; bỏ trống là mọi vai trò
export function Shell({ children, roles }: { children: ReactNode; roles?: Role[] }) {
  const [user, setUser] = useState<User | null>(null);
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    const u = getUser();
    if (!u || !sessionStorage.getItem('token')) router.replace('/login');
    else if (roles && !roles.includes(u.role)) router.replace(isManager(u.role) ? '/' : '/collector');
    else setUser(u);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);
  if (!user) return null;
  const hust = isHust(user.role);
  const links = [
    ...(isManager(user.role) ? [{ href: '/', label: 'Tổng quan' }] : []),
    { href: '/collector', label: 'Thu gom' },
    ...(user.role === 'HUST_STAFF' ? [{ href: '/history', label: 'Lịch sử' }] : []),
    ...(isManager(user.role) ? [{ href: '/admin', label: 'Quản trị' }] : []),
    ...(!hust ? [{ href: '/login', label: 'Phiên bản HUST only' }] : []), // chỉ dẫn sang trang đăng nhập
  ];
  return (
    <>
      <header className={hust ? 'topbar hust' : 'topbar'}>
        <strong>♻ Smart Waste{hust && ' · HUST'}</strong>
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
