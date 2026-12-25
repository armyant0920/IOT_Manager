import { eq, lt } from 'drizzle-orm';
import { schema, type Db } from './db/index.js';
import { ApiError } from './errors.js';
import { hashPassword, hashToken, newToken, verifyPassword } from './secrets.js';

const { users, sessions } = schema;

export const SESSION_COOKIE = 'iot_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 10 * 60 * 1000;

export interface SessionUser {
  id: number;
  username: string;
}

export class AuthService {
  /** 登入失敗紀錄：來源位址 → 失敗時間。只放記憶體，重啟即清空。 */
  private readonly failures = new Map<string, number[]>();

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {}

  setupRequired(): boolean {
    return this.db.select({ id: users.id }).from(users).limit(1).get() === undefined;
  }

  /** 第一次使用時建立唯一的管理者帳號；已有帳號後不可再呼叫。 */
  async setup(username: string, password: string): Promise<{ token: string; user: SessionUser }> {
    if (!this.setupRequired()) throw new ApiError(409, 'already_setup', '管理者帳號已經建立，請直接登入。');
    const row = this.db
      .insert(users)
      .values({ username, passwordHash: await hashPassword(password), createdAt: this.now() })
      .returning({ id: users.id })
      .get();
    const user = { id: row.id, username };
    return { token: this.createSession(user.id), user };
  }

  async login(username: string, password: string, source: string): Promise<{ token: string; user: SessionUser }> {
    const recent = (this.failures.get(source) ?? []).filter((t) => t > this.now() - FAILURE_WINDOW_MS);
    if (recent.length >= MAX_FAILURES) {
      throw new ApiError(429, 'too_many_attempts', '登入失敗次數太多，請 10 分鐘後再試。');
    }
    const row = this.db.select().from(users).where(eq(users.username, username)).get();
    // 帳號不存在時也跑一次雜湊，避免從回應時間看出帳號是否存在。
    const ok = row
      ? await verifyPassword(password, row.passwordHash)
      : (await hashPassword(password), false);
    if (!row || !ok) {
      recent.push(this.now());
      this.failures.set(source, recent);
      throw new ApiError(401, 'bad_credentials', '帳號或密碼不正確。');
    }
    this.failures.delete(source);
    return { token: this.createSession(row.id), user: { id: row.id, username: row.username } };
  }

  logout(token: string): void {
    this.db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token))).run();
  }

  userForToken(token: string | undefined): SessionUser | undefined {
    if (!token) return undefined;
    const row = this.db
      .select({ id: users.id, username: users.username, expiresAt: sessions.expiresAt })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(eq(sessions.tokenHash, hashToken(token)))
      .get();
    if (!row || row.expiresAt <= this.now()) return undefined;
    return { id: row.id, username: row.username };
  }

  private createSession(userId: number): string {
    const now = this.now();
    this.db.delete(sessions).where(lt(sessions.expiresAt, now)).run();
    const token = newToken();
    this.db.insert(sessions).values({ tokenHash: hashToken(token), userId, expiresAt: now + SESSION_TTL_MS, createdAt: now }).run();
    return token;
  }
}
