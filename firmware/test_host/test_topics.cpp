// 主機端測試：不需要板子或 PlatformIO，scripts/verify.sh 會用 g++ 編譯並執行。
#include <stdio.h>
#include <string.h>

#include "contract_topics.h"
#include "iot_topics.h"

static int failures = 0;

#define CHECK(cond)                                              \
  do {                                                           \
    if (!(cond)) {                                               \
      printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond);     \
      ++failures;                                                \
    }                                                            \
  } while (0)

static void test_valid_ids() {
  CHECK(iot_is_valid_id("esp32-A1_b2"));
  CHECK(iot_is_valid_id("a"));
  CHECK(iot_is_valid_id("12345678901234567890123456789012"));   // 32 字元
  CHECK(!iot_is_valid_id("123456789012345678901234567890123")); // 33 字元
  CHECK(!iot_is_valid_id(""));
  CHECK(!iot_is_valid_id(nullptr));
  CHECK(!iot_is_valid_id("a/b"));
  CHECK(!iot_is_valid_id("+"));
  CHECK(!iot_is_valid_id("#"));
  CHECK(!iot_is_valid_id("a b"));
}

static void test_build_device_topics() {
  char buf[IOT_TOPIC_MAX_LEN];
  CHECK(iot_build_topic(buf, sizeof(buf), IOT_TOPIC_FMT_STATUS, "d1"));
  CHECK(strcmp(buf, "iot/d1/status") == 0);
  CHECK(iot_build_topic(buf, sizeof(buf), IOT_TOPIC_FMT_CONFIG, "esp-a1b2"));
  CHECK(strcmp(buf, "iot/esp-a1b2/config") == 0);
}

static void test_build_component_topics() {
  char buf[IOT_TOPIC_MAX_LEN];
  CHECK(iot_build_topic(buf, sizeof(buf), IOT_TOPIC_FMT_CMD, "d1", "lamp"));
  CHECK(strcmp(buf, "iot/d1/cmd/lamp") == 0);
  CHECK(iot_build_topic(buf, sizeof(buf), IOT_TOPIC_FMT_STATE, "d1", "room_temp"));
  CHECK(strcmp(buf, "iot/d1/state/room_temp") == 0);
}

static void test_rejects_bad_input() {
  char buf[IOT_TOPIC_MAX_LEN] = "x";
  CHECK(!iot_build_topic(buf, sizeof(buf), IOT_TOPIC_FMT_STATUS, "a/b"));
  CHECK(buf[0] == '\0');
  // 元件主題缺 componentId、裝置主題多給 componentId 都要拒絕。
  CHECK(!iot_build_topic(buf, sizeof(buf), IOT_TOPIC_FMT_CMD, "d1"));
  CHECK(!iot_build_topic(buf, sizeof(buf), IOT_TOPIC_FMT_STATUS, "d1", "lamp"));
  CHECK(!iot_build_topic(buf, sizeof(buf), IOT_TOPIC_FMT_CMD, "d1", "la#mp"));
  CHECK(!iot_build_topic(nullptr, 0, IOT_TOPIC_FMT_STATUS, "d1"));
}

static void test_buffer_too_small() {
  char small[8] = "x";
  CHECK(!iot_build_topic(small, sizeof(small), IOT_TOPIC_FMT_STATUS, "device"));
  CHECK(small[0] == '\0');
}

static void test_longest_topic_fits() {
  // 兩個 id 都取最大長度時，最長的樣板仍要放得進 IOT_TOPIC_MAX_LEN。
  const char* id32 = "12345678901234567890123456789012";
  char buf[IOT_TOPIC_MAX_LEN];
  CHECK(iot_build_topic(buf, sizeof(buf), IOT_TOPIC_FMT_STATE, id32, id32));
  CHECK(iot_build_topic(buf, sizeof(buf), IOT_TOPIC_FMT_EVENT, id32, id32));
  CHECK(iot_build_topic(buf, sizeof(buf), IOT_TOPIC_FMT_CMD, id32, id32));
}

int main() {
  test_valid_ids();
  test_build_device_topics();
  test_build_component_topics();
  test_rejects_bad_input();
  test_buffer_too_small();
  test_longest_topic_fits();
  if (failures > 0) {
    printf("%d 項檢查失敗\n", failures);
    return 1;
  }
  printf("韌體主機端測試全部通過\n");
  return 0;
}
