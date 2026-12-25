import { EventEmitter } from 'node:events';

/** 推播給瀏覽器的即時訊息。 */
export type LiveMessage =
  | { type: 'device.online'; deviceId: string; online: boolean; at: number }
  | { type: 'device.hello'; deviceId: string; hello: unknown; at: number }
  | { type: 'device.updated'; deviceId: string; at: number }
  | { type: 'device.deleted'; deviceId: string; at: number }
  | { type: 'component.state'; deviceId: string; componentId: string; state: unknown; at: number }
  | { type: 'component.event'; deviceId: string; componentId: string; name: string; payload: unknown; at: number };

/** 伺服器內部的訊息匯流排：裝置層發布，WebSocket 層訂閱。 */
export class Hub {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  publish(message: LiveMessage): void {
    this.emitter.emit('message', message);
  }

  subscribe(listener: (message: LiveMessage) => void): () => void {
    this.emitter.on('message', listener);
    return () => this.emitter.off('message', listener);
  }
}
