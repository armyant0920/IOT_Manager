// 通用韌體進入點。M0 只確認工具鏈可建置；WiFi、MQTT、元件驅動於 M4 加入。
#include <Arduino.h>

#include "contract_topics.h"
#include "iot_topics.h"

void setup() {
  Serial.begin(115200);
  char topic[IOT_TOPIC_MAX_LEN];
  if (iot_build_topic(topic, sizeof(topic), IOT_TOPIC_FMT_STATUS, "unprovisioned")) {
    Serial.printf("iot-manager firmware, contract v%d, status topic: %s\n",
                  IOT_CONTRACT_VERSION, topic);
  }
}

void loop() { delay(1000); }
