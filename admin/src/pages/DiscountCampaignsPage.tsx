import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, App, Button, Card, Drawer, Popconfirm, Space, Table, Tag, Typography } from 'antd'
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import {
  createDiscountCampaign,
  getDiscountCampaign,
  listDiscountCampaigns,
  transitionDiscountCampaign,
  updateDiscountCampaign,
} from '../api/discountCampaignsApi'
import { ApiError } from '../api/client'
import { DiscountCampaignForm } from '../components/DiscountCampaignForm'
import EmptyState from '../components/EmptyState'
import { PageHeader } from '../components/ui/PageHeader'
import { ErrorState, LoadingState } from '../components/ui/States'
import { formatCurrency } from '../utils/format'
import { STATUS_LABELS, storeMoment } from '../utils/discountCampaigns'
import type {
  CampaignAction,
  CampaignPayload,
  CampaignStatus,
  DiscountCampaignDetail,
  DiscountCampaignListItem,
} from '../types/discountCampaigns'

/**
 * «العروض والخصومات» (102) — حملات خصمٍ بمبلغٍ ثابت لكل منتج.
 *
 * الحالة المعروضة من الخادم: المخزَّنة (مسودّة/منشورة/موقوفة/منتهية يدوياً)
 * مع الوقت (مجدولة/نشطة/منتهية). البدء والانتهاء تلقائيان على الخادم — لا
 * يحتاجان فتح هذه الصفحة.
 */



const ACTION_LABELS: Record<CampaignAction, string> = {
  publish: 'نشر',
  pause: 'إيقاف',
  resume: 'استئناف',
  end: 'إنهاء',
}

/** الأفعال المتاحة لكل حالةٍ مخزَّنة — الخادم يفرضها أيضاً (409). */
function actionsFor(row: DiscountCampaignListItem): CampaignAction[] {
  switch (row.state) {
    case 'draft':
      return ['publish', 'end']
    case 'published':
      return ['pause', 'end']
    case 'paused':
      return ['resume', 'end']
    default:
      return []
  }
}

type Editor = { mode: 'create' } | { mode: 'edit'; id: string } | null

export default function DiscountCampaignsPage() {
  const { message } = App.useApp()
  const queryClient = useQueryClient()
  const [editor, setEditor] = useState<Editor>(null)

  const list = useQuery({ queryKey: ['discount-campaigns'], queryFn: listDiscountCampaigns })
  const editing = useQuery({
    queryKey: ['discount-campaign', editor?.mode === 'edit' ? editor.id : null],
    queryFn: () => getDiscountCampaign((editor as { id: string }).id),
    enabled: editor?.mode === 'edit',
  })

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['discount-campaigns'] })
    void queryClient.invalidateQueries({ queryKey: ['discount-campaign'] })
  }

  const save = useMutation({
    mutationFn: ({ payload, publish }: { payload: CampaignPayload; publish: boolean }) =>
      editor?.mode === 'edit'
        ? updateDiscountCampaign(editor.id, payload)
        : createDiscountCampaign({ ...payload, publish }),
    onSuccess: (result) => {
      message.success(result.message)
      setEditor(null)
      refresh()
    },
    onError: (error) => {
      message.error(error instanceof ApiError ? error.message : 'تعذّر حفظ الحملة')
    },
  })

  const transition = useMutation({
    mutationFn: ({ id, action }: { id: string; action: CampaignAction }) => transitionDiscountCampaign(id, action),
    onSuccess: (result) => {
      message.success(result.message)
      refresh()
    },
    onError: (error) => {
      message.error(error instanceof ApiError ? error.message : 'تعذّر تنفيذ الإجراء')
    },
  })

  const detail: DiscountCampaignDetail | null = editor?.mode === 'edit' ? (editing.data ?? null) : null

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <PageHeader
        title="العروض والخصومات"
        description="خصمٌ ثابت بالدينار يُطرح من سعر كل منتجٍ مشمول على حدة. لا تتراكم الحملات: إن شملت حملتان منتجاً واحداً فالأكبر مبلغاً تفوز. المنتج الذي عليه سعرٌ سابق يدوي أو عرض قطعتين لا يناله خصم حملة."
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={() => list.refetch()} aria-label="تحديث" />
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditor({ mode: 'create' })}>
              حملة جديدة
            </Button>
          </Space>
        }
      />
      <Alert
        type="info"
        showIcon
        message="الطلبات المُنشأة تحفظ سعرها وخصمها لحظة إنشائها — تعديل حملةٍ أو إيقافها أو انتهاؤها لا يغيّر طلباً قائماً، ويغيّر أسعار العربات عند تحديثها."
      />
      <Card>
        {list.isLoading ? (
          <LoadingState />
        ) : list.isError ? (
          <ErrorState message="تعذّر تحميل الحملات" onRetry={() => list.refetch()} />
        ) : (list.data ?? []).length === 0 ? (
          <EmptyState description="لا حملات بعد — أنشئ أول حملة خصم" />
        ) : (
          <Table<DiscountCampaignListItem>
            rowKey="id"
            dataSource={list.data}
            pagination={{ pageSize: 20, hideOnSinglePage: true }}
            scroll={{ x: 900 }}
            columns={[
              {
                title: 'الحملة',
                dataIndex: 'name',
                render: (name: string, row) => (
                  <Button type="link" style={{ padding: 0 }} onClick={() => setEditor({ mode: 'edit', id: row.id })}>
                    {name}
                  </Button>
                ),
              },
              { title: 'الخصم لكل منتج', dataIndex: 'amount', render: (v: number) => formatCurrency(v) },
              {
                title: 'الحالة',
                dataIndex: 'status',
                render: (status: CampaignStatus) => <Tag color={STATUS_LABELS[status].color}>{STATUS_LABELS[status].label}</Tag>,
              },
              {
                title: 'المدّة (بغداد)',
                key: 'window',
                render: (_: unknown, row) => (
                  <Typography.Text dir="ltr" style={{ whiteSpace: 'nowrap' }}>
                    {storeMoment(row.startsAt)} ← {row.endsAt ? storeMoment(row.endsAt) : 'بلا انتهاء'}
                  </Typography.Text>
                ),
              },
              {
                title: 'النطاق',
                key: 'scope',
                render: (_: unknown, row) => `${row.targetCount} مشمول${row.excludedCount ? ` · ${row.excludedCount} مستثنى` : ''}`,
              },
              {
                title: 'إجراءات',
                key: 'actions',
                render: (_: unknown, row) => (
                  <Space wrap>
                    {actionsFor(row).map((action) =>
                      action === 'end' || action === 'pause' ? (
                        <Popconfirm
                          key={action}
                          title={action === 'end' ? 'إنهاء الحملة نهائياً؟' : 'إيقاف الحملة؟'}
                          description={
                            action === 'end'
                              ? 'يتوقف الخصم فوراً ولا تُستأنف الحملة بعدها. الطلبات القائمة لا تتغيّر.'
                              : 'يتوقف الخصم فوراً حتى تُستأنف. الطلبات القائمة لا تتغيّر.'
                          }
                          okText={ACTION_LABELS[action]}
                          cancelText="إلغاء"
                          okButtonProps={{ danger: action === 'end' }}
                          onConfirm={() => transition.mutate({ id: row.id, action })}
                        >
                          <Button size="small" danger={action === 'end'} loading={transition.isPending && transition.variables?.id === row.id && transition.variables.action === action}>
                            {ACTION_LABELS[action]}
                          </Button>
                        </Popconfirm>
                      ) : (
                        <Button
                          key={action}
                          size="small"
                          type="primary"
                          loading={transition.isPending && transition.variables?.id === row.id && transition.variables.action === action}
                          onClick={() => transition.mutate({ id: row.id, action })}
                        >
                          {ACTION_LABELS[action]}
                        </Button>
                      ),
                    )}
                  </Space>
                ),
              },
            ]}
          />
        )}
      </Card>
      <Drawer
        open={editor !== null}
        onClose={() => setEditor(null)}
        width={Math.min(900, typeof window === 'undefined' ? 900 : window.innerWidth)}
        title={editor?.mode === 'edit' ? (detail ? `تعديل «${detail.name}»` : 'تعديل حملة') : 'حملة جديدة'}
        destroyOnClose
      >
        {editor?.mode === 'edit' && editing.isLoading ? (
          <LoadingState />
        ) : editor?.mode === 'edit' && editing.isError ? (
          <ErrorState message="تعذّر تحميل الحملة" onRetry={() => editing.refetch()} />
        ) : editor ? (
          <>
            {detail && (
              <Space style={{ marginBottom: 16 }} wrap>
                <Tag color={STATUS_LABELS[detail.status].color}>{STATUS_LABELS[detail.status].label}</Tag>
                {detail.createdByName && <Typography.Text type="secondary">أنشأها {detail.createdByName}</Typography.Text>}
              </Space>
            )}
            <DiscountCampaignForm
              key={detail?.updatedAt ?? 'new'}
              campaign={detail}
              saving={save.isPending}
              onSubmit={(payload, publish) => save.mutate({ payload, publish })}
              onCancel={() => setEditor(null)}
            />
          </>
        ) : null}
      </Drawer>
    </Space>
  )
}
