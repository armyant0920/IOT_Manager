#include "iot_device.h"

#include <math.h>
#include <string.h>

#include <ArduinoJson.h>

#include "contract_topics.h"
#include "iot_topics.h"

namespace {

const char* const SUPPORTED_TYPES[] = {"relay", "switch", "dht22", "analog", "buzzer"};
const int DEFAULT_BUZZER_HZ = 2000;

std::string topicOf(const char* fmt, const std::string& deviceId, const char* componentId = nullptr) {
  char buf[IOT_TOPIC_MAX_LEN];
  return iot_build_topic(buf, sizeof(buf), fmt, deviceId.c_str(), componentId) ? std::string(buf) : std::string();
}

// 「選項不存在就用預設值；存在但型別不對就整份設定不收」。
bool optBool(JsonObjectConst options, const char* key, bool fallback, bool& ok) {
  JsonVariantConst v = options[key];
  if (v.isNull()) return fallback;
  if (!v.is<bool>()) { ok = false; return fallback; }
  return v.as<bool>();
}

long optInt(JsonObjectConst options, const char* key, long fallback, long min, long max, bool& ok) {
  JsonVariantConst v = options[key];
  if (v.isNull()) return fallback;
  if (!v.is<long>()) { ok = false; return fallback; }
  long value = v.as<long>();
  if (value < min || value > max) { ok = false; return fallback; }
  return value;
}

double round1(double v) { return round(v * 10.0) / 10.0; }

}  // namespace

IotDevice::IotDevice(IotHal& hal, IotTransport& transport, IotStorage& storage)
    : hal_(hal), transport_(transport), storage_(storage) {}

void IotDevice::begin(const char* deviceId, const char* chip, const char* mac, uint32_t nowMs) {
  deviceId_ = deviceId ? deviceId : "";
  chip_ = chip ? chip : "";
  mac_ = mac ? mac : "";
  std::string stored;
  if (storage_.loadConfig(stored) && !stored.empty()) {
    applyConfig(stored.c_str(), stored.size(), nowMs, false);
  }
}

std::string IotDevice::configTopic() const { return topicOf(IOT_TOPIC_FMT_CONFIG, deviceId_); }
std::string IotDevice::statusTopic() const { return topicOf(IOT_TOPIC_FMT_STATUS, deviceId_); }
std::string IotDevice::otaTopic() const { return topicOf(IOT_TOPIC_FMT_OTA, deviceId_); }
std::string IotDevice::commandFilter() const {
  // 合約允許元件那一層用 +。
  std::string t = configTopic();
  return t.empty() ? t : t.substr(0, t.size() - strlen("config")) + "cmd/+";
}

void IotDevice::onConnected(uint32_t nowMs) {
  (void)nowMs;
  connected_ = true;
  transport_.publish(statusTopic().c_str(), "online", true);
  publishHello();
  for (const Component& c : components_) publishState(c);
}

void IotDevice::publishHello() {
  JsonDocument doc;
  doc["contractVersion"] = IOT_CONTRACT_VERSION;
  doc["firmware"] = IOT_FIRMWARE_VERSION;
  doc["chip"] = chip_;
  if (!mac_.empty()) doc["mac"] = mac_;
  JsonArray types = doc["components"].to<JsonArray>();
  for (const char* t : SUPPORTED_TYPES) types.add(t);
  doc["configVersion"] = configVersion_;
  std::string out;
  serializeJson(doc, out);
  transport_.publish(topicOf(IOT_TOPIC_FMT_HELLO, deviceId_).c_str(), out.c_str(), false);
}

IotDevice::Component* IotDevice::find(const std::string& id) {
  for (Component& c : components_) {
    if (c.id == id) return &c;
  }
  return nullptr;
}

void IotDevice::handleMessage(const char* topic, const char* payload, size_t length, uint32_t nowMs) {
  if (topic == nullptr || payload == nullptr) return;
  if (configTopic() == topic) {
    applyConfig(payload, length, nowMs, true);
    return;
  }
  // iot/<id>/cmd/<componentId>
  const std::string prefix = topicOf(IOT_TOPIC_FMT_CONFIG, deviceId_);
  if (prefix.empty()) return;
  const std::string cmdPrefix = prefix.substr(0, prefix.size() - strlen("config")) + "cmd/";
  if (strncmp(topic, cmdPrefix.c_str(), cmdPrefix.size()) != 0) return;
  const char* componentId = topic + cmdPrefix.size();
  if (!iot_is_valid_id(componentId)) return;
  handleCommand(componentId, payload, length, nowMs);
}

bool IotDevice::applyConfig(const char* json, size_t length, uint32_t nowMs, bool persist) {
  JsonDocument doc;
  if (deserializeJson(doc, json, length)) return false;
  if (!doc["version"].is<int>() || !doc["components"].is<JsonArrayConst>()) return false;
  const int version = doc["version"].as<int>();
  if (version < 0) return false;
  // 同一版重複送達（例如重新連線時的保留訊息）不重新套用，避免繼電器被重設。
  // 版本變小也要套用：平台資料重建後版本會從頭算。
  if (persist && version == configVersion_ && configVersion_ != 0) return false;

  JsonArrayConst list = doc["components"].as<JsonArrayConst>();
  if (list.size() > IOT_MAX_COMPONENTS) return false;

  // 先完整解析並驗證；有任何一項不對就整份不收，維持現狀。
  std::vector<Component> next;
  for (JsonObjectConst item : list) {
    Component c;
    const char* id = item["id"] | "";
    const char* type = item["type"] | "";
    if (!iot_is_valid_id(id)) return false;
    c.id = id;
    for (const Component& other : next) {
      if (other.id == c.id) return false;
    }
    JsonObjectConst options = item["options"].as<JsonObjectConst>();
    JsonObjectConst pins = item["pins"].as<JsonObjectConst>();
    const char* role = "signal";
    bool ok = true;
    if (strcmp(type, "relay") == 0) {
      c.type = Type::Relay;
      c.activeLow = optBool(options, "activeLow", true, ok);
    } else if (strcmp(type, "switch") == 0) {
      c.type = Type::Switch;
      c.pullup = optBool(options, "pullup", true, ok);
      c.inverted = optBool(options, "inverted", true, ok);
      c.debounceMs = static_cast<uint32_t>(optInt(options, "debounceMs", 50, 0, 2000, ok));
    } else if (strcmp(type, "dht22") == 0) {
      c.type = Type::Dht22;
      role = "data";
      c.intervalMs = static_cast<uint32_t>(optInt(options, "intervalSec", 60, 2, 86400, ok)) * 1000u;
    } else if (strcmp(type, "analog") == 0) {
      c.type = Type::Analog;
      c.intervalMs = static_cast<uint32_t>(optInt(options, "intervalSec", 30, 1, 86400, ok)) * 1000u;
    } else if (strcmp(type, "buzzer") == 0) {
      c.type = Type::Buzzer;
      c.activeBuzzer = optBool(options, "active", false, ok);
    } else {
      return false;
    }
    if (!ok) return false;
    if (!pins[role].is<int>()) return false;
    c.pin = pins[role].as<int>();
    if (c.pin < 0 || c.pin > 99) return false;
    for (const Component& other : next) {
      if (other.pin == c.pin) return false;
    }
    next.push_back(c);
  }

  // 繼電器：同一個代號、同一種類型時維持原本的開關狀態，換設定不會讓燈閃一下。
  for (Component& c : next) {
    const Component* previous = find(c.id);
    if (previous && previous->type == c.type && c.type == Type::Relay) c.on = previous->on;
  }

  for (Component& c : components_) stopComponent(c);
  components_ = next;
  configVersion_ = version;
  for (Component& c : components_) startComponent(c, nowMs);

  if (persist) storage_.saveConfig(std::string(json, length));
  if (connected_) {
    for (const Component& c : components_) publishState(c);
  }
  return true;
}

void IotDevice::stopComponent(Component& c) {
  if (c.type == Type::Buzzer && c.beeping) setBuzzer(c, false, 0);
}

void IotDevice::startComponent(Component& c, uint32_t nowMs) {
  switch (c.type) {
    case Type::Relay:
      // 先寫入電位再設成輸出，避免設成輸出的瞬間繼電器誤動作。
      writeRelay(c);
      hal_.pinOutput(c.pin);
      writeRelay(c);
      break;
    case Type::Buzzer:
      hal_.pinOutput(c.pin);
      hal_.writeDigital(c.pin, false);
      c.on = false;
      break;
    case Type::Switch:
      hal_.pinInput(c.pin, c.pullup);
      c.on = readSwitch(c);
      break;
    case Type::Dht22:
    case Type::Analog:
      if (c.type == Type::Analog) hal_.pinInput(c.pin, false);
      readSensor(c, nowMs);
      break;
  }
}

void IotDevice::writeRelay(const Component& c) { hal_.writeDigital(c.pin, c.activeLow ? !c.on : c.on); }

bool IotDevice::readSwitch(const Component& c) {
  const bool high = hal_.readDigital(c.pin);
  return c.inverted ? !high : high;
}

void IotDevice::setBuzzer(Component& c, bool on, int frequencyHz) {
  if (c.activeBuzzer) {
    hal_.writeDigital(c.pin, on);
  } else if (on) {
    hal_.toneStart(c.pin, frequencyHz);
  } else {
    hal_.toneStop(c.pin);
  }
  c.on = on;
  c.beeping = on;
}

// 讀一次感測器；讀到合格的值回傳 true。
bool IotDevice::readSensor(Component& c, uint32_t nowMs) {
  c.lastReadMs = nowMs;
  if (c.type == Type::Dht22) {
    float t = NAN, h = NAN;
    if (!hal_.readDht22(c.pin, t, h) || isnan(t) || isnan(h)) return false;
    // 超出合約範圍的值多半是讀取錯誤，丟掉。
    if (t < -40 || t > 80 || h < 0 || h > 100) return false;
    c.temperature = static_cast<float>(round1(t));
    c.humidity = static_cast<float>(round1(h));
  } else {
    int raw = hal_.readAnalog(c.pin);
    if (raw < 0) raw = 0;
    if (raw > 4095) raw = 4095;
    c.raw = raw;
  }
  c.hasReading = true;
  return true;
}

void IotDevice::handleCommand(const std::string& componentId, const char* payload, size_t length, uint32_t nowMs) {
  Component* c = find(componentId);
  if (!c) return;
  JsonDocument doc;
  if (deserializeJson(doc, payload, length)) return;
  const char* name = doc["name"] | "";
  JsonObjectConst args = doc["args"].as<JsonObjectConst>();

  if (c->type == Type::Relay) {
    if (strcmp(name, "set") == 0) {
      if (!args["on"].is<bool>()) return;
      c->on = args["on"].as<bool>();
    } else if (strcmp(name, "toggle") == 0) {
      c->on = !c->on;
    } else {
      return;
    }
    writeRelay(*c);
    publishState(*c);
  } else if (c->type == Type::Buzzer) {
    if (strcmp(name, "beep") == 0) {
      if (!args["durationMs"].is<long>()) return;
      const long duration = args["durationMs"].as<long>();
      if (duration < 10 || duration > 10000) return;
      long frequency = DEFAULT_BUZZER_HZ;
      if (!args["frequency"].isNull()) {
        if (!args["frequency"].is<long>()) return;
        frequency = args["frequency"].as<long>();
        if (frequency < 50 || frequency > 10000) return;
      }
      setBuzzer(*c, true, static_cast<int>(frequency));
      c->beepEndMs = nowMs + static_cast<uint32_t>(duration);
      publishState(*c);
    } else if (strcmp(name, "stop") == 0) {
      setBuzzer(*c, false, 0);
      publishState(*c);
    }
  }
  // 感測器類元件不接受指令。
}

void IotDevice::loop(uint32_t nowMs) {
  for (Component& c : components_) {
    switch (c.type) {
      case Type::Switch: {
        const bool now = readSwitch(c);
        if (now == c.on) {
          c.candidateActive = false;
        } else if (!c.candidateActive || c.candidate != now) {
          c.candidateActive = true;
          c.candidate = now;
          c.candidateSinceMs = nowMs;
        }
        // 無號數相減，millis() 溢位歸零時仍正確。
        if (c.candidateActive && static_cast<uint32_t>(nowMs - c.candidateSinceMs) >= c.debounceMs) {
          c.on = c.candidate;
          c.candidateActive = false;
          publishState(c);
          publishEvent(c, "changed");
        }
        break;
      }
      case Type::Dht22:
      case Type::Analog:
        if (static_cast<uint32_t>(nowMs - c.lastReadMs) >= c.intervalMs) {
          if (readSensor(c, nowMs)) publishState(c);
        }
        break;
      case Type::Buzzer:
        if (c.beeping && static_cast<int32_t>(nowMs - c.beepEndMs) >= 0) {
          setBuzzer(c, false, 0);
          publishState(c);
        }
        break;
      case Type::Relay:
        break;
    }
  }
}

void IotDevice::publishState(const Component& c) {
  if (!connected_) return;
  JsonDocument doc;
  switch (c.type) {
    case Type::Relay:
    case Type::Switch:
    case Type::Buzzer:
      doc["on"] = c.on;
      break;
    case Type::Dht22:
      if (!c.hasReading) return;
      doc["temperature"] = round1(c.temperature);
      doc["humidity"] = round1(c.humidity);
      break;
    case Type::Analog:
      if (!c.hasReading) return;
      doc["raw"] = c.raw;
      doc["ratio"] = round(c.raw / 4095.0 * 10000.0) / 10000.0;
      break;
  }
  std::string out;
  serializeJson(doc, out);
  transport_.publish(topicOf(IOT_TOPIC_FMT_STATE, deviceId_, c.id.c_str()).c_str(), out.c_str(), true);
}

void IotDevice::publishEvent(const Component& c, const char* name) {
  if (!connected_) return;
  JsonDocument doc;
  doc["name"] = name;
  doc["payload"]["on"] = c.on;
  std::string out;
  serializeJson(doc, out);
  transport_.publish(topicOf(IOT_TOPIC_FMT_EVENT, deviceId_, c.id.c_str()).c_str(), out.c_str(), false);
}
