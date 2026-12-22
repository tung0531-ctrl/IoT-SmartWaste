import type { Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';

let wss: WebSocketServer | null = null;

// WebSocket chỉ báo "có thay đổi"; dữ liệu thật lấy qua REST có đăng nhập, nên kênh này không cần xác thực.
export function attachWebSocket(server: Server) {
  wss = new WebSocketServer({ server, path: '/ws' });
}

export function broadcast(message: object) {
  const text = JSON.stringify(message);
  for (const client of wss?.clients ?? []) {
    if (client.readyState === WebSocket.OPEN) client.send(text);
  }
}
