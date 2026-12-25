import { beforeEach, describe, expect, it } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { getBoard, type ComponentConfig } from '@iot/core';
import AddComponentForm from '../src/components/AddComponentForm.vue';
import WiringDiagram from '../src/components/WiringDiagram.vue';
import WiringGuide from '../src/components/WiringGuide.vue';
import WiringView from '../src/components/WiringView.vue';
import { WIRE_COLORS } from '../src/diagram';
import { state } from '../src/store';
import { makeDevice, mockFetch, resetStore } from './fixtures';

beforeEach(resetStore);
const board = getBoard('esp32-devkitc-38')!;

describe('WiringDiagram', () => {
  it('畫出每支腳、每個元件與每條線', () => {
    const device = makeDevice();
    const w = mount(WiringDiagram, { props: { board, components: device.config.components, labels: { lamp: '客廳的燈' } } });
    expect(w.findAll('[data-pin]')).toHaveLength(38);
    expect(w.findAll('[data-diagram-component]')).toHaveLength(5);
    // lamp（繼電器）三條線：電源、接地、訊號。
    for (const t of ['vcc', 'gnd', 'in']) expect(w.find(`[data-wire="lamp/${t}"]`).exists(), t).toBe(true);
    expect(w.get('[data-wire="lamp/vcc"]').attributes('stroke')).toBe(WIRE_COLORS.power_5v);
    expect(w.get('[data-wire="room/vcc"]').attributes('stroke')).toBe(WIRE_COLORS.power_3v3);
    expect(w.get('[data-diagram-component="lamp"]').text()).toContain('客廳的燈');
    // 接腳圓點的顏色與它接的電壓一致。
    expect(w.get('[data-terminal="room/vcc"] circle').attributes('fill')).toBe(WIRE_COLORS.power_3v3);
    expect(w.get('[data-terminal="lamp/vcc"] circle').attributes('fill')).toBe(WIRE_COLORS.power_5v);
  });

  it('點腳位、接腳、元件會通知上層', async () => {
    const device = makeDevice();
    const w = mount(WiringDiagram, { props: { board, components: device.config.components, labels: {} } });
    await w.get('[data-pin="26"]').trigger('click');
    expect(w.emitted('pin')![0]![0]).toMatchObject({ kind: 'gpio', gpio: 26 });
    await w.get('[data-terminal="lamp/in"]').trigger('click');
    expect(w.emitted('terminal')![0]).toMatchObject(['lamp', { id: 'in', kind: 'signal' }]);
    await w.get('[aria-label="元件 lamp"]').trigger('click');
    expect(w.emitted('component')![0]).toEqual(['lamp']);
  });

  it('選腳位模式：依可用性標示每支訊號腳，並寫進無障礙名稱', () => {
    const w = mount(WiringDiagram, {
      props: {
        board,
        components: [],
        labels: {},
        picking: { componentId: 'x', terminalId: 'in' },
        choices: [
          { gpio: 26, label: '26', status: 'ok' },
          { gpio: 12, label: '12', status: 'warning', reason: 'r' },
          { gpio: 34, label: '34', status: 'error', reason: 'r' },
        ],
      },
    });
    expect(w.get('[data-pin="26"]').classes()).toContain('pick-ok');
    expect(w.get('[data-pin="12"]').classes()).toContain('pick-warning');
    expect(w.get('[data-pin="34"]').classes()).toContain('pick-error');
    expect(w.get('[data-pin="5V"]').classes()).toContain('pick-na');
    expect(w.get('[data-pin="26"]').attributes('aria-label')).toBe('板子的腳 26（可用）');
    expect(w.get('[data-pin="34"]').attributes('aria-label')).toBe('板子的腳 34（不能用）');
    expect(w.get('[data-pin="5V"]').attributes('aria-label')).toBe('板子的腳 5V（不是訊號腳）');
  });
});

describe('WiringGuide', () => {
  it('列出事前提醒、每個元件的步驟與注意事項', () => {
    const device = makeDevice({ labels: { lamp: '客廳的燈' } });
    const w = mount(WiringGuide, { props: { board, components: device.config.components, labels: device.labels } });
    expect(w.text()).toContain('接線前先把板子的 USB 線拔掉');
    const lamp = w.get('[data-guide="lamp"]');
    expect(lamp.findAll('ol li')).toHaveLength(3);
    expect(lamp.text()).toContain('把「客廳的燈」上標示 IN 的腳，接到板子上標示「26」的腳');
    expect(lamp.text()).toContain('市電');
    expect(w.findAll('[data-guide]')).toHaveLength(5);
  });
});

describe('AddComponentForm：稍後在圖上點選', () => {
  it('不選腳位就送出 → 交出草稿，不呼叫伺服器', async () => {
    const calls = mockFetch();
    const w = mount(AddComponentForm, { props: { device: makeDevice(), allowPick: true } });
    await w.get('select[name=type]').setValue('relay');
    await w.get('input[name=label]').setValue('電風扇');
    expect(w.get('button[type=submit]').text()).toBe('到圖上選腳位');
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(calls).toEqual([]);
    expect(w.emitted('pick')).toEqual([[{ id: 'relay1', type: 'relay', pins: {}, options: { activeLow: true } }, '電風扇']]);
  });

  it('直接選了腳位 → 儲存，並帶上名稱', async () => {
    const device = makeDevice({ labels: { lamp: '客廳的燈' } });
    const calls = mockFetch(() => ({ body: { device, issues: [] } }));
    const w = mount(AddComponentForm, { props: { device, allowPick: true } });
    await w.get('select[name=type]').setValue('relay');
    await w.get('input[name=label]').setValue('電風扇');
    await w.get('select[name=pin-signal]').setValue('33');
    expect(w.get('button[type=submit]').text()).toBe('接上');
    await w.get('form').trigger('submit');
    await flushPromises();
    expect((calls[0]!.body as { labels: unknown }).labels).toEqual({ lamp: '客廳的燈', relay1: '電風扇' });
    expect(w.emitted('pick')).toBeUndefined();
  });
});

describe('WiringView', () => {
  const draftOf = (component: ComponentConfig, label = '') => ({ component, label });

  function view(extra: Record<string, unknown> = {}) {
    const device = makeDevice();
    state.devices = [device];
    return mount(WiringView, { props: { device: state.devices[0]!, ...extra } });
  }

  it('點腳位顯示說明；點電源接腳說明不需自己接', async () => {
    const w = view();
    await w.get('[data-pin="26"]').trigger('click');
    expect(w.get('[data-testid=pin-info]').text()).toContain('目前接著：lamp');
    await w.get('[data-terminal="lamp/vcc"]').trigger('click');
    expect(w.get('[role=status]').text()).toContain('自動安排');
    expect(w.find('[data-testid=pin-info]').exists()).toBe(false);
  });

  it('有草稿時進入選腳位；接錯種類的腳、不能用的腳都不會送出', async () => {
    const calls = mockFetch();
    const w = view({ draft: draftOf({ id: 'fan', type: 'relay', pins: {}, options: { activeLow: true } }, '電風扇') });
    expect(w.get('.pickbar').text()).toContain('「電風扇」的 IN');
    expect(w.find('[data-diagram-component="fan"]').exists()).toBe(true);
    await w.get('[data-pin="5V"]').trigger('click');
    expect(w.get('[role=alert]').text()).toContain('5V 電源腳');
    await w.get('[data-pin="35"]').trigger('click');
    expect(w.get('[role=alert]').text()).toContain('只能讀取訊號');
    await w.get('[data-pin="26"]').trigger('click');
    expect(w.get('[role=alert]').text()).toContain('已經被「lamp」使用');
    expect(calls).toEqual([]);
  });

  it('要注意的腳先確認；確認後才送出', async () => {
    const calls = mockFetch((call) => ({ body: { device: makeDevice(), issues: [], echo: call.body } }));
    const w = view({ draft: draftOf({ id: 'fan', type: 'relay', pins: {}, options: { activeLow: true } }) });
    await w.get('[data-pin="12"]').trigger('click');
    expect(w.get('[role=alertdialog]').text()).toContain('開機');
    expect(calls).toEqual([]);
    await w.get('[role=alertdialog] button.primary').trigger('click');
    await flushPromises();
    expect(calls).toHaveLength(1);
    const sent = (calls[0]!.body as { components: ComponentConfig[] }).components;
    expect(sent.at(-1)).toEqual({ id: 'fan', type: 'relay', pins: { signal: 12 }, options: { activeLow: true } });
  });

  it('改接：點訊號接腳再點新腳位，只改那一個元件的那支腳', async () => {
    const calls = mockFetch(() => ({ body: { device: makeDevice(), issues: [] } }));
    const w = view();
    await w.get('[data-terminal="lamp/in"]').trigger('click');
    expect(w.get('.pickbar').text()).toContain('「lamp」的 IN');
    await w.get('[data-pin="33"]').trigger('click');
    await flushPromises();
    const sent = (calls[0]!.body as { components: ComponentConfig[] }).components;
    expect(sent).toHaveLength(5);
    expect(sent.find((c) => c.id === 'lamp')!.pins).toEqual({ signal: 33 });
    expect(sent.find((c) => c.id === 'door')!.pins).toEqual({ signal: 27 });
    expect(calls[0]!.body).not.toHaveProperty('labels');
  });

  it('支援的板子提供 Wokwi 模擬檔下載連結；不支援的不顯示', () => {
    const w = view();
    expect(w.get('a[download]').attributes('href')).toBe('/api/devices/d1/wokwi');
    const mini = makeDevice({ boardId: 'esp32-c3-supermini', config: { version: 1, components: [{ id: 'led', type: 'relay', pins: { signal: 4 }, options: { activeLow: true } }] } });
    state.devices = [mini];
    expect(mount(WiringView, { props: { device: state.devices[0]! } }).find('a[download]').exists()).toBe(false);
  });

  it('取消選腳位會丟掉草稿', async () => {
    const w = view({ draft: draftOf({ id: 'fan', type: 'relay', pins: {}, options: {} }) });
    await w.get('.pickbar button').trigger('click');
    expect(w.emitted('update:draft')).toEqual([[undefined]]);
  });

  it('伺服器拒絕時顯示原因', async () => {
    mockFetch(() => ({ status: 422, body: { error: 'invalid_config', message: '設定有問題，尚未儲存。', issues: [{ severity: 'error', code: 'pin_conflict', message: '這支腳已被占用。' }] } }));
    const w = view();
    await w.get('[data-terminal="lamp/in"]').trigger('click');
    await w.get('[data-pin="33"]').trigger('click');
    await flushPromises();
    expect(w.get('[role=alert]').text()).toContain('尚未儲存');
    expect(w.get('[role=alert]').text()).toContain('這支腳已被占用');
  });
});
