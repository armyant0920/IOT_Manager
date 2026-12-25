import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import type { DeviceView } from '@iot/core';
import BoardView from '../src/components/BoardView.vue';
import type { SerialPortLike } from '../src/serial';
import { state } from '../src/store';
import { makeDevice, mockFetch, resetStore, type FetchCall } from './fixtures';

const STATUS = '{"iot":{"firmware":"0.1.0","chip":"esp32","provisioned":false}}';
const INFO = {
  '/api/firmware': { available: true, version: '0.2.0', chips: ['esp32', 'esp32s3', 'esp32c3'] },
  '/api/server-info': { mqttPort: 1883, publicHost: null, addresses: ['172.17.0.2'] },
};

/** 假的序列埠：扮演已燒好韌體的板子，並記下收到的設定。 */
function fakeSerial(opts: { reject?: string } = {}) {
  const received: string[] = [];
  const port: SerialPortLike = {
    readable: null,
    writable: null,
    async open() {
      let push: (s: string) => void = () => {};
      port.readable = new ReadableStream<Uint8Array>({ start: (c) => void (push = (s) => c.enqueue(new TextEncoder().encode(s))) });
      port.writable = new WritableStream<Uint8Array>({
        write(chunk) {
          for (const line of new TextDecoder().decode(chunk).split('\n').filter(Boolean)) {
            received.push(line);
            if (line.includes('"status"')) push(`${STATUS}\n`);
            if (line.includes('"provision"')) push(opts.reject ? `{"provisioned":false,"error":"${opts.reject}"}\n` : '{"provisioned":true}\n');
          }
        },
      });
    },
    async close() {},
  };
  const requestPort = vi.fn(async () => port);
  vi.stubGlobal('navigator', { serial: { requestPort } });
  return { received, requestPort };
}

function mountWith(device: DeviceView, respond: (call: FetchCall) => { status?: number; body?: unknown } | undefined = () => undefined) {
  state.devices = [device];
  const calls = mockFetch((call) => {
    const custom = respond(call);
    if (custom) return custom;
    if (call.url in INFO) return { body: INFO[call.url as keyof typeof INFO] };
    if (call.url.endsWith('/runtime')) {
      const runtime = (call.body as { runtime: 'virtual' | 'real'; host?: string }).runtime;
      return { body: { device: { ...device, runtime, online: false, hasToken: runtime === 'real', serverHost: (call.body as { host?: string }).host ?? null }, ...(runtime === 'real' ? { token: 'tok-0123456789abcdef' } : {}) } };
    }
    return undefined;
  });
  const wrapper = mount(BoardView, { props: { device: state.devices[0]! } });
  return { wrapper, calls };
}

async function toConnectStep(wrapper: ReturnType<typeof mount>) {
  await flushPromises();
  await wrapper.get('[data-testid=board-status] button.primary').trigger('click');
  await wrapper.findAll('[data-testid=wizard] button').find((b) => b.text() === '已經接好，下一步')!.trigger('click');
  await wrapper.findAll('[data-testid=wizard] button').find((b) => b.text() === '已經燒好，下一步')!.trigger('click');
}

beforeEach(resetStore);
afterEach(() => vi.unstubAllGlobals());

describe('虛擬板', () => {
  it('說明目前是虛擬板，並提供「搬到實體板」；流程依序為 接線 → 燒錄 → 連線設定', async () => {
    fakeSerial();
    const { wrapper } = mountWith(makeDevice());
    await flushPromises();
    expect(wrapper.get('[data-testid=board-status]').text()).toContain('目前是虛擬板');
    await wrapper.get('button.primary').trigger('click');
    expect(wrapper.get('[aria-current=step]').text()).toBe('接線');
    expect(wrapper.text()).toContain('這塊板子設定了 5 個元件');
    await wrapper.findAll('button').find((b) => b.text() === '去看接線清單')!.trigger('click');
    expect(wrapper.emitted('wiring')).toHaveLength(1);
    await wrapper.findAll('button').find((b) => b.text() === '已經接好，下一步')!.trigger('click');
    expect(wrapper.get('[aria-current=step]').text()).toBe('燒錄韌體');
    const install = wrapper.get('esp-web-install-button');
    expect(install.attributes('manifest')).toBe('/firmware/manifest.json');
    expect(install.text()).toContain('燒錄韌體 0.2.0');
  });

  it('伺服器沒有韌體檔、或沒有這種晶片的韌體時，說明原因而不顯示燒錄按鈕', async () => {
    fakeSerial();
    const { wrapper } = mountWith(makeDevice(), (call) => (call.url === '/api/firmware' ? { body: { available: false, version: null, chips: [] } } : undefined));
    await flushPromises();
    await wrapper.get('button.primary').trigger('click');
    await wrapper.findAll('button').find((b) => b.text() === '已經接好，下一步')!.trigger('click');
    expect(wrapper.text()).toContain('這台伺服器上沒有韌體檔');
    expect(wrapper.find('esp-web-install-button').exists()).toBe(false);
  });
});

describe('寫入連線設定', () => {
  it('選好序列埠才切換成實體並核發權杖；設定寫進板子；WiFi 密碼不送到伺服器', async () => {
    const serial = fakeSerial();
    const { wrapper, calls } = mountWith(makeDevice());
    await toConnectStep(wrapper);
    // Docker 內偵測到的位址不能直接用，所以不自動填入；localhost 也不行。
    expect((wrapper.get('input[name=host]').element as HTMLInputElement).value).toBe('');
    await wrapper.get('input[name=ssid]').setValue('MyHome');
    await wrapper.get('input[name=wifi-password]').setValue('super-secret-wifi');
    await wrapper.get('input[name=host]').setValue('192.168.1.10');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('等板子連上來'), { timeout: 3000 });

    expect(serial.requestPort).toHaveBeenCalledTimes(1);
    const runtimeCall = calls.find((c) => c.url.endsWith('/runtime'))!;
    expect(runtimeCall.body).toEqual({ runtime: 'real', host: '192.168.1.10' });
    const provision = JSON.parse(serial.received.find((l) => l.includes('"provision"'))!).provision;
    expect(provision).toEqual({ ssid: 'MyHome', password: 'super-secret-wifi', host: '192.168.1.10', port: 1883, deviceId: 'd1', token: 'tok-0123456789abcdef' });
    // WiFi 密碼沒有出現在任何送往伺服器的請求中。
    expect(JSON.stringify(calls)).not.toContain('super-secret-wifi');
    expect(JSON.stringify(calls)).not.toContain('MyHome');
  });

  it('填 localhost 或帶 http:// 會被擋下並說明，且不會切換裝置', async () => {
    const serial = fakeSerial();
    const { wrapper, calls } = mountWith(makeDevice());
    await toConnectStep(wrapper);
    await wrapper.get('input[name=ssid]').setValue('MyHome');
    for (const [value, hint] of [['localhost', '板子連不到'], ['http://192.168.1.10', '不要包含 http://']] as const) {
      await wrapper.get('input[name=host]').setValue(value);
      await wrapper.get('form').trigger('submit');
      await flushPromises();
      expect(wrapper.get('[role=alert]').text()).toContain(hint);
    }
    expect(serial.requestPort).not.toHaveBeenCalled();
    expect(calls.some((c) => c.url.endsWith('/runtime'))).toBe(false);
  });

  it('使用者沒選序列埠 → 不切換裝置', async () => {
    fakeSerial();
    (navigator as unknown as { serial: { requestPort: unknown } }).serial.requestPort = vi.fn(async () => {
      throw new DOMException('No port selected', 'NotFoundError');
    });
    const { wrapper, calls } = mountWith(makeDevice());
    await toConnectStep(wrapper);
    await wrapper.get('input[name=ssid]').setValue('MyHome');
    await wrapper.get('input[name=host]').setValue('192.168.1.10');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[role=alert]').text()).toContain('沒有選擇序列埠');
    expect(calls.some((c) => c.url.endsWith('/runtime'))).toBe(false);
  });

  it('板子拒絕設定時顯示原因，停留在這一步可以重試', async () => {
    fakeSerial({ reject: 'ssid must be 1-32 bytes' });
    const { wrapper } = mountWith(makeDevice());
    await toConnectStep(wrapper);
    await wrapper.get('input[name=ssid]').setValue('MyHome');
    await wrapper.get('input[name=host]').setValue('192.168.1.10');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.find('[role=alert]').exists()).toBe(true), { timeout: 3000 });
    expect(wrapper.get('[role=alert]').text()).toContain('WiFi 名稱太長或是空的');
    expect(wrapper.get('[aria-current=step]').text()).toBe('連線設定');
  });

  it('瀏覽器不支援序列埠時，改為顯示設定字串讓使用者自己送', async () => {
    vi.stubGlobal('navigator', {});
    const { wrapper } = mountWith(makeDevice());
    await toConnectStep(wrapper);
    await wrapper.get('input[name=ssid]').setValue('MyHome');
    await wrapper.get('input[name=host]').setValue('192.168.1.10');
    expect(wrapper.get('button[type=submit]').text()).toBe('產生設定字串');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    const line = (wrapper.get('textarea').element as HTMLTextAreaElement).value;
    expect(JSON.parse(line).provision).toMatchObject({ ssid: 'MyHome', host: '192.168.1.10', deviceId: 'd1', token: 'tok-0123456789abcdef' });
    expect(wrapper.text()).toContain('不要貼到別的地方');
  });

  it('板子上線後顯示完成', async () => {
    fakeSerial();
    const { wrapper } = mountWith(makeDevice());
    await toConnectStep(wrapper);
    await wrapper.get('input[name=ssid]').setValue('MyHome');
    await wrapper.get('input[name=host]').setValue('192.168.1.10');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('等板子連上來'), { timeout: 3000 });
    // 切換後商店裡的裝置物件已換新（真實頁面中由上層元件帶入）；接著實體板連上來。
    await wrapper.setProps({ device: state.devices[0]! });
    expect(state.devices[0]!.runtime).toBe('real');
    state.devices[0]!.online = true;
    await flushPromises();
    expect(wrapper.text()).toContain('完成：實體板已經上線');
  });
});

describe('實體板', () => {
  const real = (patch: Partial<DeviceView> = {}) =>
    makeDevice({ runtime: 'real', hasToken: true, online: true, serverHost: '192.168.1.10', hello: { contractVersion: 1, firmware: '0.1.0', chip: 'esp32', components: [] }, ...patch });

  it('顯示狀態與韌體版本；有新版時可無線更新', async () => {
    const { wrapper, calls } = mountWith(real(), (call) => (call.url.endsWith('/ota') ? { status: 202, body: { version: '0.2.0' } } : undefined));
    await flushPromises();
    expect(wrapper.get('[data-testid=firmware-version]').text()).toBe('0.1.0');
    expect(wrapper.text()).toContain('有新的韌體 0.2.0');
    await wrapper.findAll('button').find((b) => b.text() === '無線更新韌體')!.trigger('click');
    await flushPromises();
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/devices/d1/ota')).toBe(true);
    expect(wrapper.get('[role=status]').text()).toContain('已通知板子更新到 0.2.0');
  });

  it('已是最新版或離線時不顯示更新', async () => {
    const latest = mountWith(real({ hello: { contractVersion: 1, firmware: '0.2.0', chip: 'esp32', components: [] } }));
    await flushPromises();
    expect(latest.wrapper.text()).not.toContain('無線更新韌體');
    const offline = mountWith(real({ online: false }));
    await flushPromises();
    expect(offline.wrapper.text()).not.toContain('無線更新韌體');
    expect(offline.wrapper.text()).toContain('板子離線時');
  });

  it('更新失敗時顯示伺服器的說明', async () => {
    const { wrapper } = mountWith(real(), (call) => (call.url.endsWith('/ota') ? { status: 409, body: { error: 'unknown_host', message: '請重新開通一次這塊板子。' } } : undefined));
    await flushPromises();
    await wrapper.findAll('button').find((b) => b.text() === '無線更新韌體')!.trigger('click');
    await flushPromises();
    expect(wrapper.get('[role=alert]').text()).toContain('重新開通');
  });

  it('切回虛擬板要先確認', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const { wrapper, calls } = mountWith(real());
    await flushPromises();
    const back = wrapper.findAll('button').find((b) => b.text() === '切回虛擬板')!;
    await back.trigger('click');
    expect(calls.some((c) => c.url.endsWith('/runtime'))).toBe(false);
    confirm.mockReturnValue(true);
    await back.trigger('click');
    await flushPromises();
    expect(calls.find((c) => c.url.endsWith('/runtime'))!.body).toEqual({ runtime: 'virtual' });
  });
});
