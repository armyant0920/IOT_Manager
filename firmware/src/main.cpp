// 通用韌體進入點：把 iotcore（與硬體無關的邏輯）接上真正的板子。
// 這個檔案只做「接線」——WiFi、MQTT、快閃記憶體、腳位操作；判斷邏輯都在 lib/iotcore，並有主機端測試。
#include <Arduino.h>
#include <ArduinoJson.h>
#include <DHTesp.h>
#include <Preferences.h>
#include <PubSubClient.h>
#include <WiFi.h>

#include <map>
#include <string>

#include "iot_device.h"
#include "iot_provision.h"

#ifndef IOT_CHIP
#define IOT_CHIP "esp32"
#endif

namespace {

const uint32_t RETRY_MS = 5000;
const uint16_t MQTT_BUFFER = 4096;  // 設定訊息可能有數 KB，預設的 256 位元組不夠。

Preferences prefs;
WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);

// ---------- 硬體 ----------

class ArduinoHal : public IotHal {
 public:
  void pinOutput(int pin) override { pinMode(pin, OUTPUT); }
  void pinInput(int pin, bool pullup) override { pinMode(pin, pullup ? INPUT_PULLUP : INPUT); }
  void writeDigital(int pin, bool high) override { digitalWrite(pin, high ? HIGH : LOW); }
  bool readDigital(int pin) override { return digitalRead(pin) == HIGH; }
  int readAnalog(int pin) override { return analogRead(pin); }
  void toneStart(int pin, int frequencyHz) override { tone(pin, frequencyHz); }
  void toneStop(int pin) override { noTone(pin); }
  bool readDht22(int pin, float& temperatureC, float& humidityPct) override {
    DHTesp& sensor = sensors_[pin];
    if (!ready_[pin]) {
      sensor.setup(pin, DHTesp::DHT22);
      ready_[pin] = true;
    }
    TempAndHumidity reading = sensor.getTempAndHumidity();
    if (sensor.getStatus() != DHTesp::ERROR_NONE) return false;
    temperatureC = reading.temperature;
    humidityPct = reading.humidity;
    return true;
  }

 private:
  std::map<int, DHTesp> sensors_;
  std::map<int, bool> ready_;
};

class MqttTransport : public IotTransport {
 public:
  bool publish(const char* topic, const char* payload, bool retain) override {
    return mqtt.connected() && mqtt.publish(topic, payload, retain);
  }
};

class FlashStorage : public IotStorage {
 public:
  bool loadConfig(std::string& out) override {
    String value = prefs.getString("config", "");
    out = value.c_str();
    return value.length() > 0;
  }
  bool saveConfig(const std::string& json) override { return prefs.putString("config", json.c_str()) > 0; }
};

ArduinoHal hal;
MqttTransport transport;
FlashStorage storage;
IotDevice device(hal, transport, storage);
IotProvision provision;
bool provisioned = false;
IotLineReader serialLines(1024);
uint32_t lastWifiAttempt = 0;
uint32_t lastMqttAttempt = 0;
std::string macAddress;

// ---------- 開通資料 ----------

bool loadProvision() {
  provision.ssid = prefs.getString("ssid", "").c_str();
  provision.wifiPassword = prefs.getString("wifipass", "").c_str();
  provision.host = prefs.getString("host", "").c_str();
  provision.port = prefs.getUShort("port", 1883);
  provision.deviceId = prefs.getString("deviceId", "").c_str();
  provision.token = prefs.getString("token", "").c_str();
  return !provision.ssid.empty() && !provision.host.empty() && !provision.deviceId.empty() && !provision.token.empty();
}

void saveProvision(const IotProvision& p) {
  prefs.putString("ssid", p.ssid.c_str());
  prefs.putString("wifipass", p.wifiPassword.c_str());
  prefs.putString("host", p.host.c_str());
  prefs.putUShort("port", p.port);
  prefs.putString("deviceId", p.deviceId.c_str());
  prefs.putString("token", p.token.c_str());
  // 換了身分，舊身分的元件設定不再適用。
  prefs.remove("config");
}

// 印出一行狀態（JSON），給人看也給網頁燒錄頁讀。權杖與 WiFi 密碼不會印出來。
void printStatus() {
  JsonDocument doc;
  JsonObject s = doc["iot"].to<JsonObject>();
  s["firmware"] = IOT_FIRMWARE_VERSION;
  s["chip"] = IOT_CHIP;
  s["mac"] = macAddress;
  s["provisioned"] = provisioned;
  if (provisioned) {
    s["deviceId"] = provision.deviceId;
    s["ssid"] = provision.ssid;
    s["host"] = provision.host;
    s["port"] = provision.port;
  }
  s["wifi"] = WiFi.status() == WL_CONNECTED;
  if (WiFi.status() == WL_CONNECTED) s["ip"] = WiFi.localIP().toString();
  s["mqtt"] = mqtt.connected();
  s["configVersion"] = device.configVersion();
  serializeJson(doc, Serial);
  Serial.println();
}

void handleSerialLine(const std::string& line) {
  JsonDocument doc;
  if (deserializeJson(doc, line)) return;  // 不是給我們的指令，忽略。
  if (!doc["status"].isNull()) {
    printStatus();
    return;
  }
  if (doc["provision"].isNull()) return;
  IotProvision next;
  const char* error = "";
  if (!iot_parse_provision(line.c_str(), line.size(), next, &error)) {
    Serial.printf("{\"provisioned\":false,\"error\":\"%s\"}\n", error);
    return;
  }
  saveProvision(next);
  Serial.println("{\"provisioned\":true}");
  Serial.flush();
  delay(200);
  ESP.restart();
}

// ---------- 連線 ----------

void onMqttMessage(char* topic, uint8_t* payload, unsigned int length) {
  device.handleMessage(topic, reinterpret_cast<const char*>(payload), length, millis());
}

void maintainWifi(uint32_t now) {
  if (WiFi.status() == WL_CONNECTED) return;
  if (lastWifiAttempt != 0 && now - lastWifiAttempt < RETRY_MS * 2) return;
  lastWifiAttempt = now == 0 ? 1 : now;
  WiFi.disconnect();
  WiFi.begin(provision.ssid.c_str(), provision.wifiPassword.empty() ? nullptr : provision.wifiPassword.c_str());
}

void maintainMqtt(uint32_t now) {
  if (WiFi.status() != WL_CONNECTED) return;
  if (mqtt.connected()) {
    mqtt.loop();
    return;
  }
  if (lastMqttAttempt != 0 && now - lastMqttAttempt < RETRY_MS) return;
  lastMqttAttempt = now == 0 ? 1 : now;
  const std::string status = device.statusTopic();
  // 合約：clientId 與帳號都是裝置代號，密碼是權杖；斷線時由 broker 代發 offline。
  const bool ok = mqtt.connect(provision.deviceId.c_str(), provision.deviceId.c_str(), provision.token.c_str(),
                               status.c_str(), 1, true, "offline");
  if (!ok) {
    Serial.printf("mqtt connect failed, state=%d\n", mqtt.state());
    return;
  }
  mqtt.subscribe(device.configTopic().c_str(), 1);
  mqtt.subscribe(device.commandFilter().c_str(), 1);
  device.onConnected(millis());
  Serial.println("mqtt connected");
}

}  // namespace

void setup() {
  Serial.begin(115200);
  prefs.begin("iot", false);
  WiFi.mode(WIFI_STA);
  macAddress = WiFi.macAddress().c_str();
  provisioned = loadProvision();

  Serial.printf("\niot-manager firmware %s (%s)\n", IOT_FIRMWARE_VERSION, IOT_CHIP);
  if (provisioned) {
    // 先套用上次的設定：就算暫時連不上網路，繼電器等元件也照舊運作。
    device.begin(provision.deviceId.c_str(), IOT_CHIP, macAddress.c_str(), millis());
    mqtt.setServer(provision.host.c_str(), provision.port);
    mqtt.setBufferSize(MQTT_BUFFER);
    mqtt.setCallback(onMqttMessage);
  } else {
    Serial.println("not provisioned: send {\"provision\":{...}} over serial");
  }
  printStatus();
}

void loop() {
  while (Serial.available() > 0) {
    std::string line;
    if (serialLines.feed(static_cast<char>(Serial.read()), line)) handleSerialLine(line);
  }
  if (!provisioned) {
    delay(20);
    return;
  }
  const uint32_t now = millis();
  maintainWifi(now);
  maintainMqtt(now);
  device.loop(now);
  delay(5);
}
