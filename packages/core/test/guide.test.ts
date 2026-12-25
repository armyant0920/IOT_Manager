import { describe, expect, it } from 'vitest';
import { BOARDS, COMPONENTS, describeSetup, extractJsonObject, platformGuide, rulePrompt, validateRule, type GuideDevice, type RuleDefinition } from '../src/index.js';

const DEVICES: GuideDevice[] = [
  {
    id: 'dev-1',
    name: '陽台',
    boardId: 'esp32-devkitc-38',
    runtime: 'virtual',
    online: true,
    labels: { relay1: '水泵' },
    config: { components: [{ id: 'relay1', type: 'relay' }, { id: 'soil', type: 'analog' }] },
    states: { relay1: { state: { on: false } } },
  },
];
const RULE: RuleDefinition & { id: string } = {
  id: 'rule-0123456789',
  name: '澆水',
  enabled: true,
  cooldownSec: 0,
  trigger: { type: 'state', deviceId: 'dev-1', componentId: 'soil', field: 'ratio', op: 'lt', value: 0.3 },
  conditions: [],
  actions: [{ type: 'command', deviceId: 'dev-1', componentId: 'relay1', name: 'set', args: { on: true } }],
};

describe('platformGuide', () => {
  const guide = platformGuide();

  it('涵蓋合約裡的每種板子與元件（新增後不必另外維護說明）', () => {
    for (const b of BOARDS) expect(guide, b.id).toContain(`**${b.id}**`);
    for (const c of COMPONENTS) {
      expect(guide, c.type).toContain(`**${c.type}**`);
      for (const name of Object.keys(c.commands)) expect(guide, `${c.type}.${name}`).toContain(name);
      for (const name of Object.keys(c.events)) expect(guide, `${c.type}.${name}`).toContain(name);
    }
    expect(guide).toContain('ratio（比例（0 到 1），數字 0–1）');
    expect(guide).toContain('on（開關狀態，true/false）');
  });

  it('說明裡的規則範例，換上真實代號後能通過驗證（說明與驗證不會各說各話）', () => {
    const json = /```json\n([\s\S]*?)\n```/.exec(guide)![1]!;
    const example = JSON.parse(json.replaceAll('<裝置代號>', 'dev-1').replaceAll('<土壤感測器的代號>', 'soil').replaceAll('<水泵的代號>', 'relay1'));
    const result = validateRule(example, DEVICES);
    expect(result.ok ? [] : result.issues).toEqual([]);
  });

  it('交代安全界線：實體板要先確認、不能代做的事', () => {
    expect(guide).toContain('對實體板下指令會讓真的東西動作');
    expect(guide).toContain('只能由使用者本人在網站上操作');
    expect(guide).toContain('你不需要寫任何韌體或程式');
  });
});

describe('describeSetup', () => {
  it('列出裝置、元件代號與名稱、目前狀態，以及規則的白話描述', () => {
    const text = describeSetup(DEVICES, [RULE]);
    expect(text).toContain('## 陽台（deviceId：`dev-1`）');
    expect(text).toContain('ESP32-DevKitC（38 腳）；虛擬板；在線');
    expect(text).toContain('`relay1`「水泵」：繼電器（relay），目前 {"on":false}');
    expect(text).toContain('`soil`：類比感測器（analog）');
    expect(text).toContain('`rule-0123456789` **澆水**：當「陽台」的「soil」');
  });

  it('沒有裝置或規則、規則已停用或壞掉時都有說明', () => {
    expect(describeSetup([])).toContain('還沒有任何裝置');
    expect(describeSetup([])).toContain('還沒有任何規則');
    expect(describeSetup(DEVICES, [{ ...RULE, enabled: false }])).toContain('（已停用）');
    expect(describeSetup([], [RULE])).toContain('目前無法執行');
  });
});

describe('rulePrompt 與 extractJsonObject', () => {
  it('提示包含說明、目前的裝置，並要求只回一個 JSON', () => {
    const prompt = rulePrompt(DEVICES, [RULE]);
    expect(prompt).toContain('# IOT Manager 說明');
    expect(prompt).toContain('deviceId：`dev-1`');
    expect(prompt).toContain('回覆**一個** JSON 物件');
    expect(prompt.trimEnd().endsWith('我的需求：')).toBe(true);
  });

  it('從各種回覆形式中取出 JSON', () => {
    const obj = { name: 'x', actions: [{ type: 'notify', message: '含 } 與 { 的文字' }] };
    const json = JSON.stringify(obj, null, 2);
    expect(extractJsonObject(json)).toEqual(obj);
    expect(extractJsonObject(`好的，這是規則：\n\`\`\`json\n${json}\n\`\`\`\n需要調整再告訴我。`)).toEqual(obj);
    expect(extractJsonObject(`\`\`\`\n${json}\n\`\`\``)).toEqual(obj);
    expect(extractJsonObject(`規則如下 ${json} 以上。`)).toEqual(obj);
  });

  it('沒有 JSON、不是物件、壞掉的 JSON 都回傳 undefined', () => {
    expect(extractJsonObject('抱歉，我需要更多資訊。')).toBeUndefined();
    expect(extractJsonObject('[1, 2, 3]')).toBeUndefined();
    expect(extractJsonObject('{ "name": ')).toBeUndefined();
    expect(extractJsonObject('')).toBeUndefined();
  });
});
