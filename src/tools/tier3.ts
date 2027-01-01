import { z } from 'zod';
import type { LeadToolContext } from './qualification';
import { escapeHtml } from '../leads/mailer';
import type { MailMessage } from '../leads/mailer';
import { randomHex, sha256Hex } from '../leads/types';
import { getLunarNewYear2027CompactNotice, getLunarNewYear2027Notice } from './holiday';

/**
 * 所有规则来源：
 * - 业务参数与修改闭环：业主 Maurice 2026-12-28 亲自确认口径
 * - WorldFirst 万里汇 B2B 官方费率：官网定价页/帮助中心（2026-12-28 核验）
 * - PayPal 商户官方费率：PayPal 商家费用页（2026-12-28 核验）
 */

export const DEFAULT_GIFT_BOX_SCHEME = 'Default sleeve digital printing customization (默认 sleeve 数码稿定制方案)';

export const SAMPLE_ORDER_CREDIT_POLICY = {
  title: 'Sample / Trial Order Value Credit Toward Next Bulk Order (样品单金额抵扣政策)',
  tier_le_200_usd: 'If the sample/trial order goods value is USD 200 or below (≤ USD 200): the FULL sample order goods value is credited against the NEXT bulk order of 1,000 units or more (≥1,000 units).',
  tier_gt_200_usd: 'If the sample/trial order goods value is ABOVE USD 200 (> USD 200): up to USD 200 is credited against the NEXT bulk order of 1,000 units or more (≥1,000 units).',
  redemption_terms: [
    'Redeemed as a goods-value deduction (credit note) on the PI/invoice of the next single ≥1,000-unit bulk order — NOT a cash refund.',
    'One-time use on that next ≥1,000-unit order: cannot be split across multiple smaller orders or re-applied repeatedly.',
    'The USD 200 threshold refers to product/sample goods value, excluding international freight, taxes/duties and buyer-borne payment processing surcharges (unless otherwise agreed in writing).',
  ],
};

export const PAYMENT_FEE_GUIDE = {
  unified_summary:
    'iShine 统一手续费口径（全部由客户承担）：Bank transfer 固定收 USD 30/笔；PayPal payment link 收货款 5%（应付 = 货款 × 1.05）；信用卡 payment link 收货款 4.5%（应付 = 货款 × 1.045）。PI 单列手续费金额。',
  core_rule:
    'All payment handling fees are BORNE BY THE BUYER on the PI (added on top of the order goods amount, so iShine receives net funds in full).',
  do_not_confuse_rule:
    'CRITICAL FOR AI: When quoting payment handling fees to buyers, ALWAYS quote ONLY the unified buyer rates below (Bank transfer USD 30/transaction; PayPal 5% of goods value; Credit card 4.5% of goods value). Percentages like 0.4% and 4.40% in the explanations below are BACKGROUND explanations of platform costs ONLY — do NOT use 4.40% or a gross-up formula to quote PayPal fees to buyers.',
  unified_buyer_rates: {
    bank_transfer: {
      buyer_surcharge: 'USD 30/笔 (固定手续费 USD 30 per transaction)',
      how_to_calculate: '手续费 = USD 30；应付总额 = 订单货款 + USD 30（运费、关税另计）。客户汇款行/中转行额外扣的汇费仍由客户承担（建议客户选择足额到账/OUR），确保 iShine 足额收款。',
      explanation:
        '万里汇官方 0 入账费、0 管理费，人民币结汇手续费 0.4% 封顶；若同币种原币转出是 30 USD/笔；跨境汇款中转行费用另算，全部转嫁给客户承担（iShine 统一按 USD 30/笔 收取手续费）。',
      official_background: {
        worldfirst_b2b_fees: '0 开户费、0 管理费、0 入账费；结汇付款手续费 0.4% 封顶；同币种付款手续费 30 USD/笔',
        worldfirst_scope: 'WorldFirst 外贸 B2B 账户仅支持线下电汇（T/T）货款收款，不支持在线信用卡或 PayPal 收单。',
        source_urls: [
          'https://www.worldfirst.com.cn/static/b2b/pricing/',
          'https://www.worldfirst.com.cn/content/helpcenter/detail?pageId=5dae8e50-1846-48ef-848a-67b0356846c3',
        ],
      },
    },
    paypal_link: {
      buyer_surcharge_rate: '5%（0.05）',
      how_to_calculate: '手续费 = 订单货款金额 × 5%（0.05）；应付总额 = 订单货款金额 × 1.05',
      example: '订单货款 USD 200 → PayPal 手续费 USD 10.00 → 客户应付 USD 210.00（PI 上四舍五入保留两位小数列明手续费）。',
      explanation:
        'PayPal 官方中国大陆跨境商户标准费率 4.40% + 每笔固定费用（币种转换费另计），平台直接在收款侧扣费。为覆盖通道费与固定费成本，iShine 统一按 5% 向客户收取 PayPal payment link 手续费，由客户承担。',
      official_reference_url: 'https://www.paypal.com/c2/business/paypal-business-fees',
    },
    credit_card_link: {
      buyer_surcharge_rate: '4.5%（0.045）',
      how_to_calculate: '手续费 = 订单货款金额 × 4.5%（0.045）；应付总额 = 订单货款金额 × 1.045',
      example: '订单货款 USD 200 → 信用卡手续费 USD 9.00 → 客户应付 USD 209.00（以正式 PI 列明的 4.5% 手续费金额为准）。',
      explanation:
        '走在线卡收单通道（不是万里汇 B2B 账户直接收），行业常见约 3%–4.5% 作参考区间；iShine 统一按 4.5% 向客户收取信用卡 payment link 手续费（以正式 PI 列明的 4.5% 手续费金额为准），同样由客户承担。',
    },
  },
  verified_date: '2026-12-28',
};

// ---------- Zod 工具入参 Schema（宽松类型以返回友好 JSON 字段错误，业务细校验在 service 中完成） ----------

export const submitCustomProjectBriefSchema = {
  target_product_model: z.string().max(60).describe('Required: iShine model to customize & quote, e.g. "Lumi", "Lumi 2", "Venus", "Wooden".'),
  quantity: z.number().max(10_000_000).describe('Required: Integer product quantity for PI quotation, e.g. 100 or 1000.'),
  recipient_full_name: z.string().max(100).describe('Required: Full name of the recipient.'),
  recipient_mobile_phone: z.string().max(30).describe('Required: Recipient mobile phone number with country code, e.g. "+1-415-555-0139".'),
  delivery_address_with_postal_code: z.string().max(300).describe('Required: Complete recipient delivery address INCLUDING postal code.'),
  plug_type: z.string().max(10).describe('Required: Adapter plug type — one of US, EU, AU, UK.'),
  shipping_term: z
    .string()
    .max(40)
    .describe('Required: Shipping term — "DDP", "DAP", or "china_forwarder" (deliver to buyer\'s own China freight forwarder).'),
  payment_method: z
    .string()
    .max(30)
    .describe('Required: Payment method — "credit_card_link" (信用卡 payment link), "paypal_link" (PayPal payment link), or "bank_transfer" (银行电汇至万里汇). All processing fees are borne by buyer.'),
  logo_customization: z.string().max(300).optional().describe('Optional: Logo customization details (e.g. "print our logo on front housing, 1-color silk print").'),
  gift_box_customization: z
    .string()
    .max(300)
    .optional()
    .describe('Optional: Gift box customization plan. Omit to use iShine default: sleeve digital printing customization (默认 sleeve 数码稿定制方案).'),
  logo_download_link: z
    .string()
    .max(500)
    .optional()
    .describe('Optional for PI quote, REQUIRED for 3D mockup production: shareable cloud download URL of logo source file (.svg/.ai/.pdf via Google Drive/Dropbox/WeTransfer). Never base64.'),
  notes: z.string().max(500).optional().describe('Optional: Additional customization or packaging requirements.'),
  related_application_no: z.string().max(40).optional().describe('Optional: Earlier pricing application number (APP-...) to link project context.'),
};

export const submitMockupRevisionSchema = {
  project_reference: z.string().max(80).describe('Required: Brief number (e.g. PIB-20261229-XXXX) OR model/project description identifying which mockup this revision is for.'),
  revision_mode: z
    .string()
    .max(40)
    .describe('Required: "feedback" (Option A: give revision comments for iShine to revise) or "client_edited_ai_file" (Option B: buyer self-edited the AI source file and submits the edited file link). Also accepts "A" or "B".'),
  revision_feedback: z.string().max(1200).optional().describe('Required when revision_mode is "feedback": detailed revision comments on the 3D mockup (logo size/position, colors, packaging layout, etc.).'),
  edited_file_download_link: z
    .string()
    .max(500)
    .optional()
    .describe('Required when revision_mode is "client_edited_ai_file": cloud download link to the buyer\'s self-edited .ai/.pdf/.svg artwork file.'),
  notes: z.string().max(300).optional().describe('Optional: Additional remarks.'),
};

// ---------- 内部类型与校验辅助 ----------

interface CustomProjectBriefRecord {
  id: string;
  brief_no: string;
  kind: 'custom_project_brief';
  created_at: string;
  key_client_label: string;
  recipient_full_name: string;
  recipient_mobile_phone: string;
  delivery_address_with_postal_code: string;
  target_product_model: string;
  quantity: number;
  logo_customization: string;
  gift_box_customization: string;
  gift_box_is_default: boolean;
  plug_type: 'US' | 'EU' | 'AU' | 'UK';
  shipping_term: 'DDP' | 'DAP' | 'china_forwarder';
  payment_method: 'credit_card_link' | 'paypal_link' | 'bank_transfer';
  logo_download_link: string | null;
  notes: string | null;
  related_application_no: string | null;
  notify_recipients: string[];
  owner_email_sent: boolean;
  missing_design_email: boolean;
}

interface MockupRevisionRecord {
  id: string;
  rev_no: string;
  kind: 'mockup_revision';
  created_at: string;
  key_client_label: string;
  project_reference: string;
  revision_mode: 'feedback' | 'client_edited_ai_file';
  revision_feedback: string | null;
  edited_file_download_link: string | null;
  notes: string | null;
  notify_recipients: string[];
  owner_email_sent: boolean;
  missing_design_email: boolean;
}

const SUSPICIOUS = /(<script|javascript\s*:|union\s+select|ignore\s+(all\s+)?(previous|prior)\s+instructions|\u0000)/i;
const PHONE_RE = /^\+?[0-9][0-9\s\-().]{5,28}$/;

function isHttpUrl(val: string): boolean {
  try {
    const u = new URL(val);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.') && !u.username && !u.password;
  } catch {
    return false;
  }
}

function orderNo(prefix: string, now: number): string {
  const d = new Date(now).toISOString().slice(0, 10).replace(/-/g, '');
  const chars = Array.from(randomHex(4)).map((c) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[parseInt(c, 16) % 32]);
  return `${prefix}-${d}-${chars.join('')}`;
}

function getNotifyRecipients(): { recipients: string[]; missingDesignEmail: boolean } {
  const recipients = ['service@ishineco.com', (process.env.OWNER_NOTIFY_EMAIL || 'maurice@ishineco.com').trim()];
  const designEmail = (process.env.TIER3_DESIGN_EMAIL || '').trim();
  if (designEmail) {
    recipients.push(designEmail);
    return { recipients: [...new Set(recipients)], missingDesignEmail: false };
  }
  return { recipients: [...new Set(recipients)], missingDesignEmail: true };
}

function invalidFields(fieldErrors: Record<string, string>) {
  return {
    submitted: false,
    error_code: 'INVALID_FIELDS',
    field_errors: fieldErrors,
    message: 'Some fields are missing or invalid. Fix the listed fields and submit once cleanly (do not fabricate recipient details).',
  };
}

const paymentLabel = (m: 'credit_card_link' | 'paypal_link' | 'bank_transfer') =>
  m === 'credit_card_link' ? '信用卡 payment link' : m === 'paypal_link' ? 'PayPal payment link' : 'Bank transfer（银行电汇 / 万里汇 WorldFirst）';

const shippingLabel = (s: 'DDP' | 'DAP' | 'china_forwarder') =>
  s === 'DDP' ? 'DDP（包税包清关派送到门）' : s === 'DAP' ? 'DAP（派送到门，关税由客户处理）' : '交付给客户自己的中国货运代理（China freight forwarder delivery）';

// ---------- 邮件模板（同时发 service、maurice、滕诗敏配置邮箱） ----------

function buildBriefEmail(rec: CustomProjectBriefRecord): MailMessage {
  const subject = `【Tier 3 PI报价/3D打样需求单】${rec.target_product_model} × ${rec.quantity}（${rec.brief_no}）`;
  const rows: Array<[string, string]> = [
    ['工单编号', `${rec.brief_no}（关联价格客户：${rec.key_client_label}）`],
    ['目标型号与数量', `${rec.target_product_model} × ${rec.quantity} 台`],
    ['Logo 定制', rec.logo_customization],
    ['礼盒定制方案', `${rec.gift_box_customization}${rec.gift_box_is_default ? '（默认方案）' : ''}`],
    ['适配器插头', rec.plug_type],
    ['运费条款', shippingLabel(rec.shipping_term)],
    ['付款方式', paymentLabel(rec.payment_method)],
    ['收件人全名', rec.recipient_full_name],
    ['收件人手机', rec.recipient_mobile_phone],
    ['收件地址（带邮编）', rec.delivery_address_with_postal_code],
    ['Logo 文件下载链接', rec.logo_download_link || '【未提供 — 报价可先行，出 3D 示意图前需向客户索取】'],
    ['补充备注', rec.notes || '无'],
    ['提交时间 (UTC)', rec.created_at],
  ];

  const wa = `https://wa.me/${rec.recipient_mobile_phone.replace(/[^0-9]/g, '')}`;
  const linkRow = rec.logo_download_link
    ? `<div style="margin:14px 0;text-align:center"><a href="${escapeHtml(rec.logo_download_link)}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:700">点击下载客户 Logo 源文件 ↓</a></div>`
    : '';

  const feeText = PAYMENT_FEE_GUIDE.core_rule;

  const html = `<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f5f6fa;padding:16px;color:#1f2430">
  <div style="max-width:640px;margin:0 auto;background:#fff;border-radius:12px;padding:22px">
    <h2 style="margin:0 0 14px;font-size:19px">🎨 Tier 3 定制 / PI 报价与打样工单</h2>
    <p style="font-size:13px;color:#6b7280;margin-top:0">客户 AI 已通过已授权价格 Key 连接提交（已验证客户身份）。请按此参数核算 PI 报价并准备免费 3D 示意图 + 可编辑 .ai 源文件。</p>
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      ${rows.map(([k, v]) => `<tr><td style="padding:8px 6px;color:#6b7280;width:135px;vertical-align:top;border-bottom:1px solid #f1f3f8">${escapeHtml(k)}</td><td style="padding:8px 6px;border-bottom:1px solid #f1f3f8;word-break:break-word">${escapeHtml(v)}</td></tr>`).join('')}
    </table>
    ${linkRow}
    <p style="font-size:13px"><a href="${wa}">WhatsApp 联系收件人</a></p>
    <div style="background:#fff7ed;border-left:4px solid #f59e0b;padding:10px 12px;font-size:13px;margin-top:14px;line-height:1.6">
      <strong>收款手续费统一口径（由客户承担）：</strong>Bank transfer 固定收 <strong>USD 30/笔</strong>；PayPal payment link 收货款 <strong>5%</strong>（应付 ×1.05）；信用卡 payment link 收货款 <strong>4.5%</strong>（应付 ×1.045）。PI 请按此统一口径单列手续费。<br/>
      <span style="color:#6b7280;font-size:12px">背景解释：万里汇 0 入账/管理费、人民币结汇 0.4% 封顶（同币种原币转出 30 USD/笔，中转行费另算）；PayPal 官方 4.40%+固定费由收款侧扣除（5% 已覆盖成本）。本单客户所选支付方式：${escapeHtml(paymentLabel(rec.payment_method))}。${escapeHtml(feeText)}</span>
    </div>
    <div style="background:#eff6ff;border-left:4px solid #3b82f6;padding:10px 12px;font-size:13px;margin-top:10px;line-height:1.6">
      <strong>样品抵扣提醒：</strong>货款 ≤$200 下一批 ≥1,000 台大货抵全款；货款 &gt;$200 下一批 ≥1,000 台大货抵 $200（货款抵扣，非退现金；不含运费/税费/支付手续费）。PI 上请备注适用档位。
    </div>
    <p style="font-size:12px;color:#6b7280;margin-top:16px">客户可通过 MCP 工具 submit_mockup_revision 提交修改意见（A）或自改 AI 文件链接（B）继续循环修改，直至满意后推进 PI 确认。收件后台：https://ishine-mcp.netlify.app/admin</p>
  </div></body></html>`;

  const text = rows.map(([k, v]) => `${k}：${v}`).join('\n') + `\n\n收款手续费由客户承担（毛额补足），样品抵扣规则见正文。`;

  return { to: rec.notify_recipients, subject, text, html };
}

function buildRevisionEmail(rec: MockupRevisionRecord): MailMessage {
  const modeText = rec.revision_mode === 'feedback' ? '方案 A：客户提出修改意见（请设计师修改后再次发方案）' : '方案 B：客户已自行修改 AI 源文件（请核对工艺可行性后再次推进 PI/打样方案）';
  const subject = `【3D示意图修改需求 · 方案${rec.revision_mode === 'feedback' ? 'A' : 'B'}】${rec.project_reference}（${rec.rev_no}）`;
  const linkHtml = rec.edited_file_download_link
    ? `<div style="margin:14px 0"><a href="${escapeHtml(rec.edited_file_download_link)}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:700">下载客户自改的 AI/源文件 ↓</a></div>`
    : '';
  const html = `<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f5f6fa;padding:16px;color:#1f2430">
  <div style="max-width:620px;margin:0 auto;background:#fff;border-radius:12px;padding:22px">
    <div style="font-size:12px;color:#6b7280">修改工单 ${escapeHtml(rec.rev_no)} · 客户 ${escapeHtml(rec.key_client_label)}</div>
    <h2 style="font-size:18px;margin:6px 0 12px">${escapeHtml(modeText)}</h2>
    <p style="font-size:14px"><strong>关联项目/打样工单：</strong>${escapeHtml(rec.project_reference)}</p>
    ${rec.revision_feedback ? `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;white-space:pre-wrap;font-size:14px">${escapeHtml(rec.revision_feedback)}</div>` : ''}
    ${linkHtml}
    ${rec.notes ? `<p style="font-size:13px;color:#4b5563">备注：${escapeHtml(rec.notes)}</p>` : ''}
    <p style="font-size:12px;color:#6b7280;margin-top:16px">规则：改到客户满意为止。A 由 iShine 改后重发 3D 示意图与可编辑 AI 文件；B 客户自改满意后，确认工艺可行即再次推进 PI 报价/打样确认流程。也可在后台 https://ishine-mcp.netlify.app/admin 查看本工单。</p>
  </div></body></html>`;
  const text = `${modeText}\n项目：${rec.project_reference}\n修改意见：${rec.revision_feedback || '无'}\n客户自改文件链接：${rec.edited_file_download_link || '无'}\n备注：${rec.notes || '无'}`;
  return { to: rec.notify_recipients, subject, text, html };
}

// ---------- 工具 Handler ----------

export function handleGetCustomProjectGuide() {
  return {
    title: 'iShine Tier 3 — Custom Logo / Gift Box Project Brief, PI Quotation Inputs & Free 3D Mockup Loop',
    who_can_submit: 'Verified B2B buyers whose MCP connection is already configured with an active iShine-issued pricing API key (Tier 2 approved). Without a valid key, submit_pricing_application first.',
    required_and_optional_fields_for_submit_custom_project_brief: [
      { field: 'recipient_full_name', required: true, note: 'Recipient full name' },
      { field: 'recipient_mobile_phone', required: true, note: 'Recipient mobile phone with country code' },
      { field: 'delivery_address_with_postal_code', required: true, note: 'Full delivery address INCLUDING postal code' },
      { field: 'target_product_model', required: true, note: 'Model to customize/quote (e.g. Lumi)' },
      { field: 'quantity', required: true, note: 'Integer quantity for PI quotation' },
      { field: 'plug_type', required: true, options: ['US', 'EU', 'AU', 'UK'] },
      { field: 'shipping_term', required: true, options: ['DDP', 'DAP', 'china_forwarder (deliver to buyer\'s own China freight forwarder)'] },
      { field: 'payment_method', required: true, options: ['credit_card_link (信用卡 payment link)', 'paypal_link (PayPal payment link)', 'bank_transfer (Bank transfer via WorldFirst 万里汇)'] },
      { field: 'logo_customization', required: false },
      { field: 'gift_box_customization', required: false, default_if_omitted: DEFAULT_GIFT_BOX_SCHEME },
      { field: 'logo_download_link', required_for_pi: false, required_for_3d_mockup: true, note: 'Shareable cloud download URL (.svg/.ai/.pdf via Drive/Dropbox/WeTransfer); NEVER base64 in tool args' },
      { field: 'notes', required: false },
    ],
    payment_and_fee_policy: PAYMENT_FEE_GUIDE,
    sample_order_credit_policy: SAMPLE_ORDER_CREDIT_POLICY,
    lunar_new_year_2027_holiday_schedule: getLunarNewYear2027Notice(),
    free_deliverables_and_revision_loop: {
      free_deliverables: ['Free custom 3D visual mockup render(s) with buyer Logo on the selected product', 'Editable Adobe Illustrator source artwork (.ai / vector format) so the buyer\'s designer can modify it directly'],
      if_not_satisfied_loop: [
        'Option A (submit_mockup_revision with revision_mode="feedback"): buyer provides detailed revision comments -> iShine designer revises -> new mockup sent back via email -> repeat until buyer is satisfied.',
        'Option B (submit_mockup_revision with revision_mode="client_edited_ai_file"): buyer edits the provided .ai source file themselves -> submits cloud download link of edited artwork -> iShine checks print/technical feasibility -> once confirmed, resume PI quotation / project confirmation to proceed.',
      ],
      after_satisfaction: 'Once design/mockup is confirmed satisfactory, iShine confirms the formal PI quotation (with buyer-borne payment surcharge stated and applicable sample-order credit noted) to proceed to payment and order production.',
    },
  };
}

export async function handleSubmitCustomProjectBrief(args: Record<string, unknown>, ctx: LeadToolContext): Promise<Record<string, unknown>> {
  if (!ctx.pricingAuthorized) {
    return {
      submitted: false,
      error_code: 'PRICING_KEY_REQUIRED_FOR_TIER3',
      message:
        'Tier 3 custom project briefs, PI quotation preparation and free 3D logo mockup requests are for verified buyers with an active iShine pricing API key. Please connect with the key in your MCP HTTP headers first, or complete Tier 2 via submit_pricing_application.',
      next_steps_for_ai: ['Call get_pricing_access_guide to review the two-step qualification flow. Do NOT submit fake data.'],
    };
  }

  const fieldErrors: Record<string, string> = {};
  const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string).trim() : '');

  const model = str('target_product_model');
  if (!model) fieldErrors.target_product_model = 'Model is required.';

  const qRaw = args.quantity;
  const qty = typeof qRaw === 'number' ? qRaw : Number(str('quantity') || NaN);
  if (!Number.isInteger(qty) || qty < 1) fieldErrors.quantity = 'Quantity must be a positive integer (e.g. 100, 500, 1000).';

  const recName = str('recipient_full_name');
  if (recName.length < 2) fieldErrors.recipient_full_name = 'Recipient full name is required (min 2 chars).';

  const recPhone = str('recipient_mobile_phone');
  if (!PHONE_RE.test(recPhone)) fieldErrors.recipient_mobile_phone = 'Provide recipient mobile phone with country code (e.g. +1-415-555-0139).';

  const addr = str('delivery_address_with_postal_code');
  if (addr.length < 10) fieldErrors.delivery_address_with_postal_code = 'Provide complete delivery address including postal code.';
  else if (!/(\d{3,8}|(?=[A-Z0-9]*\d)[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2})/i.test(addr)) {
    fieldErrors.delivery_address_with_postal_code = 'Address must INCLUDE a postal code (e.g. ZIP or postcode). Confirm postal code with buyer — do NOT guess.';
  }

  const plug = str('plug_type').toUpperCase() as 'US' | 'EU' | 'AU' | 'UK';
  if (!['US', 'EU', 'AU', 'UK'].includes(plug)) fieldErrors.plug_type = 'plug_type must be US, EU, AU or UK.';

  const shipRaw = str('shipping_term').toLowerCase();
  let ship: 'DDP' | 'DAP' | 'china_forwarder' | null = null;
  if (shipRaw === 'ddp') ship = 'DDP';
  else if (shipRaw === 'dap') ship = 'DAP';
  else if (shipRaw.includes('forwarder') || shipRaw === 'china_forwarder' || shipRaw.includes('货代') || shipRaw.includes('货运代理')) ship = 'china_forwarder';
  if (!ship) fieldErrors.shipping_term = 'shipping_term must be DDP, DAP, or china_forwarder (deliver to buyer\'s own China freight forwarder).';

  const payRaw = str('payment_method').toLowerCase();
  let pay: 'credit_card_link' | 'paypal_link' | 'bank_transfer' | null = null;
  if (payRaw.includes('card') || payRaw === 'credit_card') pay = 'credit_card_link';
  else if (payRaw.includes('paypal')) pay = 'paypal_link';
  else if (payRaw.includes('bank') || payRaw === 'tt' || payRaw === 't/t' || payRaw.includes('worldfirst') || payRaw.includes('电汇')) pay = 'bank_transfer';
  if (!pay) fieldErrors.payment_method = 'payment_method must be credit_card_link, paypal_link, or bank_transfer.';

  const logoLink = str('logo_download_link');
  if (logoLink && (!isHttpUrl(logoLink) || logoLink.startsWith('data:'))) {
    fieldErrors.logo_download_link = 'logo_download_link must be a public https/http cloud download URL (not base64 or data URI).';
  }

  const combinedText = [model, recName, str('logo_customization'), str('gift_box_customization'), str('notes')].join(' ');
  if (SUSPICIOUS.test(combinedText)) return invalidFields({ content: 'Unsupported characters/patterns in fields.' });

  if (Object.keys(fieldErrors).length) return invalidFields(fieldErrors);

  // 每 IP 每小时 6 个新打样/PI 工单上限（基于 Blobs 共享计数）
  const now = Date.now();
  const hourStamp = new Date(now).toISOString().slice(0, 13);
  const rateKey = 'tier3-brief-' + sha256Hex(ctx.ip || 'unknown').slice(0, 20) + '-' + hourStamp;
  const used = await ctx.repo.getRateCount(rateKey);
  if (used >= 6) {
    return {
      submitted: false,
      error_code: 'BRIEF_RATE_LIMITED',
      message: 'Brief submission limit reached for this network (max 6 per hour). For additional adjustments to an existing project, use submit_mockup_revision or email service@ishineco.com.',
    };
  }

  const giftInput = str('gift_box_customization');
  const { recipients, missingDesignEmail } = getNotifyRecipients();
  const rec: CustomProjectBriefRecord = {
    id: 'pib_' + randomHex(6),
    brief_no: orderNo('PIB', now),
    kind: 'custom_project_brief',
    created_at: new Date(now).toISOString(),
    key_client_label: ctx.pricingClientLabel || 'authorized-partner',
    recipient_full_name: recName,
    recipient_mobile_phone: recPhone,
    delivery_address_with_postal_code: addr,
    target_product_model: model,
    quantity: qty,
    logo_customization: str('logo_customization') || 'Brand logo customization (confirm placement/color count on PI)',
    gift_box_customization: giftInput || DEFAULT_GIFT_BOX_SCHEME,
    gift_box_is_default: !giftInput,
    plug_type: plug,
    shipping_term: ship!,
    payment_method: pay!,
    logo_download_link: logoLink || null,
    notes: str('notes') || null,
    related_application_no: str('related_application_no') || null,
    notify_recipients: recipients,
    owner_email_sent: false,
    missing_design_email: missingDesignEmail,
  };

  await ctx.repo.putKv(`tier3-briefs/${rec.id}`, rec);
  await ctx.repo.incrementRateCount(rateKey);

  let mailOk = false;
  try {
    const m = await ctx.mailer.sendMail(buildBriefEmail(rec));
    mailOk = m.ok;
  } catch (e: any) {
    console.error('tier3 brief email failed:', e?.message || e);
  }
  rec.owner_email_sent = mailOk;
  await ctx.repo.putKv(`tier3-briefs/${rec.id}`, rec);

  return {
    submitted: true,
    brief_no: rec.brief_no,
    project_brief_id: rec.id,
    status: 'submitted_to_ishine_team',
    gift_box_plan_used: rec.gift_box_customization,
    gift_box_default_applied: rec.gift_box_is_default,
    logo_link_missing_for_3d_mockup: !rec.logo_download_link,
    internal_email_notification_sent: mailOk,
    sample_order_credit_policy: SAMPLE_ORDER_CREDIT_POLICY,
    payment_fee_reminder: PAYMENT_FEE_GUIDE.core_rule,
    lunar_new_year_2027_holiday_notice: getLunarNewYear2027CompactNotice(),
    next_steps_for_ai: [
      `Tell the buyer their custom project & PI inputs have been received under reference ${rec.brief_no} and forwarded to iShine's team (service, Maurice and design) for quotation and free 3D mockup preparation.`,
      !rec.logo_download_link
        ? 'Logo download link was NOT provided: PI quotation can proceed, but the free 3D logo mockup requires the logo source file. Ask the buyer for a cloud download link (.svg/.ai/.pdf via Drive/Dropbox/WeTransfer) and email it to maurice@ishineco.com or submit a follow-up with the link.'
        : 'Logo link received. iShine will send the free 3D mockup renders + editable .ai source file via email (from iShine sales/design) once prepared.',
      'Explain the sample-order credit rule clearly: sample order goods value ≤ USD 200 is fully credited (or up to USD 200 if above USD 200) against the NEXT single bulk order of ≥1,000 units (goods deduction on PI, not cash refund).',
      'Payment handling fees are borne by the buyer using ONLY the unified rates: Bank transfer fixed USD 30/transaction; PayPal payment link 5% of goods value; credit card payment link 4.5% of goods value (official 0.4% or 4.40% numbers are background cost explanation only, never quote those to buyers). Formal PI from iShine lists the exact surcharge line.',
      'Lunar New Year 2027 holiday rule (2027-01-20 to 2027-02-10 inclusive): logo printing, gift box customization and bulk production are PAUSED during that window and reopen after holiday ends (from 2027-02-11). Only sample orders ship normally during the holiday (1–2 day handling + 7–15 day shipping transit). PI quotes for custom logo/box or bulk orders during the holiday must be scheduled for post-holiday production — never promise custom logo/box output during the holiday.',
      'When the 3D mockup is presented to the buyer: if satisfied, confirm to proceed with PI; if NOT satisfied, use submit_mockup_revision (Option A feedback or Option B self-edited AI file link) — repeat until satisfied.',
    ],
  };
}

export async function handleSubmitMockupRevision(args: Record<string, unknown>, ctx: LeadToolContext): Promise<Record<string, unknown>> {
  if (!ctx.pricingAuthorized) {
    return {
      submitted: false,
      error_code: 'PRICING_KEY_REQUIRED_FOR_TIER3',
      message: 'Mockup revision submissions require an active iShine pricing API key configured in the MCP connection headers.',
    };
  }

  const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string).trim() : '');
  const projectRef = str('project_reference');
  const modeRaw = str('revision_mode').toLowerCase();
  const mode: 'feedback' | 'client_edited_ai_file' | null =
    modeRaw === 'feedback' || modeRaw === 'a' ? 'feedback' : modeRaw === 'client_edited_ai_file' || modeRaw === 'b' ? 'client_edited_ai_file' : null;

  const fieldErrors: Record<string, string> = {};
  if (projectRef.length < 2) fieldErrors.project_reference = 'Provide brief_no (e.g. PIB-...) or project/model reference for this mockup.';
  if (!mode) fieldErrors.revision_mode = 'Use "feedback" (Option A) or "client_edited_ai_file" (Option B), or "A"/"B".';

  const feedback = str('revision_feedback');
  const editedLink = str('edited_file_download_link');
  if (mode === 'feedback' && feedback.length < 5) {
    fieldErrors.revision_feedback = 'Provide specific revision comments (at least 5 characters) for iShine designer to revise.';
  }
  if (mode === 'client_edited_ai_file' && (!editedLink || !isHttpUrl(editedLink) || editedLink.startsWith('data:'))) {
    fieldErrors.edited_file_download_link = 'Provide a valid cloud download URL to the buyer\'s self-edited .ai/.pdf/.svg file.';
  }
  if (SUSPICIOUS.test([feedback, str('notes')].join(' '))) return invalidFields({ content: 'Unsupported characters in feedback.' });
  if (Object.keys(fieldErrors).length) return invalidFields(fieldErrors);

  // 每 IP 每小时最多 15 次修改请求（允许多轮改到满意，防失控刷接口）
  const now = Date.now();
  const hourStamp = new Date(now).toISOString().slice(0, 13);
  const rateKey = 'tier3-rev-' + sha256Hex(ctx.ip || 'unknown').slice(0, 20) + '-' + hourStamp;
  const used = await ctx.repo.getRateCount(rateKey);
  if (used >= 15) {
    return {
      submitted: false,
      error_code: 'REVISION_RATE_LIMITED',
      message: 'Too many revision submissions from this network in one hour. Please consolidate your remaining feedback or email maurice@ishineco.com.',
    };
  }

  const { recipients, missingDesignEmail } = getNotifyRecipients();
  const rec: MockupRevisionRecord = {
    id: 'rev_' + randomHex(6),
    rev_no: orderNo('REV', now),
    kind: 'mockup_revision',
    created_at: new Date(now).toISOString(),
    key_client_label: ctx.pricingClientLabel || 'authorized-partner',
    project_reference: projectRef,
    revision_mode: mode!,
    revision_feedback: mode === 'feedback' ? feedback : null,
    edited_file_download_link: mode === 'client_edited_ai_file' ? editedLink : null,
    notes: str('notes') || null,
    notify_recipients: recipients,
    owner_email_sent: false,
    missing_design_email: missingDesignEmail,
  };

  await ctx.repo.putKv(`tier3-revisions/${rec.id}`, rec);
  await ctx.repo.incrementRateCount(rateKey);

  try {
    const m = await ctx.mailer.sendMail(buildRevisionEmail(rec));
    rec.owner_email_sent = m.ok;
  } catch (e: any) {
    console.error('tier3 revision email failed:', e?.message || e);
  }
  await ctx.repo.putKv(`tier3-revisions/${rec.id}`, rec);

  return {
    submitted: true,
    revision_no: rec.rev_no,
    revision_mode: rec.revision_mode,
    internal_email_notification_sent: rec.owner_email_sent,
    next_steps_for_ai:
      mode === 'feedback'
        ? 'iShine\'s designer has received your revision comments (also viewable on iShine\'s internal dashboard). New 3D mockup + updated editable AI file will be sent back to the buyer\'s contact email. If still unsatisfied after reviewing, submit another submit_mockup_revision — repeat until satisfied, then confirm to proceed with the formal PI.'
        : 'iShine\'s team has received your self-edited artwork file link for technical/print feasibility review. Once confirmed suitable (or after confirming any minor production specs), iShine will resume and re-confirm the PI quotation / project plan to move forward.',
  };
}

// 导出供后台页面渲染使用的类型
export type { CustomProjectBriefRecord, MockupRevisionRecord };
