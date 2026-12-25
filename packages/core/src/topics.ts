import contract from '../../../contract/mqtt-topics.json' with { type: 'json' };

export type TopicName = keyof typeof contract.topics;
export type TopicDirection = 'device-to-platform' | 'platform-to-device';

export interface TopicDef {
  readonly name: TopicName;
  readonly pattern: string;
  readonly direction: TopicDirection;
  readonly retained: boolean;
  readonly needsComponent: boolean;
}

export interface TopicParams {
  deviceId: string;
  componentId?: string;
}

export interface ParsedTopic {
  name: TopicName;
  deviceId: string;
  componentId?: string;
}

export const CONTRACT_VERSION: number = contract.contractVersion;

/** deviceId 與 componentId 的合法格式：避開 MQTT 的 `/`、`+`、`#`。 */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

export function isValidId(id: string): boolean {
  return ID_PATTERN.test(id);
}

export const TOPICS: Readonly<Record<TopicName, TopicDef>> = Object.fromEntries(
  (Object.keys(contract.topics) as TopicName[]).map((name) => {
    const t = contract.topics[name];
    return [
      name,
      {
        name,
        pattern: t.pattern,
        direction: t.direction as TopicDirection,
        retained: t.retained,
        needsComponent: t.pattern.includes('{componentId}'),
      },
    ];
  }),
) as Record<TopicName, TopicDef>;

/** 產生實際的 MQTT 主題字串。參數不合法時丟出錯誤，避免組出能被誤訂閱的主題。 */
export function topicFor(name: TopicName, params: TopicParams): string {
  const def = TOPICS[name];
  if (!isValidId(params.deviceId)) {
    throw new Error(`deviceId 不合法：${JSON.stringify(params.deviceId)}`);
  }
  let topic = def.pattern.replace('{deviceId}', params.deviceId);
  if (def.needsComponent) {
    if (params.componentId === undefined || !isValidId(params.componentId)) {
      throw new Error(`主題 ${name} 需要合法的 componentId`);
    }
    topic = topic.replace('{componentId}', params.componentId);
  } else if (params.componentId !== undefined) {
    throw new Error(`主題 ${name} 不接受 componentId`);
  }
  return topic;
}

/** 平台訂閱某類主題用的萬用字元樣式，例如 `iot/+/state/+`。 */
export function subscriptionFor(name: TopicName): string {
  return TOPICS[name].pattern.replace(/\{[^}]*\}/g, '+');
}

/** 把收到的主題字串解析回名稱與參數；不屬於合約的主題回傳 undefined。 */
export function parseTopic(topic: string): ParsedTopic | undefined {
  const parts = topic.split('/');
  for (const def of Object.values(TOPICS)) {
    const patternParts = def.pattern.split('/');
    if (patternParts.length !== parts.length) continue;
    const found: { deviceId?: string; componentId?: string } = {};
    let ok = true;
    for (let i = 0; i < patternParts.length; i++) {
      const p = patternParts[i]!;
      const v = parts[i]!;
      if (p === '{deviceId}' || p === '{componentId}') {
        if (!isValidId(v)) { ok = false; break; }
        found[p === '{deviceId}' ? 'deviceId' : 'componentId'] = v;
      } else if (p !== v) {
        ok = false;
        break;
      }
    }
    if (!ok || found.deviceId === undefined) continue;
    return found.componentId === undefined
      ? { name: def.name, deviceId: found.deviceId }
      : { name: def.name, deviceId: found.deviceId, componentId: found.componentId };
  }
  return undefined;
}
