import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type ApplicationStatus = 'pending_review' | 'approved' | 'rejected';

export interface ApplicationRecord {
  id: string; // 内部随机 ID，如 app_a1b2c3d4e5
  application_no: string; // 人类可读编号，如 APP-20261229-7K2P
  status: ApplicationStatus;
  created_at: string; // ISO 8601 UTC
  reviewed_at: string | null;
  brand_or_company_name: string | null;
  company_website: string;
  contact_full_name: string;
  contact_mobile_phone: string;
  contact_email: string; // 已转小写规范化
  target_products_and_quantity: string | null;
  ip_hash: string;
  review_token_hash: string; // 邮件审批链接专用令牌（仅存哈希）
  claim_token_hash: string; // 买家 AI 查询结果/领取 Key 的凭证（仅存哈希）
  key_label: string | null;
  key_prefix: string | null; // 仅前缀用于后台展示，如 sk_ishine_ab12cd…
  issued_key: string | null; // 加密 Blobs 存储，只有校验 claim_token 或管理员密码通过才返回
  key_active: boolean;
  buyer_email_sent: boolean;
  owner_notified: boolean;
  reject_note: string | null;
}

export type AgentFeedbackCategory =
  | 'unmet_tool_or_capability'
  | 'missing_spec_or_field'
  | 'language_support'
  | 'unmet_product_or_oem'
  | 'integration_or_reliability'
  | 'pricing_or_policy_question';

export interface AgentFeedbackFollowUp {
  id: string;
  added_at: string;
  summary: string; // 仅追加的新问题/补充细节（已脱敏密钥）
  buyer_context: string | null;
  requested_language: string | null;
  related_tool_or_model: string | null;
}

export interface AgentFeedbackRecord {
  id: string;
  feedback_no: string; // 如 FB-20261229-1A2B3C
  category: AgentFeedbackCategory;
  summary: string; // 已脱敏（若误贴价格 Key 会被替换为占位符）
  requested_language: string | null;
  related_tool_or_model: string | null;
  buyer_context: string | null;
  detected_script: string; // cjk / cyrillic / arabic / latin_or_other
  submitter_type: 'pricing_key_holder' | 'public_anonymous';
  client_label: string | null; // 若带有效价格 Key 则为 key label，便于区分高价值客户反馈
  ip_hash: string;
  created_at: string;
  updated_at?: string;
  follow_ups?: AgentFeedbackFollowUp[]; // 同一主题的追加补充（挂在原编号下，不另占后台条目）
}

export interface PricingKeyIndexRecord {
  label: string;
  key_hash: string; // sha256(secret)，用于 O(1) 校验
  active: boolean;
  application_id: string;
  key_prefix: string;
  contact_email: string;
  brand_or_company_name: string | null;
  created_at: string;
  revoked_at?: string | null;
}

export interface LeadRepository {
  putApplication(app: ApplicationRecord): Promise<void>;
  getApplication(id: string): Promise<ApplicationRecord | null>;
  findApplicationIdByEmailHash(emailHash: string): Promise<string | null>;
  putEmailIndex(emailHash: string, applicationId: string): Promise<void>;
  listApplications(): Promise<ApplicationRecord[]>;

  putKeyIndex(rec: PricingKeyIndexRecord): Promise<void>;
  getKeyByHash(keyHash: string): Promise<PricingKeyIndexRecord | null>;
  getKeyByLabel(label: string): Promise<PricingKeyIndexRecord | null>;
  listKeyIndexes(): Promise<PricingKeyIndexRecord[]>;

  getRateCount(key: string): Promise<number>;
  incrementRateCount(key: string): Promise<number>;

  /** 通用键值记录（用于 Tier 3 工单等扩展记录，存于同一 Blobs 库不同前缀下） */
  putKv(key: string, value: unknown): Promise<void>;
  getKv(key: string): Promise<unknown | null>;
  listKvByPrefix(prefix: string): Promise<Array<{ key: string; value: unknown }>>;
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function hmacSha256Hex(secret: string, message: string): string {
  return createHmac('sha256', secret).update(message, 'utf8').digest('hex');
}

export function randomHex(bytes: number): string {
  return randomBytes(bytes).toString('hex');
}

export function generatePricingKey(): string {
  // 48 位十六进制随机字符（192 位熵），带统一前缀便于识别
  return 'sk_ishine_' + randomBytes(24).toString('hex');
}

export function safeEqualHex(aHex: string, bHex: string): boolean {
  try {
    const a = Buffer.from(aHex, 'hex');
    const b = Buffer.from(bHex, 'hex');
    if (a.length !== b.length || a.length === 0) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
