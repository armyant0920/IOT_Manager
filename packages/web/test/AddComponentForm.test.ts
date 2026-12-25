import { beforeEach, describe, expect, it } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import AddComponentForm from '../src/components/AddComponentForm.vue';
import { makeDevice, mockFetch, resetStore } from './fixtures';

beforeEach(resetStore);

const optionFor = (w: ReturnType<typeof mount>, select: string, value: number) =>
  w.get(`select[name=${select}]`).findAll('option').find((o) => o.attributes('value') === String(value))!;

describe('接上元件的表單', () => {
  it('自動建議不重複的代號，並帶入選項預設值', async () => {
    const device = makeDevice();
    device.config.components.push({ id: 'relay1', type: 'relay', pins: { signal: 32 }, options: { activeLow: true } });
    const w = mount(AddComponentForm, { props: { device } });
    await w.get('select[name=type]').setValue('relay');
    expect((w.get('input[name=id]').element as HTMLInputElement).value).toBe('relay2');
    expect((w.get('input[name=option-activeLow]').element as HTMLInputElement).checked).toBe(true);
  });

  it('不能用的腳被停用：只能輸入的腳、已被占用的腳', async () => {
    const w = mount(AddComponentForm, { props: { device: makeDevice() } });
    await w.get('select[name=type]').setValue('relay');
    expect(optionFor(w, 'pin-signal', 33).attributes('disabled')).toBeUndefined();
    expect(optionFor(w, 'pin-signal', 34).attributes('disabled')).toBeDefined();
    expect(optionFor(w, 'pin-signal', 34).text()).toContain('不能用');
    // 26 已經被 lamp 用掉。
    expect(optionFor(w, 'pin-signal', 26).attributes('disabled')).toBeDefined();
    expect(optionFor(w, 'pin-signal', 12).text()).toContain('要注意');
  });

  it('選了要注意的腳，立刻顯示白話說明', async () => {
    const w = mount(AddComponentForm, { props: { device: makeDevice() } });
    await w.get('select[name=type]').setValue('relay');
    expect(w.find('.notice.warning').exists()).toBe(false);
    await w.get('select[name=pin-signal]').setValue('12');
    expect(w.get('.notice.warning').text()).toContain('開機');
  });

  it('選項會影響可用的腳：關掉內建上拉後，35 號腳可用', async () => {
    const w = mount(AddComponentForm, { props: { device: makeDevice() } });
    await w.get('select[name=type]').setValue('switch');
    expect(optionFor(w, 'pin-signal', 35).attributes('disabled')).toBeDefined();
    await w.get('input[name=option-pullup]').setValue(false);
    expect(optionFor(w, 'pin-signal', 35).attributes('disabled')).toBeUndefined();
  });

  it('送出時把新元件加在既有元件之後', async () => {
    const device = makeDevice();
    const calls = mockFetch((call) => ({ body: { device: { ...device, config: { version: 3, components: (call.body as { components: unknown[] }).components } }, issues: [] } }));
    const w = mount(AddComponentForm, { props: { device } });
    await w.get('select[name=type]').setValue('relay');
    await w.get('input[name=id]').setValue('fan');
    await w.get('select[name=pin-signal]').setValue('33');
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(calls).toHaveLength(1);
    const sent = (calls[0]!.body as { components: { id: string }[] }).components;
    expect(sent).toHaveLength(6);
    expect(sent.at(-1)).toEqual({ id: 'fan', type: 'relay', pins: { signal: 33 }, options: { activeLow: true } });
    expect(w.emitted('done')).toEqual([[[]]]);
  });

  it('伺服器拒絕時顯示問題清單，不關閉表單', async () => {
    mockFetch(() => ({
      status: 422,
      body: { error: 'invalid_config', message: '設定有問題，尚未儲存。', issues: [{ severity: 'error', code: 'duplicate_id', message: '代號「lamp」重複了。' }] },
    }));
    const w = mount(AddComponentForm, { props: { device: makeDevice() } });
    await w.get('select[name=type]').setValue('relay');
    await w.get('input[name=id]').setValue('lamp');
    await w.get('select[name=pin-signal]').setValue('33');
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(w.get('[role=alert]').text()).toContain('尚未儲存');
    expect(w.get('ul.issues').text()).toContain('重複');
    expect(w.emitted('done')).toBeUndefined();

    // 改了代號之後，舊的錯誤訊息應該消失。
    await w.get('input[name=id]').setValue('fan');
    expect(w.find('[role=alert]').exists()).toBe(false);
    expect(w.find('ul.issues').exists()).toBe(false);
  });
});
