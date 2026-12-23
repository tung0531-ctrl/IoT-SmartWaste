// Cổng HTTPS cho điện thoại: trình duyệt chỉ cho lấy GPS trên trang HTTPS.
// Nhận ở cổng 3443, chuyển tiếp sang web (3000) và WebSocket của backend (4000). Chạy: npm run https
// Chứng chỉ tự ký, tạo một lần trong certs/ (không commit); điện thoại sẽ hỏi một lần, chọn "vẫn tiếp tục".
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

const PORT = Number(process.env.HTTPS_PORT ?? 3443), WEB = Number(process.env.WEB_PORT ?? 3000), BACKEND = Number(process.env.NEXT_PUBLIC_BACKEND_PORT ?? 4000);
const at = (name) => new URL(`./certs/${name}`, import.meta.url);
if (!existsSync(at('key.pem'))) {
  mkdirSync(at(''), { recursive: true });
  const gitOpenssl = 'C:/Program Files/Git/usr/bin/openssl.exe'; // đi kèm Git for Windows
  execFileSync(existsSync(gitOpenssl) ? gitOpenssl : 'openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365',
    '-subj', '/CN=smart-waste', '-keyout', 'key.pem', '-out', 'cert.pem'], { cwd: at(''), stdio: 'ignore' });
}

const server = https.createServer({ key: readFileSync(at('key.pem')), cert: readFileSync(at('cert.pem')) }, (req, res) => {
  const headers = { ...req.headers, 'x-forwarded-proto': 'https', 'x-forwarded-for': req.socket.remoteAddress };
  const up = http.request({ host: '127.0.0.1', port: WEB, path: req.url, method: req.method, headers }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end('Web chưa chạy'); });
  req.pipe(up);
});
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/ws') return socket.destroy();
  const up = net.connect(BACKEND, '127.0.0.1', () => {
    up.write(`GET /ws HTTP/1.1\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
    up.write(head);
    up.pipe(socket).pipe(up);
  });
  up.on('error', () => socket.destroy());
  socket.on('error', () => up.destroy());
});
server.listen(PORT, '0.0.0.0', () => console.log(`HTTPS chay tai https://<IP-laptop>:${PORT}`));
