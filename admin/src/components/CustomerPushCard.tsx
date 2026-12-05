import { Alert, Card, Descriptions, Space, Table, Tag, Typography } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { getCustomerPush } from '../api/customersApi'
import { NOTIFICATION_TYPE_LABELS, type CustomerPushDevice, type CustomerPushRow, type NotificationType } from '../types/notifications'
import {
  CUSTOMER_PREF_LABELS,
  CUSTOMER_PREF_ORDER,
  deviceStateLabel,
  pushRowLabel,
} from '../utils/customerPush'
import { formatDateTime } from '../utils/format'
import { ErrorState } from './ui/States'

/**
 * الإشعارات الفورية لهذا الزبون (STEP 97) — جواب «لماذا لم يصله؟».
 *
 * قراءةٌ فقط: التفضيلات اختيار الزبون ولا تُعدَّل من هنا، والأجهزة تُعرض بلا رموزها.
 * الإشعار داخل التطبيق يُكتب دائماً؛ هذه البطاقة عن الدفع إلى الهاتف وحده.
 */
export default function CustomerPushCard({ customerId }: { customerId: string }) {
  const overview = useQuery({
    queryKey: ['admin-customer-push', customerId],
    queryFn: () => getCustomerPush(customerId),
  })
  const data = overview.data

  return (
    <Card title="الإشعارات الفورية" variant="outlined" data-testid="customer-push-card">
      {overview.isError ? (
        <ErrorState message="تعذّر تحميل حالة الإشعارات" onRetry={() => void overview.refetch()} />
      ) : (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          {data && !data.push.delivers && (
            <Alert
              type="warning"
              showIcon
              message="الإشعار الفوري لا يصل أيّ هاتف في هذه البيئة بعد"
              description="الإشعارات داخل التطبيق تُنشأ كالمعتاد؛ الدفع إلى الهواتف ينتظر إكمال إعداد الخادم."
            />
          )}
          {data && data.push.delivers && data.reachableDevices === 0 && (
            <Alert
              type="info"
              showIcon
              message="لا جهاز لهذا الزبون يصله الإشعار الفوري"
              description="يصله داخل التطبيق فقط حتى يسجّل الدخول من تطبيقٍ يسمح بالإشعارات."
            />
          )}

          <div>
            <Typography.Text strong style={{ display: 'block', marginBottom: 8 }}>
              تفضيلات الزبون (يختارها في التطبيق)
            </Typography.Text>
            <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 3 }} bordered>
              {CUSTOMER_PREF_ORDER.map((key) => (
                <Descriptions.Item key={key} label={CUSTOMER_PREF_LABELS[key].label}>
                  <Space direction="vertical" size={0}>
                    {data ? (
                      <Tag color={data.prefs[key] ? 'green' : 'default'} data-testid={`pref-${key}`}>
                        {data.prefs[key] ? 'مفعّل' : 'مُطفأ'}
                      </Tag>
                    ) : (
                      '—'
                    )}
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {CUSTOMER_PREF_LABELS[key].governs}
                    </Typography.Text>
                  </Space>
                </Descriptions.Item>
              ))}
            </Descriptions>
          </div>

          <Table<CustomerPushDevice>
            rowKey="id"
            size="small"
            loading={overview.isPending}
            dataSource={data?.devices ?? []}
            pagination={false}
            scroll={{ x: 'max-content' }}
            title={() => `الأجهزة (${data?.reachableDevices ?? 0} يصلها الدفع)`}
            locale={{ emptyText: 'لم يسجّل هذا الزبون أيّ جهاز' }}
            columns={[
              { title: 'الجهاز', dataIndex: 'id', render: (id: string) => <span dir="ltr">…{id.slice(-6)}</span> },
              { title: 'النظام', dataIndex: 'platform' },
              {
                title: 'الحالة',
                render: (_, d) => {
                  const s = deviceStateLabel(d)
                  return <Tag color={s.color}>{s.label}</Tag>
                },
              },
              { title: 'آخر ظهور', dataIndex: 'lastSeenAt', render: (v: string) => formatDateTime(v) },
            ]}
          />

          <Table<CustomerPushRow>
            rowKey="id"
            size="small"
            loading={overview.isPending}
            dataSource={data?.recent ?? []}
            pagination={false}
            scroll={{ x: 'max-content' }}
            title={() => 'آخر الإشعارات الفورية'}
            locale={{ emptyText: 'لا إشعارات بعد' }}
            columns={[
              {
                title: 'النوع',
                dataIndex: 'type',
                render: (t: string | null) => (t ? (NOTIFICATION_TYPE_LABELS[t as NotificationType] ?? t) : '—'),
              },
              { title: 'العنوان', dataIndex: 'title' },
              {
                title: 'الدفع',
                render: (_, r) => {
                  const s = pushRowLabel(r)
                  return <Tag color={s.color}>{s.label}</Tag>
                },
              },
              { title: 'أُنشئ', dataIndex: 'createdAt', render: (v: string) => formatDateTime(v) },
            ]}
          />
        </Space>
      )}
    </Card>
  )
}
