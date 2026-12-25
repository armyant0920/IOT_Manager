import { TOPICS, isValidId, parseTopic } from './topics.js';

/** 裝置只能發布「自己的、方向為裝置→平台」的主題。 */
export function deviceMayPublish(deviceId: string, topic: string): boolean {
  const parsed = parseTopic(topic);
  return (
    parsed !== undefined &&
    parsed.deviceId === deviceId &&
    TOPICS[parsed.name].direction === 'device-to-platform'
  );
}

/**
 * 裝置只能訂閱「自己的、方向為平台→裝置」的主題。
 * 元件那一層可以用 `+`（例如 `iot/abc/cmd/+`），其餘位置不接受萬用字元。
 */
export function deviceMaySubscribe(deviceId: string, filter: string): boolean {
  if (!isValidId(deviceId)) return false;
  const parts = filter.split('/');
  for (const def of Object.values(TOPICS)) {
    if (def.direction !== 'platform-to-device') continue;
    const pattern = def.pattern.split('/');
    if (pattern.length !== parts.length) continue;
    const matches = pattern.every((p, i) => {
      const v = parts[i]!;
      if (p === '{deviceId}') return v === deviceId;
      if (p === '{componentId}') return v === '+' || isValidId(v);
      return p === v;
    });
    if (matches) return true;
  }
  return false;
}
