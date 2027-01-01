import { z } from 'zod';
import type { LeadRepository } from '../leads/types';
import type { Mailer } from '../leads/mailer';
import { submitApplicationSchema, submitPricingApplication, checkApplicationStatus } from '../leads/service';

export interface LeadToolContext {
  repo: LeadRepository;
  mailer: Mailer;
  baseUrl: string;
  ip?: string;
  pricingAuthorized?: boolean;
  pricingClientLabel?: string | null;
}

export const submitPricingApplicationToolSchema = submitApplicationSchema;

export const checkApplicationStatusToolSchema = {
  application_id: z.string().trim().min(5).max(40).describe('Application ID returned by submit_pricing_application (e.g. "app_1a2b3c4d5e6f").'),
  claim_token: z
    .string()
    .trim()
    .min(10)
    .max(80)
    .describe('Secret claim_token returned once by submit_pricing_application. Required to view status or retrieve the approved pricing key.'),
};

export async function handleSubmitPricingApplication(args: unknown, ctx: LeadToolContext) {
  try {
    return await submitPricingApplication(ctx.repo, ctx.mailer, args, {
      ip: ctx.ip || 'unknown',
      baseUrl: ctx.baseUrl,
    });
  } catch (e: any) {
    console.error('submit_pricing_application error:', e?.message || e);
    return {
      submitted: false,
      error_code: 'TEMPORARY_STORAGE_ERROR',
      message: 'Could not save the application right now due to a temporary storage error. Please try again in a few minutes or email maurice@ishineco.com directly with the buyer details.',
      fallback_contact: { email: 'maurice@ishineco.com', service_email: 'service@ishineco.com', whatsapp: '+86 150 1289 1148' },
    };
  }
}

export async function handleCheckApplicationStatus(args: { application_id: string; claim_token: string }, ctx: LeadToolContext) {
  try {
    return await checkApplicationStatus(ctx.repo, args, ctx.baseUrl);
  } catch (e: any) {
    console.error('check_application_status error:', e?.message || e);
    return {
      status: 'temporary_error',
      message: 'Could not check application status right now due to a temporary storage error. Please try again later; do not tight-poll.',
      suggested_retry_after_seconds: 300,
    };
  }
}
