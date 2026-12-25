// 無線更新（OTA）請求的解析與把關。實際下載與寫入在 firmware/src/main.cpp。
#pragma once

#include <stddef.h>
#include <stdint.h>
#include <string>

struct IotOtaRequest {
  std::string url;
  std::string sha256;   // 64 個小寫十六進位字元
  std::string version;
};

// 解析平台送來的更新指令（合約 messages.json 的 ota）。
// 只接受「從開通時設定的那台伺服器、以 http 下載」的韌體：就算有人能對這塊板子發訊息，
// 也無法叫它去別的地方抓韌體。版本與目前相同時視為不需要更新。
// 合格回傳 true；否則回傳 false，error 為原因（英文，印在序列埠）。
bool iot_parse_ota(const char* json, size_t length, const char* allowedHost, const char* currentVersion,
                   IotOtaRequest& out, const char** error);

// 位元組 → 小寫十六進位字串。
std::string iot_hex(const uint8_t* data, size_t length);
