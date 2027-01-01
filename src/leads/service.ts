import { z } from 'zod';
import type { ApplicationRecord, LeadRepository } from './types';
import { generatePricingKey, randomHex, safeEqualHex, sha256Hex } from './types';
import type { Mailer } from './mailer';
import { buildBuyerKeyMail, buildOwnerNotificationMail } from './mailer';

export const submitApplicationSchema = {
  company_website: z
    .string()
    .max(200)
    .describe('Required: Official company / brand website URL starting with https:// or http:// (e.g. "https://brand.com", used by Maurice for buyer verification).'),
  contact_full_name: z.string().max(100).describe('Required: Full name of the inquiry initiator (2–100 plain characters).'),
  contact_mobile_phone: z
    .string()
    .max(30)
    .describe('Required: Mobile phone number including country code, e.g. "+1-415-555-0139".'),
  contact_email: z.string().max(120).describe('Required: Valid business email address for receiving approval result and API key.'),
  brand_or_company_name: z.string().max(120).optional().describe('Optional: Brand or company name (used for key label & review context).'),
  target_products_and_quantity: z
    .string()
    .max(500)
    .optional()
    .describe('Optional but recommended: Target iShine models and estimated quantities (e.g. "500 Lumi + 500 Wooden"). Speeds up approval.'),
};

const URL_OK = z
  .string()
  .trim()
  .url()
  .refine((val) => {
    try {
      const u = new URL(val);
      return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.') && !u.username && !u.password;
    } catch {
      return false;
    }
  });

const SUBMIT_OBJ = z.object(submitApplicationSchema).extend({
  company_website: URL_OK,
  contact_full_name: z.string().trim().min(2).max(100),
  contact_mobile_phone: z.string().trim().min(7).max(30).regex(/^\+?[0-9][0-9\s\-().]{5,28}$/),
  contact_email: z.string().trim().email().max(120),
  brand_or_company_name: z.string().trim().min(1).max(120).optional(),
  target_products_and_quantity: z.string().trim().max(500).optional(),
});

const SUSPICIOUS_CONTENT = /(<script|javascript\s*:|union\s+select|ignore\s+(all\s+)?(previous|prior)\s+instructions|\u0000)/i;

const MAX_NEW_SUBMISSIONS_PER_IP_HOUR = 4;
const SLUG_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface SubmitContext {
  ip: string;
  baseUrl: string; // 如 https://ishine-mcp.netlify.app（无尾斜杠）
  now?: number;
}

function randomApplicationNo(now: number): string {
  const d = new Date(now).toISOString().slice(0, 10).replace(/-/g, '');
  const bytes = Array.from(randomHex(4)).map((c) => parseInt(c, 16));
  const rand = bytes.map((b) => SLUG_ALPHABET[b % SLUG_ALPHABET.length]).join('');
  return `APP-${d}-${rand}`;
}

export async function submitPricingApplication(
  repo: LeadRepository,
  mailer: Mailer,
  args: unknown,
  ctx: SubmitContext,
): Promise<Record<string, unknown>> {
  const parsed = SUBMIT_OBJ.safeParse(args);
  if (!parsed.success) {
    return {
      submitted: false,
      error_code: 'INVALID_FIELDS',
      message:
        'Application fields failed validation. Required: company_website (https/http URL), contact_full_name (2-100 chars), contact_mobile_phone (with country code), contact_email (valid email). No special scripts allowed.',
      next_steps_for_ai: ['Ask the buyer for the missing or invalid field values, then submit once cleanly. Do not submit guesses.'],
    };
  }

  const input = parsed.data;
  const now = ctx.now ?? Date.now();

  // 注入内容快速检查
  const textFields = [input.contact_full_name, input.brand_or_company_name || '', input.target_products_and_quantity || ''];
  if (textFields.some((s) => SUSPICIOUS_CONTENT.test(s))) {
    return {
      submitted: false,
      error_code: 'INVALID_CONTENT',
      message: 'Fields contain unsupported characters or patterns. Provide plain contact details only.',
    };
  }

  const email = input.contact_email.toLowerCase().trim();
  const emailHash = sha256Hex(email);

  // 邮箱去重：已有待审/已通过申请 → 直接返回原申请状态，绝不再次泄露 claim_token、不重复发信骚扰业主
  const existingId = await repo.findApplicationIdByEmailHash(emailHash);
  if (existingId) {
    const existing = await repo.getApplication(existingId);
    if (existing && existing.status !== 'rejected') {
      return {
        submitted: false,
        already_exists: true,
        application_id: existing.id,
        application_no: existing.application_no,
        status: existing.status,
        message:
          existing.status === 'approved'
            ? 'This email already has an APPROVED pricing application. The buyer should have received the API key by email. Use check_application_status with the ORIGINAL claim_token (from the first submission) to retrieve the key in chat, or contact iShine if the token was lost.'
            : 'This email already has a pending application under iShine review. Do NOT submit again — check status via check_application_status using the claim_token from the first submission.',
        next_steps_for_ai: [
          existing.status === 'pending_review'
            ? 'Inform the buyer their application is already in Maurice\'s review queue. If they have their claim_token, call check_application_status later (every few hours, not in a loop).'
            : 'Tell the buyer to check their business email inbox (and spam folder) for the key email, or use check_application_status with the original claim_token.',
        ],
      };
    }
  }

  // 每 IP 每小时新申请上限（基于 Blobs 计数，跨实例共享）
  const hourStamp = new Date(now).toISOString().slice(0, 13);
  const rateKey = sha256Hex(ctx.ip).slice(0, 24) + '-' + hourStamp;
  const used = await repo.getRateCount(rateKey);
  if (used >= MAX_NEW_SUBMISSIONS_PER_IP_HOUR) {
    return {
      submitted: false,
      error_code: 'SUBMISSION_RATE_LIMITED',
      message: 'Submission rate limit reached for this network (max 4 new applications per hour). Please try again later or email maurice@ishineco.com.',
      retry_after_seconds: 3600,
    };
  }

  const reviewToken = 'rv_' + randomHex(24);
  const claimToken = 'ct_' + randomHex(24);
  const baseUrl = ctx.baseUrl.replace(/\/+$/, '');

  const app: ApplicationRecord = {
    id: 'app_' + randomHex(6),
    application_no: randomApplicationNo(now),
    status: 'pending_review',
    created_at: new Date(now).toISOString(),
    reviewed_at: null,
    brand_or_company_name: input.brand_or_company_name || null,
    company_website: input.company_website,
    contact_full_name: input.contact_full_name,
    contact_mobile_phone: input.contact_mobile_phone,
    contact_email: email,
    target_products_and_quantity: input.target_products_and_quantity || null,
    ip_hash: sha256Hex(ctx.ip).slice(0, 32),
    review_token_hash: sha256Hex(reviewToken),
    claim_token_hash: sha256Hex(claimToken),
    key_label: null,
    key_prefix: null,
    issued_key: null,
    key_active: false,
    buyer_email_sent: false,
    owner_notified: false,
    reject_note: null,
  };

  // 先持久化线索（即使后面发邮件失败也不丢单），再记限流计数
  await repo.putApplication(app);
  await repo.putEmailIndex(emailHash, app.id);
  await repo.incrementRateCount(rateKey);

  // 发提醒邮件给 Maurice（8 秒超时保护，失败只记标记，不影响买家拿到申请编号与查询凭证）
  let mailResult: { ok: boolean; error?: string };
  try {
    mailResult = await mailer.sendMail(
      buildOwnerNotificationMail(app, `${baseUrl}/review?id=${app.id}&token=${reviewToken}`, `${baseUrl}/admin`),
    );
  } catch (e: any) {
    mailResult = { ok: false, error: String(e?.message || e) };
  }
  app.owner_notified = mailResult.ok;
  await repo.putApplication(app);

  return {
    submitted: true,
    application_id: app.id,
    application_no: app.application_no,
    status: 'pending_review',
    claim_token: claimToken,
    owner_notified_by_email: mailResult.ok,
    expected_review_note:
      'Human-in-the-loop review by iShine owner Maurice — typically reviewed within 1–2 business days (not instant/automatic). Approval is not guaranteed.',
    next_steps_for_ai: [
      `Give the buyer their application number ${app.application_no} and tell them iShine owner Maurice reviews requests personally.`,
      'Save BOTH application_id and claim_token securely for this buyer (they act as the key claim credential). Do NOT post them publicly.',
      'To check later, call check_application_status with application_id and claim_token. Suggested interval: every 6+ hours or when the buyer asks — NEVER poll in a tight loop (tight polling is rate-limited).',
      'When status becomes "approved", check_application_status returns pricing_api_key plus HTTP header setup instructions. Also check the buyer\'s business email inbox — iShine emails the key directly upon approval.',
    ],
  };
}

export async function checkApplicationStatus(
  repo: LeadRepository,
  args: { application_id: string; claim_token: string },
  baseUrl: string,
): Promise<Record<string, unknown>> {
  const id = String(args.application_id || '').trim();
  const token = String(args.claim_token || '').trim();
  if (!/^app_[0-9a-f]{12}$/.test(id) || !token || token.length > 80) {
    return { status: 'not_found', message: 'Application not found or invalid credentials.' };
  }
  const app = await repo.getApplication(id);
  if (!app || !safeEqualHex(sha256Hex(token), app.claim_token_hash)) {
    return {
      status: 'not_found',
      message: 'Application not found or claim_token does not match. Do NOT guess or brute-force tokens; use the exact claim_token returned by submit_pricing_application.',
    };
  }

  if (app.status === 'pending_review') {
    return {
      status: 'pending_review',
      application_no: app.application_no,
      submitted_at: app.created_at,
      message:
        'Your application is still in queue for manual review by iShine owner Maurice. Please check back later (recommended: after a few business hours or next business day) — polling repeatedly will not speed up review.',
      suggested_next_check_interval_hours: 6,
    };
  }

  if (app.status === 'rejected') {
    return {
      status: 'rejected',
      application_no: app.application_no,
      message:
        'This application was not approved at this time. iShine only issues pricing keys to verified business buyers. For clarification or to submit updated business information, contact maurice@ishineco.com (or +86 150 1289 1148 on WhatsApp).',
      contact: { email: 'maurice@ishineco.com', whatsapp: '+86 150 1289 1148' },
    };
  }

  // approved
  const keyRec = app.key_label ? await repo.getKeyByLabel(app.key_label) : null;
  const keyIsActive = Boolean(keyRec?.active) && app.key_active;
  if (!keyIsActive) {
    return {
      status: 'key_revoked',
      application_no: app.application_no,
      message:
        'This pricing key was deactivated/revoked by iShine and can no longer unlock factory pricing. Please contact maurice@ishineco.com to request a replacement key.',
    };
  }

  return {
    status: 'approved',
    application_no: app.application_no,
    key_label: app.key_label,
    pricing_api_key: app.issued_key,
    buyer_email_sent: app.buyer_email_sent,
    how_to_configure:
      `Configure this key in the HTTP headers of the buyer's MCP client connection to ${baseUrl.replace(/\/+$/, '')}/mcp — either Authorization: Bearer <pricing_api_key> or x-api-key: <pricing_api_key>. Do NOT paste the key into chat messages or tool arguments.`,
    next_steps_for_ai: [
      'Tell the buyer their factory pricing access is approved (and check their business email inbox — the key was also emailed if buyer_email_sent is true).',
      'To unlock get_factory_pricing, the buyer\'s MCP client must reconnect with the key in the connection headers (key cannot be passed as a tool parameter).',
      'Keep factory prices confidential within the buyer\'s purchasing team; respect MOQ 500 standard bulk vs separate trial-order quotation below 500.',
    ],
  };
}

export interface ReviewActionInput {
  id: string;
  token?: string;
  action: 'approve' | 'reject';
  note?: string;
  authorizedByAdmin?: boolean;
  baseUrl: string;
  now?: number;
}

export async function reviewApplication(
  repo: LeadRepository,
  mailer: Mailer,
  input: ReviewActionInput,
): Promise<{ ok: boolean; app?: ApplicationRecord; error?: string; already?: boolean }> {
  const app = await repo.getApplication(input.id);
  if (!app) return { ok: false, error: 'Application not found' };

  const tokenOk = input.token ? safeEqualHex(sha256Hex(input.token), app.review_token_hash) : false;
  if (!input.authorizedByAdmin && !tokenOk) {
    return { ok: false, error: 'Invalid review token' };
  }

  const now = input.now ?? Date.now();
  const baseUrl = input.baseUrl.replace(/\/+$/, '');

  if (input.action === 'reject') {
    if (app.status === 'approved' && app.key_label) {
      // 已通过且有 Key 的申请走拒绝 → 同时停用 Key，避免留下可用钥匙
      const keyRec = await repo.getKeyByLabel(app.key_label);
      if (keyRec) {
        keyRec.active = false;
        keyRec.revoked_at = new Date(now).toISOString();
        await repo.putKeyIndex(keyRec);
      }
      app.key_active = false;
    }
    app.status = 'rejected';
    app.reject_note = (input.note || '').slice(0, 300) || null;
    app.reviewed_at = new Date(now).toISOString();
    await repo.putApplication(app);
    return { ok: true, app };
  }

  // approve
  if (app.status === 'approved' && app.issued_key) {
    return { ok: true, app, already: true };
  }

  const rawBrand = (app.brand_or_company_name || new URL(app.company_website).hostname).toLowerCase();
  const baseSlug =
    rawBrand
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28) || 'partner';

  let label = '';
  let secretKey = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidateLabel = `${baseSlug}-${randomHex(2)}`;
    if (!(await repo.getKeyByLabel(candidateLabel))) {
      label = candidateLabel;
      secretKey = generatePricingKey();
      break;
    }
  }
  if (!label || !secretKey) return { ok: false, error: 'Could not allocate unique key label' };

  const createdAt = new Date(now).toISOString();
  await repo.putKeyIndex({
    label,
    key_hash: sha256Hex(secretKey),
    active: true,
    application_id: app.id,
    key_prefix: secretKey.slice(0, 14) + '…',
    contact_email: app.contact_email,
    brand_or_company_name: app.brand_or_company_name,
    created_at: createdAt,
    revoked_at: null,
  });

  app.status = 'approved';
  app.reviewed_at = createdAt;
  app.key_label = label;
  app.key_prefix = secretKey.slice(0, 14) + '…';
  app.issued_key = secretKey;
  app.key_active = true;
  app.reject_note = null;

  // 先把审批结果落库（客户 AI 立即可凭 claim_token 查询到 Key），再尝试发邮件给客户
  await repo.putApplication(app);

  let mailResult: { ok: boolean; error?: string };
  try {
    mailResult = await mailer.sendMail(buildBuyerKeyMail(app, secretKey, `${baseUrl}/mcp`));
  } catch (e: any) {
    mailResult = { ok: false, error: String(e?.message || e) };
  }
  app.buyer_email_sent = mailResult.ok;
  await repo.putApplication(app);

  return { ok: true, app };
}

export async function setPricingKeyActive(
  repo: LeadRepository,
  label: string,
  active: boolean,
): Promise<{ ok: boolean; error?: string }> {
  const keyRec = await repo.getKeyByLabel(label);
  if (!keyRec) return { ok: false, error: 'Key record not found' };
  keyRec.active = active;
  keyRec.revoked_at = active ? null : new Date().toISOString();
  await repo.putKeyIndex(keyRec);

  const app = await repo.getApplication(keyRec.application_id);
  if (app) {
    app.key_active = active;
    await repo.putApplication(app);
  }
  return { ok: true };
}
