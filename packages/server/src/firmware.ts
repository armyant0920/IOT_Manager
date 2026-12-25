import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface FirmwarePackage {
  version: string;
  chips: Record<string, { sha256: string; size: number }>;
}

/** 讀取韌體目錄（scripts/package-firmware.mjs 的輸出）；目錄不存在或不完整時回傳 undefined。 */
export function loadFirmware(dir: string | undefined): FirmwarePackage | undefined {
  if (!dir) return undefined;
  const infoPath = join(dir, 'info.json');
  if (!existsSync(infoPath) || !existsSync(join(dir, 'manifest.json'))) return undefined;
  try {
    const info = JSON.parse(readFileSync(infoPath, 'utf8')) as Partial<FirmwarePackage>;
    if (typeof info.version !== 'string' || typeof info.chips !== 'object' || info.chips === null) return undefined;
    return { version: info.version, chips: info.chips };
  } catch {
    return undefined;
  }
}
