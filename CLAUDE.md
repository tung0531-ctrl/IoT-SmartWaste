# Smart Waste – hướng dẫn cho người và AI làm việc trên repo này

- Đọc `SYSTEM.md` trước khi sửa: đó là tài liệu chuẩn (kiến trúc, bảng chân ESP32, điện trở, hợp đồng MQTT, CSDL, quy tắc nghiệp vụ, API, nhật ký quyết định).
- Cách cài và chạy: `README.md`. Sơ đồ mạch: `hardware/wiring.svg`.
- Kiến trúc đã chốt: ESP32 → MQTT (Mosquitto) → Node.js → PostgreSQL → Next.js. Không đổi sang HTTP/Flask/SQLite.
- Thay đổi quyết định (chân, ngưỡng, định dạng bản tin, bảng CSDL) thì cập nhật `SYSTEM.md` mục 12 (kèm ngày) và làm theo quy ước mục 14.
- Kiểm tra trước khi đẩy: `backend`: `npm test`, `npx tsc`; `web`: `npm run build`; firmware biên dịch được trong Arduino IDE (board ESP32 Dev Module).
- Secret nằm ở `SECRETS.local.md` trên máy chạy hệ thống, không có trong repo. Không commit `.env`, `broker/passwd`, `SECRETS.local.md`.
