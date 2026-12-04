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
  /** التصميم الحرّ (١٠٥، STEP 93). غيابه (خادمٌ أقدم) كـ`null`: الشكل القائم. */
  layout?: BannerLayout | null
}

/** أنواع عناصر التصميم الحرّ — بترتيبٍ يحسم تعادل الطبقات. */
export type BannerElementKind = 'image' | 'title' | 'subtitle' | 'cta'

/**
 * عنصرٌ في التصميم الحرّ: صندوقه بوحدات لوحة الموضع (فيزيائياً، يسار/أعلى)
 * وطبقته. المعنى الكامل في `backend/src/utils/bannerLayout.ts`.
 */
export interface BannerLayoutElement {
  kind: BannerElementKind
  x: number
  y: number
  w: number
  h: number
  z: number
  hidden?: boolean
  /** الصورة: `contain` تحفظ نسبتها (الافتراضي)، `fill` تملأ الصندوق. */
  fit?: 'contain' | 'fill'
  /** نسبة الصورة الطبيعية (عرض ÷ ارتفاع). */
  aspect?: number
  /** النصّ: حجم الخطّ بوحدات اللوحة. */
  fontSize?: number
  align?: 'left' | 'center' | 'right'
}

export interface BannerLayout {
  version: 1
  elements: BannerLayoutElement[]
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
  /** تصميمٌ حرّ جديد، أو `null` للعودة للشكل القائم. الغياب = لا تغيير. */
  layout?: BannerLayout | null
}

