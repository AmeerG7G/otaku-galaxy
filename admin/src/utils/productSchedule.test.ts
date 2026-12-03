import { describe, expect, it } from 'vitest'
import { previewLifecycle, priceRequired, scheduleFromFields, scheduleToFields } from './productSchedule'

/**
 * جدولة الظهور والبيع في اللوحة (100): الحقول بتوقيت بغداد ← لحظات UTC، وكل
 * موعدٍ مستقل، والمحمَّل الذي لم يُلمس يعود كما هو ولو صار ماضياً.
 */
const NOW = new Date('2026-11-23T12:00:00.000Z')

describe('scheduleFromFields', () => {
  it('مثال المالك: ظهور 2027-01-23 وبيع 2027-02-23 بتوقيت بغداد ← UTC', () => {
    const result = scheduleFromFields(
      { visibility: 'scheduled', publishDate: '2027-01-23', publishTime: '10:00', saleMode: 'scheduled', saleDate: '2027-02-23', saleTime: '09:00' },
      undefined,
      NOW,
    )
    expect(result).toEqual({
      ok: true,
      isActive: true,
      publishAt: '2027-01-23T07:00:00.000Z',
      availableForSaleAt: '2027-02-23T06:00:00.000Z',
    })
  })

  it('مسودّة مخفية: غير نشط، والموعد المكتوب يُحفظ ولا يُلزم', () => {
    expect(scheduleFromFields({ visibility: 'hidden', saleMode: 'with_publish' }, undefined, NOW)).toEqual({
      ok: true, isActive: false, publishAt: null, availableForSaleAt: null,
    })
    expect(
      scheduleFromFields({ visibility: 'hidden', publishDate: '2027-01-23', publishTime: '10:00', saleMode: 'with_publish' }, undefined, NOW),
    ).toMatchObject({ ok: true, isActive: false, publishAt: '2027-01-23T07:00:00.000Z' })
  })

  it('أخطاء واضحة: موعدٌ ناقص، بلا وقت، في الماضي، وبيعٌ قبل الظهور', () => {
    expect(scheduleFromFields({ visibility: 'scheduled', saleMode: 'with_publish' }, undefined, NOW)).toEqual({
      ok: false, field: 'publishDate', message: 'اكتب موعد الظهور',
    })
    expect(scheduleFromFields({ visibility: 'scheduled', publishDate: '2027-01-23', saleMode: 'with_publish' }, undefined, NOW))
      .toMatchObject({ ok: false, field: 'publishDate' })
    expect(scheduleFromFields({ visibility: 'scheduled', publishDate: '2026-01-01', publishTime: '10:00', saleMode: 'with_publish' }, undefined, NOW))
      .toMatchObject({ ok: false, field: 'publishDate', message: expect.stringContaining('الماضي') })
    expect(
      scheduleFromFields(
        { visibility: 'scheduled', publishDate: '2027-02-01', publishTime: '10:00', saleMode: 'scheduled', saleDate: '2027-01-23', saleTime: '10:00' },
        undefined,
        NOW,
      ),
    ).toEqual({ ok: false, field: 'saleDate', message: 'موعد البيع لا يسبق موعد الظهور' })
  })

  it('المحمَّل الذي لم يُلمس يعود كما هو ولو صار ماضياً؛ «ظاهر الآن» يُبقي الموعد الماضي سجلّاً', () => {
    const loaded = { isActive: true, publishAt: '2026-01-01T07:00:00.000Z', availableForSaleAt: '2026-02-01T06:00:00.000Z' }
    const fields = scheduleToFields(loaded, NOW)
    expect(fields).toMatchObject({ visibility: 'now', saleMode: 'scheduled', saleDate: '2026-02-01', saleTime: '09:00' })
    expect(scheduleFromFields(fields, loaded, NOW)).toEqual({ ok: true, ...loaded })
  })

  it('إعادة الجدولة: موعدٌ واحد يتغيّر والآخر كما هو', () => {
    const loaded = { isActive: true, publishAt: '2027-01-23T07:00:00.000Z', availableForSaleAt: '2027-02-23T06:00:00.000Z' }
    const fields = { ...scheduleToFields(loaded, NOW), saleDate: '2027-03-01' }
    expect(scheduleFromFields(fields, loaded, NOW)).toEqual({
      ok: true, isActive: true, publishAt: loaded.publishAt, availableForSaleAt: '2027-03-01T06:00:00.000Z',
    })
  })
})

describe('المعاينة والسعر', () => {
  it('السعر لا يلزم المخفي ولا «قريباً»', () => {
    expect(priceRequired({ visibility: 'hidden', saleMode: 'with_publish' })).toBe(false)
    expect(priceRequired({ visibility: 'now', saleMode: 'scheduled' })).toBe(false)
    expect(priceRequired({ visibility: 'now', saleMode: 'with_publish' })).toBe(true)
  })

  it('المرحلة كما سيحسمها الخادم', () => {
    const base = { ok: true as const, isActive: true, publishAt: null, availableForSaleAt: null }
    expect(previewLifecycle({ ...base, isActive: false }, { price: 1, stock: 1 }, NOW).lifecycle).toBe('hidden')
    expect(previewLifecycle({ ...base, publishAt: '2027-01-01T00:00:00Z' }, { price: 1, stock: 1 }, NOW).lifecycle).toBe('scheduled')
    expect(previewLifecycle({ ...base, availableForSaleAt: '2027-01-01T00:00:00Z' }, { price: null, stock: 0 }, NOW).lifecycle).toBe('coming_soon')
    expect(previewLifecycle(base, { price: null, stock: 3 }, NOW)).toEqual({ lifecycle: 'sale_blocked', blockers: ['NO_PRICE'] })
    expect(previewLifecycle(base, { price: 5, stock: 0 }, NOW)).toEqual({ lifecycle: 'on_sale', blockers: ['NO_STOCK'] })
  })
})
