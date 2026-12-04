import { z } from 'zod';

/**
 * التصميم الحرّ للبنر (STEP 93، هجرة 105).
 *
 * [CRITICAL] النموذج والقاعدة نفسها في ثلاثة أماكن، وجدول الحالات المشترك
 * `test/fixtures/banner_layout_vectors.json` يثبّت تطابقها:
 *   - هنا (الخادم، المرجع الأخير — يرفض ما يخالف).
 *   - `admin/src/components/bannerLayout/geometry.ts` (المحرّر ومعاينته).
 *   - `lib/features/products/domain/entities/banner_layout.dart` (التطبيق).
 *
 * اللوحة ثابتة النسبة لكل موضع ([BANNER_CANVAS])، بوحدات تصميمٍ تساوي بكسل
 * البطاقة المرجعية (البطل ٣٧٦×١٩٧ = هاتف ٤١٢ بالعربية بخطٍّ عادي؛ الترويجي
 * ١٩٦×١١٢ = بطاقة المرجع). التطبيق يرسمها مكبَّرةً بنسبةٍ واحدة على عرض البطاقة
 * الفعلي، فما يراه المسؤول هو ما يراه الزبون بكل مقاس. الإحداثيات فيزيائية
 * (يسار/أعلى)، لا تنعكس بالاتجاه.
 *
 * قرار المالك (2026-12-03، المراجعة الثانية): **تحكّمٌ إبداعيٌّ كامل** — النصّ
 * يجوز أن يتداخل مع الصورة أو يغطّيها أو يقع خلفها؛ الترتيب بالطبقة `z`
 * وحدها. لا يُفحص إلا البنية (عناصر ومفاتيح معروفة، طبقةٌ صحيحة، أحجامٌ
 * دنيا) وحدود اللوحة (النصّ داخل البطاقة، والصورة ظاهرةٌ منها ولا تتجاوز
 * أربعة أضعافها). قاعدة «لا نصّ فوق الشخصية» في الرسم القائم (بلا تصميم)
 * لا تتغيّر — هذا القرار للتصميم الحرّ وحده.
 */

export type BannerLayoutPlacement = 'hero' | 'promo';

export const BANNER_CANVAS: Record<BannerLayoutPlacement, { width: number; height: number }> = {
  hero: { width: 376, height: 197 },
  promo: { width: 196, height: 112 },
};

export const LAYOUT_VERSION = 1;
export const ELEMENT_KINDS = ['image', 'title', 'subtitle', 'cta'] as const;
export type BannerElementKind = (typeof ELEMENT_KINDS)[number];

/** أصغر ضلعٍ لأي عنصر. */
export const MIN_ELEMENT_SIZE = 8;
/** الصورة حتى ٤ أضعاف اللوحة بكل بُعد — حدٌّ لعبثٍ لا لتصميم. */
export const MAX_IMAGE_FACTOR = 4;
/** ما يبقى من الصورة داخل اللوحة بكل محور على الأقل. */
export const MIN_VISIBLE = 4;
export const FONT_SIZE_MIN = 6;
export const FONT_SIZE_MAX = 96;
export const Z_MAX = 99;
/** تسامح الفاصلة العائمة في الحدود. */
export const LAYOUT_EPSILON = 0.01;
/** حدود `aspect` في المخطط — صورةٌ أنحف أو أعرض لا تدخل التصميم الحرّ. */
export const ASPECT_MIN = 0.05;
export const ASPECT_MAX = 20;

const finite = (label: string) =>
  z.number({ error: `${label} يجب أن يكون رقماً` }).refine(Number.isFinite, `${label} غير صالح`);

const elementSchema = z
  .object({
    kind: z.enum(ELEMENT_KINDS, { error: 'نوع عنصرٍ غير معروف' }),
    x: finite('الموضع الأفقي'),
    y: finite('الموضع العمودي'),
    w: finite('العرض').min(MIN_ELEMENT_SIZE, `العرض ${MIN_ELEMENT_SIZE} على الأقل`),
    h: finite('الارتفاع').min(MIN_ELEMENT_SIZE, `الارتفاع ${MIN_ELEMENT_SIZE} على الأقل`),
    z: z.number().int('الطبقة عددٌ صحيح').min(0).max(Z_MAX),
    hidden: z.boolean().optional(),
    // الصورة
    fit: z.enum(['contain', 'fill']).optional(),
    // تلميحٌ للمحرّر وحده (قفل النسبة عند التحجيم) — التطبيق يرسم الصورة بنسبتها الحقيقية.
    aspect: finite('نسبة الصورة').min(ASPECT_MIN).max(ASPECT_MAX).optional(),
    // النصّ
    fontSize: finite('حجم الخطّ').min(FONT_SIZE_MIN).max(FONT_SIZE_MAX).optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
  })
  .strict();

/** البنية وحدها (المدى المستقلّ عن الموضع). حدود اللوحة في [layoutViolation]. */
export const bannerLayoutSchema = z
  .object({
    version: z.literal(LAYOUT_VERSION, { error: 'إصدار تصميمٍ غير مدعوم' }),
    elements: z.array(elementSchema).min(1, 'التصميم بلا عناصر').max(ELEMENT_KINDS.length),
  })
  .strict()
  .refine(
    (layout) => new Set(layout.elements.map((e) => e.kind)).size === layout.elements.length,
    'عنصرٌ مكرَّر في التصميم',
  );

export type BannerLayout = z.infer<typeof bannerLayoutSchema>;
export type BannerLayoutElement = BannerLayout['elements'][number];

export type LayoutViolation = { reason: 'bounds'; message: string };

/**
 * أول مخالفةٍ لحدود لوحة [placement]، أو `null`. التداخل بين النصّ والصورة
 * ليس مخالفة (قرار المالك 2026-12-03) — من فوق مَن تحدّده الطبقات.
 */
export function layoutViolation(
  layout: BannerLayout,
  placement: BannerLayoutPlacement,
): LayoutViolation | null {
  const { width: W, height: H } = BANNER_CANVAS[placement];
  const e = LAYOUT_EPSILON;
  for (const el of layout.elements) {
    if (el.kind === 'image') {
      if (el.w > W * MAX_IMAGE_FACTOR + e || el.h > H * MAX_IMAGE_FACTOR + e) {
        return { reason: 'bounds', message: 'الصورة أكبر من أربعة أضعاف البطاقة' };
      }
      if (el.x + el.w < MIN_VISIBLE - e || el.x > W - MIN_VISIBLE + e || el.y + el.h < MIN_VISIBLE - e || el.y > H - MIN_VISIBLE + e) {
        return { reason: 'bounds', message: 'الصورة خارج البطاقة' };
      }
    } else if (el.x < -e || el.y < -e || el.x + el.w > W + e || el.y + el.h > H + e) {
      return { reason: 'bounds', message: 'النصّ يجب أن يبقى داخل البطاقة' };
    }
  }
  return null;
}

