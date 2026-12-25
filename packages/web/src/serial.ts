// 透過 USB 序列埠（Web Serial）把連線設定寫進剛燒好韌體的板子。
// 通訊格式見 firmware/README.md：每行一個 JSON。
// WiFi 密碼與權杖只在瀏覽器與板子之間傳遞，不會送到伺服器。

export interface ProvisionData {
  ssid: string;
  password: string;
  host: string;
  port: number;
  deviceId: string;
  token: string;
}

/** Web Serial 的 SerialPort 中我們用到的部分；測試時以假物件代替。 */
export interface SerialPortLike {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  setSignals?(signals: { dataTerminalReady?: boolean; requestToSend?: boolean }): Promise<void>;
}

export interface BoardStatus {
  firmware: string;
  chip: string;
  mac?: string;
  provisioned: boolean;
}

export function serialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export function buildProvisionLine(data: ProvisionData): string {
  return JSON.stringify({
    provision: { ssid: data.ssid, password: data.password, host: data.host, port: data.port, deviceId: data.deviceId, token: data.token },
  });
}

export type BoardLine =
  | { kind: 'status'; status: BoardStatus }
  | { kind: 'provisioned'; ok: true }
  | { kind: 'provisioned'; ok: false; error: string };

/** 解讀板子印出的一行；不是給我們的（開機雜訊、除錯訊息）回傳 undefined。 */
export function parseBoardLine(line: string): BoardLine | undefined {
  const text = line.trim();
  if (!text.startsWith('{')) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof data !== 'object' || data === null) return undefined;
  const obj = data as Record<string, unknown>;
  if (typeof obj.iot === 'object' && obj.iot !== null) {
    const s = obj.iot as Record<string, unknown>;
    if (typeof s.firmware !== 'string' || typeof s.chip !== 'string') return undefined;
    return {
      kind: 'status',
      status: { firmware: s.firmware, chip: s.chip, provisioned: s.provisioned === true, ...(typeof s.mac === 'string' ? { mac: s.mac } : {}) },
    };
  }
  if (obj.provisioned === true) return { kind: 'provisioned', ok: true };
  if (obj.provisioned === false) return { kind: 'provisioned', ok: false, error: typeof obj.error === 'string' ? obj.error : '' };
  return undefined;
}

/** 板子拒絕設定時回的英文原因 → 給使用者看的說明。 */
const REJECTIONS: Record<string, string> = {
  'ssid must be 1-32 bytes': 'WiFi 名稱太長或是空的（最多 32 個位元組，中文字一個算 3 個）。',
  'password must be at most 63 bytes': 'WiFi 密碼太長（最多 63 個位元組）。',
  'host must be 1-128 characters': '伺服器位址是空的或太長。',
  'host has invalid characters': '伺服器位址只能是 IP 或主機名稱，不要包含 http:// 或斜線。',
  'port must be 1-65535': '連接埠不正確。',
};

export interface ProvisionOptions {
  /** 等板子回應的最長時間。 */
  timeoutMs?: number;
  /** 多久問一次板子的狀態。 */
  pollMs?: number;
  onProgress?(message: string): void;
}

/**
 * 開啟序列埠 → 確認對面是我們的韌體 → 寫入連線設定 → 等板子確認。
 * 成功時回傳板子回報的狀態；失敗時丟出帶白話說明的 Error。不論成敗都會關閉序列埠。
 */
export async function provisionOverSerial(port: SerialPortLike, data: ProvisionData, options: ProvisionOptions = {}): Promise<BoardStatus> {
  const timeoutMs = options.timeoutMs ?? 12_000;
  const pollMs = options.pollMs ?? 1_000;
  const progress = options.onProgress ?? (() => {});

  try {
    await port.open({ baudRate: 115200 });
  } catch {
    throw new Error('打不開這個序列埠。請確認沒有其他程式（例如序列埠監看視窗、另一個瀏覽器分頁）正在使用它，然後再試一次。');
  }
  // 放開 DTR/RTS：有些板子在這兩條線被拉住時會停在重置或燒錄模式。
  await port.setSignals?.({ dataTerminalReady: false, requestToSend: false }).catch(() => {});

  if (!port.readable || !port.writable) {
    await port.close().catch(() => {});
    throw new Error('這個序列埠無法讀寫。');
  }
  const reader = port.readable.getReader();
  const writer = port.writable.getWriter();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const send = (line: string) => writer.write(encoder.encode(`${line}\n`));

  let status: BoardStatus | undefined;
  let outcome: BoardLine | undefined;
  let buffer = '';
  let finished = false;

  const readLoop = (async () => {
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const parsed = parseBoardLine(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        if (parsed?.kind === 'status') status = parsed.status;
        else if (parsed?.kind === 'provisioned') outcome = parsed;
      }
    }
  })().catch(() => {});

  const waitUntil = async (ready: () => boolean, onTick?: () => Promise<unknown>): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs;
    let nextTick = 0;
    while (!ready()) {
      if (Date.now() > deadline) return false;
      if (onTick && Date.now() >= nextTick) {
        nextTick = Date.now() + pollMs;
        await onTick();
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    return true;
  };

  try {
    progress('等待板子回應…');
    // 開啟序列埠時板子通常會重新開機，所以反覆詢問直到它回話。
    if (!(await waitUntil(() => status !== undefined, () => send('{"status":true}')))) {
      throw new Error('板子沒有回應。請確認已經燒好韌體、選對了序列埠；也可以按一下板子上的 EN（或 RST）鍵後再試一次。');
    }
    progress('寫入連線設定…');
    await send(buildProvisionLine(data));
    if (!(await waitUntil(() => outcome !== undefined))) {
      throw new Error('設定送出後板子沒有確認。請再試一次。');
    }
    const result = outcome as BoardLine | undefined;
    if (result?.kind === 'provisioned' && !result.ok) {
      throw new Error(`板子不接受這份設定：${REJECTIONS[result.error] ?? (result.error || '原因不明')}`);
    }
    return status as unknown as BoardStatus;
  } finally {
    finished = true;
    await reader.cancel().catch(() => {});
    reader.releaseLock();
    await writer.close().catch(() => {});
    writer.releaseLock();
    await readLoop;
    await port.close().catch(() => {});
  }
}
