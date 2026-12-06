import { useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  Alert,
  App,
  Button,
  Checkbox,
  Divider,
  Flex,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
} from 'antd'
import { EyeOutlined } from '@ant-design/icons'
import { listAdminCategories } from '../api/categoriesApi'
import { listProducts } from '../api/productsApi'
import { previewDiscountCampaign } from '../api/discountCampaignsApi'
import { ApiError } from '../api/client'
import { StoreDateInput } from './ui/StoreDateInput'
import { formatCurrency } from '../utils/format'
import { formatTimeTyping, isoToStoreParts, TIME_FORMAT_HINT } from '../utils/storeDate'
import { SKIP_REASON_LABELS, toPayload, type CampaignFormValues } from '../utils/discountCampaigns'
import type {
  CampaignPayload,
  CampaignPreview,
  CampaignPreviewItem,
  DiscountCampaignDetail,
} from '../types/discountCampaigns'

/**
 * نموذج حملة «العروض والخصومات» (102).
 *
 * [CRITICAL] المعاينة من الخادم وحده — النموذج لا يحسب سعراً ولا يختار فائزاً،
 * فلا يمكن أن تختلف المعاينة عمّا يُطلب به فعلاً.
 *
 * الأوقات تُكتب وتُعرض **بتوقيت بغداد** (`utils/storeDate`) مهما كانت منطقة
 * متصفّح المسؤول.
 */


const WINNER_REASON: Record<string, string> = {
  only: 'لا حملة أخرى',
  larger_amount: 'المبلغ الأكبر',
  earlier_start: 'بدأت أولاً (المبلغ متساوٍ)',
  earlier_created: 'أُنشئت أولاً (المبلغ والبدء متساويان)',
}

const VIA_LABELS: Record<string, string> = {
  product: 'منتج محدّد',
  subcategory: 'بالقسم الفرعي',
  category: 'بالقسم',
}


function initialValues(campaign: DiscountCampaignDetail | null): CampaignFormValues {
  if (!campaign) {
    const now = isoToStoreParts(new Date().toISOString())
    return {
      name: '',
      amount: 1000,
      startDate: now.date,
      startTime: now.time,
      noEnd: true,
      categoryIds: [],
      subcategoryIds: [],
      productIds: [],
      excludedProductIds: [],
    }
  }
  const start = isoToStoreParts(campaign.startsAt)
  const end = campaign.endsAt ? isoToStoreParts(campaign.endsAt) : null
  return {
    name: campaign.name,
    amount: campaign.amount,
    startDate: start.date,
    startTime: start.time,
    noEnd: end === null,
    ...(end ? { endDate: end.date, endTime: end.time } : {}),
    ...campaign.scope,
  }
}


/** اختيار منتجات بالبحث على الخادم — يحفظ أسماء ما اختير ليعرضها. */
function ProductPicker({
  value,
  onChange,
  knownNames,
  id,
  'aria-label': ariaLabel,
}: {
  value?: string[]
  onChange?: (ids: string[]) => void
  knownNames: Map<string, string>
  id?: string
  'aria-label'?: string
}) {
  const [query, setQuery] = useState('')
  const [labels, setLabels] = useState(() => new Map(knownNames))
  const search = useQuery({
    queryKey: ['campaign-product-search', query],
    queryFn: () => listProducts({ q: query, limit: 20, page: 1 }),
    enabled: query.trim().length > 0,
    staleTime: 30_000,
  })
  const options = useMemo(() => {
    const found = (search.data?.items ?? []).map((p) => ({
      value: p.id,
      label: `${p.name}${p.price !== null ? ` — ${formatCurrency(p.price)}` : ''}`,
    }))
    const selected = (value ?? [])
      .filter((selectedId) => !found.some((o) => o.value === selectedId))
      .map((selectedId) => ({ value: selectedId, label: labels.get(selectedId) ?? selectedId }))
    return [...selected, ...found]
  }, [search.data, value, labels])
  return (
    <Select
      id={id}
      aria-label={ariaLabel}
      mode="multiple"
      showSearch
      filterOption={false}
      onSearch={setQuery}
      notFoundContent={search.isFetching ? <Spin size="small" /> : query ? 'لا نتائج' : 'اكتب اسم المنتج للبحث'}
      options={options}
      value={value}
      onChange={(ids: string[], picked) => {
        const next = new Map(labels)
        for (const option of Array.isArray(picked) ? picked : [picked]) {
          if (option && 'value' in option) next.set(String(option.value), String(option.label))
        }
        setLabels(next)
        onChange?.(ids)
      }}
      placeholder="ابحث باسم المنتج"
      style={{ width: '100%' }}
    />
  )
}

function PreviewTable({ preview, campaignId }: { preview: CampaignPreview; campaignId: string | null }) {
  const { summary } = preview
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Flex gap={8} wrap>
        <Tag color="green">مؤهَّل: {summary.eligible}</Tag>
        <Tag>مشمول: {summary.covered}</Tag>
        <Tag color="orange">بلا خصم: {summary.skipped}</Tag>
        <Tag color="red">مستثنى: {summary.excluded}</Tag>
        {summary.losesToOther > 0 && <Tag color="purple">تفوز عليه حملة أخرى: {summary.losesToOther}</Tag>}
      </Flex>
      {preview.truncated && (
        <Alert type="info" showIcon message={`تُعرض أول ${preview.items.length} من ${preview.total} منتجاً`} />
      )}
      <Table<CampaignPreviewItem>
        size="small"
        rowKey="productId"
        dataSource={preview.items}
        pagination={{ pageSize: 20, hideOnSinglePage: true }}
        scroll={{ x: 760 }}
        locale={{ emptyText: 'لا منتجات في هذا النطاق' }}
        columns={[
          {
            title: 'المنتج',
            dataIndex: 'name',
            render: (_: unknown, row) => (
              <Space direction="vertical" size={0}>
                <Typography.Text>{row.name}</Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {[row.categoryName, row.subcategoryName].filter(Boolean).join(' / ')}
                  {row.includedVia ? ` · ${VIA_LABELS[row.includedVia]}` : ''}
                </Typography.Text>
              </Space>
            ),
          },
          {
            title: 'السعر الأصلي',
            dataIndex: 'originalPrice',
            render: (v: number | null) => (v === null ? '—' : formatCurrency(v)),
          },
          {
            title: 'بعد الخصم',
            dataIndex: 'finalPrice',
            render: (v: number | null) => (v === null ? '—' : <Typography.Text strong>{formatCurrency(v)}</Typography.Text>),
          },
          { title: 'النسبة', dataIndex: 'percent', render: (v: number | null) => (v === null ? '—' : `${v}%`) },
          {
            title: 'الحالة',
            key: 'state',
            render: (_: unknown, row) => {
              if (row.skipReason) {
                return <Tag color={row.excluded ? 'red' : 'orange'}>{SKIP_REASON_LABELS[row.skipReason]}</Tag>
              }
              if (row.winner && row.winner.id !== campaignId && row.winner.id !== null) {
                return (
                  <Tag color="purple">
                    تفوز «{row.winner.name}» — {WINNER_REASON[row.winner.reason]}
                  </Tag>
                )
              }
              return (
                <Tag color="green">
                  يُخفَّض{row.overlaps.length > 0 && row.winner ? ` — ${WINNER_REASON[row.winner.reason]}` : ''}
                </Tag>
              )
            },
          },
        ]}
      />
    </Space>
  )
}

export function DiscountCampaignForm({
  campaign,
  saving,
  onSubmit,
  onCancel,
}: {
  campaign: DiscountCampaignDetail | null
  saving: boolean
  onSubmit: (payload: CampaignPayload, publish: boolean) => void
  onCancel: () => void
}) {
  const { message } = App.useApp()
  const [form] = Form.useForm<CampaignFormValues>()
  const noEnd = Form.useWatch('noEnd', form)
  const categories = useQuery({ queryKey: ['admin-categories'], queryFn: listAdminCategories })
  const [preview, setPreview] = useState<CampaignPreview | null>(null)
  const knownNames = useMemo(() => {
    const names = new Map<string, string>()
    for (const p of [...(campaign?.scopeNames.products ?? []), ...(campaign?.scopeNames.excludedProducts ?? [])]) {
      if (p.name) names.set(p.id, p.name)
    }
    return names
  }, [campaign])

  const previewMutation = useMutation({
    mutationFn: (payload: CampaignPayload) =>
      previewDiscountCampaign({
        amount: payload.amount,
        startsAt: payload.startsAt,
        endsAt: payload.endsAt,
        categoryIds: payload.categoryIds,
        subcategoryIds: payload.subcategoryIds,
        productIds: payload.productIds,
        excludedProductIds: payload.excludedProductIds,
        campaignId: campaign?.id ?? null,
      }),
    onSuccess: (result) => {
      setPreview(result)
    },
    onError: (error) => {
      message.error(error instanceof ApiError ? error.message : 'تعذّرت المعاينة')
    },
  })

  const categoryOptions = (categories.data?.items ?? []).map((c) => ({ value: c.id, label: c.name }))
  const subcategoryOptions = (categories.data?.items ?? []).flatMap((c) =>
    c.subcategories.map((s) => ({ value: s.id, label: `${c.name} / ${s.name}` })),
  )

  const collect = async (): Promise<CampaignPayload | null> => {
    try {
      const values = await form.validateFields()
      const result = toPayload(values)
      if ('error' in result) {
        message.error(result.error)
        return null
      }
      return result.payload
    } catch {
      return null
    }
  }

  const readOnly = campaign?.state === 'ended'

  return (
    <Form<CampaignFormValues>
      form={form}
      layout="vertical"
      initialValues={initialValues(campaign)}
      disabled={readOnly}
      onValuesChange={() => setPreview(null)}
    >
      {readOnly && <Alert type="info" showIcon message="الحملة منتهية — تُعرض للاطّلاع ولا تُعدَّل" style={{ marginBottom: 16 }} />}
      <Form.Item name="name" label="اسم الحملة (للوحة فقط)" rules={[{ required: true, whitespace: true, message: 'اسم الحملة مطلوب' }, { max: 120 }]}>
        <Input placeholder="مثال: عروض الميداليات" />
      </Form.Item>
      <Form.Item
        name="amount"
        label="مبلغ الخصم لكل منتج (د.ع)"
        extra="يُطرح المبلغ من سعر كل منتجٍ مؤهَّل على حدة — والنسبة تُحسب لكل منتج في المعاينة."
        rules={[
          { required: true, message: 'مبلغ الخصم مطلوب' },
          { type: 'integer', min: 1, message: 'مبلغٌ صحيح أكبر من صفر' },
        ]}
      >
        <InputNumber min={1} step={250} style={{ width: 200 }} />
      </Form.Item>

      <Typography.Text type="secondary">الأوقات بتوقيت بغداد ({TIME_FORMAT_HINT})</Typography.Text>
      <Flex gap={12} wrap style={{ marginTop: 8 }}>
        <Form.Item name="startDate" label="يبدأ في" rules={[{ required: true, message: 'تاريخ البدء مطلوب' }]}>
          <StoreDateInput aria-label="تاريخ البدء" />
        </Form.Item>
        <Form.Item
          name="startTime"
          label="الساعة"
          rules={[{ required: true, message: 'وقت البدء مطلوب' }]}
          getValueFromEvent={(e: React.ChangeEvent<HTMLInputElement>) => formatTimeTyping(e.target.value)}
        >
          <Input aria-label="وقت البدء" dir="ltr" inputMode="numeric" placeholder="HH:mm" style={{ width: 100 }} maxLength={5} />
        </Form.Item>
      </Flex>
      <Form.Item name="noEnd" valuePropName="checked">
        <Checkbox>بلا انتهاء (تبقى حتى تُوقَف أو تُنهى يدوياً)</Checkbox>
      </Form.Item>
      {!noEnd && (
        <Flex gap={12} wrap>
          <Form.Item name="endDate" label="ينتهي في" rules={[{ required: true, message: 'تاريخ الانتهاء مطلوب' }]}>
            <StoreDateInput aria-label="تاريخ الانتهاء" />
          </Form.Item>
          <Form.Item
            name="endTime"
            label="الساعة"
            rules={[{ required: true, message: 'وقت الانتهاء مطلوب' }]}
            getValueFromEvent={(e: React.ChangeEvent<HTMLInputElement>) => formatTimeTyping(e.target.value)}
          >
            <Input aria-label="وقت الانتهاء" dir="ltr" inputMode="numeric" placeholder="HH:mm" style={{ width: 100 }} maxLength={5} />
          </Form.Item>
        </Flex>
      )}

      <Divider titlePlacement="start">النطاق</Divider>
      <Form.Item name="categoryIds" label="أقسام كاملة">
        <Select mode="multiple" options={categoryOptions} loading={categories.isLoading} optionFilterProp="label" placeholder="اختر أقساماً" aria-label="أقسام كاملة" />
      </Form.Item>
      <Form.Item name="subcategoryIds" label="أقسام فرعية">
        <Select mode="multiple" options={subcategoryOptions} loading={categories.isLoading} optionFilterProp="label" placeholder="اختر أقساماً فرعية" aria-label="أقسام فرعية" />
      </Form.Item>
      <Form.Item name="productIds" label="منتجات محدّدة">
        <ProductPicker knownNames={knownNames} aria-label="منتجات محدّدة" />
      </Form.Item>
      <Form.Item name="excludedProductIds" label="منتجات مستثناة" extra="المستثنى لا يناله خصم هذه الحملة أبداً ولو كان قسمه مشمولاً.">
        <ProductPicker knownNames={knownNames} aria-label="منتجات مستثناة" />
      </Form.Item>

      <Space wrap style={{ marginBottom: 16 }}>
        <Button
          icon={<EyeOutlined />}
          disabled={false}
          loading={previewMutation.isPending}
          onClick={async () => {
            const payload = await collect()
            if (payload) previewMutation.mutate(payload)
          }}
        >
          معاينة المنتجات المشمولة
        </Button>
      </Space>
      {preview && <PreviewTable preview={preview} campaignId={campaign?.id ?? null} />}

      <Divider />
      <Flex gap={8} wrap justify="flex-start">
        {!readOnly && !campaign && (
          <>
            <Button type="primary" loading={saving} onClick={async () => {
              const payload = await collect()
              if (payload) onSubmit(payload, true)
            }}>
              حفظ ونشر
            </Button>
            <Button loading={saving} onClick={async () => {
              const payload = await collect()
              if (payload) onSubmit(payload, false)
            }}>
              حفظ كمسودّة
            </Button>
          </>
        )}
        {!readOnly && campaign && (
          <Button type="primary" loading={saving} onClick={async () => {
            const payload = await collect()
            if (payload) onSubmit(payload, false)
          }}>
            حفظ التعديلات
          </Button>
        )}
        <Button disabled={false} onClick={onCancel}>
          {readOnly ? 'إغلاق' : 'إلغاء'}
        </Button>
      </Flex>
    </Form>
  )
}
