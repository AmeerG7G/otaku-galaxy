import type pg from 'pg';
import type {
  CategoryRow,
  Paginated,
  ProductRow,
  ProductSort,
} from '../types/index.js';
import { campaignPercent, type CampaignOffer } from '../domain/campaignPricing.js';
import type { ImageVariantMap } from './mediaRepo.js';

/**
 * عرض الحملة الفائزة لمنتجٍ الآن (102) — من المحلِّل الوحيد في القاعدة.
 *
 * [CRITICAL] نصٌّ ثابت بلا مُدخل. كل قراءةٍ لمنتج تحمله (عبر
 * [PRODUCT_RELATION_COLUMNS]) فلا تعرض شاشةٌ سعراً غير الذي يُطلب به.
 */
export const CAMPAIGN_OFFER_SQL = (prefix: string) => `product_campaign_offer(
           ${prefix}.id, ${prefix}.category_id, ${prefix}.subcategory_id,
           ${prefix}.price, ${prefix}.previous_price, ${prefix}.pair_price, now())`;

/**
 * خريطة الترتيب: مفاتيح مغلقة ← جمل ORDER BY ثابتة.
 * لا يُركَّب أي نص من العميل داخل الاستعلام.
 */
// السعر **الفعلي** للعامة: بعد خصم الحملة (102)، ومخفيٌّ ما دام «قريباً» (100).
const SALE_PRICE = `(CASE WHEN p.available_for_sale_at IS NULL OR p.available_for_sale_at <= now()
   THEN p.price - COALESCE((SELECT o.amount FROM ${CAMPAIGN_OFFER_SQL('p')} o), 0) END)`;

const SORT_CLAUSES: Record<ProductSort, string> = {
  newest: 'p.created_at DESC',
  // NULLS LAST حتى لا تتصدّر المنتجات بلا سعر/تقييم القائمة.
  // سعر «قريباً» (100) مخفيّ عن العامة، فلا يكشفه الترتيب: يُرتَّب كمنتجٍ بلا سعر.
  price_asc: `${SALE_PRICE} ASC NULLS LAST, p.created_at DESC`,
  price_desc: `${SALE_PRICE} DESC NULLS LAST, p.created_at DESC`,
  rating: 'p.rating DESC NULLS LAST, p.review_count DESC, p.created_at DESC',
};

/**
 * «السعر يُعلن قريباً» (084): شرط الظهور في الكتالوج العام.
 *
 * [CRITICAL] التطبيق المثبَّت يقرأ السعر الغائب صفراً (`price ?? 0`)، فمنتجٌ
 * بلا سعر يصله يُعرض «٠ د.ع». لا يُعاد إلا لعميلٍ يطلبه صراحةً
 * (`X-OG-Unpriced: 1` — الموقع) أو للوحة التحكم. نصٌّ ثابت لا مُدخل.
 */
export const pricedOnly = (prefix: string, includeUnpriced = false) =>
  includeUnpriced ? 'TRUE' : `${prefix}.price IS NOT NULL AND ${saleOpen(prefix)}`;

/**
 * ظهور المنتج للعامة (100): فعّالٌ وحلّ موعد ظهوره (أو لا موعد). **شرط كل مسارٍ
 * عام** يقرأ منتجاً — الكتالوج والبحث والمفضلة والعربة والطلب والأنمي وطلبات
 * التوفر — وإلا صار مسارٌ ما باباً خلفياً لمنتجٍ مجدول. `now()` ساعة القاعدة،
 * فالظهور يقع في لحظته بلا مهمةٍ تقلبه ولا يضيع بإعادة تشغيل.
 */
export const publiclyVisible = (prefix: string) =>
  `(${prefix}.is_active = TRUE AND (${prefix}.publish_at IS NULL OR ${prefix}.publish_at <= now()))`;

/**
 * نافذة البيع مفتوحة (100): حلّ موعد البيع أو لا موعد. منتجٌ ظاهرٌ ونافذته مغلقة
 * «قريباً»: يُعرض ولا يُشترى ولا يُعرض سعره. السعر والمخزون شرطان مستقلان فوقه.
 */
export const saleOpen = (prefix: string) =>
  `(${prefix}.available_for_sale_at IS NULL OR ${prefix}.available_for_sale_at <= now())`;

function toNumber(v: string | number | null | undefined): number | null {
  return v === null || v === undefined ? null : Number(v);
}

function toCampaignOffer(raw: unknown): CampaignOffer | null {
  if (raw === null || raw === undefined || typeof raw !== 'object') return null;
  const offer = raw as { campaignId?: string; amount?: string | number; endsAt?: string | null };
  if (!offer.campaignId || offer.amount === undefined) return null;
  return {
    campaignId: offer.campaignId,
    amount: Number(offer.amount),
    endsAt: offer.endsAt ? new Date(offer.endsAt).toISOString() : null,
  };
}

/**
 * المُحوِّل المعتمد لصف منتج ← تمثيل الـAPI. **مصدر الحقيقة الوحيد.**
 *
 * [CRITICAL] لا تكتب تمثيلاً آخر لمنتج في أي مكان.
 *
 * كانت خمس دوال تبني «منتجاً» بأشكال مختلفة: هذه، ومصفوفتان يدويتان في
 * `catalogService` (الاكتشاف والتفاصيل)، وثالثة في `favoritesRepo`. كل
 * واحدة أغفلت حقولاً مختلفة — المفضلة بلا أي بيانات عرض، والتفاصيل
 * والاكتشاف بلا `deliveryPromoAmount` — فكان المنتج الواحد يظهر مخفَّضاً في
 * شاشة وبكامل سعره في أخرى. ولأن نموذج فلاتر يقرأ الغائب كـ`null`/`0`، لم
 * يكن هناك خطأ يُرى: فقط شارة خصم تختفي.
 *
 * نسبة الخصم تُشتق هنا من السعرين ولا تُقبل من أي مُدخل، فلا تُحسب بصيغة
 * ثانية في مكان ثانٍ.
 */
export function mapProduct(
  row: ProductRow & {
    images?: unknown;
    franchise_ids?: unknown;
    variants?: unknown;
    campaign_offer?: unknown;
    image_variants?: unknown;
  },
) {
  // [CRITICAL] `toNumber` لا `Number`: `Number(null)` صفرٌ، أي منتجٌ مجاني.
  const basePrice = toNumber(row.price);
  // [CRITICAL] حملة الخصم (102): `price` هو ما يدفعه الزبون الآن — العربة
  // والمعاينة والطلب و`expectedPrices` كلها تقرؤه — والسعر قبل الحملة يُعرض
  // مشطوباً في `previousPrice` كأي عرض، فيراه التطبيق المثبَّت قبل هذا الإصدار
  // صحيحاً بلا تحديث. المحلِّل لا يختار حملةً لمنتجٍ بسعرٍ سابق يدوي، فلا
  // يتزاحم الاثنان على الحقل. اللوحة تقرأ السعر الأساسي (`withBasePricing`).
  // التصاميم بسعرٍ خاص (096) لا ينالها الخصم (قرار المالك 2026-12-03): السعر
  // المخفَّض يرثه التصميم الوارث وحده (`mapVariants`).
  // منتجٌ كل تصاميمه الفعّالة بأسعارٍ خاصة لا قطعة فيه تُخفَّض: لا شارة حملة.
  const designs = Array.isArray(row.variants)
    ? (row.variants as Array<{ isActive?: boolean; price?: unknown }>).filter((v) => v.isActive === true)
    : [];
  const anyInheriting = designs.length === 0 || designs.some((v) => v.price === null || v.price === undefined);
  const offer = basePrice === null || !anyInheriting ? null : toCampaignOffer(row.campaign_offer);
  const price = offer && basePrice !== null ? basePrice - offer.amount : basePrice;
  const previousPrice = offer ? basePrice : toNumber(row.previous_price);
  return {
    id: row.id,
    // [I18N] محتوى المنتج عربيٌّ وحده (2026-11-23، تقاعد المحتوى الكردي): لغة
    // الواجهة لا تغيّر اسم المنتج ولا وصفه. أعمدة `*_ckb` باقية في القاعدة
    // ببياناتها ولا تُقرأ ولا تُكتب. `nameAr`/`descriptionAr` يبقيان للعملاء
    // واللوحة القائمة؛ `name`/`description` مساويان لهما دائماً.
    name: row.name,
    description: row.description,
    nameAr: row.name,
    descriptionAr: row.description,
    /** `null` = لم يُعلن بعد (084) — العربة والطلب يرفضانه (`PRODUCT_NOT_PRICED`). */
    price,
    /**
     * سعر قطعتين من المنتج نفسه (085)؛ `null` = لا عرض. القيد في القاعدة
     * يضمن أنه عرضٌ حقيقي: بين سعر القطعة وضعفه، ولا وجود له بلا سعر.
     */
    pairPrice: toNumber(row.pair_price),
    stock: row.stock,
    images: (row.images as string[]) ?? [],
    /**
     * Smaller WebP copies (109, G-10), keyed by the original reference as it
     * appears in `images` or a colour's `imageUrl`: `{ "<url>": { thumb?, medium? } }`.
     * Additive — `images` is unchanged, and a reference absent from the map (or
     * a variant absent from its entry) means "use the original". Old clients
     * ignore this field and keep loading the originals.
     */
    imageVariants: (row.image_variants as Record<string, ImageVariantMap> | null | undefined) ?? {},
    categoryId: row.category_id,
    subcategoryId: row.subcategory_id,
    isActive: row.is_active,
    isOffer: row.is_offer,
    isSelected: row.is_selected,
    rating: toNumber(row.rating),
    reviewCount: row.review_count,
    // بيانات العرض الحقيقية: النسبة مشتقة من السعرين ولا تُدخل يدوياً،
    // فلا تظهر شارة خصم بلا سعر سابق فعلي أعلى من الحالي.
    previousPrice,
    discountPercent:
      price !== null && previousPrice !== null && previousPrice > price
        ? Math.round(((previousPrice - price) / previousPrice) * 100)
        : null,
    /**
     * خصم الحملة الساري الآن (102)؛ `null` = لا حملة. المبلغ مصدر الحقيقة،
     * والنسبة معلومةٌ لهذا المنتج وحده. لا اسم حملة للزبون — اللقطة في الطلب.
     * يسري على سعر المنتج والتصاميم الوارثة له؛ التصميم بسعرٍ خاص بلا خصم.
     */
    campaign:
      offer && basePrice !== null
        ? {
            id: offer.campaignId,
            amount: offer.amount,
            originalPrice: basePrice,
            finalPrice: basePrice - offer.amount,
            percent: campaignPercent(offer.amount, basePrice),
            endsAt: offer.endsAt,
          }
        : null,
    hasDeliveryPromo: row.has_delivery_promo ?? false,
    // القيمة المعتمدة تجارياً لخصم التوصيل عن كل قطعة.
    deliveryPromoAmount: toNumber(row.delivery_promo_amount) ?? 0,
    // موعد التوفر القادم (إن حدّده المسؤول) — عرض إرشادي على صفحة المنتج.
    restockAt: row.restock_at ? new Date(row.restock_at).toISOString() : null,
    franchiseIds: (row.franchise_ids as string[]) ?? [],
    /**
     * ألوان المنتج (087) بترتيب العرض — `[]` = منتجٌ بلا ألوان يبقى على مخزونه.
     * الموقوف يخرج بـ`isActive: false` (للوحة والطلبات القديمة)، والعميل يخفيه؛
     * الخادم يرفضه في العربة مهما أرسل العميل. `colorName` عربيٌّ هنا وتحسمه
     * عربيٌّ دائماً كاسم المنتج. `price` لكل تصميم هو سعره الفعلي (096):
     * سعرُه الخاص إن حُدِّد وإلا سعر المنتج.
     */
    variants: mapVariants(row.variants, price),
    // ما تمثّله الخيارات (090) — الغائب (صفٌّ أقدم من العمود) لون كما كان.
    variantKind: row.variant_kind ?? 'color',
    ...scheduleFields(row, price),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const toIso = (value: Date | string | null | undefined) =>
  value === null || value === undefined ? null : new Date(value).toISOString();

/** أسباب تمنع البيع متى فُتحت نافذته (100) — للوحة ولمهمة الجدولة. */
export type SaleBlocker = 'NO_PRICE' | 'NO_STOCK' | 'NO_ACTIVE_DESIGN';

/**
 * مرحلة المنتج كما يراها المسؤول (100):
 *   hidden       — موقوف (مسودّة أو أُخفي)؛ لا يُرى مهما كانت مواعيده.
 *   scheduled    — فعّال وموعد ظهوره لم يحلّ.
 *   coming_soon  — ظاهر وموعد بيعه لم يحلّ: يُعرض بلا سعر ولا شراء.
 *   sale_blocked — ظاهر ونافذة البيع مفتوحة، لكن لا سعر أو لا تصميم فعّال.
 *   on_sale      — يُباع (المخزون الصفر «نفد» كما كان، لا مرحلة).
 */
export type ProductLifecycle = 'hidden' | 'scheduled' | 'coming_soon' | 'sale_blocked' | 'on_sale';

export function saleBlockersOf(product: {
  price: number | null;
  stock: number;
  variants: ReadonlyArray<{ isActive: boolean; stock: number }>;
}): SaleBlocker[] {
  const blockers: SaleBlocker[] = [];
  if (product.price === null) blockers.push('NO_PRICE');
  if (product.variants.length > 0) {
    const active = product.variants.filter((v) => v.isActive);
    if (active.length === 0) blockers.push('NO_ACTIVE_DESIGN');
    else if (active.every((v) => Number(v.stock) <= 0)) blockers.push('NO_STOCK');
  } else if (Number(product.stock) <= 0) {
    blockers.push('NO_STOCK');
  }
  return blockers;
}

function scheduleFields(row: ProductRow & { variants?: unknown }, price: number | null) {
  const publishAt = toIso(row.publish_at);
  const availableForSaleAt = toIso(row.available_for_sale_at);
  // الصفّ من `SELECT_WITH_IMAGES` يحمل الحكمين من ساعة القاعدة؛ غيرُه يُحسب هنا.
  const now = Date.now();
  const publishOpen = row.publish_open ?? (publishAt === null || Date.parse(publishAt) <= now);
  const saleWindowOpen = row.sale_open ?? (availableForSaleAt === null || Date.parse(availableForSaleAt) <= now);
  const isPublished = row.is_active && publishOpen;
  const saleBlockers = saleBlockersOf({
    price,
    stock: row.stock,
    variants: Array.isArray(row.variants)
      ? (row.variants as Array<{ isActive: boolean; stock: number }>)
      : [],
  });
  const lifecycle: ProductLifecycle = !row.is_active
    ? 'hidden'
    : !publishOpen
      ? 'scheduled'
      : !saleWindowOpen
        ? 'coming_soon'
        : saleBlockers.some((b) => b !== 'NO_STOCK')
          ? 'sale_blocked'
          : 'on_sale';
  return {
    publishAt,
    availableForSaleAt,
    /** ظاهرٌ للعامة الآن. */
    isPublished,
    /** ظاهرٌ ونافذة بيعه مفتوحة — شرط العربة والطلب قبل السعر والمخزون. */
    isOnSale: isPublished && saleWindowOpen,
    lifecycle,
    saleBlockers,
  };
}

export type MappedProduct = ReturnType<typeof mapProduct>;

/**
 * تمثيل المنتج **للعامة** (100) — فوق [mapProduct] لا بديلاً عنه.
 *
 * • «قريباً» (نافذة البيع مغلقة): لا سعر ولا سعر قطعتين ولا سعر سابق ولا أسعار
 *   تصاميم — `null` كمنتجٍ لم يُعلن سعره (084)، فالتطبيق الأقدم يعرضه «السعر
 *   يُعلن لاحقاً» ولا يعرض زرّ شراء. `availableForSaleAt` موعد فتح البيع، ولا
 *   يُعاد إلا ما دام في المستقبل.
 * • حقول الإدارة (موعد الظهور، المرحلة، موانع البيع) لا تخرج.
 */
export function toPublicProduct(product: MappedProduct) {
  const { publishAt: _publishAt, lifecycle: _lifecycle, saleBlockers: _blockers, isPublished: _published, isOnSale, ...rest } = product;
  if (isOnSale) return { ...rest, availableForSaleAt: null };
  return {
    ...rest,
    price: null,
    pairPrice: null,
    previousPrice: null,
    discountPercent: null,
    // «قريباً» (100): لا سعر ولا خصم حملة يُكشف قبل فتح البيع.
    campaign: null,
    variants: rest.variants.map((v) => ({ ...v, price: null, priceOverride: null })),
    availableForSaleAt: rest.availableForSaleAt,
  };
}

export type PublicProduct = ReturnType<typeof toPublicProduct>;

/**
 * المنتج بسعره **الأساسي** — للوحة التحكم: ما يُحرَّر ويُحفظ هو `products.price`
 * لا سعر الزبون بعد الحملة (102). حفظُ سعر الزبون أساساً كان سيخفّض المنتج مرتين.
 *
 * عكسٌ بلا فقد: المحلِّل لا يختار حملةً لمنتجٍ بسعرٍ سابق يدوي، فمنتجٌ عليه حملة
 * سعرُه السابق الأساسي `null` حتماً؛ والتصاميم الوارثة تعود إلى السعر الأساسي.
 * `campaign` يبقى ليعرض اللوحة السعر الفعلي.
 */
export function withBasePricing<
  T extends {
    price: number | null;
    previousPrice: number | null;
    discountPercent: number | null;
    campaign: { originalPrice: number } | null;
    variants: Array<{ price: number | null; priceOverride: number | null }>;
  },
>(product: T): T {
  if (!product.campaign) return product;
  const base = product.campaign.originalPrice;
  return {
    ...product,
    price: base,
    previousPrice: null,
    discountPercent: null,
    variants: product.variants.map((v) => ({ ...v, price: effectiveVariantPrice(base, v.priceOverride) })),
  };
}

export interface ProductVariant {
  id: string;
  colorName: string;
  colorNameAr: string;
  /** `#RRGGBB` أو `null`. */
  colorHex: string | null;
  imageUrl: string;
  stock: number;
  isActive: boolean;
  sortOrder: number;
  /** السعر الخاص (096) — `null` = يرث سعر المنتج. */
  priceOverride: number | null;
  /** السعر الفعلي: الخاص وإلا سعر المنتج (`null` لمنتجٍ «قريباً» بلا سعر). */
  price: number | null;
}

/** سعر تصميمٍ كما يُباع: سعره الخاص وإلا سعر المنتج (096). */
export function effectiveVariantPrice(
  productPrice: number | null,
  priceOverride: number | null,
): number | null {
  return productPrice === null ? null : (priceOverride ?? productPrice);
}

function mapVariants(raw: unknown, productPrice: number | null): ProductVariant[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((v: Record<string, unknown>) => ({
    id: v.id as string,
    colorName: v.colorName as string,
    colorNameAr: v.colorName as string,
    colorHex: (v.colorHex as string | null) ?? null,
    imageUrl: v.imageUrl as string,
    stock: Number(v.stock),
    isActive: v.isActive === true,
    sortOrder: Number(v.sortOrder),
    priceOverride: toNumber(v.price as string | number | null),
    price: effectiveVariantPrice(productPrice, toNumber(v.price as string | number | null)),
  }));
}

/**
 * الأعمدة المرافقة التي يحتاجها [mapProduct] (الصور والامتيازات).
 *
 * مصدرها واحد لأن المُحوِّل واحد: أي استعلام يعيد منتجاً يجب أن يجلب هذه
 * الأعمدة، وإلا خرج المنتج بصور فارغة بلا سبب ظاهر.
 */
export const PRODUCT_RELATION_COLUMNS = (prefix: string) => `
         COALESCE(
           (SELECT json_agg(pi.url ORDER BY pi.sort_order)
            FROM product_images pi WHERE pi.product_id = ${prefix}.id),
           '[]'::json
         ) AS images,
         COALESCE(
           (SELECT json_agg(pf.franchise_id)
            FROM product_franchises pf WHERE pf.product_id = ${prefix}.id),
           '[]'::json
         ) AS franchise_ids,
         COALESCE(
           (SELECT json_agg(json_build_object(
                     'id', pv.id,
                     'colorName', pv.color_name,
                     'colorHex', pv.color_hex,
                     'imageUrl', pv.image_url,
                     'stock', pv.stock,
                     'isActive', pv.is_active,
                     'sortOrder', pv.sort_order,
                     'price', pv.price)
                   ORDER BY pv.sort_order, pv.created_at, pv.id)
            FROM product_variants pv WHERE pv.product_id = ${prefix}.id),
           '[]'::json
         ) AS variants,
         COALESCE(
           (SELECT jsonb_object_agg(mf.url, mv.variants)
              FROM media_files mf
              CROSS JOIN LATERAL (
                SELECT jsonb_object_agg(v.variant, jsonb_build_object('url', v.url, 'width', v.width, 'height', v.height)) AS variants
                  FROM media_variants v WHERE v.media_id = mf.id
              ) mv
             WHERE mv.variants IS NOT NULL
               AND mf.url IN (SELECT pi.url FROM product_images pi WHERE pi.product_id = ${prefix}.id
                              UNION
                              SELECT pv.image_url FROM product_variants pv WHERE pv.product_id = ${prefix}.id)),
           '{}'::jsonb
         ) AS image_variants,
         (${prefix}.publish_at IS NULL OR ${prefix}.publish_at <= now()) AS publish_open,
         ${saleOpen(prefix)} AS sale_open,
         (SELECT json_build_object('campaignId', o.campaign_id, 'amount', o.amount, 'endsAt', o.ends_at)
            FROM ${CAMPAIGN_OFFER_SQL(prefix)} o) AS campaign_offer`;

/** جليب منتجات مع صورها (شكل واحد لجميع قوائم الكتالوج). */
export const SELECT_WITH_IMAGES = (prefix: string) => `
  SELECT ${prefix}.*,
${PRODUCT_RELATION_COLUMNS(prefix)}
  FROM products ${prefix}`;

/**
 * مستند البحث (066) — جملةٌ ثابتة لا نصٌّ من العميل. المحتوى عربيٌّ وحده
 * (2026-11-23)، فالمستند العربي هو ما تعرضه كل واجهة.
 *
 * التعبير حرفياً هو تعبير الفهرس (`idx_products_search_ar_trgm`)؛ أي اختلافٍ
 * فيه — ترتيب الوسائط، عمودٌ آخر — يُسقط الفهرس فيُمسح الكتالوج.
 */
const searchDocument = (a: string) => `product_search_text_ar(${a}.name, ${a}.description)`;

/** الاسم المعروض — للمنتج والقسم والقسم الفرعي: العربي في كل واجهة. */
const displayedName = (a: string) => `${a}.name`;

/**
 * يهرّب محارف أنماط `LIKE` حتى يُبحث عنها حرفياً.
 *
 * [CRITICAL] بلا هذا كان `%` في الاستعلام يُعيد الكتالوج كله، و`_` يطابق أي
 * حرف — من مسارٍ عام بلا مصادقة. الهروب بـ`\\` مع `ESCAPE '\\'` في الجملة.
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export const productRepo = {
  async findById(db: pg.Pool | pg.PoolClient, id: string) {
    const { rows } = await db.query<ProductRow & { images?: unknown; franchise_ids?: unknown }>(
      `${SELECT_WITH_IMAGES('p')} WHERE p.id = $1`,
      [id],
    );
    return rows[0] ? mapProduct(rows[0]) : null;
  },

  /** قيم خيارات المنتج (عربية) — ما يُطابَق به خيار سطر العربة (`cartService.addItem`). */
  async findOptionValues(db: pg.Pool | pg.PoolClient, id: string) {
    const { rows } = await db.query<{ values: string[] }>(
      'SELECT values FROM product_options WHERE product_id = $1',
      [id],
    );
    return rows.map((row) => ({ values: row.values }));
  },

  /**
   * عدّة منتجات بمعرّفاتها في جملة واحدة — للطلب الذي يحتاجها كلها معاً.
   *
   * كانت معاملة الطلب تقرأ منتج كل سطرٍ في العربة بجملةٍ مستقلة (N+1 تحت
   * قفل العربة). المعرّف المكرَّر أو الغائب لا يظهر في الخريطة.
   */
  async findByIds(db: pg.Pool | pg.PoolClient, ids: string[]) {
    const products = new Map<string, ReturnType<typeof mapProduct>>();
    if (ids.length === 0) return products;
    const { rows } = await db.query<ProductRow & { images?: unknown; franchise_ids?: unknown }>(
      `${SELECT_WITH_IMAGES('p')} WHERE p.id = ANY($1::uuid[])`,
      [ids],
    );
    for (const row of rows) products.set(row.id, mapProduct(row));
    return products;
  },

  async list(
    db: pg.Pool | pg.PoolClient,
    options: {
      page: number;
      limit: number;
      /** بحث بجزء من الاسم (حرفي — `%` و`_` مهرَّبان). */
      query?: string;
      categoryId?: string;
      subcategoryId?: string;
      isOffer?: boolean;
      isSelected?: boolean;
      includeInactive?: boolean;
      /** منتجاتٌ بلا سعرٍ معلن (084) — للوحة ولمن يطلبها صراحةً. انظر [pricedOnly]. */
      includeUnpriced?: boolean;
      sort?: ProductSort;
    },
  ): Promise<Paginated<MappedProduct | PublicProduct>> {
    const conditions: string[] = [];
    const values: unknown[] = [];
    // القائمة العامة (100): الظاهر للعامة وحده؛ اللوحة (`includeInactive`) ترى الكل.
    if (!options.includeInactive) conditions.push(publiclyVisible('p'));
    if (!options.includeUnpriced) conditions.push(pricedOnly('p'));
    if (options.query && options.query.trim() !== '') {
      values.push(`%${escapeLike(options.query.trim())}%`);
      // بحث اللوحة بالاسم العربي — اسم المنتج الوحيد (2026-11-23).
      conditions.push(`p.name ILIKE $${values.length} ESCAPE '\\'`);
    }
    if (options.categoryId) {
      values.push(options.categoryId);
      conditions.push(`p.category_id = $${values.length}`);
    }
    if (options.subcategoryId) {
      values.push(options.subcategoryId);
      conditions.push(`p.subcategory_id = $${values.length}`);
    }
    if (options.isOffer === true) conditions.push('p.is_offer = TRUE');
    if (options.isSelected === true) conditions.push('p.is_selected = TRUE');
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    values.push(options.limit, (options.page - 1) * options.limit);
    // الترتيب الصريح من العميل يسبق ترتيب العروض/المختارات الافتراضي.
    const orderBy = options.sort
      ? SORT_CLAUSES[options.sort]
      : options.isOffer
        ? 'p.offer_rank NULLS LAST, p.created_at DESC'
        : options.isSelected
          ? 'p.selected_rank NULLS LAST, p.created_at DESC'
          : 'p.created_at DESC';

    const [{ rows }, countRows] = await Promise.all([
      db.query<ProductRow & { images?: unknown; franchise_ids?: unknown }>(
        `${SELECT_WITH_IMAGES('p')} ${where} ORDER BY ${orderBy} LIMIT $${values.length - 1} OFFSET $${values.length}`,
        values,
      ),
      db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM products p ${where}`,
        values.slice(0, values.length - 2),
      ),
    ]);
    const total = Number(countRows.rows[0]?.total ?? 0);
    return {
      items: options.includeInactive ? rows.map(mapProduct) : rows.map((row) => toPublicProduct(mapProduct(row))),
      page: options.page,
      limit: options.limit,
      total,
      hasMore: options.page * options.limit < total,
    };
  },

  /**
   * منتجات «اكتشف» — قائمة عشوائية مستقرة لكل بذرة.
   *
   * كان هذا الاستعلام يعيش في `catalogService` ومعه نسخة يدوية من التحويل
   * أسقطت `deliveryPromoAmount`. نُقل هنا ليمرّ بالمُحوِّل المعتمد.
   */
  async listDiscover(db: pg.Pool | pg.PoolClient, seed: string, limit: number, includeUnpriced = false) {
    const { rows } = await db.query<ProductRow & { images?: unknown; franchise_ids?: unknown }>(
      `${SELECT_WITH_IMAGES('p')}
       WHERE ${publiclyVisible('p')} AND ${pricedOnly('p', includeUnpriced)}
       ORDER BY md5(p.id::text || $1)
       LIMIT $2`,
      [seed, limit],
    );
    return rows.map((row) => toPublicProduct(mapProduct(row)));
  },

  /**
   * تفاصيل منتج واحد: نفس تمثيل المنتج في القوائم، مضافاً إليه الخيارات.
   *
   * الخيارات هي الفارق الوحيد المشروع بين التفاصيل والقائمة؛ ما عداها يأتي
   * من المُحوِّل المعتمد بدل تمثيل ثانٍ كان ينسى حقولاً.
   */
  async findDetailById(
    db: pg.Pool | pg.PoolClient,
    id: string,
    /** لوحة التحكم تفتح الموقوف أيضاً (`adminService.getProductForEdit`). */
    {
      includeInactive = false,
      includeUnpriced = includeInactive,
    }: { includeInactive?: boolean; includeUnpriced?: boolean } = {},
  ) {
    const { rows } = await db.query<
      ProductRow & { images?: unknown; franchise_ids?: unknown; options?: unknown }
    >(
      `SELECT p.*,
${PRODUCT_RELATION_COLUMNS('p')},
              COALESCE(
                (SELECT json_agg(json_build_object(
                          'id', po.id,
                          'name', po.name,
                          'values', po.values)
                        -- ctid لا id عند التعادل: خيارات ما قبل clock_timestamp()
                        -- أُدرجت في معاملةٍ واحدة فتتشارك created_at، وid عشوائي
                        -- كان سيخلط ترتيبها؛ ctid ترتيبُها الفعلي كما عُرضت دائماً.
                        ORDER BY po.created_at, po.ctid)
                 FROM product_options po WHERE po.product_id = p.id),
                '[]'::json
              ) AS options
       FROM products p
       WHERE p.id = $1 AND (${publiclyVisible('p')} OR $2::boolean)
         AND ${pricedOnly('p', includeUnpriced)}`,
      [id, includeInactive],
    );
    const row = rows[0];
    if (!row) return null;
    const mapped = mapProduct(row);
    return {
      // اللوحة تقرأ المنتج كما هو؛ العامة تقرأ تمثيلها (100).
      ...(includeInactive ? mapped : toPublicProduct(mapped)),
      options: (row.options as {
        id: string;
        name: string;
        values: string[];
      }[]) ?? [],
    };
  },

  /**
   * بحث نصي جزئي **بلغة الواجهة** — البحث في PostgreSQL لا في التطبيق.
   *
   * يطابق اسم المنتج أو **وصفه** بلغة الطلب، أو اسم قسمه أو قسمه الفرعي بها،
   * أو اسم الأنمي المرتبط به ومرادفاته. الأنمي بُعد تصنيف مستقل عن الأقسام،
   * فبحثٌ عن «قاتل الشياطين» يجب أن يجمع منتجاته من كل الأقسام لا أن يعود
   * فارغاً لأن الكلمة ليست في اسم أي منتج. أسماء الأنمي أعلامٌ بلا نسخة
   * كردية (046)، فتُطابَق في اللغتين.
   *
   * [CRITICAL] اللغة (066): `ar` ← الاسم والوصف العربيان؛ `ckb` ← الكرديان.
   * كان 064 يجمع العربي والكردي في مستندٍ واحد، فكلمةٌ عربية في واجهةٍ كردية
   * تُظهر منتجاً باسمٍ كردي لا يحويها. الحقل الكردي **الناقص** (منتج قديم)
   * يحلّ محلّه عربيُّه في مستند الكردية — لأنه ما تعرضه الواجهة الكردية له،
   * فلا يكون منتجٌ ظاهرٌ في قسمه مستحيلَ الإيجاد بالبحث.
   *
   * [CRITICAL] المقارنة على **مفتاح بحث مطويّ** (`search_fold`، 064) لا على
   * النصّ الخام: `ی`/`ي`، `ک`/`ك`، `ە`/`ه`، ZWNJ والتشكيل… صورٌ متكافئة تلتقي
   * في الطرفين بالدالة نفسها. لا قائمة كلمات — ما هو مخزَّن هو ما يُبحث فيه.
   *
   * الامتيازات والأقسام الموقوفة لا تُطابَق: إخفاؤها من الواجهة يعني
   * إخفاءها من البحث أيضاً، وإلا صار البحث باباً خلفياً لما أُخفي عمداً.
   */
  async search(
    db: pg.Pool | pg.PoolClient,
    query: string,
    page: number,
    limit: number,
    includeUnpriced = false,
  ): Promise<Paginated<PublicProduct>> {
    // النمط يُبنى في القاعدة (`search_like_pattern`): يُطوى نصّ الزبون بالدالة
    // نفسها التي طُوي بها المخزَّن، ثم تُهرَّب `%`/`_`/`\` — حرفياً لا أنماطاً،
    // والهروب مُعلَن بـ`ESCAPE '\'` لا موروثاً من إعداد الخادم.
    const pattern = `search_like_pattern($1)`;
    // [PERF] المعرّفات المطابِقة تُجمع أولاً في مصفوفةٍ واحدة (`UNION` لكل
    // مصدر) ثم يُقارَن بها المعرّف بفهرس المفتاح — لا `EXISTS` مرتبطاً بكل صف
    // ولا `OR` بين مصادر مختلفة. الشرط المرتبط داخل `OR` كان يمنع فهرس
    // trigram فيُمسح الكتالوج كله في كل بحث (ومع تقديرٍ مبالغ يعبر عتبة JIT
    // فيُترجَم كل بحث من جديد)؛ و`OR category_id = ANY(…)` يفعل الشيء نفسه لأن
    // الأقسام قليلة فيُقدَّر أنها تطابق معظم الكتالوج. هنا يُخطَّط كل فرعٍ بفهرسه:
    // مستند اللغة (`idx_products_search_ar_trgm` / `idx_products_search_ckb_trgm`)،
    // وفهرسا القسم والقسم الفرعي الجزئيّان (`is_active` في الفرع شرطُ
    // استعمالهما)، ثم `products_pkey`. و`UNION` يجعل المنتج الذي يطابق اسمُه
    // ووصفُه وقسمُه معاً نتيجةً واحدة لا ثلاثاً.
    const nameMatches = `search_fold(${displayedName('p')}) LIKE ${pattern} ESCAPE '\\'`;
    // شرط السعر على الصف الخارجي وحده: الفروع الداخلية تبقى على فهارسها.
    const matches = `${publiclyVisible('p')} AND ${pricedOnly('p', includeUnpriced)} AND p.id = ANY (ARRAY(
           SELECT pn.id FROM products pn
            WHERE pn.is_active = TRUE
              AND ${searchDocument('pn')} LIKE ${pattern} ESCAPE '\\'
           UNION
           SELECT pf.product_id
             FROM product_franchises pf
             JOIN franchises f
               ON f.id = pf.franchise_id AND f.is_active = TRUE
            WHERE search_fold(franchise_search_text(f.name, f.alt_names)) LIKE ${pattern} ESCAPE '\\'
           UNION
           SELECT pc.id
             FROM categories c
             JOIN products pc ON pc.category_id = c.id AND pc.is_active = TRUE
            WHERE c.is_active = TRUE
              AND search_fold(${displayedName('c')}) LIKE ${pattern} ESCAPE '\\'
           UNION
           SELECT ps.id
             FROM subcategories s
             JOIN products ps ON ps.subcategory_id = s.id AND ps.is_active = TRUE
            WHERE s.is_active = TRUE
              AND search_fold(${displayedName('s')}) LIKE ${pattern} ESCAPE '\\'
         ))`;
    const [{ rows }, countRows] = await Promise.all([
      db.query<ProductRow & { images?: unknown; franchise_ids?: unknown }>(
        `${SELECT_WITH_IMAGES('p')}
         WHERE ${matches}
         ORDER BY (${nameMatches}) DESC, ${displayedName('p')} ASC, p.id
         LIMIT $2 OFFSET $3`,
        [query, limit, (page - 1) * limit],
      ),
      db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM products p
         WHERE ${matches}`,
        [query],
      ),
    ]);
    const total = Number(countRows.rows[0]?.total ?? 0);
    return {
      items: rows.map((row) => toPublicProduct(mapProduct(row))),
      page,
      limit,
      total,
      hasMore: page * limit < total,
    };
  },
};

export const categoryRepo = {
  async list(db: pg.Pool | pg.PoolClient, includeInactive = false) {
    const where = includeInactive ? '' : 'WHERE c.is_active = TRUE';
    const { rows } = await db.query<CategoryRow & { subcategories: unknown }>(
      `SELECT c.*,
              COALESCE(
                json_agg(
                  json_build_object(
                    'id', s.id,
                    'name', s.name,

                    'sortOrder', s.sort_order,
                    'isActive', s.is_active
                  )
                  ORDER BY s.sort_order, s.name
                ) FILTER (WHERE s.id IS NOT NULL ${includeInactive ? '' : 'AND s.is_active = TRUE'}),
                '[]'
              ) AS subcategories
       FROM categories c
       LEFT JOIN subcategories s ON s.category_id = c.id
       ${where}
       GROUP BY c.id
       ORDER BY c.sort_order, c.name`,
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,

      imageUrl: row.image_url,
      sortOrder: row.sort_order,
      isActive: row.is_active,
      subcategories: row.subcategories as {
        id: string;
        name: string;
        sortOrder: number;
        isActive: boolean;
      }[],
    }));
  },

  async create(
    db: pg.Pool | pg.PoolClient,
    input: { name: string; imageUrl?: string | null; sortOrder?: number },
  ): Promise<CategoryRow> {
    const { rows } = await db.query<CategoryRow>(
      // بلا ترتيبٍ صريح يُلحق بآخر القائمة — الترتيب يُغيَّر بالسحب لا برقمٍ يُكتب.
      `INSERT INTO categories (name, image_url, sort_order)
       VALUES ($1, $2, COALESCE($3, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM categories)))
       RETURNING *`,
      [input.name, input.imageUrl ?? null, input.sortOrder ?? null],
    );
    return rows[0]!;
  },

  async update(
    db: pg.Pool | pg.PoolClient,
    id: string,
    input: { name?: string; imageUrl?: string | null; sortOrder?: number; isActive?: boolean },
  ): Promise<CategoryRow | null> {
    const sets: string[] = [];
    const values: unknown[] = [id];
    if (input.name !== undefined) {
      values.push(input.name);
      sets.push(`name = $${values.length}`);
    }

    if (input.imageUrl !== undefined) {
      values.push(input.imageUrl);
      sets.push(`image_url = $${values.length}`);
    }
    if (input.sortOrder !== undefined) {
      values.push(input.sortOrder);
      sets.push(`sort_order = $${values.length}`);
    }
    if (input.isActive !== undefined) {
      values.push(input.isActive);
      sets.push(`is_active = $${values.length}`);
    }
    if (sets.length === 0) {
      const { rows } = await db.query<CategoryRow>('SELECT * FROM categories WHERE id = $1', [id]);
      return rows[0] ?? null;
    }
    const { rows } = await db.query<CategoryRow>(
      `UPDATE categories SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
      values,
    );
    return rows[0] ?? null;
  },

  /**
   * عدد ما يعتمد على القسم.
   *
   * الحذف لا يجوز أن يجرّ معه منتجات: المنتج المحذوف يختفي من طلبات سابقة
   * ومن سلات العملاء، وهي بيانات تجارية لا تُستعاد. نعدّ أولاً ثم نرفض.
   */
  async countDependents(db: pg.Pool | pg.PoolClient, id: string) {
    const { rows } = await db.query<{ products: string; subcategories: string }>(
      `SELECT (SELECT COUNT(*)::text FROM products WHERE category_id = $1)      AS products,
              (SELECT COUNT(*)::text FROM subcategories WHERE category_id = $1) AS subcategories`,
      [id],
    );
    return {
      products: Number(rows[0]?.products ?? 0),
      subcategories: Number(rows[0]?.subcategories ?? 0),
    };
  },

  async delete(db: pg.Pool | pg.PoolClient, id: string): Promise<boolean> {
    const { rowCount } = await db.query('DELETE FROM categories WHERE id = $1', [id]);
    return (rowCount ?? 0) > 0;
  },
};

export const subcategoryRepo = {
  async create(
    db: pg.Pool | pg.PoolClient,
    input: { categoryId: string; name: string; sortOrder?: number },
  ) {
    const { rows } = await db.query<{ id: string; name: string }>(
      `INSERT INTO subcategories (category_id, name, sort_order)
       VALUES ($1, $2, COALESCE($3, (SELECT COALESCE(MAX(sort_order), 0) + 1
                                       FROM subcategories WHERE category_id = $1)))
       RETURNING id, name`,
      [input.categoryId, input.name, input.sortOrder ?? null],
    );
    return rows[0]!;
  },

  async findById(db: pg.Pool | pg.PoolClient, id: string) {
    const { rows } = await db.query<{
      id: string;
      category_id: string;
      name: string;
      sort_order: number;
      is_active: boolean;
    }>('SELECT * FROM subcategories WHERE id = $1', [id]);
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      categoryId: row.category_id,
      name: row.name,

      sortOrder: row.sort_order,
      isActive: row.is_active,
    };
  },

  async update(
    db: pg.Pool | pg.PoolClient,
    id: string,
    input: { name?: string; sortOrder?: number; isActive?: boolean },
  ) {
    const sets: string[] = [];
    const values: unknown[] = [id];
    if (input.name !== undefined) {
      values.push(input.name);
      sets.push(`name = $${values.length}`);
    }
    if (input.sortOrder !== undefined) {
      values.push(input.sortOrder);
      sets.push(`sort_order = $${values.length}`);
    }
    if (input.isActive !== undefined) {
      values.push(input.isActive);
      sets.push(`is_active = $${values.length}`);
    }
    if (sets.length === 0) return this.findById(db, id);
    const { rowCount } = await db.query(
      `UPDATE subcategories SET ${sets.join(', ')} WHERE id = $1`,
      values,
    );
    return (rowCount ?? 0) > 0 ? this.findById(db, id) : null;
  },

  /** المنتجات المرتبطة — تمنع الحذف بدل أن تُحذف معه. */
  async countDependents(db: pg.Pool | pg.PoolClient, id: string) {
    const { rows } = await db.query<{ products: string }>(
      'SELECT COUNT(*)::text AS products FROM products WHERE subcategory_id = $1',
      [id],
    );
    return { products: Number(rows[0]?.products ?? 0) };
  },

  async delete(db: pg.Pool | pg.PoolClient, id: string): Promise<boolean> {
    const { rowCount } = await db.query('DELETE FROM subcategories WHERE id = $1', [id]);
    return (rowCount ?? 0) > 0;
  },
};