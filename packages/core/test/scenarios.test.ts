// 行為一致性情境（contract/scenarios.json）：虛擬板必須通過；
// 韌體以同一份檔案在 firmware/test_host/test_scenarios.cpp 驗證。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VirtualDevice, parseTopic, type ComponentConfig } from '../src/index.js';
import { rawScenarios } from '../src/generated/contract.js';

interface Step {
  config?: { version?: number; components: ComponentConfig[] };
  cmd?: { component: string; name: string; args: Record<string, unknown> };
  input?: { component: string; values: Record<string, unknown> };
  advanceMs?: number;
  expect: {
    states?: Record<string, unknown>;
    events?: { component: string; name: string; payload: unknown }[];
    absent?: string[];
  };
}
interface Scenario {
  name: string;
  components: ComponentConfig[];
  initialVersion?: number;
  steps: Step[];
}

const scenarios = rawScenarios.scenarios as unknown as Scenario[];

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('虛擬板的起始環境與情境檔一致', () => {
  it('溫度、溼度、類比讀值、開關', () => {
    const sent: Record<string, unknown> = {};
    const device = new VirtualDevice({ deviceId: 'd', chip: 'esp32', publish: (t, p) => { const x = parseTopic(t); if (x?.name === 'state') sent[x.componentId!] = JSON.parse(p); } });
    device.start({ version: 1, components: [
      { id: 'room', type: 'dht22', pins: { data: 4 }, options: {} },
      { id: 'soil', type: 'analog', pins: { signal: 34 }, options: {} },
      { id: 'door', type: 'switch', pins: { signal: 27 }, options: {} },
    ] });
    const env = rawScenarios.environment;
    expect(sent.room).toEqual({ temperature: env.temperature, humidity: env.humidity });
    expect((sent.soil as { raw: number }).raw).toBe(env.analogRaw);
    expect(sent.door).toEqual({ on: env.switchOn });
  });
});

describe('行為一致性情境', () => {
  for (const sc of scenarios) {
    it(sc.name, () => {
      const states: Record<string, unknown> = {};
      let events: { component: string; name: string; payload: unknown }[] = [];
      const device = new VirtualDevice({
        deviceId: 'dev',
        chip: 'esp32',
        publish: (topic, payload) => {
          const parsed = parseTopic(topic);
          if (parsed?.name === 'state') states[parsed.componentId!] = JSON.parse(payload);
          if (parsed?.name === 'event') events.push({ component: parsed.componentId!, ...JSON.parse(payload) });
        },
      });
      device.start({ version: sc.initialVersion ?? 1, components: sc.components });

      sc.steps.forEach((step, i) => {
        const where = `第 ${i + 1} 步`;
        events = [];
        if (step.config) device.handleMessage('iot/dev/config', JSON.stringify(step.config));
        if (step.cmd) device.handleMessage(`iot/dev/cmd/${step.cmd.component}`, JSON.stringify({ id: `c${i}`, name: step.cmd.name, args: step.cmd.args }));
        if (step.input) device.setInput(step.input.component, step.input.values);
        vi.advanceTimersByTime(step.advanceMs ?? 0);

        const live = device.snapshot();
        for (const [id, expected] of Object.entries(step.expect.states ?? {})) {
          // 「最後回報的狀態」與「目前的狀態」都必須符合。
          expect(states[id], `${where}：${id} 回報的狀態`).toEqual(expected);
          expect(live[id], `${where}：${id} 目前的狀態`).toEqual(expected);
        }
        for (const id of step.expect.absent ?? []) expect(live, `${where}：${id} 應已不存在`).not.toHaveProperty(id);
        expect(events, `${where}：事件`).toEqual(step.expect.events ?? []);
      });
    });
  }
});
