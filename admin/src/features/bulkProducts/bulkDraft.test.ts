import { describe, expect, it } from 'vitest'
import {
  draftReducer,
  emptyDraft,
  fromStoredDraft,
  itemIssues,
  MAX_BULK_PRODUCTS,
  MAX_IMAGES_PER_PRODUCT,
  newImage,
  toBulkPayload,
  toStoredDraft,
  type BulkDraft,
  type DraftAction,
} from './bulkDraft'

/**
 * مسودّة الإنشاء بالجملة (STEP 100): القيمة المشتركة تعيينٌ أوّلي يحترم ما
 * عدّله المسؤول في كل بند — حقلاً حقلاً — و«استبدال الكل» وحده يكتب فوقه.
 */

const file = (name = 'a.png') => new File([new Uint8Array([1])], name, { type: 'image/png' })
const run = (draft: BulkDraft, ...actions: DraftAction[]) => actions.reduce(draftReducer, draft)

function withItems(count: number): BulkDraft {
  return run(emptyDraft(), { type: 'addItems', images: Array.from({ length: count }, () => newImage(file())) })
}

const uploaded = (draft: BulkDraft) =>
  draft.items.reduce(
    (d, item, i) => draftReducer(d, { type: 'patchImage', imageKey: item.primary.key, patch: { state: 'done', ref: `/uploads/product/${i}.png` } }),
    draft,
  )

describe('القيم المشتركة تحفظ التعديل الفردي', () => {
  it('the approved example: product 3 at 7,000 survives a shared change to 6,000', () => {
    let draft = run(withItems(80), { type: 'setShared', field: 'price', value: 5000 })
    expect(draft.items.every((item) => item.values.price === 5000)).toBe(true)

    draft = run(draft, { type: 'setItemValue', itemKey: draft.items[2]!.key, field: 'price', value: 7000 })
    draft = run(draft, { type: 'setShared', field: 'price', value: 6000 })

    expect(draft.items[2]!.values.price).toBe(7000)
    expect(draft.items.filter((_, i) => i !== 2).every((item) => item.values.price === 6000)).toBe(true)
  })

  it('tracks overrides per field, not with one dirty flag', () => {
    let draft = run(withItems(3), { type: 'setShared', field: 'nameAr', value: 'Pen' }, { type: 'setShared', field: 'stock', value: 5 })
    const key = draft.items[0]!.key
    draft = run(draft, { type: 'setItemValue', itemKey: key, field: 'nameAr', value: 'Pen ناروتو' })
    draft = run(
      draft,
      { type: 'setShared', field: 'nameAr', value: 'قلم' },
      { type: 'setShared', field: 'stock', value: 9 },
      { type: 'setShared', field: 'descriptionAr', value: 'وصف' },
    )
    expect(draft.items[0]!.values).toEqual({ nameAr: 'Pen ناروتو', descriptionAr: 'وصف', price: null, stock: 9 })
    expect(draft.items[0]!.overridden).toEqual({ nameAr: true, descriptionAr: false, price: false, stock: false })
    expect(draft.items[1]!.values.nameAr).toBe('قلم')
  })

  it('never appends numbers or file names to the shared name', () => {
    let draft = run(emptyDraft(), { type: 'setShared', field: 'nameAr', value: 'Pen' })
    draft = run(draft, { type: 'addItems', images: [newImage(file('IMG_001.png')), newImage(file('IMG_002.png'))] })
    expect(draft.items.map((item) => item.values.nameAr)).toEqual(['Pen', 'Pen'])
  })

  it('changing one product never changes another', () => {
    let draft = withItems(4)
    draft = run(draft, { type: 'setItemValue', itemKey: draft.items[1]!.key, field: 'descriptionAr', value: 'خاص' })
    expect(draft.items.map((item) => item.values.descriptionAr)).toEqual(['', 'خاص', '', ''])
  })

  it('Overwrite All replaces every value and clears the overrides of that field only', () => {
    let draft = run(withItems(3), { type: 'setShared', field: 'price', value: 5000 })
    draft = run(
      draft,
      { type: 'setItemValue', itemKey: draft.items[0]!.key, field: 'price', value: 7000 },
      { type: 'setItemValue', itemKey: draft.items[0]!.key, field: 'stock', value: 2 },
      { type: 'overwriteAll', field: 'price' },
    )
    expect(draft.items.map((item) => item.values.price)).toEqual([5000, 5000, 5000])
    expect(draft.items[0]!.overridden.price).toBe(false)
    expect(draft.items[0]!.overridden.stock).toBe(true)
    expect(draft.items[0]!.values.stock).toBe(2)
  })

  it('reset returns one field of one product to the shared value', () => {
    let draft = run(withItems(2), { type: 'setShared', field: 'stock', value: 4 })
    const key = draft.items[0]!.key
    draft = run(draft, { type: 'setItemValue', itemKey: key, field: 'stock', value: 1 }, { type: 'resetItemValue', itemKey: key, field: 'stock' })
    expect(draft.items[0]!.values.stock).toBe(4)
    expect(draft.items[0]!.overridden.stock).toBe(false)
  })
})

describe('البنود والصور', () => {
  it('caps a batch at 80 products, one per primary image', () => {
    const draft = withItems(85)
    expect(draft.items).toHaveLength(MAX_BULK_PRODUCTS)
    expect(new Set(draft.items.map((item) => item.key)).size).toBe(MAX_BULK_PRODUCTS)
  })

  it('keeps every gallery on its own product and caps it with the primary at 10', () => {
    let draft = withItems(2)
    const [a, b] = draft.items
    draft = run(draft, { type: 'addGallery', itemKey: a!.key, images: Array.from({ length: 12 }, () => newImage(file())) })
    expect(draft.items[0]!.gallery).toHaveLength(MAX_IMAGES_PER_PRODUCT - 1)
    expect(draft.items[1]!.gallery).toHaveLength(0)
    const g = draft.items[0]!.gallery[0]!.key
    draft = run(draft, { type: 'removeGallery', itemKey: b!.key, imageKey: g })
    expect(draft.items[0]!.gallery).toHaveLength(MAX_IMAGES_PER_PRODUCT - 1)
    draft = run(draft, { type: 'removeGallery', itemKey: a!.key, imageKey: g })
    expect(draft.items[0]!.gallery).toHaveLength(MAX_IMAGES_PER_PRODUCT - 2)
  })

  it('writes an upload result into the image with that key, wherever it now sits', () => {
    let draft = withItems(3)
    const target = draft.items[2]!.primary.key
    draft = run(draft, { type: 'removeItem', itemKey: draft.items[0]!.key })
    draft = run(draft, { type: 'patchImage', imageKey: target, patch: { state: 'done', ref: '/uploads/product/x.png' } })
    expect(draft.items[1]!.primary.ref).toBe('/uploads/product/x.png')
    expect(draft.items[0]!.primary.ref).toBeUndefined()
  })

  it('replace swaps only the chosen image', () => {
    let draft = uploaded(withItems(2))
    const replacement = newImage(file())
    draft = run(draft, { type: 'replaceImage', imageKey: draft.items[0]!.primary.key, image: replacement })
    expect(draft.items[0]!.primary).toBe(replacement)
    expect(draft.items[1]!.primary.ref).toBe('/uploads/product/1.png')
  })
})

describe('التحقق وما يُرسَل', () => {
  it('flags missing uploads and invalid fields with the same rules as the server', () => {
    let draft = withItems(1)
    expect(itemIssues(draft.items[0]!).map((issue) => issue.field)).toEqual(['primary', 'nameAr', 'descriptionAr', 'price', 'stock'])
    draft = uploaded(run(
      draft,
      { type: 'setShared', field: 'nameAr', value: 'ق' },
      { type: 'setShared', field: 'descriptionAr', value: 'وصف' },
      { type: 'setShared', field: 'price', value: 0 },
      { type: 'setShared', field: 'stock', value: 1.5 },
    ))
    expect(itemIssues(draft.items[0]!).map((issue) => issue.field)).toEqual(['nameAr', 'price', 'stock'])
    draft = run(
      draft,
      { type: 'setShared', field: 'nameAr', value: 'قلم' },
      { type: 'setShared', field: 'price', value: 5000 },
      { type: 'setShared', field: 'stock', value: 0 },
    )
    expect(itemIssues(draft.items[0]!)).toEqual([])
  })

  it('a failed or pending gallery image blocks the product', () => {
    let draft = run(uploaded(withItems(1)), { type: 'setShared', field: 'nameAr', value: 'قلم' }, { type: 'setShared', field: 'descriptionAr', value: 'و' }, { type: 'setShared', field: 'price', value: 1 }, { type: 'setShared', field: 'stock', value: 1 })
    const image = newImage(file())
    draft = run(draft, { type: 'addGallery', itemKey: draft.items[0]!.key, images: [image] })
    expect(itemIssues(draft.items[0]!).map((i) => i.field)).toEqual(['gallery'])
    draft = run(draft, { type: 'patchImage', imageKey: image.key, patch: { state: 'failed', error: 'x' } })
    expect(itemIssues(draft.items[0]!)[0]!.message).toMatch(/تعذّر/)
  })

  it('builds one payload: primary first, then the gallery, with the batch publication', () => {
    let draft = run(uploaded(withItems(2)), { type: 'setShared', field: 'nameAr', value: ' Pen ' }, { type: 'setShared', field: 'descriptionAr', value: 'وصف' }, { type: 'setShared', field: 'price', value: 5000 }, { type: 'setShared', field: 'stock', value: 3 })
    const extra = newImage(file())
    draft = run(draft, { type: 'addGallery', itemKey: draft.items[1]!.key, images: [extra] }, { type: 'patchImage', imageKey: extra.key, patch: { state: 'done', ref: '/uploads/product/extra.png' } })
    const payload = toBulkPayload(draft, { categoryId: 'c1', subcategoryId: null }, { isActive: true, publishAt: '2030-01-01T09:00:00+03:00', availableForSaleAt: null })
    expect(payload).toEqual({
      categoryId: 'c1',
      subcategoryId: null,
      isActive: true,
      publishAt: '2030-01-01T09:00:00+03:00',
      availableForSaleAt: null,
      items: [
        { nameAr: 'Pen', descriptionAr: 'وصف', price: 5000, stock: 3, images: ['/uploads/product/0.png'] },
        { nameAr: 'Pen', descriptionAr: 'وصف', price: 5000, stock: 3, images: ['/uploads/product/1.png', '/uploads/product/extra.png'] },
      ],
    })
  })

  it('stores only fully uploaded products (references, never file bytes) and restores them', () => {
    let draft = uploaded(withItems(2))
    draft = run(draft, { type: 'setItemValue', itemKey: draft.items[0]!.key, field: 'price', value: 9 }, { type: 'addItems', images: [newImage(file())] })
    const stored = toStoredDraft(draft, { categoryId: 'c1', subcategoryId: null })
    expect(stored.items).toHaveLength(2)
    expect(JSON.stringify(stored)).not.toContain('blob:')
    const restored = fromStoredDraft(JSON.parse(JSON.stringify(stored)))!
    expect(restored.categoryId).toBe('c1')
    expect(restored.draft.items[0]!.values.price).toBe(9)
    expect(restored.draft.items[0]!.overridden.price).toBe(true)
    expect(restored.draft.items[0]!.primary).toMatchObject({ state: 'done', ref: '/uploads/product/0.png' })
    expect(fromStoredDraft({ version: 2 })).toBeNull()
  })
})
