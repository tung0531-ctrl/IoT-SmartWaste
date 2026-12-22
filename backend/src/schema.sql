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
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9_-]{1,32}$'),
  name text NOT NULL,
  lat double precision,
  lng double precision,
  height_cm real NOT NULL DEFAULT 50,       -- H_rỗng: cảm biến -> đáy thùng
  full_dist_cm real NOT NULL DEFAULT 10,    -- H_đầy: cảm biến -> vạch đầy
  warn_pct int NOT NULL DEFAULT 70,
  full_pct int NOT NULL DEFAULT 85,
  period_s int NOT NULL DEFAULT 60,
  source text NOT NULL DEFAULT 'REAL' CHECK (source IN ('REAL', 'SIMULATED')),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'HIDDEN')),
  image_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (height_cm > full_dist_cm + 2),
  CHECK (warn_pct < full_pct)
);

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
  type text NOT NULL CHECK (type IN ('WARN', 'FULL', 'OFFLINE', 'SENSOR_FAULT')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by int REFERENCES users(id)
);
-- Mỗi thùng chỉ có một cảnh báo đang mở cho mỗi loại
CREATE UNIQUE INDEX IF NOT EXISTS alerts_one_open ON alerts (bin_id, type) WHERE resolved_at IS NULL;
