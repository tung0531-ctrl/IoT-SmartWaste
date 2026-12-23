import { createServer } from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import { ZodError } from 'zod';
import { initSchema, q } from './db.ts';
import { hashPassword, requireAuth } from './auth.ts';
import { api } from './api.ts';
import { startMqtt } from './mqtt.ts';
import { startSimulator } from './sim.ts';
import { startPeople } from './people.ts';
import { sweepJobs } from './jobs.ts';
import { type Bin, clock, connection, lastSeen, loadLastSeen, openAlert } from './state.ts';
import { attachWebSocket, broadcast } from './ws.ts';

for (const key of ['DATABASE_URL', 'MQTT_URL', 'MQTT_USER', 'MQTT_PASSWORD', 'JWT_SECRET', 'ADMIN_EMAIL', 'ADMIN_PASSWORD']) {
  if (!process.env[key]) throw new Error(`Thiếu biến môi trường ${key} trong file .env`);
}
if (process.env.JWT_SECRET!.length < 32 || process.env.JWT_SECRET!.startsWith('DOI_THANH')) {
  throw new Error('JWT_SECRET phải là chuỗi ngẫu nhiên dài ít nhất 32 ký tự');
}

await initSchema();
const [{ count }] = await q<{ count: number }>('SELECT count(*)::int AS count FROM users');
if (count === 0) {
  await q(`INSERT INTO users (name, email, password_hash, role) VALUES ('Quản trị viên', $1, $2, 'ADMIN')`,
    [process.env.ADMIN_EMAIL, hashPassword(process.env.ADMIN_PASSWORD!)]);
  console.log(`Da tao tai khoan quan tri ${process.env.ADMIN_EMAIL}`);
}
await loadLastSeen();

const app = express();
app.set('trust proxy', 'loopback'); // web Next.js chuyển tiếp /api từ cùng máy
app.use('/api/jobs/checkout', requireAuth('STUDENT'), express.json({ limit: '4mb' })); // có ảnh kèm theo
app.use(express.json({ limit: '20kb' }));
app.use('/api', api);
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) return res.status(400).json({ error: err.issues[0]?.message ?? 'Dữ liệu không hợp lệ' });
  console.error(err);
  res.status(500).json({ error: 'Lỗi máy chủ' });
});

const server = createServer(app);
attachWebSocket(server);
startMqtt();
startSimulator();
await startPeople();

// Phát hiện thiết bị im lặng quá 2 chu kỳ gửi (bổ sung cho LWT của broker)
setInterval(async () => {
  try {
    for (const bin of await q<Bin>(`SELECT * FROM bins WHERE status = 'ACTIVE'`)) {
      if (lastSeen.has(bin.id) && connection(bin) === 'OFFLINE') {
        await openAlert(bin, 'OFFLINE', `Không nhận được tin từ ${clock(lastSeen.get(bin.id)!)} (quá 2 chu kỳ gửi ${bin.period_s} s)`);
        broadcast({ type: 'changed', bin_id: bin.id });
      }
    }
  } catch (e) {
    console.error('[watchdog]', (e as Error).message);
  }
}, 5000);

// Đóng các việc quá hạn check-in / check-out (phiên bản HUST)
setInterval(() => sweepJobs().catch((e) => console.error('[viec]', e.message)), 2000);

const port = Number(process.env.PORT ?? 4000);
server.listen(port, '0.0.0.0', () => console.log(`Backend chay tai http://localhost:${port} (API /api, WebSocket /ws)`));
