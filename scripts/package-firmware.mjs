// 把 PlatformIO 的建置結果整理成伺服器可直接提供的目錄：
//   <out>/manifest.json        給網頁燒錄（ESP Web Tools）
//   <out>/info.json            版本與各晶片 OTA 檔的雜湊，給伺服器
//   <out>/<chip>/merged.bin    整顆燒錄用（從位址 0）
//   <out>/<chip>/firmware.bin  無線更新用（只有主程式）
// 用法：node scripts/package-firmware.mjs <firmware/.pio/build> <輸出目錄>
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** PlatformIO 的建置目標 → ESP Web Tools 認得的晶片家族名稱。 */
export const CHIP_FAMILIES = { esp32: 'ESP32', esp32s3: 'ESP32-S3', esp32c3: 'ESP32-C3' };

export function readFirmwareVersion(root) {
  const header = readFileSync(join(root, 'firmware/lib/iotcore/src/iot_device.h'), 'utf8');
  const match = /#define\s+IOT_FIRMWARE_VERSION\s+"([^"]+)"/.exec(header);
  if (!match) throw new Error('在 iot_device.h 找不到 IOT_FIRMWARE_VERSION');
  return match[1];
}

export function packageFirmware(buildDir, outDir, version) {
  const chips = {};
  const builds = [];
  rmSync(outDir, { recursive: true, force: true });
  for (const [chip, chipFamily] of Object.entries(CHIP_FAMILIES)) {
    const merged = join(buildDir, chip, 'merged.bin');
    const app = join(buildDir, chip, 'firmware.bin');
    for (const file of [merged, app]) {
      if (!existsSync(file)) throw new Error(`找不到 ${file}，請先在 firmware/ 執行 pio run`);
    }
    mkdirSync(join(outDir, chip), { recursive: true });
    copyFileSync(merged, join(outDir, chip, 'merged.bin'));
    copyFileSync(app, join(outDir, chip, 'firmware.bin'));
    const appBytes = readFileSync(app);
    chips[chip] = { sha256: createHash('sha256').update(appBytes).digest('hex'), size: appBytes.length };
    builds.push({ chipFamily, parts: [{ path: `${chip}/merged.bin`, offset: 0 }] });
  }
  const manifest = { name: 'IOT Manager 通用韌體', version, new_install_prompt_erase: true, builds };
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  writeFileSync(join(outDir, 'info.json'), JSON.stringify({ version, chips }, null, 2) + '\n');
  return { manifest, info: { version, chips } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [buildDir, outDir] = process.argv.slice(2);
  if (!buildDir || !outDir) {
    console.error('用法：node scripts/package-firmware.mjs <firmware/.pio/build> <輸出目錄>');
    process.exit(2);
  }
  try {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..');
    const { info } = packageFirmware(buildDir, outDir, readFirmwareVersion(root));
    console.log(`已整理韌體 ${info.version}：${Object.keys(info.chips).join('、')} → ${outDir}`);
  } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  }
}
