# PlatformIO 建置後步驟：把開機程式、分割表、主程式合併成單一檔案 merged.bin，
# 從位址 0 一次燒入。網頁燒錄（ESP Web Tools）用這個檔；無線更新則只用主程式 firmware.bin。
Import("env")  # noqa: F821 （由 PlatformIO 注入）


def merge_bin(source, target, env):
    images = env.Flatten(env.get("FLASH_EXTRA_IMAGES", []))
    app = ["$ESP32_APP_OFFSET", "$BUILD_DIR/${PROGNAME}.bin"]
    command = [
        '"$PYTHONEXE"',
        '"$OBJCOPY"',
        "--chip",
        env.BoardConfig().get("build.mcu", "esp32"),
        "merge_bin",
        "-o",
        '"$BUILD_DIR/merged.bin"',
    ] + images + app
    env.Execute(" ".join(command))


env.AddPostAction("$BUILD_DIR/${PROGNAME}.bin", merge_bin)  # noqa: F821
