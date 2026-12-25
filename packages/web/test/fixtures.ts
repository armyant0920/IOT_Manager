import { BOARDS, COMPONENTS, CONTRACT_VERSION, PIN_FLAGS, type DeviceView } from '@iot/core';
import { state } from '../src/store';

export function resetStore(): void {
  state.auth = { setupRequired: false, authenticated: true, username: 'admin' };
  state.catalog = { contractVersion: CONTRACT_VERSION, boards: [...BOARDS], components: [...COMPONENTS], pinFlags: { ...PIN_FLAGS } };
  state.firmware = { available: true, version: '0.2.0', chips: ['esp32', 'esp32s3', 'esp32c3'] };
  state.serverInfo = { mqttPort: 1883, publicHost: null, addresses: ['192.168.1.10'] };
  state.devices = [];
  state.devicesLoaded = true;
  state.live = 'open';
}

export function makeDevice(patch: Partial<DeviceView> = {}): DeviceView {
  return {
    id: 'd1',
    name: '客廳',
    boardId: 'esp32-devkitc-38',
    runtime: 'virtual',
    hasToken: false,
    serverHost: null,
    online: true,
    lastSeenAt: 1,
    config: {
      version: 2,
      components: [
        { id: 'lamp', type: 'relay', pins: { signal: 26 }, options: { activeLow: true } },
        { id: 'door', type: 'switch', pins: { signal: 27 }, options: { pullup: true, inverted: true, debounceMs: 50 } },
        { id: 'room', type: 'dht22', pins: { data: 4 }, options: { intervalSec: 60 } },
        { id: 'soil', type: 'analog', pins: { signal: 34 }, options: { intervalSec: 30 } },
        { id: 'bell', type: 'buzzer', pins: { signal: 25 }, options: { active: false } },
      ],
    },
    labels: {},
    hello: null,
    states: {
      lamp: { state: { on: false }, updatedAt: 1 },
      door: { state: { on: false }, updatedAt: 1 },
      room: { state: { temperature: 23.5, humidity: 61 }, updatedAt: 1 },
      soil: { state: { raw: 1024, ratio: 0.25 }, updatedAt: 1 },
      bell: { state: { on: false }, updatedAt: 1 },
    },
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

export interface FetchCall {
  method: string;
  url: string;
  body: unknown;
}

/** 攔截 fetch，記錄呼叫並回傳指定的回應。 */
export function mockFetch(respond: (call: FetchCall) => { status?: number; body?: unknown } | undefined = () => undefined): FetchCall[] {
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { method: init?.method ?? 'GET', url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const r = respond(call) ?? {};
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return calls;
}
