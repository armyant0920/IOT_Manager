import { VirtualDevice, getBoard, parseTopic, subscriptionFor } from '@iot/core';
import type { DeviceService, Transport } from './devices.js';
import { ApiError } from './errors.js';
import type { Hub } from './hub.js';

interface Logger {
  error(obj: object, msg: string): void;
}

/**
 * 在伺服器內執行所有 runtime 為 virtual 的裝置。
 * 虛擬板和實體板走同一條路：經 broker 收設定與指令、經 broker 回報狀態，
 * 平台其餘部分不需要知道對面是虛擬還是實體。
 */
export class VirtualRunner {
  private readonly running = new Map<string, VirtualDevice>();
  private unsubscribe: (() => void) | undefined;

  constructor(
    private readonly devices: DeviceService,
    private readonly transport: Transport,
    private readonly hub: Hub,
    private readonly log: Logger,
  ) {}

  async start(): Promise<void> {
    const deliver = (topic: string, payload: string) => {
      const parsed = parseTopic(topic);
      if (parsed) this.running.get(parsed.deviceId)?.handleMessage(topic, payload);
    };
    await this.transport.subscribe(subscriptionFor('config'), deliver);
    await this.transport.subscribe(subscriptionFor('cmd'), deliver);
    for (const d of this.devices.list()) this.reconcile(d.id);
    // 裝置被新增、刪除或切換虛擬／實體時，跟著啟動或停止。
    this.unsubscribe = this.hub.subscribe((m) => {
      if (m.type === 'device.updated' || m.type === 'device.deleted') this.reconcile(m.deviceId);
    });
  }

  stop(): void {
    this.unsubscribe?.();
    for (const [id, device] of this.running) {
      device.stop();
      this.running.delete(id);
    }
  }

  /** 模擬外界輸入；失敗時丟出帶白話訊息的 ApiError。 */
  setInput(deviceId: string, componentId: string, values: Record<string, unknown>): void {
    const view = this.devices.get(deviceId);
    const device = this.running.get(deviceId);
    if (view.runtime !== 'virtual' || !device) {
      throw new ApiError(409, 'not_virtual', `「${view.name}」目前是實體板，數值由真正的零件決定，不能模擬。`);
    }
    const problem = device.setInput(componentId, values);
    if (problem !== undefined) throw new ApiError(422, 'invalid_input', problem);
  }

  private reconcile(deviceId: string): void {
    const view = this.devices.find(deviceId);
    const current = this.running.get(deviceId);
    const shouldRun = view?.runtime === 'virtual';

    if (shouldRun && !current) {
      const device = new VirtualDevice({
        deviceId,
        chip: getBoard(view.boardId)?.chip ?? 'unknown',
        publish: (topic, payload, { retain }) => {
          this.transport.publish(topic, payload, { retain, qos: 1 }).catch((err: unknown) => {
            this.log.error({ deviceId, topic, err }, '虛擬板發布訊息失敗');
          });
        },
      });
      this.running.set(deviceId, device);
      this.devices.setOnline(deviceId, true);
      // 接續上次的狀態：重啟伺服器或從實體轉回虛擬時，開關不會無故跳回預設值。
      const restore = Object.fromEntries(Object.entries(view.states).map(([id, s]) => [id, s.state]));
      device.start(view.config, restore);
    } else if (!shouldRun && current) {
      current.stop();
      this.running.delete(deviceId);
      if (view) this.devices.setOnline(deviceId, false);
    }
  }
}
