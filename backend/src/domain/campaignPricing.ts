/**
 * حملات الخصم «العروض والخصومات» (هجرة 102) — القواعد الخالصة.
 *
 * [CRITICAL] **أيّ** حملةٍ تخفّض منتجاً الآن يقرّره محلِّلٌ واحد في القاعدة
 * (`product_campaign_offer`)، وكل قراءة لسعر الزبون تمرّ به. هذا الملف لا
 * يختار حملة: يحسب ما يُعرض من نتيجة المحلِّل، ويشرح للوحة لماذا لا ينال
 * منتجٌ خصم حملة (المعاينة) بالقواعد نفسها حرفياً.
 *
 * قرار المالك (2026-12-02):
 *   • مبلغ ثابت يُطرح من سعر كل منتج على حدة؛ لا تراكم.
 *   • لا خصم حملة لمنتجٍ بسعرٍ سابق يدوي (`previous_price`) ولا بسعر قطعتين.
 *   • مبلغٌ ≥ سعر المنتج ⇒ لا خصم لذلك المنتج (لا مجاني ولا سالب).
 *   • التداخل: الأكبر مبلغاً، ثم الأسبق بدءاً، ثم الأسبق إنشاءً، ثم المعرّف.
 */

/** ما يعيده المحلِّل لمنتجٍ تخفّضه حملة الآن. */
export interface CampaignOffer {
  campaignId: string;
  amount: number;
  /** `null` = بلا انتهاء. */
  endsAt: string | null;
}

/**
 * نسبة الخصم المعروضة — معلومةٌ لا مصدر: الحملة مبلغٌ ثابت، والنسبة تختلف من
 * منتجٍ لآخر. التقريب لأقرب عددٍ صحيح، كنسبة السعر السابق (`discountPercent`
 * في `mapProduct`، والدالة `product_discount_percent` في 016) — قاعدةٌ واحدة.
 */
export function campaignPercent(amount: number, originalPrice: number): number | null {
  if (!(originalPrice > 0) || !(amount > 0) || amount >= originalPrice) return null;
  return Math.round((amount / originalPrice) * 100);
}

/** لماذا لا ينال منتجٌ مشمول خصمَ حملة — للمعاينة في اللوحة. */
export type CampaignSkipReason =
  | 'excluded'
  | 'unpriced'
  | 'manual_offer'
  | 'pair_offer'
  | 'amount_not_below_price'
  | 'inactive';

/**
 * أهلية منتجٍ **داخل نطاق** حملةٍ لمبلغها — المرآة المقروءة لشروط
 * `product_campaign_offer` غير الزمنية. `null` = مؤهَّل.
 *
 * `inactive` لا يمنع الخصم في القاعدة (منتجٌ موقوف لا يُشترى أصلاً)، لكنه يُبيَّن
 * في المعاينة كي لا يُحسب ضمن ما ستخفّضه الحملة فعلاً.
 */
export function campaignSkipReason(
  product: {
    price: number | null;
    previousPrice: number | null;
    pairPrice: number | null;
    isActive: boolean;
    excluded: boolean;
  },
  amount: number,
): CampaignSkipReason | null {
  if (product.excluded) return 'excluded';
  if (product.price === null) return 'unpriced';
  if (product.previousPrice !== null) return 'manual_offer';
  if (product.pairPrice !== null) return 'pair_offer';
  if (amount >= product.price) return 'amount_not_below_price';
  if (!product.isActive) return 'inactive';
  return null;
}

/** حالة الحملة المعروضة: المخزَّنة + الوقت. */
export type CampaignStatus = 'draft' | 'scheduled' | 'active' | 'paused' | 'expired' | 'ended';

export type CampaignState = 'draft' | 'published' | 'paused' | 'ended';

/**
 * الحالة المعروضة من الحالة المخزَّنة والوقت. الحدّان كالمحلِّل حرفياً:
 * تبدأ عند `startsAt` تماماً، وتنتهي عند `endsAt` تماماً.
 */
export function campaignStatus(
  campaign: { state: CampaignState; startsAt: Date; endsAt: Date | null },
  now: Date,
): CampaignStatus {
  switch (campaign.state) {
    case 'draft':
      return 'draft';
    case 'paused':
      return 'paused';
    case 'ended':
      return 'ended';
    case 'published':
      if (now.getTime() < campaign.startsAt.getTime()) return 'scheduled';
      if (campaign.endsAt !== null && now.getTime() >= campaign.endsAt.getTime()) return 'expired';
      return 'active';
  }
}

export type CampaignAction = 'publish' | 'pause' | 'resume' | 'end';

/**
 * الانتقالات المسموحة — على الحالة **المخزَّنة**:
 *   draft → published (نشر) | ended
 *   published → paused | ended
 *   paused → published (استئناف) | ended
 *   ended → لا شيء (نهائية)
 * حملةٌ منتهية بالوقت (`published` بعد `endsAt`) تُنهى يدوياً أو تُمدَّد بالتعديل.
 */
export function nextCampaignState(state: CampaignState, action: CampaignAction): CampaignState | null {
  if (state === 'ended') return null;
  switch (action) {
    case 'publish':
      return state === 'draft' ? 'published' : null;
    case 'pause':
      return state === 'published' ? 'paused' : null;
    case 'resume':
      return state === 'paused' ? 'published' : null;
    case 'end':
      return 'ended';
  }
}
