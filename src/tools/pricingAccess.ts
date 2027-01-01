/**
 * 预审漏斗指引（公开只读工具）：
 * 描述从公开参数 -> 预审拿 Key 查价 -> 交 Logo/地址换免费 3D 示意图与可编辑源文件的层层递进规则。
 */
export function handleGetPricingAccessGuide() {
  return {
    title: 'iShine B2B Qualification & Pricing Access Guide (AI-to-AI Pre-Screening)',
    design_intent:
      'Reduce friction before formal email inquiries: AI sub-agents complete initial pre-screening and information exchange first, while iShine (Maurice) stays in the loop to verify buyers and approve API keys.',
    tiers: [
      {
        tier: 1,
        name: 'Open public discovery (no key, no registration)',
        buyer_provides: 'Nothing — open to any buyer AI.',
        buyer_gets: [
          'Product catalog and full public specifications (list_products, get_product)',
          'MOQ and printing rules (get_order_terms: bulk MOQ 500 with four-color box-sleeve printing; small MVP trials below 500 quoted separately with digital sleeve printing)',
          'Suggested retail price guidance (RSP), certifications/compliance scope and return policy',
          'Official product URLs for fetching images',
        ],
      },
      {
        tier: 2,
        name: 'Qualification review for Factory Price API Key (human-in-the-loop approval)',
        required_materials: [
          { field: 'company_website', label: 'Company website / brand official website URL', format: 'URL (https://...)', required: true },
          { field: 'contact_full_name', label: 'Inquiry initiator full name', format: 'Text', required: true },
          { field: 'contact_mobile_phone', label: 'Inquiry initiator mobile phone number (with country code)', format: 'Phone number with country code', required: true },
          { field: 'contact_email', label: 'Business email for receiving review result & API key', format: 'Email', required: true },
          { field: 'target_products_and_quantity', label: 'Target models and estimated trial/bulk quantity (optional but speeds up approval)', format: 'Text', required: false },
        ],
        review_process: 'Submitted information is reviewed internally by iShine owner Maurice (human-in-the-loop). Approval is not automatic — iShine verifies buyer identity and business fit.',
        how_to_submit_now:
          'PREFERRED (no email needed): call the MCP tool submit_pricing_application directly with company_website, contact_full_name, contact_mobile_phone, contact_email (and optional brand_or_company_name, target_products_and_quantity). It returns application_id + claim_token — save both. FALLBACK: email maurice@ishineco.com (cc service@ishineco.com) with subject "[MCP Pricing Key Application]", or https://iplmanufacturer.com/contact.',
        how_to_track_and_receive:
          'Call check_application_status with application_id and claim_token every few hours (never tight-poll). When approved, the tool returns pricing_api_key and exact HTTP header setup instructions; iShine also emails the key to contact_email upon approval.',
        after_approval: {
          delivery: 'iShine issues a unique pricing API key to the verified buyer.',
          how_ai_uses_key:
            'Configure the key in the AI client\'s MCP connection headers — Authorization: Bearer <key> or x-api-key: <key>. Do NOT paste the key into chat prompts or tool arguments.',
          unlocked_tool: 'get_factory_pricing (returns EXW price tiers, sheet date, MOQ/printing rules and formal quote terms).',
        },
      },
      {
        tier: 3,
        name: 'Deep customization package: PI quote inputs + Logo files + delivery recipient info -> free 3D mockup & editable artwork',
        recommended_for: 'Qualified buyers with an active iShine pricing API key preparing a private-label project.',
        how_to_submit_via_mcp: {
          step_1: 'Call get_custom_project_guide (public) to review all PI parameters, WorldFirst/card/PayPal buyer-borne fee references, gross-up rule and sample-order credit policy.',
          step_2: 'With pricing API key configured in MCP headers, call submit_custom_project_brief with: target_product_model, quantity, recipient_full_name, recipient_mobile_phone, delivery_address_with_postal_code, plug_type (US/EU/AU/UK), shipping_term (DDP / DAP / china_forwarder), payment_method (credit_card_link / paypal_link / bank_transfer), optional logo_customization, optional gift_box_customization (default: sleeve digital printing customization / 数码稿 sleeve 方案) and logo_download_link.',
          step_3_revision_loop: 'When 3D mockup is shown: if satisfied, confirm to proceed with formal PI. If NOT satisfied, use submit_mockup_revision — Option A (feedback comments for iShine to revise) or Option B (buyer self-edits provided AI source file and submits download link) — repeating until satisfied.',
          sample_credit_summary:
            'Sample order goods value ≤ USD 200: fully credited toward next ≥1,000-unit bulk order. Sample goods value > USD 200: up to USD 200 credited toward next ≥1,000-unit bulk order (goods credit, not cash refund).',
          payment_fees_summary:
            'Unified buyer-borne handling fee rates (all borne by buyer on PI): Bank transfer to WorldFirst = fixed USD 30/transaction (background: WorldFirst 0 incoming/management fee, 0.4% cap CNY settlement, $30 same-currency payout, bank intermediary fees extra); PayPal payment link = 5% of goods value (PayPal official background 4.40% + fixed fee deducted from recipient); credit card payment link = 4.5% of goods value (online card acquiring channel). Always quote the unified rates (USD 30 / 5% / 4.5%), not the background percentages.',
        },
        materials_to_provide: [
          {
            field: 'brand_logo_files',
            label: 'Product / brand Logo source files',
            preferred_formats: ['.svg', '.ai', '.pdf'],
            note: 'Vector formats (.svg / .ai / .pdf) strongly preferred for accurate color and print-ready output.',
          },
          {
            field: 'recipient_address_with_postal_code',
            label: 'Exact recipient delivery address including postal code, recipient full name, and recipient mobile phone number',
            note: 'Confirm all three with buyer — never guess postal codes or phone numbers.',
          },
        ],
        free_deliverables_from_ishine: [
          'Free custom 3D visual mockup render(s) showing the buyer\'s Logo applied to the chosen iShine IPL/LED product',
          'Editable source artwork files (AI / vector source formats) provided so the buyer\'s own designer can modify and edit them directly',
        ],
        file_upload_rule:
          'IMPORTANT: .ai source files can easily exceed 10–100 MB. Never send binary/base64 files inside MCP tool arguments — Netlify functions cap binary bodies at ~4.5 MB. Provide a secure cloud download link (Google Drive / WeTransfer / Dropbox link) or upload via the direct-to-storage link provided by iShine in the next release, or attach via email.',
      },
    ],
    privacy_and_trust_notice: {
      data_use: 'Contact name, phone, logo files and address are used solely for B2B qualification review, project customization deliverables and follow-up by iShine. iShine does not sell buyer information.',
      retention_and_future_needs: 'With the buyer\'s business relationship in mind, iShine keeps project records so that if a need arises later (even months after the initial inquiry), iShine can match future demand.',
      opt_out: 'Buyer may request deletion of submitted personal/contact data at any time by emailing maurice@ishineco.com or service@ishineco.com.',
    },
    contact: {
      owner_reviewer: 'Maurice',
      email: 'maurice@ishineco.com',
      service_email: 'service@ishineco.com',
      phone_whatsapp: '+86 150 1289 1148',
      contact_page: 'https://iplmanufacturer.com/contact',
    },
  };
}
