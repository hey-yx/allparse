import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from './app';
import { logger } from '@/infra/logger';

const PORT = Number(process.env.PORT ?? 7777);

if (!existsSync(resolve(process.cwd(), '.env')) && !process.env.ADMIN_PASSWORD) {
  logger.warn('未检测到 .env 文件，当前使用内置默认配置运行；生产部署请先 cp .env.example .env 并修改 ADMIN_PASSWORD');
} else if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD.trim() === 'allparse-admin') {
  logger.warn('管理台当前使用默认密码 allparse-admin，生产环境请在 .env 中修改 ADMIN_PASSWORD');
}

const app = createApp();
app.listen(PORT, () => {
  logger.info({ port: PORT }, 'ALLParse listening');
});

// 优雅关闭
process.on('SIGTERM', () => {
  logger.info('SIGTERM, stopping');
  app.stop();
  process.exit(0);
});
process.on('SIGINT', () => {
  app.stop();
  process.exit(0);
});
