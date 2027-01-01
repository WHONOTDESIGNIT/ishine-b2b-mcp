import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { Context } from '@netlify/functions';
import handler from '../netlify/functions/mcp';

/** 把本地 Node HTTP 请求转成 Web Request 交给 Netlify 函数处理（本地开发/测试专用） */
export function startLocalServer(port = 8888): Promise<{ server: http.Server; url: string }> {
  const server = http.createServer(async (nodeReq, nodeRes) => {
    try {
      const url = new URL(nodeReq.url || '/', `http://${nodeReq.headers.host || 'localhost'}`);

      // 根路径返回一个简单的说明页，方便浏览器直接打开查看
      if (url.pathname === '/' && nodeReq.method === 'GET') {
        const htmlPath = path.resolve(process.cwd(), 'public', 'index.html');
        const html = fs.existsSync(htmlPath)
          ? fs.readFileSync(htmlPath, 'utf8')
          : '<h1>iShine MCP</h1><p>POST to /mcp</p>';
        nodeRes.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        nodeRes.end(html);
        return;
      }

      const chunks: Buffer[] = [];
      for await (const chunk of nodeReq) chunks.push(Buffer.from(chunk));
      const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;

      const headers = new Headers();
      for (const [k, v] of Object.entries(nodeReq.headers)) {
        if (typeof v === 'string') headers.set(k, v);
        else if (Array.isArray(v)) for (const item of v) headers.append(k, item);
      }

      const webReq = new Request(`http://127.0.0.1${url.pathname}${url.search}`, {
        method: nodeReq.method || 'GET',
        headers,
        body: nodeReq.method === 'GET' || nodeReq.method === 'HEAD' ? undefined : body,
      });

      const webRes = await handler(webReq, {} as Context);
      const resHeaders: Record<string, string> = {};
      webRes.headers.forEach((value, key) => {
        resHeaders[key] = value;
      });
      nodeRes.writeHead(webRes.status, resHeaders);
      const buf = Buffer.from(await webRes.arrayBuffer());
      nodeRes.end(buf);
    } catch (err) {
      nodeRes.writeHead(500, { 'Content-Type': 'application/json' });
      nodeRes.end(JSON.stringify({ error: String(err) }));
    }
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      resolve({ server, url: `http://127.0.0.1:${actualPort}/mcp` });
    });
  });
}
