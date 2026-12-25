import { describe, expect, it } from 'vitest';
import { deviceMayPublish, deviceMaySubscribe } from '../src/index.js';

describe('deviceMayPublish', () => {
  it('允許自己的上行主題', () => {
    for (const t of ['iot/d1/status', 'iot/d1/hello', 'iot/d1/state/lamp', 'iot/d1/event/door']) {
      expect(deviceMayPublish('d1', t), t).toBe(true);
    }
  });
  it('拒絕別人的主題、下行主題與合約外的主題', () => {
    for (const t of ['iot/d2/status', 'iot/d2/state/lamp', 'iot/d1/cmd/lamp', 'iot/d1/config', 'iot/d1/ota', 'iot/d1/other', 'foo', '$SYS/x', 'iot/+/status']) {
      expect(deviceMayPublish('d1', t), t).toBe(false);
    }
  });
});

describe('deviceMaySubscribe', () => {
  it('允許自己的下行主題，元件層可用 +', () => {
    for (const f of ['iot/d1/config', 'iot/d1/ota', 'iot/d1/cmd/+', 'iot/d1/cmd/lamp']) {
      expect(deviceMaySubscribe('d1', f), f).toBe(true);
    }
  });
  it('拒絕別人的主題、上行主題與其他萬用字元', () => {
    for (const f of ['iot/d2/config', 'iot/+/config', 'iot/#', '#', 'iot/d1/#', 'iot/d1/+', 'iot/d1/state/+', 'iot/d1/status', 'iot/+/cmd/+', 'iot/d1/cmd/#', 'iot/d1/cmd']) {
      expect(deviceMaySubscribe('d1', f), f).toBe(false);
    }
    expect(deviceMaySubscribe('+', 'iot/+/config')).toBe(false);
  });
});
