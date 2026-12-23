# Smart Waste – tài liệu hệ thống (bản thống nhất)

Tài liệu này là **nguồn chuẩn** cho mọi quyết định triển khai. Khi code, báo cáo bài 2 và tài liệu này khác nhau, làm theo tài liệu này rồi ghi lại thay đổi ở [mục 12](#12-nhật-ký-quyết-định).
Cách cài đặt và chạy từng bước nằm ở [README.md](README.md); sơ đồ lắp mạch ở [hardware/wiring.svg](hardware/wiring.svg).

Phiên bản HUST only (sinh viên nhận việc, check-in, check-out): đặc tả ở [PHIEN-BAN-HUST.md](PHIEN-BAN-HUST.md).

Cập nhật lần cuối: 23/12/2026.

---

## 1. Mục tiêu và phạm vi

- **Bài toán:** đo mức đầy thùng rác bằng cảm biến siêu âm, cảnh báo khi sắp đầy/đầy, lưu lịch sử và gợi ý thùng nào cần thu trước (báo cáo bài 2, nhóm 16, mã lớp 172929).
- **Quy mô mô hình:** 1 thùng thật (ESP32) + nhiều thùng mô phỏng (bộ mô phỏng trong backend, hoặc script Python), trong một mạng LAN Wi-Fi.
- **Người dùng:** quản trị (ADMIN) quản lý thùng, ngưỡng, tài khoản, xem thống kê; nhân viên vệ sinh môi trường (COLLECTOR) xem thùng cần thu trên điện thoại và xác nhận đã thu. Phiên bản HUST có Nhân viên HUST (HUST_STAFF, toàn quyền) và Sinh viên HUST (STUDENT, chỉ trang Thu gom).
- **Ngoài phạm vi** (theo báo cáo): pin dài hạn, mạng truyền xa (LoRa/NB-IoT), phân loại rác, tối ưu lộ trình xe.

**Hướng đã chốt:** làm **đúng kiến trúc trong báo cáo** (MQTT + Node.js + PostgreSQL + Next.js). Không dùng hướng Flask + SQLite + HTTP trong repo `ducvuong29/Iot-Smart_Bin` của thành viên khác.

## 2. Kiến trúc

```
[Thùng thật] ESP32 + HC-SR04 ─┐                                       ┌─> PostgreSQL
                              ├─ Wi-Fi, MQTT ─> Mosquitto ─> Backend ─┤
[Thùng mô phỏng] sim.ts ──────┘    (QoS 1, LWT)   (Node.js)           └─ REST + WebSocket ─> Web Next.js
                                                                                              (laptop, điện thoại)
Chiều ngược lại: Backend ─> Mosquitto ─> thùng: cấu hình (retained) và lệnh
Thùng mô phỏng do bộ mô phỏng trong backend gửi qua MQTT bằng tài khoản backend (script Python chỉ dùng để thử riêng)
```

| Lớp | Công nghệ | Thư mục | Cổng |
|---|---|---|---|
| Thiết bị | ESP32 DevKit V1 (WROOM-32), Arduino core ESP32 4.0.0, ArduinoJson 7, esp-mqtt có sẵn trong core | `firmware/smart_waste/` | – |
| Mô phỏng | Chạy sẵn trong backend: thùng (`backend/src/sim.ts`) và người (`backend/src/people.ts`); script Python 3.13 + paho-mqtt 2.x (`simulator/`) để thử tài khoản MQTT riêng, mất kết nối, lỗi cảm biến | `backend/src/sim.ts`, `simulator/` | – |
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
| Còi chủ động | GPIO19 | GPIO19 → 100 Ω → cực dương; cực âm → GND. Module còi 3 chân kêu ở mức thấp thì đổi `BUZZER_ON` |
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
- `full_dist_cm` (H_đầy): khoảng cách cảm biến → vạch "đầy". Mặc định 2 cm (HC-SR04 mù dưới khoảng 2 cm, nên mức sát 100% đo kém chính xác).
- Ràng buộc: `height_cm > full_dist_cm + 2`.
- Đo bằng nút **Đo mốc rỗng / Đo mốc đầy** trên trang Quản trị (lệnh `calibrate`), hoặc nhập tay.

## 4. Firmware ESP32

### 4.1 Khởi động và Wi-Fi
- Cấu hình lưu trong `Preferences` (namespace `sw`): `ssid, pass, host, port, code, mpass, empty, full, warn, fullp, period, boot`.
- Chưa có `ssid`/`code`, hoặc giữ nút GPIO26 khi cắm điện → **chế độ cài đặt**: phát Wi-Fi `SmartWaste-xxxx` (mật khẩu `12345678`), trang `http://192.168.4.1` nhập Wi-Fi, IP broker, cổng, mã thùng, mật khẩu MQTT → lưu → khởi động lại. Đèn vàng nhấp nháy. (Cùng kiểu với bài 5 câu c.)
- Đã có cấu hình: `WiFi.begin()` **không chờ**; mất Wi-Fi vẫn đo. Không tự mở lại trang cài đặt khi mất mạng.
- `boot_id` tăng 1 mỗi lần khởi động (lưu flash); `seq` đếm lại từ 1 mỗi lần khởi động.

### 4.2 Đo và kiểm tra chất lượng (mỗi `sample_s`, mặc định 10 s)
Các con số dưới đây là giá trị mặc định; tất cả là cột của bảng `bins`, sửa trên trang Quản trị và được đẩy xuống ESP32 qua `config` (tên cột trong ngoặc).
1. Nắp mở → không đo, bản ghi `lid_open = true`, `quality = SUSPECT`, `fill_pct = null`.
2. Nắp đóng → 5 lần đo cách nhau 60 ms, bỏ giá trị ngoài 2–400 cm, cần ≥ 3 giá trị hợp lệ, lấy trung vị.
3. Gán `SUSPECT` khi: không đủ giá trị (timeout), hoặc gần hơn H_đầy quá `tolerance_cm` (mặc định 5 cm; với vạch đầy 2 cm thì gần như không bao giờ xảy ra, firmware vẫn bỏ số đo dưới 2 cm như timeout). Xa hơn H_rỗng (sóng dội vòng thành thùng) vẫn là `OK`, kẹp về 0%.
4. `fill = (H_rỗng − d) / (H_rỗng − H_đầy) × 100`, kẹp 0–100.
5. **Nhảy đột ngột** (lệch ≥ 30% so với mẫu OK trước, `jump_pct`):
   - Nắp có mở kể từ lần đo trước (đổ rác / thu gom) → chấp nhận `OK` ngay.
   - Nắp không mở → `SUSPECT`; mẫu kế tiếp lệch < 5% (`confirm_pct`) so với mẫu nhảy thì chấp nhận `OK`.

   Quy tắc này giải quyết mâu thuẫn trong báo cáo giữa "mẫu nhảy bị SUSPECT" và "giảm ≥ 30% là thu gom".

### 4.3 Khi nào gửi
Đưa vào hàng đợi nếu: đến chu kỳ `period_s` (mặc định 60 s), **hoặc** mẫu OK đổi ≥ 5% (`change_pct`) so với lần gửi trước, **hoặc** đổi mức (dưới ngưỡng / sắp đầy / đầy), **hoặc** chất lượng đổi (OK / SUSPECT / nắp mở). Nút "đã thu" tạo bản ghi `COLLECTION`.

### 4.4 Hàng đợi và gửi bù
- Hàng đợi vòng trong RAM, 200 bản ghi (≈ 3 giờ ở chu kỳ 60 s); đầy thì bỏ bản cũ nhất.
- Gửi từng bản ghi QoS 1, **chỉ xoá khi nhận PUBACK** (sự kiện `MQTT_EVENT_PUBLISHED`); quá 5 s hoặc mất kết nối thì gửi lại.
- `age_ms` được tính **lúc gửi** = `millis()` hiện tại − lúc đo.
- Mất điện thì mất phần chưa gửi (chấp nhận; báo cáo chỉ yêu cầu chịu được mất Wi-Fi 5 phút).

### 4.5 LED
Theo mẫu OK gần nhất: xanh < `warn_pct` ≤ vàng < `full_pct` ≤ đỏ. Chưa có mẫu OK → tắt hết.

**Mở nắp:** đèn đang hiện nhấp nháy ngay (0,2 s tắt, 0,2 s sáng) tới khi đóng nắp, cả hai phiên bản. Màu giữ nguyên vì nắp mở thì không đo. Lúc chờ check-in thì đèn check-in được ưu tiên.

**Bíp khi đổi màu (bản Thường):** đèn mức đầy đổi từ màu này sang màu khác → còi bíp 1 tiếng 0,2 s, không cần mạng. Lần sáng đầu sau khi cấp điện không bíp. Bản HUST không bíp, còi dành cho check-in.

**Check-in (bản HUST):** nhận lệnh `checkin on` → còi kêu 3 tiếng, xanh + vàng cùng sáng; bấm nút → hai đèn nháy 5 s (server chụp ảnh lúc hết 5 s) rồi về đèn mức đầy. Tự về sau 5 phút nếu không bấm. Hằng `CHECKIN_BLINK_MS` phải khớp `BLINK_MS` trong `backend/src/jobs.ts`.

## 5. Hợp đồng MQTT

Tài khoản MQTT của thùng = **mã thùng** (`code`, khớp `^[A-Za-z0-9_-]{1,32}$`), client id = mã thùng. Backend dùng tài khoản `backend`.

| Chủ đề | Chiều | QoS / retain | Nội dung |
|---|---|---|---|
| `smartwaste/bins/{code}/telemetry` | thùng → server | 1 / không | JSON mẫu đo (dưới đây) |
| `smartwaste/bins/{code}/event` | thùng → server | 1 / không | `{"boot_id","seq","age_ms","type":"COLLECTION"}` |
| `smartwaste/bins/{code}/status` | thùng → server | 1 / **có** | `online` khi kết nối; `offline` là LWT |
| `smartwaste/bins/{code}/config` | server → thùng | 1 / **có** | `{"empty_cm","full_cm","warn_pct","full_pct","period_s","sample_s","change_pct","jump_pct","confirm_pct","tolerance_cm","level_beep"}`. `level_beep` = thùng ở bản Thường. Thiếu khoá thì giữ giá trị cũ; cả bản tin bị bỏ nếu vô lý (rỗng ≤ đầy + 2, ngưỡng ngược, `sample_s` > `period_s`) |
| `smartwaste/bins/{code}/cmd` | server → thùng | 1 / không | `{"cmd":"ping"}`, `{"cmd":"calibrate","target":"empty"\|"full"}`, `{"cmd":"collected"}` (chỉ thùng mô phỏng dùng), `{"cmd":"checkin","on":true\|false}` (bản HUST: bật/tắt chờ bấm nút) |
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

**Backend** kết nối MQTT 5, client id `smartwaste-backend`, `clean: false`, phiên giữ 7 ngày; chỉ gửi PUBACK **sau khi ghi CSDL xong** (`customHandleAcks`), xử lý tuần tự, lỗi CSDL thì thử lại mỗi 2 s. Bản tin sai định dạng hoặc thùng chưa đăng ký/đã ẩn/đã xoá → bỏ qua, ghi log.

**Đổi định dạng bản tin** thì phải sửa cùng lúc: firmware (`recordJson`), `simulator.py`, `backend/src/sim.ts`, schema zod trong `backend/src/mqtt.ts`, bảng trên.

## 6. Cơ sở dữ liệu

Lược đồ trong [backend/src/schema.sql](backend/src/schema.sql), backend tự chạy khi khởi động (`IF NOT EXISTS`). Không có công cụ migration: **thêm cột thì viết `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`** vào cuối file, không sửa câu `CREATE TABLE` cũ.

| Bảng | Cột chính | Ràng buộc |
|---|---|---|
| `areas` | `name, description, center_lat, center_lng` | |
| `bins` | `code, name, area_id, lat, lng, height_cm, full_dist_cm, warn_pct, full_pct, period_s, sample_s, change_pct, jump_pct, confirm_pct, tolerance_cm, drop_pct, source (REAL/SIMULATED), status (ACTIVE/HIDDEN/DELETED), deleted_at` (cột `image_url` cũ còn nhưng không dùng) | `code` UNIQUE trên mọi thùng, kể cả đã xoá (mã đã xoá không được dùng lại); `height_cm > full_dist_cm + 2`; `warn_pct < full_pct`; API thêm `sample_s ≤ period_s`. Cột tham số đo thêm bằng `ALTER TABLE … ADD COLUMN IF NOT EXISTS` |
| `bins` (bản HUST) | `site (PUBLIC/HUST), dump_name, dump_lat, dump_lng, camera_url` | `site` mặc định PUBLIC |
| `users` | `name, email, password_hash (scrypt), role (ADMIN/COLLECTOR/HUST_STAFF/STUDENT), sim_no (khác NULL = người mô phỏng)` | `email` UNIQUE |
| `jobs` | `bin_id, user_id, description, dump_lat, dump_lng, fill_before, status (CLAIMED/CHECKED_IN/DONE/EXPIRED/NO_CHECKOUT), claimed_at, checkin_deadline, collected_at, checkin_at, checkin_photo, walk_s, checkout_deadline, checkout_at, checkout_lat, checkout_lng, checkout_photo, ended_at, warning` | Một việc đang làm cho mỗi thùng và mỗi người (2 index UNIQUE một phần). `warning` có nội dung = 1 tick |
| `telemetry` | `bin_id, boot_id, seq, measured_at, received_at, distance_cm, fill_pct, lid_open, rssi, battery_v, quality` | **UNIQUE(bin_id, boot_id, seq)** |
| `collection_events` | `bin_id, user_id, collected_at, fill_before, fill_after, method (AUTO_DETECT/BUTTON/MANUAL)` | |
| `alerts` | `bin_id, type (WARN/FULL/OFFLINE/SENSOR_FAULT/DROP), detail (số liệu gây cảnh báo), created_at, resolved_at, resolved_by` | Một cảnh báo **đang mở** cho mỗi (thùng, loại) |

Khác báo cáo: thêm `bins.period_s` và các tham số đo; không dùng ảnh minh hoạ; ẩn thùng và xoá mềm (giữ lịch sử, khôi phục được).

## 7. Quy tắc nghiệp vụ (backend)

| Quy tắc | Giá trị | Ở đâu |
|---|---|---|
| Mức đầy hiện tại | Mẫu `OK`, nắp đóng, mới nhất theo `measured_at`. Sau thu gom mà chưa có mẫu mới → hiển thị 0% (`awaiting_reading`) | `state.ts` |
| Sắp đầy / đầy | `warn_pct` (mặc định 30) / `full_pct` (mặc định 80), từng thùng đổi được; BIN-01 dùng 30 / 70. Đầy thì đóng cảnh báo sắp đầy | `evaluateAlerts` |
| Lỗi cảm biến | 3 mẫu gần nhất (nắp đóng) đều SUSPECT → mở; mẫu OK → đóng | `evaluateAlerts` |
| Mất kết nối | LWT `offline` (≈ 45 s, keepalive 30 s), **hoặc** im lặng quá `2 × period_s − 5 s` (bộ kiểm tra chạy mỗi 5 s). Có tin mới → đóng | `connection`, `index.ts` |
| Tự phát hiện thu gom | Mẫu OK giảm ≥ `drop_pct` (mặc định 30%) so với mẫu OK trước (theo `measured_at`) | `mqtt.ts` |
| Giảm bất thường (`DROP`) | Mẫu OK giảm từ `change_pct` (mặc định 5%) tới dưới `drop_pct` so với mẫu OK trước: rác không tự vơi nên mở cảnh báo. Đóng khi bấm "Đã xử lý" hoặc có lần thu gom mới | `mqtt.ts`, `classifyDrop` |
| Gộp thu gom | Ghi nhận (tự phát hiện / nút / web) trong ±10 phút của một lần đã có → không tạo mới | `recordCollection` |
| Thu gom xong | Đóng cảnh báo sắp đầy/đầy | `recordCollection` |
| Tốc độ đầy | Hồi quy tuyến tính trên mẫu OK từ max(lần thu gom gần nhất, 24 giờ trước); cần ≥ 3 điểm trải ≥ 10 phút | `analytics.ts` |
| Dự kiến đầy | `(full_pct − fill) / tốc độ`; null nếu tốc độ ≤ 0 | `analytics.ts` |
| Trạng thái thùng | `OFFLINE` > `FULL` > `WARN` > `NORMAL`; chưa có dữ liệu = `UNKNOWN` | `binState` |
| Thứ tự ưu tiên | FULL → WARN → NORMAL → UNKNOWN → OFFLINE; cùng nhóm: dự kiến đầy sớm hơn, rồi đầy hơn | `priorityOrder` |
| Gợi ý lộ trình | Chỉ thùng FULL/WARN; đi tới thùng gần nhất kế tiếp (không tối ưu toàn tuyến); thiếu toạ độ xếp cuối | `routeOrder` |
| Tách phiên bản | Vai trò → `site` (`siteOf`); mọi truy vấn thùng, cảnh báo, thống kê, CSV lọc theo `site`; mọi đường `/bins/:id/...` bị chặn chung nếu khác `site` | `auth.ts`, `api.ts` |
| Thu gom thùng HUST | Chỉ tính khi mẫu OK về xanh (`< warn_pct`); nút là check-in, không xác nhận tay trên web, không gộp 10 phút | `mqtt.ts`, `jobs.ts` |
| Nhận việc | Thùng đỏ, 5 phút để check-in; check-out trong 2 × thời gian đi bộ; quá hạn do `sweepJobs` đóng mỗi 2 s | `jobs.ts` |
| Người mô phỏng | 5 nhân viên (bản Thường) và 6 sinh viên (bản HUST), tài khoản có `users.sim_no`, không đăng nhập được. Chỉ đụng thùng SIMULATED. Thao tác tại thùng đi qua MQTT, thao tác web gọi đúng hàm của API; hệ thống tự tính hạn, cảnh báo, lịch sử | `people.ts` |
| Sinh viên mô phỏng làm gì | ≈ 60% đạt, 10% check-out cách điểm đổ 150–1500 m, 8% thiếu tọa độ, 10% nhận rồi không tới, 5% đổ rác mà không bấm nút, 7% không check-out. Quyết định theo mã việc nên khởi động lại vẫn làm tiếp | `plan` |
| Nhân viên mô phỏng làm gì | Tới khu vực nhiều thùng đỏ nhất, thu tối đa 6 thùng theo thứ tự gần nhất; 50% bấm nút, 85% xác nhận trên web (có tên), 6% đổ dở (cảnh báo `DROP`), đôi khi bỏ dở tuyến. Thời gian đi chạy nhanh theo `SIM_SPEED` | `collectorsTick` |
| Tick cảnh báo sinh viên | Không check-out, thiếu tọa độ, hoặc cách điểm đổ > 100 m | `checkoutWarning`, `sweepJobs` |
| Múi giờ thống kê | `TZ_NAME` (mặc định `Asia/Ho_Chi_Minh`) | `api.ts` |

Mọi hằng số nghiệp vụ nằm ở đầu `backend/src/analytics.ts` và đầu firmware; đổi ở đó, không rải số trong code.

## 8. API (backend, tiền tố `/api`)

Đăng nhập trả JWT (HS256, hạn 12 giờ), gửi bằng `Authorization: Bearer <token>`. Sai mật khẩu quá 10 lần / 15 phút / tài khoản → 429 (không đếm theo IP vì mọi máy qua web có chung một IP).

Cột Quyền ghi ADMIN nghĩa là ADMIN hoặc HUST_STAFF, mỗi bên chỉ trong phiên bản của mình.

| Phương thức, đường dẫn | Quyền | Việc |
|---|---|---|
| `POST /auth/login` | – | `{email, password}` → `{token, user}` |
| `GET /me` | đăng nhập | Người dùng hiện tại |
| `GET /bins` (`?all=1` gồm thùng ẩn, chỉ ADMIN) | đăng nhập | Tổng hợp trạng thái mọi thùng |
| `GET /bins/:id` | đăng nhập | Tổng hợp một thùng |
| `GET /bins/:id/history?hours=24` (1–720) | đăng nhập | Mẫu đo + lần thu gom |
| `POST /bins`, `PUT /bins/:id` | ADMIN | Tạo / sửa (không đổi được `code`); đẩy lại `config` retained |
| `POST /bins/:id/visibility` `{hidden}` | ADMIN | Ẩn / hiện lại thùng (ẩn: không lên dashboard, bỏ qua dữ liệu) |
| `DELETE /bins/:id` | ADMIN | Xoá mềm: `status = DELETED`, đóng cảnh báo đang mở, xoá cấu hình retained; biến mất khỏi mọi trang, thống kê, CSV |
| `GET /bins/deleted` | ADMIN | Danh sách thùng đã xoá |
| `POST /bins/:id/restore` | ADMIN | Khôi phục thùng đã xoá về `ACTIVE`, giữ nguyên mã (mã không thể bị thùng khác chiếm vì luôn duy nhất) |
| `POST /bins/:id/collections` | đăng nhập | Xác nhận thu gom (MANUAL); thùng mô phỏng về gần 0% (`simCollected`, và `cmd: collected` cho script Python) |
| `POST /bins/:id/command` | ADMIN | `{cmd: "ping"}` hoặc `{cmd: "calibrate", target}`; phản hồi về qua WebSocket |
| `GET /priority?lat=&lng=` | đăng nhập | `{items: danh sách ưu tiên, route: thứ tự đi}` |
| `POST /route` `{start, end, bin_ids}` | đăng nhập | Tìm đường tối ưu qua tối đa 98 thùng (`route.ts`). Trả `order, legs, distance_m, duration_s, path, exact`. 502 nếu OSRM không phản hồi |
| `GET /areas`; `POST /areas`, `PUT /areas/:id` | đăng nhập; ADMIN | Khu vực |
| `GET /alerts` (`?status=all`); `POST /alerts/:id/resolve` | đăng nhập | Cảnh báo |
| `GET /stats` | đăng nhập | Theo khu vực, thu gom/ngày, mức đầy và thu gom theo giờ (7 ngày) |
| `GET /export/telemetry.csv?from=&to=&bin=` | ADMIN | CSV (mặc định 7 ngày, tối đa 200 000 dòng) |
| `GET /users`, `POST /users` | ADMIN | Tài khoản (mật khẩu ≥ 8 ký tự). ADMIN quản lý ADMIN, COLLECTOR, HUST_STAFF; HUST_STAFF quản lý HUST_STAFF, STUDENT |
| `POST /bins/:id/claim` | STUDENT | Nhận việc; 409 nếu thùng không đỏ, đã có người nhận hoặc đang có việc khác |
| `GET /jobs/current` | STUDENT | Việc đang làm của mình (`remaining_ms`), hoặc null |
| `POST /jobs/checkout` `{photo (JPEG base64), at: {lat,lng} \| null}` | STUDENT | Check-out; trả `{warning}` |
| `POST /jobs/simulate` `{action: empty \| button}` | STUDENT | Giả lập ở thùng mô phỏng mình đang nhận. Thùng thật luôn bị từ chối: phải lấy rác ra thật |
| `GET /jobs`, `GET /jobs/:id/photo/(checkin\|checkout)` | HUST_STAFF (ADMIN không xem được) | Lịch sử nhận việc và ảnh |

**WebSocket `/ws`** chỉ phát thông báo, không có dữ liệu nhạy cảm nên không xác thực: `{type: "changed", bin_id}`, `{type: "alert", alert}`, `{type: "reply", bin_id, data}`. Web nhận thông báo rồi tự gọi lại REST.

## 9. Giao diện web

| Trang | Ai dùng | Nội dung |
|---|---|---|
| `/login` | mọi người | Đăng nhập chung cho hai phiên bản; ADMIN, HUST_STAFF vào `/`, COLLECTOR, STUDENT vào `/collector`. Nút "Phiên bản HUST only" trên thanh điều hướng chỉ dẫn tới đây |
| `/history` | HUST_STAFF | Lịch sử nhận việc: mô tả, giờ nhận, check-in (giờ, ảnh), check-out (giờ, tọa độ, ảnh), kết quả, tick cảnh báo |
| `/` | ADMIN | Chỉ số tổng (đang theo dõi, bình thường, đầy, sắp đầy, mất kết nối, số cảnh báo mở), bản đồ (OpenStreetMap, cần Internet cho nền), "Danh sách thu gom" và "Theo khu vực" có thanh cuộn riêng và bấm tiêu đề cột để sắp tăng/giảm, thống kê, xuất CSV; cuối trang mục "Bất thường" (cảm biến nghi ngờ, giảm bất thường, mất kết nối) kèm nguyên nhân và số liệu đo (`alerts.detail`), có nút "Đã xử lý"; Danh sách thu gom có cột "Lần thu gần nhất" (bao lâu trước, thu bao nhiêu %) |
| `/bins/[id]` | đăng nhập | Vị trí, mức đầy, tốc độ, dự kiến đầy, lần thu gom gần nhất, biểu đồ 6 giờ / 24 giờ / 7 ngày, nút xác nhận thu gom |
| `/collector` | ADMIN và COLLECTOR | Bản đồ màu theo trạng thái; danh sách mọi thùng không ẩn, lọc theo khu vực (bản đồ cũng chỉ hiện và căn theo khu vực đang lọc), sắp theo ưu tiên hoặc mức đầy tăng/giảm, 10 thùng mỗi trang. Nút "Tìm đường tối ưu": chọn điểm đầu/cuối (thùng hoặc bấm bản đồ), tối ưu tổng quãng đường; tuyến tô màu trên đường, thùng đánh số thứ tự. Xác nhận đã thu ở trang chi tiết thùng. Bản HUST: thêm vị trí cần đổ, nút "Nhận việc này", thẻ "Việc của bạn" có đếm ngược và form check-out |
| `/admin` | ADMIN | Một form thùng chia 3 nhóm (thông tin thùng, hiệu chuẩn và ngưỡng, thông số đo và gửi); khu vực chọn hoặc gõ tên mới ngay trong form (`area_name`, tự tạo nếu chưa có, không phân biệt hoa thường); ẩn/hiện lại/xoá mềm/khôi phục thùng; tài khoản; ping và hiệu chuẩn thùng thật |

Token lưu trong `sessionStorage`: mỗi tab một phiên riêng, đóng tab là phải đăng nhập lại. Trang tự làm mới khi có WebSocket, dự phòng 30 s/lần.

## 10. Cấu hình và vận hành

| Biến (`backend/.env`) | Ý nghĩa |
|---|---|
| `PORT` | Cổng backend (4000) |
| `DATABASE_URL` | `postgres://postgres:<mk>@localhost:5432/smartwaste` |
| `MQTT_URL`, `MQTT_USER`, `MQTT_PASSWORD` | Broker và tài khoản `backend` |
| `JWT_SECRET` | Chuỗi ngẫu nhiên ≥ 32 ký tự (backend từ chối khởi động nếu thiếu) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Tài khoản quản trị tạo khi bảng `users` còn trống |
| `TZ_NAME` | Múi giờ thống kê |
| `OSRM_URL` | Máy chủ tìm đường; trống thì dùng `https://router.project-osrm.org` (máy chủ thử nghiệm công khai, tọa độ thùng được gửi tới đó) |

`FOOT_OSRM_URL`: máy chủ tính đường đi bộ cho hạn check-out; trống thì dùng `https://routing.openstreetmap.de/routed-foot` (công khai).

**HTTPS cho điện thoại:** `npm run https` trong `web` mở cổng 3443, chuyển tiếp sang 3000 và `/ws` của 4000, chứng chỉ tự ký trong `web/certs/` (không commit). Cần vì trình duyệt chỉ cho lấy GPS trên HTTPS.

Web: `BACKEND_URL` (chuyển tiếp `/api`), `NEXT_PUBLIC_BACKEND_PORT` (cổng WebSocket, áp dụng lúc build).

**Thứ tự chạy:** PostgreSQL → `broker/start.ps1` → `backend: npm start` → `web: npm start` → nạp/cắm ESP32. Thùng mô phỏng chạy cùng backend (`SIMULATOR=off` để tắt). Lệnh bật/tắt từng phần: `danh-sach-cu-phap.md`.
**Thêm một thùng:** (1) `broker/add-user.ps1 <code> <mk>` rồi khởi động lại broker; (2) khai báo thùng trên `/admin` với đúng `code`; (3) thùng thật: nhập `code` và mật khẩu ở trang cài đặt Wi-Fi; thùng mô phỏng: chỉ cần khai báo trên `/admin` với nguồn **Mô phỏng**, backend tự sinh dữ liệu (không cần tài khoản MQTT).
**Secret:** mọi mật khẩu và khoá của hạ tầng (PostgreSQL, tài khoản MQTT, quản trị web, `JWT_SECRET`, Wi-Fi cài đặt ESP32) được ghi tập trung ở `SECRETS.local.md`, chỉ lưu trên máy chạy hệ thống. Thêm hoặc đổi secret thì cập nhật file này cùng lúc với nơi dùng nó. Không chép giá trị secret vào tài liệu này, báo cáo hay tin nhắn.

**Không commit:** `SECRETS.local.md`, `backend/.env`, `broker/passwd`, `broker/data/` (đã có `.gitignore`).

## 11. Hiện trạng kiểm thử (23/12/2026)

| Phần | Đã kiểm tra | Chưa kiểm tra |
|---|---|---|
| Firmware | Biên dịch (86% flash, 16% RAM). **Đã nạp lên ESP32 thật trên breadboard (22/12/2026):** trang cài đặt Wi-Fi, kết nối Wi-Fi 2.4 GHz + MQTT, gửi dữ liệu vào PostgreSQL, reed switch (nắp mở → `q=2`), HC-SR04 đo được. **Gắn lên thùng thật (23/12/2026):** hiệu chuẩn 31,3 / 5 cm, ngưỡng 30 / 70%, nút "đã thu" ghi nhận BUTTON, LED xanh và đỏ sáng đúng ; firmware đọc tham số đo từ server đã nạp lên ESP32 và nhận cấu hình đúng | LED vàng chưa sáng (lỗi dây hoặc LED); chưa đo sai số N1 |
| Backend | `npm test` 9/9 (phân tích, phân loại giảm, bộ mô phỏng); chạy thử với Mosquitto 2.1.4 + PGlite: chống trùng, ACL, cảnh báo, tự phát hiện + gộp thu gom, ping/hiệu chuẩn, phân quyền, CSV. **PostgreSQL 17.12 thật (23/12/2026):** BIN-01 + 25 thùng mô phỏng chạy liên tục; ẩn/hiện lại/xoá mềm/khôi phục, mã không trùng, khu vực gõ tên, cảnh báo giảm bất thường kèm số liệu đạt | Số liệu chi tiết cho cảm biến bất thường và mất kết nối chưa gặp trường hợp thật |
| Web | `next build` thành công; xem trực tiếp: Tổng quan (sắp xếp cột, lần thu gần nhất, mục Bất thường), Thu gom (lọc khu vực, bản đồ theo lọc, sắp mức đầy, phân trang), Quản trị (form 3 nhóm, xoá mềm/khôi phục) | Trên điện thoại thật |
| Hệ thống | N5: 26 thùng (1 thật + 25 mô phỏng) chạy đồng thời | N2 (độ trễ p95), N3 (mất Wi-Fi 5 phút), N6 (168 giờ) |
| Phiên bản HUST | 23/12/2026: 29 bước chạy trọn luồng với CSDL, broker tạm, ESP32 giả và camera giả (tách dữ liệu hai bên, hai người nhận cùng lúc, về vàng chưa tính, camera lỗi, quá hạn, tick, lịch sử); giao diện thử bằng thùng mô phỏng; firmware đã nạp vào BIN-01: còi kêu 3 tiếng, đèn vàng + xanh sáng rồi nháy, nút bấm tới được server. **Trọn luồng trên BIN-01 thật** (nhận việc, thu rác về xanh, còi, nút, ảnh từ điện thoại realme, check-out có GPS và ảnh) | Check-out trong 100 m quanh điểm đổ (không bị tick) |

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
| 23/12/2026 | BIN-01 (thùng cao ~31 cm): rỗng 31,3 cm, đầy 5 cm; xanh < 30% ≤ vàng < 70% ≤ đỏ | Người dùng chốt ngưỡng theo thùng thật; đặt qua cấu hình thùng, không sửa code |
| 23/12/2026 | Số đo xa hơn mốc rỗng tính là 0% (`OK`), không còn `SUSPECT` | Thùng thật đo dư 1–3 cm khi rỗng do sóng dội vòng; mẫu bị bỏ làm đèn và web kẹt ở mức cũ. Mẫu lạ khi thùng còn rác đã có quy tắc nhảy đột ngột chặn |
| 23/12/2026 | Tham số đo (`sample_s`, `change_pct`, `jump_pct`, `confirm_pct`, `tolerance_cm`, `drop_pct`) chuyển từ hằng số trong code thành cột của `bins`, sửa trên trang Quản trị | Người dùng muốn chỉnh theo từng thùng không phải nạp lại firmware. Sai số mặc định 2 cm theo chỉnh của người dùng |
| 23/12/2026 | Thêm xoá mềm thùng (`DELETED` + `deleted_at`) và nút hiện lại; mã thùng duy nhất trên mọi thùng, kể cả đã xoá | Người dùng cần xoá thùng mô phỏng sau khi thử mà vẫn giữ lịch sử. Không cho dùng lại mã đã xoá để khôi phục luôn đơn giản, không phải đổi mã thùng khác |
| 23/12/2026 | Danh sách thùng sắp theo mã; Tổng quan thêm ô "Bình thường"; trang Thu gom có bản đồ và danh sách mọi thùng cho cả ADMIN và COLLECTOR | Người dùng chọn |
| 23/12/2026 | Bỏ khung "Khu vực" riêng trên Quản trị; khu vực nhập trong form thùng. Mô tả và tọa độ tâm khu vực không còn trên giao diện (cột và API `/areas` vẫn giữ) | Người dùng muốn một nút "Thêm" và thông tin thùng nằm cùng nhau; mô tả, tọa độ tâm không được dùng ở đâu |
| 23/12/2026 | Bộ mô phỏng chạy sẵn trong backend cho mọi thùng `SIMULATED` đang dùng: mức đầy (theo giờ trong ngày, x`SIM_SPEED`), khoảng cách theo mốc thùng, mở nắp bỏ rác, mẫu lỗi 1%, RSSI, pin, tự thu gom khi đầy (một nửa có bấm nút), theo `sample_s`/`period_s`/`change_pct` của thùng. Gửi qua MQTT bằng tài khoản backend nên đi đúng đường xử lý. `SIMULATOR=off` để tắt | Người dùng muốn thùng mô phỏng tự chạy dữ liệu mọi thuộc tính, không phải chạy script và tạo tài khoản MQTT. Không chạy cùng lúc với script Python cho cùng mã thùng |
| 23/12/2026 | Bỏ trường ảnh minh hoạ (URL) khỏi form, trang chi tiết và API; cột `image_url` giữ trong CSDL để không mất dữ liệu cũ | Người dùng không cần |
| 23/12/2026 | Ngưỡng mặc định đổi thành **30 / 80 %** (CSDL `DEFAULT`, form Quản trị, firmware khi chưa nhận cấu hình, script Python); áp cho cả 25 thùng mô phỏng | Người dùng chốt. BIN-01 giữ 30 / 70 |
| 23/12/2026 | Mặc định vạch đầy 2 cm, sai số cho phép 5 cm; áp cho 25 thùng mô phỏng. Bộ mô phỏng chờ MQTT kết nối mới đo và tiếp tục từ mức đầy cuối cùng trong CSDL | Người dùng chốt. Sửa lỗi mất bản tin đầu và "thu gom" giả mỗi lần khởi động lại backend |
| 23/12/2026 | Tổng quan bỏ khung cảnh báo đang mở (giữ ô đếm), đổi tên "Danh sách thu gom", bảng cuộn riêng + sắp theo cột; trang Thu gom bỏ "Cần thu gom", thêm lọc khu vực, sắp mức đầy, phân trang | Người dùng yêu cầu |
| 23/12/2026 | Thêm cảnh báo `DROP` (giảm 5–30%), mục "Bất thường" cuối Tổng quan, bản đồ trang Thu gom theo bộ lọc. Mô phỏng thêm thu gom khi sắp đầy và đôi khi giảm 8–23% | Người dùng: giảm ≥ 30% là thu gom, giảm ít hơn là cảnh báo |
| 23/12/2026 | Cột `alerts.detail`: giảm bất thường ghi mức trước → sau, mức giảm, khoảng cách; cảm biến nghi ngờ ghi 3 số đo; mất kết nối ghi giờ tin cuối hoặc LWT. API `/bins` trả `last_collected_pct` (mức trước thu − mức sau thu, thiếu mức sau thì lấy mẫu OK đầu tiên sau lúc thu). Mô phỏng khởi động lại sau một lần thu chưa kịp đo thì bắt đầu từ gần 0% | Người dùng muốn rõ nguyên nhân bất thường và lượng rác mỗi lần thu |
| 23/12/2026 | Tìm đường tối ưu: OSRM cho bảng quãng đường và hình tuyến; thứ tự tự tính bằng quy hoạch động Held–Karp (≤ 15 thùng, chắc chắn tối ưu) hoặc tìm kiếm cục bộ lặp 0,4 s (nhiều hơn). Không tính kẹt xe | Người dùng chọn hướng mã nguồn mở, không phụ thuộc API trả phí. Đối chiếu bộ giải chính xác HiGHS trên 25 thùng: trùng lời giải tối ưu. Chỉ tối ưu quãng đường: khi chưa có dữ liệu kẹt xe, tối ưu thời gian chênh trung bình chưa tới 1% |
| 23/12/2026 | Thêm phiên bản HUST only dùng chung mã nguồn, CSDL và trang đăng nhập; vai trò quyết định phiên bản (`bins.site`). BIN-01 và BIN-02 chuyển sang HUST, thêm HUST-01…05 mô phỏng | Người dùng yêu cầu. Không tách hai hệ thống để khỏi sửa hai nơi; BIN-01 là thùng duy nhất có nút, còi và camera |
| 23/12/2026 | Backend tải ảnh từ điện thoại camera, ESP32 chỉ ra lệnh chụp bằng nút | Ảnh vài trăm KB vượt RAM và hàng đợi MQTT của ESP32 |
| 23/12/2026 | Thời gian đi bộ lấy từ OSRM hồ sơ đi bộ của OpenStreetMap Đức, không dùng máy chủ OSRM của phần tìm đường | Máy chủ kia chỉ có hồ sơ xe hơi, thời gian quá ngắn cho người đi bộ mang rác |
| 23/12/2026 | Ảnh mặt lưu trong PostgreSQL (`bytea`), chỉ HUST_STAFF tải được, không cho lưu đệm | Dữ liệu cá nhân; không để file ảnh nằm rời trên đĩa |
| 23/12/2026 | Thùng HUST mô phỏng không tự giảm mức đầy (kể cả giảm một phần); chỉ vơi khi có người nhận việc tới đổ, và về xanh. Thùng thật không có nút giả lập đổ rác | Bản HUST mô tả việc thu rác ngoài đời: người thật làm thật, cảm biến đo về xanh mới tính |
| 23/12/2026 | Mở nắp thì đèn đang hiện nhấp nháy ngay | Người dùng yêu cầu, để thấy thùng đang mở và chưa đo |
| 23/12/2026 | Còi bíp 1 tiếng mỗi lần đèn đổi màu ở bản Thường (`level_beep` trong `config`) | Người dùng yêu cầu. Server quyết định theo phiên bản của thùng nên chuyển thùng qua lại không phải nạp lại firmware |
| 23/12/2026 | Thêm người mô phỏng (`people.ts`); thùng mô phỏng không còn tự về 0 | Trước đó 440 lần thu rác mỗi ngày không có người thu. Một hành động mô phỏng phải để lại dữ liệu như người thật trên cả luồng |
| 23/12/2026 | Gộp thu gom giữ tên người: nút hoặc cảm biến ghi trước, xác nhận trên web sau thì điền `user_id` | Trước đó tên người thu bị mất, kể cả với người thật |
| 23/12/2026 | Ảnh của sinh viên mô phỏng là nhân vật vẽ Open Peeps (Pablo Stanley, CC0 1.0, tải qua DiceBear), trong `backend/sim-photos/` | Giấy phép cho dùng tự do, không dùng mặt người thật |
| 23/12/2026 | Phiên đăng nhập chuyển từ `localStorage` sang `sessionStorage` | Mở nhiều tab với nhiều tài khoản cùng lúc trên một trình duyệt |
| 23/12/2026 | BIN-01 (thùng thật) là thùng thử chính của bản HUST, vị trí giả định trong khuôn viên | Chỉ thùng này có còi, đèn, nút và camera |
| 23/12/2026 | Còi ở GPIO19 | Chân trống, không phải chân khởi động |

## 13. Việc còn mở

- [ ] Bản HUST: sửa tọa độ BIN-01 và các điểm đổ (đang là số mẫu).
- [ ] Bản HUST: quy định thời hạn giữ ảnh mặt sinh viên và xin đồng ý trước khi chụp.

- [x] Cài PostgreSQL 17, tạo CSDL `smartwaste`, backend đã kết nối thành công (22/12/2026).
- [ ] Đổi mật khẩu `postgres` (đang là mật khẩu yếu) nếu máy dùng chung.
- [x] Lắp mạch trên breadboard, nạp firmware, kết nối toàn hệ thống (22/12/2026).
- [x] Gắn lên thùng thật, đặt mốc rỗng 31,3 cm / đầy 5 cm (23/12/2026).
- [ ] Đo sai số N1 (5 mức × 10 lần).
- [ ] `boot_id` lưu trong NVS nên bị đếm lại khi xoá cấu hình (esptool erase NVS); mẫu mới có thể trùng (boot_id, seq) với mẫu cũ và bị bỏ qua. Cân nhắc dùng số ngẫu nhiên.
- [ ] Đo N2–N6 và ghi số liệu vào báo cáo.
- [ ] Cập nhật báo cáo bài 2 theo các quyết định ở mục 12 (bảng chân, điện trở, cột mới, cách tính thời điểm đo).
- [ ] Thống nhất với nhóm về việc bỏ hướng Flask.
- [ ] Bảng chân của mạch demo cũ (có khác báo cáo) chưa được cung cấp; nếu dùng lại mạch đó, đối chiếu với mục 3.1 trước.
- [ ] (Khi ra ngoài lab) bật TLS cho Mosquitto và HTTPS cho web.

## 14. Quy ước khi sửa hệ thống

- **Đổi chân hoặc điện trở:** sửa cùng lúc firmware (đầu file), `hardware/wiring.svg`, `README.md` mục 1 và mục 3 của tài liệu này.
- **Đổi định dạng MQTT:** xem cuối mục 5.
- **Đổi ngưỡng/tham số của thùng:** sửa trên trang Quản trị (từng thùng). Đổi giá trị mặc định thì sửa cùng lúc `schema.sql` (`ALTER COLUMN ... SET DEFAULT`), `api.ts` (zod), form `web/app/admin/page.tsx`, đầu firmware và `simulator.py`; cập nhật mục 4, 7, 12.
- **Đổi hằng số phía server** (gộp thu gom 10 phút, 3 mẫu SUSPECT, xác suất mô phỏng): `backend/src/analytics.ts`, `state.ts`, `sim.ts`; chạy `npm test`.
- **Đổi CSDL:** thêm `ALTER TABLE ... IF NOT EXISTS` cuối `schema.sql`; cập nhật mục 6.
- **Kiểm tra trước khi giao:** `backend: npm test` và `npx tsc`; `web: npm run build`; firmware biên dịch được trong Arduino IDE.
- Mọi quyết định mới ghi vào mục 12, kèm ngày.
