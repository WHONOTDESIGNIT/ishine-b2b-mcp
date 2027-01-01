import type { ApplicationRecord } from './types';

export interface MailMessage {
  to: string | string[];
  cc?: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  sendMail(msg: MailMessage): Promise<{ ok: boolean; error?: string }>;
}

export function escapeHtml(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 企业微信邮箱 SMTP 发送（smtp.exmail.qq.com:465 SSL）。
 * 惰性创建 transporter，未配置 SMTP 环境变量时返回明确错误而不抛异常（由调用方降级处理）。
 */
export class ExmailSmtpMailer implements Mailer {
  private transportPromise: Promise<any> | null = null;

  private getTransport() {
    const user = (process.env.SMTP_USER || '').trim();
    const pass = (process.env.SMTP_PASS || process.env.SMTP_AUTH_CODE || '').trim();
    if (!user || !pass) return null;
    if (!this.transportPromise) {
      this.transportPromise = import('nodemailer').then(({ default: nodemailer }) =>
        nodemailer.createTransport({
          host: (process.env.SMTP_HOST || 'smtp.exmail.qq.com').trim(),
          port: Number(process.env.SMTP_PORT || 465),
          secure: true, // SSL 465
          auth: { user, pass },
          pool: false,
          connectionTimeout: 8000,
              greetingTimeout: 8000,
          socketTimeout: 12000,
        }),
      );
    }
    return this.transportPromise;
  }

  async sendMail(msg: MailMessage): Promise<{ ok: boolean; error?: string }> {
    try {
      const tp = await this.getTransport();
      if (!tp) return { ok: false, error: 'smtp_not_configured' };
      const fromName = process.env.SMTP_FROM_NAME || 'Maurice | iShine';
      await tp.sendMail({
        from: `"${fromName.replace(/"/g, '')}" <${process.env.SMTP_USER}>`,
        replyTo: 'maurice@ishineco.com',
        to: msg.to,
        ...(msg.cc ? { cc: msg.cc } : {}),
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
      });
      return { ok: true };
    } catch (e: any) {
      console.error('mailer: send failed:', e?.message || e);
      return { ok: false, error: String(e?.message || e).slice(0, 200) };
    }
  }
}

let defaultMailer: Mailer | null = null;
export function getDefaultMailer(): Mailer {
  if (!defaultMailer) defaultMailer = new ExmailSmtpMailer();
  return defaultMailer;
}

/** 测试或自定义嵌入时替换默认邮件实例 */
export function setDefaultMailer(mailer: Mailer): void {
  defaultMailer = mailer;
}

/** 给业主的通知邮件（含一键审批链接） */
export function buildOwnerNotificationMail(
  app: ApplicationRecord,
  reviewUrl: string,
  adminUrl: string,
): MailMessage {
  const brand = app.brand_or_company_name || new URL(app.company_website).hostname;
  const phoneDigits = app.contact_mobile_phone.replace(/[^0-9]/g, '');
  const waUrl = `https://wa.me/${phoneDigits}`;
  const subject = `[iShine MCP 预审申请] ${brand} 申请出厂价权限（${app.application_no}）`;

  const text = [
    `新的出厂价 Key 预审申请：${app.application_no}`,
    `品牌/公司：${app.brand_or_company_name || '未填'}`,
    `公司官网：${app.company_website}`,
    `发起人：${app.contact_full_name}`,
    `手机：${app.contact_mobile_phone}（WhatsApp：${waUrl}）`,
    `邮箱：${app.contact_email}`,
    `意向型号与数量：${app.target_products_and_quantity || '未填'}`,
    `提交时间（UTC）：${app.created_at}`,
    '',
    `手机一键审批（含专属审批令牌，请勿转发）：${reviewUrl}`,
    `线索与 Key 管理后台：${adminUrl}`,
  ].join('\n');

  const html = `<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f6f7fb;padding:16px;color:#1f2430">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:14px;padding:24px;box-shadow:0 2px 10px rgba(0,0,0,0.05)">
    <div style="font-size:12px;color:#6b7280">iShine MCP · 新价格权限申请</div>
    <h2 style="margin:6px 0 16px;font-size:20px">${escapeHtml(app.application_no)} · ${escapeHtml(brand)}</h2>
    <table style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.6">
      <tr><td style="padding:8px 0;color:#6b7280;width:110px">发起人</td><td style="font-weight:600">${escapeHtml(app.contact_full_name)}</td></tr>
      <tr><td style="padding:8px 0;color:#6b7280">公司官网</td><td><a href="${escapeHtml(app.company_website)}" target="_blank" rel="noopener noreferrer" style="color:#4f46e5;word-break:break-all">${escapeHtml(app.company_website)}</a></td></tr>
      <tr><td style="padding:8px 0;color:#6b7280">手机号码</td><td><a href="tel:${escapeHtml(app.contact_mobile_phone)}" style="color:#111">${escapeHtml(app.contact_mobile_phone)}</a> &nbsp; <a href="${waUrl}" style="font-size:12px;color:#059669">WhatsApp</a></td></tr>
      <tr><td style="padding:8px 0;color:#6b7280">邮箱</td><td><a href="mailto:${escapeHtml(app.contact_email)}" style="color:#111">${escapeHtml(app.contact_email)}</a></td></tr>
      <tr><td style="padding:8px 0;color:#6b7280">意向型号/量</td><td>${escapeHtml(app.target_products_and_quantity || '未填')}</td></tr>
      <tr><td style="padding:8px 0;color:#6b7280">提交时间</td><td style="color:#6b7280;font-size:12px">${escapeHtml(app.created_at)} UTC</td></tr>
    </table>
    <div style="margin:22px 0 12px;text-align:center">
      <a href="${escapeHtml(reviewUrl)}" style="display:inline-block;background:#059669;color:#fff;text-decoration:none;padding:14px 28px;border-radius:10px;font-weight:700;font-size:16px">打开审批页（手机一键通过/拒绝）</a>
    </div>
    <p style="font-size:12px;color:#6b7280;line-height:1.6;margin-top:18px">
      提示：上方审批链接包含该申请的专属凭证，<strong>请勿转发给其他人</strong>（客户提交内容仅供你本人审核）。通过后将自动生成独立价格 Key 并邮件发给客户。<br/>
      查看全部客户线索与吊销 Key：<a href="${escapeHtml(adminUrl)}" style="color:#4f46e5">${escapeHtml(adminUrl)}</a>
    </p>
  </div></body></html>`;

  return {
    to: process.env.OWNER_NOTIFY_EMAIL || 'maurice@ishineco.com',
    cc: process.env.OWNER_NOTIFY_CC || undefined,
    subject,
    text,
    html,
  };
}

/** 审批通过后发给客户的价格 Key 邮件（英文，以 Maurice 名义发出） */
export function buildBuyerKeyMail(app: ApplicationRecord, secretKey: string, mcpEndpointUrl: string): MailMessage {
  const subject = `Your iShine Factory Pricing Access Key (Approved) — ${app.application_no}`;
  const text = [
    `Hi ${app.contact_full_name},`,
    '',
    `Good news — iShine has reviewed and approved your factory pricing access request (${app.application_no}).`,
    '',
    `Your dedicated API key: ${secretKey}`,
    '',
    `How to use it with your AI assistant:`,
    `1. Add it to the HTTP headers of your MCP client connection for: ${mcpEndpointUrl}`,
    `   Header: Authorization: Bearer ${secretKey}`,
    `   (or use header: x-api-key: ${secretKey})`,
    `2. Ask your AI to call get_factory_pricing for EXW reference tiers and terms.`,
    '',
    `Important:`,
    `- Never paste your API key into chat prompts, public posts, or tool arguments.`,
    `- Prices are EXW Shenzhen reference tiers (USD, CNY 6.67 rate reference, subject to formal written quotation; standard bulk MOQ 500/model; trial orders below 500 quoted separately).`,
    `- Please do not redistribute factory pricing outside your purchasing team.`,
    '',
    `Questions or OEM logo/packaging/3D mockup requests? Reply directly to this email.`,
    '',
    `Best regards,`,
    `Maurice`,
    `iShine (Shenzhen iShine Technology Co., Ltd.)`,
    `WhatsApp: +86 150 1289 1148 | https://iplmanufacturer.com`,
  ].join('\n');

  const html = `<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f6f7fb;padding:16px;color:#1f2430">
  <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:14px;padding:28px">
    <p>Hi <strong>${escapeHtml(app.contact_full_name)}</strong>,</p>
    <p>Good news — iShine has reviewed and approved your factory pricing access request (<strong>${escapeHtml(app.application_no)}</strong>).</p>
    <p style="margin-bottom:6px"><strong>Your dedicated API key:</strong></p>
    <div style="background:#f3f4f6;border:1px solid #e5e7eb;border-radius:8px;padding:14px;font-family:monospace;font-size:14px;word-break:break-all">${escapeHtml(secretKey)}</div>
    <h3 style="margin-top:22px;font-size:15px">How to use it with your AI assistant</h3>
    <ol style="padding-left:20px;font-size:14px;line-height:1.7">
      <li>Add it to the HTTP headers of your MCP client connection for<br/><code>${escapeHtml(mcpEndpointUrl)}</code><br/>
        <code style="display:block;margin-top:6px;background:#f9fafb;padding:8px;border-radius:6px;word-break:break-all">Authorization: Bearer ${escapeHtml(secretKey)}</code>
        (or use header <code>x-api-key</code> with the same value).</li>
      <li>Ask your AI to call <code>get_factory_pricing</code> for EXW reference tiers and terms.</li>
    </ol>
    <div style="background:#fff7ed;border-left:4px solid #f59e0b;padding:10px 14px;font-size:13px;line-height:1.6;margin-top:18px">
      <strong>Important:</strong> Never paste your API key into chat prompts, public posts, or tool arguments. Factory prices are confidential EXW reference figures subject to a formal written quotation (bulk MOQ 500/model; trial orders below 500 quoted separately). Please do not redistribute them outside your purchasing team.
    </div>
    <p style="font-size:14px;line-height:1.6;margin-top:20px">Questions or OEM logo / packaging / 3D mockup requests? Reply directly to this email.</p>
    <p style="font-size:14px;line-height:1.6">Best regards,<br/><strong>Maurice</strong><br/>iShine (Shenzhen iShine Technology Co., Ltd.)<br/>WhatsApp: +86 150 1289 1148 | <a href="https://iplmanufacturer.com">iplmanufacturer.com</a></p>
  </div></body></html>`;

  return { to: app.contact_email, subject, text, html };
}
