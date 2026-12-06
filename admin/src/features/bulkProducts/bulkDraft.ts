/**
 * مسودّة الإنشاء بالجملة (STEP 100) — حالةٌ نقيّة بلا React ولا شبكة.
 *
 * كل بندٍ منتجٌ مستقلّ: صورته الرئيسية، معرضه الإضافي، وقيمه الأربع (الاسم،
 * الوصف، السعر، المخزون). القيم المشتركة **تعيين أوّلي** لا مزامنة:
 *   • تغيير قيمةٍ مشتركة يصل البنود التي لم يُعدَّل حقلها يدوياً فقط.
 *   • تعديل حقلٍ في بندٍ يعلّم ذلك الحقل وحده «معدَّلاً» (لكل حقلٍ علمه).
 *   • «استبدال الكل» صريحٌ بتأكيد: يكتب القيمة في كل البنود ويمحو الأعلام.
 *
 * المفاتيح (`key`) ثابتة ومولَّدة هنا — لا موضع ولا اسم ملف: الرفع يكتب نتيجته
 * في الصورة التي تحمل مفتاحها **الآن** مهما حُذف أو أُعيد ترتيب ما حولها.
 */

export const MAX_BULK_PRODUCTS = 80
/** سقف صور المنتج الواحد مع الرئيسية — سقف الخادم (`images.max(10)`). */
export const MAX_IMAGES_PER_PRODUCT = 10
export const NAME_MIN = 2
export const NAME_MAX = 120
export const DESCRIPTION_MAX = 3000
export const PRICE_MAX = 1_000_000_000
export const STOCK_MAX = 100_000

export type SharedField = 'nameAr' | 'descriptionAr' | 'price' | 'stock'
export const SHARED_FIELDS: readonly SharedField[] = ['nameAr', 'descriptionAr', 'price', 'stock']

export const FIELD_LABEL: Record<SharedField, string> = {
  nameAr: 'الاسم',
  descriptionAr: 'الوصف',
  price: 'السعر',
  stock: 'المخزون',
}

export type UploadState = 'queued' | 'uploading' | 'waiting' | 'done' | 'failed'

export interface DraftImage {
  key: string
  /** الملف المحليّ ما دام لم يُرفع بنجاح — لإعادة المحاولة بلا اختيارٍ جديد. */
  file?: File
  /** `blob:` للمعاينة قبل الرفع — يُلغى عند الإزالة أو الاستبدال أو الخروج. */
  previewUrl?: string
  /** مرجع `/uploads/…` بعد نجاح الرفع — هو ما يُرسَل. */
  ref?: string
  state: UploadState
  progress: number
  error?: string
}

export interface ItemValues {
  nameAr: string
  descriptionAr: string
  price: number | null
  stock: number | null
}

export interface DraftItem {
  key: string
  primary: DraftImage
  gallery: DraftImage[]
  values: ItemValues
  /** لكل حقلٍ علمه: `true` = عدّله المسؤول في هذا البند، فلا تمسّه القيمة المشتركة. */
  overridden: Record<SharedField, boolean>
}

export interface BulkDraft {
  shared: ItemValues
  items: DraftItem[]
}

let counter = 0
/** مفتاحٌ فريد في الجلسة — `crypto.randomUUID` حيث وُجد. */
export function newKey(prefix: string): string {
  counter += 1
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${counter}`
  return `${prefix}-${random}`
}

const noOverrides = (): Record<SharedField, boolean> => ({
  nameAr: false,
  descriptionAr: false,
  price: false,
  stock: false,
})

export function emptyDraft(): BulkDraft {
  return { shared: { nameAr: '', descriptionAr: '', price: null, stock: null }, items: [] }
}

export function newImage(file: File, previewUrl?: string): DraftImage {
  return { key: newKey('img'), file, previewUrl, state: 'queued', progress: 0 }
}

export type DraftAction =
  | { type: 'addItems'; images: DraftImage[] }
  | { type: 'removeItem'; itemKey: string }
  | { type: 'setItemValue'; itemKey: string; field: SharedField; value: ItemValues[SharedField] }
  | { type: 'resetItemValue'; itemKey: string; field: SharedField }
  | { type: 'setShared'; field: SharedField; value: ItemValues[SharedField] }
  | { type: 'overwriteAll'; field: SharedField }
  | { type: 'replaceImage'; imageKey: string; image: DraftImage }
  | { type: 'patchImage'; imageKey: string; patch: Partial<DraftImage> }
  | { type: 'addGallery'; itemKey: string; images: DraftImage[] }
  | { type: 'removeGallery'; itemKey: string; imageKey: string }
  | { type: 'moveGallery'; itemKey: string; from: number; to: number }
  | { type: 'restore'; draft: BulkDraft }

function mapImages(items: DraftItem[], imageKey: string, change: (image: DraftImage) => DraftImage): DraftItem[] {
  let touched = false
  const next = items.map((item) => {
    if (item.primary.key === imageKey) {
      touched = true
      return { ...item, primary: change(item.primary) }
    }
    const index = item.gallery.findIndex((image) => image.key === imageKey)
    if (index < 0) return item
    touched = true
    const gallery = item.gallery.slice()
    gallery[index] = change(gallery[index]!)
    return { ...item, gallery }
  })
  return touched ? next : items
}

export function draftReducer(draft: BulkDraft, action: DraftAction): BulkDraft {
  switch (action.type) {
    case 'addItems': {
      const room = MAX_BULK_PRODUCTS - draft.items.length
      const added = action.images.slice(0, Math.max(0, room)).map<DraftItem>((primary) => ({
        key: newKey('item'),
        primary,
        gallery: [],
        values: { ...draft.shared },
        overridden: noOverrides(),
      }))
      return added.length ? { ...draft, items: [...draft.items, ...added] } : draft
    }
    case 'removeItem':
      return { ...draft, items: draft.items.filter((item) => item.key !== action.itemKey) }
    case 'setItemValue':
      return {
        ...draft,
        items: draft.items.map((item) =>
          item.key === action.itemKey
            ? {
                ...item,
                values: { ...item.values, [action.field]: action.value },
                overridden: { ...item.overridden, [action.field]: true },
              }
            : item,
        ),
      }
    case 'resetItemValue':
      return {
        ...draft,
        items: draft.items.map((item) =>
          item.key === action.itemKey
            ? {
                ...item,
                values: { ...item.values, [action.field]: draft.shared[action.field] },
                overridden: { ...item.overridden, [action.field]: false },
              }
            : item,
        ),
      }
    case 'setShared':
      // التعيين المشترك يصل غير المعدَّل وحده — المعدَّل يبقى كما كتبه المسؤول.
      return {
        shared: { ...draft.shared, [action.field]: action.value },
        items: draft.items.map((item) =>
          item.overridden[action.field] ? item : { ...item, values: { ...item.values, [action.field]: action.value } },
        ),
      }
    case 'overwriteAll':
      return {
        ...draft,
        items: draft.items.map((item) => ({
          ...item,
          values: { ...item.values, [action.field]: draft.shared[action.field] },
          overridden: { ...item.overridden, [action.field]: false },
        })),
      }
    case 'replaceImage':
      return { ...draft, items: mapImages(draft.items, action.imageKey, () => action.image) }
    case 'patchImage':
      return { ...draft, items: mapImages(draft.items, action.imageKey, (image) => ({ ...image, ...action.patch })) }
    case 'addGallery':
      return {
        ...draft,
        items: draft.items.map((item) => {
          if (item.key !== action.itemKey) return item
          const room = MAX_IMAGES_PER_PRODUCT - 1 - item.gallery.length
          return { ...item, gallery: [...item.gallery, ...action.images.slice(0, Math.max(0, room))] }
        }),
      }
    case 'removeGallery':
      return {
        ...draft,
        items: draft.items.map((item) =>
          item.key === action.itemKey
            ? { ...item, gallery: item.gallery.filter((image) => image.key !== action.imageKey) }
            : item,
        ),
      }
    case 'moveGallery':
      return {
        ...draft,
        items: draft.items.map((item) => {
          if (item.key !== action.itemKey) return item
          const gallery = item.gallery.slice()
          const [moved] = gallery.splice(action.from, 1)
          if (!moved) return item
          gallery.splice(Math.max(0, Math.min(action.to, gallery.length)), 0, moved)
          return { ...item, gallery }
        }),
      }
    case 'restore':
      return action.draft
  }
}

/** كل صور المسودّة (رئيسية ومعرض) — لعدّ التقدّم وإلغاء المعاينات. */
export function allImages(draft: BulkDraft): DraftImage[] {
  return draft.items.flatMap((item) => [item.primary, ...item.gallery])
}

export interface UploadSummary {
  total: number
  done: number
  failed: number
  active: number
  waiting: number
}

export function uploadSummary(draft: BulkDraft): UploadSummary {
  const images = allImages(draft)
  return {
    total: images.length,
    done: images.filter((image) => image.state === 'done').length,
    failed: images.filter((image) => image.state === 'failed').length,
    active: images.filter((image) => image.state === 'uploading').length,
    waiting: images.filter((image) => image.state === 'queued' || image.state === 'waiting').length,
  }
}

// ── التحقق ──

export interface ItemIssue {
  field: SharedField | 'primary' | 'gallery'
  message: string
}

/** مشاكل بندٍ واحد — القواعد نفسها التي يفرضها الخادم (`bulkProductItem`). */
export function itemIssues(item: DraftItem): ItemIssue[] {
  const issues: ItemIssue[] = []
  const { primary, gallery, values } = item
  if (primary.state === 'failed') issues.push({ field: 'primary', message: 'تعذّر رفع الصورة الرئيسية — أعد المحاولة أو استبدلها' })
  else if (primary.state !== 'done' || !primary.ref) issues.push({ field: 'primary', message: 'الصورة الرئيسية لم تُرفع بعد' })
  if (gallery.some((image) => image.state === 'failed')) issues.push({ field: 'gallery', message: 'صورةٌ إضافية تعذّر رفعها — أعد المحاولة أو احذفها' })
  else if (gallery.some((image) => image.state !== 'done' || !image.ref)) issues.push({ field: 'gallery', message: 'صورٌ إضافية لم يكتمل رفعها' })

  const name = values.nameAr.trim()
  if (!name) issues.push({ field: 'nameAr', message: 'الاسم مطلوب' })
  else if (name.length < NAME_MIN) issues.push({ field: 'nameAr', message: 'الاسم قصير جداً (حرفان كحد أدنى)' })
  else if (name.length > NAME_MAX) issues.push({ field: 'nameAr', message: `الاسم طويل جداً (${NAME_MAX} حرفاً كحد أقصى)` })

  const description = values.descriptionAr.trim()
  if (!description) issues.push({ field: 'descriptionAr', message: 'الوصف مطلوب' })
  else if (description.length > DESCRIPTION_MAX) issues.push({ field: 'descriptionAr', message: `الوصف طويل جداً (${DESCRIPTION_MAX} حرف كحد أقصى)` })

  if (values.price === null || !Number.isFinite(values.price)) issues.push({ field: 'price', message: 'السعر مطلوب' })
  else if (values.price <= 0 || values.price > PRICE_MAX) issues.push({ field: 'price', message: 'السعر يجب أن يكون موجباً' })

  if (values.stock === null || !Number.isFinite(values.stock)) issues.push({ field: 'stock', message: 'المخزون مطلوب' })
  else if (!Number.isInteger(values.stock) || values.stock < 0 || values.stock > STOCK_MAX) {
    issues.push({ field: 'stock', message: `المخزون عددٌ صحيح بين 0 و${STOCK_MAX}` })
  }
  return issues
}

/** تنبيهٌ لا يمنع الإرسال: مخزون صفر = يظهر «نفدت الكمية» ولا يُباع. */
export function itemWarnings(item: DraftItem): string[] {
  return item.values.stock === 0 ? ['المخزون صفر — سيظهر المنتج «نفدت الكمية»'] : []
}

// ── ما يُرسَل ──

export interface BulkPublication {
  isActive: boolean
  publishAt: string | null
  availableForSaleAt: string | null
}

export interface BulkCreatePayload {
  categoryId: string
  subcategoryId: string | null
  isActive: boolean
  publishAt: string | null
  availableForSaleAt: string | null
  items: Array<{ nameAr: string; descriptionAr: string; price: number; stock: number; images: string[] }>
}

/** المسودّة ← جسم الطلب. يُستدعى بعد أن تخلو كل البنود من المشاكل. */
export function toBulkPayload(
  draft: BulkDraft,
  category: { categoryId: string; subcategoryId: string | null },
  publication: BulkPublication,
): BulkCreatePayload {
  return {
    categoryId: category.categoryId,
    subcategoryId: category.subcategoryId,
    isActive: publication.isActive,
    publishAt: publication.publishAt,
    availableForSaleAt: publication.availableForSaleAt,
    items: draft.items.map((item) => ({
      nameAr: item.values.nameAr.trim(),
      descriptionAr: item.values.descriptionAr.trim(),
      price: item.values.price as number,
      stock: item.values.stock as number,
      images: [item.primary, ...item.gallery].map((image) => image.ref as string),
    })),
  }
}

// ── حفظ المسودّة في الجلسة (المراجع فقط، لا الملفات) ──

export interface StoredDraft {
  version: 1
  categoryId?: string
  subcategoryId?: string | null
  shared: ItemValues
  items: Array<{
    key: string
    values: ItemValues
    overridden: Record<SharedField, boolean>
    primary: string
    gallery: string[]
  }>
}

/**
 * ما يُحفظ: البنود التي اكتمل رفع **كل** صورها فقط — ملفٌّ لم يُرفع لا يُستعاد
 * (البايتات لا تُحفظ في الجلسة)، فبندٌ ناقص يُسقط بدل أن يعود بلا صورته.
 */
export function toStoredDraft(
  draft: BulkDraft,
  category: { categoryId?: string; subcategoryId?: string | null },
): StoredDraft {
  return {
    version: 1,
    categoryId: category.categoryId,
    subcategoryId: category.subcategoryId ?? null,
    shared: draft.shared,
    items: draft.items
      .filter((item) => [item.primary, ...item.gallery].every((image) => image.state === 'done' && image.ref))
      .map((item) => ({
        key: item.key,
        values: item.values,
        overridden: item.overridden,
        primary: item.primary.ref as string,
        gallery: item.gallery.map((image) => image.ref as string),
      })),
  }
}

const doneImage = (ref: string): DraftImage => ({ key: newKey('img'), ref, state: 'done', progress: 1 })

export function fromStoredDraft(stored: unknown): { draft: BulkDraft; categoryId?: string; subcategoryId: string | null } | null {
  if (!stored || typeof stored !== 'object' || (stored as StoredDraft).version !== 1) return null
  const value = stored as StoredDraft
  if (!Array.isArray(value.items) || !value.shared) return null
  return {
    categoryId: value.categoryId,
    subcategoryId: value.subcategoryId ?? null,
    draft: {
      shared: value.shared,
      items: value.items.slice(0, MAX_BULK_PRODUCTS).map((item) => ({
        key: item.key,
        values: item.values,
        overridden: { ...noOverrides(), ...item.overridden },
        primary: doneImage(item.primary),
        gallery: item.gallery.slice(0, MAX_IMAGES_PER_PRODUCT - 1).map(doneImage),
      })),
    },
  }
}
