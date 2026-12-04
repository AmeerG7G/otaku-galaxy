// @ts-expect-error — مشروع المتصفّح بلا أنواع Node عمداً؛ الاختبار وحده يقرأ من القرص.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { BannerLayout, BannerPlacement } from '../../types/banners'
declare const process: { cwd(): string }

import {
  BANNER_CANVAS,
  defaultLayout,
  elementRect,
  layoutViolation,
  newTextElement,
  paintOrder,
  resolveRect,
  roundLayout,
} from './geometry'

/**
 * هندسة التصميم الحرّ (STEP 93) — جدول الحالات المشترك مع الخادم والتطبيق،
 * ثم ما يخصّ المحرّر: الحصر في حدود اللوحة وحده، ونقطة الانطلاق، والطبقات.
 *
 * قرار المالك (2026-12-03، المراجعة الثانية): النصّ يجوز أن يغطّي الصورة أو
 * يقع خلفها — لا تُفحص إلا البنية والحدود.
 */

interface Vector {
  name: string
  placement: BannerPlacement
  layout: BannerLayout
  valid: boolean
  reason?: string
}

const vectors = JSON.parse(
  // المجموعة تعمل من `admin/` (CI ومحلياً) — الجدول في جذر المستودع.
  readFileSync(`${process.cwd()}/../test/fixtures/banner_layout_vectors.json`, 'utf8'),
) as { canvas: typeof BANNER_CANVAS; cases: Vector[] }

describe('جدول الحالات المشترك', () => {
  it('اللوحتان كما في الجدول', () => {
    expect(vectors.canvas).toEqual(BANNER_CANVAS)
  })

  it.each(vectors.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const violation = layoutViolation(c.layout, c.placement)
    expect(violation === null).toBe(c.valid)
    if (!c.valid) expect(violation?.reason).toBe(c.reason)
  })
})

const HERO: BannerLayout = {
  version: 1,
  elements: [
    { kind: 'image', x: 10, y: 10, w: 150, h: 180, z: 0, aspect: 150 / 180, fit: 'contain' },
    { kind: 'title', x: 200, y: 40, w: 150, h: 60, z: 1, fontSize: 23, align: 'right' },
  ],
}

describe('التحريك حرّ داخل الحدود — لا قاعدة تداخل', () => {
  it('نصٌّ يُسحب فوق الشخصية يبقى حيث وُضع', () => {
    const proposed = { ...elementRect(HERO.elements[1]!), left: 30, top: 50 } // داخل الصورة
    const result = resolveRect('hero', 'title', proposed)
    expect(result.adjusted).toBe(false)
    expect(result.rect).toEqual(proposed)
    const next: BannerLayout = { ...HERO, elements: [HERO.elements[0]!, { ...HERO.elements[1]!, x: 30, y: 50 }] }
    expect(layoutViolation(next, 'hero')).toBeNull()
  })

  it('الصورة تُسحب وتُكبَّر فوق النصّ بلا دفع', () => {
    const proposed = { left: 100, top: -20, width: 260, height: 240 } // تغطّي العنوان كلّه
    const result = resolveRect('hero', 'image', proposed)
    expect(result.adjusted).toBe(false)
    expect(result.rect).toEqual(proposed)
  })

  it('صورةٌ كبيرة تتجاوز البطاقة مقبولة بلا تعديل (لا حدّ صغير مصطنع)', () => {
    const proposed = { left: -200, top: -150, width: 900, height: 600 }
    expect(resolveRect('hero', 'image', proposed)).toEqual({ rect: proposed, adjusted: false })
  })

  it('النصّ يُحصر داخل البطاقة', () => {
    const result = resolveRect('hero', 'title', { ...elementRect(HERO.elements[1]!), left: 300 })
    expect(result.adjusted).toBe(true)
    expect(result.rect.left + result.rect.width).toBeLessThanOrEqual(376)
  })

  it('الصورة لا تخرج كلّها ولا تتجاوز أربعة أضعاف البطاقة', () => {
    const out = resolveRect('promo', 'image', { left: 500, top: 0, width: 50, height: 50 })
    expect(out.rect.left).toBeLessThanOrEqual(196 - 4)
    const huge = resolveRect('promo', 'image', { left: 0, top: 0, width: 5000, height: 5000 })
    expect(huge.rect.width).toBe(196 * 4)
    expect(huge.rect.height).toBe(112 * 4)
  })
})

describe('الطبقات: النصّ أمام الصورة أو خلفها، كلاهما صالح', () => {
  const overlapping = (titleZ: number, imageZ: number): BannerLayout => ({
    version: 1,
    elements: [
      { kind: 'image', x: 10, y: 0, w: 180, h: 197, z: imageZ, aspect: 0.8, fit: 'contain' },
      { kind: 'title', x: 40, y: 60, w: 130, h: 60, z: titleZ, fontSize: 24, align: 'center' },
    ],
  })

  it('النصّ أمام الصورة', () => {
    const layout = overlapping(2, 0)
    expect(layoutViolation(layout, 'hero')).toBeNull()
    expect(paintOrder(layout.elements).map((e) => e.kind)).toEqual(['image', 'title'])
  })

  it('النصّ خلف الصورة', () => {
    const layout = overlapping(0, 2)
    expect(layoutViolation(layout, 'hero')).toBeNull()
    expect(paintOrder(layout.elements).map((e) => e.kind)).toEqual(['title', 'image'])
  })

  it('ترتيب الرسم بالطبقة ثم بالنوع', () => {
    expect(
      paintOrder([
        { kind: 'cta', x: 0, y: 0, w: 10, h: 10, z: 1 },
        { kind: 'title', x: 0, y: 0, w: 10, h: 10, z: 1 },
        { kind: 'image', x: 0, y: 0, w: 10, h: 10, z: 2, aspect: 1 },
      ]).map((e) => e.kind),
    ).toEqual(['title', 'cta', 'image'])
  })
})

describe('ما زال يُرفض', () => {
  it.each([
    ['مفتاح content المتقاعد', { kind: 'image', x: 0, y: 0, w: 50, h: 50, z: 0, content: { left: 0, top: 0, right: 1, bottom: 1 } }],
    ['مفتاحٌ مجهول', { kind: 'title', x: 0, y: 0, w: 50, h: 20, z: 0, color: 'red' }],
    ['نوعٌ مجهول', { kind: 'logo', x: 0, y: 0, w: 50, h: 20, z: 0 }],
    ['طبقةٌ كسرية', { kind: 'title', x: 0, y: 0, w: 50, h: 20, z: 0.5 }],
    ['ضلعٌ أصغر من ٨', { kind: 'title', x: 0, y: 0, w: 50, h: 4, z: 0 }],
    ['محاذاةٌ مجهولة', { kind: 'title', x: 0, y: 0, w: 50, h: 20, z: 0, align: 'justify' }],
    ['نسبة صورةٍ خارج المدى', { kind: 'image', x: 0, y: 0, w: 50, h: 50, z: 0, aspect: 50 }],
  ])('شكل: %s', (_label, element) => {
    const layout = { version: 1, elements: [element] } as unknown as BannerLayout
    expect(layoutViolation(layout, 'hero')?.reason).toBe('shape')
  })

  it('حدود: نصٌّ خارج البطاقة، وصورةٌ خارجها كلّها', () => {
    expect(layoutViolation({ version: 1, elements: [{ ...HERO.elements[1]!, x: 300 }] }, 'hero')?.reason).toBe('bounds')
    expect(layoutViolation({ version: 1, elements: [{ ...HERO.elements[0]!, x: 400 }] }, 'hero')?.reason).toBe('bounds')
  })
})

describe('نقطة الانطلاق', () => {
  for (const placement of ['hero', 'promo'] as const) {
    for (const aspect of [0.4, 0.95, 1, 2.5]) {
      it(`${placement} بنسبة ${aspect}: صالحة وكاملة`, () => {
        const layout = defaultLayout(
          { placement, titleAr: 'عنوان', subtitleAr: 'سطر ثانٍ', artPlacement: null },
          aspect,
        )
        expect(layoutViolation(layout, placement)).toBeNull()
        expect(layout.elements.map((e) => e.kind).sort()).toEqual(
          placement === 'hero' ? ['cta', 'image', 'subtitle', 'title'] : ['image', 'subtitle', 'title'],
        )
        expect(roundLayout(layout)).toEqual(layout)
      })
    }
  }

  it('موضع ١٠١ المحفوظ يُحترم في صورة البداية', () => {
    const plain = defaultLayout({ placement: 'hero', titleAr: 'ع', subtitleAr: null, artPlacement: null }, 1)
    const placed = defaultLayout(
      { placement: 'hero', titleAr: 'ع', subtitleAr: null, artPlacement: { x: 1, y: 0.5, scale: 0.6 } },
      1,
    )
    expect(placed.elements[0]!.w).toBeLessThan(plain.elements[0]!.w)
    expect(layoutViolation(placed, 'hero')).toBeNull()
  })

  it('عنصر نصٍّ مُضاف ظاهرٌ فوق كل الطبقات ولو غطّت الصورة البطاقة', () => {
    const base: BannerLayout = {
      version: 1,
      elements: [{ kind: 'image', x: 0, y: 0, w: 376, h: 197, z: 3, aspect: 376 / 197, fit: 'fill' }],
    }
    const added = newTextElement(base, 'hero', 'title')
    expect(added.hidden).toBeUndefined()
    expect(added.z).toBe(4)
    expect(layoutViolation({ ...base, elements: [...base.elements, added] }, 'hero')).toBeNull()
  })

  it('roundLayout: منزلتان للصناديق، وaspect تلميحٌ بأربع', () => {
    const rounded = roundLayout({
      version: 1,
      elements: [{ kind: 'image', x: 1.23456, y: 0, w: 100.004, h: 50, z: 0, aspect: 100 / 120 }],
    })
    expect(rounded.elements[0]).toMatchObject({ x: 1.23, w: 100, aspect: 0.8333 })
  })
})
