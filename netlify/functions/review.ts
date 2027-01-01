import type { Config, Context } from '@netlify/functions';
import { getDefaultLeadRepository } from '../../src/leads/repository';
import { getDefaultMailer } from '../../src/leads/mailer';
import { reviewApplication, setPricingKeyActive } from '../../src/leads/service';
import { sha256Hex, safeEqualHex } from '../../src/leads/types';
import {
  createAdminSessionCookie,
  getAdminCsrfToken,
  isAdminSessionValid,
  recordLoginResult,
  verifyAdminCsrf,
  verifyAdminPassword,
  checkLoginAllowed,
} from '../../src/leads/adminAuth';
import {
  renderAdminDashboard,
  renderAdminLoginPage,
  renderReviewPage,
  toApplicationsCsv,
} from '../../src/leads/pages';

export const config: Config = {
  path: ['/review', '/review-action', '/admin', '/admin-login', '/admin-action', '/admin-export.csv'],
  rateLimit: {
    windowSize: 60,
    windowLimit: 60,
    aggregateBy: ['ip', 'domain'],
  },
};

const NOINDEX_HEADERS: Record<string, string> = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

function htmlResponse(html: string, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(html, { status, headers: { ...NOINDEX_HEADERS, ...extraHeaders } });
}

function redirect303(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: location, 'Cache-Control': 'no-store' },
  });
}

function getClientIp(req: Request, context: Context): string {
  return (
    (context as { ip?: string }).ip ||
    req.headers.get('x-nf-client-connection-ip') ||
    (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() ||
    'unknown'
  );
}

async function parseFormBody(req: Request): Promise<Record<string, string>> {
  const raw = await req.text();
  if (raw.length > 16384) return {};
  const params = new URLSearchParams(raw);
  const out: Record<string, string> = {};
  for (const [k, v] of params.entries()) {
    if (!(k in out)) out[k] = v;
  }
  return out;
}

function getBaseUrl(req: Request): string {
  return process.env.MCP_PUBLIC_BASE_URL || new URL(req.url).origin;
}

export default async function handler(req: Request, context: Context): Promise<Response> {
  const url = new URL(req.url);
  const pathname = url.pathname;
  const repo = getDefaultLeadRepository();
  const mailer = getDefaultMailer();
  const baseUrl = getBaseUrl(req);
  const isAdmin = isAdminSessionValid(req);

  try {
    // ---------- 后台登录 ----------
    if (pathname === '/admin-login') {
      if (req.method === 'GET') return htmlResponse(renderAdminLoginPage());
      if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
      const ip = getClientIp(req, context);
      const gate = checkLoginAllowed(ip);
      if (!gate.allowed) {
        return htmlResponse(renderAdminLoginPage(`尝试次数过多，请 ${Math.ceil((gate.retryAfterSeconds || 60) / 60)} 分钟后再试。`), 429);
      }
      if (!(process.env.ADMIN_DASHBOARD_PASSWORD || '').trim()) {
        return htmlResponse(renderAdminLoginPage('管理后台密码尚未在 Netlify 环境变量 ADMIN_DASHBOARD_PASSWORD 中配置。'), 503);
      }
      const form = await parseFormBody(req);
      const ok = verifyAdminPassword(form.password || '');
      recordLoginResult(ip, ok);
      if (!ok) return htmlResponse(renderAdminLoginPage('密码不正确。'), 401);
      return htmlResponse('', 303, { Location: '/admin', 'Set-Cookie': createAdminSessionCookie(), 'Cache-Control': 'no-store' });
    }

    // ---------- 总管理后台 ----------
    if (pathname === '/admin') {
      if (!isAdmin) return redirect303('/admin-login');
      const [apps, keys, rawBriefs, rawRevs, rawFeedback] = await Promise.all([
        repo.listApplications(),
        repo.listKeyIndexes(),
        repo.listKvByPrefix('tier3-briefs/'),
        repo.listKvByPrefix('tier3-revisions/'),
        repo.listKvByPrefix('agent-feedback/'),
      ]);
      const byCreatedDesc = (a: any, b: any) => String(b?.created_at || '').localeCompare(String(a?.created_at || ''));
      const briefs = rawBriefs.map((x) => x.value as any).filter(Boolean).sort(byCreatedDesc).slice(0, 50);
      const revisions = rawRevs.map((x) => x.value as any).filter(Boolean).sort(byCreatedDesc).slice(0, 50);
      const allFeedback = rawFeedback.map((x) => x.value as any).filter(Boolean).sort(byCreatedDesc);
      const noticeMap: Record<string, string> = {
        approved: '已通过审批并完成签发（若之前已签发过则保持原 Key 不重复生成）。',
        rejected: '已拒绝该申请。',
        revoked: 'Key 已停用（15 秒内全网生效）。',
        restored: 'Key 已恢复生效。',
      };
      return htmlResponse(
        renderAdminDashboard(
          apps,
          keys,
          getAdminCsrfToken(),
          noticeMap[url.searchParams.get('notice') || ''] || undefined,
          { briefs, revisions },
          { total: allFeedback.length, items: allFeedback.slice(0, 100) },
        ),
      );
    }

    if (pathname === '/admin-export.csv') {
      if (!isAdmin) return redirect303('/admin-login');
      const apps = await repo.listApplications();
      return new Response(toApplicationsCsv(apps), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="ishine-mcp-leads-${new Date().toISOString().slice(0, 10)}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    // ---------- 总后台动作（需登录 Cookie + CSRF） ----------
    if (pathname === '/admin-action') {
      if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
      if (!isAdmin) return redirect303('/admin-login');
      const form = await parseFormBody(req);
      if (!verifyAdminCsrf(form.csrf || '')) {
        return htmlResponse('CSRF 校验失败，请刷新页面后重试。', 403);
      }

      let redirectNotice = 'approved';
      if (form.action === 'revoke_key_label' || form.action === 'restore_key_label') {
        const res = await setPricingKeyActive(repo, String(form.key_label || ''), form.action === 'restore_key_label');
        if (!res.ok) return htmlResponse(res.error || '操作失败', 400);
        redirectNotice = form.action === 'revoke_key_label' ? 'revoked' : 'restored';
      } else if (form.id) {
        const act = form.action as 'approve' | 'reject' | 'revoke_key' | 'restore_key';
        if (act === 'revoke_key' || act === 'restore_key') {
          const app = await repo.getApplication(form.id);
          if (!app?.key_label) return htmlResponse('该申请无关联 Key', 400);
          const res = await setPricingKeyActive(repo, app.key_label, act === 'restore_key');
          if (!res.ok) return htmlResponse(res.error || '操作失败', 400);
          redirectNotice = act === 'revoke_key' ? 'revoked' : 'restored';
        } else if (act === 'approve' || act === 'reject') {
          const res = await reviewApplication(repo, mailer, {
            id: form.id,
            action: act,
            authorizedByAdmin: true,
            baseUrl,
          });
          if (!res.ok) return htmlResponse(res.error || '操作失败', 400);
          redirectNotice = act === 'approve' ? 'approved' : 'rejected';
        }
      }
      return redirect303(`/admin?notice=${encodeURIComponent(redirectNotice)}`);
    }

    // ---------- 邮件链接直达审批页（含专属 token，或管理员已登录 Cookie） ----------
    if (pathname === '/review') {
      const id = url.searchParams.get('id') || '';
      const token = url.searchParams.get('token') || '';
      const app = await repo.getApplication(id);
      if (!app) return htmlResponse('<div style="font-family:sans-serif;padding:40px">未找到该申请记录。</div>', 404);

      if (isAdmin && !token) {
        return htmlResponse(renderReviewPage(app, '', { csrf: getAdminCsrfToken() }));
      }
      if (!token || !safeEqualHex(sha256Hex(token), app.review_token_hash)) {
        return htmlResponse('<div style="font-family:sans-serif;padding:40px">审批链接无效。请使用邮件中的原始审批链接，或前往 <a href="/admin">管理后台</a> 操作。</div>', 403);
      }
      const noticeMap: Record<string, string> = {
        approved: '审批通过！系统已生成专属价格 Key，客户 AI 现在可通过接口自取，客户邮箱也已收到通知邮件。',
        rejected: '已拒绝该申请。',
        revoked: '该客户的 Key 已停用。',
        restored: '该客户的 Key 已恢复。',
        already: '该申请此前已通过审批，未重复生成 Key。',
      };
      return htmlResponse(renderReviewPage(app, token, { notice: noticeMap[url.searchParams.get('notice') || ''] || undefined }));
    }

    if (pathname === '/review-action') {
      if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
      const form = await parseFormBody(req);
      const id = form.id || '';
      const token = form.token || '';
      const csrf = form.csrf || '';

      // 身份判定：token 有效 或 管理员登录 Cookie + CSRF 有效
      let authorizedByAdmin = false;
      if (isAdmin && csrf && verifyAdminCsrf(csrf)) {
        authorizedByAdmin = true;
      }
      if (!authorizedByAdmin) {
        const app = await repo.getApplication(id);
        const tokenOk = app && token && safeEqualHex(sha256Hex(token), app.review_token_hash);
        if (!tokenOk) {
          return htmlResponse('<div style="font-family:sans-serif;padding:40px">链接凭证无效或已失效。请回到原邮件点击审批链接，或登录 <a href="/admin">管理后台</a> 操作。</div>', 403);
        }
      }

      const act = form.action;
      if (act === 'revoke_key' || act === 'restore_key') {
        const app = await repo.getApplication(id);
        if (!app?.key_label) return htmlResponse('该申请无关联 Key', 400);
        const r = await setPricingKeyActive(repo, app.key_label, act === 'restore_key');
        if (!r.ok) return htmlResponse(r.error || '操作失败', 400);
        const redirectBase = `/review?id=${encodeURIComponent(id)}`;
        return redirect303(`${redirectBase}${token ? `&token=${encodeURIComponent(token)}` : ''}&notice=${act === 'revoke_key' ? 'revoked' : 'restored'}`);
      }

      if (act !== 'approve' && act !== 'reject') return htmlResponse('无效操作', 400);
      const res = await reviewApplication(repo, mailer, {
        id,
        token: token || undefined,
        action: act,
        note: form.note,
        authorizedByAdmin,
        baseUrl,
      });
      if (!res.ok) return htmlResponse(res.error || '操作失败', 400);

      const noticeKey = act === 'reject' ? 'rejected' : res.already ? 'already' : 'approved';
      return redirect303(
        `/review?id=${encodeURIComponent(id)}${token ? `&token=${encodeURIComponent(token)}` : ''}&notice=${noticeKey}`,
      );
    }

    return new Response('Not Found', { status: 404 });
  } catch (e: any) {
    console.error('review handler error:', e?.message || e);
    return htmlResponse('<div style="font-family:sans-serif;padding:40px">服务器处理时遇到临时错误，请稍后重试或到 <a href="/admin">管理后台</a> 查看。</div>', 500);
  }
}
