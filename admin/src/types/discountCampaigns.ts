/**
 * «العروض والخصومات» (102) — شكل الحملة كما يعيده الخادم.
 *
 * [CRITICAL] اللوحة لا تحسب سعر زبون ولا تختار حملة: المعاينة والفائز وسبب
 * التخطّي كلها من الخادم (`POST /admin/discount-campaigns/preview`) بالقواعد
 * نفسها التي يُسعَّر بها الطلب.
 */
export type CampaignState = 'draft' | 'published' | 'paused' | 'ended'
export type CampaignStatus = 'draft' | 'scheduled' | 'active' | 'paused' | 'expired' | 'ended'
export type CampaignAction = 'publish' | 'pause' | 'resume' | 'end'

export interface DiscountCampaign {
  id: string
  name: string
  /** مبلغ الخصم بالدينار يُطرح من كل منتجٍ مؤهَّل على حدة. */
  amount: number
  startsAt: string
  /** `null` = بلا انتهاء. */
  endsAt: string | null
  state: CampaignState
  status: CampaignStatus
  endedAt: string | null
  createdAt: string
  updatedAt: string
  createdByName: string | null
}

export interface DiscountCampaignListItem extends DiscountCampaign {
  targetCount: number
  excludedCount: number
}

export interface CampaignScope {
  categoryIds: string[]
  subcategoryIds: string[]
  productIds: string[]
  excludedProductIds: string[]
}

export interface DiscountCampaignDetail extends DiscountCampaign {
  scope: CampaignScope
  scopeNames: {
    categories: Array<{ id: string; name: string }>
    subcategories: Array<{ id: string; name: string; categoryName: string }>
    products: Array<{ id: string; name: string | null; price: number | null }>
    excludedProducts: Array<{ id: string; name: string | null; price: number | null }>
  }
  events: Array<{ action: string; at: string; actorName: string | null }>
}

export interface CampaignPayload extends CampaignScope {
  name: string
  amount: number
  startsAt: string
  endsAt: string | null
}

export type CampaignSkipReason =
  | 'excluded'
  | 'unpriced'
  | 'manual_offer'
  | 'pair_offer'
  | 'amount_not_below_price'
  | 'inactive'

export interface CampaignPreviewItem {
  productId: string
  name: string
  imageUrl: string | null
  categoryName: string | null
  subcategoryName: string | null
  isActive: boolean
  includedVia: 'product' | 'subcategory' | 'category' | null
  excluded: boolean
  originalPrice: number | null
  previousPrice: number | null
  pairPrice: number | null
  skipReason: CampaignSkipReason | null
  finalPrice: number | null
  percent: number | null
  overlaps: Array<{ id: string; name: string; amount: number; startsAt: string; endsAt: string | null }>
  winner: { id: string | null; name: string | null; reason: 'only' | 'larger_amount' | 'earlier_start' | 'earlier_created' } | null
  currentOffer: { campaignId: string; amount: number } | null
}

export interface CampaignPreview {
  items: CampaignPreviewItem[]
  total: number
  truncated: boolean
  summary: { covered: number; eligible: number; excluded: number; skipped: number; losesToOther: number }
}
