import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const sessions = sqliteTable('sessions', {
  /** 連線權杖的 SHA-256；權杖本身只存在使用者的 cookie。 */
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: integer('expires_at').notNull(),
  createdAt: integer('created_at').notNull(),
});

/**
 * 裝置紀錄。設定屬於這筆紀錄而不是屬於硬體：
 * runtime 決定由誰執行（virtual＝平台內的虛擬板，real＝實體板），切換時設定、規則都沿用。
 */
export const devices = sqliteTable('devices', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  boardId: text('board_id').notNull(),
  runtime: text('runtime', { enum: ['virtual', 'real'] }).notNull(),
  /** 實體板連線權杖的 SHA-256；虛擬板為 null。 */
  tokenHash: text('token_hash'),
  /** JSON：ComponentConfig[]（已補上預設值）。 */
  components: text('components').notNull(),
  configVersion: integer('config_version').notNull(),
  /** 實體板開通時設定的伺服器位址；無線更新的下載網址必須用同一個位址，板子才會接受。 */
  serverHost: text('server_host'),
  /** JSON：元件代號 → 顯示名稱。 */
  labels: text('labels').notNull().default('{}'),
  online: integer('online', { mode: 'boolean' }).notNull(),
  lastSeenAt: integer('last_seen_at'),
  /** JSON：裝置最近一次報到的內容。 */
  hello: text('hello'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const componentStates = sqliteTable(
  'component_states',
  {
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    componentId: text('component_id').notNull(),
    state: text('state').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.deviceId, t.componentId] })],
);

export const events = sqliteTable('events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  deviceId: text('device_id')
    .notNull()
    .references(() => devices.id, { onDelete: 'cascade' }),
  componentId: text('component_id').notNull(),
  name: text('name').notNull(),
  payload: text('payload').notNull(),
  createdAt: integer('created_at').notNull(),
});
