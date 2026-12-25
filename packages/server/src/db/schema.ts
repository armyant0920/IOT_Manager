import { index, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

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

export const rules = sqliteTable('rules', {
  id: text('id').primaryKey(),
  /** JSON：RuleDefinition（格式定義在 @iot/core）。 */
  definition: text('definition').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const ruleRuns = sqliteTable(
  'rule_runs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    ruleId: text('rule_id')
      .notNull()
      .references(() => rules.id, { onDelete: 'cascade' }),
    reason: text('reason', { enum: ['time', 'state', 'event', 'manual'] }).notNull(),
    status: text('status', { enum: ['ok', 'failed', 'skipped'] }).notNull(),
    detail: text('detail').notNull(),
    startedAt: integer('started_at').notNull(),
    finishedAt: integer('finished_at').notNull(),
  },
  (t) => [index('rule_runs_rule').on(t.ruleId, t.id)],
);

export const notifications = sqliteTable('notifications', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  body: text('body').notNull(),
  createdAt: integer('created_at').notNull(),
  readAt: integer('read_at'),
});

/** 感測值與開關狀態的歷史。只在數值改變、或隔一段時間才記一筆。 */
export const history = sqliteTable(
  'history',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    componentId: text('component_id').notNull(),
    field: text('field').notNull(),
    value: real('value').notNull(),
    at: integer('at').notNull(),
  },
  (t) => [index('history_series').on(t.deviceId, t.componentId, t.field, t.at)],
);

export const pushSubscriptions = sqliteTable('push_subscriptions', {
  endpoint: text('endpoint').primaryKey(),
  /** JSON：瀏覽器給的推播訂閱資訊。 */
  subscription: text('subscription').notNull(),
  createdAt: integer('created_at').notNull(),
});

/** 給外部程式（Claude 桌面版的擴充套件）用的連線權杖。 */
export const apiTokens = sqliteTable('api_tokens', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at').notNull(),
  lastUsedAt: integer('last_used_at'),
});

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});
