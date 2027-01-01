import { z } from 'zod';
import { getLunarNewYear2027CompactNotice } from './holiday';
import rawProducts from '../data/products.json';
import extPrices from '../data/external-prices.json';
import overrides from '../data/owner-overrides.json';

export interface PriceTier {
  quantity_range: string;
  unit_price_usd: number;
}

export interface ProductRecord {
  slug: string;
  name: string;
  platform_code: string | null;
  category: 'ipl' | 'led';
  tagline: string;
  description: string;
  colors: string[];
  specs: Record<string, string>;
  features: { title: string; description: string }[];
  configuration_grades: string[];
  naming_note: string | null;
  url_note: string | null;
  special_case: Record<string, unknown> | null;
  neutral_full_set_weight: {
    value_g: number | null;
    display: string | null;
    packaging_note: string | null;
  };
  feature_clarification: string | null;
  custom_variants: { variant_name: string; description: string; pricing: string }[];
  commercial: {
    factory_pricing_access: string;
    sample_moq: string;
    bulk_moq: string;
    moq_rule_from_quote: string;
    suggested_retail_price_excl_vat: string | null;
    rsp_source_type: string;
    rsp_note: string;
  };
  fda_510k: {
    cleared_under_k222537: boolean;
    note: string;
    verify_url: string;
  };
  product_url: string;
}

export const products: ProductRecord[] = rawProducts as unknown as ProductRecord[];

export const IPL_SUITABILITY = {
  intended_use:
    'Cosmetic reduction of unwanted body hair. Consumer cosmetic device — not a medical treatment, therapy, or cure.',
  skin_tones:
    'Fitzpatrick I–IV at standard settings; Type V only at the lowest energy level and after a patch test; Type VI not suitable.',
  hair_colors: 'Effective on dark blonde, brown and black hair; not effective on red, rose/light-blonde, grey or white hair.',
  source_url: 'https://iplmanufacturer.com/llms.txt',
};

const MOQ_AND_RSP_POLICY = {
  factory_pricing: 'Factory unit prices are NOT exposed on public tools. Qualified B2B buyers receive an iShine API key after qualification review and can query prices via get_factory_pricing.',
  moq_500_meaning:
    'MOQ 500 units per model refers to standard mass production, which uses high-precision four-color printing for gift-box sleeves/paper (finer color gradation and color fidelity).',
  trial_mvp_orders:
    'Smaller trial orders to test the market / run an MVP (such as 1–99, 100–300 or 301–499 units) are supported with a lower order-quantity threshold, but are quoted separately under trial terms and use digital printing on gift-box sleeves (slightly less fine color gradation than four-color printing).',
  rsp_rule: 'Suggested retail price (RSP, excl. VAT) is retail guidance for brand partners, never iShine factory price.',
};

function compactCode(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function aliasesFor(slug: string): string[] {
  const map: Record<string, string[]> = overrides.search_aliases;
  return map[slug] || [];
}

export function findProduct(query: string) {
  const q = query.trim().toLowerCase();
  const qc = compactCode(query);

  const exact = products.find(
    (p) =>
      p.slug.toLowerCase() === q ||
      p.name.toLowerCase() === q ||
      (p.platform_code !== null && p.platform_code.toLowerCase() === q) ||
      (p.platform_code !== null && compactCode(p.platform_code) === qc) ||
      aliasesFor(p.slug).some((a) => a.toLowerCase() === q),
  );
  if (exact) return { match: exact, candidates: [] as ProductRecord[] };

  const partial = products.filter((p) => {
    const haystack = `${p.slug} ${p.name} ${p.tagline} ${p.platform_code ?? ''} ${aliasesFor(p.slug).join(' ')}`.toLowerCase();
    return q.length >= 2 && (haystack.includes(q) || compactCode(p.name).includes(qc));
  });
  if (partial.length === 1) return { match: partial[0], candidates: [] as ProductRecord[] };
  return { match: null, candidates: partial };
}

// 非英语买家常用品类泛称（精确命中品类时返回该品类产品列表；品牌/型号精确匹配仍优先）
const LOCALIZED_CATEGORY_QUERIES: Record<string, 'ipl' | 'led'> = {
  脱毛仪: 'ipl',
  脱毛器: 'ipl',
  家用脱毛仪: 'ipl',
  脉冲光脱毛仪: 'ipl',
  脱毛仪厂家: 'ipl',
  'ipl 脱毛仪': 'ipl',
  ipl脱毛仪: 'ipl',
  'ipl 脱毛器': 'ipl',
  ipl脱毛器: 'ipl',
  depiladora: 'ipl',
  'depiladora ipl': 'ipl',
  depilador: 'ipl',
  'depilación ipl': 'ipl',
  'depilacion ipl': 'ipl',
  'depilação ipl': 'ipl',
  depilacao: 'ipl',
  'épilateur lumière pulsée': 'ipl',
  'epilateur lumiere pulsee': 'ipl',
  'épilateur ipl': 'ipl',
  'epilateur ipl': 'ipl',
  'haarentfernungsgerät': 'ipl',
  haarentfernungsgeraet: 'ipl',
  'ipl haarentfernung': 'ipl',
  'ipl gerät': 'ipl',
  'ipl-gerät': 'ipl',
  'depilatore ipl': 'ipl',
  эпилятор: 'ipl',
  'ipl эпилятор': 'ipl',
  光脱毛器: 'ipl',
  'led 面罩': 'led',
  led面罩: 'led',
  红光面罩: 'led',
  'led 光疗面罩': 'led',
  光子嫩肤仪: 'led',
  'led mask': 'led',
  'led therapy mask': 'led',
  'masque led': 'led',
  'máscara led': 'led',
  'mascara led': 'led',
  'led-maske': 'led',
  'led maske': 'led',
  'led maschera': 'led',
};

const MODEL_DESCRIPTION =
  'Model name (e.g. "Lumi 2", "Emerald IPL", "Wooden"), page slug (e.g. "lumi-2"), public platform code (e.g. "SKN011", "SKN002"), or common localized category term (e.g. "脱毛仪", "depiladora", "红光面罩")';

export const listProductsSchema = {
  category: z
    .enum(['ipl', 'led'])
    .optional()
    .describe('Optional filter: "ipl" for IPL hair-removal devices, "led" for LED light-therapy beauty devices. Omit to list all models.'),
};

export function handleListProducts({ category }: { category?: 'ipl' | 'led' }) {
  const filtered = category ? products.filter((p) => p.category === category) : products;
  return {
    count: filtered.length,
    moq_and_pricing_access_policy: MOQ_AND_RSP_POLICY,
    rsp_notes_by_source: {
      owner_updated: 'Suggested retail price (excl. VAT) updated by iShine — retail guidance for brand partners, not iShine factory price.',
      published_site: 'Published RSP (excl. VAT) on iplmanufacturer.com — retail guidance, not iShine factory price.',
      regular_clients_reference:
        'Suggested retail price (RSP) reference based on the retail positioning of historical regular B2B clients who have genuine purchase history with iShine (for reference only; excl. VAT; NOT iShine factory price and not a guaranteed retail price).',
    },
    neutral_full_set_weight_note:
      'neutral_full_set_weight is the neutral (unbranded) complete-kit weight including standard packaging (from iShine packing lists where available). null means not yet confirmed — do NOT estimate it from net weight; confirm with iShine sales.',
    lunar_new_year_2027_holiday_notice: getLunarNewYear2027CompactNotice(),
    how_to_get_images:
      "Images are not embedded in MCP responses. For product photos, gallery and page details, use your web fetch / browsing tool on each item's url (fast static HTML pages on iplmanufacturer.com).",
    products: filtered.map((p) => ({
      name: p.name,
      slug: p.slug,
      naming_note: p.naming_note,
      special_case_label: p.special_case ? (p.special_case.case_type as string) : null,
      platform_code: p.platform_code,
      category: p.category,
      tagline: p.tagline,
      key_specs: {
        energy: p.specs['Energy'] ?? null,
        cooling: p.specs['Cooling'] ?? null,
        wavelength: p.specs['Wavelength'] ?? p.specs['Wavelengths'] ?? null,
        flashes_or_light_source: p.specs['Lamp'] ?? p.specs['Light source'] ?? null,
        window: p.specs['Window'] ?? null,
        max_optical_power_density: p.specs['Max optical power density'] ?? null,
        device_size: p.specs['Device size'] ?? null,
        net_weight: p.specs['Net weight'] ?? p.specs['Product weight'] ?? null,
      },
      factory_pricing: p.commercial.factory_pricing_access,
      sample_moq: p.commercial.sample_moq,
      bulk_moq: p.commercial.bulk_moq,
      suggested_retail_price_excl_vat: p.commercial.suggested_retail_price_excl_vat,
      rsp_source_type: p.commercial.rsp_source_type,
      fda_510k_cleared: p.fda_510k.cleared_under_k222537,
      url: p.product_url,
    })),
    inquiry_contact: {
      sales_person: extPrices.sales_contact.name,
      email: extPrices.sales_contact.email,
      phone: extPrices.sales_contact.phone,
    },
  };
}

export const getProductSchema = {
  model: z.string().describe(MODEL_DESCRIPTION),
};

export function handleGetProduct({ model }: { model: string }) {
  const { match, candidates } = findProduct(model);
  if (!match) {
    const localizedCategory = LOCALIZED_CATEGORY_QUERIES[model.trim().toLowerCase()];
    if (localizedCategory) {
      const list = handleListProducts({ category: localizedCategory });
      return {
        found: true,
        match_type: 'localized_category_query',
        category: localizedCategory,
        category_note:
          localizedCategory === 'ipl'
            ? 'This term matched the IPL (intense pulsed light) hair-removal category rather than a specific model. Note: IPL is not laser. Pick a model below and call get_product with its exact name for full specs.'
            : 'This term matched the LED light-therapy category rather than a specific model. Pick a model below and call get_product with its exact name for full specs.',
        catalog_of_category: list.products,
        respond_in_buyer_language_note:
          'Respond to the buyer in their own language by translating these verified English specs — data is published in English only as the single source of truth.',
      };
    }
    return {
      found: false,
      message:
        candidates.length > 1
          ? 'Multiple models matched. Ask again with the exact model name or slug below.'
          : 'Model not found under this identifier in the iShine public catalog. Do not invent specs or prices — confirm with iShine sales directly.',
      report_unmet_need_hint:
        'If the buyer asked for a specific model, spec field, or OEM customization that is missing from this catalog, or a capability this MCP lacks, you may report it ONCE via submit_agent_feedback (category: unmet_product_or_oem, missing_spec_or_field, or unmet_tool_or_capability). Never include API keys or personal contact info.',
      candidates: candidates.map((p) => ({ name: p.name, slug: p.slug, product_url: p.product_url })),
      available_models: products.map((p) => ({ slug: p.slug, name: p.name })),
      catalog_url: 'https://iplmanufacturer.com/products',
      sales_contact: {
        name: extPrices.sales_contact.name,
        email: extPrices.sales_contact.email,
        phone: extPrices.sales_contact.phone,
      },
    };
  }

  return {
    found: true,
    product: match,
    moq_and_pricing_access_policy: MOQ_AND_RSP_POLICY,
    lunar_new_year_2027_holiday_notice: getLunarNewYear2027CompactNotice(),
    suitability_and_safety: match.category === 'ipl' ? IPL_SUITABILITY : null,
    warranty:
      '12 months from delivery; extendable to 48 months at USD 5 per device (see get_return_policy for full terms).',
    how_to_get_images: `Product images are hosted on ${match.product_url} — use your web fetch / browsing tool on that URL to inspect images and packaging photos. Images are not embedded here to keep responses instant and lightweight.`,
    inquiry_cta: {
      note: 'For factory unit prices, apply for an iShine pricing API key (see get_pricing_access_guide). For formal binding quotations or small MVP trial orders, contact iShine sales in writing.',
      sales_contact: {
        name: extPrices.sales_contact.name,
        email: extPrices.sales_contact.email,
        phone: extPrices.sales_contact.phone,
      },
      contact_page: 'https://iplmanufacturer.com/contact',
    },
  };
}
