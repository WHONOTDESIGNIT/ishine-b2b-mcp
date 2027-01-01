import { createHash, timingSafeEqual } from 'node:crypto';
import { hmacSha256Hex } from './types';

export const ADMIN_COOKIE_NAME = 'ishine_mcp_admin';
const SESSION_TTL_SECONDS = 30 * 24 * 3600; // 30 天

function sessionSecret(): string {
  const pw = (process.env.ADMIN_DASHBOARD_PASSWORD || '').trim();
  if (!pw) return '';
  return createHash('sha256').update(`ishine-mcp-admin-secret:${pw}`, 'utf8').digest('hex');
}

function safeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return timingSafeEqual(ba, bb);
}

export function verifyAdminPassword(candidate: string): boolean {
  const expected = (process.env.ADMIN_DASHBOARD_PASSWORD || '').trim();
  if (!expected) return false;
  return safeEqualStr(candidate, expected);
}

export function createAdminSessionCookie(now = Date.now()): string {
  const exp = Math.floor(now / 1000) + SESSION_TTL_SECONDS;
  const sig = hmacSha256Hex(sessionSecret(), `admin-session|${exp}`);
  return `${ADMIN_COOKIE_NAME}=v1.${exp}.${sig}; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_TTL_SECONDS}; Path=/`;
}

function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

export function isAdminSessionValid(req: Request, now = Date.now()): boolean {
  const raw = parseCookies(req.headers.get('cookie'))[ADMIN_COOKIE_NAME];
  if (!raw || !sessionSecret()) return false;
  const parts = raw.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < Math.floor(now / 1000)) return false;
  const expectedSig = hmacSha256Hex(sessionSecret(), `admin-session|${exp}`);
  return safeEqualStr(parts[2], expectedSig);
}

export function getAdminCsrfToken(): string {
  // 固定与会话密钥绑定的 HMAC：不随当前秒数变化，避免后台页面停留几秒后再点按钮就 403
  return hmacSha256Hex(sessionSecret(), 'admin-csrf-v1');
}

export function verifyAdminCsrf(token: string): boolean {
  return safeEqualStr(token, getAdminCsrfToken());
}

/** 登录密码试错保护（单实例内存计数）：5 次失败锁 10 分钟 */
const loginFails = new Map<string, { count: number; windowStart: number; blockedUntil: number }>();

export function checkLoginAllowed(ip: string, now = Date.now()): { allowed: boolean; retryAfterSeconds?: number } {
  const rec = loginFails.get(ip);
  if (rec && rec.blockedUntil > now) {
    return { allowed: false, retryAfterSeconds: Math.ceil((rec.blockedUntil - now) / 1000) };
  }
  return { allowed: true };
}

export function recordLoginResult(ip: string, success: boolean, now = Date.now()): void {
  if (success) {
    loginFails.delete(ip);
    return;
  }
  let rec = loginFails.get(ip);
  if (!rec || now - rec.windowStart > 10 * 60_000) {
    rec = { count: 0, windowStart: now, blockedUntil: 0 };
  }
  rec.count += 1;
  if (rec.count >= 5) {
    rec.blockedUntil = now + 10 * 60_000;
    rec.count = 0;
    rec.windowStart = now;
  }
  loginFails.set(ip, rec);
}
