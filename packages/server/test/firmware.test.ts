// 韌體檔的提供、伺服器資訊與無線更新指令。
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { MqttClient } from 'mqtt';
// 打包腳本是純 JavaScript；測試直接呼叫它來產生和正式環境相同的目錄。
// @ts-expect-error 沒有型別宣告
import { packageFirmware, readFirmwareVersion } from '../../../scripts/package-firmware.mjs';
import { loadFirmware } from '../src/firmware.js';
import { connectDevice, createTestApp, waitFor, type TestApp } from './helpers.js';

const BOARD = 'esp32-devkitc-38';
let root: string;
let firmwareDir: string;
let t: TestApp;
const clients: MqttClient[] = [];

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'iot-fw-'));
  const build = join(root, 'build');
  for (const chip of ['esp32', 'esp32s3', 'esp32c3']) {
    mkdirSync(join(build, chip), { recursive: true });
    writeFileSync(join(build, chip, 'merged.bin'), `merged-${chip}`);
    writeFileSync(join(build, chip, 'firmware.bin'), `app-${chip}`);
  }
  firmwareDir = join(root, 'dist');
  packageFirmware(build, firmwareDir, '0.2.0');
});
afterAll(() => rmSync(root, { recursive: true, force: true }));
afterEach(async () => {
  for (const c of clients.splice(0)) c.end(true);
  await t?.close();
});

describe('打包腳本', () => {
  it('產生 ESP Web Tools 的 manifest 與各晶片的檔案、雜湊', () => {
    const manifest = JSON.parse(readFileSync(join(firmwareDir, 'manifest.json'), 'utf8'));
    expect(manifest.version).toBe('0.2.0');
    expect(manifest.new_install_prompt_erase).toBe(true);
    expect(manifest.builds).toEqual([
      { chipFamily: 'ESP32', parts: [{ path: 'esp32/merged.bin', offset: 0 }] },
      { chipFamily: 'ESP32-S3', parts: [{ path: 'esp32s3/merged.bin', offset: 0 }] },
      { chipFamily: 'ESP32-C3', parts: [{ path: 'esp32c3/merged.bin', offset: 0 }] },
    ]);
    const info = loadFirmware(firmwareDir)!;
    expect(info.version).toBe('0.2.0');
    expect(info.chips.esp32).toEqual({ sha256: createHash('sha256').update('app-esp32').digest('hex'), size: 9 });
    expect(readFileSync(join(firmwareDir, 'esp32s3/merged.bin'), 'utf8')).toBe('merged-esp32s3');
  });

  it('缺檔時說明要先建置', () => {
    expect(() => packageFirmware(join(root, 'nope'), join(root, 'out2'), '1')).toThrow(/pio run/);
  });

  it('版本號取自韌體原始碼', () => {
    expect(readFirmwareVersion(join(import.meta.dirname, '../../..'))).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('目錄不存在或不完整時視為沒有韌體', () => {
    expect(loadFirmware(undefined)).toBeUndefined();
    expect(loadFirmware(join(root, 'nope'))).toBeUndefined();
    const broken = join(root, 'broken');
    mkdirSync(broken);
    writeFileSync(join(broken, 'info.json'), 'not json');
    writeFileSync(join(broken, 'manifest.json'), '{}');
    expect(loadFirmware(broken)).toBeUndefined();
  });
});

describe('提供韌體檔', () => {
  it('manifest 與韌體檔不需登入即可下載（板子更新時沒有登入身分）', async () => {
    t = await createTestApp({ firmwareDir });
    const manifest = await t.app.inject({ url: '/firmware/manifest.json' });
    expect(manifest.statusCode).toBe(200);
    expect(manifest.json().builds).toHaveLength(3);
    const bin = await t.app.inject({ url: '/firmware/esp32/firmware.bin' });
    expect(bin.statusCode).toBe(200);
    expect(bin.body).toBe('app-esp32');
    expect((await t.app.inject({ url: '/firmware/../package.json' })).statusCode).not.toBe(200);
    expect((await t.api('GET', '/api/firmware')).body).toEqual({ available: true, version: '0.2.0', chips: ['esp32', 'esp32s3', 'esp32c3'] });
  });

  it('沒有韌體目錄時：API 回報不可用，/firmware 不存在', async () => {
    t = await createTestApp();
    expect((await t.api('GET', '/api/firmware')).body).toEqual({ available: false, version: null, chips: [] });
    expect((await t.app.inject({ url: '/firmware/manifest.json' })).statusCode).toBe(404);
  });
});

describe('伺服器資訊', () => {
  it('回報 MQTT 埠與指定的對外位址；需登入', async () => {
    t = await createTestApp({ mqttPort: 0, publicHost: '192.168.1.10' });
    const { body } = await t.api('GET', '/api/server-info');
    expect(body.mqttPort).toBe(t.app.broker.port);
    expect(body.publicHost).toBe('192.168.1.10');
    expect(Array.isArray(body.addresses)).toBe(true);
    expect((await t.app.inject({ url: '/api/server-info' })).statusCode).toBe(401);
  });
});

describe('無線更新', () => {
  async function realBoard(hello: object | undefined, host?: string) {
    await t.api('POST', '/api/devices', { name: '客廳', boardId: BOARD, id: 'd1' });
    const { body } = await t.api('POST', '/api/devices/d1/runtime', { runtime: 'real', ...(host ? { host } : {}) });
    const client = await connectDevice(t.app.broker.port!, 'd1', body.token);
    clients.push(client);
    const received: string[] = [];
    client.on('message', (_t, payload) => received.push(payload.toString()));
    await client.subscribeAsync('iot/d1/ota', { qos: 1 });
    if (hello) {
      client.publish('iot/d1/hello', JSON.stringify(hello), { qos: 1 });
      await waitFor(async () => (await t.api('GET', '/api/devices/d1')).body.device.hello, '報到');
    }
    return received;
  }
  const HELLO = { contractVersion: 1, firmware: '0.1.0', chip: 'esp32', components: ['relay'] };

  it('送出下載網址、雜湊與版本；網址用板子開通時的伺服器位址', async () => {
    t = await createTestApp({ mqttPort: 0, firmwareDir, port: 3000 });
    const received = await realBoard(HELLO, '192.168.1.10');
    expect((await t.api('GET', '/api/devices/d1')).body.device.serverHost).toBe('192.168.1.10');
    const res = await t.api('POST', '/api/devices/d1/ota');
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ version: '0.2.0' });
    const message = JSON.parse(await waitFor(() => received[0], '收到更新指令'));
    expect(message).toEqual({
      url: 'http://192.168.1.10:3000/firmware/esp32/firmware.bin',
      sha256: createHash('sha256').update('app-esp32').digest('hex'),
      version: '0.2.0',
    });
  });

  it('沒記錄開通位址時改用 PUBLIC_HOST；兩者都沒有則拒絕並說明', async () => {
    t = await createTestApp({ mqttPort: 0, firmwareDir, publicHost: 'iot.home' });
    const received = await realBoard(HELLO);
    expect((await t.api('POST', '/api/devices/d1/ota')).status).toBe(202);
    expect(JSON.parse(await waitFor(() => received[0], '收到')).url).toBe('http://iot.home:3000/firmware/esp32/firmware.bin');
    await t.close();
    for (const c of clients.splice(0)) c.end(true);

    t = await createTestApp({ mqttPort: 0, firmwareDir });
    await realBoard(HELLO);
    const res = await t.api('POST', '/api/devices/d1/ota');
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('unknown_host');
    expect(res.body.message).toContain('重新開通');
  });

  it('各種不能更新的情況都有白話說明', async () => {
    t = await createTestApp({ mqttPort: 0, firmwareDir });
    await t.api('POST', '/api/devices', { name: '虛擬', boardId: BOARD, id: 'v1' });
    expect((await t.api('POST', '/api/devices/v1/ota')).body.error).toBe('not_real');
    await t.api('POST', '/api/devices', { name: '離線', boardId: BOARD, id: 'off' });
    await t.api('POST', '/api/devices/off/runtime', { runtime: 'real', host: 'h' });
    expect((await t.api('POST', '/api/devices/off/ota')).body.error).toBe('device_offline');
    expect((await t.api('POST', '/api/devices/nope/ota')).status).toBe(404);

    // 已是最新版。
    await realBoard({ ...HELLO, firmware: '0.2.0' }, '192.168.1.10');
    const latest = await t.api('POST', '/api/devices/d1/ota');
    expect(latest.body.error).toBe('up_to_date');
    expect(latest.body.message).toContain('0.2.0');
  });

  it('沒有適用晶片的韌體、還沒報到、伺服器沒有韌體', async () => {
    t = await createTestApp({ mqttPort: 0, firmwareDir });
    await realBoard({ ...HELLO, chip: 'esp8266' }, 'h');
    expect((await t.api('POST', '/api/devices/d1/ota')).body.error).toBe('unsupported_chip');
    await t.close();
    for (const c of clients.splice(0)) c.end(true);

    t = await createTestApp({ mqttPort: 0, firmwareDir });
    await realBoard(undefined, 'h');
    expect((await t.api('POST', '/api/devices/d1/ota')).body.error).toBe('no_hello');
    await t.close();
    for (const c of clients.splice(0)) c.end(true);

    t = await createTestApp({ mqttPort: 0 });
    await realBoard(HELLO, 'h');
    expect((await t.api('POST', '/api/devices/d1/ota')).body.error).toBe('no_firmware');
  });
});

describe('開通位址', () => {
  it('轉為實體時記錄；轉回虛擬時清除；格式不對被拒絕', async () => {
    t = await createTestApp();
    await t.api('POST', '/api/devices', { name: 'a', boardId: BOARD, id: 'd1' });
    expect((await t.api('POST', '/api/devices/d1/runtime', { runtime: 'real', host: 'http://evil/' })).status).toBe(400);
    let d = (await t.api('POST', '/api/devices/d1/runtime', { runtime: 'real', host: '192.168.1.10' })).body.device;
    expect(d.serverHost).toBe('192.168.1.10');
    // 只換發權杖、沒帶位址 → 沿用。
    d = (await t.api('POST', '/api/devices/d1/runtime', { runtime: 'real' })).body.device;
    expect(d.serverHost).toBe('192.168.1.10');
    d = (await t.api('POST', '/api/devices/d1/runtime', { runtime: 'virtual' })).body.device;
    expect(d.serverHost).toBeNull();
  });
});
