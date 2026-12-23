'use client';
import { type FormEvent, useState } from 'react';
import { api, isManager, type User } from '@/lib/api';

export default function LoginPage() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    try {
      const { token, user } = await api<{ token: string; user: User }>('/auth/login', {
        method: 'POST', json: { email: form.get('email'), password: form.get('password') },
      });
      sessionStorage.setItem('token', token);
      sessionStorage.setItem('user', JSON.stringify(user));
      location.href = isManager(user.role) ? '/' : '/collector'; // vai trò quyết định phiên bản (bên ngoài / HUST)
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="login card">
      <h1>♻ Smart Waste</h1>
      <form onSubmit={submit}>
        <label>Email<input name="email" type="email" required autoComplete="username" /></label>
        <label>Mật khẩu<input name="password" type="password" required autoComplete="current-password" /></label>
        {error && <div className="error">{error}</div>}
        <button className="primary" disabled={busy}>Đăng nhập</button>
      </form>
    </main>
  );
}
