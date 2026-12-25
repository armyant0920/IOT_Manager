// 行為一致性情境：讀取 contract/scenarios.json，逐一在韌體核心上執行。
// 同一份檔案也由 packages/core/test/scenarios.test.ts 在虛擬板上執行。
// 用法：test_scenarios <contract/scenarios.json 的路徑>
#include <math.h>
#include <fstream>
#include <map>
#include <sstream>
#include <string>

#include <ArduinoJson.h>

#include "fakes.h"
#include "iot_device.h"

static std::string dump(JsonVariantConst v) {
  std::string out;
  serializeJson(v, out);
  return out;
}

// 比較兩個 JSON 值；數字允許極小的浮點誤差。
static bool sameJson(JsonVariantConst a, JsonVariantConst b) {
  if (a.is<JsonObjectConst>() && b.is<JsonObjectConst>()) {
    JsonObjectConst oa = a.as<JsonObjectConst>(), ob = b.as<JsonObjectConst>();
    if (oa.size() != ob.size()) return false;
    for (JsonPairConst kv : oa) {
      if (ob[kv.key()].isNull() && !kv.value().isNull()) return false;
      if (!sameJson(kv.value(), ob[kv.key()])) return false;
    }
    return true;
  }
  if (a.is<bool>() || b.is<bool>()) return a.is<bool>() && b.is<bool>() && a.as<bool>() == b.as<bool>();
  if (a.is<double>() && b.is<double>()) return fabs(a.as<double>() - b.as<double>()) < 1e-6;
  return dump(a) == dump(b);
}

struct Rig {
  FakeHal hal;
  FakeTransport mqtt;
  FakeStorage storage;
  IotDevice device{hal, mqtt, storage};
  uint32_t now = 1000;
  // 元件代號 → 設定（輸入步驟要知道腳位與選項，才能換算成腳上的電位）。
  std::map<std::string, std::string> componentJson;

  void remember(JsonArrayConst components) {
    componentJson.clear();
    for (JsonObjectConst c : components) componentJson[c["id"].as<std::string>()] = dump(c);
  }

  void run(uint32_t ms) {
    for (uint32_t t = 0; t < ms; t += 10) {
      now += 10;
      device.loop(now);
    }
    device.loop(now);
  }

  // 把「外界變化」換成硬體上會看到的樣子。
  void applyInput(const std::string& id, JsonObjectConst values) {
    auto it = componentJson.find(id);
    if (it == componentJson.end()) {
      // 元件已不存在：外界照樣可以變，但沒有東西在聽。這裡不需要做任何事。
      return;
    }
    JsonDocument c;
    deserializeJson(c, it->second);
    const std::string type = c["type"].as<std::string>();
    if (type == "switch") {
      const bool inverted = c["options"]["inverted"] | true;
      const bool on = values["on"].as<bool>();
      hal.inputs[c["pins"]["signal"].as<int>()] = inverted ? !on : on;
    } else if (type == "dht22") {
      if (!values["temperature"].isNull()) hal.temperature = values["temperature"].as<float>();
      if (!values["humidity"].isNull()) hal.humidity = values["humidity"].as<float>();
    } else if (type == "analog") {
      const int pin = c["pins"]["signal"].as<int>();
      if (!values["ratio"].isNull()) hal.analog[pin] = static_cast<int>(lround(values["ratio"].as<double>() * 4095.0));
      if (!values["raw"].isNull()) hal.analog[pin] = values["raw"].as<int>();
    }
  }
};

static int runScenario(JsonObjectConst sc, JsonObjectConst env) {
  const std::string name = sc["name"].as<std::string>();
  int failures = 0;
  auto fail = [&](size_t step, const std::string& what) {
    printf("FAIL 情境「%s」第 %zu 步：%s\n", name.c_str(), step, what.c_str());
    ++failures;
  };

  Rig r;
  r.hal.temperature = env["temperature"].as<float>();
  r.hal.humidity = env["humidity"].as<float>();
  // 起始設定放在「上次存下來的設定」裡，等同裝置開機時載入。
  JsonDocument initial;
  initial["version"] = sc["initialVersion"] | 1;
  initial["components"] = sc["components"];
  r.storage.stored = dump(initial);
  r.remember(sc["components"].as<JsonArrayConst>());
  for (JsonObjectConst c : sc["components"].as<JsonArrayConst>()) {
    if (c["type"].as<std::string>() == "analog") r.hal.analog[c["pins"]["signal"].as<int>()] = env["analogRaw"].as<int>();
  }
  r.device.begin("dev", "esp32", "", r.now);
  r.device.onConnected(r.now);

  size_t index = 0;
  for (JsonObjectConst step : sc["steps"].as<JsonArrayConst>()) {
    ++index;
    const size_t sentBefore = r.mqtt.sent.size();

    if (!step["config"].isNull()) {
      const std::string json = dump(step["config"]);
      r.device.handleMessage("iot/dev/config", json.c_str(), json.size(), r.now);
      // 只有設定真的被接受時，外界才換成新的元件配置。
      if (r.device.configVersion() == (step["config"]["version"] | -1)) r.remember(step["config"]["components"].as<JsonArrayConst>());
    }
    if (!step["cmd"].isNull()) {
      JsonDocument msg;
      msg["id"] = "c" + std::to_string(index);
      msg["name"] = step["cmd"]["name"];
      msg["args"] = step["cmd"]["args"];
      const std::string json = dump(msg);
      const std::string topic = "iot/dev/cmd/" + step["cmd"]["component"].as<std::string>();
      r.device.handleMessage(topic.c_str(), json.c_str(), json.size(), r.now);
    }
    if (!step["input"].isNull()) r.applyInput(step["input"]["component"].as<std::string>(), step["input"]["values"].as<JsonObjectConst>());
    r.run(step["advanceMs"] | 0);

    JsonObjectConst expect = step["expect"].as<JsonObjectConst>();
    for (JsonPairConst kv : expect["states"].as<JsonObjectConst>()) {
      const std::string topic = std::string("iot/dev/state/") + kv.key().c_str();
      const std::string actual = r.mqtt.last(topic);
      JsonDocument got;
      if (actual.empty() || deserializeJson(got, actual) || !sameJson(got.as<JsonVariantConst>(), kv.value())) {
        fail(index, std::string(kv.key().c_str()) + " 的狀態應為 " + dump(kv.value()) + "，實際是 " + (actual.empty() ? "（沒有回報）" : actual));
      }
    }
    for (JsonVariantConst id : expect["absent"].as<JsonArrayConst>()) {
      // 已移除的元件：這一步期間不應再有它的任何訊息。
      const std::string suffix = "/" + id.as<std::string>();
      for (size_t i = sentBefore; i < r.mqtt.sent.size(); ++i) {
        const std::string& t = r.mqtt.sent[i].topic;
        const bool isConfigRepublish = false;
        if (!isConfigRepublish && t.size() > suffix.size() && t.compare(t.size() - suffix.size(), suffix.size(), suffix) == 0) {
          fail(index, id.as<std::string>() + " 應已不存在，卻發布了 " + t);
        }
      }
    }
    // 事件：這一步期間發出的必須與預期完全相同。
    JsonDocument events;
    JsonArray list = events.to<JsonArray>();
    for (size_t i = sentBefore; i < r.mqtt.sent.size(); ++i) {
      const std::string prefix = "iot/dev/event/";
      const std::string& t = r.mqtt.sent[i].topic;
      if (t.compare(0, prefix.size(), prefix) != 0) continue;
      JsonDocument ev;
      deserializeJson(ev, r.mqtt.sent[i].payload);
      JsonObject item = list.add<JsonObject>();
      item["component"] = t.substr(prefix.size());
      item["name"] = ev["name"];
      item["payload"] = ev["payload"];
    }
    JsonDocument none;
    none.to<JsonArray>();
    JsonVariantConst expectedEvents = expect["events"].isNull() ? none.as<JsonVariantConst>() : expect["events"];
    if (dump(events) != dump(expectedEvents)) fail(index, "事件應為 " + dump(expectedEvents) + "，實際是 " + dump(events));
  }
  return failures;
}

int main(int argc, char** argv) {
  if (argc < 2) {
    printf("用法：%s <contract/scenarios.json>\n", argv[0]);
    return 2;
  }
  std::ifstream file(argv[1]);
  if (!file) {
    printf("讀不到 %s\n", argv[1]);
    return 2;
  }
  std::stringstream buffer;
  buffer << file.rdbuf();
  JsonDocument doc;
  if (deserializeJson(doc, buffer.str())) {
    printf("%s 不是合法的 JSON\n", argv[1]);
    return 2;
  }
  int count = 0;
  for (JsonObjectConst sc : doc["scenarios"].as<JsonArrayConst>()) {
    g_failures += runScenario(sc, doc["environment"].as<JsonObjectConst>());
    ++count;
  }
  if (count == 0) {
    printf("沒有任何情境\n");
    return 2;
  }
  printf("執行了 %d 個情境\n", count);
  return finish("行為一致性情境（韌體）");
}
