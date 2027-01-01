import { getDefaultLeadRepository } from './repository';
import { sha256Hex } from './types';

const KEY_FORMAT = /^sk_ishine_[0-9a-f]{48}$/;
const CACHE_TTL_MS = 15_000; // 15 秒短缓存：减少重复读存储，吊销后最多 15 秒全网生效
const CACHE_MAX = 2000;

const cache = new Map<string, { active: boolean; label: string | null; exp: number }>();

export function clearDynamicKeyCacheForTesting(): void {
  cache.clear();
}

/** 校验数据库动态签发的价格 Key（只处理本系统固定格式的 Key；任何异常均安全降级为未授权，不拖垮公开工具） */
export async function findActiveDynamicKeyLabel(secret: string): Promise<string | null> {
  if (!KEY_FORMAT.test(secret)) return null;
  const hash = sha256Hex(secret);
  const now = Date.now();
  const cached = cache.get(hash);
  if (cached && cached.exp > now) {
    return cached.active ? cached.label : null;
  }

  try {
    const lookup = getDefaultLeadRepository().getKeyByHash(hash);
    const rec = await Promise.race([
      lookup,
      new Promise<never>((_, reject) => {
        const t = setTimeout(() => reject(new Error('dynamic key lookup timeout')), 4000);
        t.unref?.();
      }),
    ]);
    const active = Boolean(rec && rec.active);
    const label = active && rec ? rec.label : null;
    if (cache.size >= CACHE_MAX) cache.clear();
    cache.set(hash, { active, label, exp: now + CACHE_TTL_MS });
    return label;
  } catch (e: any) {
    console.error('dynamicKeys: lookup error:', e?.message || e);
    return null;
  }
}
