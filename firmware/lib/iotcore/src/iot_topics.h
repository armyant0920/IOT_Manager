// 與硬體無關的主題處理邏輯，可在電腦上用 g++ 直接測試（見 firmware/test_host）。
#pragma once

#include <stddef.h>

// deviceId、componentId 各最多 32 字元，加上最長的樣板與結尾 '\0'。
#define IOT_ID_MAX_LEN 32
#define IOT_TOPIC_MAX_LEN 96

// id 只能是 [A-Za-z0-9_-]，長度 1..IOT_ID_MAX_LEN。
bool iot_is_valid_id(const char* id);

// 依樣板（contract_topics.h 的 IOT_TOPIC_FMT_*）組出主題。
// 樣板需要幾個 %s 就必須給幾個 id；id 不合法、數量不符或緩衝區不足時回傳 false，
// 且 buf 會被設為空字串。
bool iot_build_topic(char* buf, size_t bufLen, const char* fmt, const char* deviceId,
                     const char* componentId = nullptr);
