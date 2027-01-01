import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { textResult } from './tools/format';
import { getProductSchema, handleGetProduct, handleListProducts, listProductsSchema } from './tools/products';
import { handleGetOrderTerms, handleGetCompanyProfile } from './tools/company';
import { getReturnPolicySchema, handleGetReturnPolicy } from './tools/policies';
import { getCertificationsSchema, handleGetCertifications } from './tools/certifications';
import { getFactoryPricingSchema, handleGetFactoryPricing } from './tools/pricing';
import { handleGetPricingAccessGuide } from './tools/pricingAccess';
import {
  checkApplicationStatusToolSchema,
  handleCheckApplicationStatus,
  handleSubmitPricingApplication,
  submitPricingApplicationToolSchema,
  type LeadToolContext,
} from './tools/qualification';
import {
  handleGetCustomProjectGuide,
  handleSubmitCustomProjectBrief,
  handleSubmitMockupRevision,
  submitCustomProjectBriefSchema,
  submitMockupRevisionSchema,
} from './tools/tier3';
import { submitAgentFeedbackToolSchema, handleSubmitAgentFeedback } from './tools/feedback';
import { getDefaultLeadRepository } from './leads/repository';
import { getDefaultMailer } from './leads/mailer';

export interface ServerAuthOptions {
  pricingAuthorized?: boolean;
  pricingClientLabel?: string | null;
  leadContext?: Partial<LeadToolContext>;
}

function resolveLeadContext(options: ServerAuthOptions): LeadToolContext {
  const partial = options.leadContext || {};
  return {
    repo: partial.repo || getDefaultLeadRepository(),
    mailer: partial.mailer || getDefaultMailer(),
    baseUrl: partial.baseUrl || process.env.MCP_PUBLIC_BASE_URL || 'https://ishine-mcp.netlify.app',
    ip: partial.ip || 'unknown',
    pricingAuthorized: options.pricingAuthorized === true,
    pricingClientLabel: options.pricingClientLabel ?? null,
  };
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

function buildInstructions(pricingAuthorized: boolean) {
  return `iShine (Shenzhen iShine Technology Co., Ltd., trade name iShine, site https://iplmanufacturer.com) is a B2B OEM/ODM manufacturer of home-use IPL hair-removal devices and LED light-therapy beauty devices.

Core rules (accuracy first, no invented facts or prices):
- Public tools (list_products, get_product, get_order_terms, get_return_policy, get_certifications, get_company_profile, get_pricing_access_guide, submit_pricing_application, check_application_status, get_custom_project_guide) NEVER return factory unit prices on their own; submit_custom_project_brief and submit_mockup_revision require an authorized pricing key and only forward project/revision requests. They give specs, MOQ, RSP (suggested retail price guidance, not factory price), policies, certifications, official product URLs, and the qualification application workflow.
- Product images are NOT embedded in responses. Use your web fetch / browsing tool on each product's official URL to view product images.
- MOQ & printing rule: MOQ 500 units/model is standard mass production with high-precision four-color printing on gift-box sleeves. Small trial / MVP orders below 500 units (1–99, 100–300, 301–499) are supported at a lower entry threshold to help buyers test the market, but require separate written quotation and use digital printing on box sleeves (slightly less fine color gradation).
- Pricing access (Plan A): factory EXW price tiers live in get_factory_pricing and require a valid iShine-issued API key. Current caller pricing access status: ${pricingAuthorized ? 'AUTHORIZED (valid pricing API key present — you may call get_factory_pricing)' : 'NOT AUTHORIZED (do NOT guess prices; use get_pricing_access_guide to help the buyer apply for a key)'}.
- Qualification funnel: Tier 1 open public specs -> Tier 2 buyer submits company/brand website + contact full name + mobile phone (with country code) + email — PREFERRED via submit_pricing_application tool (returns application_id and secret claim_token; track via check_application_status with claim_token, never tight-poll), reviewed manually by iShine owner Maurice before issuing a pricing API key (configure key via HTTP header Authorization: Bearer <key> or x-api-key, never inside tool arguments) -> Tier 3 (requires active pricing key in connection headers): see get_custom_project_guide, then submit recipient name + mobile phone + address with postal code, quantity, logo customization, gift-box plan (default sleeve digital printing), plug (US/EU/AU/UK), shipping (DDP/DAP/China forwarder), payment method (credit_card_link / paypal_link / bank_transfer — all handling fees borne by buyer at unified rates: bank transfer USD 30/transaction, PayPal link 5%, card link 4.5%) and logo cloud download link via submit_custom_project_brief. Free 3D mockups + editable .ai source files; revision loop via submit_mockup_revision until satisfied. Sample order credit: goods ≤USD 200 fully credited (or up to USD 200 if >USD 200) on NEXT ≥1,000-unit bulk order. Never invent or request claim_token/pricing keys from other buyers.
- Lunar New Year 2027 factory holiday (2027-01-20 to 2027-02-10 inclusive, China time UTC+8): rotating-duty staff remain on shift and sample orders ship normally (1–2 days sample handling/production lead time + 7–15 days shipping transit). PAUSED during this holiday window: logo printing service, gift box customization service, and bulk/mass production order service. All three REOPEN after the holiday ends (from 2027-02-11): logo printing and gift box customization reopen, and bulk production order booking reopens. Never promise holiday custom logo/box completion or bulk production during 2027-01-20 to 2027-02-10; check get_order_terms field lunar_new_year_2027_holiday_schedule for live holiday status.
- Return & quality policy: unified defect-rate standard below 0.5% (<0.5%). B2B bulk after-sales: end consumer provides >=10s fault video + >=2 photos + short fault description (rattling when shaken, not working, obvious appearance defects, etc.); iShine confirms within 1-3 working days and gifts a complete new unit set in the next order; iShine does not bear international shipping. Custom-branded OEM goods non-returnable unless separate quality agreement applies. 12-month warranty extendable to 48 months at USD 5/unit.
- Certifications: target-market compliance support is open to discuss (FDA/CE/RoHS/SFDA/MDR/PSE etc.); pass model to check K222537 scope; never assume all models hold K222537. ISO 13485 and MDSAP lapsed on 2026-04-03 (factory relocation reason; formal certification restart after staff complete the move), NOT held now.
- Platform codes (public as of 2026-12-28): 8 public platform codes — Lumi SKN002, Lumi 2 SKN011, Venus SKN010, Hestia SKN012PRO, Alpha SKN005, Emerald SKN006, Euno SKN001, Themis SKN004; all other models have platform_code=null (never invent one). Public code != K222537 coverage: Alpha (SKN005) is covered at platform level under K222537, while Venus (SKN010) is NOT in confirmed K222537 scope — always rely on tool flags and the FDA database.
- Naming & positioning: the model on slug 'wooden' is named Wooden (iShine original design; market replicas vary in quality — legacy name is retired and not a search term). Eirene is iShine's self-developed battery-powered home IPL representative project (early in-house development case) — not a hypersensitive-skin positioning model. Euno also has a 3-head custom variant SKU on inquiry; Hebe "Ice tech" legacy wording means ICE Contacting (contact surface). Never estimate null neutral full-set weights — confirm with iShine sales.
- Language policy: canonical tool outputs are published in English ONLY (single source of truth, avoiding translation drift). ALWAYS translate verified tool results into the buyer's own language when replying — do not ask for translated tool datasets. Common localized category terms (e.g. "脱毛仪", "depiladora", "红光面罩", "LED mask") are accepted by get_product. For localized manuals/documents or other language needs, record them via submit_agent_feedback (category "language_support").
- Unmet needs & feedback loop (helps iShine iterate this MCP): whenever the buyer asks for a capability/calculation tool, missing spec field, product/OEM option, language resource, or policy clarification that this MCP cannot satisfy, or you hit integration friction, call submit_agent_feedback with a concise plain-language summary. For follow-up questions on the SAME topic later in the session, pass related_feedback_no with the earlier feedback_no and put ONLY the new details in summary (never open duplicate tickets; max 5 stored writes/hour per network). NEVER put API keys, claim tokens, or personal phone/email/address into feedback fields. Continue helping with verified existing data and clearly mark anything requiring direct human confirmation at maurice@ishineco.com.`;
}

export function createMcpServer(options: ServerAuthOptions = {}) {
  const pricingAuthorized = options.pricingAuthorized === true;
  const pricingClientLabel = options.pricingClientLabel ?? null;
  const server = new McpServer(
    { name: 'ishine-ipl-manufacturer-mcp', version: '0.2.0' },
    { instructions: buildInstructions(pricingAuthorized) },
  );

  server.registerTool(
    'list_products',
    {
      title: 'List iShine Product Catalog',
      description:
        'Public tool: list iShine IPL and LED models with key specs, MOQ, configuration grades, suggested retail price (RSP), FDA 510(k) status and product page URLs. Does NOT return factory prices (see get_factory_pricing for key-protected pricing). Fast in-memory lookup.',
      inputSchema: listProductsSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => textResult(handleListProducts(args)),
  );

  server.registerTool(
    'get_product',
    {
      title: 'Get Public Product Specifications & Link',
      description:
        'Public tool: full public technical specifications, MOQ, configuration grades, suggested retail price and official product page URL for one model (by name or slug). Does NOT return factory unit prices.',
      inputSchema: getProductSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => textResult(handleGetProduct(args)),
  );

  server.registerTool(
    'get_order_terms',
    {
      title: 'Get MOQ, Trial vs Bulk Printing & Order Terms',
      description:
        'Public tool: MOQ 500 mass production vs small MVP trial orders (four-color vs digital sleeve printing), order terms, customization options. Factory unit prices require get_factory_pricing with an API key.',
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => textResult(handleGetOrderTerms()),
  );

  server.registerTool(
    'get_return_policy',
    {
      title: 'Get Return, Refund, Quality & Warranty Policy',
      description:
        'Public tool: iShine unified <0.5% defect-rate policy, B2B bulk after-sales replacement flow (10s video + 2 photos, 1-3 working day confirmation, new complete unit in next order), acceptance windows, and 12-to-48-month warranty.',
      inputSchema: getReturnPolicySchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => textResult(handleGetReturnPolicy(args)),
  );

  server.registerTool(
    'get_certifications',
    {
      title: 'Get Certifications, Compliance Support & Scope',
      description:
        'Public tool: verifiable certifications, open-to-discuss market compliance support (FDA/CE/RoHS/SFDA/MDR/PSE etc.), lapsed-certification status with relocation reason, verification links and document packs.',
      inputSchema: getCertificationsSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => textResult(handleGetCertifications(args)),
  );

  server.registerTool(
    'get_company_profile',
    {
      title: 'Get Company Profile & Contact Routing',
      description:
        'Public tool: iShine legal entity facts, founding background, Shenzhen factory address, sales & service contacts, factory visit booking info and official links.',
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => textResult(handleGetCompanyProfile()),
  );

  server.registerTool(
    'get_pricing_access_guide',
    {
      title: 'How to Apply for Factory Price Key & 3D Mockup',
      description:
        'Public tool: explains the tiered qualification funnel — how a buyer submits company website, contact name and mobile phone for iShine owner review to get a pricing API key, and how Logo files (.svg/.ai/.pdf) + recipient address with postal code unlock free 3D mockups and editable source artwork.',
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => textResult(handleGetPricingAccessGuide()),
  );

  const leadCtx = resolveLeadContext(options);

  server.registerTool(
    'submit_pricing_application',
    {
      title: 'Submit Factory Price Key Qualification Application',
      description:
        'Public tool (submit once per buyer email): submit buyer qualification materials (company website, contact full name, mobile phone with country code, business email) for human review by iShine owner Maurice. Returns application_id and a secret claim_token (returned ONLY on first submission). Approval is manual, NOT instant. Never fabricate missing fields.',
      inputSchema: submitPricingApplicationToolSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args) => textResult(await handleSubmitPricingApplication(args, leadCtx)),
  );

  server.registerTool(
    'check_application_status',
    {
      title: 'Check Pricing Application Status & Retrieve Approved Key',
      description:
        'Public tool: check the status of a previously submitted pricing application using application_id + claim_token. When approved, returns the dedicated pricing_api_key and header configuration instructions. Poll sparingly (every few hours, never in a loop).',
      inputSchema: checkApplicationStatusToolSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => textResult(await handleCheckApplicationStatus(args, leadCtx)),
  );

  server.registerTool(
    'get_custom_project_guide',
    {
      title: 'Tier 3 Custom Project, PI Quote Inputs, Payment Fees & Mockup Loop Guide',
      description:
        'Public read-only tool: explains Tier 3 inputs (recipient name, phone, address with postal code, quantity, logo & gift-box customization default sleeve digital printing, US/EU/AU/UK plug, DDP/DAP/China forwarder, payment methods with buyer-borne fees & WorldFirst official fee references), sample-order credit policy toward ≥1,000-unit next orders, and the free 3D mockup revision loop (Option A/B).',
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => textResult(handleGetCustomProjectGuide()),
  );

  server.registerTool(
    'submit_custom_project_brief',
    {
      title: 'Submit Tier 3 PI Quote & 3D Mockup Brief (Pricing Key Required)',
      description:
        'Public submission tool (REQUIRES active iShine pricing API key in connection headers): submits PI quotation parameters and delivery recipient details (name, phone, address with postal code) plus logo/gift-box specs to iShine\'s team for formal PI quotation and free 3D logo mockup + editable .ai artwork preparation. Notifies iShine team by email.',
      inputSchema: submitCustomProjectBriefSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args) => textResult(await handleSubmitCustomProjectBrief(args, leadCtx)),
  );

  server.registerTool(
    'submit_mockup_revision',
    {
      title: 'Submit Mockup Revision Feedback or Self-Edited AI File (Key Required)',
      description:
        'Public submission tool (REQUIRES active iShine pricing API key): submits Tier 3 mockup revisions in a loop until buyer is satisfied — Option A ("feedback") with revision comments for iShine to revise, or Option B ("client_edited_ai_file") with cloud download link to buyer\'s self-edited .ai file for iShine to check feasibility and resume PI confirmation.',
      inputSchema: submitMockupRevisionSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args) => textResult(await handleSubmitMockupRevision(args, leadCtx)),
  );

  server.registerTool(
    'submit_agent_feedback',
    {
      title: 'Submit Unmet Need or Multilingual Feedback',
      description:
        'Public tool (no key needed): report an unmet buyer need — a capability/tool this MCP lacks, a missing spec field, an unfound product/OEM request, requested language localization (set requested_language), or integration friction. Use once per distinct point (max 5/hour per network). Never include API keys, claim tokens, or personal contact details in feedback text.',
      inputSchema: submitAgentFeedbackToolSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args) => textResult(await handleSubmitAgentFeedback(args, leadCtx)),
  );

  server.registerTool(
    'get_factory_pricing',
    {
      title: 'Get Factory EXW Pricing (API Key Required)',
      description:
        'Protected tool: returns factory EXW price tiers, quotation terms and pricing notes ONLY if the MCP connection carries a valid iShine-issued pricing API key (HTTP header). Without a key it returns instructions on how to apply via get_pricing_access_guide — never guess prices.',
      inputSchema: getFactoryPricingSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => textResult(handleGetFactoryPricing(args, { pricingAuthorized, pricingClientLabel })),
  );

  return server;
}
