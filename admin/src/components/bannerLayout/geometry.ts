import type {
  AdminBanner,
  BannerElementKind,
  BannerLayout,
  BannerLayoutElement,
  BannerPlacement,
} from '../../types/banners'
import { artBoxFor, legacyRect, placedRect } from '../heroArtGeometry'

/**
 * هندسة التصميم الحرّ للبنر (STEP 93، هجرة 105) — المحرّر ومعاينته.
 *
 * [CRITICAL] النموذج نفسه في الخادم (`backend/src/utils/bannerLayout.ts`)
 * والتطبيق (`lib/features/products/domain/entities/banner_layout.dart`)، وجدول
 * الحالات المشترك `test/fixtures/banner_layout_vectors.json` يثبّت تطابقها.
 *
 * قرار المالك (2026-12-03، المراجعة الثانية): **تحكّمٌ إبداعيٌّ كامل** — النصّ
 * يجوز أن يتداخل مع الصورة أو يغطّيها أو يقع خلفها، ومن فوق مَن تحدّده الطبقة
 * `z` ([paintOrder]). يُفحص الشكل وحدود اللوحة فقط: النصّ داخل البطاقة،
 * والصورة لا تتجاوز أربعة أضعافها ويبقى منها ٤ وحداتٍ ظاهرة. المحرّر لا يرفض
 * الحركة: يحصر العنصر في حدوده ([resolveRect]) فيبقى السحب سلساً.
 */

export const BANNER_CANVAS: Record<BannerPlacement, { width: number; height: number }> = {
  hero: { width: 376, height: 197 },
  promo: { width: 196, height: 112 },
}

export const KIND_ORDER: BannerElementKind[] = ['image', 'title', 'subtitle', 'cta']
export const MIN_ELEMENT_SIZE = 8
export const MAX_IMAGE_FACTOR = 4
export const MIN_VISIBLE = 4
export const FONT_SIZE_MIN = 6
export const FONT_SIZE_MAX = 96
export const Z_MAX = 99
export const LAYOUT_EPSILON = 0.01

/** الحجم الافتراضي لخطّ كل نصّ — مقاسات الشكل القائم. */
export const DEFAULT_FONT_SIZE: Record<BannerPlacement, Record<Exclude<BannerElementKind, 'image'>, number>> = {
  hero: { title: 23, subtitle: 10.5, cta: 12.5 },
  promo: { title: 16, subtitle: 11.5, cta: 12.5 },
}

export interface Rect {
  left: number
  top: number
  width: number
  height: number
}

export function isText(kind: BannerElementKind): boolean {
  return kind !== 'image'
}

export function elementRect(e: Pick<BannerLayoutElement, 'x' | 'y' | 'w' | 'h'>): Rect {
  return { left: e.x, top: e.y, width: e.w, height: e.h }
}

export type ViolationReason = 'shape' | 'bounds'

export interface Violation {
  reason: ViolationReason
  kind?: BannerElementKind
  message: string
}

function finite(...values: (number | undefined)[]): boolean {
  return values.every((v) => v === undefined || Number.isFinite(v))
}

/** مفاتيح العنصر المعروفة — كالمخطط الصارم في الخادم وفلاتر. */
const ELEMENT_KEYS = new Set(['kind', 'x', 'y', 'w', 'h', 'z', 'hidden', 'fit', 'aspect', 'fontSize', 'align'])

/**
 * أول مخالفةٍ في [layout] للوحة [placement] — الشكل ثم الحدود — أو `null`.
 * ما يرفضه الخادم يُرفض هنا أولاً فلا يصل المسؤولَ خطأٌ بعد الحفظ. التداخل
 * بين النصّ والصورة ليس مخالفة: الطبقات تحدّد من فوق مَن.
 */
export function layoutViolation(layout: BannerLayout, placement: BannerPlacement): Violation | null {
  const { width: W, height: H } = BANNER_CANVAS[placement]
  const e = LAYOUT_EPSILON
  if (layout.version !== 1) return { reason: 'shape', message: 'إصدار تصميمٍ غير مدعوم' }
  if (layout.elements.length === 0) return { reason: 'shape', message: 'التصميم بلا عناصر' }
  if (new Set(layout.elements.map((el) => el.kind)).size !== layout.elements.length) {
    return { reason: 'shape', message: 'عنصرٌ مكرَّر في التصميم' }
  }
  for (const el of layout.elements) {
    if (!KIND_ORDER.includes(el.kind) || Object.keys(el).some((key) => !ELEMENT_KEYS.has(key))) {
      return { reason: 'shape', message: 'عنصرٌ أو خاصيةٌ غير معروفة' }
    }
    if (el.fit !== undefined && el.fit !== 'contain' && el.fit !== 'fill') {
      return { reason: 'shape', kind: el.kind, message: 'ملاءمةٌ غير صالحة' }
    }
    if (el.align !== undefined && !['left', 'center', 'right'].includes(el.align)) {
      return { reason: 'shape', kind: el.kind, message: 'محاذاةٌ غير صالحة' }
    }
    if (el.aspect !== undefined && !(el.aspect >= 0.05 && el.aspect <= 20)) {
      return { reason: 'shape', kind: el.kind, message: 'نسبة الصورة غير صالحة' }
    }
    if (!finite(el.x, el.y, el.w, el.h, el.fontSize, el.aspect)) {
      return { reason: 'shape', kind: el.kind, message: 'قيمةٌ غير صالحة' }
    }
    if (el.w < MIN_ELEMENT_SIZE || el.h < MIN_ELEMENT_SIZE) {
      return { reason: 'shape', kind: el.kind, message: `الضلع ${MIN_ELEMENT_SIZE} على الأقل` }
    }
    if (!Number.isInteger(el.z) || el.z < 0 || el.z > Z_MAX) {
      return { reason: 'shape', kind: el.kind, message: 'طبقةٌ غير صالحة' }
    }
    if (el.kind === 'image') {
      if (el.w > W * MAX_IMAGE_FACTOR + e || el.h > H * MAX_IMAGE_FACTOR + e) {
        return { reason: 'bounds', kind: el.kind, message: 'الصورة أكبر من أربعة أضعاف البطاقة' }
      }
      if (el.x + el.w < MIN_VISIBLE - e || el.x > W - MIN_VISIBLE + e || el.y + el.h < MIN_VISIBLE - e || el.y > H - MIN_VISIBLE + e) {
        return { reason: 'bounds', kind: el.kind, message: 'الصورة خارج البطاقة' }
      }
    } else {
      if (el.fontSize !== undefined && (el.fontSize < FONT_SIZE_MIN || el.fontSize > FONT_SIZE_MAX)) {
        return { reason: 'shape', kind: el.kind, message: `حجم الخطّ بين ${FONT_SIZE_MIN} و${FONT_SIZE_MAX}` }
      }
      if (el.x < -e || el.y < -e || el.x + el.w > W + e || el.y + el.h > H + e) {
        return { reason: 'bounds', kind: el.kind, message: 'النصّ يجب أن يبقى داخل البطاقة' }
      }
    }
  }
  return null
}

/** العناصر بترتيب الرسم: الطبقة الأدنى أولاً، والتعادل بترتيب الأنواع. */
export function paintOrder(elements: BannerLayoutElement[]): BannerLayoutElement[] {
  return [...elements].sort(
    (a, b) => a.z - b.z || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind),
  )
}

export function withElement(
  layout: BannerLayout,
  kind: BannerElementKind,
  patch: Partial<BannerLayoutElement>,
): BannerLayout {
  return {
    ...layout,
    elements: layout.elements.map((el) => (el.kind === kind ? { ...el, ...patch } : el)),
  }
}

/** حشوة الكبسولة الأفقية بوحدات اللوحة — كما في التطبيق (`bannerPillPadding`). */
export function pillPadding(w: number, h: number): number {
  return Math.min(Math.max(h / 2, 0), w / 5)
}

const round2 = (v: number) => Math.round(v * 100) / 100

/** تقريبٌ لمنزلتين — ما يُحفظ لا يحمل ضجيج الفاصلة العائمة. */
export function roundLayout(layout: BannerLayout): BannerLayout {
  return {
    version: 1,
    elements: layout.elements.map((el) => {
      const out: BannerLayoutElement = {
        kind: el.kind,
        x: round2(el.x),
        y: round2(el.y),
        w: round2(el.w),
        h: round2(el.h),
        z: el.z,
      }
      if (el.hidden) out.hidden = true
      if (el.kind === 'image') {
        out.fit = el.fit ?? 'contain'
        // تلميحٌ للمحرّر (قفل النسبة) — التطبيق يرسم الصورة بنسبتها الحقيقية.
        if (el.aspect !== undefined) out.aspect = Math.round(el.aspect * 10_000) / 10_000
      } else {
        if (el.fontSize !== undefined) out.fontSize = round2(el.fontSize)
        out.align = el.align ?? 'right'
      }
      return out
    }),
  }
}

// ═══════════════ السحب والتحجيم داخل الحدود ═══════════════

/** يحصر صندوق نصٍّ داخل اللوحة (مع تصغيره إن كان أكبر منها). */
export function clampTextRect(rect: Rect, placement: BannerPlacement): Rect {
  const { width: W, height: H } = BANNER_CANVAS[placement]
  const width = Math.min(Math.max(rect.width, MIN_ELEMENT_SIZE), W)
  const height = Math.min(Math.max(rect.height, MIN_ELEMENT_SIZE), H)
  return {
    left: Math.min(Math.max(rect.left, 0), W - width),
    top: Math.min(Math.max(rect.top, 0), H - height),
    width,
    height,
  }
}

/** يحصر صندوق الصورة: لا أصغر من الحدّ ولا أكبر من ٤ أضعاف، وجزءٌ منها ظاهر. */
export function clampImageRect(rect: Rect, placement: BannerPlacement): Rect {
  const { width: W, height: H } = BANNER_CANVAS[placement]
  const width = Math.min(Math.max(rect.width, MIN_ELEMENT_SIZE), W * MAX_IMAGE_FACTOR)
  const height = Math.min(Math.max(rect.height, MIN_ELEMENT_SIZE), H * MAX_IMAGE_FACTOR)
  return {
    left: Math.min(Math.max(rect.left, MIN_VISIBLE - width), W - MIN_VISIBLE),
    top: Math.min(Math.max(rect.top, MIN_VISIBLE - height), H - MIN_VISIBLE),
    width,
    height,
  }
}

export function clampRect(kind: BannerElementKind, rect: Rect, placement: BannerPlacement): Rect {
  return kind === 'image' ? clampImageRect(rect, placement) : clampTextRect(rect, placement)
}

function distance(a: Rect, b: Rect): number {
  return (
    Math.abs(a.left - b.left) +
    Math.abs(a.top - b.top) +
    Math.abs(a.width - b.width) +
    Math.abs(a.height - b.height)
  )
}

export interface Resolution {
  rect: Rect
  /** `true` حين حُصر المطلوب في حدود اللوحة. */
  adjusted: boolean
}

/**
 * صندوق [kind] المطلوب محصوراً في حدود لوحة [placement] — لا شيء غير ذلك:
 * النصّ يتحرّك فوق الصورة وخلفها بحرّية (الطبقات تحدّد الظاهر).
 */
export function resolveRect(placement: BannerPlacement, kind: BannerElementKind, proposed: Rect): Resolution {
  const rect = clampRect(kind, proposed, placement)
  return { rect, adjusted: distance(rect, proposed) > LAYOUT_EPSILON }
}

// ═══════════════ نقطة الانطلاق ═══════════════

/** نصّ البنر الذي يملأ عناصر النصّ — العنصر بلا نصٍّ لا يُرسم في التطبيق. */
export function textOf(banner: Pick<AdminBanner, 'titleAr' | 'subtitleAr'>, kind: BannerElementKind): string | null {
  if (kind === 'title') return banner.titleAr?.trim() || null
  if (kind === 'subtitle') return banner.subtitleAr?.trim() || null
  if (kind === 'cta') return CTA_LABEL
  return null
}

/** نصّ زرّ التسوّق في المعاينة (العربية؛ التطبيق يرسم ترجمة الزبون). */
export const CTA_LABEL = 'تسوّق الآن'

/**
 * التصميم الذي يطابق الشكل القائم تقريباً — نقطة الانطلاق حين لا تصميم محفوظ،
 * فيبدأ المسؤول ممّا يراه الزبائن الآن لا من صفحةٍ بيضاء.
 */
export function defaultLayout(
  banner: Pick<AdminBanner, 'placement' | 'titleAr' | 'subtitleAr' | 'artPlacement'>,
  aspect: number,
): BannerLayout {
  const placement = banner.placement
  const sizes = DEFAULT_FONT_SIZE[placement]
  const safeAspect = aspect > 0 && Number.isFinite(aspect) ? aspect : 1
  const elements: BannerLayoutElement[] = []
  if (placement === 'hero') {
    const { width: W, height: H } = BANNER_CANVAS.hero
    const columnLeft = W - 22 - 190
    const box = artBoxFor(W, H)
    const art = banner.artPlacement ? placedRect(box, safeAspect, banner.artPlacement) : legacyRect(box, safeAspect)
    elements.push({ kind: 'image', x: art.left, y: art.top, w: art.width, h: art.height, z: 0, fit: 'contain', aspect: safeAspect })
    let y = 22
    if (banner.subtitleAr?.trim()) {
      elements.push({ kind: 'subtitle', x: W - 22 - 130, y, w: 130, h: 24, z: 2, fontSize: sizes.subtitle, align: 'center' })
      y += 32
    }
    elements.push({ kind: 'title', x: columnLeft, y, w: 190, h: 64, z: 1, fontSize: sizes.title, align: 'right' })
    y += 74
    elements.push({ kind: 'cta', x: W - 22 - 110, y: Math.min(y, H - 36 - 12), w: 110, h: 36, z: 3, fontSize: sizes.cta, align: 'center' })
  } else {
    const inset = 30 * (1 - Math.SQRT1_2)
    const textLeft = 76
    const maxH = BANNER_CANVAS.promo.height - 2 * inset
    const height = Math.min(maxH, (textLeft - inset) / safeAspect)
    const width = height * safeAspect
    elements.push({
      kind: 'image',
      x: inset,
      y: (BANNER_CANVAS.promo.height - height) / 2,
      w: width,
      h: height,
      z: 0,
      fit: 'contain',
      aspect: safeAspect,
    })
    elements.push({ kind: 'title', x: textLeft, y: 22, w: 104, h: 44, z: 1, fontSize: sizes.title, align: 'right' })
    if (banner.subtitleAr?.trim()) {
      elements.push({ kind: 'subtitle', x: textLeft, y: 70, w: 104, h: 18, z: 1, fontSize: sizes.subtitle, align: 'right' })
    }
  }
  return roundLayout({ version: 1, elements })
}

/** العناصر التي يمكن إضافتها (غير الموجودة) لتصميمٍ قائم. */
export function missingKinds(layout: BannerLayout): BannerElementKind[] {
  return KIND_ORDER.filter((kind) => !layout.elements.some((el) => el.kind === kind))
}

/**
 * عنصر نصٍّ جديد يمين اللوحة في منتصفها، فوق كل الطبقات — يراه المسؤول فوراً
 * ثم يضعه حيث شاء (فوق الصورة أو بجانبها أو خلفها بالطبقات).
 */
export function newTextElement(
  layout: BannerLayout,
  placement: BannerPlacement,
  kind: Exclude<BannerElementKind, 'image'>,
): BannerLayoutElement {
  const { width: W, height: H } = BANNER_CANVAS[placement]
  const w = kind === 'title' ? Math.min(190, W * 0.5) : Math.min(120, W * 0.5)
  const h = kind === 'title' ? Math.min(64, H * 0.4) : Math.min(32, H * 0.25)
  const z = Math.min(Z_MAX, Math.max(0, ...layout.elements.map((el) => el.z)) + 1)
  return {
    kind,
    x: round2(W - w - 12),
    y: round2((H - h) / 2),
    w: round2(w),
    h: round2(h),
    z,
    fontSize: DEFAULT_FONT_SIZE[placement][kind],
    align: kind === 'title' ? 'right' : 'center',
  }
}
