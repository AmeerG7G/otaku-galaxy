import { Alert, Card, Flex, Form, Input, Segmented, Space, Tag, Typography } from 'antd'
import { StoreDateInput } from './ui/StoreDateInput'
import { formatTimeTyping, TIME_FORMAT_HINT } from '../utils/storeDate'
import {
  formatStoreInstant,
  LIFECYCLE_COLOR,
  LIFECYCLE_LABEL,
  previewLifecycle,
  SALE_BLOCKER_TEXT,
  scheduleFromFields,
  type ProductLifecycle,
  type SaleBlocker,
  type ScheduleFields,
  type ScheduleLoaded,
} from '../utils/productSchedule'
import { formatCurrency } from '../utils/format'

/**
 * بطاقة «الظهور والبيع» (100) — وضع الظهور، موعداه المستقلّان بتوقيت بغداد،
 * ومعاينةٌ لما سيراه الزبون بالقيم المكتوبة الآن.
 *
 * حقولها جزءٌ من نموذج المنتج (`visibility`, `publishDate`, …)؛ التحويل إلى ما
 * يُرسَل والتحقق في `scheduleFromFields` عند الحفظ.
 */
export default function ProductScheduleCard({
  loaded,
  lifecycle,
  saleBlockers,
}: {
  loaded?: ScheduleLoaded
  /** المرحلة المحفوظة على الخادم الآن (صفحة التعديل). */
  lifecycle?: ProductLifecycle
  saleBlockers?: SaleBlocker[]
}) {
  const form = Form.useFormInstance()
  const visibility = Form.useWatch('visibility', form) as ScheduleFields['visibility'] | undefined
  const saleMode = Form.useWatch('saleMode', form) as ScheduleFields['saleMode'] | undefined

  return (
    <Card
      title={
        <Flex align="center" gap={8} wrap>
          <span>الظهور والبيع</span>
          {lifecycle && (
            <Tag color={LIFECYCLE_COLOR[lifecycle]} data-testid="product-lifecycle">
              الآن: {LIFECYCLE_LABEL[lifecycle]}
            </Tag>
          )}
        </Flex>
      }
      variant="outlined"
      style={{ marginTop: 16 }}
    >
      <Form.Item name="visibility" label="وضع الظهور" style={{ marginBottom: 12 }}>
        <Segmented
          aria-label="وضع الظهور"
          options={[
            { label: 'مخفي (مسودّة)', value: 'hidden' },
            { label: 'ظهور مجدول', value: 'scheduled' },
            { label: 'ظاهر الآن', value: 'now' },
          ]}
        />
      </Form.Item>

      {visibility !== 'now' && (
        <Space size="middle" wrap align="start">
          <Form.Item
            name="publishDate"
            label="تاريخ الظهور"
            extra={visibility === 'hidden' ? 'اختياري — يُحفظ ولا يُظهر المنتج ما دام مخفياً' : 'بتوقيت بغداد'}
          >
            <StoreDateInput aria-label="تاريخ الظهور" />
          </Form.Item>
          <Form.Item
            name="publishTime"
            label="وقت الظهور"
            extra={TIME_FORMAT_HINT}
            getValueFromEvent={(event) => formatTimeTyping(event.target.value)}
          >
            <Input aria-label="وقت الظهور" placeholder="HH:mm" inputMode="numeric" dir="ltr" maxLength={5} style={{ width: 120 }} />
          </Form.Item>
        </Space>
      )}

      <Form.Item name="saleMode" label="فتح البيع" style={{ marginBottom: 12 }}>
        <Segmented
          aria-label="فتح البيع"
          options={[
            { label: 'مع الظهور', value: 'with_publish' },
            { label: 'في موعدٍ لاحق (قريباً)', value: 'scheduled' },
          ]}
        />
      </Form.Item>

      {saleMode === 'scheduled' && (
        <Space size="middle" wrap align="start">
          <Form.Item name="saleDate" label="تاريخ البيع" extra="بتوقيت بغداد — لا يسبق الظهور">
            <StoreDateInput aria-label="تاريخ البيع" />
          </Form.Item>
          <Form.Item
            name="saleTime"
            label="وقت البيع"
            extra={TIME_FORMAT_HINT}
            getValueFromEvent={(event) => formatTimeTyping(event.target.value)}
          >
            <Input aria-label="وقت البيع" placeholder="HH:mm" inputMode="numeric" dir="ltr" maxLength={5} style={{ width: 120 }} />
          </Form.Item>
        </Space>
      )}

      {/* تنبيهٌ مسبق: ما سيمنع فتح البيع في موعده (السعر، المخزون، التصميم) — قبل أن يحلّ. */}
      {lifecycle === 'sale_blocked' ||
      ((lifecycle === 'scheduled' || lifecycle === 'coming_soon') && (saleBlockers?.length ?? 0) > 0) ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          data-testid="schedule-blockers"
          message={lifecycle === 'sale_blocked' ? 'نافذة البيع مفتوحة لكن البيع متعذّر' : 'لن يُفتح البيع في موعده ما لم يُستكمل:'}
          description={(saleBlockers ?? []).map((b) => SALE_BLOCKER_TEXT[b]).join('، ')}
        />
      ) : null}

      <Form.Item
        noStyle
        shouldUpdate={(prev, next) =>
          ['visibility', 'publishDate', 'publishTime', 'saleMode', 'saleDate', 'saleTime', 'price', 'priceLater', 'stock', 'variants', 'images'].some(
            (key) => prev[key] !== next[key],
          )
        }
      >
        {({ getFieldsValue }) => <CustomerPreview values={getFieldsValue(true)} loaded={loaded} />}
      </Form.Item>
    </Card>
  )
}

function CustomerPreview({ values, loaded }: { values: Record<string, unknown>; loaded?: ScheduleLoaded }) {
  const result = scheduleFromFields(values as unknown as ScheduleFields, loaded)
  if (!result.ok) {
    return <Alert type="error" showIcon message="معاينة الزبون" description={result.message} data-testid="schedule-preview" />
  }
  const rows = (values.variants as Array<{ stock?: number; isActive?: boolean }> | undefined) ?? []
  const stock = rows.length > 0
    ? rows.filter((r) => r.isActive !== false).reduce((sum, r) => sum + Number(r.stock ?? 0), 0)
    : Number(values.stock ?? 0)
  const price = values.priceLater || typeof values.price !== 'number' ? null : (values.price as number)
  const { lifecycle, blockers } = previewLifecycle(result, { price, stock })
  const image = (values.images as string[] | undefined)?.[0]

  const line: Record<typeof lifecycle, string> = {
    hidden: 'لا يراه الزبون في أي مكان — لا في القوائم ولا البحث ولا الأقسام.',
    scheduled: `لا يراه الزبون حتى ${result.publishAt ? formatStoreInstant(result.publishAt) : ''} (بغداد).`,
    coming_soon: `يراه الزبون بصوره ووصفه، بلا سعر ولا زرّ إضافة، مع «قريباً — يُطرح للبيع ${result.availableForSaleAt ? formatStoreInstant(result.availableForSaleAt) : ''}».`,
    sale_blocked: 'يراه الزبون ولا يستطيع الشراء — أكمل السعر.',
    on_sale: blockers.includes('NO_STOCK') ? 'يُباع، والمخزون صفر: يظهر «نفدت الكمية».' : 'يُباع الآن بالسعر المعروض.',
  }
  const later = result.ok && result.availableForSaleAt && result.publishAt && lifecycle === 'scheduled'
    ? ` ثم «قريباً» حتى ${formatStoreInstant(result.availableForSaleAt)}.`
    : ''

  return (
    <Flex gap={12} align="center" wrap data-testid="schedule-preview" style={{ border: '1px dashed #d9d9d9', borderRadius: 8, padding: 12 }}>
      <div
        style={{
          width: 72,
          height: 72,
          borderRadius: 8,
          background: image ? `center / cover no-repeat url("${image}")` : '#f5f5f5',
          opacity: lifecycle === 'hidden' || lifecycle === 'scheduled' ? 0.4 : 1,
          flex: 'none',
        }}
      />
      <div style={{ flex: 1, minWidth: 200 }}>
        <Flex gap={8} align="center" wrap>
          <Typography.Text strong>معاينة الزبون</Typography.Text>
          <Tag color={LIFECYCLE_COLOR[lifecycle]} data-testid="schedule-preview-state">{LIFECYCLE_LABEL[lifecycle]}</Tag>
          {lifecycle === 'on_sale' && price !== null && <Tag>{formatCurrency(price)}</Tag>}
        </Flex>
        <Typography.Paragraph style={{ margin: '4px 0 0' }} type="secondary">
          {line[lifecycle]}
          {later}
        </Typography.Paragraph>
      </div>
    </Flex>
  )
}
