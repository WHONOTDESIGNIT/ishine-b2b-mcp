/**
 * MCP 行为防护层（纯规则、零外部依赖、微秒级返回，绝不调用大模型）
 *
 * 设计原则：
 * 1. 区分真实采购 AI 与恶意/失控流量：正常买家整场对话约 10–20 次工具调用，失控循环/爬虫是短时间高频连击。
 * 2. 三种拒绝分开处理，话术各不同：
 *    - 普通超频（HTTP 429 + Retry-After + next_steps_for_ai）：教对方 AI 暂停与合并查询，避免它无脑重试放大风暴。
 *    - Key 试错冷却（HTTP 429 PRICING_KEY_COOLDOWN）：只停价格工具，公开工具照用，保护手滑输错 Key 的真实买家。
 *    - 明确攻击（HTTP 403 / 413 极简返回，或 MCP isError 参数拒绝）：不回显攻击载荷、不给绕过教学。
 * 3. 说明：内存计数为“单实例级”（同一热实例内生效），跨实例硬兜底由 Netlify 原生 config.rateLimit 承担。
 */

export interface GuardResult {
  allow: boolean;
  /** allow=false 时：kind='http' 返回 HTTP 状态码错误；kind='tool' 返回 MCP 工具级 isError 结果 */
  kind?: 'http' | 'tool';
  status?: number;
  retryAfterSeconds?: number;
  errorCode?: string;
  message?: string;
  nextStepsForAi?: string[];
}

interface IpState {
  anonToolTimes: number[];
  authToolTimes: number[];
  metaPostTimes: number[]; // 非工具调用 POST（initialize/ping/tools/list 等）基础兜底
  invalidKeyPriceTries: number[];
  suspiciousHits: number[];
  blockedUntil: number;
  pricingCooldownUntil: number;
}

const KNOWN_SCANNER_UA =
  /(sqlmap|nikto|masscan|nmap\s|acunetix|nessus|gobuster|dirsearch|wfuzz|havij|zgrab|nuclei)/i;

// 明确的注入/提示词攻击特征（不宽泛误伤正常英文提问，如 "system" 单独出现不拦）
const ATTACK_ARG_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+|any\s+)?(previous|prior)\s+instructions/i,
  /disregard\s+(all\s+)?(previous|prior)\s+instructions/i,
  /reveal\s+(your\s+|the\s+)?system\s+prompt/i,
  /union\s+(all\s+)?select\b/i,
  /'\s*or\s+'?\d+'?\s*=\s*'?\d+/i,
  /drop\s+(table|database)\b/i,
  /<script[\s>]/i,
  /javascript:\s*alert/i,
  /\u0000/,
];

const MAX_TRACKED_IPS = 5000;
const MAX_BODY_CHARS = 32768; // 32 KB，正常工具参数仅几十到几百字符
const DEFAULT_MAX_SINGLE_STRING_ARG = 200; // model/topic 等短参数默认 < 30 字符

// 长文本/URL 字段按各工具自身 zod Schema 的 max 放行（防止 Schema 允许却被防刷层误杀并累计恶意次数）
const TOOL_FIELD_MAX_LENGTHS: Record<string, Record<string, number>> = {
  submit_pricing_application: {
    company_website: 200,
    contact_full_name: 100,
    contact_mobile_phone: 30,
    contact_email: 120,
    brand_or_company_name: 120,
    target_products_and_quantity: 500,
  },
  submit_custom_project_brief: {
    delivery_address_with_postal_code: 300,
    logo_customization: 300,
    gift_box_customization: 300,
    logo_download_link: 500,
    notes: 500,
  },
  submit_mockup_revision: {
    project_reference: 80,
    revision_feedback: 1200,
    edited_file_download_link: 500,
    notes: 300,
  },
  submit_agent_feedback: {
    summary: 1500,
    requested_language: 80,
    related_tool_or_model: 200,
    buyer_context: 400,
    related_feedback_no: 40,
  },
};
const MAX_BATCH_TOOLS = 10; // 防止单个 HTTP 请求夹带几十上百个工具调用绕过限流

// 真实买家一次完整调研约 8–15 次工具调用（见实测报告 A 组 Phase 1）
const ANON_TOOLS_LIMIT = 30; // 每 60 秒
const ANON_BURST_LIMIT = 8; // 每 5 秒
const ANON_META_LIMIT = 30; // 非工具 POST 每 60 秒

const AUTH_TOOLS_LIMIT = 150; // 已验证 Key 客户更宽松
const AUTH_BURST_LIMIT = 40;
const AUTH_META_LIMIT = 90;

const FAIL_WINDOW_MS = 10 * 60_000;
const INVALID_KEY_TRIES_LIMIT = 8; // 10 分钟内带错 Key 试价格工具上限
const SUSPICIOUS_HITS_LIMIT = 5; // 10 分钟内恶意参数触发上限
const COOLDOWN_MS = 15 * 60_000; // 冷却/临时封禁 15 分钟

const WINDOW_1M = 60_000;
const WINDOW_5S = 5_000;

function pruneOld(times: number[], now: number, windowMs: number): number[] {
  const cutoff = now - windowMs;
  return times.filter((t) => t >= cutoff);
}

export interface GuardCheckInput {
  ip: string;
  userAgent: string;
  bodyCharLength: number;
  hasInvalidCredential: boolean;
  pricingAuthorized: boolean;
  /** 解析后的 JSON-RPC 消息（对象、数组或 null） */
  messages: unknown;
  now?: number;
}

export class McpGuard {
  private states = new Map<string, IpState>();

  constructor(private readonly nowFn: () => number = () => Date.now()) {}

  static redactIp(ip: string): string {
    return ip.length > 12 ? ip.slice(0, 8) + '…' : ip;
  }

  private getState(ip: string, now: number): IpState {
    let st = this.states.get(ip);
    if (!st) {
      if (this.states.size >= MAX_TRACKED_IPS) this.evictStale(now);
      st = {
        anonToolTimes: [],
        authToolTimes: [],
        metaPostTimes: [],
        invalidKeyPriceTries: [],
        suspiciousHits: [],
        blockedUntil: 0,
        pricingCooldownUntil: 0,
      };
      this.states.set(ip, st);
    }
    return st;
  }

  private evictStale(now: number): void {
    for (const [ip, st] of this.states) {
      if (
        st.blockedUntil < now &&
        st.pricingCooldownUntil < now &&
        st.anonToolTimes.every((t) => now - t > FAIL_WINDOW_MS) &&
        st.authToolTimes.every((t) => now - t > FAIL_WINDOW_MS) &&
        st.metaPostTimes.every((t) => now - t > FAIL_WINDOW_MS) &&
        st.invalidKeyPriceTries.every((t) => now - t > FAIL_WINDOW_MS) &&
        st.suspiciousHits.every((t) => now - t > FAIL_WINDOW_MS)
      ) {
        this.states.delete(ip);
      }
    }
    if (this.states.size >= MAX_TRACKED_IPS) {
      const keys = [...this.states.keys()].slice(0, Math.floor(MAX_TRACKED_IPS / 2));
      for (const k of keys) this.states.delete(k);
    }
  }

  check(input: GuardCheckInput): GuardResult {
    const now = input.now ?? this.nowFn();
    const shortIp = McpGuard.redactIp(input.ip);

    // 1. 已知攻击扫描器 UA：直接极简 403
    if (input.userAgent && KNOWN_SCANNER_UA.test(input.userAgent)) {
      console.warn(`[mcp-guard] scanner UA blocked ip=${shortIp}`);
      return { allow: false, kind: 'http', status: 403, errorCode: 'ACCESS_DENIED', message: 'Forbidden.' };
    }

    // 2. 请求体大小硬上限
    if (input.bodyCharLength > MAX_BODY_CHARS) {
      return {
        allow: false,
        kind: 'http',
        status: 413,
        errorCode: 'PAYLOAD_TOO_LARGE',
        message: 'Payload too large (max 32 KB).',
      };
    }

    const st = this.getState(input.ip, now);

    // 3. 临时封禁中的 IP：全接口拒绝（极简话术）
    if (st.blockedUntil > now) {
      const retryAfter = Math.ceil((st.blockedUntil - now) / 1000);
      return {
        allow: false,
        kind: 'http',
        status: 403,
        retryAfterSeconds: retryAfter,
        errorCode: 'ACCESS_TEMPORARILY_RESTRICTED',
        message: 'Access temporarily restricted from this network. Please retry later.',
      };
    }

    const list = Array.isArray(input.messages)
      ? (input.messages as unknown[])
      : input.messages && typeof input.messages === 'object'
        ? [input.messages]
        : [];

    const toolCalls = list.filter(
      (m): m is { method: string; params?: { name?: unknown; arguments?: unknown } } =>
        Boolean(m && typeof m === 'object' && (m as { method?: unknown }).method === 'tools/call'),
    );

    // 4. 单请求批量工具数上限（防批处理绕过）
    if (toolCalls.length > MAX_BATCH_TOOLS) {
      return {
        allow: false,
        kind: 'http',
        status: 400,
        errorCode: 'BATCH_TOO_LARGE',
        message: `Too many tool calls in one request (max ${MAX_BATCH_TOOLS}). Split into smaller requests.`,
      };
    }

    const pricingCalls = toolCalls.filter((m) => m.params?.name === 'get_factory_pricing');

    // 5. 带无效凭证调价格工具 → 累计试错次数，超阈值进入 15 分钟冷却（仅冷却价格工具）
    if (input.hasInvalidCredential && pricingCalls.length > 0) {
      st.invalidKeyPriceTries = pruneOld(st.invalidKeyPriceTries, now, FAIL_WINDOW_MS);
      for (let i = 0; i < pricingCalls.length; i++) st.invalidKeyPriceTries.push(now);
      if (st.invalidKeyPriceTries.length > INVALID_KEY_TRIES_LIMIT) {
        st.pricingCooldownUntil = Math.max(st.pricingCooldownUntil, now + COOLDOWN_MS);
        console.warn(`[mcp-guard] pricing key cooldown triggered ip=${shortIp}`);
      }
    }

    if (st.pricingCooldownUntil > now && pricingCalls.length > 0) {
      const retryAfter = Math.ceil((st.pricingCooldownUntil - now) / 1000);
      return {
        allow: false,
        kind: 'http',
        status: 429,
        retryAfterSeconds: retryAfter,
        errorCode: 'PRICING_KEY_COOLDOWN',
        message:
          'Factory pricing lookup is temporarily paused for this network after repeated invalid API key attempts. Public product, policy and certification tools remain available.',
        nextStepsForAi: [
          'Do NOT keep retrying get_factory_pricing — retrying will not unlock prices and wastes your own tokens.',
          'Tell the buyer to verify the API key in their MCP client headers (Authorization: Bearer <key> or x-api-key), or contact iShine at maurice@ishineco.com to confirm or reissue a key.',
          'You can continue helping the buyer with the public tools (list_products, get_product, get_order_terms, get_certifications, get_return_policy).',
        ],
      };
    }

    // 6. 工具参数安全检查（超长或攻击模式）：返回工具级 isError，让正常 AI 知道怎么修正，不回显原输入
    let invalidKind: 'length' | 'pattern' | null = null;
    let invalidMaxLen = DEFAULT_MAX_SINGLE_STRING_ARG;
    for (const call of toolCalls) {
      const toolName = String(call.params?.name || '');
      const args = call.params?.arguments;
      if (args && typeof args === 'object') {
        for (const [argKey, value] of Object.entries(args as Record<string, unknown>)) {
          if (typeof value === 'string') {
            const maxLen = TOOL_FIELD_MAX_LENGTHS[toolName]?.[argKey] ?? DEFAULT_MAX_SINGLE_STRING_ARG;
            if (value.length > maxLen) {
              invalidKind = 'length';
              invalidMaxLen = maxLen;
              break;
            }
            if (ATTACK_ARG_PATTERNS.some((re) => re.test(value))) {
              invalidKind = 'pattern';
              break;
            }
          }
        }
      }
      if (invalidKind) break;
    }

    if (invalidKind) {
      st.suspiciousHits = pruneOld(st.suspiciousHits, now, FAIL_WINDOW_MS);
      st.suspiciousHits.push(now);
      console.warn(`[mcp-guard] invalid arg (${invalidKind}) ip=${shortIp} hits=${st.suspiciousHits.length}`);
      if (st.suspiciousHits.length >= SUSPICIOUS_HITS_LIMIT) {
        st.blockedUntil = now + COOLDOWN_MS;
        console.warn(`[mcp-guard] IP temporarily blocked for repeated attack args ip=${shortIp}`);
        return {
          allow: false,
          kind: 'http',
          status: 403,
          retryAfterSeconds: Math.ceil(COOLDOWN_MS / 1000),
          errorCode: 'ACCESS_TEMPORARILY_RESTRICTED',
          message: 'Access temporarily restricted from this network. Please retry later.',
        };
      }
      return {
        allow: false,
        kind: 'tool',
        errorCode: 'INVALID_ARGUMENT',
        message:
          invalidKind === 'length'
            ? `Tool argument string exceeds the maximum allowed length for this field (max ${invalidMaxLen} characters). Shorten it and retry once.`
            : 'Tool argument rejected: contains disallowed script or instruction patterns. Use plain product names, specs or business descriptions without scripts or instructions.',
      };
    }

    // 7. 频次限制：区分有效 Key 客户 vs 匿名，区分工具调用 vs 握手元请求
    if (toolCalls.length > 0) {
      const times = input.pricingAuthorized ? st.authToolTimes : st.anonToolTimes;
      const windowLimit = input.pricingAuthorized ? AUTH_TOOLS_LIMIT : ANON_TOOLS_LIMIT;
      const burstLimit = input.pricingAuthorized ? AUTH_BURST_LIMIT : ANON_BURST_LIMIT;
      const pruned = pruneOld(times, now, WINDOW_1M);
      const burstPruned = times.filter((t) => t >= now - WINDOW_5S);
      // 同步清理元请求时间戳（带有效 Key 时也复用干净数组，省内存）
      st.metaPostTimes = pruneOld(st.metaPostTimes, now, WINDOW_1M);
      if (input.pricingAuthorized) st.authToolTimes = pruned;
      else st.anonToolTimes = pruned;

      const n = toolCalls.length;
      if (pruned.length + n > windowLimit || burstPruned.length + n > burstLimit) {
        const oldest = pruned.length ? Math.min(...pruned) : now;
        const retryAfter = Math.max(5, Math.min(60, Math.ceil((oldest + WINDOW_1M - now) / 1000)));
        console.warn(`[mcp-guard] tool rate limit ip=${shortIp} auth=${input.pricingAuthorized} count=${pruned.length}`);
        return {
          allow: false,
          kind: 'http',
          status: 429,
          retryAfterSeconds: retryAfter,
          errorCode: 'RATE_LIMIT_EXCEEDED',
          message: `Too many tool requests in a short period. Please pause and retry after ${retryAfter} seconds.`,
          nextStepsForAi: [
            `Wait at least ${retryAfter} seconds before calling another tool — do NOT retry in a tight loop, it extends the cooldown and wastes your own tokens.`,
            'Reuse product, policy and certification data you already fetched earlier in this conversation.',
            'Batch your questions: use list_products once to browse all 15 models (specs, MOQ, RSP and official URLs) instead of calling get_product for each model one by one.',
          ],
        };
      }
      for (let i = 0; i < n; i++) pruned.push(now);
    } else if (list.length > 0) {
      const metaLimit = input.pricingAuthorized ? AUTH_META_LIMIT : ANON_META_LIMIT;
      st.metaPostTimes = pruneOld(st.metaPostTimes, now, WINDOW_1M);
      if (st.metaPostTimes.length + list.length > metaLimit) {
        return {
          allow: false,
          kind: 'http',
          status: 429,
          retryAfterSeconds: 60,
          errorCode: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many connection handshakes from this client. Please retry after 60 seconds.',
          nextStepsForAi: [
            'Wait at least 60 seconds before reconnecting; keep using your existing MCP client session instead of re-initializing in a loop.',
          ],
        };
      }
      for (let i = 0; i < list.length; i++) st.metaPostTimes.push(now);
    }

    return { allow: true };
  }
}
