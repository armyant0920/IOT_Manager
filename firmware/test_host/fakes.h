// 測試用的假硬體、假連線、假儲存，以及極簡的斷言工具。
#pragma once

#include <stdio.h>
#include <map>
#include <string>
#include <vector>

#include "iot_hal.h"

static int g_failures = 0;

#define CHECK(cond)                                          \
  do {                                                       \
    if (!(cond)) {                                           \
      printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); \
      ++g_failures;                                          \
    }                                                        \
  } while (0)

#define CHECK_EQ_STR(actual, expected)                                                              \
  do {                                                                                              \
    const std::string a_ = (actual);                                                                \
    const std::string e_ = (expected);                                                              \
    if (a_ != e_) {                                                                                 \
      printf("FAIL %s:%d:\n  actual:   %s\n  expected: %s\n", __FILE__, __LINE__, a_.c_str(), e_.c_str()); \
      ++g_failures;                                                                                 \
    }                                                                                               \
  } while (0)

class FakeHal : public IotHal {
 public:
  enum class Mode { Unset, Output, Input, InputPullup };
  std::map<int, Mode> modes;
  std::map<int, bool> outputs;        // 最後寫入的電位
  std::map<int, bool> inputs;         // 外界加在腳上的電位（沒設定時：上拉為高、否則為低）
  std::map<int, int> analog;          // 外界的類比值
  std::map<int, int> tones;           // 正在發出的頻率；沒有則不在表內
  std::vector<std::string> log;       // 依序記錄對硬體的操作
  float temperature = 25, humidity = 60;
  bool dhtFails = false;
  int dhtReads = 0;

  void pinOutput(int pin) override { modes[pin] = Mode::Output; log.push_back("output " + std::to_string(pin)); }
  void pinInput(int pin, bool pullup) override { modes[pin] = pullup ? Mode::InputPullup : Mode::Input; }
  void writeDigital(int pin, bool high) override {
    outputs[pin] = high;
    log.push_back("write " + std::to_string(pin) + (high ? " HIGH" : " LOW"));
  }
  bool readDigital(int pin) override {
    auto it = inputs.find(pin);
    if (it != inputs.end()) return it->second;
    return modes[pin] == Mode::InputPullup;
  }
  int readAnalog(int pin) override {
    auto it = analog.find(pin);
    return it == analog.end() ? 2048 : it->second;
  }
  void toneStart(int pin, int hz) override { tones[pin] = hz; }
  void toneStop(int pin) override { tones.erase(pin); }
  bool readDht22(int, float& t, float& h) override {
    ++dhtReads;
    if (dhtFails) return false;
    t = temperature;
    h = humidity;
    return true;
  }
};

struct Published {
  std::string topic;
  std::string payload;
  bool retain;
};

class FakeTransport : public IotTransport {
 public:
  std::vector<Published> sent;
  bool publish(const char* topic, const char* payload, bool retain) override {
    sent.push_back({topic, payload, retain});
    return true;
  }
  // 某主題最後一次發布的內容；沒有則回傳空字串。
  std::string last(const std::string& topic) const {
    for (auto it = sent.rbegin(); it != sent.rend(); ++it) {
      if (it->topic == topic) return it->payload;
    }
    return "";
  }
  size_t count(const std::string& topic) const {
    size_t n = 0;
    for (const auto& p : sent) n += p.topic == topic ? 1 : 0;
    return n;
  }
};

class FakeStorage : public IotStorage {
 public:
  std::string stored;
  int saves = 0;
  bool loadConfig(std::string& out) override {
    out = stored;
    return !stored.empty();
  }
  bool saveConfig(const std::string& json) override {
    stored = json;
    ++saves;
    return true;
  }
};

static int finish(const char* name) {
  if (g_failures > 0) {
    printf("%s：%d 項檢查失敗\n", name, g_failures);
    return 1;
  }
  printf("%s：全部通過\n", name);
  return 0;
}
