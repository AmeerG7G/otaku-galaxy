import { describe, expect, it } from 'vitest'
import { thumbReference } from './media'

/** صور الجداول المصغّرة (G-10): نسخة `thumb` إن وُجدت، والأصل في كل حالةٍ أخرى. */
describe('thumbReference', () => {
  const A = '/uploads/product/2026/12/a.jpg'
  const variants = {
    [A]: { thumb: { url: '/uploads/product/2026/12/a.thumb400.webp', width: 400, height: 300 } },
  }

  it('يعيد نسخة thumb للمرجع الذي له نسخ', () => {
    expect(thumbReference(A, variants)).toBe('/uploads/product/2026/12/a.thumb400.webp')
  })

  it('[CRITICAL] يسقط إلى الأصل: خادمٌ أقدم بلا خريطة، صورةٌ بلا نسخ، نسخةٌ بلا thumb', () => {
    expect(thumbReference(A, undefined)).toBe(A)
    expect(thumbReference('/uploads/product/2020/01/old.jpg', variants)).toBe('/uploads/product/2020/01/old.jpg')
    expect(thumbReference(A, { [A]: {} })).toBe(A)
  })

  it('لا مرجع ⇒ لا صورة', () => {
    expect(thumbReference(null, variants)).toBeNull()
    expect(thumbReference(undefined, variants)).toBeNull()
    expect(thumbReference('', variants)).toBeNull()
  })
})
