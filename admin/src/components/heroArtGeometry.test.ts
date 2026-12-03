import { describe, expect, it } from 'vitest'
import {
  ART_BASE_HEIGHT,
  CARD_RADIUS,
  TEXT_START,
  artBoxFor,
  cardWidthFor,
  insetFor,
  legacyRect,
  placedRect,
  placementAt,
  placementFromLegacy,
  roundPlacement,
  textColumnFor,
} from './heroArtGeometry'

/**
 * المعادلات نفسها في `BannerArtLayout` (التطبيق) — الأرقام المتوقَّعة هنا
 * تُحسب يدوياً من الثوابت كي لا يختبر الكود نفسه بنفسه.
 */
describe('هندسة بطاقة البطل', () => {
  const card = cardWidthFor(412) // 376
  const box = artBoxFor(card, 197)
  const inset = CARD_RADIUS * (1 - Math.SQRT1_2)

  it('صندوق الرسم: من الزاوية حتى حدّ عمود النصّ', () => {
    expect(card).toBe(376)
    expect(textColumnFor(card)).toBe(190)
    expect(insetFor(CARD_RADIUS)).toBeCloseTo(inset, 10)
    expect(box.left).toBeCloseTo(inset, 10)
    expect(box.top).toBeCloseTo(inset, 10)
    expect(box.left + box.width).toBeCloseTo(card - TEXT_START - 190, 10)
    expect(box.height).toBeCloseTo(197 - 2 * inset, 10)
  })

  it('العمود يضيق في البطاقة الضيّقة', () => {
    expect(textColumnFor(cardWidthFor(220))).toBe(184 - 44)
  })

  it('x=0 ملتصقةٌ بالنهاية (اليسار)، x=1 بحدّ النصّ', () => {
    const atEnd = placedRect(box, 0.5, { x: 0, y: 0.5, scale: 0.5 })
    expect(atEnd.left).toBeCloseTo(box.left, 10)
    const atText = placedRect(box, 0.5, { x: 1, y: 0.5, scale: 0.5 })
    expect(atText.left + atText.width).toBeCloseTo(box.left + box.width, 10)
  })

  it('y: مركز الصورة نسبةً من ارتفاع الصندوق', () => {
    const rect = placedRect(box, 0.5, { x: 0, y: 0.25, scale: 0.5 })
    expect(rect.top + rect.height / 2).toBeCloseTo(box.top + box.height * 0.25, 10)
  })

  it('الحجم يضاعف الارتفاع والنسبة محفوظة', () => {
    const rect = placedRect(box, 0.5, { x: 0, y: 0.5, scale: 1.5 })
    expect(rect.height).toBeCloseTo(ART_BASE_HEIGHT * 1.5, 10)
    expect(rect.width / rect.height).toBeCloseTo(0.5, 10)
  })

  it('الصورة الأعرض من الصندوق تُصغَّر متناسبةً، لا تُشوَّه ولا تخرج', () => {
    const rect = placedRect(box, 2, { x: 1, y: 0.5, scale: 2 })
    expect(rect.width).toBeCloseTo(box.width, 10)
    expect(rect.height).toBeCloseTo(box.width / 2, 10)
    expect(rect.left).toBeCloseTo(box.left, 10)
  })

  it('الافتراضي: طرف النهاية، موسَّط، نازل ١٥٪، مقصورٌ على الصندوق', () => {
    const rect = legacyRect(box, 0.5)
    expect(rect.left).toBeCloseTo(box.left, 10)
    expect(rect.height).toBeCloseTo(Math.min(168, box.height), 10)
    expect(rect.top).toBeCloseTo(box.top + (box.height - rect.height) / 2 + 0.15 * rect.height, 10)
  })

  it('أول سحبٍ ينطلق من حيث الرسم الافتراضي', () => {
    const start = placementFromLegacy(box, 0.5)
    expect(start.x).toBe(0)
    expect(start.scale).toBe(1)
    const legacy = legacyRect(box, 0.5)
    const placed = placedRect(box, 0.5, start)
    expect(placed.top + placed.height / 2).toBeCloseTo(legacy.top + legacy.height / 2, 6)
  })

  it('السحب يعكس الموضع ويُقصر على الحدود', () => {
    const target = { x: 0.3, y: 0.7, scale: 0.8 }
    const rect = placedRect(box, 0.6, target)
    const back = placementAt(box, 0.6, 0.8, rect.left, rect.top)
    expect(back.x).toBeCloseTo(0.3, 10)
    expect(back.y).toBeCloseTo(0.7, 10)
    const far = placementAt(box, 0.6, 0.8, -9999, 9999)
    expect(far).toEqual({ x: 0, y: 1, scale: 0.8 })
  })

  it('التقريب يحفظ الحدود ويُسقط ضجيج الفاصلة', () => {
    expect(roundPlacement({ x: 0.123456, y: 1.2, scale: 9 })).toEqual({ x: 0.1235, y: 1, scale: 2 })
    expect(roundPlacement({ x: -1, y: 0.5, scale: 0.1 })).toEqual({ x: 0, y: 0.5, scale: 0.5 })
  })
})
