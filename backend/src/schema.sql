-- Lược đồ theo mục VII của báo cáo. Chạy lại an toàn (IF NOT EXISTS) mỗi lần backend khởi động.
CREATE TABLE IF NOT EXISTS areas (
  id serial PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  center_lat double precision,
  center_lng double precision
);

CREATE TABLE IF NOT EXISTS bins (
  id serial PRIMARY KEY,
  area_id int REFERENCES areas(id),
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9_-]{1,32}$'),  -- duy nhất trên mọi thùng, kể cả đã xoá
  name text NOT NULL,
  lat double precision,
  lng double precision,
  height_cm real NOT NULL DEFAULT 50,       -- H_rỗng: cảm biến -> đáy thùng
  full_dist_cm real NOT NULL DEFAULT 2,     -- H_đầy: cảm biến -> vạch đầy
  warn_pct int NOT NULL DEFAULT 30,
  full_pct int NOT NULL DEFAULT 80,
  period_s int NOT NULL DEFAULT 60,
  source text NOT NULL DEFAULT 'REAL' CHECK (source IN ('REAL', 'SIMULATED')),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'HIDDEN', 'DELETED')),
  image_url text,                           -- không còn dùng (giữ dữ liệu cũ)
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (height_cm > full_dist_cm + 2),
  CHECK (warn_pct < full_pct)
);
-- Tham số đo của từng thùng, sửa được trên trang Quản trị (thêm sau, nên dùng ALTER cho CSDL cũ)
ALTER TABLE bins ADD COLUMN IF NOT EXISTS sample_s int NOT NULL DEFAULT 10;       -- ESP32 đo mỗi bao nhiêu giây
ALTER TABLE bins ADD COLUMN IF NOT EXISTS change_pct real NOT NULL DEFAULT 5;    -- đổi từ ngần này % thì gửi ngay
ALTER TABLE bins ADD COLUMN IF NOT EXISTS jump_pct real NOT NULL DEFAULT 30;     -- nhảy từ ngần này % mà nắp không mở thì chờ xác nhận
ALTER TABLE bins ADD COLUMN IF NOT EXISTS confirm_pct real NOT NULL DEFAULT 5;   -- mẫu sau lệch dưới ngần này % thì xác nhận
ALTER TABLE bins ADD COLUMN IF NOT EXISTS tolerance_cm real NOT NULL DEFAULT 5;  -- gần hơn vạch đầy quá ngần này cm thì SUSPECT
ALTER TABLE bins ADD COLUMN IF NOT EXISTS drop_pct real NOT NULL DEFAULT 30;     -- giảm từ ngần này % thì server ghi nhận thu gom
-- Mặc định mới (CSDL tạo trước đó vẫn mang mặc định cũ): ngưỡng 30 / 80 %
ALTER TABLE bins ALTER COLUMN warn_pct SET DEFAULT 30;
ALTER TABLE bins ALTER COLUMN full_pct SET DEFAULT 80;
-- Mốc đầy mặc định 2 cm, sai số cho phép 5 cm
ALTER TABLE bins ALTER COLUMN full_dist_cm SET DEFAULT 2;
ALTER TABLE bins ALTER COLUMN tolerance_cm SET DEFAULT 5;
-- Xoá mềm: status DELETED + thời điểm xoá; giữ lịch sử, khôi phục được. Mã thùng đã xoá không được dùng lại
ALTER TABLE bins ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE bins DROP CONSTRAINT IF EXISTS bins_status_check;
ALTER TABLE bins ADD CONSTRAINT bins_status_check CHECK (status IN ('ACTIVE', 'HIDDEN', 'DELETED'));
-- CSDL từng dùng index một phần (chỉ thùng chưa xoá): trả lại ràng buộc duy nhất trên mọi thùng
DROP INDEX IF EXISTS bins_code_live;
CREATE UNIQUE INDEX IF NOT EXISTS bins_code_key ON bins (code);

CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('ADMIN', 'COLLECTOR')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS telemetry (
  id bigserial PRIMARY KEY,
  bin_id int NOT NULL REFERENCES bins(id),
  boot_id bigint NOT NULL,
  seq bigint NOT NULL,
  measured_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  distance_cm real,
  fill_pct real,
  lid_open boolean NOT NULL DEFAULT false,
  rssi int,
  battery_v real,
  quality text NOT NULL CHECK (quality IN ('OK', 'SUSPECT')),
  UNIQUE (bin_id, boot_id, seq)               -- chống lưu trùng khi thiết bị gửi lại
);
CREATE INDEX IF NOT EXISTS telemetry_bin_time ON telemetry (bin_id, measured_at DESC);

CREATE TABLE IF NOT EXISTS collection_events (
  id serial PRIMARY KEY,
  bin_id int NOT NULL REFERENCES bins(id),
  user_id int REFERENCES users(id),
  collected_at timestamptz NOT NULL,
  fill_before real,
  fill_after real,
  method text NOT NULL CHECK (method IN ('AUTO_DETECT', 'BUTTON', 'MANUAL'))
);
CREATE INDEX IF NOT EXISTS collection_bin_time ON collection_events (bin_id, collected_at DESC);

CREATE TABLE IF NOT EXISTS alerts (
  id serial PRIMARY KEY,
  bin_id int NOT NULL REFERENCES bins(id),
  type text NOT NULL CHECK (type IN ('WARN', 'FULL', 'OFFLINE', 'SENSOR_FAULT', 'DROP')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by int REFERENCES users(id)
);
-- Mỗi thùng chỉ có một cảnh báo đang mở cho mỗi loại
CREATE UNIQUE INDEX IF NOT EXISTS alerts_one_open ON alerts (bin_id, type) WHERE resolved_at IS NULL;
-- Thêm loại cảnh báo DROP (mức đầy giảm mà chưa đủ để là thu gom) cho CSDL tạo trước đó
ALTER TABLE alerts DROP CONSTRAINT IF EXISTS alerts_type_check;
ALTER TABLE alerts ADD CONSTRAINT alerts_type_check CHECK (type IN ('WARN', 'FULL', 'OFFLINE', 'SENSOR_FAULT', 'DROP'));
-- Số liệu gây ra cảnh báo (vd. mức đầy trước/sau khi giảm bất thường, các số đo không hợp lệ)
ALTER TABLE alerts ADD COLUMN IF NOT EXISTS detail text;

-- ===== Phiên bản HUST (PHIEN-BAN-HUST.md) =====
-- site: thùng thuộc phiên bản nào; dump_*: vị trí cần đổ; camera_url: ảnh JPEG tức thời của điện thoại gắn ở thùng
ALTER TABLE bins ADD COLUMN IF NOT EXISTS site text NOT NULL DEFAULT 'PUBLIC' CHECK (site IN ('PUBLIC', 'HUST'));
ALTER TABLE bins ADD COLUMN IF NOT EXISTS dump_name text;
ALTER TABLE bins ADD COLUMN IF NOT EXISTS dump_lat double precision;
ALTER TABLE bins ADD COLUMN IF NOT EXISTS dump_lng double precision;
ALTER TABLE bins ADD COLUMN IF NOT EXISTS camera_url text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS sim_no int; -- khác NULL = người mô phỏng (people.ts), là số thứ tự ảnh nhân vật
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('ADMIN', 'COLLECTOR', 'HUST_STAFF', 'STUDENT'));

CREATE TABLE IF NOT EXISTS jobs (
  id serial PRIMARY KEY,
  bin_id int NOT NULL REFERENCES bins(id),
  user_id int NOT NULL REFERENCES users(id),
  description text NOT NULL,
  dump_lat double precision NOT NULL,         -- chép lại lúc nhận: sửa thùng sau này không làm sai lịch sử
  dump_lng double precision NOT NULL,
  fill_before real,
  status text NOT NULL DEFAULT 'CLAIMED' CHECK (status IN ('CLAIMED', 'CHECKED_IN', 'DONE', 'EXPIRED', 'NO_CHECKOUT')),
  claimed_at timestamptz NOT NULL DEFAULT now(),
  checkin_deadline timestamptz NOT NULL,
  collected_at timestamptz,                   -- mức đầy đã về xanh
  checkin_at timestamptz,
  checkin_photo bytea,
  walk_s int NOT NULL,                        -- thời gian đi bộ ước tính tới điểm đổ
  checkout_deadline timestamptz,
  checkout_at timestamptz,
  checkout_lat double precision,
  checkout_lng double precision,
  checkout_photo bytea,
  ended_at timestamptz,
  warning text                                -- có nội dung = 1 tick cảnh báo
);
-- Một thùng chỉ một người nhận, một người chỉ một việc đang làm
CREATE UNIQUE INDEX IF NOT EXISTS jobs_one_per_bin ON jobs (bin_id) WHERE status IN ('CLAIMED', 'CHECKED_IN');
CREATE UNIQUE INDEX IF NOT EXISTS jobs_one_per_user ON jobs (user_id) WHERE status IN ('CLAIMED', 'CHECKED_IN');
