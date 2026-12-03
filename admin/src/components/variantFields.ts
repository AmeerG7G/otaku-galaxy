import type { ProductVariantDraft, ProductVariantInput } from '../types/products'

/** سقف العقد (§5) — الخادم يرفض ما فوقه. */
export const MAX_VARIANTS = 20
export const MAX_COLOR_NAME = 40
export const MAX_VARIANT_STOCK = 100000
export const MAX_VARIANT_PRICE = 1_000_000_000

/** `#RRGGBB` — يقبل الأحرف الصغيرة في الحقل ويُرسَل بالكبيرة. */
export const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/

/**
 * حالة رفع صورة الصفّ — في المتصفّح وحده (لا تُرسَل). `uploading` يمنع الحفظ
 * حتى يكتمل الرفع؛ `failed` يُبقي الصفّ ليُعاد رفعه أو يُستبدل أو يُحذف.
 */
export type UploadState = 'uploading' | 'failed'

/**
 * لونٌ/تصميمٌ في النموذج.
 *
 * [CRITICAL] `rowKey` هوية الصفّ في المتصفّح وحده (لا تُرسَل): رفعُ صورةٍ
 * يستغرق ثوانيَ، والمسؤول قد يحذف صفاً أو ينقله خلالها — فالصورة تُكتب في
 * الصفّ الذي يحمل المفتاح نفسه **الآن**، لا في الموضع الذي بدأ منه الرفع.
 */
export interface VariantFields {
  rowKey: string
  id?: string
  colorName: string
  colorHex: string
  imageUrl: string
  stock: number | null
  isActive: boolean
  /** السعر الخاص (096) — `null` = يرث سعر المنتج. */
  priceOverride: number | null
  uploadState?: UploadState
  uploadError?: string
}

let rowSeq = 0
export function newRowKey(): string {
  rowSeq += 1
  return `variant-row-${Date.now().toString(36)}-${rowSeq}`
}

export function emptyVariantFields(overrides: Partial<VariantFields> = {}): VariantFields {
  return {
    rowKey: newRowKey(),
    colorName: '',
    colorHex: '',
    imageUrl: '',
    stock: null,
    isActive: true,
    priceOverride: null,
    ...overrides,
  }
}

/**
 * الأسماء التلقائية للتصاميم المضافة بالجملة: «1»، «2»، «3»… تبدأ بعد أكبر
 * رقمٍ مستعمل في المنتج وتتخطّى أي اسمٍ محجوز، فلا يصطدم الجديد بقائم.
 */
export function nextDesignNames(existing: ReadonlyArray<string | null | undefined>, count: number): string[] {
  const taken = new Set(existing.map((name) => colorNameKey(name)))
  const numbers = existing
    .map((name) => (name ?? '').trim())
    .filter((name) => /^\d+$/.test(name))
    .map(Number)
  let next = numbers.length > 0 ? Math.max(...numbers) + 1 : 1
  const names: string[] = []
  while (names.length < count) {
    const candidate = String(next)
    if (!taken.has(candidate)) names.push(candidate)
    next += 1
  }
  return names
}

/** من الخادم إلى النموذج: اللون الناقص حقلٌ فارغ. */
export function variantsToFields(variants: readonly ProductVariantDraft[]): VariantFields[] {
  return variants.map((variant) => ({
    rowKey: variant.id ?? newRowKey(),
    id: variant.id,
    colorName: variant.colorName,
    colorHex: variant.colorHex ?? '',
    imageUrl: variant.imageUrl,
    stock: variant.stock,
    isActive: variant.isActive,
    priceOverride: variant.priceOverride ?? null,
  }))
}

/** من النموذج: قصٌّ كما يقصّ الخادم، والفارغ الاختياري `null`، واللون بأحرف كبيرة. */
export function variantsFromFields(fields: readonly VariantFields[]): ProductVariantDraft[] {
  return fields.map((row) => {
    const hex = (row.colorHex ?? '').trim()
    const price = row.priceOverride
    return {
      ...(row.id ? { id: row.id } : {}),
      colorName: (row.colorName ?? '').trim(),
      colorHex: hex ? hex.toUpperCase() : null,
      imageUrl: (row.imageUrl ?? '').trim(),
      stock: Number(row.stock ?? 0),
      isActive: row.isActive !== false,
      priceOverride: typeof price === 'number' && Number.isFinite(price) ? price : null,
    }
  })
}

/** مفتاح المقارنة في التكرار — قصٌّ وتجاهل حالة الأحرف كما على الخادم. */
export function colorNameKey(name: string | null | undefined): string {
  return (name ?? '').trim().toLocaleLowerCase()
}

/** مجموع مخزون الخيارات **النشطة** — قاعدة الخادم لمخزون المنتج المشتق (§1). */
export function derivedStock(variants: ReadonlyArray<Pick<VariantFields, 'stock' | 'isActive'>>): number {
  return variants.reduce(
    (sum, row) => (row && row.isActive !== false ? sum + Math.max(0, Number(row.stock ?? 0)) : sum),
    0,
  )
}

/**
 * سعر الخيار كما سيُباع (096): الخاص وإلا سعر المنتج — للعرض وحده؛ الخادم
 * يحسب السعر الحقيقي. `null` = المنتج بلا سعرٍ معلن.
 */
export function effectiveVariantPrice(
  row: Pick<VariantFields, 'priceOverride'>,
  basePrice: number | null | undefined,
): number | null {
  if (typeof basePrice !== 'number') return null
  return typeof row.priceOverride === 'number' ? row.priceOverride : basePrice
}

function sameVariant(a: ProductVariantDraft, b: ProductVariantDraft): boolean {
  return (
    (a.id ?? null) === (b.id ?? null) &&
    a.colorName === b.colorName &&
    a.colorHex === b.colorHex &&
    a.imageUrl === b.imageUrl &&
    a.stock === b.stock &&
    a.isActive === b.isActive &&
    (a.priceOverride ?? null) === (b.priceOverride ?? null)
  )
}

/** هل تغيّرت الخيارات (القيم أو الترتيب أو العدد) عن الأساس؟ */
export function variantsChanged(
  next: readonly ProductVariantDraft[],
  base: readonly ProductVariantDraft[],
): boolean {
  if (next.length !== base.length) return true
  return next.some((variant, index) => !sameVariant(variant, base[index]!))
}

/**
 * القائمة الكاملة لـ`PATCH` — كل خيارٍ قائم يحمل `expectedStock`: المخزون الذي
 * فُتحت عليه الصفحة (أو آخر ما قُرئ بعد `STOCK_CHANGED`).
 *
 * [CRITICAL] كل خيارٍ قائم يُرسَل بمخزونه، فبلا `expectedStock` كان تعديلُ اسمِ
 * خيارٍ بعد قبول طلبٍ على خيارٍ آخر يُرجع قطعه المستهلكة إلى البيع. والسعر
 * الخاص يُرسَل صريحاً دائماً (`null` = يرث) فما يراه المسؤول هو ما يُحفظ.
 */
export function variantsPatch(
  variants: readonly ProductVariantDraft[],
  expectedStock: Readonly<Record<string, number>>,
): ProductVariantInput[] {
  return variants.map((variant) => ({
    ...(variant.id ? { id: variant.id } : {}),
    colorName: variant.colorName,
    colorHex: variant.colorHex,
    imageUrl: variant.imageUrl,
    stock: variant.stock,
    ...(variant.id && expectedStock[variant.id] !== undefined
      ? { expectedStock: expectedStock[variant.id] }
      : {}),
    isActive: variant.isActive,
    price: variant.priceOverride ?? null,
  }))
}

/** للإنشاء: لا `id` ولا `expectedStock`؛ السعر الخاص وحده يُرسَل (الغائب يرث). */
export function variantsCreate(variants: readonly ProductVariantDraft[]): ProductVariantInput[] {
  return variants.map((variant) => ({
    colorName: variant.colorName,
    colorHex: variant.colorHex,
    imageUrl: variant.imageUrl,
    stock: variant.stock,
    isActive: variant.isActive,
    ...(variant.priceOverride !== null && variant.priceOverride !== undefined
      ? { price: variant.priceOverride }
      : {}),
  }))
}

/**
 * شرحٌ بالعربية لرموز أخطاء الخيارات (§5) — يظهر ثابتاً فوق زرّ الحفظ مع
 * رسالة الخادم نفسها، فلا يضيع بعد اختفاء الإشعار.
 */
export function variantErrorHint(code: string | null | undefined): string | null {
  switch (code) {
    case 'INVALID_VARIANT':
      return 'أحد الخيارات لم يعد موجوداً لهذا المنتج أو بياناته غير صالحة (الاسم، الصورة، المخزون). أعد فتح المنتج ثم عدّل.'
    case 'DUPLICATE_VARIANT_COLOR':
      return 'اسمٌ مكرّر — لكل خيارٍ اسمٌ مختلف (لا فرق بين الأحرف الكبيرة والصغيرة).'
    case 'STOCK_CHANGED':
      return 'تغيّر مخزون خيارٍ أو أكثر منذ فتح الصفحة (قُبل طلبٌ مثلاً). وُضع المخزون الحالي في الحقول — راجعه ثم احفظ من جديد.'
    case 'STOCK_PER_VARIANT':
      return 'المنتج ذو الخيارات يُدار مخزونه لكل خيارٍ على حدة — لا يُرسَل مخزون المنتج.'
    case 'PRODUCT_HAS_OPEN_ORDERS':
      return 'لا تُضاف أول الخيارات لمنتجٍ عليه طلبات مفتوحة (بانتظار التأكيد، مؤكَّد، قيد التجهيز، خرج للتوصيل). أكمل تلك الطلبات أو ارفضها أولاً.'
    case 'VARIANT_PRICE_WITHOUT_BASE':
      return 'حدّد سعر المنتج أولاً — السعر الخاص لخيارٍ لا يُحفظ لمنتجٍ «يُعلن سعره لاحقاً».'
    default:
      return null
  }
}
