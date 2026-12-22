# Smart Waste – tài liệu hệ thống (bản thống nhất)

Tài liệu này là **nguồn chuẩn** cho mọi quyết định triển khai. Khi code, báo cáo bài 2 và tài liệu này khác nhau, làm theo tài liệu này rồi ghi lại thay đổi ở [mục 12](#12-nhật-ký-quyết-định).
Cách cài đặt và chạy từng bước nằm ở [README.md](README.md); sơ đồ lắp mạch ở [hardware/wiring.svg](hardware/wiring.svg).

Cập nhật lần cuối: 22/12/2026.

---

## 1. Mục tiêu và phạm vi

- **Bài toán:** đo mức đầy thùng rác bằng cảm biến siêu âm, cảnh báo khi sắp đầy/đầy, lưu lịch sử và gợi ý thùng nào cần thu trước (báo cáo bài 2, nhóm 16, mã lớp 172929).
- **Quy mô mô hình:** 1 thùng thật (ESP32) + nhiều thùng mô phỏng (Python), trong một mạng LAN Wi-Fi.
- **Người dùng:** quản trị (ADMIN) quản lý thùng, ngưỡng, tài khoản, xem thống kê; nhân viên thu gom (COLLECTOR) xem thùng cần thu trên điện thoại và xác nhận đã thu.
- **Ngoài phạm vi** (theo báo cáo): pin dài hạn, mạng truyền xa (LoRa/NB-IoT), phân loại rác, tối ưu lộ trình xe.

**Hướng đã chốt:** làm **đúng kiến trúc trong báo cáo** (MQTT + Node.js + PostgreSQL + Next.js). Không dùng hướng Flask + SQLite + HTTP trong repo `ducvuong29/Iot-Smart_Bin` của thành viên khác.

## 2. Kiến trúc

```
[Thùng thật] ESP32 + HC-SR04 ─┐                                       ┌─> PostgreSQL
                              ├─ Wi-Fi, MQTT ─> Mosquitto ─> Backend ─┤
[Thùng mô phỏng] Python ──────┘    (QoS 1, LWT)   (Node.js)           └─ REST + WebSocket ─> Web Next.js
                                                                                              (laptop, điện thoại)
Chiều ngược lại: Backend ─> Mosquitto ─> thùng: cấu hình (retained) và lệnh
```

| Lớp | Công nghệ | Thư mục | Cổng |
|---|---|---|---|
| Thiết bị | ESP32 DevKit V1 (WROOM-32), Arduino core ESP32 4.0.0, ArduinoJson 7, esp-mqtt có sẵn trong core | `firmware/smart_waste/` | – |
| Mô phỏng | Python 3.13, paho-mqtt 2.x | `simulator/` | – |
| Truyền thông | Mosquitto 2.1.4, tài khoản + ACL theo thùng | `broker/` | 1883 |
| Backend | Node.js 26 (chạy thẳng TypeScript), Express 5, mqtt.js 5 (MQTT 5), pg, ws, zod, jsonwebtoken | `backend/` | 4000 (`/api`, `/ws`) |
| CSDL | PostgreSQL 17 | – | 5432 |
| Web | Next.js 16 (App Router, toàn bộ trang chạy phía trình duyệt), React 19, Leaflet | `web/` | 3000 |

Web gọi `/api/...` trên chính cổng 3000; Next.js chuyển tiếp sang backend (`BACKEND_URL`, mặc định `http://127.0.0.1:4000`). WebSocket nối thẳng `ws://<máy>:4000/ws`.

## 3. Phần cứng

### 3.1 Bảng chân (chuẩn)

| Linh kiện | Chân ESP32 | Cách nối |
|---|---|---|
| HC-SR04 VCC / GND | VIN (5 V) / GND | ESP32 cấp nguồn qua USB 5 V |
| HC-SR04 TRIG | **GPIO23** | Nối thẳng |
| HC-SR04 ECHO | **GPIO18** | ECHO → R1 1,5 kΩ → GPIO18; GPIO18 → R2 2,2 kΩ → GND |
| Reed switch nắp | GPIO27 + GND | `INPUT_PULLUP`; LOW = nắp đóng. Nam châm trên nắp |
| Nút "đã thu gom" | GPIO26 + GND | `INPUT_PULLUP`; chống dội 50 ms. Giữ khi cắm điện = mở trang cài đặt |
| LED xanh / vàng / đỏ | GPIO25 / 33 / 32 | Mỗi LED qua 220 Ω, cực âm về GND |
| Đo pin (tuỳ chọn) | GPIO34 | 2,2 kΩ / 2,2 kΩ (tỉ lệ 2); chỉ khi chạy pin 18650; mặc định tắt (`HAS_BATTERY_DIVIDER = false`) |

**Chân cấm dùng:** GPIO0, 2, 5, 12, 15 (chân khởi động), GPIO6–11 (flash), GPIO1, 3 (Serial). GPIO34–39 chỉ đọc vào, không có kéo lên.
Báo cáo gốc ghi TRIG = GPIO5; đã đổi sang GPIO23 vì GPIO5 là chân khởi động.

### 3.2 Điện trở (nhóm chỉ có 100, 220, 680, 1,5 k, 2,2 kΩ)

| Vị trí | Giá trị | Tính toán |
|---|---|---|
| Cầu chia ECHO | 1,5 kΩ / 2,2 kΩ | 5 × 2,2 / 3,7 ≈ 2,97 V (ESP32: mức cao ≥ ~2,5 V, tối đa 3,6 V); dòng ≈ 1,4 mA |
| LED đỏ, vàng | 220 Ω | (3,3 − 2,0) / 220 ≈ 6 mA |
| LED xanh lá thường | 220 Ω | ≈ 5 mA. Nếu là LED xanh rất sáng (~3,0 V) bị mờ → 100 Ω (≈ 3 mA) |
| Không dùng | 680 Ω + 1,5 kΩ cho ECHO | 3,44 V > 3,3 V |

### 3.3 Hiệu chuẩn
- `height_cm` (H_rỗng): khoảng cách cảm biến → đáy khi thùng rỗng.
- `full_dist_cm` (H_đầy): khoảng cách cảm biến → vạch "đầy". Nên ≥ 5 cm (HC-SR04 mù dưới 2 cm).
- Ràng buộc: `height_cm > full_dist_cm + 2`.
- Đo bằng nút **Đo mốc rỗng / Đo mốc đầy** trên trang Quản trị (lệnh `calibrate`), hoặc nhập tay.

## 4. Firmware ESP32

### 4.1 Khởi động và Wi-Fi
- Cấu hình lưu trong `Preferences` (namespace `sw`): `ssid, pass, host, port, code, mpass, empty, full, warn, fullp, period, boot`.
- Chưa có `ssid`/`code`, hoặc giữ nút GPIO26 khi cắm điện → **chế độ cài đặt**: phát Wi-Fi `SmartWaste-xxxx` (mật khẩu `12345678`), trang `http://192.168.4.1` nhập Wi-Fi, IP broker, cổng, mã thùng, mật khẩu MQTT → lưu → khởi động lại. Đèn vàng nhấp nháy. (Cùng kiểu với bài 5 câu c.)
- Đã có cấu hình: `WiFi.begin()` **không chờ**; mất Wi-Fi vẫn đo. Không tự mở lại trang cài đặt khi mất mạng.
- `boot_id` tăng 1 mỗi lần khởi động (lưu flash); `seq` đếm lại từ 1 mỗi lần khởi động.

### 4.2 Đo và kiểm tra chất lượng (mỗi 10 s)
1. Nắp mở → không đo, bản ghi `lid_open = true`, `quality = SUSPECT`, `fill_pct = null`.
2. Nắp đóng → 5 lần đo cách nhau 60 ms, bỏ giá trị ngoài 2–400 cm, cần ≥ 3 giá trị hợp lệ, lấy trung vị.
3. Gán `SUSPECT` khi: không đủ giá trị (timeout), hoặc ngoài khoảng hiệu chuẩn ±3 cm.
4. `fill = (H_rỗng − d) / (H_rỗng − H_đầy) × 100`, kẹp 0–100.
5. **Nhảy đột ngột** (lệch ≥ 30% so với mẫu OK trước):
   - Nắp có mở kể từ lần đo trước (đổ rác / thu gom) → chấp nhận `OK` ngay.
   - Nắp không mở → `SUSPECT`; mẫu kế tiếp lệch < 5% so với mẫu nhảy thì chấp nhận `OK`.

   Quy tắc này giải quyết mâu thuẫn trong báo cáo giữa "mẫu nhảy bị SUSPECT" và "giảm ≥ 30% là thu gom".

### 4.3 Khi nào gửi
Đưa vào hàng đợi nếu: đến chu kỳ `period_s` (mặc định 60 s), **hoặc** mẫu OK đổi ≥ 5% so với lần gửi trước, **hoặc** đổi mức (dưới ngưỡng / sắp đầy / đầy), **hoặc** chất lượng đổi (OK / SUSPECT / nắp mở). Nút "đã thu" tạo bản ghi `COLLECTION`.

### 4.4 Hàng đợi và gửi bù
- Hàng đợi vòng trong RAM, 200 bản ghi (≈ 3 giờ ở chu kỳ 60 s); đầy thì bỏ bản cũ nhất.
- Gửi từng bản ghi QoS 1, **chỉ xoá khi nhận PUBACK** (sự kiện `MQTT_EVENT_PUBLISHED`); quá 5 s hoặc mất kết nối thì gửi lại.
- `age_ms` được tính **lúc gửi** = `millis()` hiện tại − lúc đo.
- Mất điện thì mất phần chưa gửi (chấp nhận; báo cáo chỉ yêu cầu chịu được mất Wi-Fi 5 phút).

### 4.5 LED
Theo mẫu OK gần nhất: xanh < `warn_pct` ≤ vàng < `full_pct` ≤ đỏ. Chưa có mẫu OK → tắt hết.

## 5. Hợp đồng MQTT

Tài khoản MQTT của thùng = **mã thùng** (`code`, khớp `^[A-Za-z0-9_-]{1,32}$`), client id = mã thùng. Backend dùng tài khoản `backend`.

| Chủ đề | Chiều | QoS / retain | Nội dung |
|---|---|---|---|
| `smartwaste/bins/{code}/telemetry` | thùng → server | 1 / không | JSON mẫu đo (dưới đây) |
| `smartwaste/bins/{code}/event` | thùng → server | 1 / không | `{"boot_id","seq","age_ms","type":"COLLECTION"}` |
| `smartwaste/bins/{code}/status` | thùng → server | 1 / **có** | `online` khi kết nối; `offline` là LWT |
| `smartwaste/bins/{code}/config` | server → thùng | 1 / **có** | `{"empty_cm","full_cm","warn_pct","full_pct","period_s"}` |
| `smartwaste/bins/{code}/cmd` | server → thùng | 1 / không | `{"cmd":"ping"}`, `{"cmd":"calibrate","target":"empty"\|"full"}`, `{"cmd":"collected"}` (chỉ thùng mô phỏng dùng) |
| `smartwaste/bins/{code}/reply` | thùng → server | 1 / không | `ping`: `boot_id, uptime_s, rssi, fill_pct, queue, lid_open`; `calibrate`: `target, distance_cm` (null nếu không đo được) |

Mẫu telemetry (thùng thật và mô phỏng **cùng định dạng**):

```json
{"boot_id": 12, "seq": 345, "age_ms": 0, "distance_cm": 32.4, "fill_pct": 44.0,
 "lid_open": false, "quality": "OK", "rssi": -61, "battery_v": null, "source": "REAL"}
```

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `boot_id`, `seq` | số nguyên ≥ 0 | Khoá chống trùng cùng `bin_id` |
| `age_ms` | 0 … 7 ngày | Tuổi của mẫu lúc gửi; server tính `measured_at = lúc nhận − age_ms` |
| `distance_cm` | số 0–500 hoặc null | |
| `fill_pct` | số 0–100 hoặc null | null khi SUSPECT không có số hoặc nắp mở |
| `lid_open` | bool | |
| `quality` | `OK` \| `SUSPECT` | |
| `rssi`, `battery_v`, `source` | tuỳ chọn | `source` chỉ để tham khảo; server lấy nguồn từ bảng `bins` |

**ACL** ([broker/acl](broker/acl)): thùng chỉ ghi `telemetry, event, status, reply` và chỉ đọc `config, cmd` của **chính mình** (`pattern ... %u`). `backend` đọc/ghi `smartwaste/#`.

**Backend** kết nối MQTT 5, client id `smartwaste-backend`, `clean: false`, phiên giữ 7 ngày; chỉ gửi PUBACK **sau khi ghi CSDL xong** (`customHandleAcks`), xử lý tuần tự, lỗi CSDL thì thử lại mỗi 2 s. Bản tin sai định dạng hoặc thùng chưa đăng ký/đã ẩn → bỏ qua, ghi log.

**Đổi định dạng bản tin** thì phải sửa cùng lúc: firmware (`recordJson`), `simulator.py`, schema zod trong `backend/src/mqtt.ts`, bảng trên.

## 6. Cơ sở dữ liệu

Lược đồ trong [backend/src/schema.sql](backend/src/schema.sql), backend tự chạy khi khởi động (`IF NOT EXISTS`). Không có công cụ migration: **thêm cột thì viết `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`** vào cuối file, không sửa câu `CREATE TABLE` cũ.

| Bảng | Cột chính | Ràng buộc |
|---|---|---|
| `areas` | `name, description, center_lat, center_lng` | |
| `bins` | `code, name, area_id, lat, lng, height_cm, full_dist_cm, warn_pct, full_pct, period_s, source (REAL/SIMULATED), status (ACTIVE/HIDDEN), image_url` | `code` UNIQUE; `height_cm > full_dist_cm + 2`; `warn_pct < full_pct` |
| `users` | `name, email, password_hash (scrypt), role (ADMIN/COLLECTOR)` | `email` UNIQUE |
| `telemetry` | `bin_id, boot_id, seq, measured_at, received_at, distance_cm, fill_pct, lid_open, rssi, battery_v, quality` | **UNIQUE(bin_id, boot_id, seq)** |
| `collection_events` | `bin_id, user_id, collected_at, fill_before, fill_after, method (AUTO_DETECT/BUTTON/MANUAL)` | |
| `alerts` | `bin_id, type (WARN/FULL/OFFLINE/SENSOR_FAULT), created_at, resolved_at, resolved_by` | Một cảnh báo **đang mở** cho mỗi (thùng, loại) |

Khác báo cáo: thêm `bins.period_s`, `bins.image_url`; ẩn thùng thay vì xoá (giữ lịch sử).

## 7. Quy tắc nghiệp vụ (backend)

| Quy tắc | Giá trị | Ở đâu |
|---|---|---|
| Mức đầy hiện tại | Mẫu `OK`, nắp đóng, mới nhất theo `measured_at`. Sau thu gom mà chưa có mẫu mới → hiển thị 0% (`awaiting_reading`) | `state.ts` |
| Sắp đầy / đầy | `warn_pct` (70) / `full_pct` (85), từng thùng đổi được. Đầy thì đóng cảnh báo sắp đầy | `evaluateAlerts` |
| Lỗi cảm biến | 3 mẫu gần nhất (nắp đóng) đều SUSPECT → mở; mẫu OK → đóng | `evaluateAlerts` |
| Mất kết nối | LWT `offline` (≈ 45 s, keepalive 30 s), **hoặc** im lặng quá `2 × period_s − 5 s` (bộ kiểm tra chạy mỗi 5 s). Có tin mới → đóng | `connection`, `index.ts` |
| Tự phát hiện thu gom | Mẫu OK giảm ≥ 30% so với mẫu OK trước (theo `measured_at`) | `mqtt.ts` |
| Gộp thu gom | Ghi nhận (tự phát hiện / nút / web) trong ±10 phút của một lần đã có → không tạo mới | `recordCollection` |
| Thu gom xong | Đóng cảnh báo sắp đầy/đầy | `recordCollection` |
| Tốc độ đầy | Hồi quy tuyến tính trên mẫu OK từ max(lần thu gom gần nhất, 24 giờ trước); cần ≥ 3 điểm trải ≥ 10 phút | `analytics.ts` |
| Dự kiến đầy | `(full_pct − fill) / tốc độ`; null nếu tốc độ ≤ 0 | `analytics.ts` |
| Trạng thái thùng | `OFFLINE` > `FULL` > `WARN` > `NORMAL`; chưa có dữ liệu = `UNKNOWN` | `binState` |
| Thứ tự ưu tiên | FULL → WARN → NORMAL → UNKNOWN → OFFLINE; cùng nhóm: dự kiến đầy sớm hơn, rồi đầy hơn | `priorityOrder` |
| Gợi ý lộ trình | Chỉ thùng FULL/WARN; đi tới thùng gần nhất kế tiếp (không tối ưu toàn tuyến); thiếu toạ độ xếp cuối | `routeOrder` |
| Múi giờ thống kê | `TZ_NAME` (mặc định `Asia/Ho_Chi_Minh`) | `api.ts` |

Mọi hằng số nghiệp vụ nằm ở đầu `backend/src/analytics.ts` và đầu firmware; đổi ở đó, không rải số trong code.

## 8. API (backend, tiền tố `/api`)

Đăng nhập trả JWT (HS256, hạn 12 giờ), gửi bằng `Authorization: Bearer <token>`. Sai mật khẩu quá 10 lần / 15 phút / IP → 429.

| Phương thức, đường dẫn | Quyền | Việc |
|---|---|---|
| `POST /auth/login` | – | `{email, password}` → `{token, user}` |
| `GET /me` | đăng nhập | Người dùng hiện tại |
| `GET /bins` (`?all=1` gồm thùng ẩn, chỉ ADMIN) | đăng nhập | Tổng hợp trạng thái mọi thùng |
| `GET /bins/:id` | đăng nhập | Tổng hợp một thùng |
| `GET /bins/:id/history?hours=24` (1–720) | đăng nhập | Mẫu đo + lần thu gom |
| `POST /bins`, `PUT /bins/:id` | ADMIN | Tạo / sửa (không đổi được `code`); đẩy lại `config` retained |
| `DELETE /bins/:id` | ADMIN | Ẩn thùng |
| `POST /bins/:id/collections` | đăng nhập | Xác nhận thu gom (MANUAL); thùng mô phỏng nhận `cmd: collected` |
| `POST /bins/:id/command` | ADMIN | `{cmd: "ping"}` hoặc `{cmd: "calibrate", target}`; phản hồi về qua WebSocket |
| `GET /priority?lat=&lng=` | đăng nhập | `{items: danh sách ưu tiên, route: thứ tự đi}` |
| `GET /areas`; `POST /areas`, `PUT /areas/:id` | đăng nhập; ADMIN | Khu vực |
| `GET /alerts` (`?status=all`); `POST /alerts/:id/resolve` | đăng nhập | Cảnh báo |
| `GET /stats` | đăng nhập | Theo khu vực, thu gom/ngày, mức đầy và thu gom theo giờ (7 ngày) |
| `GET /export/telemetry.csv?from=&to=&bin=` | ADMIN | CSV (mặc định 7 ngày, tối đa 200 000 dòng) |
| `GET /users`, `POST /users` | ADMIN | Tài khoản (mật khẩu ≥ 8 ký tự) |

**WebSocket `/ws`** chỉ phát thông báo, không có dữ liệu nhạy cảm nên không xác thực: `{type: "changed", bin_id}`, `{type: "alert", alert}`, `{type: "reply", bin_id, data}`. Web nhận thông báo rồi tự gọi lại REST.

## 9. Giao diện web

| Trang | Ai dùng | Nội dung |
|---|---|---|
| `/login` | mọi người | Đăng nhập; ADMIN vào `/`, COLLECTOR vào `/collector` |
| `/` | ADMIN | Chỉ số tổng, bản đồ (OpenStreetMap, cần Internet cho nền), cảnh báo đang mở, danh sách ưu tiên, thống kê, xuất CSV |
| `/bins/[id]` | đăng nhập | Ảnh, vị trí, mức đầy, tốc độ, dự kiến đầy, lần thu gom gần nhất, biểu đồ 6 giờ / 24 giờ / 7 ngày, nút xác nhận thu gom |
| `/collector` | đăng nhập | Thùng cần thu theo thứ tự đi, nút "Đã thu", chỉ đường Google Maps |
| `/admin` | ADMIN | Thêm/sửa/ẩn thùng, khu vực, tài khoản; ping và hiệu chuẩn thùng thật |

Token lưu trong `localStorage`. Trang tự làm mới khi có WebSocket, dự phòng 30 s/lần.

## 10. Cấu hình và vận hành

| Biến (`backend/.env`) | Ý nghĩa |
|---|---|
| `PORT` | Cổng backend (4000) |
| `DATABASE_URL` | `postgres://postgres:<mk>@localhost:5432/smartwaste` |
| `MQTT_URL`, `MQTT_USER`, `MQTT_PASSWORD` | Broker và tài khoản `backend` |
| `JWT_SECRET` | Chuỗi ngẫu nhiên ≥ 32 ký tự (backend từ chối khởi động nếu thiếu) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Tài khoản quản trị tạo khi bảng `users` còn trống |
| `TZ_NAME` | Múi giờ thống kê |

Web: `BACKEND_URL` (chuyển tiếp `/api`), `NEXT_PUBLIC_BACKEND_PORT` (cổng WebSocket, áp dụng lúc build).

**Thứ tự chạy:** PostgreSQL → `broker/start.ps1` → `backend: npm start` → `web: npm start` → nạp/cắm ESP32 → `simulator`.
**Thêm một thùng:** (1) `broker/add-user.ps1 <code> <mk>` rồi khởi động lại broker; (2) khai báo thùng trên `/admin` với đúng `code`; (3) thùng thật: nhập `code` và mật khẩu ở trang cài đặt Wi-Fi; thùng mô phỏng: thêm vào `--bins`.
**Secret:** mọi mật khẩu và khoá của hạ tầng (PostgreSQL, tài khoản MQTT, quản trị web, `JWT_SECRET`, Wi-Fi cài đặt ESP32) được ghi tập trung ở `SECRETS.local.md`, chỉ lưu trên máy chạy hệ thống. Thêm hoặc đổi secret thì cập nhật file này cùng lúc với nơi dùng nó. Không chép giá trị secret vào tài liệu này, báo cáo hay tin nhắn.

**Không commit:** `SECRETS.local.md`, `backend/.env`, `broker/passwd`, `broker/data/` (đã có `.gitignore`).

## 11. Hiện trạng kiểm thử (22/12/2026)

| Phần | Đã kiểm tra | Chưa kiểm tra |
|---|---|---|
| Firmware | Biên dịch (86% flash, 16% RAM). **Đã nạp lên ESP32 thật trên breadboard (22/12/2026):** trang cài đặt Wi-Fi, kết nối Wi-Fi 2.4 GHz + MQTT, gửi dữ liệu vào PostgreSQL, reed switch (nắp mở → `q=2`), HC-SR04 đo được, mẫu ngoài khoảng hiệu chuẩn → SUSPECT | Chưa gắn lên thùng, chưa hiệu chuẩn, chưa đo sai số N1; nút "đã thu" và LED chưa kiểm tra riêng |
| Backend | `npm test` 7/7 (phân tích); chạy thử với Mosquitto 2.1.4 + PostgreSQL nhúng (PGlite): chống trùng, ACL, 4 loại cảnh báo, tự phát hiện + gộp thu gom, lệnh ping/hiệu chuẩn, phân quyền, CSV. PostgreSQL 17.12 thật: tạo bảng, tài khoản quản trị, kết nối broker đạt | Chạy dữ liệu thật trên PostgreSQL 17 |
| Web | `next build` thành công; xem trực tiếp với simulator: cập nhật tự động, đổi trạng thái, trang nhân viên | Trên điện thoại thật |
| Hệ thống | – | N2 (độ trễ p95), N3 (mất Wi-Fi 5 phút), N5 (10 thùng), N6 (168 giờ) |

## 12. Nhật ký quyết định

| Ngày | Quyết định | Lý do |
|---|---|---|
| 22/12/2026 | Làm theo kiến trúc báo cáo (MQTT/Node/PostgreSQL/Next), không theo repo Flask của thành viên khác | Người dùng chọn |
| 22/12/2026 | TRIG GPIO5 → **GPIO23** | GPIO5 là chân khởi động |
| 22/12/2026 | Cầu chia ECHO **1,5 kΩ / 2,2 kΩ**; LED 220 Ω; đo pin 2,2 kΩ / 2,2 kΩ | Nhóm chỉ có 100, 220, 680, 1,5 k, 2,2 kΩ |
| 22/12/2026 | Cài Wi-Fi qua Access Point + `Preferences` (như bài 5 câu c), không dùng WiFiManager | Đã có code chạy được; không thêm thư viện |
| 22/12/2026 | Thời điểm đo tính bằng `age_ms`, không đồng bộ giờ trên ESP32 | Chạy được trong LAN không có Internet/NTP |
| 22/12/2026 | Mẫu nhảy được chấp nhận ngay nếu nắp vừa mở | Gỡ mâu thuẫn SUSPECT ↔ tự phát hiện thu gom |
| 22/12/2026 | Gộp ghi nhận thu gom trong 10 phút | Tránh đếm 2–3 lần một lần thu |
| 22/12/2026 | Backend dùng MQTT 5 + PUBACK sau khi ghi CSDL | Không mất dữ liệu khi backend/CSDL lỗi |
| 22/12/2026 | Hàng đợi ESP32 trong RAM (200 bản ghi) | Đủ yêu cầu N3; mất điện thì mất phần chưa gửi |
| 22/12/2026 | Chưa bật TLS/HTTPS | Chỉ chạy LAN; ESP32 không có đồng hồ để kiểm chứng chứng chỉ. Bật trước khi ra ngoài lab |
| 22/12/2026 | Cài PostgreSQL 17.12 (dịch vụ `postgresql-x64-17`), CSDL `smartwaste`; secret tập trung trong `SECRETS.local.md` | Người dùng yêu cầu một file tổng hợp secret |

## 13. Việc còn mở

- [x] Cài PostgreSQL 17, tạo CSDL `smartwaste`, backend đã kết nối thành công (22/12/2026).
- [ ] Đổi mật khẩu `postgres` (đang là mật khẩu yếu) nếu máy dùng chung.
- [x] Lắp mạch trên breadboard, nạp firmware, kết nối toàn hệ thống (22/12/2026).
- [ ] Gắn lên thùng thật, hiệu chuẩn, đo sai số N1 (5 mức × 10 lần).
- [ ] `boot_id` lưu trong NVS nên bị đếm lại khi xoá cấu hình (esptool erase NVS); mẫu mới có thể trùng (boot_id, seq) với mẫu cũ và bị bỏ qua. Cân nhắc dùng số ngẫu nhiên.
- [ ] Đo N2–N6 và ghi số liệu vào báo cáo.
- [ ] Cập nhật báo cáo bài 2 theo các quyết định ở mục 12 (bảng chân, điện trở, cột mới, cách tính thời điểm đo).
- [ ] Thống nhất với nhóm về việc bỏ hướng Flask.
- [ ] Bảng chân của mạch demo cũ (có khác báo cáo) chưa được cung cấp; nếu dùng lại mạch đó, đối chiếu với mục 3.1 trước.
- [ ] (Khi ra ngoài lab) bật TLS cho Mosquitto và HTTPS cho web.

## 14. Quy ước khi sửa hệ thống

- **Đổi chân hoặc điện trở:** sửa cùng lúc firmware (đầu file), `hardware/wiring.svg`, `README.md` mục 1 và mục 3 của tài liệu này.
- **Đổi định dạng MQTT:** xem cuối mục 5.
- **Đổi ngưỡng/hằng số:** đầu `backend/src/analytics.ts` hoặc đầu firmware; cập nhật mục 4 và 7. Sau khi sửa `analytics.ts`, chạy `npm test`.
- **Đổi CSDL:** thêm `ALTER TABLE ... IF NOT EXISTS` cuối `schema.sql`; cập nhật mục 6.
- **Kiểm tra trước khi giao:** `backend: npm test` và `npx tsc`; `web: npm run build`; firmware biên dịch được trong Arduino IDE.
- Mọi quyết định mới ghi vào mục 12, kèm ngày.
