// 由 scripts/contract.mjs 從 contract/mqtt-topics.json 產生，請勿手動修改。
// 重新產生：pnpm contract:gen
#pragma once

#define IOT_CONTRACT_VERSION 1

// 主題樣板：%s 依序代入 deviceId、componentId（若有）。
#define IOT_TOPIC_FMT_STATUS "iot/%s/status"
#define IOT_TOPIC_FMT_HELLO "iot/%s/hello"
#define IOT_TOPIC_FMT_CONFIG "iot/%s/config"
#define IOT_TOPIC_FMT_STATE "iot/%s/state/%s"
#define IOT_TOPIC_FMT_CMD "iot/%s/cmd/%s"
#define IOT_TOPIC_FMT_EVENT "iot/%s/event/%s"
#define IOT_TOPIC_FMT_OTA "iot/%s/ota"
