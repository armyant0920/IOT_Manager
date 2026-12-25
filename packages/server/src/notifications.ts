import { createRequire } from 'node:module';
import { desc, eq, isNull, lt, sql } from 'drizzle-orm';
import type { NotificationView } from '@iot/core';
import { schema, type Db } from './db/index.js';
import type { Hub } from './hub.js';

// web-push 是 CommonJS 模組；用 require 載入，在開發、測試與打包後的環境行為才一致。
const webpush = createRequire(import.meta.url)('web-push') as typeof import('web-push');

const { notifications, pushSubscriptions, settings } = schema;
const MAX_NOTIFICATIONS = 500;

export interface PushKeys {
  publicKey: string;
  privateKey: string;
}

/** 實際把推播送出去的函式；回傳 gone 表示這個訂閱已失效，應刪除。測試時以假的代替。 */
export type PushSender = (subscription: unknown, payload: string, keys: PushKeys, contact: string) => Promise<{ gone: boolean }>;

export const webPushSender: PushSender = async (subscription, payload, keys, contact) => {
  try {
    await webpush.sendNotification(subscription as import('web-push').PushSubscription, payload, {
      vapidDetails: { subject: contact, publicKey: keys.publicKey, privateKey: keys.privateKey },
      TTL: 3600,
    });
    return { gone: false };
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    // 404／410：瀏覽器已取消訂閱或訂閱過期。
    return { gone: status === 404 || status === 410 };
  }
};

/**
 * 通知：一律存進資料庫並即時推給開著的網頁；有訂閱推播的裝置（手機）另外送一份系統通知。
 */
export class NotificationService {
  private keys: PushKeys | undefined;

  constructor(
    private readonly db: Db,
    private readonly hub: Hub,
    private readonly sender: PushSender = webPushSender,
    private readonly contact = 'mailto:iot-manager@localhost',
    private readonly now: () => number = Date.now,
  ) {}

  /** 推播用的金鑰對：第一次需要時產生並存起來，之後都用同一組（換掉的話所有訂閱都會失效）。 */
  pushKeys(): PushKeys {
    if (this.keys) return this.keys;
    const stored = this.db.select().from(settings).where(eq(settings.key, 'vapid')).get();
    if (stored) {
      this.keys = JSON.parse(stored.value) as PushKeys;
    } else {
      this.keys = webpush.generateVAPIDKeys();
      this.db.insert(settings).values({ key: 'vapid', value: JSON.stringify(this.keys) }).run();
    }
    return this.keys;
  }

  subscribe(subscription: { endpoint: string }): void {
    const value = JSON.stringify(subscription);
    this.db
      .insert(pushSubscriptions)
      .values({ endpoint: subscription.endpoint, subscription: value, createdAt: this.now() })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { subscription: value } })
      .run();
  }

  unsubscribe(endpoint: string): void {
    this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint)).run();
  }

  subscriptionCount(): number {
    return this.db.select({ n: sql<number>`count(*)` }).from(pushSubscriptions).get()?.n ?? 0;
  }

  async notify(title: string, body: string): Promise<NotificationView> {
    const createdAt = this.now();
    const row = this.db.insert(notifications).values({ title, body, createdAt }).returning({ id: notifications.id }).get();
    if (row.id % 50 === 0) this.db.delete(notifications).where(lt(notifications.id, row.id - MAX_NOTIFICATIONS)).run();
    const view: NotificationView = { id: row.id, title, body, createdAt, read: false };
    this.hub.publish({ type: 'notification', notification: view, at: createdAt });

    const targets = this.db.select().from(pushSubscriptions).all();
    if (targets.length > 0) {
      const keys = this.pushKeys();
      const payload = JSON.stringify({ title, body });
      // 推播失敗不影響通知本身；失效的訂閱順手清掉。
      await Promise.all(
        targets.map(async (t) => {
          const result = await this.sender(JSON.parse(t.subscription), payload, keys, this.contact).catch(() => ({ gone: false }));
          if (result.gone) this.unsubscribe(t.endpoint);
        }),
      );
    }
    return view;
  }

  list(limit = 100): { notifications: NotificationView[]; unread: number } {
    const rows = this.db.select().from(notifications).orderBy(desc(notifications.id)).limit(limit).all();
    const unread = this.db.select({ n: sql<number>`count(*)` }).from(notifications).where(isNull(notifications.readAt)).get()?.n ?? 0;
    return { notifications: rows.map((r) => ({ id: r.id, title: r.title, body: r.body, createdAt: r.createdAt, read: r.readAt !== null })), unread };
  }

  markAllRead(): void {
    this.db.update(notifications).set({ readAt: this.now() }).where(isNull(notifications.readAt)).run();
  }
}
