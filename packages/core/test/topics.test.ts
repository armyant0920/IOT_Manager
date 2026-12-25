import { describe, expect, it } from 'vitest';
import {
  CONTRACT_VERSION,
  TOPICS,
  isValidId,
  parseTopic,
  subscriptionFor,
  topicFor,
  type TopicName,
} from '../src/index.js';

describe('topicFor', () => {
  it('組出裝置層級的主題', () => {
    expect(topicFor('status', { deviceId: 'esp-a1b2' })).toBe('iot/esp-a1b2/status');
    expect(topicFor('config', { deviceId: 'esp-a1b2' })).toBe('iot/esp-a1b2/config');
  });

  it('組出元件層級的主題', () => {
    expect(topicFor('cmd', { deviceId: 'd1', componentId: 'lamp' })).toBe('iot/d1/cmd/lamp');
    expect(topicFor('state', { deviceId: 'd1', componentId: 'room_temp' })).toBe(
      'iot/d1/state/room_temp',
    );
  });

  it('拒絕會破壞主題結構的 id', () => {
    for (const bad of ['', 'a/b', '+', '#', 'a b', 'x'.repeat(33), '中文']) {
      expect(() => topicFor('status', { deviceId: bad })).toThrow();
      expect(() => topicFor('cmd', { deviceId: 'd1', componentId: bad })).toThrow();
    }
  });

  it('元件主題缺 componentId 時報錯，裝置主題多給時也報錯', () => {
    expect(() => topicFor('cmd', { deviceId: 'd1' })).toThrow();
    expect(() => topicFor('status', { deviceId: 'd1', componentId: 'lamp' })).toThrow();
  });
});

describe('parseTopic', () => {
  it('與 topicFor 互為反函數（涵蓋合約中每個主題）', () => {
    for (const name of Object.keys(TOPICS) as TopicName[]) {
      const params = TOPICS[name].needsComponent
        ? { deviceId: 'dev_1', componentId: 'c-2' }
        : { deviceId: 'dev_1' };
      expect(parseTopic(topicFor(name, params))).toEqual({ name, ...params });
    }
  });

  it('不屬於合約的主題回傳 undefined', () => {
    for (const t of ['iot/d1', 'iot/d1/unknown', 'other/d1/status', 'iot/d1/cmd', 'iot/d1/status/x', 'iot/a b/status']) {
      expect(parseTopic(t)).toBeUndefined();
    }
  });
});

describe('subscriptionFor', () => {
  it('把佔位符換成單層萬用字元', () => {
    expect(subscriptionFor('status')).toBe('iot/+/status');
    expect(subscriptionFor('state')).toBe('iot/+/state/+');
  });
});

describe('合約本身', () => {
  it('版本為正整數', () => {
    expect(Number.isInteger(CONTRACT_VERSION)).toBe(true);
    expect(CONTRACT_VERSION).toBeGreaterThanOrEqual(1);
  });

  it('指令類主題不保留，避免裝置重連後重複執行舊指令', () => {
    expect(TOPICS.cmd.retained).toBe(false);
    expect(TOPICS.ota.retained).toBe(false);
  });

  it('isValidId 接受一般 id', () => {
    expect(isValidId('esp32-A1_b2')).toBe(true);
  });
});
