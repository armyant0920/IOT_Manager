// 韌體核心對「硬體」的實際動作：腳位電位、順序、儲存、連線、計時。
// 對外行為（狀態與事件）另由 test_scenarios.cpp 以 contract/scenarios.json 驗證。
#include <string>

#include "fakes.h"
#include <string.h>

#include "iot_device.h"

struct Rig {
  FakeHal hal;
  FakeTransport mqtt;
  FakeStorage storage;
  IotDevice device{hal, mqtt, storage};
  uint32_t now = 1000;

  void boot() { device.begin("d1", "esp32", "AA:BB:CC:00:11:22", now); }
  void connect() { device.onConnected(now); }
  void config(const std::string& json) { device.handleMessage("iot/d1/config", json.c_str(), json.size(), now); }
  void cmd(const std::string& component, const std::string& json) {
    const std::string topic = "iot/d1/cmd/" + component;
    device.handleMessage(topic.c_str(), json.c_str(), json.size(), now);
  }
  void run(uint32_t ms) {
    for (uint32_t t = 0; t < ms; t += 10) {
      now += 10;
      device.loop(now);
    }
  }
};

static const char* RELAY_LOW = R"({"version":1,"components":[{"id":"lamp","type":"relay","pins":{"signal":26},"options":{"activeLow":true}}]})";
static const char* RELAY_HIGH = R"({"version":1,"components":[{"id":"lamp","type":"relay","pins":{"signal":26},"options":{"activeLow":false}}]})";

static void test_topics_to_subscribe() {
  Rig r;
  r.boot();
  CHECK_EQ_STR(r.device.configTopic(), "iot/d1/config");
  CHECK_EQ_STR(r.device.commandFilter(), "iot/d1/cmd/+");
  CHECK_EQ_STR(r.device.statusTopic(), "iot/d1/status");
  CHECK_EQ_STR(r.device.otaTopic(), "iot/d1/ota");
}

static void test_relay_active_low_levels() {
  Rig r;
  r.boot();
  r.connect();
  r.config(RELAY_LOW);
  // 低電位觸發的模組：關＝高電位。且在設成輸出「之前」就先寫好電位，繼電器才不會在開機瞬間跳一下。
  CHECK(r.hal.log.size() >= 2);
  CHECK_EQ_STR(r.hal.log[0], "write 26 HIGH");
  CHECK_EQ_STR(r.hal.log[1], "output 26");
  CHECK(r.hal.outputs[26] == true);
  r.cmd("lamp", R"({"id":"1","name":"set","args":{"on":true}})");
  CHECK(r.hal.outputs[26] == false);
  r.cmd("lamp", R"({"id":"2","name":"toggle","args":{}})");
  CHECK(r.hal.outputs[26] == true);
}

static void test_relay_active_high_levels() {
  Rig r;
  r.boot();
  r.connect();
  r.config(RELAY_HIGH);
  CHECK(r.hal.outputs[26] == false);
  r.cmd("lamp", R"({"id":"1","name":"set","args":{"on":true}})");
  CHECK(r.hal.outputs[26] == true);
}

static void test_config_is_persisted_and_restored() {
  FakeStorage storage;
  {
    FakeHal hal;
    FakeTransport mqtt;
    IotDevice device(hal, mqtt, storage);
    device.begin("d1", "esp32", "", 0);
    device.onConnected(0);
    device.handleMessage("iot/d1/config", RELAY_LOW, strlen(RELAY_LOW), 0);
    CHECK(storage.saves == 1);
    CHECK_EQ_STR(storage.stored, RELAY_LOW);
  }
  // 重新開機、還沒連上網路：應已照存下來的設定把繼電器腳設好（關＝高電位）。
  FakeHal hal;
  FakeTransport mqtt;
  IotDevice device(hal, mqtt, storage);
  device.begin("d1", "esp32", "", 0);
  CHECK(device.componentCount() == 1);
  CHECK(device.configVersion() == 1);
  CHECK(hal.outputs[26] == true);
  CHECK(hal.modes[26] == FakeHal::Mode::Output);
  CHECK(mqtt.sent.empty());  // 沒連線時不發布
  CHECK(storage.saves == 1); // 從儲存載入時不重複寫入快閃記憶體
  // 連上後補報狀態。
  device.onConnected(0);
  CHECK_EQ_STR(mqtt.last("iot/d1/state/lamp"), R"({"on":false})");
}

static void test_on_connected_announces() {
  Rig r;
  r.storage.stored = RELAY_LOW;
  r.boot();
  r.connect();
  CHECK(r.mqtt.sent.size() == 3);
  CHECK_EQ_STR(r.mqtt.sent[0].topic, "iot/d1/status");
  CHECK_EQ_STR(r.mqtt.sent[0].payload, "online");
  CHECK(r.mqtt.sent[0].retain);
  CHECK_EQ_STR(r.mqtt.sent[1].topic, "iot/d1/hello");
  CHECK_EQ_STR(r.mqtt.sent[1].payload,
               R"({"contractVersion":1,"firmware":"0.1.0","chip":"esp32","mac":"AA:BB:CC:00:11:22","components":["relay","switch","dht22","analog","buzzer"],"configVersion":1})");
  CHECK(!r.mqtt.sent[1].retain);
  CHECK_EQ_STR(r.mqtt.sent[2].topic, "iot/d1/state/lamp");
  CHECK(r.mqtt.sent[2].retain);
}

static void test_reconnect_with_same_retained_config_keeps_relay_on() {
  Rig r;
  r.boot();
  r.connect();
  r.config(RELAY_LOW);
  r.cmd("lamp", R"({"id":"1","name":"set","args":{"on":true}})");
  const size_t writes = r.hal.log.size();
  // 斷線重連：broker 會再送一次保留的設定（同一版）。
  r.connect();
  r.config(RELAY_LOW);
  CHECK(r.hal.outputs[26] == false);       // 仍是「開」
  CHECK(r.hal.log.size() == writes);       // 沒有重新設定腳位
  CHECK(r.storage.saves == 1);             // 沒有重寫快閃記憶體
  CHECK_EQ_STR(r.mqtt.last("iot/d1/state/lamp"), R"({"on":true})");
}

static void test_rejects_bad_configs() {
  const char* bad[] = {
      "not json",
      R"({"components":[]})",
      R"({"version":2})",
      R"({"version":-1,"components":[]})",
      R"({"version":2,"components":[{"id":"a b","type":"relay","pins":{"signal":26}}]})",
      R"({"version":2,"components":[{"id":"a","type":"laser","pins":{"signal":26}}]})",
      R"({"version":2,"components":[{"id":"a","type":"relay","pins":{}}]})",
      R"({"version":2,"components":[{"id":"a","type":"relay","pins":{"signal":"26"}}]})",
      R"({"version":2,"components":[{"id":"a","type":"relay","pins":{"signal":120}}]})",
      R"({"version":2,"components":[{"id":"a","type":"dht22","pins":{"signal":4}}]})",
      R"({"version":2,"components":[{"id":"a","type":"relay","pins":{"signal":26},"options":{"activeLow":"yes"}}]})",
      R"({"version":2,"components":[{"id":"a","type":"dht22","pins":{"data":4},"options":{"intervalSec":1}}]})",
      R"({"version":2,"components":[{"id":"a","type":"relay","pins":{"signal":26}},{"id":"a","type":"relay","pins":{"signal":27}}]})",
      R"({"version":2,"components":[{"id":"a","type":"relay","pins":{"signal":26}},{"id":"b","type":"relay","pins":{"signal":26}}]})",
  };
  for (const char* json : bad) {
    Rig r;
    r.boot();
    r.connect();
    r.config(RELAY_LOW);
    r.cmd("lamp", R"({"id":"1","name":"set","args":{"on":true}})");
    r.config(json);
    if (r.device.configVersion() != 1 || r.device.componentCount() != 1 || r.hal.outputs[26] != false || r.storage.stored != RELAY_LOW) {
      printf("FAIL: 這份設定應被拒絕且不影響現狀：%s\n", json);
      ++g_failures;
    }
  }
  // 超過元件數量上限。
  std::string many = R"({"version":2,"components":[)";
  for (int i = 0; i < IOT_MAX_COMPONENTS + 1; ++i) {
    many += std::string(i ? "," : "") + R"({"id":"c)" + std::to_string(i) + R"(","type":"relay","pins":{"signal":)" + std::to_string(i) + "}}";
  }
  many += "]}";
  Rig r;
  r.boot();
  r.config(many);
  CHECK(r.device.componentCount() == 0);
}

static void test_options_default_when_missing() {
  Rig r;
  r.boot();
  r.connect();
  r.config(R"({"version":1,"components":[{"id":"lamp","type":"relay","pins":{"signal":26}},{"id":"door","type":"switch","pins":{"signal":27}}]})");
  CHECK(r.hal.outputs[26] == true);  // activeLow 預設 true
  CHECK(r.hal.modes[27] == FakeHal::Mode::InputPullup);
  CHECK_EQ_STR(r.mqtt.last("iot/d1/state/door"), R"({"on":false})");
}

static void test_switch_debounce_ignores_glitches() {
  Rig r;
  r.boot();
  r.connect();
  r.config(R"({"version":1,"components":[{"id":"door","type":"switch","pins":{"signal":27},"options":{"pullup":true,"inverted":true,"debounceMs":50}}]})");
  const size_t before = r.mqtt.count("iot/d1/state/door");
  // 按下 30ms 又彈開：短於防彈跳時間，不算。
  r.hal.inputs[27] = false;
  r.run(30);
  r.hal.inputs[27] = true;
  r.run(100);
  CHECK(r.mqtt.count("iot/d1/state/door") == before);
  CHECK(r.mqtt.count("iot/d1/event/door") == 0);
  // 連續抖動後穩定按下：只回報一次。
  for (int i = 0; i < 4; ++i) {
    r.hal.inputs[27] = (i % 2) != 0;
    r.run(20);
  }
  r.hal.inputs[27] = false;
  r.run(200);
  CHECK(r.mqtt.count("iot/d1/state/door") == before + 1);
  CHECK(r.mqtt.count("iot/d1/event/door") == 1);
  CHECK_EQ_STR(r.mqtt.last("iot/d1/event/door"), R"({"name":"changed","payload":{"on":true}})");
}

static void test_timers_survive_millis_rollover() {
  Rig r;
  r.now = 0xFFFFFF00u;  // millis() 即將溢位歸零（約每 49 天一次）
  r.boot();
  r.connect();
  r.config(R"({"version":1,"components":[{"id":"bell","type":"buzzer","pins":{"signal":25},"options":{"active":true}},{"id":"soil","type":"analog","pins":{"signal":34},"options":{"intervalSec":1}}]})");
  r.cmd("bell", R"({"id":"1","name":"beep","args":{"durationMs":500}})");
  CHECK(r.hal.outputs[25] == true);
  r.run(300);  // 這段期間計時器跨過 0
  CHECK(r.now < 1000);
  CHECK(r.hal.outputs[25] == true);
  r.run(300);
  CHECK(r.hal.outputs[25] == false);
  CHECK_EQ_STR(r.mqtt.last("iot/d1/state/bell"), R"({"on":false})");
  // 類比感測器每秒一筆，跨過溢位也沒有漏掉或暴衝。
  const size_t n = r.mqtt.count("iot/d1/state/soil");
  r.run(3000);
  CHECK(r.mqtt.count("iot/d1/state/soil") == n + 3);
}

static void test_buzzer_passive_uses_tone_active_uses_level() {
  Rig r;
  r.boot();
  r.connect();
  r.config(R"({"version":1,"components":[{"id":"p","type":"buzzer","pins":{"signal":25},"options":{"active":false}},{"id":"a","type":"buzzer","pins":{"signal":33},"options":{"active":true}}]})");
  r.cmd("p", R"({"id":"1","name":"beep","args":{"durationMs":200,"frequency":880}})");
  CHECK(r.hal.tones.count(25) == 1 && r.hal.tones[25] == 880);
  r.cmd("a", R"({"id":"2","name":"beep","args":{"durationMs":200}})");
  CHECK(r.hal.outputs[33] == true);
  CHECK(r.hal.tones.count(33) == 0);
  r.run(250);
  CHECK(r.hal.tones.count(25) == 0);
  CHECK(r.hal.outputs[33] == false);
  // 沒指定頻率時用預設值。
  r.cmd("p", R"({"id":"3","name":"beep","args":{"durationMs":200}})");
  CHECK(r.hal.tones[25] == 2000);
  // 換設定時正在響的蜂鳴器要停下來。
  r.config(R"({"version":2,"components":[]})");
  CHECK(r.hal.tones.count(25) == 0);
}

static void test_dht_failure_and_out_of_range_are_not_reported() {
  Rig r;
  r.hal.dhtFails = true;
  r.boot();
  r.connect();
  r.config(R"({"version":1,"components":[{"id":"room","type":"dht22","pins":{"data":4},"options":{"intervalSec":2}}]})");
  r.run(5000);
  CHECK(r.mqtt.count("iot/d1/state/room") == 0);  // 從沒讀成功過就不報
  CHECK(r.hal.dhtReads >= 3);                      // 但會持續重試
  r.hal.dhtFails = false;
  r.hal.temperature = 23.46f;
  r.hal.humidity = 61.04f;
  r.run(2100);
  CHECK_EQ_STR(r.mqtt.last("iot/d1/state/room"), R"({"temperature":23.5,"humidity":61})");
  // 明顯不合理的讀值（感測器接觸不良時常見）丟掉，保留上一筆。
  r.hal.temperature = 300;
  const size_t n = r.mqtt.count("iot/d1/state/room");
  r.run(2100);
  CHECK(r.mqtt.count("iot/d1/state/room") == n);
  // 兩秒內不會重複讀取（DHT22 讀太快會失敗）。
  r.hal.temperature = 20;
  const int reads = r.hal.dhtReads;
  r.run(1000);
  CHECK(r.hal.dhtReads - reads <= 1);
}

static void test_ignores_messages_for_other_devices_and_topics() {
  Rig r;
  r.boot();
  r.connect();
  r.config(RELAY_LOW);
  const char* on = R"({"id":"1","name":"set","args":{"on":true}})";
  r.device.handleMessage("iot/other/cmd/lamp", on, strlen(on), r.now);
  r.device.handleMessage("iot/d1/cmd/la/mp", on, strlen(on), r.now);
  r.device.handleMessage("iot/d1/state/lamp", on, strlen(on), r.now);
  r.device.handleMessage("iot/d10/config", R"({"version":9,"components":[]})", 30, r.now);
  r.device.handleMessage(nullptr, on, strlen(on), r.now);
  CHECK(r.hal.outputs[26] == true);
  CHECK(r.device.configVersion() == 1);
}

static void test_nothing_published_before_connect() {
  Rig r;
  r.boot();
  r.config(RELAY_LOW);
  r.cmd("lamp", R"({"id":"1","name":"set","args":{"on":true}})");
  r.run(100);
  CHECK(r.mqtt.sent.empty());
  CHECK(r.hal.outputs[26] == false);  // 但硬體照樣動作
}

int main() {
  test_topics_to_subscribe();
  test_relay_active_low_levels();
  test_relay_active_high_levels();
  test_config_is_persisted_and_restored();
  test_on_connected_announces();
  test_reconnect_with_same_retained_config_keeps_relay_on();
  test_rejects_bad_configs();
  test_options_default_when_missing();
  test_switch_debounce_ignores_glitches();
  test_timers_survive_millis_rollover();
  test_buzzer_passive_uses_tone_active_uses_level();
  test_dht_failure_and_out_of_range_are_not_reported();
  test_ignores_messages_for_other_devices_and_topics();
  test_nothing_published_before_connect();
  return finish("韌體核心（硬體動作）");
}
