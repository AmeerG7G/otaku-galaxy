import { z } from 'zod';
import { bannerLayoutSchema } from '../utils/bannerLayout.js';
import { GENDERS } from '../types/index.js';
import { newPasswordSchema } from './auth.js';
import { GALAXY_LEVEL_KEYS } from '../domain/galaxyPoints.js';
import {
  MAX_OPTION_NAME_LENGTH,
  MAX_OPTION_VALUE_LENGTH,
  MAX_OPTION_VALUES,
  MAX_PRODUCT_OPTIONS,
} from '../domain/productOptions.js';
import { BIRTHDAY_FILTERS, CUSTOMER_SORTS } from '../repositories/userRepo.js';
import { BANNER_DESTINATIONS, BANNER_PLACEMENTS, NOTIFICATION_TYPES } from '../types/index.js';

/**
 * رابط صورة: إمّا رابط مطلق، أو مسار نسبي تحت /uploads يخدمه الخادم نفسه.
 * النسبي مقبول حتى تبقى الصور صالحة إذا تغيّر أصل الخادم لاحقاً.
 */
const imageUrl = z
  .string()
  .trim()
  .max(500)
  .refine(
    (value) => /^https?:\/\/.+/.test(value) || value.startsWith('/uploads/'),
    'رابط صورة غير صالح',
  );

const idSchema = z.object({ id: z.string().uuid('معرّف غير صالح') });

export const adminProductIdSchema = idSchema;
export const adminCategoryIdSchema = idSchema;
export const adminBannerIdSchema = idSchema;
export const adminGovernorateIdSchema = idSchema;
export const adminUserIdSchema = idSchema;

/**
 * الحالة التي يقصدها المسؤول — «حظر» أو «تفعيل».
 *
 * [CRITICAL] الطلب يحمل **النتيجة المقصودة** لا أمراً بالقلب. طلبٌ بلا نتيجة
 * كان يقلب الحالة الراهنة أياً كانت، فمسؤولان يريان «نشط» ويضغطان «حظر» (أو
 * إعادةُ الضغط بعد مهلة) يُنهيان بحسابٍ **مفعَّل**. الحقل اختياري لنسخة لوحة
 * أقدم لا ترسله (قلبٌ كما كان)، و`z.boolean()` لا `coerce`: `"false"` و`0` و
 * `null` تُرفض ولا تُقرأ نتيجةً.
 */
export const adminUserActiveSchema = z.object({ isActive: z.boolean().optional() });

const price = z.number().positive('السعر يجب أن يكون موجباً').max(1_000_000_000);

/**
 * مبلغ خصم التوصيل عن القطعة الواحدة.
 *
 * غير سالب، وبمنزلتين عشريتين على الأكثر — العمود `NUMERIC(12,2)`، وقيمةٌ
 * أدقّ منه تُقرَّب في القاعدة بصمت فيحفظ المتجر رقماً غير الذي أدخله المسؤول.
 *
 * السقف عند رسوم التوصيل **لا يقع هنا**: الرسوم تختلف بالمحافظة والمنطقة
 * وتتغيّر بعد ضبط المنتج، فالسقف قرارُ وقتِ الطلب لا وقتِ الضبط.
 */
const deliveryPromoAmount = z
  .number()
  .min(0, 'قيمة خصم التوصيل لا يمكن أن تكون سالبة')
  .max(1_000_000)
  .refine(
    (value) => Number.isInteger(Math.round(value * 100)) && value * 100 % 1 === 0,
    'قيمة خصم التوصيل تقبل منزلتين عشريتين على الأكثر',
  );

/**
 * «مفعَّل ⇔ مبلغ موجب» — نفس ثابت قيد القاعدة
 * (`products_delivery_promo_amount_positive`)، مرفوعاً إلى الحدّ ليصل المسؤول
 * سببٌ مفهوم بدل رسالة القيد العامة «قيمة غير صالحة لأحد حقول المنتج».
 *
 * القيد يبقى: هو الحارس الحقيقي، وهذا تحسينُ رسالةٍ لا بديلٌ عنه.
 */
function assertDeliveryPromoCoherent(
  value: { hasDeliveryPromo?: boolean; deliveryPromoAmount?: number },
  ctx: z.RefinementCtx,
): void {
  const { hasDeliveryPromo, deliveryPromoAmount: amount } = value;
  if (hasDeliveryPromo === true && amount !== undefined && amount <= 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['deliveryPromoAmount'],
      message: 'فعّلت خصم التوصيل — أدخل قيمة أكبر من صفر',
    });
  }
  if (hasDeliveryPromo === false && amount !== undefined && amount > 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['deliveryPromoAmount'],
      message: 'خصم التوصيل معطَّل — القيمة يجب أن تكون صفراً',
    });
  }
}

/** موعد التوفر القادم (إن حدّده المسؤول) — ISO 8601؛ null يفرّغه. */
const restockAt = z
  .string()
  .datetime({ offset: true, message: 'تاريخ توفر غير صالح' })
  .nullable()
  .optional();

/**
 * مواعيد الجدولة (100) — ISO 8601 **بإزاحته** (اللوحة تُرسل توقيت بغداد +03:00)؛
 * `null` يمسح الموعد (يظهر/يُباع فوراً)، والغائب لا يُمسّ.
 */
function scheduleInstant(label: string) {
  return z
    .string()
    .datetime({ offset: true, message: `${label} غير صالح` })
    .nullable()
    .optional();
}

/** البيع لا يسبق الظهور — حين يصل الموعدان معاً؛ وإلا يفحصه الخادم مع المحفوظ. */
function assertScheduleOrder(
  value: { publishAt?: string | null; availableForSaleAt?: string | null },
  ctx: z.RefinementCtx,
) {
  if (
    value.publishAt &&
    value.availableForSaleAt &&
    Date.parse(value.availableForSaleAt) < Date.parse(value.publishAt)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['availableForSaleAt'],
      message: 'موعد البيع لا يسبق موعد الظهور',
    });
  }
}

/**
 * محتوى المنتج بلغتين — أربعة حقول مستقلة يكتبها المسؤول بيده (066).
 *
 * الاسم: ٢..١٢٠ حرفاً بعد القصّ — **سقف القاعدة نفسه** (`products_name_check`
 * للعربي، وقيد `name_ckb` من ٠٤٦ للكردي). كان المدقّق يقبل ١٥٠ فيمرّ اسمٌ من
 * ١٣٠ حرفاً ثم يرفضه القيد برسالةٍ عامّة لا تقول أيَّ حقل. الحدّ عند الحدّ.
 *
 * الوصف: غير فارغ بعد القصّ، ٣٠٠٠ حرف كحدٍّ أقصى.
 *
 * `trim()` يسبق الحدّ الأدنى، فالمسافات وحدها تُرفض بالرسالة نفسها. لا قيد
 * على الحروف: عربية، كردية (ێ ۆ ڵ ڕ ە)، أرقام، لاتينية — النصّ يُحفظ كما كُتب.
 * والرسالة الأولى وحدها تصل المسؤول (`parse`)، فكل رسالة تسمّي حقلها ولغته.
 */
function contentName(language: 'العربية' | 'الكردية') {
  const required = `اسم المنتج ب${language} مطلوب`;
  return z
    .string({ error: required })
    .trim()
    .min(1, required)
    .min(2, `اسم المنتج ب${language} قصير جداً (حرفان كحد أدنى)`)
    .max(120, `اسم المنتج ب${language} طويل جداً (١٢٠ حرفاً كحد أقصى)`);
}

function contentDescription(language: 'العربية' | 'الكردية') {
  const required = `وصف المنتج ب${language} مطلوب`;
  return z
    .string({ error: required })
    .trim()
    .min(1, required)
    .max(3000, `وصف المنتج ب${language} طويل جداً (٣٠٠٠ حرف كحد أقصى)`);
}

/**
 * ترجمةٌ كردية **اختيارية** لحقلٍ عربيّ (أعمدة `*_ckb` من 046، كلّها تقبل NULL).
 *
 * [PRODUCT] (المالك، 2026-10-26) الكردية لا تمنع إنشاءً ولا تعديلاً: العربية
 * تبقى الإلزامية، والكردية الناقصة يعرض مكانها النصّ العربي (`pickLocalized`).
 * - غائب = لا تغيير (التعديل لا يمسّ ترجمةً محفوظة).
 * - `null` أو نصٌّ فارغ بعد القصّ = «لا ترجمة» ← NULL (القيود لا تقبل نصّاً فارغاً).
 * - غير ذلك: حدودُ الحقل العربي نفسها، ورسائلُ تسمّي الحقل ولغته.
 * لا ترجمة تُخترع ولا تُنسخ من العربية.
 */
export function optionalKurdish(label: string, { min = 1, max }: { min?: number; max: number }) {
  return z
    .string({ error: `${label} بالكردية يجب أن يكون نصاً` })
    .trim()
    .max(max, `${label} بالكردية طويل جداً (${max} حرفاً كحد أقصى)`)
    .refine(
      (value) => value.length === 0 || value.length >= min,
      `${label} بالكردية قصير جداً (${min === 2 ? 'حرفان' : `${min} أحرف`} كحد أدنى)`,
    )
    .nullable()
    .optional()
    .transform((value) => (value === undefined ? undefined : value || null));
}

/**
 * [CRITICAL] `name`/`description` لم يعودا مفتاحَي كتابة: الاسم صار أربعة
 * حقولٍ صريحة. `zod` يُسقط المفتاح المجهول بصمت، فنسخةُ لوحةٍ قديمة مخبّأة في
 * متصفّح كانت سترسل `name` معدَّلاً فيُحذف، ويقول الخادم «تم الحفظ» والاسم لم
 * يتغيّر. رفضٌ صريح يسمّي البديل خيرٌ من حفظٍ كاذب.
 */
function retiredKey(replacement: string) {
  return z
    .unknown()
    .refine(() => false, {
      message: `هذا الحقل لم يعد مقبولاً — حدّث لوحة التحكم (استعمل ${replacement})`,
    })
    .optional();
}

/**
 * [I18N] حقلٌ كرديٌّ لمحتوى تجاري — **متقاعد** (2026-11-23): المنتجات
 * وتصاميمها وخياراتها والأقسام والبنرات عربيةٌ وحدها، ولغة الواجهة لا تغيّرها.
 *
 * رفضٌ صريح لا إسقاطٌ صامت: `zod` كان سيحذف المفتاح فتقول لوحةٌ قديمة «تم
 * الحفظ» والترجمة لم تُكتب. أعمدة `*_ckb` باقية في القاعدة ببياناتها ولا
 * تُكتب. (المحافظات والمناطق بيانات توصيل مرجعية — كرديّتها باقية.)
 */
function retiredKurdish() {
  return z
    .unknown()
    .refine(() => false, {
      message: 'المحتوى الكردي لم يعد مدعوماً — المحتوى التجاري بالعربية فقط. حدّث لوحة التحكم',
    })
    .optional();
}

/**
 * خيارات المنتج — حدودها في `domain/productOptions.ts` لأن سقف `optionValue`
 * في العربة مشتقٌّ منها: ما تقبله اللوحة هنا هو ما يجب أن تقبله العربة.
 *
 * عربيةٌ وحدها (2026-11-23): `nameCkb`/`valuesCkb` مرفوضان صراحةً. ترجمةٌ
 * محفوظة قبل التقاعد تبقى خاملةً في القاعدة (`replaceProductOptions`).
 */
const productOptions = z
  .array(
    z
      .object({
        name: z
          .string()
          .trim()
          .min(1, 'اسم الخيار مطلوب')
          .max(MAX_OPTION_NAME_LENGTH, `اسم الخيار طويل جداً (${MAX_OPTION_NAME_LENGTH} حرفاً كحد أقصى)`),
        values: z
          .array(
            z
              .string()
              .trim()
              .min(1, 'قيمة الخيار مطلوبة')
              .max(MAX_OPTION_VALUE_LENGTH, `قيمة الخيار طويلة جداً (${MAX_OPTION_VALUE_LENGTH} حرفاً كحد أقصى)`),
          )
          .min(1, 'أضف قيمةً واحدة على الأقل لكل خيار')
          .max(MAX_OPTION_VALUES, `${MAX_OPTION_VALUES} قيمة كحد أقصى لكل خيار`),
        nameCkb: retiredKurdish(),
        valuesCkb: retiredKurdish(),
      })
      .transform(({ nameCkb: _nameCkb, valuesCkb: _valuesCkb, ...option }) => option),
  )
  .max(MAX_PRODUCT_OPTIONS, `${MAX_PRODUCT_OPTIONS} خيارات كحد أقصى للمنتج`);

/** حدّ ألوان/تصاميم المنتج (087). */
export const MAX_PRODUCT_VARIANTS = 20;

/**
 * لونٌ أو تصميمٌ من خيارات المنتج (087) — كما تكتبه اللوحة. العقد:
 * docs/staging/color-variants-contract.md §5.
 *
 * الاسم عربيٌّ إلزامي (الكردي متقاعد، 2026-11-23)؛ لون العيّنة اختياري بصيغة
 * `#RRGGBB` ويُحفظ بحروفٍ كبيرة؛ الصورة إلزامية بقاعدة صور المنتج نفسها.
 * `price` (096): سعرٌ خاص لهذا الخيار، `null` = يرث سعر المنتج، والغائب = لا
 * يُمسّ (الجديد يرث).
 */
const variantInput = z.object({
  id: z.string().uuid('معرّف لون غير صالح').optional(),
  colorName: z
    .string({ error: 'اسم اللون مطلوب' })
    .trim()
    .min(1, 'اسم اللون مطلوب')
    .max(40, 'اسم اللون طويل جداً (40 حرفاً كحد أقصى)'),
  colorNameCkb: retiredKurdish(),
  colorHex: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .refine((value) => /^#[0-9A-F]{6}$/.test(value), 'لون العيّنة يجب أن يكون بصيغة #RRGGBB')
    .nullable()
    .optional(),
  imageUrl,
  stock: z.number().int().min(0).max(100000),
  /** مخزون اللون الذي فُتحت عليه الصفحة — فحصٌ تحت القفل (`STOCK_CHANGED`) لا قيمة تُكتب. */
  expectedStock: z.number().int().min(0).max(100000).optional(),
  isActive: z.boolean().optional(),
  price: z
    .number({ error: 'سعر التصميم يجب أن يكون رقماً' })
    .positive('سعر التصميم يجب أن يكون أكبر من صفر')
    .max(1_000_000_000, 'سعر التصميم أكبر من المسموح')
    .nullable()
    .optional(),
}).transform(({ colorNameCkb: _colorNameCkb, ...variant }) => variant);

/**
 * ما تمثّله خيارات المنتج (090): لون أو تصميم أو مقاس — يسمّي محدّد الخيار
 * للزبون. الغائب عند الإنشاء = `color`، وعند التعديل لا يُمسّ.
 */
const variantKind = z.enum(['color', 'design', 'size'], { message: 'نوع الخيارات غير معروف' });

const productVariants = z
  .array(variantInput)
  .max(MAX_PRODUCT_VARIANTS, `${MAX_PRODUCT_VARIANTS} تصميماً كحد أقصى للمنتج`);

/** خيارٌ لمنتجٍ جديد: بلا معرّف ولا مخزونٍ متوقَّع. */
const newVariantInput = variantInput.refine(
  (variant) => variant.id === undefined && variant.expectedStock === undefined,
  { message: 'خيارٌ جديد لا يحمل معرّفاً ولا مخزوناً متوقَّعاً' },
);

export const adminProductCreateSchema = z.object({
  nameAr: contentName('العربية'),
  descriptionAr: contentDescription('العربية'),
  // المحتوى التجاري عربيٌّ وحده (2026-11-23).
  nameCkb: retiredKurdish(),
  descriptionCkb: retiredKurdish(),
  name: retiredKey('nameAr'),
  description: retiredKey('descriptionAr'),
  /**
   * `null` صريحة = «السعر يُعلن قريباً» (084): يُعرض ولا يُشترى. الحقل يبقى
   * إلزامياً — غيابُه خطأ في العميل لا «بلا سعر» — والصفر مرفوض كما كان.
   */
  price: price.nullable(),
  /**
   * سعر قطعتين من المنتج نفسه (085) — اختياري، والغائب = لا عرض. العرض الحقيقي
   * (بين سعر القطعة وضعفه، ولا عرض بلا سعر) تفرضه القاعدة: `INVALID_PAIR_PRICE`.
   */
  pairPrice: price.nullable().optional(),
  variantKind: variantKind.optional(),
  categoryId: z.string().uuid('معرّف قسم غير صالح'),
  subcategoryId: z.string().uuid('معرّف قسم فرعي غير صالح').nullable().optional(),
  /** إلزامي لمنتجٍ بلا ألوان؛ لمنتجٍ بألوان يُرفض (`STOCK_PER_VARIANT`) — المخزون لكل لون. */
  stock: z.number().int().min(0).max(100000).optional(),
  images: z.array(imageUrl).max(10).default([]),
  options: productOptions.default([]),
  /** ألوان/تصاميم المنتج (087) — لا `id` ولا `expectedStock` لمنتجٍ جديد. */
  variants: z.array(newVariantInput)
    .max(MAX_PRODUCT_VARIANTS, `${MAX_PRODUCT_VARIANTS} تصميماً كحد أقصى للمنتج`)
    .default([]),
  isOffer: z.boolean().default(false),
  isSelected: z.boolean().default(false),
  /** السعر قبل الخصم — يجب أن يكون أعلى من السعر الحالي (تتحقق القاعدة أيضاً). */
  previousPrice: z.number().positive().max(1_000_000_000).nullable().optional(),
  hasDeliveryPromo: z.boolean().default(false),
  /** قيمة خصم التوصيل عن كل قطعة — إلزامية موجبة متى فُعِّل الترويج. */
  deliveryPromoAmount: deliveryPromoAmount.default(0),
  franchiseIds: z.array(z.string().uuid('معرّف أنمي غير صالح')).max(20).default([]),
  restockAt,
  /** `false` = مسودّة مخفية (100)؛ الغائب = فعّال كما كان. */
  isActive: z.boolean().optional(),
  /** موعد الظهور (100) — الغائب/`null` = يظهر متى كان فعّالاً. */
  publishAt: scheduleInstant('موعد الظهور'),
  /** موعد فتح البيع (100) — الغائب/`null` = يُباع متى ظهر. */
  availableForSaleAt: scheduleInstant('موعد البيع'),
})
  .superRefine(assertDeliveryPromoCoherent)
  .superRefine(assertScheduleOrder)
  .refine((value) => value.variants.length > 0 || value.stock !== undefined, {
    message: 'المخزون مطلوب',
    path: ['stock'],
  });

/**
 * شكل التحديث يختلف عن الإنشاء:
 * الإنشاء يملأ القيم الافتراضية (صور/خيارات فارغة…)؛ أما التحديث فيجب أن يكون
 * «حاضر الوعي» — الحقل الغائب يبقى كما هو في قاعدة البيانات، والحقل الموجود
 * (حتى لو مصفوفة فارغة) يُطبَّق كما هو. اعتماداً على createSchema.partial()
 * كان يُعيد ملء الافتراضات ([]) عند غياب الحقل فيمسح البيانات — خلل موثّق.
 */
export const adminProductUpdateSchema = z.object({
  // الحقل الغائب لا يُمسّ؛ العربية الحاضرة نصٌّ غير فارغ (لا تُفرَّغ).
  // الكردية متقاعدة (2026-11-23).
  nameAr: contentName('العربية').optional(),
  descriptionAr: contentDescription('العربية').optional(),
  nameCkb: retiredKurdish(),
  descriptionCkb: retiredKurdish(),
  name: retiredKey('nameAr'),
  description: retiredKey('descriptionAr'),
  /** `null` يعيد المنتج «قريباً» بلا سعر (084)؛ الغائب لا يُمسّ. */
  price: price.nullable().optional(),
  /** `null` يزيل عرض القطعتين (085)؛ الغائب لا يُمسّ. */
  pairPrice: price.nullable().optional(),
  variantKind: variantKind.optional(),
  categoryId: z.string().uuid('معرّف قسم غير صالح').optional(),
  subcategoryId: z.string().uuid('معرّف قسم فرعي غير صالح').nullable().optional(),
  stock: z.number().int().min(0).max(100000).optional(),
  /**
   * المخزون الذي فُتحت عليه صفحة التعديل — فحصٌ لا قيمة تُكتب.
   *
   * [CRITICAL] `stock` قيمةٌ مطلقة، فحفظُ صفحةٍ فُتحت قبل قبول طلبٍ كان يُرجع
   * القطع التي استهلكها القبول إلى البيع. مع هذا الحقل يقارن الخادم المخزون
   * الحالي تحت القفل ويرفض بـ409 `STOCK_CHANGED` إن اختلف. غيابه (لوحةٌ أقدم)
   * يُبقي السلوك القديم: القيمة المطلقة تُكتب كما هي.
   */
  expectedStock: z.number().int().min(0).max(100000).optional(),
  images: z.array(imageUrl).max(10).optional(),
  options: productOptions.optional(),
  /**
   * ألوان المنتج (087): الغائب لا يُمسّ؛ الحاضر القائمةُ **كاملة** بترتيبها.
   * لونٌ قائم يُرسل بمعرّفه، ولونٌ غاب عنها يُحذف إن لم يُطلب قط وإلا يُوقف.
   */
  variants: productVariants.optional(),
  isOffer: z.boolean().optional(),
  isSelected: z.boolean().optional(),
  isActive: z.boolean().optional(),
  // [CRITICAL] لا `rating` ولا `reviewCount` هنا: قيمتان مشتقّتان من التقييمات
  // المنشورة (زناد `refresh_product_rating` في هجرة 009). كانتا مقبولتين،
  // وصفحة التعديل تعيد إرسال ما عرضته، فأي تقييم يُنشر بين فتح الصفحة
  // وحفظها كان يُمحى بقيمةٍ قديمة. `zod` يُسقط المفتاحين إن أُرسلا.
  previousPrice: z.number().positive().max(1_000_000_000).nullable().optional(),
  hasDeliveryPromo: z.boolean().optional(),
  deliveryPromoAmount: deliveryPromoAmount.optional(),
  franchiseIds: z.array(z.string().uuid('معرّف أنمي غير صالح')).max(20).optional(),
  restockAt,
  /** الجدولة (100): كلٌّ مستقلّ؛ `null` يمسح، والغائب لا يُمسّ. */
  publishAt: scheduleInstant('موعد الظهور'),
  availableForSaleAt: scheduleInstant('موعد البيع'),
})
  .superRefine(assertDeliveryPromoCoherent)
  .superRefine(assertScheduleOrder)
  .refine((value) => value.expectedStock === undefined || value.stock !== undefined, {
    message: 'المخزون المتوقَّع يُرسل مع المخزون الجديد فقط',
    path: ['expectedStock'],
  });

/**
 * «العروض» — علَما العرض والاختيار وحدهما (STEP 64).
 *
 * [SECURITY] مسارٌ ضيّق لصلاحية «العروض»: كانت الصفحة تكتب عبر
 * `PATCH /products/:id` الكامل، فمن يملك العروض يعدّل السعر والمخزون والصور.
 * `strictObject` يرفض أي حقلٍ آخر بدل أن يُسقطه.
 */
export const adminOfferFlagsSchema = z
  .strictObject({
    isOffer: z.boolean().optional(),
    isSelected: z.boolean().optional(),
  })
  .refine((v) => v.isOffer !== undefined || v.isSelected !== undefined, {
    message: 'لا تغيير في الطلب',
  });

/**
 * إجراءات النشر اليدوية (100) — مسارٌ ضيّق بلا حقولٍ أخرى:
 *   publish_now — يُظهر المنتج الآن (فعّال، وموعد الظهور الآن إن كان لاحقاً).
 *   hide        — يُخفيه (موقوف)؛ المواعيد تبقى كما هي.
 *   start_sale  — يفتح البيع الآن متى اكتملت شروطه، وإلا ٤٠٩ بالأسباب.
 */
export const adminProductPublicationSchema = z.strictObject({
  action: z.enum(['publish_now', 'hide', 'start_sale'], { error: 'إجراء نشر غير معروف' }),
});

/** «طلبات التوفر» — موعد التوفر وحده؛ `null` يمسحه. */
export const adminRestockScheduleSchema = z.strictObject({
  restockAt: z
    .string()
    .datetime({ offset: true, message: 'تاريخ توفر غير صالح' })
    .nullable(),
});

/** اسمٌ عربيّ لقسمٍ أو محافظة — ٢..٦٠، برسالةٍ عربية تسمّي الحقل. */
function arabicName(label: string, max = 60) {
  return z
    .string({ error: `${label} مطلوب` })
    .trim()
    .min(2, `${label} قصير جداً (حرفان كحد أدنى)`)
    .max(max, `${label} طويل جداً (${max} حرفاً كحد أقصى)`);
}

const adminSortOrder = z
  .number({ error: 'الترتيب يجب أن يكون رقماً' })
  .int('الترتيب يجب أن يكون عدداً صحيحاً')
  .min(0, 'الترتيب لا يكون سالباً')
  .max(1000, 'الترتيب ١٠٠٠ كحد أقصى');

const adminIsActive = z.boolean({ error: 'حالة التفعيل غير صالحة' });

export const adminCategorySchema = z.object({
  name: arabicName('اسم القسم'),
  nameCkb: retiredKurdish(),
  imageUrl: imageUrl.nullable().optional(),
  sortOrder: adminSortOrder.optional(),
  isActive: adminIsActive.optional(),
});

export const adminSubcategorySchema = z.object({
  categoryId: z.string().uuid('معرّف قسم غير صالح'),
  name: arabicName('اسم القسم الفرعي'),
  nameCkb: retiredKurdish(),
  sortOrder: adminSortOrder.optional(),
});

/**
 * نصّ البنر العربي — عنوانٌ أو سطرٌ ثانٍ (067).
 *
 * اختياري: بنرٌ بصورةٍ وحدها مشروع. الغياب = «لا تغيير» في التعديل؛ `null` أو
 * الفراغ أو المسافات وحدها = «لا نصّ». الكردية متقاعدة (2026-11-23).
 */
function bannerText(kind: 'title' | 'subtitle', language: 'العربية') {
  const label = kind === 'title' ? 'عنوان البنر' : 'السطر الثاني';
  const max = kind === 'title' ? 120 : 160;
  return z
    .string({ error: `${label} ب${language} يجب أن يكون نصاً` })
    .trim()
    .max(max, `${label} ب${language} طويل جداً (${max} حرفاً كحد أقصى)`)
    .nullable()
    .optional()
    .transform((value) => (value === undefined ? undefined : value || null));
}

const bannerContent = {
  titleAr: bannerText('title', 'العربية'),
  subtitleAr: bannerText('subtitle', 'العربية'),
  titleCkb: retiredKurdish(),
  subtitleCkb: retiredKurdish(),
  // مفتاحا الكتابة القديمان: `zod` كان سيُسقطهما بصمت فتقول لوحةٌ قديمة
  // «تم الحفظ» والنصّ لم يتغيّر — رفضٌ يسمّي البديل (نفس قاعدة المنتج).
  title: retiredKey('titleAr'),
  subtitle: retiredKey('subtitleAr'),
};

export const adminBannerSchema = z.object({
  imageUrl,
  ...bannerContent,
  placement: z.enum(BANNER_PLACEMENTS).default('promo'),
  destinationType: z.enum(BANNER_DESTINATIONS).default('none'),
  destinationValue: z.string().trim().max(80).nullable().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});

/**
 * تعديل بنر — **لا قيم افتراضية هنا**.
 *
 * [CRITICAL] `adminBannerSchema.partial()` لا يكفي: `.partial()` في Zod لا
 * يُلغي `.default()`، فالحقل الغائب يُملأ بالافتراضي بدل أن يُترك وشأنه.
 * عملياً كان تعديلُ صورة البنر وحدها يعيد `destinationType` إلى `none`
 * ويترك `destinationValue` كما هو — أي بنر بوجهة معطوبة وحالة متناقضة،
 * بلا أي خطأ يكشف ما جرى.
 *
 * لذلك يُبنى مخطط التعديل صراحةً: كل حقل اختياري وبلا افتراضي، فالغياب
 * يعني «لا تغيير» كما ينبغي في PATCH.
 */
/**
 * موضع صورة بنر البطل وحجمها (101) — من محرّر السحب في لوحة التحكم.
 *
 * نِسَبٌ لا بكسلات (معنى كل قيمة في الهجرة). الحدود نفسها حدود قيد القاعدة،
 * فالخطأ يصل المسؤول رسالةً عربية لا خطأ قاعدةٍ خام. `null` = العودة للموضع
 * الافتراضي. مفتاحٌ مجهول داخل الكائن يُرفض بدل أن يُسقط بصمت.
 */
const artFraction = (label: string) =>
  z
    .number({ error: `${label} يجب أن يكون رقماً` })
    .min(0, `${label} بين 0 و1`)
    .max(1, `${label} بين 0 و1`);

export const ART_SCALE_MIN = 0.5;
export const ART_SCALE_MAX = 2;

const bannerArtPlacement = z
  .object({
    x: artFraction('الموضع الأفقي للصورة'),
    y: artFraction('الموضع العمودي للصورة'),
    scale: z
      .number({ error: 'حجم الصورة يجب أن يكون رقماً' })
      .min(ART_SCALE_MIN, `حجم الصورة بين ${ART_SCALE_MIN} و${ART_SCALE_MAX}`)
      .max(ART_SCALE_MAX, `حجم الصورة بين ${ART_SCALE_MIN} و${ART_SCALE_MAX}`),
  })
  .strict();

export const adminBannerUpdateSchema = z.object({
  imageUrl: imageUrl.optional(),
  ...bannerContent,
  placement: z.enum(BANNER_PLACEMENTS).optional(),
  destinationType: z.enum(BANNER_DESTINATIONS).optional(),
  destinationValue: z.string().trim().max(80).nullable().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  isActive: z.boolean().optional(),
  artPlacement: bannerArtPlacement.nullable().optional(),
  /**
   * التصميم الحرّ (105) — البنية هنا، وحدود لوحة الموضع في الخدمة (تعتمد على
   * موضع البنر). التداخل بين النصّ والصورة مسموح. `null` = العودة للرسم القائم.
   */
  layout: bannerLayoutSchema.nullable().optional(),
});

export const adminGovernorateSchema = z.object({
  name: arabicName('اسم المحافظة'),
  nameCkb: optionalKurdish('اسم المحافظة', { min: 2, max: 60 }),
  deliveryFee: z
    .number({ error: 'رسوم التوصيل يجب أن تكون رقماً' })
    .min(0, 'رسوم التوصيل لا تكون سالبة')
    .max(10_000_000, 'رسوم التوصيل أكبر من المسموح'),
  isActive: adminIsActive.optional(),
});

/** تعديل قسم فرعي — القسم الأب لا يتغيّر بعد الإنشاء. */
export const adminSubcategoryUpdateSchema = z.object({
  name: arabicName('اسم القسم الفرعي').optional(),
  nameCkb: retiredKurdish(),
  sortOrder: adminSortOrder.optional(),
  isActive: adminIsActive.optional(),
});

export const adminSubcategoryIdSchema = idSchema;

/**
 * ترتيبٌ كامل لأقسامٍ أو لفرعيّات قسمٍ واحد — بالسحب في اللوحة (2026-11-03).
 *
 * القائمة **كلها** بترتيبها الجديد، لا موضعٌ مفرد: الخادم يقارنها بالمجموعة
 * الفعلية تحت قفل، فلا يُحفظ ترتيبٌ مبنيّ على قائمةٍ قديمة. المكرَّر مرفوض هنا.
 */
export const adminOrderedIdsSchema = z.object({
  ids: z
    .array(z.string().uuid('معرّف غير صالح'), { error: 'قائمة الترتيب غير صالحة' })
    .min(1, 'قائمة الترتيب فارغة')
    .max(1000, 'قائمة الترتيب طويلة جداً')
    .refine((ids) => new Set(ids).size === ids.length, 'معرّفٌ مكرّر في قائمة الترتيب'),
});

/** ترشيح الإشعارات في لوحة التحكم. */
export const adminNotificationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  // القائمة المعتمدة نفسها (`NOTIFICATION_TYPES`) لا نسخةٌ مكتوبة هنا: نسخةٌ
  // من ثمانية أنواع كانت تجعل ترشيح «مزيّة» و«موعد توفر» يُرفض بـ٤٠٠.
  type: z.enum(NOTIFICATION_TYPES).optional(),
  userId: z.string().uuid('معرّف مستخدم غير صالح').optional(),
  // نصّ لأن الاستعلام يصل كسلسلة: 'true' / 'false' / غياب = الكل.
  read: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
});

/** معرّف عميل لمسار النقاط. */
export const adminCustomerIdSchema = idSchema;

// [NOTE] حُذف `adminBusinessSettingsSchema` و`businessSettingValue`.
//
// لم تبقَ إعدادات أعمال رقمية تُكتب من اللوحة، فمدقّقٌ لجسم طلبٍ لا وجود
// لمساره يوحي بقدرةٍ أُزيلت.

// ── إنشاء المنتجات بالجملة (STEP 100) ──

/** سقف الدفعة الواحدة — المتطلَّب ٨٠ منتجاً، والقاعدة تفرضه أيضاً (108). */
export const MAX_BULK_PRODUCTS = 80;
/** سقف صور المنتج الواحد — نفس سقف الإنشاء الفردي (`images.max(10)`). */
export const MAX_PRODUCT_IMAGES = 10;

/**
 * بندٌ واحد = منتجٌ مستقلّ تماماً. القواعد نفسها للإنشاء الفردي (الاسم، الوصف،
 * السعر، المخزون، مرجع الصورة)، مع فرقين مقصودين:
 *   • الصورة الأولى (الرئيسية) **إلزامية** — منتجٌ بالجملة بلا صورته لا معنى له.
 *   • السعر إلزاميّ موجب — «السعر يُعلن قريباً» يُنشأ فردياً لا بالجملة.
 * `strict`: مفتاحٌ مجهول (خيارات، ألوان، كردي…) يُرفض بدل أن يُسقط بصمت.
 */
const bulkProductItem = z
  .object({
    nameAr: contentName('العربية'),
    descriptionAr: contentDescription('العربية'),
    price,
    stock: z.number({ error: 'المخزون مطلوب' }).int('المخزون عددٌ صحيح').min(0).max(100000),
    images: z
      .array(imageUrl)
      .min(1, 'الصورة الرئيسية مطلوبة')
      .max(MAX_PRODUCT_IMAGES, `${MAX_PRODUCT_IMAGES} صور كحد أقصى للمنتج`),
  })
  .strict();

/**
 * `POST /api/admin/products/bulk` — حتى ٨٠ منتجاً مستقلاً بقسمٍ واحد وإعداد نشرٍ
 * واحد للدفعة. الجدولة **نفسها** للإنشاء الفردي (100): الأعمدة والمدقّقات و
 * `assertScheduleOrder`؛ لا آلية ثانية.
 */
export const adminProductBulkCreateSchema = z
  .object({
    categoryId: z.string().uuid('معرّف قسم غير صالح'),
    subcategoryId: z.string().uuid('معرّف قسم فرعي غير صالح').nullable().optional(),
    /** `false` = الدفعة كلها مسودّة مخفية؛ الغائب = فعّالة. */
    isActive: z.boolean().optional(),
    publishAt: scheduleInstant('موعد الظهور'),
    availableForSaleAt: scheduleInstant('موعد البيع'),
    items: z
      .array(bulkProductItem)
      .min(1, 'أضف منتجاً واحداً على الأقل')
      .max(MAX_BULK_PRODUCTS, `${MAX_BULK_PRODUCTS} منتجاً كحد أقصى في الدفعة الواحدة`),
  })
  .strict()
  .superRefine(assertScheduleOrder);

export type AdminProductBulkCreateInput = z.infer<typeof adminProductBulkCreateSchema>;

export type AdminProductCreateInput = z.infer<typeof adminProductCreateSchema>;
export type AdminProductUpdateInput = z.infer<typeof adminProductUpdateSchema>;
export type AdminBannerInput = z.infer<typeof adminBannerSchema>;

// ── الزبائن وأعياد الميلاد ──

/** «true»/«false» من سلسلة استعلام، أو غياب يعني «بلا ترشيح». */
const optionalBoolean = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => (value === undefined ? undefined : value === 'true'));

export const adminCustomersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().min(1).max(80).optional(),
  isActive: optionalBoolean,
  hasBirthday: optionalBoolean,
  hasOrders: optionalBoolean,
  minPoints: z.coerce.number().int().min(0).optional(),
  maxPoints: z.coerce.number().int().min(0).optional(),
  /**
   * ترشيح بالجنس — ذكر أو أنثى فقط.
   *
   * [STEP 66] للمتجر جنسان (قيد `users.gender` منذ الهجرة ٠٤٠). كان هنا
   * `unknown` ثالثاً يرشّح الحسابات القديمة التي لم تُسأل (`NULL`) — فبدا في
   * اللوحة خيارُ «غير محدد» جنساً ثالثاً. `NULL` غيابُ قيمة لا فئة: يظهر
   * «—» في الصفّ ويدخل المجموع، ولا يُرشَّح به ولا يُعدّ وحده.
   *
   * قيمةٌ خارجه تُرفض عند الحدّ بدل أن تُتجاهل بصمت: مسؤولٌ كتب `Male` يجب
   * أن يرى الرفض لا قائمةً كاملة يظنّها مرشَّحة.
   */
  gender: z.enum(GENDERS).optional(),
  /** ترشيح بمستوى المجرّة — يُحوَّل إلى مدى نقاط في القاعدة. */
  levelKey: z.enum(GALAXY_LEVEL_KEYS).optional(),
  sort: z.enum(CUSTOMER_SORTS).optional(),
});

// ═══ طلبات الحساب ═══

export const adminAccountRequestIdSchema = idSchema;

export const adminAccountRequestsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  kind: z.enum(['registration', 'password_reset']).optional(),
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
  search: z.string().trim().min(1).max(80).optional(),
});

/** ملاحظة المسؤول عند الحسم — اختيارية، تبقى في السجل. */
export const adminResolveRequestSchema = z.object({
  note: z.string().trim().max(500).optional(),
});

/**
 * كلمة المرور الجديدة التي يضعها المسؤول — نفس قواعد التسجيل بالمخطّط نفسه.
 *
 * [CRITICAL] لا حقل «مؤقّتة» ولا «يجب تغييرها»: هذه كلمة المرور الدائمة.
 * `requestId` اختياري ويُربط بالحساب في الخدمة — لا يُخوِّل وحده شيئاً.
 */
export const adminSetCustomerPasswordSchema = z.object({
  // [SECURITY] المخطّط المشترك لا نسخةٌ منه: النسخة كانت `max(200)` حرفاً،
  // فكلمةٌ أطول من ٧٢ بايتاً تُقتطع بصمت في bcrypt.
  newPassword: newPasswordSchema,
  requestId: z.string().uuid('معرّف غير صالح').optional(),
  note: z.string().trim().max(500).optional(),
});

/**
 * إكمال جنس حسابٍ قديم (D5) — ذكر أو أنثى فقط، ولمرةٍ واحدة.
 *
 * يُستعمل بعد تحقّق المسؤول عبر واتساب من صاحب الحساب نفسه. لا يغيّر جنساً
 * مضبوطاً (الخدمة ترفض)، ولا يقبل حقلاً غير معروف.
 */
export const adminCustomerGenderSchema = z
  .object({ gender: z.enum(GENDERS, { message: 'اختر ذكراً أو أنثى' }) })
  .strict();

/**
 * تصحيح تاريخ ميلادٍ محفوظ (STEP 76 D1) — المسؤول وحده، بسببٍ يُسجَّل.
 * صحة اليوم داخل الشهر تُفحص في الخدمة (`isValidDayForMonth`) كما للزبون.
 */
export const adminCustomerBirthdaySchema = z
  .object({
    day: z.number({ message: 'اليوم مطلوب' }).int('اليوم غير صالح').min(1, 'اليوم غير صالح').max(31, 'اليوم غير صالح'),
    month: z.number({ message: 'الشهر مطلوب' }).int('الشهر غير صالح').min(1, 'الشهر غير صالح').max(12, 'الشهر غير صالح'),
    reason: z.string({ message: 'سبب التصحيح مطلوب' }).trim().min(3, 'اكتب سبب التصحيح').max(200, 'السبب أطول من ٢٠٠ حرف'),
  })
  .strict();

/**
 * تعليم حساب زبونٍ داخلياً/اختبارياً (D2) — يُخرج طلباته من تحليلات المتجر.
 *
 * السبب مطلوب ويُحفظ في سجلّ النشاط: التعليم يغيّر أرقام الأشهر المفتوحة.
 */
/** حذف حساب زبون من اللوحة — كلمة مرور المسؤول الأعلى الآن، وسببٌ اختياري. */
export const adminDeleteCustomerSchema = z
  .object({
    password: z.string().min(1, 'أدخل كلمة مرورك').max(200),
    reason: z.string().max(500, 'السبب طويل — 500 حرف على الأكثر').nullish(),
  })
  .strict();

export const adminCustomerInternalSchema = z
  .object({
    isInternal: z.boolean({ message: 'حدّد هل الحساب داخلي' }),
    reason: z.string().trim().min(3, 'اكتب سبباً واضحاً').max(200, 'السبب طويل جداً'),
  })
  .strict();

/**
 * تكلفة شراء جديدة للمنتج (D1) — رقمٌ موجب بدينار العراق، منزلتان عشريتان كحدٍّ
 * أقصى. لا تأريخ في الطلب: الخادم يختم وقت الإدخال، ولا تأريخ رجعي.
 */
export const adminProductCostSchema = z
  .object({
    unitCost: z
      .number({ message: 'أدخل تكلفة صحيحة' })
      .positive('التكلفة يجب أن تكون أكبر من صفر')
      .max(1_000_000_000, 'التكلفة أكبر من المسموح')
      .refine((value) => Number.isInteger(Math.round(value * 100)) && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, 'منزلتان عشريتان كحدٍّ أقصى'),
    note: z.string().trim().max(200, 'الملاحظة طويلة جداً').optional(),
  })
  .strict();

export const adminBirthdayQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  filter: z.enum(BIRTHDAY_FILTERS).default('registered'),
  /** نافذة «قريباً»/«مؤخّراً» — الواجهة تعرض ٧/١٤/٣٠. */
  windowDays: z.coerce.number().int().min(1).max(365).default(7),
});

// ── مزايا مستويات نقاط المجرّة ──
//
// [NOTE] حُذفت `loyaltyLevelCreate/Update/Id`. كانت تسمح ببناء السلّم من
// اللوحة؛ السلّم الآن ثابت في `domain/galaxyPoints.ts` ولا مسار يعدّله، فبقاء
// مدقّقاتٍ لأجسام طلبات لا وجود لها يوحي بقدرةٍ أُزيلت.

/** طابور الهدايا: كلّها أو غير المسلَّمة فقط. */
export const giftClaimsQuerySchema = z.object({
  pending: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((value) => value === true || value === 'true')
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// ── قائمة منتجات الإدارة ──

/**
 * ترشيح قائمة المنتجات بالقسم أو القسم الفرعي.
 *
 * يخدم المسار «الأقسام ← قسم فرعي ← منتجاته»: بدونه كانت الشاشة تُحمّل كل
 * المنتجات ثم تُرشِّحها في المتصفح، فتبدو صحيحة على صفحة واحدة وتُخفي
 * منتجات الصفحات التالية.
 */
export const adminProductsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
  /**
   * بحث بالاسم — جزءٌ من الاسم يكفي، على الخادم لا على صفحة اللوحة.
   *
   * كانت القائمة بلا أي معامل بحث، فيقلّب المسؤول الصفحات ليجد منتجاً.
   * البحث العام `/catalog/products/search` لا يصلح بديلاً: يستثني غير النشط.
   */
  q: z.string().trim().min(1).max(120).optional(),
  categoryId: z.string().uuid('معرّف قسم غير صالح').optional(),
  subcategoryId: z.string().uuid('معرّف قسم فرعي غير صالح').optional(),
  /**
   * ترشيح العروض/المختارة للإدارة.
   *
   * [CRITICAL] كانت لوحة التحكم تقرأ هذين القسمين من `/api/catalog/products`
   * العام لأن مسار الإدارة لا يقبلهما. ونتيجةُ ذلك أن منتجاً معطّلاً مرفوعاً
   * كعرض لا يظهر في شاشة العروض أصلاً، فلا سبيل لإزالته منها: القائمة العامة
   * تُخفي غير النشط عمداً. الترشيح هنا يقرأ نفس مستودع المنتجات بـ
   * `includeInactive`، فتُدار العروض من مسارٍ يتطلّب صلاحية مسؤول لا من مسارٍ
   * عام.
   *
   * القيمة نصّية لأن معايير الاستعلام نصوص؛ نفس صيغة `listProductsSchema`.
   */
  offer: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  selected: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
});
