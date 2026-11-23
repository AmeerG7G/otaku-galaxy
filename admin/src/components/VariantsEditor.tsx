import { useRef, useState, type CSSProperties } from 'react'
import {
  App,
  Button,
  Checkbox,
  ColorPicker,
  Flex,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Space,
  Spin,
  Switch,
  Tag,
  Tooltip,
  Typography,
  Upload,
} from 'antd'
import {
  ArrowLeftOutlined,
  ArrowRightOutlined,
  DeleteOutlined,
  HolderOutlined,
  PictureOutlined,
  ReloadOutlined,
  UndoOutlined,
  UploadOutlined,
} from '@ant-design/icons'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { uploadImage } from '../api/uploadsApi'
import { isValidImageRef, resolveMediaUrl } from '../utils/media'
import { formatCurrency } from '../utils/format'
import { NO_IMAGE_PLACEHOLDER } from './ui/placeholder'
import { ColorSwatch } from './ui/ColorSwatch'
import {
  HEX_COLOR,
  MAX_COLOR_NAME,
  MAX_VARIANT_PRICE,
  MAX_VARIANT_STOCK,
  MAX_VARIANTS,
  colorNameKey,
  derivedStock,
  effectiveVariantPrice,
  emptyVariantFields,
  nextDesignNames,
  type VariantFields,
} from './variantFields'
import type { VariantKind } from '../types/products'

const ACCEPT = 'image/jpeg,image/png,image/webp'
/** رفعٌ متوازٍ محدود — خمس عشرة صورة لا تفتح خمسة عشر اتصالاً معاً. */
const UPLOAD_CONCURRENCY = 3

const NOUN: Record<VariantKind, { one: string; many: string }> = {
  color: { one: 'اللون', many: 'الألوان' },
  design: { one: 'التصميم', many: 'التصاميم' },
  size: { one: 'المقاس', many: 'المقاسات' },
}

/**
 * محرّر خيارات المنتج — ألوانٌ أو تصاميم أو مقاسات (087/090/096).
 *
 * كل خيارٍ هويّةٌ مستقلة: صورته واسمه وترتيبه ومخزونه وسعره (موروثٌ من سعر
 * المنتج أو خاص). الإضافة بالجملة: صورٌ كثيرة دفعةً واحدة ← خيارٌ لكل صورة
 * باسمٍ رقمي بترتيب الاختيار، وبالكمية الموحّدة **لكل** خيار.
 *
 * `stockBase` مخزون كل خيارٍ قائم كما فُتحت عليه الصفحة.
 */
export default function VariantsEditor({
  stockBase = {},
  kind = 'color',
}: {
  stockBase?: Readonly<Record<string, number>>
  kind?: VariantKind
}) {
  const { message } = App.useApp()
  const form = Form.useFormInstance()
  // `preserve`: حالة الرفع (`uploadState`/`uploadError`) ليست حقولاً مسجَّلة، وبدونه
  // لا تصل المراقبةَ فلا يظهر «قيد الرفع» ولا خطأ الرفع.
  const rows = (Form.useWatch('variants', { form, preserve: true }) ?? []) as VariantFields[]
  const basePrice = Form.useWatch('price', form) as number | null | undefined
  const priceLater = Form.useWatch('priceLater', form) === true
  const noun = NOUN[kind]
  /** «تصميمٌ واحد» أو «٣ من التصاميم» — عددٌ لا يحتاج تمييزاً نحوياً لكل رقم. */
  const countOf = (n: number) => (n === 1 ? `${noun.one} واحد` : `${n} من ${noun.many}`)

  const [bulkQuantity, setBulkQuantity] = useState<number | null>(1)
  const [applyQuantity, setApplyQuantity] = useState<number | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  /** الملف الأصلي لكل صفٍّ فشل رفعه — لإعادة المحاولة بلا اختيارٍ جديد. */
  const pendingFiles = useRef(new Map<string, File>())

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const current = () => (form.getFieldValue('variants') ?? []) as VariantFields[]
  const indexOf = (rowKey: string) => current().findIndex((row) => row?.rowKey === rowKey)

  function patchRow(rowKey: string, patch: Partial<VariantFields>) {
    const index = indexOf(rowKey)
    if (index < 0) return false
    for (const [key, value] of Object.entries(patch)) {
      form.setFieldValue(['variants', index, key], value)
    }
    return true
  }

  /** يرفع صورة صفٍّ ويكتبها في الصفّ الذي يحمل مفتاحه **الآن** (لا موضعه). */
  async function uploadInto(rowKey: string, file: File) {
    pendingFiles.current.set(rowKey, file)
    patchRow(rowKey, { uploadState: 'uploading', uploadError: undefined })
    try {
      const url = await uploadImage(file, 'product')
      pendingFiles.current.delete(rowKey)
      if (!patchRow(rowKey, { imageUrl: url, uploadState: undefined, uploadError: undefined })) return
      const index = indexOf(rowKey)
      void form.validateFields([['variants', index, 'imageUrl']]).catch(() => undefined)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'تعذر رفع الصورة'
      patchRow(rowKey, { uploadState: 'failed', uploadError: reason })
    }
  }

  /** صورٌ كثيرة ← خيارٌ لكل صورة بترتيب الاختيار، والرفع بتوازٍ محدود. */
  async function addImages(files: readonly File[]) {
    const room = MAX_VARIANTS - current().length
    if (room <= 0) {
      message.warning(`الحد ${MAX_VARIANTS} من ${noun.many} لكل منتج`)
      return
    }
    const accepted = files.slice(0, room)
    if (accepted.length < files.length) {
      message.warning(`أُضيفت ${accepted.length} صورة فقط — الحد ${MAX_VARIANTS} لكل منتج`)
    }
    const names = nextDesignNames(current().map((row) => row?.colorName), accepted.length)
    const added = accepted.map((_, i) =>
      emptyVariantFields({ colorName: names[i]!, stock: bulkQuantity ?? 0, uploadState: 'uploading' }),
    )
    form.setFieldValue('variants', [...current(), ...added])
    const queue = added.map((row, i) => [row.rowKey, accepted[i]!] as const)
    let failed = 0
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        await uploadInto(job[0], job[1])
        if (current().find((row) => row.rowKey === job[0])?.uploadState === 'failed') failed += 1
      }
    }
    await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, queue.length) }, worker))
    if (failed === 0) message.success(`أُضيف ${countOf(accepted.length)}`)
    else message.error(`تعذّر رفع ${failed} صورة — أعد المحاولة أو استبدلها من بطاقتها`)
  }

  /** هويّة السحب مفتاح حقل `Form.List` — ثابتٌ للصفّ مهما تغيّر موضعه. */
  const dragId = (key: number) => `variant-${key}`

  function onDragEnd(
    event: DragEndEvent,
    fields: ReadonlyArray<{ key: number }>,
    move: (from: number, to: number) => void,
  ) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const from = fields.findIndex((field) => dragId(field.key) === active.id)
    const to = fields.findIndex((field) => dragId(field.key) === over.id)
    if (from >= 0 && to >= 0) move(from, to)
  }

  const targets = selected.size > 0 ? rows.filter((row) => selected.has(row.rowKey)) : rows

  function applyStockToTargets() {
    if (applyQuantity === null) return
    const keys = new Set(targets.map((row) => row.rowKey))
    form.setFieldValue(
      'variants',
      current().map((row) => (keys.has(row.rowKey) ? { ...row, stock: applyQuantity } : row)),
    )
    message.success(`طُبّقت الكمية ${applyQuantity} على ${countOf(keys.size)}`)
  }

  const toggleSelected = (rowKey: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (on) next.add(rowKey)
      else next.delete(rowKey)
      return next
    })

  const uploading = rows.filter((row) => row?.uploadState === 'uploading').length
  const customPriced = rows.filter((row) => typeof row?.priceOverride === 'number').length

  return (
    <Form.List name="variants">
      {(fields, { add, remove, move }) => (
        <Space direction="vertical" size={12} style={{ display: 'flex' }}>
          <Flex gap={8} wrap align="center" data-testid="variants-toolbar">
            <Upload
              accept={ACCEPT}
              multiple
              showUploadList={false}
              beforeUpload={(file, list) => {
                // يُستدعى لكل ملف: الدفعة كلها مرةً واحدة بترتيب الاختيار.
                if (file === list[0]) void addImages(list as unknown as File[])
                return false
              }}
              disabled={fields.length >= MAX_VARIANTS}
            >
              <Button type="primary" icon={<UploadOutlined />} disabled={fields.length >= MAX_VARIANTS} data-testid="variants-upload">
                إضافة صور {noun.many}
              </Button>
            </Upload>
            <Space.Compact>
              <Space.Addon>الكمية لكل {noun.one}</Space.Addon>
              <InputNumber
                aria-label={`الكمية لكل ${noun.one} عند الإضافة`}
                min={0}
                max={MAX_VARIANT_STOCK}
                precision={0}
                value={bulkQuantity}
                onChange={(value) => setBulkQuantity(typeof value === 'number' ? value : null)}
                style={{ width: 90 }}
              />
            </Space.Compact>
            <Button
              data-testid="variants-add-manual"
              onClick={() => add(emptyVariantFields({ stock: bulkQuantity ?? 0 }))}
              disabled={fields.length >= MAX_VARIANTS}
            >
              إضافة {noun.one} يدوياً
            </Button>
          </Flex>

          {fields.length > 0 && (
            <Flex gap={8} wrap align="center" justify="space-between" data-testid="variants-summary">
              <Space size={4} wrap>
                <Tag color="purple" data-testid="variants-count">{`${noun.many}: ${fields.length}/${MAX_VARIANTS}`}</Tag>
                <Tag color="green" data-testid="variants-total-stock">{`إجمالي المخزون: ${derivedStock(rows)}`}</Tag>
                {customPriced > 0 && <Tag color="gold">{`بسعر خاص: ${customPriced}`}</Tag>}
                {uploading > 0 && <Tag icon={<Spin size="small" />} color="processing">{`قيد الرفع: ${uploading}`}</Tag>}
              </Space>
              <Space size={8} wrap>
                <Checkbox
                  checked={selected.size > 0 && selected.size === rows.length}
                  indeterminate={selected.size > 0 && selected.size < rows.length}
                  onChange={(event) => setSelected(event.target.checked ? new Set(rows.map((row) => row.rowKey)) : new Set())}
                >
                  تحديد الكل
                </Checkbox>
                <Space.Compact>
                  <InputNumber
                    aria-label="كمية جديدة للتطبيق بالجملة"
                    placeholder="كمية"
                    min={0}
                    max={MAX_VARIANT_STOCK}
                    precision={0}
                    value={applyQuantity}
                    onChange={(value) => setApplyQuantity(typeof value === 'number' ? value : null)}
                    style={{ width: 90 }}
                  />
                  <Popconfirm
                    placement="bottom"
                    title="تحديث المخزون بالجملة"
                    description={`سيُستبدل مخزون ${countOf(targets.length)} بالقيمة ${applyQuantity ?? ''}، بما فيها القيم المعدّلة يدوياً.`}
                    okText="تطبيق"
                    cancelText="إلغاء"
                    onConfirm={applyStockToTargets}
                    disabled={applyQuantity === null}
                  >
                    <Button disabled={applyQuantity === null}>
                      {selected.size > 0 ? `تطبيق على المحدد (${selected.size})` : 'تطبيق على الكل'}
                    </Button>
                  </Popconfirm>
                </Space.Compact>
              </Space>
            </Flex>
          )}

          {fields.length === 0 && (
            <Typography.Text type="secondary">
              لا {noun.many} — المنتج يُباع بمخزونه الواحد. اختر صوراً لإضافة {noun.one} لكل صورة.
            </Typography.Text>
          )}

          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={(event) => onDragEnd(event, fields, move)}>
            <SortableContext items={fields.map((field) => dragId(field.key))} strategy={rectSortingStrategy}>
              <div
                data-testid="variants-grid"
                style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 250px), 1fr))' }}
              >
                {fields.map((field, index) => {
                  // [CRITICAL] البطاقة تُرسم من حقل القائمة لا من قيمة `useWatch`:
                  // المراقبة تتأخّر دورةً عن القائمة، وحقولٌ لم تُرسم لم تُسجَّل.
                  const row = rows[field.name] ?? ({ rowKey: '' } as VariantFields)
                  return (
                    <VariantCard
                      key={field.key}
                      dragId={dragId(field.key)}
                      fieldName={field.name}
                      index={index}
                      count={fields.length}
                      row={row}
                      kind={kind}
                      basePrice={priceLater ? null : basePrice}
                      opened={row.id ? stockBase[row.id] : undefined}
                      selected={selected.has(row.rowKey)}
                      onSelect={(on) => toggleSelected(row.rowKey, on)}
                      onMove={(to) => move(index, to)}
                      onRemove={() => {
                        pendingFiles.current.delete(row.rowKey)
                        toggleSelected(row.rowKey, false)
                        remove(field.name)
                      }}
                      onReplace={(file) => void uploadInto(row.rowKey, file)}
                      onRetry={() => {
                        const file = pendingFiles.current.get(row.rowKey)
                        if (file) void uploadInto(row.rowKey, file)
                      }}
                    />
                  )
                })}
              </div>
            </SortableContext>
          </DndContext>
        </Space>
      )}
    </Form.List>
  )
}

function VariantCard({
  dragId,
  fieldName,
  index,
  count,
  row,
  kind,
  basePrice,
  opened,
  selected,
  onSelect,
  onMove,
  onRemove,
  onReplace,
  onRetry,
}: {
  dragId: string
  fieldName: number
  index: number
  count: number
  row: VariantFields
  kind: VariantKind
  basePrice: number | null | undefined
  opened: number | undefined
  selected: boolean
  onSelect: (on: boolean) => void
  onMove: (to: number) => void
  onRemove: () => void
  onReplace: (file: File) => void
  onRetry: () => void
}) {
  const form = Form.useFormInstance()
  const noun = NOUN[kind]
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: dragId,
  })
  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 2 : undefined,
    border: `1px solid ${selected ? 'var(--og-primary, #7c3aed)' : 'var(--og-border, #e5e7eb)'}`,
    borderRadius: 10,
    padding: 10,
    background: 'var(--og-surface, #fff)',
    opacity: row.isActive === false ? 0.6 : 1,
  }
  const custom = typeof row.priceOverride === 'number'
  const effective = effectiveVariantPrice(row, basePrice)
  const label = `${noun.one} ${index + 1}`
  const imageSrc = resolveMediaUrl(row.imageUrl) ?? NO_IMAGE_PLACEHOLDER

  return (
    <div ref={setNodeRef} style={style} data-testid="variant-row">
      <Flex align="center" justify="space-between" gap={4} style={{ marginBottom: 8 }}>
        <Space size={4}>
          <Checkbox checked={selected} onChange={(event) => onSelect(event.target.checked)} aria-label={`تحديد ${label}`} />
          <Button
            ref={setActivatorNodeRef}
            type="text"
            size="small"
            icon={<HolderOutlined />}
            aria-label={`سحب ${label} لتغيير ترتيبه`}
            style={{ cursor: 'grab', touchAction: 'none' }}
            {...attributes}
            {...listeners}
          />
          <Typography.Text strong>{`#${index + 1}`}</Typography.Text>
          {kind === 'color' && <ColorSwatch hex={row.colorHex} />}
          {!row.id && <Tag color="blue" style={{ marginInlineEnd: 0 }}>جديد</Tag>}
          {row.isActive === false && <Tag style={{ marginInlineEnd: 0 }}>معطّل</Tag>}
        </Space>
        <Space size={0}>
          <Button type="text" size="small" icon={<ArrowRightOutlined />} aria-label={`نقل ${label} للأمام`} disabled={index === 0} onClick={() => onMove(index - 1)} />
          <Button type="text" size="small" icon={<ArrowLeftOutlined />} aria-label={`نقل ${label} للخلف`} disabled={index === count - 1} onClick={() => onMove(index + 1)} />
          <Popconfirm
            title={`حذف ${label}؟`}
            description={row.id ? `إن سبق أن طُلب هذا ${noun.one} يُعطَّل بدل الحذف ويبقى في سجل الطلبات.` : undefined}
            okText="حذف"
            cancelText="إلغاء"
            okButtonProps={{ danger: true }}
            onConfirm={onRemove}
          >
            <Button danger type="text" size="small" icon={<DeleteOutlined />} aria-label={`حذف ${label}`} />
          </Popconfirm>
        </Space>
      </Flex>

      <Form.Item name={[fieldName, 'rowKey']} hidden>
        <Input />
      </Form.Item>
      <Form.Item name={[fieldName, 'id']} hidden>
        <Input />
      </Form.Item>

      <div style={{ position: 'relative', marginBottom: 8 }}>
        {/* صورةٌ خفيفة لا `Image` من antd: عشرون بطاقة بمعاينةٍ لكلٍّ تُثقل الشبكة. */}
        <img
          src={imageSrc}
          alt={label}
          loading="lazy"
          onError={(event) => {
            if (event.currentTarget.src !== NO_IMAGE_PLACEHOLDER) event.currentTarget.src = NO_IMAGE_PLACEHOLDER
          }}
          style={{ display: 'block', width: '100%', height: 150, objectFit: 'cover', borderRadius: 8, background: 'var(--og-surface-2, #f5f5f5)' }}
        />
        {row.uploadState === 'uploading' && (
          <Flex align="center" justify="center" style={{ position: 'absolute', inset: 0, background: 'rgba(255,255,255,.7)', borderRadius: 8 }}>
            <Spin description="جارٍ الرفع…" />
          </Flex>
        )}
      </div>
      {row.uploadState === 'failed' && (
        <Flex gap={6} align="center" wrap style={{ marginBottom: 6 }}>
          <Typography.Text type="danger" style={{ fontSize: 12 }}>{row.uploadError ?? 'تعذر رفع الصورة'}</Typography.Text>
          <Button size="small" icon={<ReloadOutlined />} onClick={onRetry}>إعادة المحاولة</Button>
        </Flex>
      )}
      <Form.Item
        name={[fieldName, 'imageUrl']}
        rules={[
          {
            validator: (_, value: string | undefined) => {
              const rowNow = ((form.getFieldValue('variants') ?? []) as VariantFields[])[fieldName]
              if (rowNow?.uploadState === 'uploading') return Promise.reject(new Error('انتظر اكتمال رفع الصورة'))
              const ref = (value ?? '').trim()
              if (!ref) return Promise.reject(new Error(`صورة ${noun.one} مطلوبة`))
              return isValidImageRef(ref) ? Promise.resolve() : Promise.reject(new Error('رابط الصورة غير صالح'))
            },
          },
        ]}
        style={{ marginBottom: 8 }}
      >
        <Space.Compact style={{ width: '100%' }}>
          <Upload
            accept={ACCEPT}
            showUploadList={false}
            beforeUpload={(file) => {
              onReplace(file as unknown as File)
              return false
            }}
            disabled={row.uploadState === 'uploading'}
          >
            <Button icon={<PictureOutlined />} aria-label={`استبدال صورة ${label}`} disabled={row.uploadState === 'uploading'}>
              {row.imageUrl ? 'استبدال' : 'رفع'}
            </Button>
          </Upload>
          <Input
            value={row.imageUrl ?? ''}
            onChange={(event) => form.setFieldValue(['variants', fieldName, 'imageUrl'], event.target.value)}
            placeholder="أو رابط صورة"
            aria-label={`رابط صورة ${label}`}
            dir="ltr"
            style={{ direction: 'ltr' }}
            disabled={row.uploadState === 'uploading'}
          />
        </Space.Compact>
      </Form.Item>

      <Form.Item
        name={[fieldName, 'colorName']}
        label={`اسم ${noun.one}`}
        rules={[
          { required: true, whitespace: true, message: `اسم ${noun.one} مطلوب` },
          { max: MAX_COLOR_NAME, message: `الاسم طويل جداً (${MAX_COLOR_NAME} حرفاً كحد أقصى)` },
          ({ getFieldValue }) => ({
            validator(_, value: string | undefined) {
              const key = colorNameKey(value)
              if (!key) return Promise.resolve()
              const all = (getFieldValue('variants') ?? []) as VariantFields[]
              const duplicate = all.some((other, otherIndex) => otherIndex !== fieldName && colorNameKey(other?.colorName) === key)
              return duplicate ? Promise.reject(new Error('اسمٌ مكرّر في هذا المنتج')) : Promise.resolve()
            },
          }),
        ]}
        style={{ marginBottom: 8 }}
      >
        <Input lang="ar" dir="rtl" aria-label={`اسم ${label}`} />
      </Form.Item>

      {kind === 'color' && (
        <Form.Item label="رمز اللون (اختياري)" style={{ marginBottom: 8 }}>
          <Space.Compact>
            <Form.Item
              name={[fieldName, 'colorHex']}
              noStyle
              rules={[
                {
                  validator: (_, value: string | undefined) =>
                    !(value ?? '').trim() || HEX_COLOR.test((value ?? '').trim())
                      ? Promise.resolve()
                      : Promise.reject(new Error('رمز اللون بالصيغة ‎#RRGGBB‎ (مثال: ‎#FF0000‎)')),
                },
              ]}
            >
              <Input dir="ltr" placeholder="#FF0000" aria-label={`رمز اللون ${index + 1}`} style={{ width: 110 }} />
            </Form.Item>
            <ColorPicker
              value={row.colorHex && HEX_COLOR.test(row.colorHex) ? row.colorHex : undefined}
              disabledAlpha
              onChangeComplete={(color) => {
                form.setFieldValue(['variants', fieldName, 'colorHex'], color.toHexString().toUpperCase())
                void form.validateFields([['variants', fieldName, 'colorHex']]).catch(() => undefined)
              }}
            />
          </Space.Compact>
        </Form.Item>
      )}

      <Form.Item
        label={
          <Space size={4}>
            <span>السعر</span>
            {custom ? (
              <Tag color="gold" data-testid="price-custom" style={{ marginInlineEnd: 0 }}>سعر خاص</Tag>
            ) : (
              <Tag data-testid="price-inherited" style={{ marginInlineEnd: 0 }}>
                {typeof basePrice === 'number' ? `موروث: ${formatCurrency(basePrice)}` : 'موروث'}
              </Tag>
            )}
          </Space>
        }
        style={{ marginBottom: 8 }}
      >
        <Space.Compact style={{ width: '100%' }}>
          <Form.Item
            name={[fieldName, 'priceOverride']}
            noStyle
            rules={[{ type: 'number', min: 1, max: MAX_VARIANT_PRICE, message: 'السعر الخاص أكبر من صفر' }]}
          >
            <InputNumber
              aria-label={`السعر الخاص لـ${label}`}
              placeholder={typeof basePrice === 'number' ? String(basePrice) : 'سعر المنتج'}
              min={1}
              max={MAX_VARIANT_PRICE}
              precision={0}
              style={{ width: '100%' }}
            />
          </Form.Item>
          {custom && (
            <Tooltip title="العودة إلى سعر المنتج">
              <Button
                icon={<UndoOutlined />}
                aria-label={`استعادة سعر المنتج لـ${label}`}
                onClick={() => form.setFieldValue(['variants', fieldName, 'priceOverride'], null)}
              />
            </Tooltip>
          )}
        </Space.Compact>
        {custom && effective !== null && typeof basePrice === 'number' && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {`يُباع بـ${formatCurrency(effective)} — لا يتأثر بتغيير سعر المنتج ولا بعرض القطعتين`}
          </Typography.Text>
        )}
      </Form.Item>

      <Flex gap={12} align="flex-end" wrap>
        <Form.Item
          name={[fieldName, 'stock']}
          label={opened !== undefined ? `الكمية (الحالي ${opened})` : 'الكمية'}
          rules={[
            { required: true, message: 'المخزون مطلوب' },
            { type: 'integer', min: 0, max: MAX_VARIANT_STOCK, message: `عددٌ صحيح بين ٠ و${MAX_VARIANT_STOCK}` },
          ]}
          style={{ marginBottom: 0, flex: 1, minWidth: 110 }}
        >
          <InputNumber aria-label={`مخزون ${label}`} min={0} max={MAX_VARIANT_STOCK} precision={0} style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item
          name={[fieldName, 'isActive']}
          label="نشط"
          valuePropName="checked"
          tooltip={`${noun.one} المعطّل لا يُباع ولا يراه الزبون، ولا يدخل مخزونه في مجموع المنتج.`}
          style={{ marginBottom: 0 }}
        >
          <Switch />
        </Form.Item>
      </Flex>
    </div>
  )
}
