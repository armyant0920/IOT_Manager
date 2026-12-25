import { describe, expect, it } from 'vitest';
import { buildProvisionLine, parseBoardLine, provisionOverSerial, type ProvisionData, type SerialPortLike } from '../src/serial';

const DATA: ProvisionData = { ssid: 'MyHome', password: 'secret-pass', host: '192.168.1.10', port: 1883, deviceId: 'dev-1', token: 'abcdefghijklmnop' };
const STATUS = '{"iot":{"firmware":"0.1.0","chip":"esp32","mac":"AA:BB:CC:00:11:22","provisioned":false,"wifi":false,"mqtt":false}}';

/** 模擬一塊板子：收到一行就交給 respond 決定要回什麼。 */
function fakeBoard(respond: (line: string) => string[] | undefined, opts: { failOpen?: boolean; bootNoise?: string } = {}) {
  const written: string[] = [];
  const log: string[] = [];
  let push: ((chunk: Uint8Array) => void) | undefined;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let pending = '';
  const port: SerialPortLike = {
    readable: null,
    writable: null,
    async open() {
      if (opts.failOpen) throw new Error('busy');
      log.push('open');
      port.readable = new ReadableStream<Uint8Array>({
        start(controller) {
          push = (chunk) => controller.enqueue(chunk);
          if (opts.bootNoise) push(encoder.encode(opts.bootNoise));
        },
      });
      port.writable = new WritableStream<Uint8Array>({
        write(chunk) {
          pending += decoder.decode(chunk, { stream: true });
          let nl: number;
          while ((nl = pending.indexOf('\n')) >= 0) {
            const line = pending.slice(0, nl);
            pending = pending.slice(nl + 1);
            written.push(line);
            // 回應刻意拆成兩段送，模擬序列埠資料分批到達。
            for (const reply of respond(line) ?? []) {
              const bytes = encoder.encode(`${reply}\r\n`);
              push?.(bytes.slice(0, 5));
              push?.(bytes.slice(5));
            }
          }
        },
      });
    },
    async close() {
      log.push('close');
    },
    async setSignals(signals) {
      log.push(`signals ${JSON.stringify(signals)}`);
    },
  };
  return { port, written, log };
}

const FAST = { timeoutMs: 400, pollMs: 50 };

describe('buildProvisionLine 與 parseBoardLine', () => {
  it('產生韌體認得的一行 JSON', () => {
    expect(JSON.parse(buildProvisionLine(DATA))).toEqual({ provision: DATA });
    expect(buildProvisionLine(DATA)).not.toContain('\n');
  });

  it('解讀狀態與確認；忽略雜訊', () => {
    expect(parseBoardLine(STATUS)).toEqual({ kind: 'status', status: { firmware: '0.1.0', chip: 'esp32', mac: 'AA:BB:CC:00:11:22', provisioned: false } });
    expect(parseBoardLine('{"provisioned":true}\r')).toEqual({ kind: 'provisioned', ok: true });
    expect(parseBoardLine('{"provisioned":false,"error":"x"}')).toEqual({ kind: 'provisioned', ok: false, error: 'x' });
    for (const noise of ['', 'ets Jul 29 2019 12:21:46', 'mqtt connected', '{broken', '{"other":1}', '[1]', '{"iot":{"chip":"esp32"}}']) {
      expect(parseBoardLine(noise), noise).toBeUndefined();
    }
  });
});

describe('provisionOverSerial', () => {
  it('先確認是我們的韌體，再寫入設定，最後關閉序列埠', async () => {
    const board = fakeBoard((line) => (line.includes('"status"') ? [STATUS] : line.includes('"provision"') ? ['{"provisioned":true}'] : undefined), {
      bootNoise: 'rst:0x1 (POWERON_RESET)\r\niot-manager firmware 0.1.0 (esp32)\r\n',
    });
    const progress: string[] = [];
    const status = await provisionOverSerial(board.port, DATA, { ...FAST, onProgress: (m) => progress.push(m) });
    expect(status).toMatchObject({ firmware: '0.1.0', chip: 'esp32' });
    expect(board.written[0]).toBe('{"status":true}');
    expect(JSON.parse(board.written.at(-1)!)).toEqual({ provision: DATA });
    expect(board.log[0]).toBe('open');
    expect(board.log).toContain('signals {"dataTerminalReady":false,"requestToSend":false}');
    expect(board.log.at(-1)).toBe('close');
    expect(progress).toEqual(['等待板子回應…', '寫入連線設定…']);
  });

  it('板子一開始沒反應（還在開機）時會重複詢問', async () => {
    let asked = 0;
    const board = fakeBoard((line) => {
      if (line.includes('"status"')) return ++asked >= 3 ? [STATUS] : undefined;
      return ['{"provisioned":true}'];
    });
    await provisionOverSerial(board.port, DATA, { timeoutMs: 1000, pollMs: 30 });
    expect(asked).toBeGreaterThanOrEqual(3);
  });

  it('板子完全沒回應 → 白話提示，且不會把設定送出去', async () => {
    const board = fakeBoard(() => undefined);
    await expect(provisionOverSerial(board.port, DATA, FAST)).rejects.toThrow('板子沒有回應');
    expect(board.written.every((l) => l === '{"status":true}')).toBe(true);
    expect(board.log.at(-1)).toBe('close');
  });

  it('板子拒絕設定 → 把原因翻成白話', async () => {
    const board = fakeBoard((line) => (line.includes('"status"') ? [STATUS] : ['{"provisioned":false,"error":"host has invalid characters"}']));
    await expect(provisionOverSerial(board.port, DATA, FAST)).rejects.toThrow('不要包含 http://');
    expect(board.log.at(-1)).toBe('close');
  });

  it('不認得的拒絕原因照原文顯示', async () => {
    const board = fakeBoard((line) => (line.includes('"status"') ? [STATUS] : ['{"provisioned":false,"error":"something new"}']));
    await expect(provisionOverSerial(board.port, DATA, FAST)).rejects.toThrow('板子不接受這份設定：something new');
  });

  it('送出後沒有確認 → 提示重試', async () => {
    const board = fakeBoard((line) => (line.includes('"status"') ? [STATUS] : undefined));
    await expect(provisionOverSerial(board.port, DATA, FAST)).rejects.toThrow('沒有確認');
  });

  it('序列埠被占用 → 提示關掉其他程式', async () => {
    const board = fakeBoard(() => undefined, { failOpen: true });
    await expect(provisionOverSerial(board.port, DATA, FAST)).rejects.toThrow('打不開這個序列埠');
  });
});
