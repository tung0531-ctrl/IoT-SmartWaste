# Smart Waste – quản lý thùng rác thông minh

Triển khai theo báo cáo bài 2 (nhóm 16): ESP32 + HC-SR04 → MQTT (Mosquitto) → Node.js → PostgreSQL → web Next.js.

Đặc tả và các quyết định đã thống nhất: [SYSTEM.md](SYSTEM.md).

```
smart-waste/
├─ hardware/wiring.svg        Sơ đồ đấu nối (mở bằng trình duyệt)
├─ firmware/smart_waste/      Code ESP32 (Arduino IDE)
├─ broker/                    Cấu hình Mosquitto, phân quyền (ACL), script tạo tài khoản
├─ backend/                   Node.js: nhận MQTT, lưu CSDL, cảnh báo, phân tích, REST + WebSocket
├─ web/                       Next.js: Tổng quan, Thu gom, chi tiết thùng, Quản trị
├─ simulator/                 Python (tuỳ chọn): thùng mô phỏng chạy riêng, dùng tài khoản MQTT từng thùng
└─ danh-sach-cu-phap.md       Link, cổng, lệnh bật/tắt từng phần hạ tầng
```

## 1. Lắp phần cứng

Mở [hardware/wiring.svg](hardware/wiring.svg) và lắp theo sơ đồ.

| Linh kiện | Chân ESP32 | Ghi chú |
|---|---|---|
| HC-SR04 VCC / GND | VIN (5 V) / GND | Cấp nguồn qua cổng USB của ESP32 |
| HC-SR04 TRIG | **GPIO23** | Báo cáo ghi GPIO5, nhưng GPIO5 là chân khởi động nên đã đổi |
| HC-SR04 ECHO | GPIO18 | Qua R1 = 1,5 kΩ; điểm giữa nối R2 = 2,2 kΩ xuống GND (hạ 5 V → khoảng 3,0 V) |
| Reed switch (nắp) | GPIO27 + GND | Đóng khi nắp đóng; nam châm gắn trên nắp |
| Nút "đã thu" | GPIO26 + GND | Giữ nút khi cắm điện để mở lại trang cài đặt Wi-Fi |
| LED xanh / vàng / đỏ | GPIO25 / 33 / 32 | Mỗi LED qua điện trở 220 Ω (khoảng 5–6 mA), chân ngắn về GND |
| Còi chủ động (bản HUST) | GPIO19 | GPIO19 → 100 Ω → cực dương còi, cực âm về GND |
| Đo pin 18650 (tuỳ chọn) | GPIO34 | Chia áp 2,2 kΩ / 2,2 kΩ; bật `HAS_BATTERY_DIVIDER` trong code |

Các chân đã né: GPIO0, 2, 5, 12, 15 (ảnh hưởng khởi động), GPIO6–11 (nối flash), GPIO1, 3 (Serial), GPIO34–39 chỉ đọc vào.

Trước khi cắm ESP32, đo điện áp ở điểm giữa R1–R2 khi cảm biến hoạt động: phải dưới 3,3 V (khoảng 3,0 V), không được 5 V.

**Tính điện trở (chỉ dùng các loại 100, 220, 680, 1,5 k, 2,2 kΩ):**
- **Cầu chia áp ECHO:** V = 5 × 2,2 / (1,5 + 2,2) ≈ 2,97 V. ESP32 hiểu mức cao từ khoảng 2,5 V và chịu tối đa 3,6 V, nên an toàn. Dòng qua cầu khoảng 1,4 mA. Không dùng 680 Ω + 1,5 kΩ vì cho ra 3,44 V, vượt 3,3 V.
- **LED 220 Ω ở 3,3 V:** đỏ và vàng (sụt áp khoảng 2,0 V) chạy khoảng 6 mA; xanh lá thường (khoảng 2,1 V) khoảng 5 mA. Nếu LED xanh lá loại rất sáng (sụt áp khoảng 3,0 V) bị mờ thì đổi sang 100 Ω, được khoảng 3 mA. Mỗi chân ESP32 nên dưới 20 mA, nên đều đạt.
- **Đo pin:** chỉ có nghĩa khi cấp nguồn bằng pin 18650 (sạc dự phòng luôn ra 5 V). Cầu 2,2 kΩ / 2,2 kΩ chia đôi điện áp (4,2 V → 2,1 V), nhưng tiêu hao liên tục khoảng 1 mA. Dùng sạc dự phòng hoặc adapter thì bỏ qua phần này.
- **Nút và reed switch:** không cần điện trở, code bật điện trở kéo lên có sẵn trong ESP32.

## 2. Cài phần mềm trên laptop (một lần)

Máy đã có Node.js 26, Python 3.13, Mosquitto 2.1 và Arduino IDE (lõi ESP32 4.0, thư viện ArduinoJson). Cần cài thêm **PostgreSQL**:

```powershell
winget install -e --id PostgreSQL.PostgreSQL.17
```

Trong lúc cài, đặt mật khẩu cho tài khoản `postgres` và ghi lại. Sau đó tạo CSDL:

```powershell
& "C:\Program Files\PostgreSQL\17\bin\psql.exe" -U postgres -c "CREATE DATABASE smartwaste"
```

Lấy IP của laptop trong mạng Wi-Fi (dòng **IPv4 Address**), ESP32 và điện thoại sẽ dùng IP này:

```powershell
ipconfig
```

Mở tường lửa cho MQTT (1883), backend (4000) và web (3000). Chạy PowerShell **với quyền Administrator**:

```powershell
New-NetFirewallRule -DisplayName "Smart Waste" -Direction Inbound -Protocol TCP -LocalPort 1883,3000,3443,4000 -Action Allow -Profile Private
```

Mạng Wi-Fi trên laptop cần ở chế độ **Private**. Laptop, ESP32 và điện thoại phải cùng một mạng **2.4 GHz**.

## 3. Chạy hệ thống

Mỗi bước chạy trong một cửa sổ PowerShell riêng và giữ cửa sổ mở.

### 3.1 MQTT broker

Windows có sẵn dịch vụ Mosquitto dùng cổng 1883. Nếu dịch vụ đang chạy, tắt nó (PowerShell Administrator):

```powershell
Stop-Service mosquitto
```

Tạo tài khoản MQTT: một cho backend, một cho mỗi thùng (**tên tài khoản = mã thùng**):

```powershell
cd smart-waste\broker
.\add-user.ps1 backend <mật-khẩu-backend>
.\add-user.ps1 BIN-01 <mật-khẩu-thùng-thật>
```

Thùng mô phỏng do backend tự chạy nên **không cần tài khoản MQTT**. Chỉ khi dùng script Python ở mục 3.7 mới cần tạo thêm, ví dụ `.\add-user.ps1 SIM-01 <mật-khẩu-mô-phỏng>`.

Nếu PowerShell chặn script, chạy một lần: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

Chạy broker:

```powershell
.\start.ps1
```

Thêm tài khoản mới sau này thì phải tắt broker (`Ctrl+C`) và chạy lại `start.ps1`.

### 3.2 Backend

```powershell
cd smart-waste\backend
copy .env.example .env
notepad .env
```

Sửa trong `.env`: mật khẩu PostgreSQL trong `DATABASE_URL`, `MQTT_PASSWORD` (mật khẩu backend ở bước trên), `JWT_SECRET` (chuỗi ngẫu nhiên ≥ 32 ký tự), `ADMIN_EMAIL`, `ADMIN_PASSWORD`. Sau đó:

```powershell
npm install
npm start
```

Lần đầu chạy, backend tự tạo bảng và tài khoản quản trị. Kiểm tra logic phân tích: `npm test`.

### 3.3 Web

```powershell
cd smart-waste\web
npm install
npm run build
npm start
```

Mở `http://localhost:3000` trên laptop, hoặc `http://<IP-laptop>:3000` trên điện thoại. Đăng nhập bằng `ADMIN_EMAIL` / `ADMIN_PASSWORD`.

### 3.4 Khai báo thùng trên web

Vào **Quản trị**, form "Thêm thùng" có 3 nhóm: thông tin thùng, hiệu chuẩn và ngưỡng, thông số đo và gửi.
1. Thêm thùng `BIN-01`, nguồn **Thùng thật**, nhập vị trí (vĩ độ, kinh độ). Ô **Khu vực**: chọn khu vực có sẵn hoặc gõ tên mới (tự tạo).
2. Thêm các thùng nguồn **Mô phỏng** (mã bất kỳ, ví dụ `BIN-02`), có vị trí để hiện trên bản đồ. Backend tự sinh dữ liệu cho chúng.
3. Tạo tài khoản **Nhân viên vệ sinh môi trường** cho người dùng điện thoại.

Mã thùng thật phải trùng tên tài khoản MQTT, nếu không broker sẽ chặn. Mã thùng không được trùng với bất kỳ thùng nào, kể cả thùng đã xoá.
Mỗi dòng trong danh sách thùng có **Ẩn / Hiện lại** và **Xoá** (xoá mềm, giữ lịch sử); thùng đã xoá nằm ở mục "Thùng đã xoá", bấm **Khôi phục** để dùng lại.

Các trang: **Tổng quan** (quản trị) có danh sách thu gom sắp được theo từng cột, lần thu gần nhất, thống kê theo khu vực và mục **Bất thường** (kèm nguyên nhân và số liệu đo); **Thu gom** (nhân viên và quản trị) có bản đồ và danh sách lọc theo khu vực, sắp theo mức đầy, phân trang, nút **Tìm đường tối ưu** qua các thùng đang hiện; bấm tên thùng để xem chi tiết và xác nhận đã thu.

### 3.4b Phiên bản HUST only

Đặc tả: [PHIEN-BAN-HUST.md](PHIEN-BAN-HUST.md).
1. Quản trị viên tạo một tài khoản **Nhân viên HUST**. Đăng nhập tài khoản đó để tạo **Sinh viên HUST** và thêm thùng.
2. Mỗi thùng HUST cần: tọa độ, vị trí cần đổ (tên + tọa độ), và địa chỉ ảnh camera nếu có.
3. **Camera:** trên điện thoại cũ cài app *IP Webcam*, vào cùng Wi-Fi, bấm *Start server*, đặt cố định trước thùng và tắt chế độ tự ngủ. Nhập `http://<IP-điện-thoại>:8080/shot.jpg` vào ô "Địa chỉ ảnh camera". Mở thử địa chỉ đó trên laptop phải thấy một tấm ảnh. Nên đặt IP tĩnh cho điện thoại. Ai cùng Wi-Fi cũng xem được camera này, nên chỉ bật khi dùng.
4. **Điện thoại sinh viên** cần HTTPS để gửi vị trí. Chạy thêm một cửa sổ:

```powershell
cd smart-waste\web; npm run https
```

   rồi mở `https://<IP-laptop>:3443`. Trình duyệt cảnh báo chứng chỉ tự ký, chọn **Nâng cao → Tiếp tục**.

Ở thùng mô phỏng, sinh viên có nút "Giả lập đổ rác" và "Giả lập bấm nút" để thử không cần phần cứng. Thùng thật không có hai nút này: phải lấy rác ra để cảm biến đo về xanh rồi bấm nút trên thùng.

### 3.5 Nạp firmware ESP32

1. Arduino IDE → mở `firmware/smart_waste/smart_waste.ino`.
2. Chọn board **ESP32 Dev Module** và cổng COM.
3. Nhấn **Upload**. Mở **Serial Monitor** ở 115200 baud.
4. Lần đầu, ESP32 phát Wi-Fi `SmartWaste-xxxx` (mật khẩu `12345678`, đèn vàng nhấp nháy). Điện thoại nối vào, mở `http://192.168.4.1`, nhập:
   - Tên và mật khẩu Wi-Fi 2.4 GHz
   - IP laptop (từ `ipconfig`), cổng `1883`
   - Mã thùng `BIN-01` và mật khẩu MQTT của `BIN-01`
5. ESP32 khởi động lại, kết nối và gửi dữ liệu. Serial in dạng `d=32.4 cm fill=44.0 q=0 queue=0 wifi=1 mqtt=1`.

Muốn đổi Wi-Fi hoặc IP laptop: giữ nút "đã thu" trong lúc cắm điện.

### 3.6 Hiệu chuẩn thùng thật

Trên **Quản trị**, dòng `BIN-01`:
1. Thùng rỗng, nắp đóng → **Đo mốc rỗng**.
2. Đặt một tấm bìa phẳng ở vạch bạn coi là đầy, nắp đóng → **Đo mốc đầy**.

Backend lưu hai mốc và đẩy cấu hình xuống ESP32 (bản tin retained). Có thể nhập tay trong ô "Khoảng cách tới đáy khi rỗng / tới vạch đầy". Mốc đầy mặc định cách cảm biến 2 cm.

### 3.7 Thùng mô phỏng

Backend tự sinh dữ liệu cho **mọi thùng có nguồn "Mô phỏng"** đang dùng: chỉ cần thêm thùng trên trang Quản trị (chọn Nguồn = Mô phỏng), không cần tài khoản MQTT hay chạy script. Dữ liệu gồm mức đầy, khoảng cách, mở nắp bỏ rác, mẫu lỗi, sóng, pin. Trong `backend\.env`: `SIM_SPEED=30` (rác đầy nhanh gấp 30 lần), `SIMULATOR=off` để tắt.

Rác ở thùng mô phỏng chỉ được thu khi có người tới: 5 nhân viên vệ sinh môi trường đi thu theo tuyến (bản Thường) và 6 sinh viên nhận việc, check-in, check-out (bản HUST), kể cả các trường hợp sai và bỏ dở. Họ hiện là "(mô phỏng)" trên web và không đăng nhập được. Ảnh của sinh viên là nhân vật vẽ [Open Peeps](https://www.openpeeps.com/) của Pablo Stanley, giấy phép CC0 1.0.

Script Python bên dưới chỉ cần khi muốn thử tài khoản MQTT riêng từng thùng, mất kết nối hoặc lỗi cảm biến; **không chạy cùng mã thùng với bộ mô phỏng trong backend** (đặt `SIMULATOR=off` hoặc dùng mã khác):

```powershell
cd smart-waste\simulator
py -m pip install -r requirements.txt
py simulator.py --password <mật-khẩu-mô-phỏng> --speed 30
```

`--speed 30` cho rác đầy nhanh gấp 30 lần để demo. Thử lỗi:
- `--offline SIM-02 --offline-after 60`: SIM-02 im lặng sau 60 s → cảnh báo mất kết nối.
- `--fault SIM-03`: SIM-03 gửi mẫu SUSPECT → cảnh báo cảm biến bất thường.

Muốn mô phỏng gửi nhanh hơn 60 s/lần, sửa **Chu kỳ gửi** của thùng SIM trên trang Quản trị.

## 4. Luồng dữ liệu

```
ESP32: mỗi 10 s (đổi được), nắp đóng → đo 5 lần lấy trung vị → kiểm tra (OK/SUSPECT) → tính mức đầy
  → gửi khi đến chu kỳ 60 s, mức đầy đổi ≥ 5%, qua ngưỡng hoặc đổi chất lượng
  → hàng đợi RAM 200 bản ghi, gửi QoS 1, chỉ xoá khi broker xác nhận (mất mạng vẫn đo, có mạng gửi bù)
Mosquitto: tài khoản + ACL theo thùng; LWT báo offline sau ~45 s mất liên lạc
Backend: kiểm tra schema → chống trùng UNIQUE(bin_id, boot_id, seq) → lưu → phát hiện thu gom / giảm bất thường
  → cảnh báo → báo web qua WebSocket; PUBACK chỉ gửi sau khi ghi CSDL xong
Web: REST (đăng nhập JWT) + WebSocket để tự cập nhật
```

| Chủ đề MQTT | Chiều | Nội dung |
|---|---|---|
| `smartwaste/bins/{mã}/telemetry` | thùng → server | `boot_id, seq, age_ms, distance_cm, fill_pct, lid_open, quality, rssi, battery_v, source` |
| `smartwaste/bins/{mã}/event` | thùng → server | Nút "đã thu": `{"type":"COLLECTION", boot_id, seq, age_ms}` |
| `smartwaste/bins/{mã}/status` | thùng → server | `online` / `offline` (LWT, retained) |
| `smartwaste/bins/{mã}/config` | server → thùng | `empty_cm, full_cm, warn_pct, full_pct, period_s, sample_s, change_pct, jump_pct, confirm_pct, tolerance_cm` (retained) |
| `smartwaste/bins/{mã}/cmd` | server → thùng | `ping`, `calibrate` (`target: empty/full`), `collected` (mô phỏng) |
| `smartwaste/bins/{mã}/reply` | thùng → server | Kết quả `ping` / `calibrate` |

**Quy tắc chính:**
- Mẫu **SUSPECT**: cảm biến không đo được, gần cảm biến hơn vạch đầy quá sai số cho phép (mặc định 5 cm) (xa hơn mốc rỗng thì tính 0%), hoặc mức đầy nhảy ≥ 30% mà nắp không mở. Mẫu nhảy được chấp nhận nếu mẫu kế tiếp xác nhận (lệch < 5%).
- **Thu gom**: mức đầy giảm ≥ 30% sau khi nắp mở, nút trên thùng, hoặc nút "Đã thu" trên web. Các ghi nhận trong 10 phút được gộp làm một, nên không bị đếm hai lần.
- **Cảnh báo**: sắp đầy ≥ 30%, đầy ≥ 80% (mặc định, đổi được theo từng thùng); mất kết nối (LWT, hoặc im lặng quá 2 chu kỳ); 3 mẫu SUSPECT liên tiếp khi nắp đóng; mức đầy giảm từ 5% tới dưới 30% (giảm bất thường).
- Mọi con số ở trên (chu kỳ đo, % gửi ngay, % nhảy, % xác nhận, sai số cm, % giảm tính là thu gom, ngưỡng) là cấu hình của từng thùng, sửa trên trang **Quản trị**, ESP32 nhận ngay không cần nạp lại.
- **Phân tích**: tốc độ đầy = hồi quy tuyến tính các mẫu OK từ lần thu gom gần nhất (tối đa 24 giờ); thời điểm dự kiến đầy; ưu tiên: đầy → sắp đầy → bình thường, cùng nhóm thì thùng sắp chạm ngưỡng sớm hơn đứng trước.
- **Thời điểm đo**: ESP32 không cần đồng hồ (không phụ thuộc Internet/NTP). Mỗi bản tin mang `age_ms` = tuổi của mẫu; server tính `measured_at = lúc nhận − age_ms`, nên mẫu gửi bù vẫn đúng giờ.

## 5. Kiểm chứng theo báo cáo

| Mã | Cách thử |
|---|---|
| F1, N1 | Đổ vật liệu tới 0/25/50/75/100% chiều cao, so với thước; mở nắp → Serial báo `q=2`, không lấy mẫu |
| F2, N3 | Tắt router 5 phút: Serial thấy `queue` tăng; bật lại → hàng đợi về 0, biểu đồ không bị hổng, không trùng |
| F3 | Sửa ngưỡng/chu kỳ trên Quản trị → Serial in `Cau hinh moi` |
| F4, N4 | Rút điện ESP32 → khoảng 45 s sau bản đồ chuyển "Mất kết nối" |
| F5, N2 | Đổ rác vượt 30%/80%, rút dây ECHO → cảnh báo hiện trên Tổng quan |
| F6 | Đổ rác 10 lần → trang chi tiết thùng đếm 10 lần thu gom |
| F7 | `npm test` trong backend (dữ liệu tốc độ biết trước), nút **Xuất CSV** |
| F8 | Thùng mô phỏng: thùng đầy/sắp đầy luôn ở đầu danh sách thu gom và trang Thu gom (sắp "Ưu tiên thu gom") |
| N5 | Thêm ≥ 10 thùng nguồn Mô phỏng trên Quản trị (đã chạy 25 thùng + BIN-01) |
| N6 | Chạy liên tục 168 giờ bằng adapter 5 V; xuất CSV để làm bằng chứng |

## 6. Khác với báo cáo và giới hạn

- **TRIG ở GPIO23** thay vì GPIO5 (GPIO5 là chân khởi động).
- **Chưa bật TLS/HTTPS** (rủi ro R6): đã có tài khoản và ACL riêng từng thùng, đăng nhập JWT, giới hạn đăng nhập sai. Chỉ chạy trong mạng LAN tin cậy; bật TLS trước khi đưa ra ngoài lab.
- Bảng `bins` thêm cột `period_s` cho chu kỳ gửi và các tham số đo; không dùng ảnh minh hoạ.
- **Tìm đường tối ưu** (trang Thu gom) cần Internet và gửi tọa độ thùng tới máy chủ OSRM công khai (chỉ dùng cho thử nghiệm, ít lượt gọi); dùng lâu dài thì tự cài OSRM và đặt `OSRM_URL` trong `backend\.env`. Chưa tính kẹt xe, giờ cấm tải. Tối ưu tổng quãng đường; giữa hai điểm vẫn là đường OSRM coi là nhanh nhất.
- Nền bản đồ OpenStreetMap cần Internet; không có mạng thì các điểm vẫn hiện trên nền trống.
- Hàng đợi trên ESP32 nằm trong RAM: mất Wi-Fi thì giữ được (khoảng 200 bản ghi ≈ 3 giờ), mất điện thì mất phần chưa gửi.
- **Bản HUST** không tự nhận diện khuôn mặt hay túi rác, Nhân viên HUST xem ảnh ở trang Lịch sử. Tọa độ GPS do điện thoại sinh viên gửi nên có thể bị giả.

## 7. Xử lý sự cố

| Hiện tượng | Kiểm tra |
|---|---|
| Serial `wifi=0` | Tên/mật khẩu Wi-Fi, mạng 2.4 GHz. Giữ nút khi cắm điện để nhập lại |
| `wifi=1 mqtt=0` | IP laptop, broker đang chạy, tường lửa cổng 1883, tài khoản MQTT đúng mã thùng |
| Web không có dữ liệu thùng | Mã thùng trên web trùng tài khoản MQTT; log backend có dòng `bo qua ban tin` |
| `fill=null q=1` liên tục | Dây TRIG/ECHO, cầu chia áp, GND chung; vật phản xạ nằm trong 2–400 cm |
| Broker báo `Address already in use` | Dịch vụ Mosquitto của Windows đang chạy: `Stop-Service mosquitto` |
| Backend báo `JWT_SECRET` | Đặt chuỗi ngẫu nhiên ≥ 32 ký tự trong `.env` |
