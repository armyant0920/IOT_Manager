import { EventEmitter } from 'node:events';
import type { LiveMessage } from '@iot/core';

export type { LiveMessage };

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
