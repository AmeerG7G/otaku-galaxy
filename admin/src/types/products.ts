import type { ProductLifecycle, SaleBlocker } from '../utils/productSchedule'

/** ما تمثّله خيارات المنتج (090، STEP 77) — يسمّي محدّد الخيار للزبون. */
export type VariantKind = 'color' | 'design' | 'size'

export interface ProductOption {
  id: string
  name: string
  values: string[]
}

/**
 * لون منتج (STEP 74، هجرة ٠٨٧) — صورته ومخزونه مستقلّان.
 *
 * [CRITICAL] `id` هو الهوية الثابتة لا موضع اللون في القائمة. منتجٌ له لونٌ
 * واحد على الأقل (نشط أو لا) مخزونه **مشتق**: مجموع مخزون ألوانه النشطة.
 */
export interface ProductVariant {
  id: string
  /** محسوم بلغة الطلب — اللوحة تقرأ `colorNameAr` صراحةً. */
  colorName: string
  colorNameAr: string
  /** `#RRGGBB` أو `null`. */
  colorHex: string | null
  imageUrl: string
  stock: number
  isActive: boolean
  sortOrder: number
  /**
   * السعر الخاص (096) — `null` = يرث سعر المنتج. خادمٌ أقدم لا يرسله (يرث).
   */
  priceOverride?: number | null
  /** السعر الفعلي الذي يُباع به (الخاص وإلا سعر المنتج) — حكم الخادم. */
  price?: number | null
}

/**
 * لونٌ كما يُرسَل في `POST`/`PATCH /admin/products` (§5 من العقد).
 *
 * في `PATCH` القائمة **كاملة ومرتّبة** (الترتيب = `sortOrder`)، واللون القائم
 * يحمل `id` و`expectedStock` (مخزونه عند فتح الصفحة) فيرفض الخادم بـ409
 * `STOCK_CHANGED` إن تغيّر منذئذٍ (قبول طلب) بدل أن يكتب قيمةً قديمة.
 */
export interface ProductVariantInput {
  id?: string
  colorName: string
  colorHex?: string | null
  imageUrl: string
  stock: number
  expectedStock?: number
  isActive?: boolean
  /** سعرٌ خاص (096): رقمٌ، أو `null` = يرث سعر المنتج. */
  price?: number | null
}

/** نسخة WebP مصغّرة من صورةٍ مرفوعة (هجرة الخادم 109، G-10). */
export interface ImageVariant {
  url: string
  width: number
  height: number
}

/** `thumb` ≈ 400 بكسل، `medium` ≈ 1200 بكسل؛ الغائب = الأصل. */
export interface ImageVariants {
  thumb?: ImageVariant
  medium?: ImageVariant
}

export interface Product {
  id: string
  /** العربية على مسارات الإدارة — حقلٌ قديم؛ النموذج يقرأ `nameAr` صراحةً. */
  name: string
  description: string
  /** محتوى المنتج — عربيٌّ وحده (المحتوى الكردي متقاعد منذ 2026-11-23). */
  nameAr: string
  descriptionAr: string
  /** `null` = «السعر يُعلن لاحقاً» (084): يُعرض في المتجر ولا يُشترى. */
  price: number | null
  /** سعر قطعتين من المنتج نفسه (085)؛ `null` = لا عرض. */
  pairPrice: number | null
  /**
   * حملة الخصم السارية الآن (102)؛ `null`/غائب = لا حملة. `price` أعلاه هو
   * السعر الأساسي الذي يُحرَّر؛ `finalPrice` ما يدفعه الزبون الآن.
   */
  campaign?: ProductCampaignOffer | null
  /** ما تمثّله خيارات المنتج (090)؛ غيابه (خادمٌ أقدم) = لون. */
  variantKind?: VariantKind
  stock: number
  /**
   * موعد التوفر المتوقَّع — ISO-8601 أو `null` («بلا موعد»).
   *
   * حقل `products.restock_at` القائم نفسه؛ الحالة المعروضة للزبون
   * مشتقّة منه ومن `stock` ولا تُخزَّن.
   */
  restockAt?: string | null
  categoryId: string
  subcategoryId: string | null
  images: string[]
  /**
   * نسخ الصور المصغّرة مفهرسةً بالمرجع الأصلي (`images` وصور الألوان) — G-10.
   * خادمٌ أقدم لا يرسله، وصورةٌ بلا مفتاح تُعرض بأصلها. للعرض في الجداول وحده:
   * ما يُحفظ ويُرسل يبقى المرجع الأصلي في `images`.
   */
  imageVariants?: Record<string, ImageVariants>
  options: ProductOption[]
  /** ألوان المنتج مرتّبةً؛ `[]` = منتجٌ بلا ألوان. خادمٌ أقدم من ٠٨٧ لا يرسله. */
  variants?: ProductVariant[]
  isActive: boolean
  isOffer: boolean
  isSelected: boolean
  rating: number | null
  reviewCount: number
  /** السعر قبل الخصم — يُشتق منه السعر المشطوب ونسبة الخصم. */
  previousPrice: number | null
  discountPercent: number | null
  hasDeliveryPromo: boolean
  /** قيمة خصم التوصيل عن كل قطعة — القيمة المعتمدة في حساب الطلب. */
  deliveryPromoAmount: number
  franchiseIds: string[]
  /** موعد الظهور (100) — ISO؛ `null` = يظهر متى كان نشطاً. خادمٌ أقدم لا يرسله. */
  publishAt?: string | null
  /** موعد فتح البيع (100) — ISO؛ `null` = يُباع متى ظهر. */
  availableForSaleAt?: string | null
  /** المرحلة كما يحسمها الخادم الآن (100). */
  lifecycle?: ProductLifecycle
  /** ما يمنع البيع متى فُتحت نافذته (100). */
  saleBlockers?: SaleBlocker[]
  createdAt: string
  updatedAt: string
}

export interface ProductListResponse {
  items: Product[]
  page: number
  limit: number
  total: number
  hasMore: boolean
}

export interface ListProductsParams {
  page?: number
  limit?: number
  /** بحث بجزء من الاسم — على الخادم (`ILIKE` مهرَّب)، يشمل المعطّل. */
  q?: string
  /** ترشيح بالقسم — يجري على الخادم لا في المتصفح. */
  categoryId?: string
  subcategoryId?: string
  /**
   * ترشيح العروض/المختارة — على مسار الإدارة، فيشمل المنتجات المعطّلة.
   *
   * نصّية لأن معايير الاستعلام نصوص، ولأن الخادم يفرّق بين «غائب» (بلا
   * ترشيح) و«false» (المستبعَد من القسم).
   */
  offer?: 'true' | 'false'
  selected?: 'true' | 'false'
}

export interface ProductOptionInput {
  name: string
  values: string[]
}

export interface ProductCreatePayload {
  /** المحتوى عربيٌّ وحده — إلزامي عند الإنشاء. */
  nameAr: string
  descriptionAr: string
  /** `null` = «السعر يُعلن لاحقاً» (084). */
  price: number | null
  /** سعر قطعتين (085) — بين سعر القطعة وضعفه؛ الخادم يفرضه (`INVALID_PAIR_PRICE`). */
  pairPrice?: number | null
  variantKind?: VariantKind
  categoryId: string
  subcategoryId?: string | null
  /** يُحذف مع `variants` غير فارغة — الخادم يرفضه بـ`STOCK_PER_VARIANT`. */
  stock?: number
  /**
   * موعد التوفر المتوقَّع — ISO-8601 أو `null` («بلا موعد»).
   *
   * حقل `products.restock_at` القائم نفسه؛ الحالة المعروضة للزبون
   * مشتقّة منه ومن `stock` ولا تُخزَّن.
   */
  restockAt?: string | null
  images?: string[]
  options?: ProductOptionInput[]
  /** حتى ٢٠ لوناً/تصميماً؛ الغائب = `[]`. */
  variants?: ProductVariantInput[]
  isOffer?: boolean
  isSelected?: boolean
  previousPrice?: number | null
  hasDeliveryPromo?: boolean
  deliveryPromoAmount?: number
  franchiseIds?: string[]
  /** الجدولة (100): `false` = مسودّة مخفية؛ المواعيد ISO أو `null` (فوراً). */
  isActive?: boolean
  publishAt?: string | null
  availableForSaleAt?: string | null
}

export interface ProductUpdatePayload {
  /** الغائب لا يُمسّ على الخادم؛ الحاضر نصٌّ غير فارغ. */
  nameAr?: string
  descriptionAr?: string
  /** `null` يعيد المنتج «يُعلن لاحقاً» (084). */
  price?: number | null
  /** `null` يزيل عرض القطعتين (085). */
  pairPrice?: number | null
  variantKind?: VariantKind
  categoryId?: string
  subcategoryId?: string | null
  stock?: number
  /**
   * المخزون الذي فُتحت عليه الصفحة — يُرسَل مع `stock` وحده.
   *
   * [CRITICAL] الخادم يقارنه بالمخزون الحالي تحت القفل ويرفض بـ409
   * `STOCK_CHANGED` إن تغيّر منذ فتح الصفحة (قبولُ طلبٍ مثلاً)، فلا تمحو
   * قيمةٌ قديمة تنزيلاً وقع بعدها.
   */
  expectedStock?: number
  /**
   * موعد التوفر المتوقَّع — ISO-8601 أو `null` («بلا موعد»).
   *
   * حقل `products.restock_at` القائم نفسه؛ الحالة المعروضة للزبون
   * مشتقّة منه ومن `stock` ولا تُخزَّن.
   */
  restockAt?: string | null
  images?: string[]
  options?: ProductOptionInput[]
  /**
   * الغائب = الألوان لا تُمسّ. الحاضر = القائمة الكاملة المرتّبة: لونٌ قائم
   * غاب عنها يُحذف إن لم يُطلب قط، وإلا يُعطَّل (يبقى لسجل الطلبات).
   */
  variants?: ProductVariantInput[]
  isOffer?: boolean
  isSelected?: boolean
  isActive?: boolean
  // لا `rating`/`reviewCount`: مشتقّان من التقييمات المنشورة، والخادم يُسقطهما.
  previousPrice?: number | null
  hasDeliveryPromo?: boolean
  deliveryPromoAmount?: number
  franchiseIds?: string[]
  /** الجدولة (100): كلٌّ مستقلّ؛ `null` يمسح (فوراً)، والغائب لا يُمسّ. */
  publishAt?: string | null
  availableForSaleAt?: string | null
}

export interface PublicProduct {
  id: string
  /** عربيان دائماً — مساويان لـ`nameAr`/`descriptionAr`. */
  name: string
  description: string
  /** محتوى المنتج — عربيٌّ وحده (المحتوى الكردي متقاعد منذ 2026-11-23). */
  nameAr: string
  descriptionAr: string
  /** `null` = «السعر يُعلن لاحقاً» (084): يُعرض في المتجر ولا يُشترى. */
  price: number | null
  /** سعر قطعتين من المنتج نفسه (085)؛ `null` = لا عرض. */
  pairPrice: number | null
  /** ما تمثّله خيارات المنتج (090)؛ غيابه (خادمٌ أقدم) = لون. */
  variantKind?: VariantKind
  stock: number
  /**
   * موعد التوفر المتوقَّع — ISO-8601 أو `null` («بلا موعد»).
   *
   * حقل `products.restock_at` القائم نفسه؛ الحالة المعروضة للزبون
   * مشتقّة منه ومن `stock` ولا تُخزَّن.
   */
  restockAt?: string | null
  images: string[]
  options: ProductOption[]
  categoryId: string
  subcategoryId: string | null
  rating: number | null
  reviewCount: number
  isOffer: boolean
  isSelected: boolean
  previousPrice: number | null
  discountPercent: number | null
  hasDeliveryPromo: boolean
  deliveryPromoAmount: number
  franchiseIds: string[]
}

export interface ProductFormDraft {
  nameAr: string
  descriptionAr: string
  price: number | null
  pairPrice: number | null
  /** ما تمثّله الخيارات (090)؛ خادمٌ أقدم = لون. */
  variantKind?: VariantKind
  stock: number
  /**
   * موعد التوفر المتوقَّع — ISO-8601 أو `null` («بلا موعد»).
   *
   * حقل `products.restock_at` القائم نفسه؛ الحالة المعروضة للزبون
   * مشتقّة منه ومن `stock` ولا تُخزَّن.
   */
  restockAt?: string | null
  categoryId: string
  subcategoryId: string | null
  images: string[]
  options: ProductOptionInput[]
  /** الألوان كما حُمِّلت (`[]` = بلا ألوان) — أساس المقارنة و`expectedStock`. */
  variants: ProductVariantDraft[]
  isActive: boolean
  isOffer: boolean
  isSelected: boolean
  rating: number | null
  reviewCount: number
  previousPrice: number | null
  hasDeliveryPromo: boolean
  deliveryPromoAmount: number
  franchiseIds: string[]
  /** الجدولة (100). */
  publishAt?: string | null
  availableForSaleAt?: string | null
  lifecycle?: ProductLifecycle
  saleBlockers?: SaleBlocker[]
}

/** لونٌ/تصميمٌ في النموذج بعد القصّ — ما يخرج من `ProductForm` (`id` غائب = جديد). */
export interface ProductVariantDraft {
  id?: string
  colorName: string
  /** `#RRGGBB` بأحرف كبيرة أو `null`. */
  colorHex: string | null
  imageUrl: string
  stock: number
  isActive: boolean
  /** السعر الخاص (096) — `null` = يرث سعر المنتج. */
  priceOverride: number | null
}

/** خصم حملةٍ سارٍ على منتج (102) — من الخادم، لا يُحسب في اللوحة. */
export interface ProductCampaignOffer {
  id: string
  amount: number
  originalPrice: number
  finalPrice: number
  percent: number | null
  endsAt: string | null
}
