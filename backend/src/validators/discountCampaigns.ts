import { z } from 'zod';

/**
 * مُدخلات «العروض والخصومات» (102).
 *
 * [SECURITY] كل مخطّطٍ `strict`: مفتاحٌ مجهول (حالةٌ، منشئ، تاريخ إنشاء…) يُرفض
 * بـ400 ولا يُتجاهل بصمت — الحالة تتغيّر بمسارات الأفعال وحدها.
 */

/** سقف كل قائمة نطاق — يمنع جسماً ضخماً يُغرق الاستعلام. */
export const MAX_CAMPAIGN_TARGETS = 500;

const uuidList = z
  .array(z.string().uuid('معرّف غير صالح'))
  .max(MAX_CAMPAIGN_TARGETS, `الحدّ ${MAX_CAMPAIGN_TARGETS} عنصراً`)
  .transform((ids) => [...new Set(ids)]);

const instant = z.string().datetime({ offset: true, message: 'تاريخ ووقت غير صالحين' });

const scopeFields = {
  categoryIds: uuidList.default([]),
  subcategoryIds: uuidList.default([]),
  productIds: uuidList.default([]),
  excludedProductIds: uuidList.default([]),
};

const amount = z
  .number({ error: 'مبلغ الخصم رقمٌ بالدينار' })
  .int('مبلغ الخصم بالدينار الصحيح')
  .positive('مبلغ الخصم يجب أن يكون أكبر من صفر')
  .max(100_000_000, 'مبلغ الخصم كبير جداً');

const name = z.string().trim().min(1, 'اسم الحملة مطلوب').max(120, 'اسم الحملة طويل');

/** فحوص لا يقدر عليها حقلٌ وحده: النطاق والنافذة. */
function checkShape(
  value: {
    startsAt?: string;
    endsAt?: string | null;
    categoryIds?: string[];
    subcategoryIds?: string[];
    productIds?: string[];
    excludedProductIds?: string[];
  },
  ctx: z.RefinementCtx,
  requireScope: boolean,
) {
  if (value.startsAt && value.endsAt && Date.parse(value.endsAt) <= Date.parse(value.startsAt)) {
    ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'الانتهاء يجب أن يكون بعد البدء' });
  }
  if (requireScope) {
    const included =
      (value.categoryIds?.length ?? 0) + (value.subcategoryIds?.length ?? 0) + (value.productIds?.length ?? 0);
    if (included === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['productIds'],
        message: 'اختر قسماً أو قسماً فرعياً أو منتجاً واحداً على الأقل',
      });
    }
  }
  // منتجٌ مشمول ومستثنى معاً نطاقٌ غامض — يُرفض بدل أن يُحسم بصمت.
  const excluded = new Set(value.excludedProductIds ?? []);
  const both = (value.productIds ?? []).filter((id) => excluded.has(id));
  if (both.length > 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['excludedProductIds'],
      message: 'منتجٌ لا يكون مشمولاً ومستثنى في الحملة نفسها',
    });
  }
}

export const createDiscountCampaignSchema = z
  .object({
    name,
    amount,
    startsAt: instant,
    endsAt: instant.nullable().default(null),
    ...scopeFields,
    /** `true` = تُنشر فور الحفظ؛ وإلا مسودّة. */
    publish: z.boolean().default(false),
  })
  .strict()
  .superRefine((value, ctx) => checkShape(value, ctx, true));

export const updateDiscountCampaignSchema = z
  .object({
    name: name.optional(),
    amount: amount.optional(),
    startsAt: instant.optional(),
    endsAt: instant.nullable().optional(),
    categoryIds: uuidList.optional(),
    subcategoryIds: uuidList.optional(),
    productIds: uuidList.optional(),
    excludedProductIds: uuidList.optional(),
  })
  .strict()
  .superRefine((value, ctx) => checkShape(value, ctx, false))
  .refine((value) => Object.keys(value).length > 0, 'لا تغيير');

export const previewDiscountCampaignSchema = z
  .object({
    amount,
    startsAt: instant,
    endsAt: instant.nullable().default(null),
    ...scopeFields,
    /** الحملة قيد التعديل — تُستثنى من «الحملات المتداخلة» معها. */
    campaignId: z.string().uuid('معرّف غير صالح').nullable().default(null),
  })
  .strict()
  .superRefine((value, ctx) => checkShape(value, ctx, false));

export const discountCampaignIdSchema = z.object({ id: z.string().uuid('معرّف غير صالح') });

export type CreateDiscountCampaignInput = z.infer<typeof createDiscountCampaignSchema>;
export type UpdateDiscountCampaignInput = z.infer<typeof updateDiscountCampaignSchema>;
export type PreviewDiscountCampaignInput = z.infer<typeof previewDiscountCampaignSchema>;
