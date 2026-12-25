// 通用韌體進入點：把 iotcore（與硬體無關的邏輯）接上真正的板子。
// 這個檔案只做「接線」——WiFi、MQTT、快閃記憶體、腳位操作；判斷邏輯都在 lib/iotcore，並有主機端測試。
#include <Arduino.h>
#include <ArduinoJson.h>
#include <DHTesp.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <PubSubClient.h>
#include <Update.h>
#include <WiFi.h>
#include <mbedtls/md.h>

#include <map>
#include <string>

#include "iot_device.h"
#include "iot_ota.h"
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
// 收到更新指令時先記下來，回到主迴圈再執行：不能在 MQTT 的回呼裡做長時間的下載。
bool otaPending = false;
IotOtaRequest otaRequest;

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
  const char* text = reinterpret_cast<const char*>(payload);
  if (device.otaTopic() == topic) {
    const char* error = "";
    if (iot_parse_ota(text, length, provision.host.c_str(), IOT_FIRMWARE_VERSION, otaRequest, &error)) {
      otaPending = true;
    } else {
      Serial.printf("ota request ignored: %s\n", error);
    }
    return;
  }
  device.handleMessage(topic, text, length, millis());
}

// 下載新韌體、邊寫入邊算雜湊；雜湊相符才切換到新韌體並重新開機，否則維持原樣。
void performOta(const IotOtaRequest& request) {
  Serial.printf("ota: downloading %s\n", request.url.c_str());
  WiFiClient client;
  HTTPClient http;
  http.setTimeout(15000);
  if (!http.begin(client, request.url.c_str())) {
    Serial.println("ota failed: bad url");
    return;
  }
  const int code = http.GET();
  const int total = http.getSize();
  if (code != HTTP_CODE_OK || total <= 0) {
    Serial.printf("ota failed: http %d, size %d\n", code, total);
    http.end();
    return;
  }
  if (!Update.begin(static_cast<size_t>(total))) {
    Serial.printf("ota failed: not enough space (%s)\n", Update.errorString());
    http.end();
    return;
  }

  mbedtls_md_context_t sha;
  mbedtls_md_init(&sha);
  mbedtls_md_setup(&sha, mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), 0);
  mbedtls_md_starts(&sha);

  WiFiClient* stream = http.getStreamPtr();
  uint8_t buffer[1024];
  int remaining = total;
  uint32_t lastData = millis();
  bool ok = true;
  while (remaining > 0) {
    const int available = stream->available();
    if (available <= 0) {
      if (!http.connected() || millis() - lastData > 15000) {
        ok = false;
        break;
      }
      delay(5);
      continue;
    }
    const size_t want = static_cast<size_t>(available) < sizeof(buffer) ? static_cast<size_t>(available) : sizeof(buffer);
    const int got = stream->readBytes(buffer, want < static_cast<size_t>(remaining) ? want : static_cast<size_t>(remaining));
    if (got <= 0) continue;
    lastData = millis();
    mbedtls_md_update(&sha, buffer, static_cast<size_t>(got));
    if (Update.write(buffer, static_cast<size_t>(got)) != static_cast<size_t>(got)) {
      ok = false;
      break;
    }
    remaining -= got;
  }
  uint8_t digest[32];
  mbedtls_md_finish(&sha, digest);
  mbedtls_md_free(&sha);
  http.end();

  if (!ok) {
    Update.abort();
    Serial.println("ota failed: download interrupted");
    return;
  }
  if (iot_hex(digest, sizeof(digest)) != request.sha256) {
    Update.abort();
    Serial.println("ota failed: checksum mismatch");
    return;
  }
  if (!Update.end(true)) {
    Serial.printf("ota failed: %s\n", Update.errorString());
    return;
  }
  Serial.printf("ota ok: restarting into %s\n", request.version.c_str());
  mqtt.disconnect();
  delay(200);
  ESP.restart();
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
  mqtt.subscribe(device.otaTopic().c_str(), 1);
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
  if (otaPending) {
    otaPending = false;
    performOta(otaRequest);
  }
  delay(5);
}
