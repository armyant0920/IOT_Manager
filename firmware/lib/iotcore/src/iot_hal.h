// 韌體核心與硬體之間的介面。真正的實作在 firmware/src（Arduino），
// 測試用的假實作在 firmware/test_host。核心邏輯只透過這些介面碰外界。
#pragma once

#include <stdint.h>
#include <string>

class IotHal {
 public:
  virtual ~IotHal() {}
  virtual void pinOutput(int pin) = 0;
  virtual void pinInput(int pin, bool pullup) = 0;
  virtual void writeDigital(int pin, bool high) = 0;
  virtual bool readDigital(int pin) = 0;
  // 0..4095。
  virtual int readAnalog(int pin) = 0;
  virtual void toneStart(int pin, int frequencyHz) = 0;
  virtual void toneStop(int pin) = 0;
  // 讀取 DHT22；失敗回傳 false。
  virtual bool readDht22(int pin, float& temperatureC, float& humidityPct) = 0;
};

class IotTransport {
 public:
  virtual ~IotTransport() {}
  virtual bool publish(const char* topic, const char* payload, bool retain) = 0;
};

class IotStorage {
 public:
  virtual ~IotStorage() {}
  virtual bool loadConfig(std::string& out) = 0;
  virtual bool saveConfig(const std::string& json) = 0;
};
