import { startLocalServer } from './local-http';

const port = Number(process.env.PORT || 8888);
startLocalServer(port).then(({ url }) => {
  console.log('────────────────────────────────────────────────────');
  console.log('  iShine MCP 本地测试服务器已启动');
  console.log(`  MCP 端点 (Streamable HTTP): ${url}`);
  console.log(`  说明页面 (浏览器打开):      http://localhost:${port}/`);
  console.log('  按 Ctrl+C 停止');
  console.log('────────────────────────────────────────────────────');
});
