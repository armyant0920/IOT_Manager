// 通用韌體的核心：照合約收設定與指令、回報狀態與事件。
// 行為必須與 packages/core 的 VirtualDevice 一致，兩者以 contract/scenarios.json 共同驗證。
#pragma once

#include <stddef.h>
#include <stdint.h>
#include <string>
#include <vector>

#include "iot_hal.h"

#define IOT_MAX_COMPONENTS 32
#define IOT_FIRMWARE_VERSION "0.1.0"

class IotDevice {
 public:
  IotDevice(IotHal& hal, IotTransport& transport, IotStorage& storage);

  // 開機時呼叫一次：記住身分，並套用上次存下來的設定（板子斷網也能照舊運作）。
  void begin(const char* deviceId, const char* chip, const char* mac, uint32_t nowMs);

  // 每次連上 MQTT 後呼叫：發布上線、報到與所有元件目前的狀態。
  void onConnected(uint32_t nowMs);

  // 收到訂閱的訊息時呼叫。
  void handleMessage(const char* topic, const char* payload, size_t length, uint32_t nowMs);

  // 主迴圈中持續呼叫：讀取輸入、處理計時。
  void loop(uint32_t nowMs);

  // 連上後要訂閱的主題。
  std::string configTopic() const;
  std::string commandFilter() const;
  std::string statusTopic() const;
  std::string otaTopic() const;

  int configVersion() const { return configVersion_; }
  size_t componentCount() const { return components_.size(); }
  const std::string& deviceId() const { return deviceId_; }

 private:
  enum class Type { Relay, Switch, Dht22, Analog, Buzzer };

  struct Component {
    std::string id;
    Type type;
    int pin;
    // 選項
    bool activeLow = true;      // relay
    bool pullup = true;         // switch
    bool inverted = true;       // switch
    uint32_t debounceMs = 50;   // switch
    uint32_t intervalMs = 60000;  // dht22, analog
    bool activeBuzzer = false;  // buzzer
    // 狀態
    bool on = false;            // relay, switch, buzzer
    bool hasReading = false;    // dht22, analog
    float temperature = 0;
    float humidity = 0;
    int raw = 0;
    // 計時
    uint32_t lastReadMs = 0;
    bool candidate = false;       // switch：防彈跳中的候選值
    bool candidateActive = false;
    uint32_t candidateSinceMs = 0;
    bool beeping = false;
    uint32_t beepEndMs = 0;
  };

  bool applyConfig(const char* json, size_t length, uint32_t nowMs, bool persist);
  void startComponent(Component& c, uint32_t nowMs);
  void stopComponent(Component& c);
  void handleCommand(const std::string& componentId, const char* payload, size_t length, uint32_t nowMs);
  void writeRelay(const Component& c);
  void setBuzzer(Component& c, bool on, int frequencyHz);
  bool readSwitch(const Component& c);
  bool readSensor(Component& c, uint32_t nowMs);
  void publishState(const Component& c);
  void publishEvent(const Component& c, const char* name);
  void publishHello();
  Component* find(const std::string& id);

  IotHal& hal_;
  IotTransport& transport_;
  IotStorage& storage_;
  std::string deviceId_;
  std::string chip_;
  std::string mac_;
  std::vector<Component> components_;
  int configVersion_ = 0;
  bool connected_ = false;
};
