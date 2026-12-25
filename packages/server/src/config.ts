export interface ServerConfig {
  host: string;
  port: number;
  /** 前端建置產物的目錄；未設定時只提供 API。 */
  webDist: string | undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT 不合法：${env.PORT}`);
  }
  return {
    host: env.HOST ?? '0.0.0.0',
    port,
    webDist: env.WEB_DIST || undefined,
  };
}
