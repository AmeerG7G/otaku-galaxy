import type { RequestHandler } from 'express';
import type { CampaignAction } from '../domain/campaignPricing.js';
import { discountCampaignsService } from '../services/discountCampaignsService.js';
import { created, ok } from '../utils/response.js';
import { parse } from '../utils/zod.js';
import {
  createDiscountCampaignSchema,
  discountCampaignIdSchema,
  previewDiscountCampaignSchema,
  updateDiscountCampaignSchema,
} from '../validators/discountCampaigns.js';

/** «العروض والخصومات» (102) — مسارات `/admin/discount-campaigns`. */
export const discountCampaignsController = {
  list: (async (_req, res) => ok(res, { items: await discountCampaignsService.list() })) as RequestHandler,

  get: (async (req, res) => {
    const { id } = parse(discountCampaignIdSchema, req.params);
    return ok(res, await discountCampaignsService.get(id));
  }) as RequestHandler,

  create: (async (req, res) => {
    const input = parse(createDiscountCampaignSchema, req.body);
    return created(res, await discountCampaignsService.create(input, req.auth!.id), 'أُنشئت الحملة');
  }) as RequestHandler,

  update: (async (req, res) => {
    const { id } = parse(discountCampaignIdSchema, req.params);
    const input = parse(updateDiscountCampaignSchema, req.body);
    return ok(res, await discountCampaignsService.update(id, input, req.auth!.id), 'حُدّثت الحملة');
  }) as RequestHandler,

  /** فعلٌ واحد لكل مسار — لا اسم فعلٍ من العميل. */
  transition: (action: CampaignAction): RequestHandler =>
    (async (req, res) => {
      const { id } = parse(discountCampaignIdSchema, req.params);
      const messages = { publish: 'نُشرت الحملة', pause: 'أُوقفت الحملة', resume: 'استُؤنفت الحملة', end: 'أُنهيت الحملة' };
      return ok(res, await discountCampaignsService.transition(id, action, req.auth!.id), messages[action]);
    }) as RequestHandler,

  preview: (async (req, res) => {
    const input = parse(previewDiscountCampaignSchema, req.body);
    return ok(res, await discountCampaignsService.preview(input));
  }) as RequestHandler,
};
