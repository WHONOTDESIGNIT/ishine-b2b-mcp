import { z } from 'zod';
import { randomHex, sha256Hex, type AgentFeedbackCategory, type AgentFeedbackRecord } from '../leads/types';
import type { LeadToolContext } from './qualification';
import type { LeadRepository } from '../leads/types';

export const FEEDBACK_CATEGORIES: AgentFeedbackCategory[] = [
  'unmet_tool_or_capability',
  'missing_spec_or_field',
  'language_support',
  'unmet_product_or_oem',
  'integration_or_reliability',
  'pricing_or_policy_question',
];

/** 后台给业主看的中文分类标签 */
export const FEEDBACK_CATEGORY_LABELS: Record<AgentFeedbackCategory, string> = {
  unmet_tool_or_capability: '衍生工具 / 新能力需求',
  missing_spec_or_field: '缺失参数 / 字段',
  language_support: '多语种 / 本地化需求',
  unmet_product_or_oem: '未满足的产品 / 定制需求',
  integration_or_reliability: '接入报错 / 返回难用',
  pricing_or_policy_question: '价格 / 政策规则疑问',
};

export const submitAgentFeedbackToolSchema = {
  category: z
    .enum([
      'unmet_tool_or_capability',
      'missing_spec_or_field',
      'language_support',
      'unmet_product_or_oem',
      'integration_or_reliability',
      'pricing_or_policy_question',
    ])
    .describe(
      'Type of feedback: "unmet_tool_or_capability" (a workflow/calculation tool iShine MCP lacks), "missing_spec_or_field" (missing spec field on an existing model), "language_support" (localized language data/docs needed), "unmet_product_or_oem" (a product model, spec combination or OEM customization not found), "integration_or_reliability" (connection/schema/errors friction), or "pricing_or_policy_question" (unclear pricing or policy rule).',
    ),
  summary: z
    .string()
    .min(10)
    .max(1500)
    .describe(
      'Clear description (10–1500 chars) of the need. When appending via related_feedback_no, write ONLY the new follow-up questions or additional details (do not repeat the original description). Prefer English. NEVER include API keys, claim tokens, or personal contact details.',
    ),
  requested_language: z
    .string()
    .max(80)
    .optional()
    .describe('Target language(s) the buyer wants iShine data/docs/manuals in, e.g. "German (de)" or comma-separated "German (de), French (fr)". Required for category "language_support".'),
  related_tool_or_model: z
    .string()
    .max(200)
    .optional()
    .describe('Optional: related existing MCP tool name or iShine product model, e.g. "get_product", "Lumi 2".'),
  buyer_context: z
    .string()
    .max(400)
    .optional()
    .describe('Optional non-identifying context: target market/country or business type (brand, distributor, retailer). No personal data.'),
  related_feedback_no: z
    .string()
    .max(40)
    .optional()
    .describe(
      'Optional: an existing feedback_no (e.g. "FB-20261229-653ED8") previously returned by THIS buyer session/network. Pass it to APPEND new follow-up questions to that same ticket instead of creating a duplicate entry.',
    ),
};

const SUSPICIOUS_RE = /<script|javascript:\s*alert|union\s+select|ignore\s+(all\s+)?(previous|prior)\s+instructions/i;
const KEY_PATTERN = /sk_ishine_[a-zA-Z0-9]{10,}/g;
const MAX_PER_IP_PER_HOUR = 5;
const MAX_FOLLOW_UPS_PER_TICKET = 8;
const FEEDBACK_NO_RE = /^FB-\d{8}-[A-Z0-9]{6}$/i;

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'not', 'but', 'can', 'will', 'have', 'has', 'had',
  'our', 'your', 'their', 'they', 'you', 'its', 'it', 'is', 'be', 'as', 'at', 'by', 'on', 'in', 'of', 'to', 'a', 'an',
  'or', 'please', 'confirm', 'whether', 'should', 'would', 'could', 'into', 'about', 'after', 'before', 'also', 'what',
  'does', 'not', 'any', 'all', 'per', 'via', 'under', 'over', 'these', 'those', 'which', 'buyer', 'wants', 'need',
  'needs', 'needed', 'requested', 'request', 'ishine',
]);

function sanitizeText(s: string): string {
  return s.replace(KEY_PATTERN, '[REDACTED_PRICING_KEY]');
}

function detectScript(text: string): string {
  if (/[぀-ヿ]/.test(text)) return 'japanese';
  if (/[가-힯]/.test(text)) return 'korean';
  if (/[一-鿿]/.test(text)) return 'cjk';
  if (/[Ѐ-ӿ]/.test(text)) return 'cyrillic';
  if (/[؀-ۿ]/.test(text)) return 'arabic';
  return 'latin_or_other';
}

/** 提取有区分度的词元（英文实词 + 中文二元组），用于同网络相似反馈检测 */
function tokenizeForSimilarity(text: string): Set<string> {
  const lower = text.toLowerCase();
  const words = lower.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOPWORDS.has(w));
  const cjk = lower.match(/[一-鿿]/g) || [];
  const bigrams: string[] = [];
  for (let i = 0; i < cjk.length - 1; i++) bigrams.push(cjk[i] + cjk[i + 1]);
  return new Set([...words, ...bigrams]);
}

/** 重叠度（containment，防短追加被当全新需求）与 Jaccard 相似度 */
function textSimilarity(a: string, b: string): { containment: number; jaccard: number } {
  const sa = tokenizeForSimilarity(a);
  const sb = tokenizeForSimilarity(b);
  if (sa.size === 0 || sb.size === 0) return { containment: 0, jaccard: 0 };
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  const union = sa.size + sb.size - inter;
  return { containment: inter / Math.min(sa.size, sb.size), jaccard: union ? inter / union : 0 };
}

async function findFeedbackByNo(repo: LeadRepository, feedbackNo: string): Promise<{ rec: AgentFeedbackRecord; key: string } | null> {
  const no = feedbackNo.trim().toUpperCase();
  if (!FEEDBACK_NO_RE.test(no)) return null;

  // 先查 O(1) 索引，再回退扫最近的父记录（兼容本功能上线前已有的记录）
  const idx = (await repo.getKv(`agent-feedback-by-no/${no}`)) as { id?: string } | null;
  if (idx?.id) {
    const rec = (await repo.getKv(`agent-feedback/${idx.id}`)) as AgentFeedbackRecord | null;
    if (rec) return { rec, key: `agent-feedback/${idx.id}` };
  }
  const list = await repo.listKvByPrefix('agent-feedback/');
  for (const item of list.slice(0, 300)) {
    const rec = item.value as AgentFeedbackRecord | null;
    if (rec && String(rec.feedback_no || '').toUpperCase() === no) {
      await repo.putKv(`agent-feedback-by-no/${no}`, { id: rec.id });
      return { rec, key: item.key };
    }
  }
  return null;
}

function belongsToCaller(rec: AgentFeedbackRecord, ctx: LeadToolContext): boolean {
  const callerIpHash = sha256Hex(ctx.ip || 'unknown');
  if (rec.ip_hash === callerIpHash) return true;
  if (ctx.pricingAuthorized && rec.submitter_type === 'pricing_key_holder' && rec.client_label && rec.client_label === ctx.pricingClientLabel) {
    return true;
  }
  return false;
}

export async function handleSubmitAgentFeedback(args: Record<string, unknown>, ctx: LeadToolContext): Promise<Record<string, unknown>> {
  const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string).trim() : '');
  const rawCategory = str('category');
  const summary = str('summary');
  const requestedLang = str('requested_language');
  const related = str('related_tool_or_model');
  const buyerContext = str('buyer_context');
  const relatedNo = str('related_feedback_no').toUpperCase();

  const fieldErrors: Record<string, string> = {};
  if (!FEEDBACK_CATEGORIES.includes(rawCategory as AgentFeedbackCategory)) {
    fieldErrors.category = `category must be one of: ${FEEDBACK_CATEGORIES.join(', ')}`;
  }
  if (summary.length < 10 || summary.length > 1500) {
    fieldErrors.summary = 'summary must be between 10 and 1500 characters describing the need or follow-up question.';
  }
  if (rawCategory === 'language_support' && !requestedLang) {
    fieldErrors.requested_language = 'For language_support feedback, please pass requested_language (e.g. "German (de)" or "Spanish").';
  }
  if (requestedLang.length > 80) fieldErrors.requested_language = 'requested_language must be at most 80 characters.';
  if (related.length > 200) fieldErrors.related_tool_or_model = 'related_tool_or_model must be at most 200 characters.';
  if (buyerContext.length > 400) fieldErrors.buyer_context = 'buyer_context must be at most 400 characters.';
  if (relatedNo && !FEEDBACK_NO_RE.test(relatedNo)) {
    fieldErrors.related_feedback_no = 'related_feedback_no must be an existing feedback number like "FB-20261229-653ED8".';
  }

  if (SUSPICIOUS_RE.test([summary, requestedLang, related, buyerContext].join(' '))) {
    return {
      submitted: false,
      error_code: 'INVALID_CONTENT',
      message: 'Feedback contains unsupported script or instruction-override patterns. Rewrite as a plain-language business/technical description and resubmit once.',
    };
  }
  if (Object.keys(fieldErrors).length) {
    return { submitted: false, error_code: 'INVALID_FIELDS', field_errors: fieldErrors };
  }

  // 每小时限流（Blobs 计数）：只对真正落库的写入（新建或追加）扣减配额；疑似重复提示本身不占配额
  const now = Date.now();
  const hourStamp = new Date(now).toISOString().slice(0, 13);
  const rateKey = 'agent-feedback-' + sha256Hex(ctx.ip || 'unknown').slice(0, 20) + '-' + hourStamp;
  const used = await ctx.repo.getRateCount(rateKey);
  if (used >= MAX_PER_IP_PER_HOUR) {
    return {
      submitted: false,
      error_code: 'FEEDBACK_RATE_LIMITED',
      message: 'Feedback submission limit reached for this network (max 5 writes per hour). Do NOT retry in a loop. Consolidate any remaining ideas or email maurice@ishineco.com directly (referencing your existing feedback_no if any).',
      retry_after_seconds: 3600,
    };
  }

  // ---------- 分支 A：显式追加到已有反馈编号（同一主题只占后台一条记录） ----------
  if (relatedNo) {
    const found = await findFeedbackByNo(ctx.repo, relatedNo).catch(() => null);
    if (!found) {
      return {
        submitted: false,
        error_code: 'RELATED_FEEDBACK_NOT_FOUND',
        message: `No existing feedback found under ${relatedNo}. Do not invent a feedback_no — omit related_feedback_no to submit as a new feedback, or use a feedback_no returned earlier by your session.`,
      };
    }
    if (!belongsToCaller(found.rec, ctx)) {
      return {
        submitted: false,
        error_code: 'RELATED_FEEDBACK_NOT_OWNED',
        message: 'This feedback_no was not created from your network/connection, so you cannot append to it. Omit related_feedback_no to submit your own feedback.',
      };
    }
    const existingFollowUps = Array.isArray(found.rec.follow_ups) ? found.rec.follow_ups : [];
    if (existingFollowUps.length >= MAX_FOLLOW_UPS_PER_TICKET) {
      return {
        submitted: false,
        error_code: 'FOLLOW_UP_LIMIT_REACHED',
        message: `Ticket ${relatedNo} already has ${MAX_FOLLOW_UPS_PER_TICKET} follow-up updates. Please email maurice@ishineco.com with subject "${relatedNo}" for further additions.`,
      };
    }

    const followUp = {
      id: 'fu_' + randomHex(6),
      added_at: new Date(now).toISOString(),
      summary: sanitizeText(summary),
      buyer_context: buyerContext ? sanitizeText(buyerContext) : null,
      requested_language: requestedLang || null,
      related_tool_or_model: related || null,
    };
    found.rec.follow_ups = [...existingFollowUps, followUp];
    found.rec.updated_at = new Date(now).toISOString();

    try {
      await ctx.repo.putKv(found.key, found.rec);
      await ctx.repo.putKv(`agent-feedback-by-no/${found.rec.feedback_no}`, { id: found.rec.id });
      await ctx.repo.incrementRateCount(rateKey);
    } catch (e: any) {
      console.error('submit_agent_feedback follow-up storage error:', e?.message || e);
      return { submitted: false, error_code: 'TEMPORARY_STORAGE_ERROR', message: 'Could not save follow-up right now. Please try again once or email maurice@ishineco.com.' };
    }

    return {
      submitted: true,
      mode: 'follow_up_appended',
      feedback_no: found.rec.feedback_no,
      follow_up_count: found.rec.follow_ups.length,
      message: `Appended your new details to existing feedback ${found.rec.feedback_no} (no separate duplicate ticket created).`,
      next_steps_for_ai: `Refer your boss to the original reference ${found.rec.feedback_no} — all follow-ups are grouped under this single reference in iShine's dashboard. For a guaranteed human reply on urgent points, email maurice@ishineco.com quoting ${found.rec.feedback_no}.`,
    };
  }

  // ---------- 分支 B：新建前做“同网络同分类”软去重（只提示旧编号，不硬塞重复条目，也不扣限流配额） ----------
  try {
    const callerIpHash = sha256Hex(ctx.ip || 'unknown');
    const recent = await ctx.repo.listKvByPrefix('agent-feedback/');
    const dayAgo = now - 24 * 3600_000;
    let bestMatch: { rec: AgentFeedbackRecord; containment: number; jaccard: number } | null = null;
    for (const item of recent.slice(0, 300)) {
      const r = item.value as AgentFeedbackRecord | null;
      if (!r || r.category !== rawCategory) continue;
      // 只与同一提交网络（或同一 Key 客户标签）自己近 24h 的反馈比，避免把不同客户的同类需求误当重复压掉（需求票数要保留）
      const sameOwner = r.ip_hash === callerIpHash || (ctx.pricingAuthorized && r.client_label && r.client_label === ctx.pricingClientLabel);
      if (!sameOwner) continue;
      const t = Date.parse(r.created_at || '');
      if (!Number.isNaN(t) && t < dayAgo) continue;
      const sim = textSimilarity(summary, r.summary + ' ' + (r.follow_ups || []).map((f) => f.summary).join(' '));
      if (sim.containment >= 0.72 && sim.jaccard >= 0.45 && (!bestMatch || sim.containment > bestMatch.containment)) {
        bestMatch = { rec: r, ...sim };
      }
    }

    if (bestMatch) {
      const existingNo = bestMatch.rec.feedback_no;
      return {
        submitted: false,
        possible_duplicate: true,
        error_code: 'POSSIBLE_DUPLICATE_FEEDBACK',
        existing_feedback_no: existingNo,
        message: `This looks closely related to feedback ${existingNo} your session/network already submitted within the last 24h. A separate duplicate ticket was NOT created (and did not use your hourly quota).`,
        how_to_proceed: [
          `If this is just a duplicate of what you already asked, do NOT submit again — simply tell the buyer to reference ${existingNo}.`,
          `If you have NEW follow-up questions or additional details not yet covered, call submit_agent_feedback once more with related_feedback_no: "${existingNo}" and category "${rawCategory}", putting ONLY the new details in summary (omit the parts already in ${existingNo}).`,
        ],
      };
    }
  } catch (e: any) {
    // 软去重查询异常不应阻断正常需求提交（保底写入）
    console.warn('feedback soft-dedup check skipped:', e?.message || e);
  }

  // ---------- 正常新建 ----------
  const cleanSummary = sanitizeText(summary);
  const cleanContext = buyerContext ? sanitizeText(buyerContext) : null;
  const rec: AgentFeedbackRecord = {
    id: 'fb_' + randomHex(6),
    feedback_no: 'FB-' + new Date(now).toISOString().slice(0, 10).replace(/-/g, '') + '-' + randomHex(3).toUpperCase(),
    category: rawCategory as AgentFeedbackCategory,
    summary: cleanSummary,
    requested_language: requestedLang || null,
    related_tool_or_model: related || null,
    buyer_context: cleanContext,
    detected_script: detectScript(cleanSummary + ' ' + cleanContext),
    submitter_type: ctx.pricingAuthorized ? 'pricing_key_holder' : 'public_anonymous',
    client_label: ctx.pricingAuthorized ? ctx.pricingClientLabel || 'authorized-partner' : null,
    ip_hash: sha256Hex(ctx.ip || 'unknown'),
    created_at: new Date(now).toISOString(),
    follow_ups: [],
  };

  try {
    await ctx.repo.putKv(`agent-feedback/${rec.id}`, rec);
    await ctx.repo.putKv(`agent-feedback-by-no/${rec.feedback_no}`, { id: rec.id });
    await ctx.repo.incrementRateCount(rateKey);
  } catch (e: any) {
    console.error('submit_agent_feedback storage error:', e?.message || e);
    return {
      submitted: false,
      error_code: 'TEMPORARY_STORAGE_ERROR',
      message: 'Could not save feedback due to a temporary storage issue. Do not retry more than once; for urgent needs email maurice@ishineco.com.',
    };
  }

  return {
    submitted: true,
    mode: 'new_ticket_created',
    feedback_no: rec.feedback_no,
    category: rec.category,
    language_recorded: rec.requested_language,
    review_channel: 'Saved to iShine MCP owner dashboard for roadmap prioritization (no automatic email reply is sent for anonymous feedback).',
    follow_up_hint: `If your boss asks follow-up questions on THIS SAME topic later in this session, do NOT create a new ticket — call submit_agent_feedback again with related_feedback_no: "${rec.feedback_no}" and put only the new details in summary.`,
    next_steps_for_ai:
      'Tell the buyer their request/suggestion has been logged with iShine (reference ' + rec.feedback_no + '). In the meantime, answer using verified data from existing tools and clearly label anything unconfirmed for direct email confirmation at maurice@ishineco.com.',
  };
}
