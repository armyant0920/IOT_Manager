#include "iot_topics.h"

#include <stdio.h>
#include <string.h>

bool iot_is_valid_id(const char* id) {
  if (id == nullptr) return false;
  size_t n = 0;
  for (const char* p = id; *p != '\0'; ++p, ++n) {
    const char c = *p;
    const bool ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
                    (c >= '0' && c <= '9') || c == '_' || c == '-';
    if (!ok || n >= IOT_ID_MAX_LEN) return false;
  }
  return n >= 1;
}

static int count_placeholders(const char* fmt) {
  int n = 0;
  for (const char* p = strstr(fmt, "%s"); p != nullptr; p = strstr(p + 2, "%s")) ++n;
  return n;
}

bool iot_build_topic(char* buf, size_t bufLen, const char* fmt, const char* deviceId,
                     const char* componentId) {
  if (buf == nullptr || bufLen == 0) return false;
  buf[0] = '\0';
  if (fmt == nullptr || !iot_is_valid_id(deviceId)) return false;

  const int needed = count_placeholders(fmt);
  int written = -1;
  if (needed == 1 && componentId == nullptr) {
    written = snprintf(buf, bufLen, fmt, deviceId);
  } else if (needed == 2 && iot_is_valid_id(componentId)) {
    written = snprintf(buf, bufLen, fmt, deviceId, componentId);
  }
  if (written < 0 || static_cast<size_t>(written) >= bufLen) {
    buf[0] = '\0';
    return false;
  }
  return true;
}
