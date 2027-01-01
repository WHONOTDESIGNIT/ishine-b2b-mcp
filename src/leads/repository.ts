import { getStore } from '@netlify/blobs';
import type {
  ApplicationRecord,
  LeadRepository,
  PricingKeyIndexRecord,
} from './types';

/** 内存实现：用于单元测试与本地无 Netlify 环境开发（绝不用于生产持久化） */
export class InMemoryLeadRepository implements LeadRepository {
  private apps = new Map<string, ApplicationRecord>();
  private emailIdx = new Map<string, string>();
  private keyHashIdx = new Map<string, PricingKeyIndexRecord>();
  private keyLabelIdx = new Map<string, PricingKeyIndexRecord>();
  private rates = new Map<string, number>();
  private kv = new Map<string, unknown>();

  async putApplication(app: ApplicationRecord): Promise<void> {
    this.apps.set(app.id, structuredClone(app));
  }
  async getApplication(id: string): Promise<ApplicationRecord | null> {
    const a = this.apps.get(id);
    return a ? structuredClone(a) : null;
  }
  async findApplicationIdByEmailHash(emailHash: string): Promise<string | null> {
    return this.emailIdx.get(emailHash) ?? null;
  }
  async putEmailIndex(emailHash: string, applicationId: string): Promise<void> {
    this.emailIdx.set(emailHash, applicationId);
  }
  async listApplications(): Promise<ApplicationRecord[]> {
    return [...this.apps.values()].map((a) => structuredClone(a)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  async putKeyIndex(rec: PricingKeyIndexRecord): Promise<void> {
    this.keyHashIdx.set(rec.key_hash, structuredClone(rec));
    this.keyLabelIdx.set(rec.label, structuredClone(rec));
  }
  async getKeyByHash(keyHash: string): Promise<PricingKeyIndexRecord | null> {
    const k = this.keyHashIdx.get(keyHash);
    return k ? structuredClone(k) : null;
  }
  async getKeyByLabel(label: string): Promise<PricingKeyIndexRecord | null> {
    const k = this.keyLabelIdx.get(label);
    return k ? structuredClone(k) : null;
  }
  async listKeyIndexes(): Promise<PricingKeyIndexRecord[]> {
    return [...this.keyLabelIdx.values()].map((k) => structuredClone(k)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  async getRateCount(key: string): Promise<number> {
    return this.rates.get(key) ?? 0;
  }
  async incrementRateCount(key: string): Promise<number> {
    const next = (this.rates.get(key) ?? 0) + 1;
    this.rates.set(key, next);
    return next;
  }
  async putKv(key: string, value: unknown): Promise<void> {
    this.kv.set(key, structuredClone(value));
  }
  async getKv(key: string): Promise<unknown | null> {
    return this.kv.has(key) ? structuredClone(this.kv.get(key)) : null;
  }
  async listKvByPrefix(prefix: string): Promise<Array<{ key: string; value: unknown }>> {
    return [...this.kv.entries()]
      .filter(([k]) => k.startsWith(prefix))
      .map(([key, value]) => ({ key, value: structuredClone(value) }));
  }
}

/**
 * Netlify Blobs 实现（生产环境）：强一致性（写完立即读到），零外部数据库依赖。
 * 所有 getStore 均惰性初始化，避免模块加载期在测试/本地环境因缺 Blobs 上下文而崩溃。
 */
export class NetlifyBlobsLeadRepository implements LeadRepository {
  private storeInstance: ReturnType<typeof getStore> | null = null;

  private store() {
    if (!this.storeInstance) {
      this.storeInstance = getStore({ name: 'ishine-mcp-leads', consistency: 'strong' });
    }
    return this.storeInstance;
  }

  async putApplication(app: ApplicationRecord): Promise<void> {
    await this.store().setJSON(`applications/${app.id}`, app);
  }
  async getApplication(id: string): Promise<ApplicationRecord | null> {
    if (!/^app_[a-z0-9]+$/i.test(id)) return null;
    const v = await this.store().get(`applications/${id}`, { type: 'json' });
    return (v as ApplicationRecord | null) ?? null;
  }
  async findApplicationIdByEmailHash(emailHash: string): Promise<string | null> {
    const v = (await this.store().get(`email-index/${emailHash}`, { type: 'json' })) as { application_id?: string } | null;
    return v?.application_id ?? null;
  }
  async putEmailIndex(emailHash: string, applicationId: string): Promise<void> {
    await this.store().setJSON(`email-index/${emailHash}`, { application_id: applicationId });
  }
  async listApplications(): Promise<ApplicationRecord[]> {
    const s = this.store();
    const { blobs } = await s.list({ prefix: 'applications/' });
    const out: ApplicationRecord[] = [];
    // 分批并发读取，避免一次性打满连接
    for (let i = 0; i < blobs.length; i += 10) {
      const batch = await Promise.all(blobs.slice(i, i + 10).map((b) => s.get(b.key, { type: 'json' })));
      for (const item of batch) if (item) out.push(item as ApplicationRecord);
    }
    return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async putKeyIndex(rec: PricingKeyIndexRecord): Promise<void> {
    const s = this.store();
    await s.setJSON(`keys-by-hash/${rec.key_hash}`, rec);
    await s.setJSON(`keys-by-label/${rec.label}`, rec);
  }
  async getKeyByHash(keyHash: string): Promise<PricingKeyIndexRecord | null> {
    if (!/^[0-9a-f]{64}$/.test(keyHash)) return null;
    return ((await this.store().get(`keys-by-hash/${keyHash}`, { type: 'json' })) as PricingKeyIndexRecord | null) ?? null;
  }
  async getKeyByLabel(label: string): Promise<PricingKeyIndexRecord | null> {
    if (!/^[a-z0-9_-]{1,80}$/i.test(label)) return null;
    return ((await this.store().get(`keys-by-label/${label}`, { type: 'json' })) as PricingKeyIndexRecord | null) ?? null;
  }
  async listKeyIndexes(): Promise<PricingKeyIndexRecord[]> {
    const s = this.store();
    const { blobs } = await s.list({ prefix: 'keys-by-label/' });
    const out: PricingKeyIndexRecord[] = [];
    for (let i = 0; i < blobs.length; i += 10) {
      const batch = await Promise.all(blobs.slice(i, i + 10).map((b) => s.get(b.key, { type: 'json' })));
      for (const item of batch) if (item) out.push(item as PricingKeyIndexRecord);
    }
    return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async getRateCount(key: string): Promise<number> {
    const v = (await this.store().get(`submit-rate/${key}`, { type: 'json' })) as { count?: number } | null;
    return v?.count ?? 0;
  }
  async incrementRateCount(key: string): Promise<number> {
    const s = this.store();
    const cur = await this.getRateCount(key);
    const next = cur + 1;
    await s.setJSON(`submit-rate/${key}`, { count: next });
    return next;
  }
  async putKv(key: string, value: unknown): Promise<void> {
    if (!/^[a-z0-9/_-]{1,400}$/i.test(key)) throw new Error('Invalid KV key');
    await this.store().setJSON(key, value);
  }
  async getKv(key: string): Promise<unknown | null> {
    if (!/^[a-z0-9/_-]{1,400}$/i.test(key)) return null;
    return (await this.store().get(key, { type: 'json' })) ?? null;
  }
  async listKvByPrefix(prefix: string): Promise<Array<{ key: string; value: unknown }>> {
    const s = this.store();
    const { blobs } = await s.list({ prefix });
    const out: Array<{ key: string; value: unknown }> = [];
    for (let i = 0; i < blobs.length; i += 10) {
      const batch = await Promise.all(blobs.slice(i, i + 10).map(async (b) => ({ key: b.key, value: await s.get(b.key, { type: 'json' }) })));
      for (const item of batch) if (item.value) out.push(item);
    }
    return out;
  }
}

let cachedDefaultRepo: LeadRepository | null = null;

/** 生产默认仓储单例：默认 Netlify Blobs（可通过 LEAD_STORAGE=memory 显式切内存） */
export function getDefaultLeadRepository(): LeadRepository {
  if (process.env.LEAD_STORAGE === 'memory') return new InMemoryLeadRepository();
  if (!cachedDefaultRepo) cachedDefaultRepo = new NetlifyBlobsLeadRepository();
  return cachedDefaultRepo;
}

/** 测试或自定义嵌入时替换默认仓储实例 */
export function setDefaultLeadRepository(repo: LeadRepository): void {
  cachedDefaultRepo = repo;
}
