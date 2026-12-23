// Smart Waste – firmware cho ESP32 DevKit (WROOM-32), lõi Arduino ESP32 3.x/4.x.
// Thư viện cần cài: ArduinoJson (7.x). MQTT dùng thư viện esp-mqtt có sẵn trong lõi ESP32.
//
// Luồng: mỗi 10 s, nếu nắp đóng thì đo 5 lần lấy trung vị -> kiểm tra hợp lệ (OK/SUSPECT)
// -> tính mức đầy -> đưa vào hàng đợi khi đến chu kỳ, đổi >= 5% hoặc qua ngưỡng
// -> gửi MQTT QoS 1, chỉ xoá khỏi hàng đợi khi broker xác nhận (PUBACK).
// Mất Wi-Fi/broker: vẫn đo, mẫu nằm trong hàng đợi RAM và được gửi bù khi có mạng lại.

#include <WiFi.h>
#include <WebServer.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include "mqtt_client.h"
#include "record.h"

// ---------- Chân (né GPIO0, 2, 5, 12, 15, 6–11, 1, 3) ----------
constexpr int PIN_TRIG = 23;        // HC-SR04 TRIG
constexpr int PIN_ECHO = 18;        // HC-SR04 ECHO qua cầu chia áp 1,5k/2,2k (~3,0 V)
constexpr int PIN_LID = 27;         // reed switch -> GND, LOW = nắp đóng
constexpr int PIN_BUTTON = 26;      // nút "đã thu" -> GND, LOW = đang nhấn
constexpr int PIN_LED_GREEN = 25;
constexpr int PIN_LED_YELLOW = 33;
constexpr int PIN_LED_RED = 32;
constexpr int PIN_BUZZER = 19;      // còi chủ động qua 100 ohm -> GND
constexpr int PIN_BATTERY = 34;     // chia áp 2,2k/2,2k (tỉ lệ 2), chỉ dùng khi chạy pin 18650
constexpr bool HAS_BATTERY_DIVIDER = false;

// ---------- Thông số xử lý ----------
constexpr size_t QUEUE_SIZE = 200;   // khoảng 3 giờ mẫu định kỳ 60 s
constexpr uint32_t ACK_TIMEOUT_MS = 5000;
constexpr uint32_t DEBOUNCE_MS = 50;
constexpr int BUZZER_ON = HIGH;                       // module còi 3 chân kêu ở mức thấp thì đổi thành LOW
constexpr uint32_t CHECKIN_WAIT_MS = 5 * 60 * 1000;   // mất mạng, không nhận được lệnh tắt: tự về đèn mức đầy
constexpr uint32_t CHECKIN_BLINK_MS = 5000;           // nháy trước khi server chụp, khớp BLINK_MS trong backend/src/jobs.ts
constexpr uint32_t LID_BLINK_MS = 200;                // nắp mở: đèn đang hiện nhấp nháy, mỗi nhịp tắt / sáng
constexpr uint32_t LEVEL_BEEP_MS = 200;               // tiếng bíp khi đèn mức đầy đổi màu (bản Thường)
const char *AP_PASSWORD = "12345678";  // mật khẩu Wi-Fi cài đặt, nên đổi

// ---------- Cấu hình lưu trong flash ----------
struct Settings {
  String ssid, pass, host, code, mqttPass;
  uint16_t port = 1883;
  float emptyCm = 50, fullCm = 2;    // H_rỗng, H_đầy (server gửi xuống sau hiệu chuẩn)
  int warnPct = 30, fullPct = 80, periodS = 60;
  // Tham số đo, server gửi xuống từ trang Quản trị; đây chỉ là giá trị khi chưa nhận được cấu hình
  int sampleS = 10;          // đo mỗi bao nhiêu giây
  float changePct = 5;       // mức đầy đổi từ ngần này % thì gửi ngay
  float jumpPct = 30;        // nhảy từ ngần này % mà nắp không mở thì chờ xác nhận
  float confirmPct = 5;      // mẫu kế tiếp lệch dưới ngần này % thì xác nhận
  float toleranceCm = 5;     // gần hơn vạch đầy quá ngần này cm thì nghi ngờ (vật chạm/che cảm biến)
  bool levelBeep = false;    // còi bíp khi đèn đổi màu; server bật cho thùng bản Thường (bản HUST dùng còi để báo check-in)
} cfg;
Preferences prefs;
uint32_t bootId = 0;

void loadSettings() {
  prefs.begin("sw", false);
  cfg.ssid = prefs.getString("ssid", "");
  cfg.pass = prefs.getString("pass", "");
  cfg.host = prefs.getString("host", "");
  cfg.port = prefs.getUShort("port", 1883);
  cfg.code = prefs.getString("code", "");
  cfg.mqttPass = prefs.getString("mpass", "");
  cfg.emptyCm = prefs.getFloat("empty", 50);
  cfg.fullCm = prefs.getFloat("full", 2);
  cfg.warnPct = prefs.getInt("warn", 30);
  cfg.fullPct = prefs.getInt("fullp", 80);
  cfg.periodS = prefs.getInt("period", 60);
  cfg.sampleS = prefs.getInt("sample", 10);
  cfg.changePct = prefs.getFloat("chg", 5);
  cfg.jumpPct = prefs.getFloat("jump", 30);
  cfg.confirmPct = prefs.getFloat("conf", 5);
  cfg.toleranceCm = prefs.getFloat("tol", 5);
  cfg.levelBeep = prefs.getBool("lbeep", false);
  bootId = prefs.getUInt("boot", 0) + 1;  // tăng mỗi lần khởi động để server phân biệt seq
  prefs.putUInt("boot", bootId);
}

// ---------- Trang cài đặt Wi-Fi (giống bài 5 câu c) ----------
WebServer web(80);

String htmlEscape(const String &s) {
  String out;
  for (char c : s) {
    if (c == '&') out += "&amp;";
    else if (c == '<') out += "&lt;";
    else if (c == '>') out += "&gt;";
    else if (c == '"') out += "&quot;";
    else out += c;
  }
  return out;
}

void handlePortalForm() {
  String page =
    "<!DOCTYPE html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width'>"
    "<title>Smart Waste</title><style>body{font-family:sans-serif;max-width:420px;margin:24px auto;padding:0 12px}"
    "label{display:block;margin-top:12px}input{width:100%;padding:8px;box-sizing:border-box}"
    "button{margin-top:16px;padding:10px 16px}</style></head><body><h2>Cài đặt thùng rác</h2>"
    "<form method='POST' action='/save'>"
    "<label>Tên Wi-Fi (2.4 GHz)<input name='ssid' required value='" + htmlEscape(cfg.ssid) + "'></label>"
    "<label>Mật khẩu Wi-Fi<input name='pass' type='password'></label>"
    "<label>Địa chỉ IP máy chạy MQTT broker<input name='host' required value='" + htmlEscape(cfg.host) + "'></label>"
    "<label>Cổng MQTT<input name='port' type='number' value='" + String(cfg.port) + "'></label>"
    "<label>Mã thùng (cũng là tài khoản MQTT)<input name='code' required value='" + htmlEscape(cfg.code) + "'></label>"
    "<label>Mật khẩu MQTT của thùng<input name='mpass' type='password' required></label>"
    "<button type='submit'>Lưu và khởi động lại</button></form></body></html>";
  web.send(200, "text/html; charset=utf-8", page);
}

void handlePortalSave() {
  String ssid = web.arg("ssid"), host = web.arg("host"), code = web.arg("code");
  ssid.trim(); host.trim(); code.trim();
  long port = web.arg("port").toInt();
  if (ssid.isEmpty() || host.isEmpty() || code.isEmpty() || code.length() > 32 ||
      code.indexOf('/') >= 0 || code.indexOf('+') >= 0 || code.indexOf('#') >= 0) {
    web.send(400, "text/plain; charset=utf-8", "Thiếu thông tin hoặc mã thùng chứa ký tự / + #");
    return;
  }
  prefs.putString("ssid", ssid);
  prefs.putString("pass", web.arg("pass"));
  prefs.putString("host", host);
  prefs.putUShort("port", (port > 0 && port < 65536) ? port : 1883);
  prefs.putString("code", code);
  prefs.putString("mpass", web.arg("mpass"));
  web.send(200, "text/html; charset=utf-8",
           "<meta charset='utf-8'><h2>Đã lưu. Thiết bị đang khởi động lại...</h2>");
  Serial.println("Da luu cau hinh, khoi dong lai.");
  delay(1500);
  ESP.restart();
}

void runPortal() {
  String apName = "SmartWaste-" + String((uint32_t)ESP.getEfuseMac() & 0xFFFF, HEX);
  WiFi.mode(WIFI_AP);
  WiFi.softAP(apName.c_str(), AP_PASSWORD);
  web.on("/", HTTP_GET, handlePortalForm);
  web.on("/save", HTTP_POST, handlePortalSave);
  web.begin();
  Serial.printf("Che do cai dat: Wi-Fi %s, mat khau %s, mo http://%s\n",
                apName.c_str(), AP_PASSWORD, WiFi.softAPIP().toString().c_str());
  for (;;) {
    web.handleClient();
    digitalWrite(PIN_LED_YELLOW, (millis() / 500) % 2);  // vàng nhấp nháy = đang chờ cài đặt
    delay(2);
  }
}

// ---------- Đo khoảng cách ----------
float pingOnce() {
  digitalWrite(PIN_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);
  unsigned long us = pulseIn(PIN_ECHO, HIGH, 26000);  // 26 ms ~ 4,4 m
  if (us == 0) return NAN;
  float d = us * 0.0343f / 2.0f;
  return (d < 2 || d > 400) ? NAN : d;  // ngoài tầm đo HC-SR04 thì bỏ
}

// 5 lần đo, cần ít nhất 3 lần hợp lệ, trả về trung vị
float measureMedian() {
  float v[5];
  int n = 0;
  for (int i = 0; i < 5; i++) {
    float d = pingOnce();
    if (!isnan(d)) v[n++] = d;
    delay(60);  // chờ tiếng vọng cũ tắt
  }
  if (n < 3) return NAN;
  std::sort(v, v + n);
  return v[n / 2];
}

bool lidClosed() { return digitalRead(PIN_LID) == LOW; }

// ---------- Hàng đợi gửi ----------
Record queue_[QUEUE_SIZE];
size_t qHead = 0, qCount = 0;
bool inflight = false;  // bản ghi ở đầu hàng đợi đang chờ PUBACK
uint32_t nextSeq = 1;

void enqueue(Record r) {
  r.seq = nextSeq++;
  r.ms = millis();
  if (qCount == QUEUE_SIZE) {  // đầy: bỏ mẫu cũ nhất
    inflight = false;
    qHead = (qHead + 1) % QUEUE_SIZE;
    qCount--;
  }
  queue_[(qHead + qCount) % QUEUE_SIZE] = r;
  qCount++;
}

// ---------- MQTT ----------
esp_mqtt_client_handle_t mqtt = nullptr;
volatile bool mqttUp = false;
volatile int ackedMsgId = -1;
int inflightMsgId = -1;
uint32_t inflightAt = 0;
String topicBase, mqttUri, willTopic;

struct InMsg {
  char topic[96];
  char data[400];
};
QueueHandle_t inbox;

void onMqtt(void *, esp_event_base_t, int32_t eventId, void *eventData) {
  auto e = (esp_mqtt_event_handle_t)eventData;
  switch ((esp_mqtt_event_id_t)eventId) {
    case MQTT_EVENT_CONNECTED:
      mqttUp = true;
      esp_mqtt_client_subscribe(mqtt, (topicBase + "/config").c_str(), 1);
      esp_mqtt_client_subscribe(mqtt, (topicBase + "/cmd").c_str(), 1);
      esp_mqtt_client_publish(mqtt, willTopic.c_str(), "online", 0, 1, 1);
      break;
    case MQTT_EVENT_DISCONNECTED:
      mqttUp = false;
      break;
    case MQTT_EVENT_PUBLISHED:
      ackedMsgId = e->msg_id;
      break;
    case MQTT_EVENT_DATA: {
      // chỉ nhận bản tin nhỏ, gửi trọn trong một lần
      if (e->current_data_offset != 0 || e->total_data_len != e->data_len) break;
      if (e->topic_len >= (int)sizeof(InMsg::topic) || e->data_len >= (int)sizeof(InMsg::data)) break;
      InMsg m;
      memcpy(m.topic, e->topic, e->topic_len);
      m.topic[e->topic_len] = 0;
      memcpy(m.data, e->data, e->data_len);
      m.data[e->data_len] = 0;
      xQueueSend(inbox, &m, 0);
      break;
    }
    default:
      break;
  }
}

void startMqtt() {
  topicBase = "smartwaste/bins/" + cfg.code;
  willTopic = topicBase + "/status";
  mqttUri = "mqtt://" + cfg.host + ":" + String(cfg.port);
  esp_mqtt_client_config_t m = {};
  m.broker.address.uri = mqttUri.c_str();
  m.credentials.username = cfg.code.c_str();
  m.credentials.client_id = cfg.code.c_str();
  m.credentials.authentication.password = cfg.mqttPass.c_str();
  m.session.keepalive = 30;  // broker báo offline (LWT) sau khoảng 45 s mất liên lạc
  m.session.last_will.topic = willTopic.c_str();
  m.session.last_will.msg = "offline";
  m.session.last_will.msg_len = 7;
  m.session.last_will.qos = 1;
  m.session.last_will.retain = 1;
  m.network.reconnect_timeout_ms = 5000;
  mqtt = esp_mqtt_client_init(&m);
  esp_mqtt_client_register_event(mqtt, MQTT_EVENT_ANY, onMqtt, nullptr);
  esp_mqtt_client_start(mqtt);
}

String fmt(float v) { return isnan(v) ? String("null") : String(v, 1); }

String recordJson(const Record &r) {
  uint32_t age = millis() - r.ms;  // server tính measured_at = lúc nhận - age_ms
  String s = "{\"boot_id\":" + String(bootId) + ",\"seq\":" + String(r.seq) + ",\"age_ms\":" + String(age);
  if (r.kind == COLLECTION) return s + ",\"type\":\"COLLECTION\"}";
  s += ",\"distance_cm\":" + fmt(r.distance) + ",\"fill_pct\":" + fmt(r.fill);
  s += ",\"lid_open\":" + String(r.quality == Q_LID_OPEN ? "true" : "false");
  s += ",\"quality\":\"" + String(r.quality == Q_OK ? "OK" : "SUSPECT") + "\"";
  s += ",\"rssi\":" + String(WiFi.RSSI());
  float battery = HAS_BATTERY_DIVIDER ? analogReadMilliVolts(PIN_BATTERY) * 2 / 1000.0f : NAN;
  s += ",\"battery_v\":" + (isnan(battery) ? String("null") : String(battery, 2));
  return s + ",\"source\":\"REAL\"}";
}

// Gửi lần lượt từng bản ghi, chờ PUBACK rồi mới gửi bản kế tiếp
void pumpQueue() {
  if (inflight) {
    if (ackedMsgId == inflightMsgId) {
      qHead = (qHead + 1) % QUEUE_SIZE;
      qCount--;
      inflight = false;
    } else if (!mqttUp || millis() - inflightAt > ACK_TIMEOUT_MS) {
      inflight = false;  // gửi lại; server bỏ bản trùng theo (boot_id, seq)
    }
    return;
  }
  if (!mqttUp || qCount == 0) return;
  const Record &r = queue_[qHead];
  String topic = topicBase + (r.kind == COLLECTION ? "/event" : "/telemetry");
  String body = recordJson(r);
  int id = esp_mqtt_client_publish(mqtt, topic.c_str(), body.c_str(), body.length(), 1, 0);
  if (id > 0) {
    inflight = true;
    inflightMsgId = id;
    inflightAt = millis();
  }
}

void publishReply(const String &json) {
  if (mqttUp) esp_mqtt_client_publish(mqtt, (topicBase + "/reply").c_str(), json.c_str(), json.length(), 1, 0);
}

// ---------- Trạng thái đo ----------
float lastOkFill = NAN, candidateFill = NAN, lastSentFill = NAN;
bool lidOpenedSinceSample = false;
int lastSentQuality = -1;
uint32_t lastSampleAt = 0, lastSentAt = 0;
bool everSent = false;

int levelOf(float fill) {
  if (isnan(fill)) return -1;
  return fill >= cfg.fullPct ? 2 : fill >= cfg.warnPct ? 1 : 0;
}

// ---------- Check-in (phiên bản HUST) ----------
// Server báo đã ghi nhận thu rác -> còi kêu 3 tiếng, vàng + xanh sáng, chờ bấm nút -> nháy 5 giây rồi camera chụp.
CheckinState checkin = CHECKIN_OFF;
uint32_t checkinAt = 0;
int shownLevel = -1;           // màu đèn đang hiện; -1 = chưa có, nên lần sáng đầu tiên không bíp
bool levelBeeping = false;
uint32_t levelBeepAt = 0;
uint32_t lidClosedAt = 0;      // lần cuối thấy nắp đóng, để nhịp nháy đầu tiên (tắt) bắt đầu ngay khi mở

void updateLeds() {
  if (checkin != CHECKIN_OFF) {
    bool on = checkin == CHECKIN_READY || (millis() - checkinAt) / 250 % 2 == 0;
    digitalWrite(PIN_LED_GREEN, on);
    digitalWrite(PIN_LED_YELLOW, on);
    digitalWrite(PIN_LED_RED, LOW);
    return;
  }
  int level = levelOf(lastOkFill);
  if (level != shownLevel) {
    if (cfg.levelBeep && shownLevel >= 0) {
      levelBeeping = true;
      levelBeepAt = millis();
    }
    shownLevel = level;
  }
  if (lidClosed()) lidClosedAt = millis();
  else if ((millis() - lidClosedAt) / LID_BLINK_MS % 2 == 0) level = -1;
  digitalWrite(PIN_LED_GREEN, level == 0);
  digitalWrite(PIN_LED_YELLOW, level == 1);
  digitalWrite(PIN_LED_RED, level == 2);
}

void setCheckin(CheckinState state) {
  checkin = state;
  checkinAt = millis();
  updateLeds();
}

// Còi (đổi màu đèn, check-in) và hết giờ check-in
void runBuzzerAndCheckin() {
  uint32_t t = millis() - checkinAt;
  if (millis() - levelBeepAt >= LEVEL_BEEP_MS) levelBeeping = false;
  bool beep = levelBeeping || (checkin == CHECKIN_READY && t < 1500 && t % 500 < 300);
  digitalWrite(PIN_BUZZER, beep ? BUZZER_ON : !BUZZER_ON);
  if (checkin != CHECKIN_OFF && t >= (checkin == CHECKIN_READY ? CHECKIN_WAIT_MS : CHECKIN_BLINK_MS)) setCheckin(CHECKIN_OFF);
  else updateLeds();
}

void takeSample() {
  Record r{TELEMETRY, Q_OK, 0, 0, NAN, NAN};
  if (!lidClosed()) {
    r.quality = Q_LID_OPEN;  // nắp mở: không lấy mẫu mức đầy
  } else {
    float d = measureMedian();
    // Xa hơn mốc rỗng là sóng dội vòng thành thùng: vẫn là thùng rỗng, công thức bên dưới kẹp về 0%.
    if (isnan(d) || d < cfg.fullCm - cfg.toleranceCm) {
      r.quality = Q_SUSPECT;  // timeout hoặc gần cảm biến bất thường
      r.distance = d;
    } else {
      float fill = (cfg.emptyCm - d) / (cfg.emptyCm - cfg.fullCm) * 100.0f;
      fill = constrain(fill, 0.0f, 100.0f);
      r.distance = d;
      r.fill = fill;
      bool jump = !isnan(lastOkFill) && fabsf(fill - lastOkFill) >= cfg.jumpPct;
      // Nhảy đột ngột mà không ai mở nắp: chờ mẫu kế tiếp xác nhận.
      // Nắp vừa mở (đổ rác hoặc thu gom) thì chấp nhận ngay, để server nhận ra lần thu gom.
      if (jump && !lidOpenedSinceSample &&
          !(!isnan(candidateFill) && fabsf(fill - candidateFill) < cfg.confirmPct)) {
        r.quality = Q_SUSPECT;
        candidateFill = fill;
      } else {
        lastOkFill = fill;
        candidateFill = NAN;
      }
    }
    lidOpenedSinceSample = false;
  }

  bool due = !everSent || millis() - lastSentAt >= (uint32_t)cfg.periodS * 1000;
  bool qualityChanged = r.quality != lastSentQuality;
  bool fillChanged = r.quality == Q_OK &&
    (isnan(lastSentFill) || fabsf(r.fill - lastSentFill) >= cfg.changePct || levelOf(r.fill) != levelOf(lastSentFill));
  if (due || qualityChanged || fillChanged) {
    enqueue(r);
    everSent = true;
    lastSentAt = millis();
    lastSentQuality = r.quality;
    if (r.quality == Q_OK) lastSentFill = r.fill;
  }
  Serial.printf("d=%s cm fill=%s q=%d queue=%u wifi=%d mqtt=%d\n", fmt(r.distance).c_str(), fmt(r.fill).c_str(),
                r.quality, (unsigned)qCount, WiFi.status() == WL_CONNECTED, (int)mqttUp);
  updateLeds();
}

// ---------- Bản tin từ server ----------
void handleInbox() {
  InMsg m;
  while (xQueueReceive(inbox, &m, 0) == pdTRUE) {
    JsonDocument doc;
    if (deserializeJson(doc, m.data)) continue;
    String topic(m.topic);
    if (topic.endsWith("/config")) {
      float empty = doc["empty_cm"] | cfg.emptyCm, full = doc["full_cm"] | cfg.fullCm;
      int warn = doc["warn_pct"] | cfg.warnPct, fullPct = doc["full_pct"] | cfg.fullPct;
      int period = doc["period_s"] | cfg.periodS, sample = doc["sample_s"] | cfg.sampleS;
      float chg = doc["change_pct"] | cfg.changePct, jump = doc["jump_pct"] | cfg.jumpPct;
      float conf = doc["confirm_pct"] | cfg.confirmPct, tol = doc["tolerance_cm"] | cfg.toleranceCm;
      // cấu hình vô lý thì bỏ qua cả bản tin
      if (empty <= full + 2 || warn >= fullPct || period < 10 || sample < 2 || sample > period ||
          chg < 1 || jump < 5 || conf < 1 || tol < 0) continue;
      cfg.emptyCm = empty; cfg.fullCm = full; cfg.warnPct = warn; cfg.fullPct = fullPct; cfg.periodS = period;
      cfg.sampleS = sample; cfg.changePct = chg; cfg.jumpPct = jump; cfg.confirmPct = conf; cfg.toleranceCm = tol;
      cfg.levelBeep = doc["level_beep"] | cfg.levelBeep;
      prefs.putFloat("empty", empty); prefs.putFloat("full", full);
      prefs.putInt("warn", warn); prefs.putInt("fullp", fullPct); prefs.putInt("period", period);
      prefs.putInt("sample", sample); prefs.putFloat("chg", chg); prefs.putFloat("jump", jump);
      prefs.putFloat("conf", conf); prefs.putFloat("tol", tol);
      prefs.putBool("lbeep", cfg.levelBeep);
      Serial.printf("Cau hinh moi: rong=%.1f day=%.1f nguong=%d/%d chu ky=%d s do moi %d s doi %.0f%% nhay %.0f%% xac nhan %.0f%% sai so %.1f cm\n",
                    empty, full, warn, fullPct, period, sample, chg, jump, conf, tol);
      updateLeds();
    } else if (topic.endsWith("/cmd")) {
      String cmd = doc["cmd"] | "";
      if (cmd == "ping") {
        publishReply("{\"cmd\":\"ping\",\"boot_id\":" + String(bootId) + ",\"uptime_s\":" + String(millis() / 1000) +
                     ",\"rssi\":" + String(WiFi.RSSI()) + ",\"fill_pct\":" + fmt(lastOkFill) +
                     ",\"queue\":" + String(qCount) + ",\"lid_open\":" + (lidClosed() ? "false" : "true") + "}");
      } else if (cmd == "calibrate") {
        String target = doc["target"] | "";
        if (target != "empty" && target != "full") continue;
        float d = lidClosed() ? measureMedian() : NAN;
        publishReply("{\"cmd\":\"calibrate\",\"target\":\"" + target + "\",\"distance_cm\":" + fmt(d) + "}");
      } else if (cmd == "checkin") {
        setCheckin((doc["on"] | false) ? CHECKIN_READY : CHECKIN_OFF);
      }
    }
  }
}

// ---------- Nút "đã thu" ----------
bool buttonStable = HIGH, buttonLastRead = HIGH;
uint32_t buttonChangedAt = 0;

void pollButton() {
  bool now = digitalRead(PIN_BUTTON);
  if (now != buttonLastRead) {
    buttonLastRead = now;
    buttonChangedAt = millis();
  }
  if (millis() - buttonChangedAt >= DEBOUNCE_MS && now != buttonStable) {
    buttonStable = now;
    if (buttonStable == LOW) {
      enqueue(Record{COLLECTION, Q_OK, 0, 0, NAN, NAN});
      if (checkin == CHECKIN_READY) setCheckin(CHECKIN_BLINK);
      Serial.println("Nut da thu gom duoc nhan");
    }
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  pinMode(PIN_LID, INPUT_PULLUP);
  pinMode(PIN_BUTTON, INPUT_PULLUP);
  pinMode(PIN_LED_GREEN, OUTPUT);
  pinMode(PIN_LED_YELLOW, OUTPUT);
  pinMode(PIN_LED_RED, OUTPUT);
  digitalWrite(PIN_BUZZER, !BUZZER_ON);  // đặt mức trước khi bật ngõ ra để còi không kêu lúc khởi động
  pinMode(PIN_BUZZER, OUTPUT);
  delay(50);
  loadSettings();

  // Chưa cài đặt, hoặc giữ nút "đã thu" khi cắm điện -> mở trang cài đặt
  if (cfg.ssid.isEmpty() || cfg.code.isEmpty() || digitalRead(PIN_BUTTON) == LOW) runPortal();

  Serial.printf("Thung %s, boot_id %u, ket noi Wi-Fi %s\n", cfg.code.c_str(), bootId, cfg.ssid.c_str());
  inbox = xQueueCreate(4, sizeof(InMsg));
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(cfg.ssid.c_str(), cfg.pass.c_str());  // không chờ: mất Wi-Fi vẫn đo
  startMqtt();
}

void loop() {
  if (!lidClosed()) lidOpenedSinceSample = true;
  pollButton();
  handleInbox();
  runBuzzerAndCheckin();
  if (lastSampleAt == 0 || millis() - lastSampleAt >= (uint32_t)cfg.sampleS * 1000) {
    lastSampleAt = millis();
    takeSample();
  }
  pumpQueue();
  delay(5);
}
