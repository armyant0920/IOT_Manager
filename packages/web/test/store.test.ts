import { beforeEach, describe, expect, it } from 'vitest';
import { ApiFailure, request } from '../src/api';
import { applyLive, deviceById, saveComponents, state } from '../src/store';
import { makeDevice, mockFetch, resetStore } from './fixtures';

beforeEach(() => {
  resetStore();
  state.devices = [makeDevice()];
});

describe('applyLive', () => {
  it('元件狀態', () => {
    applyLive({ type: 'component.state', deviceId: 'd1', componentId: 'lamp', state: { on: true }, at: 9 });
    expect(deviceById('d1')!.states.lamp).toEqual({ state: { on: true }, updatedAt: 9 });
  });

  it('上線／離線', () => {
    applyLive({ type: 'device.online', deviceId: 'd1', online: false, at: 9 });
    expect(deviceById('d1')!.online).toBe(false);
  });

  it('刪除', () => {
    applyLive({ type: 'device.deleted', deviceId: 'd1', at: 9 });
    expect(state.devices).toEqual([]);
  });

  it('裝置有變更時重新抓取', async () => {
    const calls = mockFetch(() => ({ body: { device: makeDevice({ name: '新名字' }) } }));
    applyLive({ type: 'device.updated', deviceId: 'd1', at: 9 });
    await new Promise((r) => setTimeout(r));
    expect(calls).toEqual([{ method: 'GET', url: '/api/devices/d1', body: undefined }]);
    expect(deviceById('d1')!.name).toBe('新名字');
  });

  it('不認得的裝置不會出錯', () => {
    applyLive({ type: 'component.state', deviceId: 'ghost', componentId: 'x', state: {}, at: 9 });
    expect(state.devices).toHaveLength(1);
  });
});

describe('request', () => {
  it('失敗時帶出伺服器的白話訊息與問題清單', async () => {
    const issues = [{ severity: 'error', code: 'pin_capability', message: '這支腳不能用' }];
    mockFetch(() => ({ status: 422, body: { error: 'invalid_config', message: '設定有問題，尚未儲存。', issues } }));
    const err = await saveComponents('d1', []).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiFailure);
    expect(err).toMatchObject({ status: 422, code: 'invalid_config', message: '設定有問題，尚未儲存。', issues });
  });

  it('網路不通時給出可理解的訊息', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await expect(request('GET', '/api/devices')).rejects.toThrow('連不上伺服器');
  });
});
