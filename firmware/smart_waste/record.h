#pragma once
#include <stdint.h>

// Bản ghi chờ gửi lên server (tách riêng để Arduino sinh khai báo hàm đúng thứ tự)
enum Kind : uint8_t { TELEMETRY, COLLECTION };
enum Quality : uint8_t { Q_OK, Q_SUSPECT, Q_LID_OPEN };
enum CheckinState : uint8_t { CHECKIN_OFF, CHECKIN_READY, CHECKIN_BLINK };
struct Record {
  Kind kind;
  Quality quality;
  uint32_t seq, ms;
  float distance, fill;
};
