#include "iot_provision.h"

#include <ArduinoJson.h>

#include "iot_topics.h"

bool iot_parse_provision(const char* line, size_t length, IotProvision& out, const char** error) {
  static const char* kNone = "";
  const char* dummy = kNone;
  const char*& err = error ? *error : dummy;
  err = kNone;

  JsonDocument doc;
  if (deserializeJson(doc, line, length)) { err = "not valid JSON"; return false; }
  JsonObjectConst p = doc["provision"].as<JsonObjectConst>();
  if (p.isNull()) { err = "missing \"provision\" object"; return false; }

  IotProvision next;
  next.ssid = p["ssid"] | "";
  next.wifiPassword = p["password"] | "";
  next.host = p["host"] | "";
  next.deviceId = p["deviceId"] | "";
  next.token = p["token"] | "";
  const long port = p["port"] | 1883L;

  // WiFi 名稱最長 32 個位元組，密碼最長 63（WPA2 的規定）；空密碼代表開放網路。
  if (next.ssid.empty() || next.ssid.size() > 32) { err = "ssid must be 1-32 bytes"; return false; }
  if (next.wifiPassword.size() > 63) { err = "password must be at most 63 bytes"; return false; }
  if (next.host.empty() || next.host.size() > 128) { err = "host must be 1-128 characters"; return false; }
  for (char c : next.host) {
    const bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '-' || c == ':';
    if (!ok) { err = "host has invalid characters"; return false; }
  }
  if (port < 1 || port > 65535) { err = "port must be 1-65535"; return false; }
  if (!iot_is_valid_id(next.deviceId.c_str())) { err = "deviceId is invalid"; return false; }
  if (next.token.size() < 16 || next.token.size() > 128) { err = "token must be 16-128 characters"; return false; }

  next.port = static_cast<uint16_t>(port);
  out = next;
  return true;
}

bool IotLineReader::feed(char c, std::string& line) {
  if (c == '\r') return false;
  if (c == '\n') {
    const bool usable = !overflow_ && !buffer_.empty();
    if (usable) line = buffer_;
    buffer_.clear();
    overflow_ = false;
    return usable;
  }
  if (overflow_) return false;
  if (buffer_.size() >= maxLength_) {
    overflow_ = true;
    buffer_.clear();
    return false;
  }
  buffer_.push_back(c);
  return false;
}
