import { z } from 'zod';
import certifications from '../data/certifications.json';
import { findProduct } from './products';

export const getCertificationsSchema = {
  model: z
    .string()
    .optional()
    .describe(
      'Optional model name, slug or platform code (e.g. "Euno", "lumi", "SKN004") to check specifically whether THIS model is covered by FDA 510(k) K222537. Omit for the full company certification overview.',
    ),
};

export function handleGetCertifications({ model }: { model?: string }) {
  let model_check: Record<string, unknown> | undefined;

  if (model) {
    const { match, candidates } = findProduct(model);
    if (match) {
      model_check = {
        query: model,
        found: true,
        product_name: match.name,
        platform_code: match.platform_code,
        category: match.category,
        fda_510k: match.fda_510k,
        product_url: match.product_url,
      };
    } else {
      model_check = {
        found: false,
        fda_510k: {
          cleared_under_k222537: false,
          note:
            'Cannot verify this identifier as covered by FDA 510(k) K222537 — do not claim K222537 clearance for it. Other market-access certifications (FDA/CE/RoHS/SFDA/MDR/PSE etc.) are open to discuss per project; see open_to_discuss_compliance.',
          verify_url: certifications.fda_510k_clearance.verify_url,
        },
        candidates_if_ambiguous: candidates.map((p) => ({
          name: p.name,
          slug: p.slug,
          platform_code: p.platform_code,
        })),
      };
    }
  }

  return {
    ...(model_check ? { model_check } : {}),
    ...certifications,
    note_for_images_and_documents:
      'Certificate scans/PDFs are not embedded. Buyers can verify public registry records via the official database URLs above, or request document packs (CE DoC, FDA letter, test reports) by emailing service@ishineco.com.',
  };
}
