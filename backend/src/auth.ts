import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';

export type Role = 'ADMIN' | 'COLLECTOR' | 'HUST_STAFF' | 'STUDENT';
export type AuthUser = { id: number; name: string; role: Role };
export type Site = 'PUBLIC' | 'HUST';
// Vai trò quyết định phiên bản: mọi truy vấn thùng của người dùng phải lọc theo site này
export const siteOf = (role: Role): Site => (role === 'HUST_STAFF' || role === 'STUDENT' ? 'HUST' : 'PUBLIC');
export const MANAGERS: Role[] = ['ADMIN', 'HUST_STAFF'];

const secret = () => process.env.JWT_SECRET!;

export function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(password, salt, 32).toString('hex')}`;
}

export function verifyPassword(password: string, stored: string) {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  return timingSafeEqual(scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length), expected);
}

export function signToken(user: AuthUser) {
  return jwt.sign({ name: user.name, role: user.role }, secret(), {
    subject: String(user.id), expiresIn: '12h', algorithm: 'HS256',
  });
}

// Bắt buộc đăng nhập; truyền roles để giới hạn quyền
export function requireAuth(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    try {
      const payload = jwt.verify(token ?? '', secret(), { algorithms: ['HS256'] }) as jwt.JwtPayload;
      const user: AuthUser = { id: Number(payload.sub), name: payload.name, role: payload.role };
      if (roles.length && !roles.includes(user.role)) return res.status(403).json({ error: 'Không đủ quyền' });
      res.locals.user = user;
      next();
    } catch {
      res.status(401).json({ error: 'Chưa đăng nhập hoặc phiên đã hết hạn' });
    }
  };
}
