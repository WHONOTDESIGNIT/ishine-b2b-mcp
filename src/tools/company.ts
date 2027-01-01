import company from '../data/company.json';

export function handleGetCompanyProfile() {
  const { order_terms: _orderTerms, ...profile } = company;
  return {
    ...profile,
    for_full_site_details: 'Fetch llms_txt or sitemap URL with your web fetch tool for the complete company fact sheet and all page links.',
    inquiry_routing: {
      sales_contact: company.contact.sales_contact,
      service_email: company.contact.email,
      contact_form: company.contact.contact_page,
      whatsapp_or_phone: company.contact.phone_whatsapp_wechat,
      suggested_first_message_to_buyer:
        'Share your target model or market, expected quantity, and logo/packaging customization needs to receive an accurate factory quote.',
    },
  };
}

import { SAMPLE_ORDER_CREDIT_POLICY } from './tier3';
import { getLunarNewYear2027Notice } from './holiday';

export function handleGetOrderTerms() {
  return {
    order_terms: company.order_terms,
    sample_order_credit_policy: SAMPLE_ORDER_CREDIT_POLICY,
    lunar_new_year_2027_holiday_schedule: getLunarNewYear2027Notice(),
    tier3_custom_project_hint:
      'For custom Logo/gift-box PI quotation, payment fee rules and free 3D mockups, buyers with an active pricing API key can call get_custom_project_guide and submit_custom_project_brief directly via MCP.',
    pricing_access_note:
      'Factory unit prices are not returned in this public tool. Call get_pricing_access_guide to see how your buyer qualifies for a pricing API key, then get_factory_pricing once authorized.',
    how_to_start:
      'Formal factory quotations and final MOQ are confirmed in writing by iShine sales. Contact Maurice (sales@/direct): maurice@ishineco.com, phone/WhatsApp +86 150 1289 1148, or service@ishineco.com, or open https://iplmanufacturer.com/contact.',
  };
}
