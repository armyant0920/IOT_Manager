// 開通資料：板子要連哪個 WiFi、哪台伺服器、自己是哪台裝置。
// 由序列埠送進來的一行 JSON 設定（M5 的網頁燒錄頁會用 USB 送出這一行）。
#pragma once

#include <stddef.h>
#include <stdint.h>
#include <string>

struct IotProvision {
  std::string ssid;
  std::string wifiPassword;
  std::string host;
  uint16_t port = 1883;
  std::string deviceId;
  std::string token;
};

// 解析一行開通指令，格式：
//   {"provision":{"ssid":"...","password":"...","host":"192.168.1.10","port":1883,"deviceId":"dev-...","token":"..."}}
// 合格回傳 true 並填入 out；不合格回傳 false，error 為給人看的原因（英文，印在序列埠）。
bool iot_parse_provision(const char* line, size_t length, IotProvision& out, const char** error);

// 把一行序列埠輸入累積起來；收到換行時回傳 true 並把整行放進 line。
// 超過 maxLength 的行會被丟棄（避免亂碼塞爆記憶體）。
class IotLineReader {
 public:
  explicit IotLineReader(size_t maxLength = 1024) : maxLength_(maxLength) {}
  bool feed(char c, std::string& line);

 private:
  std::string buffer_;
  size_t maxLength_;
  bool overflow_ = false;
};
