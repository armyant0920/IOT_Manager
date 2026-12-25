import { createServer, type AddressInfo, type Server } from 'node:net';
import { Aedes, type Client } from 'aedes';
import { TOPICS, deviceMayPublish, deviceMaySubscribe, isValidId, parseTopic } from '@iot/core';
import type { DeviceService, Transport } from './devices.js';

export interface Broker extends Transport {
  /** 實際監聽的埠；未對外開放時為 null。 */
  readonly port: number | null;
  close(): Promise<void>;
}

interface Logger {
  warn(obj: object, msg: string): void;
}

function authError(message: string): Error & { returnCode: number } {
  // 4 = MQTT CONNACK「帳號或密碼錯誤」。
  return Object.assign(new Error(message), { returnCode: 4 });
}

function parseJson(payload: Buffer | string): unknown {
  try {
    return JSON.parse(payload.toString());
  } catch {
    return undefined;
  }
}

/**
 * 內嵌的 MQTT broker。
 * - 連線：帳號＝裝置代號、密碼＝核發的權杖，且 clientId 必須等於裝置代號（同一台裝置只會有一條連線）。
 * - 權限：裝置只能發布自己的上行主題、訂閱自己的下行主題。
 */
export async function startBroker(
  devices: DeviceService,
  opts: { host: string; port: number | null; log: Logger },
): Promise<Broker> {
  const aedes = await Aedes.createBroker();
  const clients = new Map<string, Client>();

  aedes.authenticate = (client, username, password, done) => {
    const ok =
      username !== undefined &&
      password !== undefined &&
      isValidId(username) &&
      client.id === username &&
      devices.authenticate(username, password.toString());
    if (ok) {
      // 驗證通過就登記，不等 clientReady：否則剛連上就被刪除或轉回虛擬的裝置會踢不掉。
      clients.set(client.id, client);
      done(null, true);
    } else {
      done(authError('帳號或密碼錯誤'), false);
    }
  };

  aedes.authorizePublish = (client, packet, callback) => {
    // client 為 null 代表平台自己發布的訊息。
    if (client === null || deviceMayPublish(client.id, packet.topic)) callback(null);
    else callback(new Error('不允許發布到這個主題'));
  };

  aedes.authorizeSubscribe = (client, subscription, callback) => {
    // 回傳 null 表示拒絕這筆訂閱（SUBACK 0x80），但不中斷連線。
    callback(null, deviceMaySubscribe(client.id, subscription.topic) ? subscription : null);
  };

  aedes.on('clientReady', (client) => {
    clients.set(client.id, client);
    devices.setOnline(client.id, true);
  });

  aedes.on('clientDisconnect', (client) => {
    // 同一個代號重新連線時，舊連線的斷線事件可能晚到，不能把新連線標成離線。
    if (clients.get(client.id) !== client) return;
    clients.delete(client.id);
    devices.handleDisconnect(client.id);
  });

  aedes.on('publish', (packet, client) => {
    const parsed = parseTopic(packet.topic);
    // 只處理上行訊息。client 為 null 時是平台內部的虛擬板發的；
    // 實體板則必須是發自己的主題（authorizePublish 已擋過，這裡再確認一次）。
    if (!parsed || TOPICS[parsed.name].direction !== 'device-to-platform') return;
    if (client !== null && parsed.deviceId !== client.id) return;
    const deviceId = parsed.deviceId;
    let accepted = true;
    if (parsed.name === 'hello') {
      accepted = devices.handleHello(deviceId, parseJson(packet.payload));
    } else if (parsed.name === 'state' && parsed.componentId !== undefined) {
      accepted = devices.handleState(deviceId, parsed.componentId, parseJson(packet.payload));
    } else if (parsed.name === 'event' && parsed.componentId !== undefined) {
      accepted = devices.handleEvent(deviceId, parsed.componentId, parseJson(packet.payload));
    }
    if (!accepted) opts.log.warn({ deviceId, topic: packet.topic }, '忽略內容不符合合約的訊息');
  });

  let server: Server | undefined;
  let port: number | null = null;
  if (opts.port !== null) {
    server = createServer(aedes.handle);
    const listening = server;
    await new Promise<void>((resolve, reject) => {
      listening.once('error', reject);
      listening.listen(opts.port ?? 0, opts.host, resolve);
    });
    port = (server.address() as AddressInfo).port;
  }

  return {
    port,
    publish: (topic, payload, { retain, qos }) =>
      new Promise((resolve, reject) => {
        aedes.publish({ cmd: 'publish', topic, payload, qos, retain, dup: false }, (err) =>
          err ? reject(err) : resolve(),
        );
      }),
    subscribe: (filter, handler) =>
      new Promise((resolve) => {
        aedes.subscribe(
          filter,
          (packet, done) => {
            handler(packet.topic, packet.payload.toString());
            done();
          },
          resolve,
        );
      }),
    disconnect: (deviceId) => {
      clients.get(deviceId)?.close();
    },
    close: async () => {
      await new Promise<void>((resolve) => aedes.close(() => resolve()));
      if (server) {
        const s = server;
        await new Promise<void>((resolve) => s.close(() => resolve()));
      }
    },
  };
}
