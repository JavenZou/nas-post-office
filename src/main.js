import { createApp } from './server.js';

async function main() {
  const app = await createApp();
  const port = await app.listen();
  const { ctx } = app;
  console.log(`[ready] NAS 小邮局已启动: http://127.0.0.1:${port}/admin/`);
  console.log('[ready] 上传页地址由管理端二维码生成，二维码内令牌密钥只保存在扫码链接的 # 片段中。');

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[stop] 收到 ${signal}，正在停止服务...`);
    try {
      await app.close();
    } catch (err) {
      console.error('[stop] 关闭失败:', err.message);
    }
    process.exit(0);
  }
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (err) => {
    console.error('[fatal] unhandledRejection:', err);
  });
}

main().catch((err) => {
  console.error('[fatal] 启动失败:', err);
  process.exit(1);
});
