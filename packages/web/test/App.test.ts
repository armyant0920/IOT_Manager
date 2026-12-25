import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { CONTRACT_VERSION } from '@iot/core';
import App from '../src/App.vue';

function stubFetch(impl: () => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(impl));
}

afterEach(() => vi.unstubAllGlobals());

describe('App', () => {
  it('伺服器正常時顯示運作中', async () => {
    stubFetch(async () =>
      Response.json({ status: 'ok', contractVersion: CONTRACT_VERSION, uptimeSec: 1 }),
    );
    const wrapper = mount(App);
    expect(wrapper.get('[role=status]').attributes('data-state')).toBe('loading');
    await flushPromises();
    expect(wrapper.get('[role=status]').attributes('data-state')).toBe('ok');
    expect(wrapper.text()).toContain('伺服器運作中');
  });

  it('連不上時顯示錯誤', async () => {
    stubFetch(async () => new Response('', { status: 502 }));
    const wrapper = mount(App);
    await flushPromises();
    expect(wrapper.get('[role=status]').attributes('data-state')).toBe('error');
    expect(wrapper.text()).toContain('502');
  });

  it('合約版本不一致時提示重新整理', async () => {
    stubFetch(async () =>
      Response.json({ status: 'ok', contractVersion: CONTRACT_VERSION + 1, uptimeSec: 1 }),
    );
    const wrapper = mount(App);
    await flushPromises();
    expect(wrapper.get('[role=status]').attributes('data-state')).toBe('error');
    expect(wrapper.text()).toContain('合約版本不一致');
  });
});
