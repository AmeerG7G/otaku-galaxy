import { client, get } from './client'
import type { ApiEnvelope } from '../types/api'
import type {
  ListProductsParams,
  Product,
  ProductCreatePayload,
  ProductFormDraft,
  ProductListResponse,
  ProductOption,
  ProductOptionInput,
  ProductUpdatePayload,
  ProductVariant,
  ProductVariantDraft,
} from '../types/products'
import { ApiError } from './client'

export function listProducts(params: ListProductsParams): Promise<ProductListResponse> {
  return get<ProductListResponse>('/admin/products', { params })
}

export interface ProductMutationResult {
  product: Product
  message: string
}

export async function createProduct(
  payload: ProductCreatePayload,
): Promise<ProductMutationResult> {
  const response = await client.post<ApiEnvelope<Product>>('/admin/products', payload)
  return { product: response.data.data!, message: response.data.message ?? '' }
}

export async function updateProduct(
  id: string,
  payload: ProductUpdatePayload,
): Promise<ProductMutationResult> {
  const response = await client.patch<ApiEnvelope<Product>>(`/admin/products/${id}`, payload)
  return { product: response.data.data!, message: response.data.message ?? '' }
}

export async function deleteProduct(id: string): Promise<string> {
  const response = await client.delete<ApiEnvelope<{ id: string; isActive: boolean }>>(
    `/admin/products/${id}`,
  )
  return response.data.message ?? ''
}

async function findProductInAdminList(id: string): Promise<Product | null> {
  let page = 1
  while (page <= 10) {
    const list = await listProducts({ page, limit: 50 })
    const found = list.items.find((item) => item.id === id)
    if (found) return found
    if (!list.hasMore) break
    page += 1
  }
  return null
}

/** محتوى النموذج من الحقلين **الصريحين** — عربيٌّ وحده (2026-11-23). */
function contentDraft(product: Pick<Product, 'nameAr' | 'descriptionAr'>) {
  return {
    nameAr: product.nameAr,
    descriptionAr: product.descriptionAr,
  }
}

function optionToDraft(option: ProductOption): ProductOptionInput {
  return { name: option.name, values: option.values }
}

/**
 * اللون/التصميم من الحقل **الصريح** `colorNameAr`، وسعره الخاص (096) — خادمٌ
 * أقدم لا يرسل `priceOverride` فيرث.
 */
export function variantToDraft(variant: ProductVariant): ProductVariantDraft {
  return {
    id: variant.id,
    colorName: variant.colorNameAr ?? variant.colorName,
    colorHex: variant.colorHex ?? null,
    imageUrl: variant.imageUrl,
    stock: variant.stock,
    isActive: variant.isActive,
    priceOverride: variant.priceOverride ?? null,
  }
}

function adminProductToDraft(product: Product, options: ProductOption[]): ProductFormDraft {
  return {
    ...contentDraft(product),
    price: product.price,
    // خادمٌ أقدم من 085 لا يرسل الحقل: لا عرض.
    pairPrice: product.pairPrice ?? null,
    variantKind: product.variantKind ?? 'color',
    stock: product.stock,
    categoryId: product.categoryId,
    subcategoryId: product.subcategoryId,
    images: product.images,
    options: options.map(optionToDraft),
    // خادمٌ أقدم من ٠٨٧ لا يرسل الحقل: لا ألوان. الترتيب `sortOrder` كما في العقد.
    variants: [...(product.variants ?? [])]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map(variantToDraft),
    isActive: product.isActive,
    isOffer: product.isOffer,
    isSelected: product.isSelected,
    rating: product.rating,
    reviewCount: product.reviewCount,
    previousPrice: product.previousPrice,
    hasDeliveryPromo: product.hasDeliveryPromo,
    deliveryPromoAmount: product.deliveryPromoAmount ?? 0,
    franchiseIds: product.franchiseIds,
    // [CRITICAL] بلا هذا يصل النموذجَ حقلٌ فارغ، و`handleSubmit` يرسل
    // `restockAt: null` صراحةً — فيمسح حفظُ منتجٍ معطّل موعدَه المحفوظ.
    restockAt: product.restockAt ?? null,
    // الجدولة (100) — خادمٌ أقدم لا يرسلها: ظاهرٌ ويُباع كما كان.
    publishAt: product.publishAt ?? null,
    availableForSaleAt: product.availableForSaleAt ?? null,
    lifecycle: product.lifecycle,
    saleBlockers: product.saleBlockers ?? [],
  }
}

export interface ProductForEdit {
  draft: ProductFormDraft
  optionsLoaded: boolean
}

/**
 * المنتج لصفحة التعديل من مسار الإدارة — الموقوف أيضاً، وخياراته بترجمتها.
 *
 * [CRITICAL] كانت الصفحة تقرأ المسار العام (`/catalog/products/:id`): خياراتٌ
 * محسومة إلى العربية بلا ترجمتها، فكان كل حفظٍ يُعيدها بلا كردية ويمحوها،
 * والمنتج الموقوف 404 هناك فيُفتح بلا خيارات.
 *
 * خادمٌ أقدم من المسار (404): القائمة الإدارية بلا خيارات و`optionsLoaded:
 * false` — الحفظ لا يرسل الخيارات فلا يمسّها، كما كان للمنتج الموقوف.
 */
export async function getProductForEdit(id: string): Promise<ProductForEdit> {
  try {
    const response = await client.get<ApiEnvelope<Product>>(`/admin/products/${id}`)
    const product = response.data.data
    if (!product) throw new ApiError('المنتج غير موجود', 404, 'NOT_FOUND')
    return { draft: adminProductToDraft(product, product.options ?? []), optionsLoaded: true }
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      const product = await findProductInAdminList(id)
      if (product) {
        return { draft: adminProductToDraft(product, []), optionsLoaded: false }
      }
      throw error
    }
    throw error
  }
}

export type PublicationAction = 'publish_now' | 'hide' | 'start_sale'

/** نشر الآن / إخفاء / فتح البيع الآن (100) — مسارٌ ضيّق تحت قفل المنتج. */
export async function productPublication(id: string, action: PublicationAction): Promise<ProductMutationResult> {
  const response = await client.post<ApiEnvelope<Product>>(`/admin/products/${id}/publication`, { action })
  return { product: response.data.data!, message: response.data.message ?? '' }
}

// ── الإنشاء بالجملة (STEP 100) ──

export interface BulkCreatedProduct {
  index: number
  id: string
  nameAr: string
}

export interface BulkCreateResult {
  count: number
  products: BulkCreatedProduct[]
  replayed: boolean
  message: string
}

/** مشكلة بندٍ أعادها الخادم — `index` موضعه في `items`، `null` لحقلٍ عامّ. */
export interface BulkServerIssue {
  index: number | null
  field: string | null
  message: string
}

/** مهلة الدفعة — حتى ٨٠ منتجاً في معاملةٍ واحدة؛ مهلة JSON العادية (١٥ ث) ضيّقة. */
export const BULK_CREATE_TIMEOUT_MS = 90_000

/**
 * `POST /admin/products/bulk` بمفتاح عدم التكرار. المستدعي يحتفظ بالمفتاح نفسه
 * لكل إعادةٍ للدفعة نفسها: ردٌّ ضاع بعد الالتزام يعود «أُنشئت مسبقاً» لا تكراراً.
 */
export async function bulkCreateProducts(
  payload: unknown,
  idempotencyKey: string,
): Promise<BulkCreateResult> {
  const response = await client.post<ApiEnvelope<Omit<BulkCreateResult, 'message'>>>(
    '/admin/products/bulk',
    payload,
    { headers: { 'Idempotency-Key': idempotencyKey }, timeout: BULK_CREATE_TIMEOUT_MS },
  )
  const data = response.data.data
  if (!data || !Array.isArray(data.products)) {
    throw new ApiError('استجابة غير صالحة من الخادم — أعد المحاولة', response.status, 'INVALID_RESPONSE')
  }
  return { ...data, message: response.data.message ?? '' }
}

/** مشاكل البنود من خطأ الخادم (`error.details.items`) — فارغة لغير ذلك. */
export function bulkServerIssues(error: unknown): BulkServerIssue[] {
  if (!(error instanceof ApiError)) return []
  const items = (error.details as { items?: unknown } | undefined)?.items
  if (!Array.isArray(items)) return []
  return items.filter(
    (issue): issue is BulkServerIssue =>
      !!issue && typeof issue === 'object' && typeof (issue as BulkServerIssue).message === 'string',
  )
}

export interface ProductScheduleAlert {
  id: string
  productId: string
  productName: string
  kind: 'publish' | 'sale'
  scheduledFor: string
  status: 'blocked' | 'failed'
  reasons: string[]
  reasonTexts: string[]
  error: string | null
  attempts: number
  processedAt: string
}

/** تنبيهات الجدولة القائمة (100): موعد بيعٍ حلّ وتعذّر، أو عطل معالجة. */
export function listProductScheduleAlerts(): Promise<ProductScheduleAlert[]> {
  return get<ProductScheduleAlert[]>('/admin/products/schedule-alerts')
}

export interface ProductFlags {
  isOffer?: boolean
  isSelected?: boolean
}

/**
 * رفع/إنزال علَمَي «عرض» و«مختارة».
 *
 * [CRITICAL] تعديلٌ جزئي خالص: الحقل الغائب عن `PATCH` لا يُمسّ على الخادم،
 * فالصور والخيارات تبقى كما هي بلا إعادة إرسالها.
 *
 * كانت هذه الدالة تقرأ المنتج أولاً من `/catalog/products/:id` العام ثم
 * تُعيد إرسال صوره وخياراته مع العَلَم — التفافٌ حول عيبٍ قديم في مسار
 * التعديل زال منذ إصلاح حفظ المنتج. وقد بقي يكلّف ثلاثة أشياء: طلبٌ زائد،
 * وحذفٌ وإعادة إدراج لكل صور المنتج وخياراته عند كل نقرة تبديل، وفشلٌ تامّ
 * على المنتج المعطّل — لأن المسار العام يعيد له 404، فتحوّل إلى رسالة
 * «لا يمكن تغيير حالاته» تصف قيداً لا وجود له على الخادم.
 */
export async function patchProductFlags(
  id: string,
  flags: ProductFlags,
): Promise<ProductMutationResult> {
  // [SECURITY] STEP 64: مسار «العروض» الضيّق — علَما العرض/الاختيار وحدهما.
  // صلاحية «العروض» لا تفتح تعديل المنتج الكامل (السعر، المخزون، الصور).
  const response = await client.patch<ApiEnvelope<Product>>(`/admin/offers/${id}`, flags)
  return { product: response.data.data!, message: response.data.message ?? '' }
}