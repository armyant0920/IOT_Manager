// 手機系統通知（Web Push）的訂閱。需要 https，且瀏覽器要支援；iPhone 還需要先把網站加到主畫面。
import { request } from './api';

export type PushStatus = 'unsupported' | 'denied' | 'off' | 'on';

export function pushSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window;
}

/** 伺服器給的公鑰是 base64url 字串，瀏覽器要的是位元組。 */
export function keyToBytes(key: string): Uint8Array<ArrayBuffer> {
  const base64 = key.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(key.length / 4) * 4, '=');
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  return (await navigator.serviceWorker.getRegistration()) ?? undefined;
}

export async function pushStatus(): Promise<PushStatus> {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await registration();
  return (await reg?.pushManager.getSubscription()) ? 'on' : 'off';
}

/** 在這個瀏覽器開啟系統通知。失敗時丟出帶白話說明的 Error。 */
export async function enablePush(): Promise<void> {
  if (!pushSupported()) throw new Error('這個瀏覽器不支援系統通知。');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('你沒有允許通知。要開啟的話，請到瀏覽器的網站設定中把「通知」改成允許。');
  const reg = await registration();
  if (!reg) throw new Error('網站的背景服務還沒準備好。請確認是用 https 開啟，重新整理後再試一次。');
  const { publicKey } = await request<{ publicKey: string }>('GET', '/api/push/key');
  const subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(publicKey) });
  await request('POST', '/api/push/subscriptions', { subscription: subscription.toJSON() });
}

export async function disablePush(): Promise<void> {
  const reg = await registration();
  const subscription = await reg?.pushManager.getSubscription();
  if (!subscription) return;
  await request('DELETE', '/api/push/subscriptions', { endpoint: subscription.endpoint });
  await subscription.unsubscribe();
}
