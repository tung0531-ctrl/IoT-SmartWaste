"""Mô phỏng nhiều thùng rác gửi dữ liệu cùng định dạng với ESP32 (MQTT QoS 1, LWT, boot_id/seq).

Mỗi thùng là một client MQTT riêng, tài khoản MQTT = mã thùng (giống thùng thật).
Ví dụ:
    py simulator.py --host 127.0.0.1 --bins SIM-01,SIM-02,SIM-03 --password matkhau --speed 30
    py simulator.py ... --offline SIM-02 --offline-after 120   # SIM-02 im lặng sau 2 phút (thử LWT/offline)
    py simulator.py ... --fault SIM-03                         # SIM-03 báo mẫu nghi ngờ (thử cảnh báo cảm biến)
"""
import argparse
import json
import random
import time

import paho.mqtt.client as mqtt

SAMPLE_S = 10          # đo mỗi 10 s như ESP32
CHANGE_PCT = 5         # gửi ngay khi mức đầy đổi từ 5%


def hour_factor(hour):
    """Rác nhiều hơn vào giờ ăn trưa và chiều tối."""
    if 11 <= hour < 14 or 17 <= hour < 20:
        return 2.0
    if 0 <= hour < 6:
        return 0.2
    return 1.0


class SimBin:
    def __init__(self, code, args):
        self.code = code
        self.args = args
        self.rate = random.uniform(*args.rate)  # %/giờ ở điều kiện thường
        self.fill = random.uniform(5, 60)
        self.boot_id = int(time.time())
        self.seq = 0
        self.cfg = {"empty_cm": 50.0, "full_cm": 10.0, "warn_pct": 70, "full_pct": 85, "period_s": 60}
        self.last_sent_fill = None
        self.last_sent_quality = None
        self.last_sent_at = 0.0
        self.lid_open_until = 0.0
        self.silent = False
        base = f"smartwaste/bins/{code}"
        self.topic = base

        self.client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=code)
        self.client.username_pw_set(code, args.password)
        self.client.will_set(f"{base}/status", "offline", qos=1, retain=True)
        self.client.on_connect = self.on_connect
        self.client.on_message = self.on_message
        self.client.connect_async(args.host, args.port, keepalive=30)
        self.client.loop_start()

    def on_connect(self, client, _userdata, _flags, reason_code, _props):
        if reason_code.is_failure:
            print(f"{self.code}: broker từ chối kết nối ({reason_code}) – kiểm tra tài khoản MQTT")
            return
        client.subscribe([(f"{self.topic}/config", 1), (f"{self.topic}/cmd", 1)])
        client.publish(f"{self.topic}/status", "online", qos=1, retain=True)
        print(f"{self.code}: đã kết nối, tốc độ cơ bản {self.rate:.1f} %/giờ")

    def on_message(self, _client, _userdata, msg):
        try:
            data = json.loads(msg.payload)
        except ValueError:
            return
        if msg.topic.endswith("/config"):
            self.cfg.update({k: data[k] for k in self.cfg if k in data})
        elif data.get("cmd") == "collected":  # nhân viên bấm "Đã thu" trên web
            self.empty()
        elif data.get("cmd") == "ping":
            self.client.publish(f"{self.topic}/reply", json.dumps(
                {"cmd": "ping", "boot_id": self.boot_id, "fill_pct": round(self.fill, 1), "simulated": True}), qos=1)

    def empty(self):
        self.fill = random.uniform(0, 4)
        self.lid_open_until = time.time() + 1  # nắp vừa mở để đổ rác

    def level(self, fill):
        if fill is None:
            return -1
        return 2 if fill >= self.cfg["full_pct"] else 1 if fill >= self.cfg["warn_pct"] else 0

    def publish(self, payload):
        self.seq += 1
        payload.update({"boot_id": self.boot_id, "seq": self.seq, "age_ms": 0, "source": "SIMULATED"})
        self.client.publish(f"{self.topic}/telemetry", json.dumps(payload), qos=1)

    def step(self, now):
        if self.silent:
            return
        if self.args.offline == self.code and now - START >= self.args.offline_after:
            # Dừng vòng mạng mà không ngắt kết nối: broker hết keepalive sẽ phát LWT "offline"
            self.client.loop_stop()
            self.silent = True
            print(f"{self.code}: ngừng liên lạc để thử phát hiện offline")
            return

        dt_h = SAMPLE_S / 3600
        self.fill = min(100.0, self.fill + self.rate * hour_factor(time.localtime(now).tm_hour) * self.args.speed * dt_h)
        # Thùng đầy lâu thì tự có người đổ (khi không ai bấm trên web)
        if self.fill >= 98 and random.random() < 0.05 * self.args.speed / 10:
            self.empty()

        lid_open = now < self.lid_open_until or random.random() < 0.01
        span = self.cfg["empty_cm"] - self.cfg["full_cm"]
        if lid_open:
            payload, quality = {"distance_cm": None, "fill_pct": None, "lid_open": True, "quality": "SUSPECT"}, "LID"
        elif self.args.fault == self.code:
            payload, quality = {"distance_cm": None, "fill_pct": None, "lid_open": False, "quality": "SUSPECT"}, "SUSPECT"
        else:
            fill = max(0.0, min(100.0, self.fill + random.uniform(-1, 1)))  # nhiễu đo ±1%
            payload = {"distance_cm": round(self.cfg["empty_cm"] - fill / 100 * span, 1), "fill_pct": round(fill, 1),
                       "lid_open": False, "quality": "OK"}
            quality = "OK"
        payload.update({"rssi": random.randint(-75, -50), "battery_v": None})

        fill = payload["fill_pct"]
        due = now - self.last_sent_at >= self.cfg["period_s"]
        changed = quality == "OK" and (self.last_sent_fill is None or abs(fill - self.last_sent_fill) >= CHANGE_PCT
                                       or self.level(fill) != self.level(self.last_sent_fill))
        if due or changed or quality != self.last_sent_quality:
            self.publish(payload)
            self.last_sent_at = now
            self.last_sent_quality = quality
            if quality == "OK":
                self.last_sent_fill = fill
            print(f"{self.code}: {'nắp mở' if lid_open else quality} {'' if fill is None else f'{fill:.1f}%'}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=1883)
    parser.add_argument("--bins", default="SIM-01,SIM-02,SIM-03", help="mã các thùng mô phỏng, cách nhau bởi dấu phẩy")
    parser.add_argument("--password", required=True, help="mật khẩu MQTT chung của các thùng mô phỏng")
    parser.add_argument("--speed", type=float, default=1.0, help="tăng tốc độ đầy (vd 30 = đầy nhanh gấp 30 lần)")
    parser.add_argument("--rate", type=float, nargs=2, default=(3.0, 12.0), metavar=("MIN", "MAX"),
                        help="khoảng tốc độ đầy cơ bản %%/giờ (mặc định 3 12)")
    parser.add_argument("--offline", help="mã thùng sẽ ngừng liên lạc")
    parser.add_argument("--offline-after", type=float, default=60, help="số giây trước khi thùng --offline im lặng")
    parser.add_argument("--fault", help="mã thùng luôn báo mẫu SUSPECT (cảm biến lỗi)")
    args = parser.parse_args()

    bins = [SimBin(code.strip(), args) for code in args.bins.split(",") if code.strip()]
    try:
        while True:
            now = time.time()
            for b in bins:
                b.step(now)
            time.sleep(SAMPLE_S)
    except KeyboardInterrupt:
        for b in bins:
            if not b.silent:
                b.client.publish(f"{b.topic}/status", "offline", qos=1, retain=True).wait_for_publish(2)
                b.client.disconnect()
                b.client.loop_stop()


START = time.time()

if __name__ == "__main__":
    main()
