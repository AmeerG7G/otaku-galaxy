import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  App,
  Breadcrumb,
  Button,
  Card,
  Col,
  Descriptions,
  Flex,
  Form,
  Grid,
  Input,
  InputNumber,
  Popconfirm,
  Progress,
  Row,
  Select,
  Space,
  Statistic,
  Steps,
  Table,
  Tag,
  Typography,
  Upload,
} from 'antd'
import { ArrowRightOutlined, CloudUploadOutlined, EditOutlined } from '@ant-design/icons'
import { listAdminCategories } from '../api/categoriesApi'
import { ApiError } from '../api/client'
import { bulkCreateProducts, bulkServerIssues, type BulkServerIssue } from '../api/productsApi'
import ProductScheduleCard from '../components/ProductScheduleCard'
import { formatCurrency } from '../utils/format'
import {
  formatStoreInstant,
  scheduleFromFields,
  scheduleToFields,
  type ScheduleFields,
} from '../utils/productSchedule'
import { resolveMediaUrl } from '../utils/media'
import { NO_IMAGE_PLACEHOLDER } from '../components/ui/placeholder'
import {
  DESCRIPTION_MAX,
  FIELD_LABEL,
  fromStoredDraft,
  itemIssues,
  itemWarnings,
  MAX_BULK_PRODUCTS,
  NAME_MAX,
  toBulkPayload,
  toStoredDraft,
  uploadSummary,
  type DraftItem,
  type ItemIssue,
  type SharedField,
} from '../features/bulkProducts/bulkDraft'
import { useBulkDraft } from '../features/bulkProducts/useBulkDraft'
import { ImageTile, IMAGE_ACCEPT } from '../features/bulkProducts/ImageTile'
import { BulkItemCard } from '../features/bulkProducts/BulkItemCard'
import { BulkItemDrawer } from '../features/bulkProducts/BulkItemDrawer'

/**
 * إنشاء منتجات بالجملة (STEP 100) — `/products/bulk-new`.
 *
 * صورةٌ رئيسية ← منتجٌ مستقلّ كامل (ليست تصاميم منتجٍ واحد). ست مراحل: القسم،
 * الصور، القيم المشتركة، تعديل كل منتج، النشر (البطاقة نفسها للإنشاء الفردي)،
 * والمراجعة. الإرسال طلبٌ واحد بمفتاح عدم تكرار ثابت للدفعة: الخادم ينشئ الكل
 * أو لا شيء، والإعادة بعد انقطاعٍ لا تكرّر.
 */

export const BULK_DRAFT_STORAGE_KEY = 'og-bulk-products-draft'

const STEP_TITLES = ['القسم', 'الصور', 'القيم المشتركة', 'المنتجات', 'النشر', 'المراجعة'] as const

const newIdempotencyKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
        (Number(c) ^ (Math.floor(Math.random() * 16) >> (Number(c) / 4))).toString(16),
      )

interface StoredSession {
  idempotencyKey: string
  draft: ReturnType<typeof toStoredDraft>
}

function readSession(): (ReturnType<typeof fromStoredDraft> & { idempotencyKey: string }) | null {
  try {
    const raw = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(BULK_DRAFT_STORAGE_KEY) : null
    if (!raw) return null
    const parsed = JSON.parse(raw) as StoredSession
    const restored = fromStoredDraft(parsed.draft)
    if (!restored || typeof parsed.idempotencyKey !== 'string' || restored.draft.items.length === 0) return null
    return { ...restored, idempotencyKey: parsed.idempotencyKey }
  } catch {
    return null
  }
}

function clearSession() {
  try {
    sessionStorage.removeItem(BULK_DRAFT_STORAGE_KEY)
  } catch {
    /* التخزين غير متاح — لا شيء يُمسح */
  }
}

/** موضع الصورة في رسالة الخادم (`images.0` الرئيسية، غيرها إضافية). */
function toItemIssue(issue: BulkServerIssue): ItemIssue {
  const field = issue.field ?? ''
  if (field === 'images.0' || field === 'images') return { field: 'primary', message: issue.message }
  if (field.startsWith('images.')) return { field: 'gallery', message: issue.message }
  if (field === 'nameAr' || field === 'descriptionAr' || field === 'price' || field === 'stock') {
    return { field, message: issue.message }
  }
  return { field: 'nameAr', message: issue.message }
}

export default function ProductBulkNewPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { message } = App.useApp()
  const queryClient = useQueryClient()
  const screens = Grid.useBreakpoint()
  const wide = screens.lg === true

  // مسودّةٌ محفوظة في الجلسة (إعادة تحميل الصفحة) — المراجع المرفوعة لا الملفات.
  const [restored] = useState(readSession)
  const controller = useBulkDraft({ initial: restored?.draft })
  const { draft, edit } = controller

  const [categoryId, setCategoryId] = useState<string | undefined>(
    restored?.categoryId ?? searchParams.get('categoryId') ?? undefined,
  )
  const [subcategoryId, setSubcategoryId] = useState<string | null>(
    restored ? restored.subcategoryId : searchParams.get('subcategoryId'),
  )
  const [step, setStep] = useState(restored ? 3 : 0)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [scheduleForm] = Form.useForm()
  const [now, setNow] = useState(() => Date.now())

  /** مفتاحٌ واحد للدفعة طوال حياتها — كل إعادة إرسالٍ تحمله (لا يتجدّد إلا بقرارٍ صريح). */
  const idempotencyKey = useRef(restored?.idempotencyKey ?? newIdempotencyKey())
  const submitting = useRef(false)
  const finished = useRef(false)
  const [keyConflict, setKeyConflict] = useState(false)
  /** مشاكل أعادها الخادم — مربوطةٌ بالبند كما أُرسل؛ تعديله يُسقطها. */
  const [serverIssues, setServerIssues] = useState<{ byKey: Map<string, { item: DraftItem; issues: ItemIssue[] }>; general: string[] }>(
    () => ({ byKey: new Map(), general: [] }),
  )

  const categoriesQuery = useQuery({ queryKey: ['admin-categories'], queryFn: listAdminCategories })
  const categories = categoriesQuery.data?.items ?? []
  const category = categories.find((candidate) => candidate.id === categoryId)
  const subcategory = category?.subcategories.find((candidate) => candidate.id === subcategoryId)
  const categoryLabel = category ? (subcategory ? `${category.name} › ${subcategory.name}` : category.name) : '—'

  // ── المشاكل لكل بند (ذاكرة بالبند نفسه: بندٌ لم يتغيّر لا يُعاد فحصه) ──
  const issueCache = useRef(new WeakMap<DraftItem, ItemIssue[]>())
  const issuesOf = useCallback(
    (item: DraftItem): ItemIssue[] => {
      let local = issueCache.current.get(item)
      if (!local) {
        local = itemIssues(item)
        issueCache.current.set(item, local)
      }
      const server = serverIssues.byKey.get(item.key)
      return server && server.item === item ? [...local, ...server.issues] : local
    },
    [serverIssues],
  )
  const invalidItems = draft.items.filter((item) => issuesOf(item).length > 0)
  const uploads = uploadSummary(draft)

  // ── الحفظ في الجلسة ──
  useEffect(() => {
    if (finished.current) return
    const handle = setTimeout(() => {
      try {
        const stored = toStoredDraft(draft, { categoryId, subcategoryId })
        if (stored.items.length === 0) sessionStorage.removeItem(BULK_DRAFT_STORAGE_KEY)
        else
          sessionStorage.setItem(
            BULK_DRAFT_STORAGE_KEY,
            JSON.stringify({ idempotencyKey: idempotencyKey.current, draft: stored } satisfies StoredSession),
          )
      } catch {
        /* امتلاء التخزين أو منعه — المسودّة في الذاكرة تبقى */
      }
    }, 400)
    return () => clearTimeout(handle)
  }, [draft, categoryId, subcategoryId])

  // ── تحذير المغادرة ──
  const dirty = draft.items.length > 0
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      if (finished.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  // ── عدّاد الانتظار عند حدّ الرفع ──
  const pausedUntil = controller.queueStatus.pausedUntil
  useEffect(() => {
    if (pausedUntil === null) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [pausedUntil])
  const waitSeconds = pausedUntil === null ? 0 : Math.max(0, Math.ceil((pausedUntil - now) / 1000))

  // ── النشر ──
  const scheduleFields = (): ScheduleFields => scheduleForm.getFieldsValue(true) as ScheduleFields
  const firstRef = draft.items.find((item) => item.primary.ref)?.primary.ref
  useEffect(() => {
    // معاينة الزبون في بطاقة النشر تقرأ السعر والمخزون والصورة من النموذج.
    scheduleForm.setFieldsValue({ price: draft.shared.price, stock: draft.shared.stock ?? 0, images: firstRef ? [firstRef] : [] })
  }, [scheduleForm, draft.shared.price, draft.shared.stock, firstRef])

  // ── الإرسال ──
  const submittedItems = useRef<DraftItem[]>([])
  const createMutation = useMutation({
    mutationFn: (payload: unknown) => bulkCreateProducts(payload, idempotencyKey.current),
    onSuccess: (result) => {
      finished.current = true
      clearSession()
      queryClient.invalidateQueries({ queryKey: ['products'] })
      message.success(result.replayed ? `أُنشئت هذه الدفعة مسبقاً (${result.count} منتجاً) — لم تتكرّر` : result.message)
      controller.reset()
      navigate(categoryId ? `/products?categoryId=${categoryId}` : '/products')
    },
    onError: (error: Error) => {
      const issues = bulkServerIssues(error)
      const byKey = new Map<string, { item: DraftItem; issues: ItemIssue[] }>()
      const general: string[] = []
      for (const issue of issues) {
        const item = issue.index === null ? undefined : submittedItems.current[issue.index]
        if (!item) {
          general.push(issue.message)
          continue
        }
        const entry = byKey.get(item.key) ?? { item, issues: [] }
        entry.issues.push(toItemIssue(issue))
        byKey.set(item.key, entry)
      }
      if (issues.length === 0 && error instanceof ApiError && error.status !== 409) general.push(error.message)
      setServerIssues({ byKey, general })
      if (error instanceof ApiError && error.code === 'IDEMPOTENCY_KEY_REUSED') setKeyConflict(true)
      message.error(error.message)
    },
    onSettled: () => {
      submitting.current = false
    },
  })

  const schedule = scheduleFromFields(scheduleFields())
  const canSubmit =
    !!category &&
    draft.items.length > 0 &&
    invalidItems.length === 0 &&
    uploads.active + uploads.waiting === 0 &&
    schedule.ok &&
    !createMutation.isPending

  function submit() {
    // نقرتان سريعتان قبل أن يُعاد الرسم: الثانية لا تُرسل شيئاً.
    if (submitting.current || !canSubmit || !category || !schedule.ok) return
    submitting.current = true
    setServerIssues({ byKey: new Map(), general: [] })
    submittedItems.current = draft.items
    const payload = toBulkPayload(
      draft,
      { categoryId: category.id, subcategoryId: subcategory ? subcategory.id : null },
      { isActive: schedule.isActive, publishAt: schedule.publishAt, availableForSaleAt: schedule.availableForSaleAt },
    )
    createMutation.mutate(payload)
  }

  function startNewKey() {
    idempotencyKey.current = newIdempotencyKey()
    setKeyConflict(false)
  }

  function startOver() {
    clearSession()
    controller.reset()
    idempotencyKey.current = newIdempotencyKey()
    setServerIssues({ byKey: new Map(), general: [] })
    setStep(0)
  }

  const addPrimary = (files: File[]) => {
    const result = controller.addPrimaryFiles(files)
    if (result.dropped > 0) {
      message.warning(`أُضيفت ${result.accepted} صورة فقط — الحد ${MAX_BULK_PRODUCTS} منتجاً في الدفعة الواحدة`)
    }
  }

  const stepReady = (target: number) => (target <= 0 ? true : target === 1 ? !!category : !!category && draft.items.length > 0)
  const goTo = (target: number) => {
    if (stepReady(target)) setStep(target)
  }

  const editingIndex = draft.items.findIndex((item) => item.key === editingKey)
  const editingItem = editingIndex >= 0 ? draft.items[editingIndex] : undefined

  // ═══════════════ المراحل ═══════════════

  const categoryStep = (
    <Card title="اختر قسم الدفعة" data-testid="bulk-step-category">
      <Typography.Paragraph type="secondary">
        كل منتجات الدفعة في هذا القسم. الأقسام هي أقسام المتجر نفسها.
      </Typography.Paragraph>
      <Space size="large" wrap>
        <Form.Item label="القسم" required style={{ marginBottom: 0 }}>
          <Select
            aria-label="القسم"
            style={{ width: 260, maxWidth: '100%' }}
            placeholder="اختر القسم"
            loading={categoriesQuery.isPending}
            value={categoryId}
            options={categories.map((candidate) => ({ value: candidate.id, label: candidate.name }))}
            onChange={(value: string) => {
              setCategoryId(value)
              setSubcategoryId(null)
            }}
            data-testid="bulk-category"
          />
        </Form.Item>
        <Form.Item label="القسم الفرعي" style={{ marginBottom: 0 }}>
          <Select
            aria-label="القسم الفرعي"
            style={{ width: 260, maxWidth: '100%' }}
            placeholder={category ? 'اختياري' : 'اختر القسم أولاً'}
            disabled={!category}
            allowClear
            value={subcategoryId ?? undefined}
            options={(category?.subcategories ?? []).map((candidate) => ({ value: candidate.id, label: candidate.name }))}
            onChange={(value: string | undefined) => setSubcategoryId(value ?? null)}
          />
        </Form.Item>
      </Space>
    </Card>
  )

  const uploadStep = (
    <Card title="صور المنتجات — صورةٌ رئيسية لكل منتج" data-testid="bulk-step-upload">
      <Upload.Dragger
        accept={IMAGE_ACCEPT}
        multiple
        showUploadList={false}
        disabled={draft.items.length >= MAX_BULK_PRODUCTS}
        beforeUpload={(file, list) => {
          // يُستدعى لكل ملف: الدفعة كلها مرةً واحدة بترتيب الاختيار.
          if (file === list[0]) addPrimary(list as unknown as File[])
          return false
        }}
        data-testid="bulk-upload"
      >
        <p className="ant-upload-drag-icon">
          <CloudUploadOutlined />
        </p>
        <p className="ant-upload-text">اسحب الصور هنا أو انقر للاختيار</p>
        <p className="ant-upload-hint">
          كل صورة تُنشئ منتجاً مستقلاً — حتى {MAX_BULK_PRODUCTS} صورة (JPG/PNG/WebP، ٥ ميغابايت للصورة).
        </p>
      </Upload.Dragger>

      {uploads.total > 0 && (
        <div style={{ marginTop: 16 }} data-testid="bulk-upload-progress">
          <Flex justify="space-between" wrap gap={8}>
            <Typography.Text>
              رُفعت {uploads.done} من {uploads.total}
              {uploads.failed > 0 && <Typography.Text type="danger"> — تعذّر رفع {uploads.failed}</Typography.Text>}
            </Typography.Text>
            <Typography.Text type="secondary">
              {draft.items.length} / {MAX_BULK_PRODUCTS} منتجاً
            </Typography.Text>
          </Flex>
          <Progress
            percent={Math.round((uploads.done / uploads.total) * 100)}
            status={uploads.failed > 0 ? 'exception' : uploads.done === uploads.total ? 'success' : 'active'}
            aria-label="تقدّم رفع الصور"
          />
        </div>
      )}

      {pausedUntil !== null && (
        <Alert
          type="info"
          showIcon
          style={{ marginTop: 12 }}
          data-testid="bulk-rate-limited"
          title="بلغت حدّ الرفع المسموح مؤقتاً — الرفع متوقّف وسيُستأنف تلقائياً"
          description={`يُستأنف بعد ${waitSeconds} ثانية تقريباً. الصور المرفوعة محفوظة، ولا حاجة لإعادة اختيار شيء.`}
        />
      )}

      <Flex gap={12} wrap style={{ marginTop: 16 }}>
        {draft.items.map((item, index) => (
          <ImageTile
            key={item.key}
            image={item.primary}
            size={104}
            label={`صورة المنتج ${index + 1}`}
            onRetry={controller.retryImage}
            onReplace={controller.replaceImage}
            onRemove={() => controller.removeItem(item.key)}
            removeLabel="حذف المنتج"
            testId={`bulk-tile-${index + 1}`}
          />
        ))}
      </Flex>
    </Card>
  )

  const overriddenCount = (field: SharedField) => draft.items.filter((item) => item.overridden[field]).length
  const overwrite = (field: SharedField) => {
    const count = overriddenCount(field)
    return (
      <Popconfirm
        title={`استبدال ${FIELD_LABEL[field]} في كل المنتجات؟`}
        description={
          count > 0
            ? `سيُكتب فوق ${count} منتجاً عدّلت ${FIELD_LABEL[field]} فيه يدوياً.`
            : `سيُكتب في كل المنتجات (${draft.items.length}).`
        }
        okText="استبدال الكل"
        cancelText="إلغاء"
        onConfirm={() => {
          edit({ type: 'overwriteAll', field })
          message.success(`استُبدل ${FIELD_LABEL[field]} في كل المنتجات`)
        }}
      >
        <Button size="small" danger={count > 0} disabled={draft.items.length === 0} data-testid={`bulk-overwrite-${field}`}>
          استبدال الكل
        </Button>
      </Popconfirm>
    )
  }
  const sharedExtra = (field: SharedField) => {
    const count = overriddenCount(field)
    return (
      <Flex gap={8} align="center" wrap>
        <Typography.Text type="secondary" style={{ fontSize: 12 }} data-testid={`bulk-overridden-${field}`}>
          {count > 0 ? `يُطبَّق على ${draft.items.length - count} — ${count} معدَّل يدوياً لا يتغيّر` : 'يُطبَّق على كل المنتجات'}
        </Typography.Text>
        {overwrite(field)}
      </Flex>
    )
  }

  const sharedStep = (
    <Card title="القيم المشتركة" data-testid="bulk-step-shared">
      <Typography.Paragraph type="secondary">
        قيمٌ أوّلية لكل المنتجات. تغييرها يصل المنتجات التي لم تعدّل حقلها يدوياً فقط؛ «استبدال الكل» يكتب فوق التعديلات بعد التأكيد.
        لا تُضاف أرقام ولا أسماء ملفات إلى الاسم.
      </Typography.Paragraph>
      <Form layout="vertical" component="div">
        <Form.Item label="الاسم المشترك" extra={sharedExtra('nameAr')}>
          <Input
            aria-label="الاسم المشترك"
            value={draft.shared.nameAr}
            maxLength={NAME_MAX}
            onChange={(event) => edit({ type: 'setShared', field: 'nameAr', value: event.target.value })}
          />
        </Form.Item>
        <Form.Item label="الوصف المشترك" extra={sharedExtra('descriptionAr')}>
          <Input.TextArea
            aria-label="الوصف المشترك"
            value={draft.shared.descriptionAr}
            maxLength={DESCRIPTION_MAX}
            autoSize={{ minRows: 3, maxRows: 8 }}
            onChange={(event) => edit({ type: 'setShared', field: 'descriptionAr', value: event.target.value })}
          />
        </Form.Item>
        <Flex gap={16} wrap>
          <Form.Item label="السعر المشترك (د.ع)" extra={sharedExtra('price')}>
            <InputNumber
              aria-label="السعر المشترك"
              value={draft.shared.price}
              min={0}
              style={{ width: 200 }}
              onChange={(value) => edit({ type: 'setShared', field: 'price', value: typeof value === 'number' ? value : null })}
            />
          </Form.Item>
          <Form.Item label="المخزون المشترك" extra={sharedExtra('stock')}>
            <InputNumber
              aria-label="المخزون المشترك"
              value={draft.shared.stock}
              min={0}
              precision={0}
              style={{ width: 160 }}
              onChange={(value) => edit({ type: 'setShared', field: 'stock', value: typeof value === 'number' ? value : null })}
            />
          </Form.Item>
        </Flex>
      </Form>
    </Card>
  )

  const itemsStep = (
    <div data-testid="bulk-step-items">
      <Typography.Paragraph type="secondary">
        عدّل كل منتجٍ على حدة. «تعديل» يفتح الوصف والصور الإضافية الخاصة بالمنتج. القسم: {categoryLabel}.
      </Typography.Paragraph>
      <Row gutter={[12, 12]}>
        {draft.items.map((item, index) => (
          <Col key={item.key} xs={24} md={12} xl={8} xxl={6}>
            <BulkItemCard
              item={item}
              index={index}
              issues={issuesOf(item)}
              onEdit={setEditingKey}
              onRemove={controller.removeItem}
              onRetry={controller.retryImage}
              onReplace={controller.replaceImage}
              dispatch={edit}
            />
          </Col>
        ))}
      </Row>
    </div>
  )

  const publicationStep = (
    <div data-testid="bulk-step-publication">
      <Typography.Paragraph type="secondary">
        إعدادٌ واحد لكل منتجات الدفعة — الجدولة نفسها لصفحة «إضافة منتج».
      </Typography.Paragraph>
      <Form form={scheduleForm} layout="vertical" initialValues={scheduleToFields(undefined)} component="div">
        <ProductScheduleCard />
      </Form>
    </div>
  )

  const publicationText = schedule.ok
    ? !schedule.isActive
      ? 'مخفية (مسودّة)'
      : schedule.publishAt
        ? `تظهر ${formatStoreInstant(schedule.publishAt)} (بغداد)`
        : 'تظهر فوراً'
    : schedule.message
  const saleText = schedule.ok
    ? schedule.availableForSaleAt
      ? `البيع ${formatStoreInstant(schedule.availableForSaleAt)} (بغداد)`
      : 'البيع مع الظهور'
    : ''

  const reviewStep = (
    <Space orientation="vertical" size={16} style={{ display: 'flex' }} data-testid="bulk-step-review">
      <Card>
        <Flex gap={32} wrap>
          <Statistic title="عدد المنتجات" value={draft.items.length} />
          <Statistic title="جاهزة" value={draft.items.length - invalidItems.length} />
          <Statistic title="تحتاج إصلاحاً" value={invalidItems.length} styles={invalidItems.length ? { content: { color: '#cf1322' } } : undefined} />
        </Flex>
        <Descriptions
          size="small"
          column={1}
          style={{ marginTop: 12 }}
          items={[
            { key: 'category', label: 'القسم', children: categoryLabel },
            {
              key: 'publication',
              label: 'النشر',
              children: (
                <span data-testid="bulk-review-publication">
                  {publicationText}
                  {saleText && ` — ${saleText}`}
                </span>
              ),
            },
          ]}
        />
      </Card>

      {!category && <Alert type="error" showIcon title="اختر القسم" />}
      {!schedule.ok && (
        <Alert type="error" showIcon title="إعداد النشر غير صالح" description={schedule.message} action={<Button size="small" onClick={() => setStep(4)}>تعديل النشر</Button>} />
      )}
      {uploads.active + uploads.waiting > 0 && (
        <Alert type="info" showIcon title={`ما زال ${uploads.active + uploads.waiting} صورة قيد الرفع — انتظر اكتماله`} />
      )}
      {serverIssues.general.length > 0 && (
        <Alert type="error" showIcon title="رفض الخادم الدفعة" description={serverIssues.general.join(' — ')} data-testid="bulk-server-error" />
      )}
      {keyConflict && (
        <Alert
          type="warning"
          showIcon
          data-testid="bulk-key-conflict"
          title="أُرسلت هذه الدفعة سابقاً بقيمٍ مختلفة"
          description="ربما أُنشئت منتجاتها فعلاً في محاولةٍ سابقة انقطع ردّها. راجع قائمة المنتجات أولاً؛ إن تأكدت أنها لم تُنشأ فأرسلها كدفعةٍ جديدة."
          action={
            <Space orientation="vertical">
              <Button size="small" onClick={() => navigate(categoryId ? `/products?categoryId=${categoryId}` : '/products')}>
                قائمة المنتجات
              </Button>
              <Popconfirm
                title="إرسالها كدفعةٍ جديدة؟"
                description="إن كانت الدفعة السابقة قد أُنشئت فستتكرّر المنتجات."
                okText="دفعة جديدة"
                cancelText="إلغاء"
                onConfirm={startNewKey}
              >
                <Button size="small" danger data-testid="bulk-new-key">
                  دفعة جديدة
                </Button>
              </Popconfirm>
            </Space>
          }
        />
      )}

      <Table<DraftItem>
        size="small"
        rowKey="key"
        dataSource={draft.items}
        pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }}
        scroll={{ x: 900 }}
        data-testid="bulk-review-table"
        columns={[
          { key: 'n', title: '#', width: 48, render: (_v, item) => draft.items.indexOf(item) + 1 },
          {
            key: 'image',
            title: 'الصورة',
            width: 72,
            render: (_v, item) => (
              <img
                src={item.primary.previewUrl ?? resolveMediaUrl(item.primary.ref) ?? NO_IMAGE_PLACEHOLDER}
                alt=""
                width={48}
                height={48}
                loading="lazy"
                style={{ objectFit: 'cover', borderRadius: 6 }}
              />
            ),
          },
          { key: 'name', title: 'الاسم', render: (_v, item) => item.values.nameAr },
          {
            key: 'description',
            title: 'الوصف',
            ellipsis: true,
            render: (_v, item) => item.values.descriptionAr,
          },
          {
            key: 'price',
            title: 'السعر',
            width: 120,
            render: (_v, item) => (typeof item.values.price === 'number' ? formatCurrency(item.values.price) : '—'),
          },
          { key: 'stock', title: 'المخزون', width: 80, render: (_v, item) => item.values.stock ?? '—' },
          {
            key: 'gallery',
            title: 'الصور',
            width: 70,
            render: (_v, item) => 1 + item.gallery.length,
          },
          {
            key: 'state',
            title: 'الحالة',
            width: 220,
            render: (_v, item) => {
              const issues = issuesOf(item)
              if (issues.length > 0) {
                return (
                  <Space orientation="vertical" size={0}>
                    {issues.map((issue) => (
                      <Typography.Text key={`${issue.field}-${issue.message}`} type="danger" style={{ fontSize: 12 }}>
                        {issue.message}
                      </Typography.Text>
                    ))}
                  </Space>
                )
              }
              const warnings = itemWarnings(item)
              return warnings.length > 0 ? <Tag color="gold">{warnings[0]}</Tag> : <Tag color="green">جاهز</Tag>
            },
          },
          {
            key: 'edit',
            title: '',
            width: 90,
            render: (_v, item) => (
              <Button size="small" icon={<EditOutlined />} onClick={() => setEditingKey(item.key)} aria-label={`تعديل المنتج ${draft.items.indexOf(item) + 1}`}>
                تعديل
              </Button>
            ),
          },
        ]}
      />

      <Flex justify="end">
        <Button
          type="primary"
          size="large"
          disabled={!canSubmit}
          loading={createMutation.isPending}
          onClick={submit}
          data-testid="bulk-submit"
        >
          إنشاء {draft.items.length} منتجاً
        </Button>
      </Flex>
    </Space>
  )

  // النشر يبقى مركَّباً (مخفياً خارج مرحلته): نموذجه يحفظ قيمه، والمراجعة تقرؤه.
  const stages = [categoryStep, uploadStep, sharedStep, itemsStep, null, reviewStep]

  return (
    <div style={{ maxWidth: 1400, width: '100%' }}>
      <Breadcrumb items={[{ title: <Link to="/products">المنتجات</Link> }, { title: 'إضافة منتجات بالجملة' }]} />
      <div style={{ height: 12 }} />
      <Flex align="center" justify="space-between" wrap gap={12}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          إضافة منتجات بالجملة
        </Typography.Title>
        <Space wrap>
          {dirty && (
            <Popconfirm title="البدء من جديد؟" description="تُحذف كل منتجات المسودّة وصورها من هذه الصفحة." okText="ابدأ من جديد" cancelText="إلغاء" onConfirm={startOver}>
              <Button danger>ابدأ من جديد</Button>
            </Popconfirm>
          )}
          <Button icon={<ArrowRightOutlined />} onClick={() => navigate('/products')}>
            العودة إلى المنتجات
          </Button>
        </Space>
      </Flex>

      {restored && (
        <Alert
          type="info"
          showIcon
          closable
          style={{ marginTop: 12 }}
          data-testid="bulk-restored"
          title={`استُعيدت مسودّة هذه الجلسة (${restored.draft.items.length} منتجاً)`}
          description="الصور التي لم يكتمل رفعها قبل إعادة التحميل لم تُحفظ — أضفها من جديد إن لزم."
        />
      )}

      <Steps
        style={{ margin: '16px 0' }}
        current={step}
        size="small"
        orientation={wide ? 'horizontal' : 'vertical'}
        onChange={goTo}
        items={STEP_TITLES.map((title, index) => ({
          title,
          disabled: !stepReady(index),
          status:
            index === 3 && invalidItems.length > 0 && step !== 3
              ? 'error'
              : index === 1 && uploads.failed > 0 && step !== 1
                ? 'error'
                : undefined,
        }))}
      />

      {stages[step]}
      <div style={{ display: step === 4 ? 'block' : 'none' }}>{publicationStep}</div>

      <Flex justify="space-between" style={{ marginTop: 16 }}>
        <Button disabled={step === 0} onClick={() => setStep(step - 1)} data-testid="bulk-prev">
          السابق
        </Button>
        {step < stages.length - 1 && (
          <Button type="primary" disabled={!stepReady(step + 1)} onClick={() => setStep(step + 1)} data-testid="bulk-next">
            التالي: {STEP_TITLES[step + 1]}
          </Button>
        )}
      </Flex>

      <BulkItemDrawer
        item={editingItem}
        index={editingIndex}
        issues={editingItem ? issuesOf(editingItem) : []}
        categoryLabel={categoryLabel}
        controller={controller}
        onClose={() => setEditingKey(null)}
      />
    </div>
  )
}

