import { z } from 'zod';
import authPricing from '../data/authorized-pricing.json';

export const getFactoryPricingSchema = {
  model: z
    .string()
    .optional()
    .describe('Optional model name or slug (e.g. "Lumi", "lumi-2", "Wooden"). Omit to retrieve EXW price tiers for all models.'),
};

export function handleGetFactoryPricing(
  { model }: { model?: string },
  authContext: { pricingAuthorized: boolean; pricingClientLabel: string | null },
) {
  if (!authContext.pricingAuthorized) {
    return {
      authorized: false,
      error_code: 'PRICING_ACCESS_KEY_REQUIRED',
      message:
        'Factory unit prices are protected. Access requires an API key issued by iShine after internal qualification review.',
      next_steps_for_ai: [
        'Do NOT guess or invent iShine factory prices.',
        'Call get_pricing_access_guide to get the exact qualification checklist for your buyer.',
        'Help the buyer collect: company/brand website, contact full name, mobile phone number (and email). Submit to iShine sales (maurice@ishineco.com) for owner review.',
        'Once iShine issues an API key, the buyer configures it in their AI client connection (header Authorization: Bearer <key> or x-api-key) and re-calls get_factory_pricing.',
      ],
      public_info_available_now: ['list_products (specs, MOQ, RSP, URLs)', 'get_product (full specs)', 'get_order_terms (MOQ & printing rules)'],
    };
  }

  const list = model ? authPricing.products.filter((p) => p.slug.toLowerCase() === model.toLowerCase() || p.name.toLowerCase() === model.toLowerCase()) : authPricing.products;
  if (model && list.length === 0) {
    // 支持模糊名称匹配（仅限受保护数据内部）
    const q = model.toLowerCase();
    const fuzzy = authPricing.products.filter((p) => p.name.toLowerCase().includes(q) || p.slug.toLowerCase().includes(q));
    if (fuzzy.length > 0) list.push(...fuzzy);
  }

  if (list.length === 0) {
    return {
      authorized: true,
      found: false,
      message: `No pricing row matched "${model}" in the authorized price sheet. Confirm model name or contact iShine sales for custom-item pricing.`,
      available_models: authPricing.products.map((p) => ({ name: p.name, slug: p.slug })),
    };
  }

  return {
    authorized: true,
    issued_to: authContext.pricingClientLabel || 'authorized-partner',
    confidentiality_notice:
      'Confidential B2B factory reference pricing issued by iShine. Do not redistribute publicly. Prices are EXW reference tiers subject to a formal written quotation.',
    sheet_date: authPricing.sheet_date,
    incoterm: authPricing.incoterm,
    currency: authPricing.currency,
    moq_and_printing: authPricing.moq_and_printing,
    trial_order_pricing_rule:
      'IMPORTANT: Standard bulk MOQ is 500 units/model. Tiers labelled "1-99" and "100-999" overlap small trial quantities below 500 units — for any order below 500 units the tier unit_price_usd is ONLY a reference anchor, NOT a guaranteed payable price: such orders require separate trial re-quotation by iShine (trial terms + digital gift-box sleeve printing). Only 500+ units per model qualify for standard bulk four-color sleeve printing pricing.',
    terms_and_conditions: authPricing.terms_and_conditions,
    note: '30-day validity applies from the date of issue of a formal written quotation; reference sheet figures should be reconfirmed with iShine for orders placed after the base sheet date.',
    no_numeric_price_note: list.every((p) => !p.exw_price_tiers_usd)
      ? 'This model is not listed with numeric prices on the 2026-12-23 price sheet — get_factory_pricing returns no numeric price for it even with a valid API key. Do not substitute another model\'s price or invent a number; request a formal project quotation from maurice@ishineco.com.'
      : undefined,
    items: list,
  };
}
