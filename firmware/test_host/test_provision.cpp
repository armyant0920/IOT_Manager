#include <string.h>
#include <string>

#include "fakes.h"
#include "iot_provision.h"

static bool parse(const std::string& line, IotProvision& out, std::string* why = nullptr) {
  const char* error = "";
  const bool ok = iot_parse_provision(line.c_str(), line.size(), out, &error);
  if (why) *why = error;
  return ok;
}

static const char* GOOD =
    R"({"provision":{"ssid":"MyHome","password":"secret-pass","host":"192.168.1.10","port":1883,"deviceId":"dev-0123456789","token":"abcdefghijklmnopqrstuvwxyz012345"}})";

static void test_parses_valid_line() {
  IotProvision p;
  CHECK(parse(GOOD, p));
  CHECK_EQ_STR(p.ssid, "MyHome");
  CHECK_EQ_STR(p.wifiPassword, "secret-pass");
  CHECK_EQ_STR(p.host, "192.168.1.10");
  CHECK(p.port == 1883);
  CHECK_EQ_STR(p.deviceId, "dev-0123456789");
  CHECK_EQ_STR(p.token, "abcdefghijklmnopqrstuvwxyz012345");
}

static void test_defaults_and_open_network() {
  IotProvision p;
  CHECK(parse(R"({"provision":{"ssid":"Wokwi-GUEST","host":"iot.local","deviceId":"d1","token":"0123456789abcdef"}})", p));
  CHECK(p.port == 1883);
  CHECK_EQ_STR(p.wifiPassword, "");
  CHECK_EQ_STR(p.host, "iot.local");
}

static void test_rejects_bad_lines_without_touching_output() {
  const char* bad[] = {
      "hello",
      "{}",
      R"({"provision":"x"})",
      R"({"provision":{"ssid":"","host":"h","deviceId":"d1","token":"0123456789abcdef"}})",
      R"({"provision":{"ssid":"123456789012345678901234567890123","host":"h","deviceId":"d1","token":"0123456789abcdef"}})",
      R"({"provision":{"ssid":"s","host":"","deviceId":"d1","token":"0123456789abcdef"}})",
      R"({"provision":{"ssid":"s","host":"bad host","deviceId":"d1","token":"0123456789abcdef"}})",
      R"({"provision":{"ssid":"s","host":"h/path","deviceId":"d1","token":"0123456789abcdef"}})",
      R"({"provision":{"ssid":"s","host":"h","port":0,"deviceId":"d1","token":"0123456789abcdef"}})",
      R"({"provision":{"ssid":"s","host":"h","port":70000,"deviceId":"d1","token":"0123456789abcdef"}})",
      R"({"provision":{"ssid":"s","host":"h","deviceId":"a/b","token":"0123456789abcdef"}})",
      R"({"provision":{"ssid":"s","host":"h","deviceId":"d1","token":"short"}})",
      R"({"provision":{"ssid":"s","host":"h","deviceId":"d1"}})",
  };
  for (const char* line : bad) {
    IotProvision p;
    p.ssid = "untouched";
    std::string why;
    if (parse(line, p, &why) || p.ssid != "untouched" || why.empty()) {
      printf("FAIL: 應被拒絕並說明原因：%s\n", line);
      ++g_failures;
    }
  }
  // 密碼超過 63 個位元組。
  IotProvision p;
  const std::string longPass = std::string(R"({"provision":{"ssid":"s","password":")") + std::string(64, 'x') + R"(","host":"h","deviceId":"d1","token":"0123456789abcdef"}})";
  CHECK(!parse(longPass, p));
}

static void test_line_reader() {
  IotLineReader reader(16);
  std::string line;
  auto feedAll = [&](const char* text) {
    std::vector<std::string> lines;
    for (const char* c = text; *c; ++c) {
      if (reader.feed(*c, line)) lines.push_back(line);
    }
    return lines;
  };
  auto a = feedAll("abc\r\ndef\n");
  CHECK(a.size() == 2 && a[0] == "abc" && a[1] == "def");
  CHECK(feedAll("\n\n").empty());  // 空行不算
  // 過長的行整行丟掉，且不影響下一行。
  auto b = feedAll("0123456789abcdefXYZ\nok\n");
  CHECK(b.size() == 1 && b[0] == "ok");
  // 分次送達的一行。
  CHECK(feedAll("par").empty());
  auto c = feedAll("tial\n");
  CHECK(c.size() == 1 && c[0] == "partial");
}

int main() {
  test_parses_valid_line();
  test_defaults_and_open_network();
  test_rejects_bad_lines_without_touching_output();
  test_line_reader();
  return finish("開通資料解析");
}
