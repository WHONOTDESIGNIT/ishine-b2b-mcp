import { z } from 'zod';
import policies from '../data/policies.json';

const SECTION_KEYS = [
  'b2b_bulk_after_sales',
  'window',
  'conditions',
  'process',
  'costs',
  'batch_return',
  'exchange',
  'spare_units',
  'not_eligible',
  'warranty',
  'refund',
] as const;

type SectionKey = (typeof SECTION_KEYS)[number];

export const getReturnPolicySchema = {
  topic: z
    .enum(['summary', 'all', ...SECTION_KEYS])
    .optional()
    .describe(
      'Optional topic filter: "b2b_bulk_after_sales" (bulk-order end-consumer video/photo claims, 1-3 working day confirmation, free new unit in next order), "window" (return/acceptance windows), "costs" (shipping responsibility), "batch_return", "warranty", "refund", "process", "exchange", "not_eligible", "conditions", "spare_units", "all", or omit for summary.',
    ),
};

export function handleGetReturnPolicy({ topic }: { topic?: string }) {
  const selected = topic ?? 'summary';
  const sections: Record<string, unknown> =
    selected === 'all'
      ? policies.sections
      : selected === 'summary'
        ? {
            b2b_bulk_after_sales: policies.sections.b2b_bulk_after_sales,
            warranty: policies.sections.warranty,
            not_eligible: policies.sections.not_eligible,
          }
        : { [selected]: policies.sections[selected as SectionKey] };

  return {
    last_updated: policies.last_updated,
    policy_url: policies.policy_url,
    policy_version_note:
      'This response is aligned with the official iShine website /return-policy page (Last Updated: December 2026) and iShine business-owner-confirmed B2B commercial terms. Signed contracts or separate written quality agreements prevail where applicable.',
    b2b_bulk_after_sales_flow: policies.b2b_bulk_after_sales,
    must_know: [
      'Production defect rate is controlled below 0.5% (<0.5%).',
      'Customised products with exclusive branding, packaging or design are NOT eligible for return unless covered under a separate quality agreement.',
      'Return window is 15 calendar days from delivery; bulk orders have acceptance periods of 25–35 calendar days (500+ units) and 45–60 calendar days (5,000+ units).',
      'Warranty is 12 months from delivery, extendable to 48 months at USD 5 per unit per device.',
    ],
    key_facts: selected === 'summary' || selected === 'all' ? policies.key_facts : undefined,
    data: sections,
    contact: policies.contact,
    disclaimers: policies.disclaimers,
  };
}
