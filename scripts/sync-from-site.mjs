/**
 * sync-from-site.mjs
 *
 * 从网站仓库（默认 ../1011，可通过环境变量 SITE_ROOT 覆盖）读取：
 *   - astro/messages/en.json                （产品参数、MOQ 文案）
 *   - astro/src/pages/products/[slug].astro （官网公开规格顺序、隐藏字段、档位、LED 公开 RSP）
 * 再合并：
 *   - src/data/external-prices.json         （外部报价表 2026-12-23 提取的分档出厂价与商务条款）
 *
 * 输出到本项目 src/data/ 下的两个 JSON：
 *   - src/data/products.json
 *   - src/data/policies.json
 *
 * 用法：npm run sync
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const siteRoot = path.resolve(projectRoot, process.env.SITE_ROOT || '../1011');
const enPath = path.join(siteRoot, 'astro', 'messages', 'en.json');
const pagePath = path.join(siteRoot, 'astro', 'src', 'pages', 'products', '[slug].astro');

for (const p of [enPath, pagePath]) {
  if (!fs.existsSync(p)) {
    console.error(`找不到网站文件：${p}\n请确认 ../1011 存在，或用 SITE_ROOT 指定网站仓库路径。`);
    process.exit(1);
  }
}

const en = JSON.parse(fs.readFileSync(enPath, 'utf8'));
const pageSrc = fs.readFileSync(pagePath, 'utf8');
const extPrices = JSON.parse(
  fs.readFileSync(path.join(projectRoot, 'src', 'data', 'external-prices.json'), 'utf8'),
);
const overrides = JSON.parse(
  fs.readFileSync(path.join(projectRoot, 'src', 'data', 'owner-overrides.json'), 'utf8'),
);

function extractBalancedObject(declName) {
  const startDecl = pageSrc.indexOf(`const ${declName}`);
  if (startDecl < 0) throw new Error(`未找到 ${declName} 声明`);
  const openIdx = pageSrc.indexOf('{', pageSrc.indexOf('=', startDecl));
  let depth = 0;
  let inStr = null;
  for (let i = openIdx; i < pageSrc.length; i++) {
    const ch = pageSrc[i];
    if (inStr) {
      if (ch === '\\') { i++; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return pageSrc.slice(openIdx, i + 1);
    }
  }
  throw new Error(`${declName} 花括号未闭合`);
}

const SCOPE = { LED_COMMERCIAL_KEYS: ['productDetail.ledSampleMoq', 'productDetail.ledBulkMoq'] };
function evalLiteral(text) {
  return Function('SCOPE', `with (SCOPE) { return (${text}); }`)(SCOPE);
}

const SPEC_KEYS = evalLiteral(extractBalancedObject('SPEC_KEYS'));
const FEATURE_KEYS = evalLiteral(extractBalancedObject('FEATURE_KEYS'));
const PRODUCT_ASSETS = evalLiteral(extractBalancedObject('PRODUCT_ASSETS'));
const hiddenMatch = pageSrc.match(/const HIDDEN_SPEC_KEYS = new Set\((\[[\s\S]*?\])\);/);
if (!hiddenMatch) throw new Error('未能提取 HIDDEN_SPEC_KEYS');
const HIDDEN_SPEC_KEYS = new Set(JSON.parse(hiddenMatch[1].replace(/'/g, '"')));

const pd = en.productDetail;

// 2026-12-28 21:16 业主裁定：公开 Alpha（SKN005）与 Venus（SKN010）平台编码（Superseded 早前隐藏规则）
const PLATFORM_CODES = {
  euno: 'SKN001',
  alpha: 'SKN005',
  venus: 'SKN010',
  lumi: 'SKN002',
  themis: 'SKN004',
  emerald: 'SKN006',
  'lumi-2': 'SKN011',
  hestia: 'SKN012PRO',
};

// 业主要求放开官网隐藏的三项规格；bulkMoq 只是重复 MOQ 文案，仍不放进 specs
const OMIT_SPEC_KEYS = new Set(['bulkMoq']);

// K222537 平台级覆盖型号：Lumi/Euno/Emerald/Alpha（Alpha=SKN005 已公开编码；编码公开不等于扩大 K222537 范围，Venus=SKN010 不在确认覆盖列表）
const FDA_CLEARED_SLUGS = new Set(['lumi', 'euno', 'emerald', 'alpha']);

const OWNER_UPDATED_RSP = overrides.rsp_overrides;

// 官网目录页公开且业主未改动的 RSP
const PUBLISHED_IPL_RSP = {
  helix: 'USD 199–229',
  lumi: 'USD 99–129',
  themis: 'USD 189–229',
};

// 官网未公开 RSP 的型号：暂定的参考区间草稿（业主可逐个修改确认）
const DRAFT_IPL_RSP = {
  hestia: 'USD 169–199',
  alpha: 'USD 129–159',
  emerald: 'USD 139–169',
  hebe: 'USD 159–189',
  eirene: 'USD 199–229',
  wooden: 'USD 229–269',
};

const RSP_SOURCE_CLIENT_NOTE =
  'Suggested retail price (RSP) reference based on the retail positioning of historical regular B2B clients who have genuine purchase history with iShine (for reference only; excl. VAT; NOT iShine factory price and not a guaranteed retail price).';

function resolvePdKey(dotKey) {
  const clean = dotKey.replace(/^productDetail\./, '');
  return clean.split('.').reduce((acc, k) => (acc ? acc[k] : undefined), pd);
}

const products = Object.keys(SPEC_KEYS).map((slug) => {
  const entry = pd[slug];
  const assets = PRODUCT_ASSETS[slug] || {};
  if (!entry) throw new Error(`en.json productDetail 缺少 ${slug}`);

  const specs = {};
  for (const key of SPEC_KEYS[slug] || Object.keys(entry.specs || {})) {
    if (OMIT_SPEC_KEYS.has(key)) continue;
    const s = entry.specs?.[key];
    if (s?.label && s?.value != null) specs[s.label] = s.value;
  }

  // 业主颜色修正（LED 001A：Black / White 为准）
  const colorOverride = overrides.color_overrides?.[slug];
  if (colorOverride) {
    if (colorOverride.finish_label) {
      specs[colorOverride.finish_label] = colorOverride.finish_value;
    }
  }

  let features = (FEATURE_KEYS[slug] || [])
    .map((k) => entry.features?.[k])
    .filter(Boolean)
    .map((f) => ({ title: f.title, description: f.description }));

  let tagline = entry.tagline || '';
  let description = entry.description || '';

  // Wooden：旧名彻底下线，描述同步去旧名
  if (slug === 'wooden') {
    description = 'Wooden is an original wooden-finish IPL platform designed by iShine for high-end positioning and luxury unboxing experiences.';
  }

  // Eirene：业主要求去掉“超敏感肌定位”设定，改为自研电池款 IPL 定位
  if (slug === 'eirene') {
    tagline = 'Battery-powered Home IPL — iShine In-House Development Case';
    description =
      "Eirene is a battery-powered home IPL device developed in-house by iShine, representing iShine's self-developed battery-powered home IPL hair-removal project. Technical platform configuration: 5–7 J/cm² energy range, 800,000 flashes, 4.0 cm² window, 570–1200 nm wavelength and enhanced UV-cut filter.";
    specs['Type'] = 'Battery-powered home IPL device';
    features = [
      { title: 'Battery-Powered Home IPL Design', description: 'Battery-operated home IPL architecture developed in-house by iShine as an early in-house battery-IPL development case.' },
      entry.features?.enhancedUvProtection && { title: entry.features.enhancedUvProtection.title, description: entry.features.enhancedUvProtection.description },
      entry.features?.gentleEnergyProfile && { title: entry.features.gentleEnergyProfile.title, description: entry.features.gentleEnergyProfile.description },
    ].filter(Boolean);
  }

  const grades = (assets.grades || []).map((k) => pd[k]).filter(Boolean);
  const category = slug.startsWith('led-') ? 'led' : 'ipl';
  const commercialKeys = assets.commercialKeys || ['productDetail.sampleMoq', 'productDetail.bulkMoqLabel'];
  const sampleMoq = resolvePdKey(commercialKeys[0]);
  const bulkMoq = resolvePdKey(commercialKeys[1]);

  const externalSkuLabel = overrides.led_external_sku_mapping[slug] || null;
  const priceRow = externalSkuLabel
    ? extPrices.unmapped_price_rows.find((u) => u.excel_label === externalSkuLabel)
    : extPrices.mapped_prices[slug];
  const exwTiers = priceRow ? priceRow.tiers : null;

  // 公开模糊报价：500–2,000 台区间（取报价表 100–999 档上限与 1000–4999 档下限构成区间），不对外暴露精确四档小数价
  let bulkRefRange = null;
  if (exwTiers) {
    const tLowQty = exwTiers.find((t) => t.quantity_range === '100-999');
    const tHighQty = exwTiers.find((t) => t.quantity_range === '1000-4999');
    if (tLowQty && tHighQty) {
      const minP = Math.min(tLowQty.unit_price_usd, tHighQty.unit_price_usd);
      const maxP = Math.max(tLowQty.unit_price_usd, tHighQty.unit_price_usd);
      bulkRefRange = minP === maxP ? `USD ${minP} per unit` : `USD ${minP}–${maxP} per unit`;
    }
  }

  let rspValue = null;
  let rspSourceType = 'regular_clients_reference';
  let rspNote = RSP_SOURCE_CLIENT_NOTE;

  if (OWNER_UPDATED_RSP[slug]) {
    rspValue = OWNER_UPDATED_RSP[slug].value;
    rspSourceType = OWNER_UPDATED_RSP[slug].type;
    rspNote = OWNER_UPDATED_RSP[slug].note;
  } else if (category === 'led' && assets.rsp) {
    rspValue = assets.rsp;
    rspSourceType = 'published_site';
    rspNote = 'Published RSP (excl. VAT) on iplmanufacturer.com — brand-partner retail guidance, not iShine factory price.';
  } else if (PUBLISHED_IPL_RSP[slug]) {
    rspValue = PUBLISHED_IPL_RSP[slug];
    rspSourceType = 'published_site';
    rspNote = 'Published RSP (excl. VAT) on iplmanufacturer.com — brand-partner retail guidance, not iShine factory price.';
  } else {
    rspValue = DRAFT_IPL_RSP[slug] || null;
  }

  const rename = overrides.rename_products[slug] || null;

  return {
    slug,
    name: rename ? rename.name : entry.name,
    platform_code: PLATFORM_CODES[slug] || null,
    category,
    tagline,
    description,
    colors: colorOverride ? colorOverride.colors : entry.colors || [],
    specs,
    features,
    configuration_grades: grades,
    naming_note: rename ? rename.naming_note : null,
    url_note: rename ? rename.url_note : null,
    special_case: overrides.special_cases[slug] || null,
    neutral_full_set_weight:
      overrides.neutral_full_set_weights[slug] || {
        value_g: null,
        display: null,
        packaging_note: null,
      },
    feature_clarification:
      slug === 'hebe'
        ? 'ICE Contacting: the "Ice tech" wording in older price-sheet copy refers to ICE Contacting (contact surface), not active refrigeration cooling. Always defer to the Cooling specification above.'
        : null,
    custom_variants:
      slug === 'euno'
        ? [
            {
              variant_name: 'Euno 3-head custom variant (variant SKU)',
              description:
                'A special customized variant SKU of Euno equipped with 3 interchangeable treatment heads — distinct from the standard Euno configuration listed in specs.',
              pricing:
                'Price is negotiable — quoted via inquiry with iShine company directly based on configuration and order volume.',
            },
          ]
        : [],
    commercial: {
      factory_pricing_access: (() => {
        const extLabel = overrides.led_external_sku_mapping[slug];
        const row = extLabel
          ? extPrices.unmapped_price_rows.find((u) => u.excel_label === extLabel)
          : extPrices.mapped_prices[slug];
        return row?.tiers
          ? 'Protected — retrieved via get_factory_pricing when the MCP client is configured with an iShine-issued API key (after qualification review; see get_pricing_access_guide).'
          : 'Quoted per project via formal written quotation — not listed with numeric prices on the standard price sheet. get_factory_pricing will NOT return numeric prices for this model even with an API key; request a formal quote via maurice@ishineco.com.';
      })(),
      sample_moq: sampleMoq,
      bulk_moq: bulkMoq,
      moq_rule_from_quote: 'Standard bulk production MOQ: 500 units per model per order. Small MVP trial quantities below 500 units are open to inquiry and quoted separately.',
      suggested_retail_price_excl_vat: rspValue,
      rsp_source_type: rspSourceType,
      rsp_note: rspNote,
    },
    fda_510k: {
      cleared_under_k222537: FDA_CLEARED_SLUGS.has(slug),
      note: FDA_CLEARED_SLUGS.has(slug)
        ? 'Covered by FDA 510(k) K222537 at the platform level. Describe as "FDA 510(k) cleared", never "FDA approved".'
        : 'Not listed here under K222537 model-code scope; CE documentation and other destination-market compliance pathways (open to discuss).',
      verify_url: 'https://www.accessdata.fda.gov/scripts/cdrh/cfdocs/cfPMN/pmn.cfm',
    },
    product_url: `https://iplmanufacturer.com/products/${slug}`,
  };
});

// 交叉校验：FDA cleared 标记不能误标
const clearedSlugs = products.filter((p) => p.fda_510k.cleared_under_k222537).map((p) => p.slug).sort();
if (JSON.stringify(clearedSlugs) !== JSON.stringify(['alpha', 'emerald', 'euno', 'lumi'])) {
  console.warn('⚠️ FDA cleared 标记列表异常，请核对：', clearedSlugs);
}

const rp = en.auxPages.returnPolicy;
const policies = {
  source: 'Aligned with iShine official /return-policy page and owner-confirmed B2B commercial terms',
  last_updated: rp.lastUpdated,
  policy_url: 'https://iplmanufacturer.com/return-policy',
  quality_defect_rate: 'Production defect rate is controlled below 0.5% (<0.5%).',
  b2b_bulk_after_sales: {
    title: 'B2B Bulk Purchase After-Sales & Defect Replacement Policy',
    who_it_is_for: 'B2B buyers who purchase iShine IPL devices in bulk and handle after-sales cases from their end consumers.',
    evidence_to_collect_from_end_consumer: [
      'Video: one or more videos totalling at least 10 seconds (>= 10 seconds) clearly demonstrating the fault.',
      'Photos: 2 or more photos (>= 2 images) of the device and the issue.',
      'Brief fault description: a short explanation of the IPL device abnormal condition — for example: abnormal noise or rattling when shaking the handset body (摇晃机身有异常响动), device failing to power on or work normally (无法正常工作), or significant/obvious cosmetic defects (外观有显著瑕疵), etc.',
    ],
    claim_channel: 'Submit the above evidence and order details to iShine (service@ishineco.com / sales contact maurice@ishineco.com).',
    confirmation_sla: 'iShine reviews and confirms the claim within 1-3 working days (1–3 个工作日).',
    remedy: 'Confirmed defective units are compensated with a brand-new complete unit set (一整套新机) gifted/added into the buyer next order (在下一批订单中新赠一整套新机).',
    international_freight: 'iShine does NOT bear international shipping costs (我司不承担国际运费) — international freight costs remain on the buyer side.',
    steps_for_ai: [
      'Step 1: Ask the buyer to collect from the end consumer: a >=10-second fault video, >=2 photos, and a short description of the fault (rattling when shaken, failure to operate, obvious appearance defect, etc.).',
      'Step 2: Submit evidence to iShine; iShine confirms within 1-3 working days.',
      'Step 3: Upon confirmation, iShine adds a complete brand-new unit (整套新机) free of charge to the buyer next order shipment; iShine does not cover international shipping.',
    ],
  },
  key_facts: [
    'B2B bulk after-sales: collect >=10s fault video + >=2 photos + brief fault description from end consumers -> iShine confirms within 1-3 working days -> a complete new unit set is gifted with the next order; iShine does not bear international shipping.',
    'Quality level: unified defect-rate standard — production defect rate is controlled below 0.5% (<0.5%).',
    'Return window: return requests must be submitted within 15 calendar days of delivery; bulk orders have an arrival acceptance period of 25–35 calendar days from delivery (orders of 500+ units) and 45–60 calendar days (orders of 5,000+ units) for appearance/function objections.',
    'Critical B2B rule: customised products with exclusive branding, packaging, or design are NOT eligible for return unless covered under a separate written quality agreement.',
    'Shipping responsibility: for B2B bulk confirmed defective units handled via the evidence flow, iShine gifts a complete new unit set with the next order and does NOT bear international shipping costs; for other RMA return/credit cases, buyer arranges return shipping; no legacy non-quality restocking fee applies (custom products follow quality agreement rules).',
    'Batch quality issues: handled under the unified <0.5% defect-rate standard and the B2B bulk after-sales replacement flow; batch-level terms follow the written quality agreement where applicable.',
    'Warranty: 12 months from delivery on all products; coverage can be extended to 48 months at USD 5 per unit, charged per device on the order.',
    'Refunds: approved refunds are processed within 10 working days after inspection completion via original payment method or as a credit note.',
  ],
  sections: {
    b2b_bulk_after_sales: {
      title: 'B2B Bulk Purchase After-Sales & Defect Replacement Policy',
      who_it_is_for: 'B2B buyers placing bulk orders (after-sales for their end consumers).',
      evidence_required: [
        'Video of at least 10 seconds (>= 10s) showing the fault',
        '2 or more photos (>= 2 images)',
        'Brief description of the abnormal condition: abnormal noise/rattling when shaking the handset, unable to work/power on normally, significant appearance defects, etc.',
      ],
      confirmation_time: '1-3 working days (within 1–3 working days)',
      resolution: 'A complete brand-new unit set (一整套新机) is gifted/added with the buyer next order (下一批订单)',
      international_freight: 'iShine does not bear international shipping costs (我司不承担国际运费)',
    },
    window: {
      title: rp.s2r4Label,
      return_window: rp.s2r4Text,
      exchange_window: rp.s6l2,
      overdue_rule: rp.s8l3,
    },
    conditions: {
      title: rp.s2Title,
      overview: [rp.s1p1, rp.s1p2],
      conditions: [
        { condition: rp.s2r1Label, description: rp.s2r1Text },
        { condition: rp.s2r5Label, description: rp.s2r5Text },
        { condition: 'Customised Products (Important)', description: 'Customised products with exclusive branding, packaging, or design are not eligible for return unless covered under a separate quality agreement.' },
        { condition: rp.s2r6Label, description: rp.s2r6Text },
      ],
      defect_rate: '<0.5% controlled production defect rate',
    },
    process: {
      title: rp.s3Title,
      steps: [
        { step: 1, action: rp.s3i1Lead, detail: `Submit to service@ishineco.com with: ${[rp.s3i1l1, rp.s3i1l2, rp.s3i1l3, rp.s3i1l4].join('; ')}.` },
        { step: 2, action: rp.s3i2Lead, detail: rp.s3i2Text },
        { step: 3, action: rp.s3i3Lead, detail: rp.s3i3Text },
        { step: 4, action: rp.s3i4Lead, detail: rp.s3i4Text },
        { step: 5, action: rp.s3i5Lead, detail: rp.s3i5Text },
      ],
    },
    costs: {
      title: rp.s4Title,
      note: 'Return terms are confirmed under RMA authorization. Custom-branded OEM orders follow the exclusions in Section 8 and any separate written quality agreement.',
      rows: [
        { return_type: rp.s4r1c1 || 'Confirmed Defective Units (B2B Bulk Orders)', return_shipping: rp.s4r1c2 || 'iShine does not bear international shipping costs', resolution: `${rp.s4r1c3 || 'A complete new unit set gifted with the next order'} (${rp.s4r1c4 || 'Confirmed within 1-3 working days after receiving fault evidence'})` },
        { return_type: rp.s4r2c1 || 'Other Return or Credit Cases', return_shipping: rp.s4r2c2 || 'Buyer arranges return shipping where a return is confirmed under RMA', resolution: `${rp.s4r2c3 || 'Refund or credit note as agreed in the confirmed RMA'}` },
        { return_type: 'Customised products (exclusive branding/packaging/design)', return_shipping: 'Generally non-returnable unless a separate quality agreement applies', resolution: 'Handled per separate quality agreement or confirmed RMA terms' },
      ],
    },
    batch_return: {
      title: 'Batch Quality & After-Sales Handling',
      defect_rate_standard: 'Production defect rate is controlled below 0.5% (<0.5%).',
      rules: [
        'For confirmed defective units reported within the applicable acceptance period (including claims with >=10-second video, >=2 photos and fault description under the B2B bulk after-sales flow), iShine confirms within 1-3 working days and gifts a complete new unit set in the next order.',
        'iShine does not bear international shipping costs.',
        'Batch-level quality terms are governed by the separate written quality agreement between iShine and the buyer where one exists.',
      ],
    },
    exchange: {
      title: rp.s6Title,
      rules: [rp.s6l1, rp.s6l2, rp.s6l3, rp.s6l4],
    },
    spare_units: {
      title: rp.s7Title,
      detail: rp.s7p1,
    },
    not_eligible: {
      title: rp.s8Title,
      items: [rp.s8l1, rp.s8l2, rp.s8l3],
    },
    warranty: {
      title: rp.s9Title,
      detail: rp.s9p1,
      extension_note: pd.warrantyExtension,
    },
    refund: {
      title: rp.s10Title,
      detail: rp.s10p1,
    },
  },
  contact: {
    email: 'service@ishineco.com',
    sales_email: extPrices.sales_contact.email,
    phone_whatsapp_wechat: '+86 150 1289 1148',
    reminder: rp.s11outro,
  },
  disclaimers: [
    'Terms shown here summarize iShine policy; signed contracts or separate quality agreements prevail where applicable.',
  ],
};

const mappedLedLabels = new Set(Object.values(overrides.led_external_sku_mapping));
const unmappedLeft = extPrices.unmapped_price_rows.filter((u) => !mappedLedLabels.has(u.excel_label));

// 受保护价格数据单独存放，绝不写进公开 products.json
const authorizedPricingProducts = products.map((pub) => {
  const slug = pub.slug;
  const externalSkuLabel = overrides.led_external_sku_mapping[slug] || null;
  const priceRow = externalSkuLabel
    ? extPrices.unmapped_price_rows.find((u) => u.excel_label === externalSkuLabel)
    : extPrices.mapped_prices[slug];
  const tiers = priceRow ? priceRow.tiers : null;
  let rangeText = null;
  if (tiers) {
    const a = tiers.find((t) => t.quantity_range === '100-999')?.unit_price_usd;
    const b = tiers.find((t) => t.quantity_range === '1000-4999')?.unit_price_usd;
    if (a != null && b != null) rangeText = a === b ? `USD ${a}` : `USD ${Math.min(a, b)}–${Math.max(a, b)}`;
  }
  return {
    slug,
    name: pub.name,
    external_quote_model_label: externalSkuLabel,
    price_version: slug === 'euno' ? 'cost-down version (labelled Closeout price on external sheet)' : 'standard external price sheet',
    bulk_reference_500_2000_exw_usd: rangeText,
    exw_price_tiers_usd: tiers,
    pricing_basis: tiers ? extPrices.price_basis : 'Factory price quoted on request for this model (not listed in the 2026-12-23 sheet)',
    special_price_warning:
      slug === 'euno'
        ? "Euno's price tiers are for its cost-down version (labelled 'Closeout price'). Always confirm with iShine before quoting: (1) performance differences between the cost-down version and the standard version, (2) current inventory availability, and (3) whether the closeout price is still valid."
        : null,
  };
});

const authorizedPricing = {
  sheet_date: extPrices.sheet_date,
  currency: 'USD',
  incoterm: 'EXW Shenzhen, China (Incoterms 2020)',
  moq_and_printing: 'Standard bulk MOQ 500 units/model uses high-precision four-color printing for gift-box sleeves. Small trial/MVP orders below 500 units are quoted separately and use digital printing on box sleeves (slightly less fine color gradation).',
  terms_and_conditions: extPrices.terms_and_conditions,
  products: authorizedPricingProducts,
};

const outDir = path.join(projectRoot, 'src', 'data');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'products.json'), JSON.stringify(products, null, 2) + '\n');
fs.writeFileSync(path.join(outDir, 'policies.json'), JSON.stringify(policies, null, 2) + '\n');
fs.writeFileSync(path.join(outDir, 'authorized-pricing.json'), JSON.stringify(authorizedPricing, null, 2) + '\n');

console.log(`✅ 已生成 src/data/products.json（${products.length} 个公开产品，不含出厂价）`);
console.log(`🔒 已生成 src/data/authorized-pricing.json（${authorizedPricingProducts.length} 个产品的受保护出厂价）`);
console.log(`✅ 已生成 src/data/policies.json（${Object.keys(policies.sections).length} 个政策小节，统一 <0.5% 口径）`);
