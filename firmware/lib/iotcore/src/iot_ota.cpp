#include "iot_ota.h"

#include <string.h>

#include <ArduinoJson.h>

bool iot_parse_ota(const char* json, size_t length, const char* allowedHost, const char* currentVersion,
                   IotOtaRequest& out, const char** error) {
  static const char* kNone = "";
  const char* dummy = kNone;
  const char*& err = error ? *error : dummy;
  err = kNone;

  JsonDocument doc;
  if (json == nullptr || deserializeJson(doc, json, length)) { err = "not valid JSON"; return false; }
  IotOtaRequest next;
  next.url = doc["url"] | "";
  next.sha256 = doc["sha256"] | "";
  next.version = doc["version"] | "";

  if (next.version.empty() || next.version.size() > 32) { err = "version must be 1-32 characters"; return false; }
  if (next.sha256.size() != 64) { err = "sha256 must be 64 hex characters"; return false; }
  for (char c : next.sha256) {
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) { err = "sha256 must be lowercase hex"; return false; }
  }
  if (next.url.size() > 512) { err = "url too long"; return false; }

  // 網址必須是 http://<開通時的伺服器>[:埠]/路徑。
  const char* scheme = "http://";
  const size_t schemeLen = strlen(scheme);
  if (next.url.compare(0, schemeLen, scheme) != 0) { err = "url must start with http://"; return false; }
  const size_t hostEnd = next.url.find_first_of(":/", schemeLen);
  if (hostEnd == std::string::npos) { err = "url has no path"; return false; }
  const std::string host = next.url.substr(schemeLen, hostEnd - schemeLen);
  if (allowedHost == nullptr || host.empty() || host != allowedHost) { err = "url host is not the provisioned server"; return false; }
  const size_t pathStart = next.url.find('/', hostEnd);
  if (pathStart == std::string::npos) { err = "url has no path"; return false; }
  for (size_t i = hostEnd; i < pathStart; ++i) {
    const char c = next.url[i];
    // 主機與路徑之間只能是「:數字」。擋掉 http://host:@evil/ 這類寫法。
    if (!(c == ':' && i == hostEnd) && !(c >= '0' && c <= '9')) { err = "url port is invalid"; return false; }
  }
  if (pathStart == hostEnd + 1) { err = "url port is invalid"; return false; }

  if (currentVersion != nullptr && next.version == currentVersion) { err = "already on this version"; return false; }
  out = next;
  return true;
}

std::string iot_hex(const uint8_t* data, size_t length) {
  static const char* digits = "0123456789abcdef";
  std::string out;
  out.reserve(length * 2);
  for (size_t i = 0; i < length; ++i) {
    out.push_back(digits[data[i] >> 4]);
    out.push_back(digits[data[i] & 0x0f]);
  }
  return out;
}
