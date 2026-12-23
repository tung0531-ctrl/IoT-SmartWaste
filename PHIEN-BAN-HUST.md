# Phiên bản HUST only (2.0) – đặc tả

Viết lại từ yêu cầu ngày 23/12/2026. Chỗ yêu cầu chưa nói rõ được ghi **[suy ra]**: đó là lựa chọn khi triển khai, đổi được.

## 1. Hai phiên bản, một trang đăng nhập

| | Bên ngoài (bản cũ) | HUST only (bản mới) |
|---|---|---|
| Thùng | Thùng ngoài trường | Chỉ thùng trong khuôn viên ĐHBK Hà Nội, có camera |
| Toàn quyền | Quản trị viên (`ADMIN`) | Nhân viên HUST (`HUST_STAFF`) |
| Chỉ xem "Thu gom" | Nhân viên vệ sinh môi trường (`COLLECTOR`, tên cũ: Nhân viên thu gom) | Sinh viên HUST (`STUDENT`) |
| Trang riêng | – | Lịch sử (chỉ Nhân viên HUST xem được) |

- Nút **Phiên bản HUST only** nằm cạnh "Quản trị", chỉ dẫn tới trang đăng nhập.
- **Tài khoản quyết định phiên bản**, không phải nút. Đăng nhập bằng tài khoản HUST ở đâu cũng vào bản HUST.
- Hai bên không thấy thùng, cảnh báo, thống kê, tài khoản của nhau. Backend chặn, không chỉ ẩn trên giao diện.
- Mỗi thùng có trường "Phiên bản" (`bins.site`: `PUBLIC` / `HUST`). **[suy ra]** Cả hai loại quản trị đều chuyển được thùng sang bên kia.
- **[suy ra]** Quản trị viên tạo được tài khoản Nhân viên HUST (để có người đầu tiên). Nhân viên HUST tạo tài khoản Nhân viên HUST và Sinh viên.

## 2. Thông tin thêm của thùng HUST

- **Vị trí cần đổ**: tên + tọa độ, hiện trên từng thùng ở trang Thu gom.
- **Địa chỉ camera**: điện thoại realme cũ chạy app *IP Webcam*, cùng Wi-Fi, ví dụ `http://192.168.0.105:8080/shot.jpg`. Chỉ quản trị thấy địa chỉ này.

ESP32 giữ vai trò **ra lệnh chụp** (nút bấm + đèn nháy); backend tải ảnh từ điện thoại. **[suy ra]** ESP32 không tự chuyển ảnh vì ảnh vài trăm KB vượt quá bộ nhớ và hàng đợi MQTT của nó.

## 3. Vòng đời một việc (job)

```
Thùng ĐỎ ──Nhận việc──> CLAIMED ──đổ rác, về XANH──> (còi kêu, đèn vàng + xanh)
                          │                              │ bấm nút trên thùng
                          │ quá 5 phút                   ▼ nháy 5 giây, chụp mặt
                          ▼                          CHECKED_IN ──gửi tọa độ + ảnh──> DONE
                       EXPIRED                           │ quá 2 × thời gian đi bộ
                     (ai cũng nhận lại được)             ▼
                                                     NO_CHECKOUT (1 tick cảnh báo)
```

1. **Nhận việc.** Nút "Nhận việc này" chỉ có ở thùng đỏ. Một thùng chỉ một người nhận, một người chỉ một việc cùng lúc (ràng buộc ở CSDL, hai người bấm cùng lúc thì một người được).
   - Người nhận: nút thành đồng hồ đếm ngược 5 phút, các nút khác tối đi, bản đồ chỉ còn thùng đó và điểm đổ.
   - Người khác: nút thành "Đã có người nhận", tối, **không** thấy thời gian (API không trả thời gian cho họ).
2. **Check-in**, trong 5 phút:
   1. Đổ rác, đóng nắp. Chỉ khi mức đầy **về xanh** (dưới ngưỡng sắp đầy) hệ thống mới ghi nhận thu rác. Giảm nhiều mà chưa về xanh thì không tính.
   2. ESP32 kêu còi, sáng cả đèn vàng và xanh.
   3. Bấm nút trên thùng → vàng và xanh nháy 5 giây → camera chụp mặt. Giờ check-in là lúc bấm nút.
   4. **[suy ra]** Chụp lỗi (điện thoại tắt, mất Wi-Fi): còi kêu lại để bấm lại; vẫn không được thì ảnh để trống, không phạt sinh viên.
3. **Hết 5 phút chưa bấm nút:** việc đóng là `EXPIRED`. Thùng còn đỏ thì ai cũng nhận lại được, kể cả người cũ.
4. **Check-out** tại điểm đổ: gửi tọa độ GPS và ảnh có mặt + túi rác từ điện thoại của mình.
   - Thời hạn = **2 × thời gian đi bộ** từ thùng tới điểm đổ theo OpenStreetMap (dịch vụ OSRM đi bộ), tính từ lúc check-in. **[suy ra]** Không gọi được dịch vụ thì ước tính theo đường thẳng × 1,4 với tốc độ 1,25 m/s.
   - Quá hạn, thiếu tọa độ hoặc thiếu ảnh: lưu **1 tick cảnh báo**. **[suy ra]** Tọa độ cách điểm đổ trên 100 m cũng bị 1 tick.
   - **[suy ra]** Hệ thống không tự nhận diện mặt hay túi rác; Nhân viên HUST xem ảnh ở trang Lịch sử.

Yêu cầu gốc viết "không có tọa độ **checkin** và ảnh kèm mặt và túi rác"; hiểu là **check-out**, vì bước check-in chụp bằng camera ở thùng và không có tọa độ.

## 4. Lịch sử

Mọi việc, xong hay bỏ dở, đều có một dòng với đủ 4 thông tin; trường trống vẫn lưu `null` và hiện "trống":

1. mô tả việc; 2. thời gian nhận; 3. giờ và ảnh mặt lúc check-in; 4. giờ, tọa độ và ảnh check-out.

Kèm trạng thái, lý do tick cảnh báo và tổng số tick của sinh viên. Ảnh lưu trong PostgreSQL, chỉ Nhân viên HUST tải được.

## 5. Thùng mô phỏng trong bản HUST **[suy ra]**

- Không tự thu gom khi đầy (chỉ sinh viên thu), nên sẽ đầy và chờ người nhận.
- Khi đang nhận việc ở thùng mô phỏng, sinh viên có hai nút giả lập "Đổ rác" và "Bấm nút trên thùng" để thử trọn luồng không cần phần cứng. Thùng thật không có hai nút này.
- Sáu sinh viên mô phỏng tự nhận việc ở thùng mô phỏng và làm trọn luồng: có người đạt, có người check-out sai chỗ hoặc thiếu tọa độ, có người bỏ dở. Ảnh là nhân vật vẽ, trang Lịch sử ghi "(mô phỏng)". Họ không nhận thùng thật.
- Thùng HUST mô phỏng chỉ đầy lên, không tự giảm; chỉ vơi khi có người nhận việc tới đổ, và đổ xong là về xanh.

## 6. Phần cứng thêm

- Còi chủ động (active buzzer) ở **GPIO19**: GPIO19 → 100 Ω → cực dương còi, cực âm → GND.
- Điện thoại sinh viên phải mở web bằng **HTTPS** thì trình duyệt mới cho lấy GPS: `https://<IP-laptop>:3443` (chạy `npm run https` trong `web`).
