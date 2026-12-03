import type { BannerArtPlacement } from '../types/banners'

/**
 * هندسة بطاقة البطل في التطبيق — لمعاينة محرّر موضع الشخصية.
 *
 * [CRITICAL] نسخةٌ من `HomeHeroCard`/`_BannerArt`/`BannerArtLayout` في
 * `lib/features/home/presentation/widgets/home_compositions.dart`. تغيير
 * المعادلة هناك دون هنا يجعل المسؤول يضع الشخصية في مكانٍ ويراها الزبون في
 * غيره. الإحداثيات كلها فيزيائية (يسار/أعلى) لبطاقةٍ بالعربية (RTL): عمود
 * النصّ يمين البطاقة، وصندوق الرسم يسارها.
 *
 * تقريبان مقصودان، مذكوران للمسؤول في المحرّر:
 * - ارتفاع البطاقة يتبع نصّها في التطبيق؛ المعاينة تثبّته على
 *   [PREVIEW_CARD_HEIGHT] (العربية بخطٍّ عادي، مقيس).
 * - عرض النصّ في التطبيق أعرض ما يأخذه بأي ترجمة؛ المعاينة تحجز له العمود
 *   كاملاً ([TEXT_COLUMN_MAX])، أي أضيق صندوق رسم ممكن. `x` نسبةٌ من المساحة
 *   الحرّة، فالطرفان (0 و1) يطابقان التطبيق تماماً وما بينهما متناسب.
 */

/** حشوة البطاقة الأفقية في الرئيسية — `Padding(18, 18, 18, 0)`. */
export const SCREEN_PADDING = 18
/** نصف قطر زاوية البطاقة — `AppDimens.radiusXl`. */
export const CARD_RADIUS = 38
/** أقلّ ارتفاع للبطاقة — `BoxConstraints(minHeight: 174)`. */
export const CARD_MIN_HEIGHT = 174
/** ارتفاع البطاقة بالعربية بخطٍّ عادي (STEP 64 §17، مقيس). */
export const PREVIEW_CARD_HEIGHT = 197
/** حشوة النصّ من جهة البداية — `HomeHeroCard.textStart`. */
export const TEXT_START = 22
/** أقصى عرضٍ لعمود النصّ — `HomeHeroCard.textColumnMax`. */
export const TEXT_COLUMN_MAX = 190
/** الارتفاع الأساسي للصورة — `height: 168` في `HomeHeroCard`. */
export const ART_BASE_HEIGHT = 168
/** إزاحة الرسم الافتراضي نحو الأسفل — `HomeHeroCard.imageDrop`. */
export const LEGACY_IMAGE_DROP = 0.15

export const ART_SCALE_MIN = 0.5
export const ART_SCALE_MAX = 2

export interface Rect {
  left: number
  top: number
  width: number
  height: number
}

/** أصغر إزاحةٍ تُبقي زاوية الرسم داخل انحناء زاوية البطاقة: r·(1 − 1/√2). */
export function insetFor(radius: number): number {
  return radius * (1 - Math.SQRT1_2)
}

/** عرض البطاقة لشاشةٍ بعرض [screenWidth]. */
export function cardWidthFor(screenWidth: number): number {
  return Math.max(0, screenWidth - 2 * SCREEN_PADDING)
}

/** عرض عمود النصّ — `HomeHeroCard.textColumnFor`. */
export function textColumnFor(cardWidth: number): number {
  return Math.max(0, Math.min(TEXT_COLUMN_MAX, cardWidth - 2 * TEXT_START))
}

/** صندوق الرسم داخل البطاقة (إحداثيات البطاقة، RTL). */
export function artBoxFor(cardWidth: number, cardHeight: number): Rect {
  const inset = insetFor(CARD_RADIUS)
  const start = TEXT_START + textColumnFor(cardWidth)
  return {
    left: inset,
    top: inset,
    width: Math.max(0, cardWidth - inset - start),
    height: Math.max(0, cardHeight - 2 * inset),
  }
}

/**
 * حجم الصورة المرسوم: ارتفاعٌ مطلوب، والعرض بنسبة الصورة، ثم تصغيرٌ متناسب
 * إن تجاوز العرضُ الحدّ — لا تشويه أبداً. [maxHeight] اختياري (الرسم
 * الافتراضي يُقصر على ارتفاع الصندوق؛ الموضع المحفوظ لا).
 */
export function fittedSize(
  requestedHeight: number,
  aspect: number,
  maxWidth: number,
  maxHeight = Infinity,
): { width: number; height: number } {
  const safeAspect = aspect > 0 && Number.isFinite(aspect) ? aspect : 1
  const height = Math.min(requestedHeight, maxHeight, maxWidth / safeAspect)
  return { width: height * safeAspect, height }
}

/** الصورة بموضعٍ محفوظ — `BannerArtLayout` في التطبيق. */
export function placedRect(box: Rect, aspect: number, placement: BannerArtPlacement): Rect {
  const size = fittedSize(ART_BASE_HEIGHT * placement.scale, aspect, box.width)
  const free = Math.max(0, box.width - size.width)
  // RTL: النهاية يسار، فـ x=0 ملتصقةٌ بيسار الصندوق.
  return {
    left: box.left + free * placement.x,
    top: box.top + placement.y * box.height - size.height / 2,
    width: size.width,
    height: size.height,
  }
}

/** الرسم الافتراضي (بلا موضعٍ محفوظ): طرف النهاية، موسَّط، نازل ١٥٪. */
export function legacyRect(box: Rect, aspect: number): Rect {
  const size = fittedSize(ART_BASE_HEIGHT, aspect, box.width, box.height)
  return {
    left: box.left,
    top: box.top + (box.height - size.height) / 2 + LEGACY_IMAGE_DROP * size.height,
    width: size.width,
    height: size.height,
  }
}

/** الموضع الذي يطابق الرسم الافتراضي تقريباً — نقطة انطلاق أول سحب. */
export function placementFromLegacy(box: Rect, aspect: number): BannerArtPlacement {
  const rect = legacyRect(box, aspect)
  return {
    x: 0,
    y: clamp01(box.height > 0 ? (rect.top + rect.height / 2 - box.top) / box.height : 0.5),
    scale: 1,
  }
}

/**
 * الموضع الذي يضع الصورة (بحجمها [scale]) حيث يقع أعلاها-يسارها عند
 * ([left], [top]) — مقصوراً على الحدود المدعومة. هذا ما يحسبه السحب.
 */
export function placementAt(
  box: Rect,
  aspect: number,
  scale: number,
  left: number,
  top: number,
): BannerArtPlacement {
  const size = fittedSize(ART_BASE_HEIGHT * scale, aspect, box.width)
  const free = box.width - size.width
  return {
    x: free > 0 ? clamp01((left - box.left) / free) : 0,
    y: box.height > 0 ? clamp01((top + size.height / 2 - box.top) / box.height) : 0.5,
    scale,
  }
}

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

export function clampScale(value: number): number {
  return Math.min(ART_SCALE_MAX, Math.max(ART_SCALE_MIN, value))
}

/** تقريبٌ لأربع منازل — ما يحفظه الخادم لا يحمل ضجيج الفاصلة العائمة. */
export function roundPlacement(placement: BannerArtPlacement): BannerArtPlacement {
  const r = (v: number) => Math.round(v * 10_000) / 10_000
  return { x: r(clamp01(placement.x)), y: r(clamp01(placement.y)), scale: r(clampScale(placement.scale)) }
}
