#include <string>

#include "fakes.h"
#include "iot_ota.h"

static const std::string SHA(64, 'a');

static std::string msg(const std::string& url, const std::string& sha = SHA, const std::string& version = "0.2.0") {
  return R"({"url":")" + url + R"(","sha256":")" + sha + R"(","version":")" + version + R"("})";
}

static bool parse(const std::string& json, IotOtaRequest& out, std::string* why = nullptr, const char* host = "192.168.1.10", const char* current = "0.1.0") {
  const char* error = "";
  const bool ok = iot_parse_ota(json.c_str(), json.size(), host, current, out, &error);
  if (why) *why = error;
  return ok;
}

static void test_accepts_valid_request() {
  IotOtaRequest r;
  CHECK(parse(msg("http://192.168.1.10:3000/firmware/esp32/firmware.bin"), r));
  CHECK_EQ_STR(r.url, "http://192.168.1.10:3000/firmware/esp32/firmware.bin");
  CHECK_EQ_STR(r.sha256, SHA);
  CHECK_EQ_STR(r.version, "0.2.0");
  // 沒寫埠號（預設 80）也可以；主機名稱也可以。
  CHECK(parse(msg("http://192.168.1.10/fw.bin"), r));
  CHECK(parse(msg("http://iot.local:3000/fw.bin"), r, nullptr, "iot.local"));
}

static void test_only_downloads_from_provisioned_server() {
  const char* bad[] = {
      "http://evil.example.com/fw.bin",
      "http://192.168.1.100:3000/fw.bin",          // 開頭相同的另一台
      "http://192.168.1.10.evil.com/fw.bin",
      "http://192.168.1.10@evil.com/fw.bin",
      "http://192.168.1.10:@evil.com/fw.bin",
      "http://192.168.1.10:3000@evil.com/fw.bin",
      "http://evil.com/192.168.1.10/fw.bin",
      "https://192.168.1.10/fw.bin",               // 目前只支援區網 http
      "ftp://192.168.1.10/fw.bin",
      "192.168.1.10/fw.bin",
      "http://192.168.1.10",                        // 沒有路徑
      "http://192.168.1.10:/fw.bin",               // 空的埠號
      "http://192.168.1.10:30a0/fw.bin",
      "",
  };
  for (const char* url : bad) {
    IotOtaRequest r;
    r.url = "untouched";
    std::string why;
    if (parse(msg(url), r, &why) || r.url != "untouched" || why.empty()) {
      printf("FAIL: 這個網址應被拒絕：%s\n", url);
      ++g_failures;
    }
  }
}

static void test_rejects_bad_hash_version_and_json() {
  IotOtaRequest r;
  const std::string url = "http://192.168.1.10:3000/fw.bin";
  CHECK(!parse(msg(url, std::string(63, 'a')), r));
  CHECK(!parse(msg(url, std::string(64, 'A')), r));   // 必須小寫
  CHECK(!parse(msg(url, std::string(64, 'g')), r));
  CHECK(!parse(msg(url, SHA, ""), r));
  CHECK(!parse(msg(url, SHA, std::string(33, '1')), r));
  CHECK(!parse("not json", r));
  CHECK(!parse(R"({"url":"http://192.168.1.10:3000/fw.bin"})", r));
  CHECK(!parse(msg("http://192.168.1.10/" + std::string(600, 'x')), r));
}

static void test_skips_when_already_on_version() {
  IotOtaRequest r;
  std::string why;
  CHECK(!parse(msg("http://192.168.1.10:3000/fw.bin", SHA, "0.1.0"), r, &why));
  CHECK_EQ_STR(why, "already on this version");
  // 降版是允許的（新版有問題時要能退回）。
  CHECK(parse(msg("http://192.168.1.10:3000/fw.bin", SHA, "0.0.9"), r));
}

static void test_hex() {
  const uint8_t bytes[] = {0x00, 0x0f, 0xa5, 0xff};
  CHECK_EQ_STR(iot_hex(bytes, sizeof(bytes)), "000fa5ff");
  CHECK_EQ_STR(iot_hex(bytes, 0), "");
}

int main() {
  test_accepts_valid_request();
  test_only_downloads_from_provisioned_server();
  test_rejects_bad_hash_version_and_json();
  test_skips_when_already_on_version();
  test_hex();
  return finish("無線更新請求把關");
}
