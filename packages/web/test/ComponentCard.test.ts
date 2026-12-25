import { beforeEach, describe, expect, it } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import type { DeviceView } from '@iot/core';
import ComponentCard from '../src/components/ComponentCard.vue';
import { makeDevice, mockFetch, resetStore } from './fixtures';

beforeEach(resetStore);

function card(device: DeviceView, componentId: string) {
  const component = device.config.components.find((c) => c.id === componentId)!;
  return mount(ComponentCard, { props: { device, component } });
}

describe('繼電器', () => {
  it('顯示狀態，按下開關送出指令', async () => {
    const calls = mockFetch();
    const w = card(makeDevice(), 'lamp');
    expect(w.get('[data-testid=relay-state]').text()).toBe('關');
    expect(w.text()).toContain('繼電器 · 腳位 26');
    const toggle = w.get('[role=switch]');
    expect(toggle.attributes('aria-checked')).toBe('false');
    await toggle.trigger('click');
    expect(calls).toEqual([
      { method: 'POST', url: '/api/devices/d1/components/lamp/commands', body: { name: 'set', args: { on: true } } },
    ]);
  });

  it('離線時不能操作，並說明顯示的是最後狀態', () => {
    const w = card(makeDevice({ runtime: 'real', online: false }), 'lamp');
    expect(w.get('[role=switch]').attributes('disabled')).toBeDefined();
    expect(w.text()).toContain('裝置離線');
  });

  it('指令失敗時顯示伺服器的說明', async () => {
    mockFetch(() => ({ status: 409, body: { error: 'device_offline', message: '「客廳」目前不在線上，指令沒有送出。' } }));
    const w = card(makeDevice(), 'lamp');
    await w.get('[role=switch]').trigger('click');
    await flushPromises();
    expect(w.get('[role=alert]').text()).toContain('指令沒有送出');
    expect(w.get('[role=switch]').attributes('disabled')).toBeUndefined();
  });
});

describe('感測器', () => {
  it('顯示溫溼度與類比讀值', () => {
    const device = makeDevice();
    const room = card(device, 'room');
    expect(room.get('[data-testid=temperature]').text()).toBe('23.5 °C');
    expect(room.get('[data-testid=humidity]').text()).toBe('61 %');
    expect(card(device, 'soil').get('[data-testid=analog-percent]').text()).toBe('25 %');
  });

  it('虛擬板提供模擬控制；實體板沒有', async () => {
    const calls = mockFetch();
    const virtual = card(makeDevice(), 'door');
    await virtual.get('button.sim').trigger('click');
    expect(calls).toEqual([
      { method: 'POST', url: '/api/devices/d1/components/door/simulate', body: { values: { on: true } } },
    ]);
    const real = makeDevice({ runtime: 'real' });
    for (const id of ['door', 'room', 'soil']) expect(card(real, id).find('.simbox').exists(), id).toBe(false);
  });

  it('拖動模擬滑桿送出新數值', async () => {
    const calls = mockFetch();
    const w = card(makeDevice(), 'soil');
    const slider = w.get('input[type=range]');
    await slider.setValue('80');
    await slider.trigger('change');
    expect(calls[0]).toEqual({ method: 'POST', url: '/api/devices/d1/components/soil/simulate', body: { values: { ratio: 0.8 } } });
  });

  it('致動器沒有模擬控制', () => {
    const device = makeDevice();
    for (const id of ['lamp', 'bell']) expect(card(device, id).find('.simbox').exists(), id).toBe(false);
  });
});

describe('其他', () => {
  it('還沒收到狀態時顯示等待', () => {
    const w = card(makeDevice({ states: {} }), 'lamp');
    expect(w.text()).toContain('等待裝置回報');
    expect(w.find('[role=switch]').exists()).toBe(false);
  });

  it('蜂鳴器送出響一聲', async () => {
    const calls = mockFetch();
    const w = card(makeDevice(), 'bell');
    await w.get('button:not(.link)').trigger('click');
    expect(calls[0]!.body).toEqual({ name: 'beep', args: { durationMs: 1000 } });
  });

  it('按移除會通知上層', async () => {
    const w = card(makeDevice(), 'lamp');
    await w.get('button.link').trigger('click');
    expect(w.emitted('remove')).toHaveLength(1);
  });
});
