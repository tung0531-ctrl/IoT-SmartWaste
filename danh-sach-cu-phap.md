# Danh sách cú pháp – bật, tắt, kiểm tra hạ tầng Smart Waste

Mọi lệnh chạy trong **PowerShell**, đứng ở thư mục `smart-waste` (trừ khi ghi khác). Mật khẩu và secret không ghi ở đây: xem `SECRETS.local.md` trên máy chạy hệ thống.

## 1. Tổng quan

| Thành phần | Cổng | Link / địa chỉ | Chạy bằng |
|---|---|---|---|
| PostgreSQL 17 | 5432 | `postgresql://postgres:<mật-khẩu>@localhost:5432/smartwaste` | Dịch vụ Windows `postgresql-x64-17` (tự bật khi khởi động máy) |
| Mosquitto (MQTT broker) | 1883 | `mqtt://<IP-laptop>:1883` | `broker\start.ps1`, giữ cửa sổ mở |
| Backend (Node.js API + WebSocket) | 4000 | `http://localhost:4000/api`, `ws://localhost:4000/ws` | `npm start` trong `backend`, giữ cửa sổ mở |
| Web (Next.js) | 3000 | `http://localhost:3000` (laptop), `http://<IP-laptop>:3000` (điện thoại) | `npm start` trong `web`, giữ cửa sổ mở |
| HTTPS cho điện thoại (bản HUST) | 3443 | `https://<IP-laptop>:3443` | `npm run https` trong `web`, giữ cửa sổ mở (web phải đang chạy) |
| Camera thùng (điện thoại, app IP Webcam) | 8080 | `http://<IP-điện-thoại>:8080/shot.jpg` | Bấm *Start server* trong app |
| ESP32 BIN-01 | – | Serial `COM5`, 115200 baud | Cắm nguồn là chạy |
| Trang cài Wi-Fi của ESP32 | 80 | Wi-Fi `SmartWaste-xxxx` → `http://192.168.4.1` | Lần đầu, hoặc giữ nút "đã thu" khi cắm điện |
| Thùng mô phỏng (tuỳ chọn) | – | – | `py simulator.py` trong `simulator` |

`<IP-laptop>` lấy bằng `ipconfig` (Wi-Fi 2.4 GHz, ESP32 không vào được mạng 5 GHz).

**Thứ tự bật:** PostgreSQL → Mosquitto → Backend → Web → ESP32 / mô phỏng.
**Thứ tự tắt:** ngược lại (ESP32 cứ để chạy, nó tự gửi bù khi server bật lại).

## 2. PostgreSQL

Bật / tắt / khởi động lại (PowerShell **Administrator**):

```powershell
Start-Service postgresql-x64-17
```

```powershell
Stop-Service postgresql-x64-17
```

```powershell
Restart-Service postgresql-x64-17
```

Kiểm tra:

```powershell
Get-Service postgresql-x64-17
```

Vào CSDL bằng dòng lệnh (hỏi mật khẩu `postgres`):

```powershell
& 'C:\Program Files\PostgreSQL\17\bin\psql.exe' -U postgres -d smartwaste
```

Một số truy vấn hay dùng trong `psql`:

```sql
SELECT code, height_cm, full_dist_cm, warn_pct, full_pct FROM bins;
SELECT received_at, distance_cm, fill_pct, quality, lid_open FROM telemetry ORDER BY received_at DESC LIMIT 20;
```

Thoát `psql`: gõ `\q`.

## 3. Mosquitto (MQTT broker)

Dịch vụ Mosquitto có sẵn của Windows phải **tắt** (nó chiếm cổng 1883 mà không có tài khoản của dự án). Chỉ cần làm một lần (Administrator):

```powershell
Stop-Service mosquitto; Set-Service mosquitto -StartupType Manual
```

Bật broker của dự án:

```powershell
cd broker; .\start.ps1
```

Tắt: bấm `Ctrl+C` trong cửa sổ đó.

Thêm tài khoản MQTT (tên = mã thùng), sau đó tắt và bật lại broker:

```powershell
cd broker; .\add-user.ps1 BIN-02 <mật-khẩu>
```

Kiểm tra cổng 1883 và các thiết bị đang nối vào:

```powershell
Get-NetTCPConnection -LocalPort 1883
```

## 4. Backend

Bật:

```powershell
cd backend; npm start
```

Tắt: `Ctrl+C` trong cửa sổ đó. Sửa code backend xong phải tắt và bật lại.

Kiểm tra:

```powershell
cd backend; npm test; npx tsc
```

Backend khởi động sẽ tự tạo hoặc bổ sung bảng (`schema.sql`) và tài khoản quản trị.

## 5. Web

Chạy bản chính thức (sửa code web xong phải `build` lại):

```powershell
cd web; npm run build; npm start
```

Chạy bản phát triển (tự nạp lại khi sửa code):

```powershell
cd web; npm run dev
```

Tắt: `Ctrl+C`. Đăng nhập bằng `ADMIN_EMAIL` / `ADMIN_PASSWORD` trong `backend\.env`.

| Trang | Link |
|---|---|
| Đăng nhập | `http://localhost:3000/login` |
| Tổng quan | `http://localhost:3000/` |
| Chi tiết thùng | `http://localhost:3000/bins/<id>` |
| Thu gom (nhân viên) | `http://localhost:3000/collector` |
| Quản trị | `http://localhost:3000/admin` |
| Lịch sử nhận việc (Nhân viên HUST) | `http://localhost:3000/history` |

Bật cổng HTTPS để điện thoại sinh viên gửi được vị trí:

```powershell
cd web; npm run https
```

## 6. ESP32

Biến dùng chung cho các lệnh dưới (chạy một lần trong cửa sổ):

```powershell
$cli = 'C:\Program Files\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe'; $esptool = "$env:LOCALAPPDATA\Arduino15\packages\esp32\tools\esptool_py\5.3.1\esptool.exe"
```

Biên dịch và nạp firmware (đóng Serial Monitor của Arduino IDE trước, nếu không sẽ báo `Access denied`):

```powershell
& $cli compile --fqbn esp32:esp32:esp32 --upload -p COM5 firmware\smart_waste
```

Xem log (Ctrl+C để thoát):

```powershell
& $cli monitor -p COM5 -c baudrate=115200
```

Khởi động lại ESP32: bấm nút **EN** trên board, hoặc rút cắm nguồn.

Xoá cấu hình Wi-Fi / MQTT để mở lại trang cài đặt (cũng có thể giữ nút "đã thu" khi cắm điện):

```powershell
& $esptool --port COM5 erase-region 0x9000 0x5000
```

Ý nghĩa dòng log: `d=31.8 cm fill=0.8 q=0 queue=0 wifi=1 mqtt=1` → khoảng cách, mức đầy, chất lượng (0 OK, 1 nghi ngờ, 2 nắp mở), số bản tin chờ gửi, đã vào Wi-Fi, đã vào MQTT.

## 7. Thùng mô phỏng

Backend tự chạy dữ liệu (và cả người đi thu: nhân viên, sinh viên) cho mọi thùng nguồn "Mô phỏng" (thêm trên trang Quản trị). Tốc độ: `SIM_SPEED=30` trong `backend\.env`; tắt: `SIMULATOR=off`, rồi khởi động lại backend.

Script Python (tuỳ chọn, để thử tài khoản MQTT riêng, mất kết nối, lỗi cảm biến):

```powershell
cd simulator; py simulator.py --password <mật-khẩu-mô-phỏng> --speed 30
```

Tắt: `Ctrl+C`.

## 8. Kiểm tra nhanh toàn hệ thống

Các cổng đang mở (phải thấy 5432, 1883, 4000, 3000):

```powershell
Get-NetTCPConnection -State Listen -LocalPort 5432,1883,4000,3000 | Select-Object LocalPort, OwningProcess
```

Tắt khẩn cấp mọi tiến trình của dự án (trừ PostgreSQL):

```powershell
Get-NetTCPConnection -State Listen -LocalPort 1883,4000,3000 -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

Nếu điện thoại không mở được web hoặc ESP32 không vào được MQTT: mạng Wi-Fi của laptop phải là **Private** và tường lửa mở cổng 1883, 3000 (xem `README.md` mục 7).
