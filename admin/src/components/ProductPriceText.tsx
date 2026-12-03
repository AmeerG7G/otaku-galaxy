import { Space, Tag, Typography } from 'antd'
import { formatCurrency } from '../utils/format'
import type { ProductCampaignOffer } from '../types/products'

/**
 * سعر المنتج في جداول اللوحة — مصدرٌ واحد لحالتيه الجديدتين.
 *
 * `null` = «السعر يُعلن لاحقاً» (084): يُكتب نصّاً لا «٠ د.ع» — الصفر سعرٌ،
 * و`formatCurrency(null)` كان سيعرضه منتجاً مجانياً. `pairPrice` (085) سطرٌ ثانٍ
 * تحت سعر القطعة.
 */
export default function ProductPriceText({
  price,
  pairPrice,
  campaign,
}: {
  price: number | null
  pairPrice?: number | null
  /** حملة خصمٍ سارية (102) — يُعرض السعر الفعلي تحت الأساسي. */
  campaign?: ProductCampaignOffer | null
}) {
  if (price === null) return <Tag color="gold">يُعلن لاحقاً</Tag>
  if (campaign) {
    return (
      <Space direction="vertical" size={0}>
        <span>{formatCurrency(price)}</span>
        <Typography.Text type="danger" style={{ fontSize: 12 }}>
          بالحملة {formatCurrency(campaign.finalPrice)}
          {campaign.percent !== null ? ` (−${campaign.percent}%)` : ''}
        </Typography.Text>
      </Space>
    )
  }
  if (pairPrice === null || pairPrice === undefined) return <>{formatCurrency(price)}</>
  return (
    <Space direction="vertical" size={0}>
      <span>{formatCurrency(price)}</span>
      <Typography.Text type="success" style={{ fontSize: 12 }}>
        قطعتان بـ{formatCurrency(pairPrice)}
      </Typography.Text>
    </Space>
  )
}
