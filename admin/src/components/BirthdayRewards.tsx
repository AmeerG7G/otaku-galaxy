import { useState } from 'react'
import { Card, Segmented, Space, Tag, Typography } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { listBirthdayRewards } from '../api/notificationsApi'
import type { BirthdayReward, BirthdayRewardStatus } from '../types/notifications'
import { BIRTHDAY_STATUS_LABELS, birthdayPushLabel } from '../utils/birthdayRewards'
import { formatDateTime } from '../utils/format'
import { formatIqd, formatNumber } from '../utils/periods'
import { PhoneText } from './ui/PhoneText'
import { ResponsiveTable } from './ui/ResponsiveTable'
import { ErrorState } from './ui/States'

/**
 * مكافآت عيد الميلاد (STEP 96) — سجلٌّ للقراءة والتدقيق.
 *
 * لا زرّ «منح» ولا «تعديل»: المنح آليّ يوم الميلاد بتقويم المتجر، والخصم يُطبَّق
 * عند إنشاء الطلب بقاعدته الثابتة. «متاحة» / «استُعملت» / «انتهت» يشتقّها الخادم
 * من الاستعمال الفعلي، والدفع بحالته في الطابور — لا «وصلت» تُدّعى.
 */
type Filter = 'all' | BirthdayRewardStatus

export default function BirthdayRewards() {
  const [page, setPage] = useState(1)
  const [filter, setFilter] = useState<Filter>('all')
  const rewards = useQuery({
    queryKey: ['admin-birthday-rewards', page, filter],
    queryFn: () => listBirthdayRewards({ page, limit: 10, status: filter === 'all' ? undefined : filter }),
  })
  const summary = rewards.data?.summary

  return (
    <Card
      title="مكافآت عيد الميلاد"
      extra={
        <Segmented<Filter>
          value={filter}
          onChange={(value) => {
            setFilter(value)
            setPage(1)
          }}
          options={[
            { label: 'كل المكافآت', value: 'all' },
            { label: 'متاحة', value: 'available' },
            { label: 'استُعملت', value: 'redeemed' },
            { label: 'انتهت', value: 'expired' },
          ]}
        />
      }
    >
      <Typography.Paragraph type="secondary">
        تُمنح آلياً يوم ميلاد كل زبون استلم طلباً وسجّل ميلاده (بتوقيت بغداد): خصمٌ ثابت على طلبٍ واحد ذلك اليوم،
        وإشعار «اليوم عيد ميلادك!» مرةً في السنة. الإشعار الفوري يتبع تفضيل «عيد الميلاد» عند الزبون، والإشعار داخل
        التطبيق يُنشأ دائماً.
      </Typography.Paragraph>
      {summary && (
        <Space wrap style={{ marginBottom: 12 }}>
          <Tag color="green">متاحة: {formatNumber(summary.available)}</Tag>
          <Tag color="blue">استُعملت: {formatNumber(summary.redeemed)}</Tag>
          <Tag>انتهت: {formatNumber(summary.expired)}</Tag>
        </Space>
      )}
      {rewards.isError ? (
        <ErrorState message="تعذّر تحميل مكافآت الميلاد" onRetry={() => void rewards.refetch()} />
      ) : (
        <ResponsiveTable<BirthdayReward>
          rowKey="id"
          loading={rewards.isPending}
          dataSource={rewards.data?.items ?? []}
          locale={{ emptyText: 'لا مكافآت ميلاد بعد' }}
          pagination={{
            current: page,
            pageSize: 10,
            total: rewards.data?.total ?? 0,
            onChange: setPage,
            hideOnSinglePage: true,
          }}
          columns={[
            { title: 'الزبون', dataIndex: 'username', width: 160 },
            { title: 'الهاتف', dataIndex: 'phone', width: 140, render: (v: string) => <PhoneText phone={v} /> },
            { title: 'يوم الميلاد', dataIndex: 'birthdayOn', width: 120 },
            { title: 'الخصم', dataIndex: 'discountPercent', width: 80, render: (v: number) => `${v}٪` },
            {
              title: 'الحالة',
              dataIndex: 'status',
              width: 140,
              render: (s: BirthdayRewardStatus) => (
                <Tag color={BIRTHDAY_STATUS_LABELS[s].color}>{BIRTHDAY_STATUS_LABELS[s].label}</Tag>
              ),
            },
            {
              title: 'الاستعمال',
              width: 200,
              render: (_, r) =>
                r.redemption
                  ? `${formatIqd(r.redemption.amount)} · ${formatDateTime(r.redemption.usedAt)}`
                  : '—',
            },
            { title: 'الإشعار', width: 260, render: (_, r) => birthdayPushLabel(r) },
            { title: 'المنح', dataIndex: 'createdAt', width: 170, render: (v: string) => formatDateTime(v) },
          ]}
          renderCard={(r) => (
            <Card size="small" style={{ width: '100%' }}>
              <Space wrap>
                <Typography.Text strong>{r.username}</Typography.Text>
                <Tag color={BIRTHDAY_STATUS_LABELS[r.status].color}>{BIRTHDAY_STATUS_LABELS[r.status].label}</Tag>
              </Space>
              <div>
                <PhoneText phone={r.phone} secondary />
              </div>
              <div className="tnum">
                {r.birthdayOn} · {r.discountPercent}٪
                {r.redemption ? ` · ${formatIqd(r.redemption.amount)}` : ''}
              </div>
              <Typography.Text type="secondary">{birthdayPushLabel(r)}</Typography.Text>
            </Card>
          )}
        />
      )}
    </Card>
  )
}
