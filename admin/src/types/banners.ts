export type BannerDestinationType =
  | 'product'
  | 'category'
  | 'subcategory'
  | 'anime'
  | 'none'

/** أين يظهر البنر في الرئيسية. */
export type BannerPlacement = 'hero' | 'promo'

export const PLACEMENT_LABELS: Record<BannerPlacement, string> = {
  hero: 'اللوحة الكبيرة',
  promo: 'الشريط الترويجي',
}

export const PLACEMENT_HINTS: Record<BannerPlacement, string> = {
  hero: 'أعلى الرئيسية. تُعرض واحدة فقط — الأولى ترتيباً بين البنرات المفعّلة.',
  promo: 'الشريط الأفقي تحت اللوحة الكبيرة. عدد مفتوح، والترتيب يحدّده «الترتيب».',
}

/** نصّ البنر العربي — كلٌّ اختياري: `null` = لا نصّ (الكردي متقاعد، 2026-11-23). */
export interface BannerContent {
  titleAr: string | null
  subtitleAr: string | null
}

/**
 * موضع صورة بنر البطل وحجمها (هجرة ١٠١) — نِسَبٌ لا بكسلات:
 * `x` ∈ [0,1] من جهة النهاية إلى حدّ النصّ، `y` ∈ [0,1] مركز الصورة عمودياً،
 * `scale` ∈ [0.5,2] مضاعِف الارتفاع الأساسي. `null` = الرسم الافتراضي.
 */
export interface BannerArtPlacement {
  x: number
  y: number
  scale: number
}

export interface AdminBanner extends BannerContent {
  id: string
  imageUrl: string
  /** العنوان العربي كما في عموده — للعرض القديم فقط؛ الكتابة بالحقول الصريحة. */
  title: string | null
  subtitle: string
  placement: BannerPlacement
  destinationType: BannerDestinationType
  destinationValue: string | null
  sortOrder: number
  isActive: boolean
  /**
   * حال منتج الوجهة (100) — `null`/غائب = الوجهة ليست منتجاً (أو خادمٌ أقدم).
   * `not_public`/`missing`: البنر لا يُعرض للزبائن حتى يظهر المنتج؛
   * `coming_soon`: يُعرض للتطبيق الأحدث والموقع فقط.
   */
  destinationProductStatus?: 'missing' | 'not_public' | 'coming_soon' | 'visible' | null
  /** غيابها (خادمٌ أقدم من ١٠١) كـ`null`: الرسم الافتراضي. */
  artPlacement?: BannerArtPlacement | null
}

export interface AdminBannerListResponse {
  items: AdminBanner[]
}

/**
 * [CRITICAL] الكتابة بالحقول الصريحة وحدها: الخادم يرفض `title`/`subtitle`
 * منذ ٠٦٧. في التعديل، الحقل الغائب لا يُمسّ — فحفظ لغةٍ لا يلمس الأخرى.
 */
export interface BannerCreatePayload extends Partial<BannerContent> {
  placement?: BannerPlacement
  imageUrl: string
  destinationType?: BannerDestinationType
  destinationValue?: string | null
  sortOrder?: number
}

export interface BannerUpdatePayload extends Partial<BannerContent> {
  placement?: BannerPlacement
  imageUrl?: string
  destinationType?: BannerDestinationType
  destinationValue?: string | null
  sortOrder?: number
  /** الخادم يقبلها في PATCH — كانت الشاشة تفترض خطأً أنه لا يقبلها. */
  isActive?: boolean
  /** موضعٌ جديد، أو `null` للعودة للافتراضي. الغياب = لا تغيير. */
  artPlacement?: BannerArtPlacement | null
}
