import { memo } from 'react'
import { Badge, Button, Card, Flex, Input, InputNumber, Tag, Typography } from 'antd'
import { EditOutlined } from '@ant-design/icons'
import { ImageTile } from './ImageTile'
import { FIELD_LABEL, NAME_MAX, SHARED_FIELDS, type DraftAction, type DraftItem, type ItemIssue } from './bulkDraft'

/**
 * بطاقة منتجٍ واحد في شبكة التعديل (المرحلة ٤): الاسم والسعر والمخزون مباشرةً،
 * والوصف والمعرض في درج التعديل. «معدَّل» يبيّن الحقول التي لا تتبع القيمة المشتركة.
 */
function BulkItemCardImpl({
  item,
  index,
  issues,
  onEdit,
  onRemove,
  onRetry,
  onReplace,
  dispatch,
}: {
  item: DraftItem
  index: number
  issues: readonly ItemIssue[]
  onEdit: (itemKey: string) => void
  onRemove: (itemKey: string) => void
  onRetry: (imageKey: string) => void
  onReplace: (imageKey: string, file: File) => void
  dispatch: (action: DraftAction) => void
}) {
  const number = index + 1
  const set = (field: 'nameAr' | 'price' | 'stock', value: string | number | null) =>
    dispatch({ type: 'setItemValue', itemKey: item.key, field, value: value as never })
  const overridden = SHARED_FIELDS.filter((field) => item.overridden[field])

  return (
    <Card
      size="small"
      data-testid={`bulk-item-${number}`}
      style={{ height: '100%', borderColor: issues.length > 0 ? 'var(--ant-color-error, #ff4d4f)' : undefined }}
      title={
        <Flex align="center" gap={6}>
          <span>المنتج {number}</span>
          {issues.length > 0 && <Badge count={issues.length} title="مشاكل يجب إصلاحها" />}
        </Flex>
      }
      extra={
        <Button size="small" icon={<EditOutlined />} onClick={() => onEdit(item.key)} data-testid={`bulk-item-${number}-edit`}>
          تعديل
        </Button>
      }
    >
      <Flex gap={10} align="start">
        <ImageTile
          image={item.primary}
          size={88}
          label={`صورة المنتج ${number}`}
          onRetry={onRetry}
          onReplace={onReplace}
          onRemove={() => onRemove(item.key)}
          removeLabel="حذف المنتج"
          testId={`bulk-item-${number}-primary`}
        />
        <Flex vertical gap={6} style={{ flex: 1, minWidth: 0 }}>
          <Input
            aria-label={`اسم المنتج ${number}`}
            value={item.values.nameAr}
            maxLength={NAME_MAX}
            status={issues.some((issue) => issue.field === 'nameAr') ? 'error' : undefined}
            onChange={(event) => set('nameAr', event.target.value)}
          />
          <Flex gap={6}>
            <InputNumber
              aria-label={`سعر المنتج ${number}`}
              value={item.values.price}
              min={0}
              placeholder="السعر"
              style={{ flex: 1, minWidth: 0 }}
              status={issues.some((issue) => issue.field === 'price') ? 'error' : undefined}
              onChange={(value) => set('price', typeof value === 'number' ? value : null)}
            />
            <InputNumber
              aria-label={`مخزون المنتج ${number}`}
              value={item.values.stock}
              min={0}
              precision={0}
              placeholder="المخزون"
              style={{ width: 96 }}
              status={issues.some((issue) => issue.field === 'stock') ? 'error' : undefined}
              onChange={(value) => set('stock', typeof value === 'number' ? value : null)}
            />
          </Flex>
          <Typography.Text type="secondary" ellipsis style={{ fontSize: 12 }}>
            {item.values.descriptionAr.trim() || 'بلا وصف'}
          </Typography.Text>
          <Flex gap={4} wrap>
            {item.gallery.length > 0 && <Tag>+{item.gallery.length} صور إضافية</Tag>}
            {overridden.map((field) => (
              <Tag key={field} color="purple">
                {FIELD_LABEL[field]} معدَّل
              </Tag>
            ))}
          </Flex>
        </Flex>
      </Flex>
      {issues.length > 0 && (
        <ul style={{ margin: '8px 0 0', paddingInlineStart: 18 }} data-testid={`bulk-item-${number}-issues`}>
          {issues.map((issue) => (
            <li key={`${issue.field}-${issue.message}`}>
              <Typography.Text type="danger" style={{ fontSize: 12 }}>
                {issue.message}
              </Typography.Text>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

export const BulkItemCard = memo(BulkItemCardImpl)
