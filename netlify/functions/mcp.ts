import type { Config, Context } from '@netlify/functions';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { timingSafeEqual } from 'node:crypto';
import { createMcpServer } from '../../src/server';
import { McpGuard, type GuardResult } from '../../src/security/mcpGuard';
import { findActiveDynamicKeyLabel } from '../../src/leads/dynamicKeys';

export const config: Config = {
  path: '/mcp',
  // Netlify CDN 边缘硬兜底（跨实例生效，超限由平台直接返回 429，不消耗函数计算）：
  // 90 次 HTTP POST / 60 秒 / IP —— 正常买家整场对话约十几次请求，留 5 倍以上余量
  rateLimit: {
    windowSize: 60,
    windowLimit: 90,
    aggregateBy: ['ip', 'domain'],
  },
};

// 模块级单例：同一热实例处理多个请求时共享计数器（微秒级内存操作，不调用任何大模型）
const guard = new McpGuard();

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, X-Api-Key, Mcp-Session-Id, Last-Event-ID, MCP-Protocol-Version',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id, MCP-Protocol-Version, Retry-After',
  'Cache-Control': 'no-store',
};

function safeEqual(aStr: string, bStr: string): boolean {
  const a = Buffer.from(aStr);
  const b = Buffer.from(bStr);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** 解析 PRICING_API_KEYS：支持 JSON 对象 {"客户标签":"密钥"} 或 逗号分隔字符串 key1,key2 */
function loadPricingKeys(): Array<{ label: string; key: string }> {
  const raw = (process.env.PRICING_API_KEYS || '').trim();
  if (!raw) return [];
  if (raw.startsWith('{')) {
    try {
      const obj = JSON.parse(raw) as Record<string, string>;
      return Object.entries(obj)
        .filter(([label, k]) => label.trim() && typeof k === 'string' && k.trim())
        .map(([label, k]) => ({ label: label.trim(), key: k.trim() }));
    } catch {
      console.error('mcp: PRICING_API_KEYS JSON 解析失败，回退按逗号分隔解析');
    }
  }
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((key) => ({ label: 'partner', key }));
}

function extractPresentedCredentials(req: Request): string[] {
  const creds: string[] = [];
  const apiKey = req.headers.get('x-api-key');
  if (apiKey?.trim()) creds.push(apiKey.trim());
  const auth = req.headers.get('authorization') || '';
  if (auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token) creds.push(token);
  }
  return creds;
}

interface RequestAuth {
  allowEndpoint: boolean;
  pricingAuthorized: boolean;
  pricingClientLabel: string | null;
  hasInvalidCredential: boolean;
}

function jsonResponse(body: unknown, status: number, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', ...extraHeaders },
  });
}

function buildGuardHttpResponse(g: GuardResult): Response {
  return jsonResponse(
    {
      error_code: g.errorCode || 'ACCESS_DENIED',
      message: g.message || 'Request rejected.',
      ...(g.retryAfterSeconds != null ? { retry_after_seconds: g.retryAfterSeconds } : {}),
      ...(g.nextStepsForAi ? { next_steps_for_ai: g.nextStepsForAi } : {}),
    },
    g.status || 403,
    g.retryAfterSeconds != null ? { 'Retry-After': String(g.retryAfterSeconds) } : {},
  );
}

function buildGuardToolErrorResponse(parsed: unknown, g: GuardResult): Response {
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  const id = first && typeof first === 'object' ? ((first as { id?: unknown }).id ?? null) : null;
  return jsonResponse(
    {
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify({ error_code: g.errorCode, message: g.message }) }],
        isError: true,
      },
    },
    200,
  );
}

async function resolveRequestAuth(req: Request): Promise<RequestAuth> {
  const creds = extractPresentedCredentials(req);
  const adminToken = (process.env.MCP_BEARER_TOKEN || '').trim();
  const pricingKeys = loadPricingKeys();

  let pricingAuthorized = false;
  let pricingClientLabel: string | null = null;

  for (const c of creds) {
    const matched = pricingKeys.find((item) => safeEqual(c, item.key));
    if (matched) {
      pricingAuthorized = true;
      pricingClientLabel = matched.label;
      break;
    }
  }

  // 若设置了全局 MCP_BEARER_TOKEN：持有全局 token 可直接访问并拥有价格权限（方便业主本人测试）；
  // 未设全局 token：端点公开可连，仅价格工具受 pricing key 保护。
  if (adminToken) {
    const hasAdmin = creds.some((c) => safeEqual(c, adminToken));
    if (hasAdmin) {
      return {
        allowEndpoint: true,
        pricingAuthorized: true,
        pricingClientLabel: pricingClientLabel || 'owner-admin',
        hasInvalidCredential: false,
      };
    }
    return {
      allowEndpoint: pricingAuthorized,
      pricingAuthorized,
      pricingClientLabel,
      hasInvalidCredential: creds.length > 0 && !pricingAuthorized,
    };
  }

  // 静态环境变量未匹配时，检查数据库动态签发且处于 active 状态的价格 Key（支持审批页一键签发/吊销即时生效）
  if (!pricingAuthorized) {
    for (const c of creds) {
      const dynLabel = await findActiveDynamicKeyLabel(c);
      if (dynLabel) {
        pricingAuthorized = true;
        pricingClientLabel = dynLabel;
        break;
      }
    }
  }

  return {
    allowEndpoint: true,
    pricingAuthorized,
    pricingClientLabel,
    hasInvalidCredential: creds.length > 0 && !pricingAuthorized,
  };
}

export default async function handler(req: Request, _context: Context): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return new Response(
      JSON.stringify({ error: 'Method not allowed. This stateless MCP endpoint accepts POST requests only.' }),
      { status: 405, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } },
    );
  }

  const auth = await resolveRequestAuth(req);
  const rawBody = await req.text();

  // 行为防护层：超频 / 穷举 Key / 注入参数 / 扫描器（在任何工具执行前拦截）
  let parsedBody: unknown = null;
  try {
    parsedBody = JSON.parse(rawBody);
  } catch {
    parsedBody = null;
  }
  const ip =
    (_context as { ip?: string }).ip ||
    req.headers.get('x-nf-client-connection-ip') ||
    (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() ||
    'unknown';
  const decision = guard.check({
    ip,
    userAgent: req.headers.get('user-agent') || '',
    bodyCharLength: rawBody.length,
    hasInvalidCredential: auth.hasInvalidCredential,
    pricingAuthorized: auth.pricingAuthorized,
    messages: parsedBody,
  });
  if (!decision.allow) {
    return decision.kind === 'tool' ? buildGuardToolErrorResponse(parsedBody, decision) : buildGuardHttpResponse(decision);
  }

  if (!auth.allowEndpoint) {
    return new Response(
      JSON.stringify({ error: 'Unauthorized. Provide a valid API key to connect.' }),
      {
        status: 401,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/json',
          'WWW-Authenticate': 'Bearer',
        },
      },
    );
  }

  try {
    const accept = req.headers.get('accept') || '';
    let forwardReq = req;
    if (!accept.includes('application/json') || !accept.includes('text/event-stream')) {
      const headers = new Headers(req.headers);
      headers.set('Accept', 'application/json, text/event-stream');
      forwardReq = new Request(req.url, {
        method: req.method,
        headers,
        body: rawBody,
      });
    } else {
      forwardReq = new Request(req.url, {
        method: req.method,
        headers: req.headers,
        body: rawBody,
      });
    }

    const server = createMcpServer({
      pricingAuthorized: auth.pricingAuthorized,
      pricingClientLabel: auth.pricingClientLabel,
      leadContext: { ip, baseUrl: new URL(req.url).origin, pricingAuthorized: auth.pricingAuthorized, pricingClientLabel: auth.pricingClientLabel },
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    await server.connect(transport);
    const response = await transport.handleRequest(forwardReq);

    const headers = new Headers(response.headers);
    for (const [k, v] of Object.entries(CORS_HEADERS)) headers.set(k, v);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  } catch (error) {
    console.error('mcp handler error:', error);
    return new Response(
      JSON.stringify({ error: 'Internal MCP error. Please retry or contact service@ishineco.com.' }),
      { status: 500, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } },
    );
  }
}
