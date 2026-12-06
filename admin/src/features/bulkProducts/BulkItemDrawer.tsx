import { App, Alert, Button, Descriptions, Drawer, Flex, Form, Input, InputNumber, Space, Typography, Upload } from 'antd'
import { ArrowLeftOutlined, ArrowRightOutlined, PlusOutlined, UndoOutlined } from '@ant-design/icons'
import { ImageTile, IMAGE_ACCEPT } from './ImageTile'
import {
  DESCRIPTION_MAX,
  FIELD_LABEL,
  MAX_IMAGES_PER_PRODUCT,
  NAME_MAX,
  type DraftAction,
  type DraftItem,
  type ItemIssue,
  type SharedField,
} from './bulkDraft'
import type { BulkDraftController } from './useBulkDraft'

/**
 * درج تعديل منتجٍ واحد (المرحلة ٤): كل حقوله، وصورته الرئيسية، ومعرضه الإضافي
 * الخاص به وحده (إضافة، حذف، استبدال، إعادة، ترتيب). القسم للعرض فقط — واحدٌ للدفعة.
 */
export function BulkItemDrawer({
  item,
  index,
  issues,
  categoryLabel,
  controller,
  onClose,
}: {
  item: DraftItem | undefined
  index: number
  issues: readonly ItemIssue[]
  categoryLabel: string
  controller: BulkDraftController
  onClose: () => void
}) {
  const { message } = App.useApp()
  const dispatch = controller.edit
  const number = index + 1

  const reset = (field: SharedField) =>
    item &&
    (item.overridden[field] ? (
      <Button
        size="small"
        type="link"
        icon={<UndoOutlined />}
        onClick={() => dispatch({ type: 'resetItemValue', itemKey: item.key, field })}
        data-testid={`bulk-drawer-reset-${field}`}
      >
        إعادة إلى القيمة المشتركة
      </Button>
    ) : (
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        يتبع القيمة المشتركة
      </Typography.Text>
    ))

  const set = (field: SharedField, value: string | number | null) =>
    item && dispatch({ type: 'setItemValue', itemKey: item.key, field, value: value as never } as DraftAction)
  const issueFor = (field: ItemIssue['field']) => issues.find((issue) => issue.field === field)?.message

  return (
    <Drawer
      open={!!item}
      onClose={onClose}
      size={Math.min(560, typeof window !== 'undefined' ? window.innerWidth : 560)}
      title={item ? `تعديل المنتج ${number}` : ''}
      destroyOnHidden
      data-testid="bulk-item-drawer"
    >
      {item && (
        <Space orientation="vertical" size={16} style={{ display: 'flex' }}>
          {issues.length > 0 && (
            <Alert
              type="error"
              showIcon
              title="ما يلزم إصلاحه قبل الإنشاء"
              description={
                <ul style={{ margin: 0, paddingInlineStart: 18 }}>
                  {issues.map((issue) => (
                    <li key={`${issue.field}-${issue.message}`}>{issue.message}</li>
                  ))}
                </ul>
              }
            />
          )}

          <Descriptions size="small" column={1} items={[{ key: 'category', label: 'القسم', children: categoryLabel }]} />

          <Form layout="vertical" component="div">
            <Form.Item
              label={FIELD_LABEL.nameAr}
              extra={reset('nameAr')}
              validateStatus={issueFor('nameAr') ? 'error' : undefined}
              help={issueFor('nameAr')}
            >
              <Input
                aria-label={`اسم المنتج ${number}`}
                value={item.values.nameAr}
                maxLength={NAME_MAX}
                showCount
                onChange={(event) => set('nameAr', event.target.value)}
              />
            </Form.Item>
            <Form.Item
              label={FIELD_LABEL.descriptionAr}
              extra={reset('descriptionAr')}
              validateStatus={issueFor('descriptionAr') ? 'error' : undefined}
              help={issueFor('descriptionAr')}
            >
              <Input.TextArea
                aria-label={`وصف المنتج ${number}`}
                value={item.values.descriptionAr}
                maxLength={DESCRIPTION_MAX}
                showCount
                autoSize={{ minRows: 3, maxRows: 10 }}
                onChange={(event) => set('descriptionAr', event.target.value)}
              />
            </Form.Item>
            <Flex gap={12} wrap>
              <Form.Item
                label={`${FIELD_LABEL.price} (د.ع)`}
                extra={reset('price')}
                validateStatus={issueFor('price') ? 'error' : undefined}
                help={issueFor('price')}
              >
                <InputNumber
                  aria-label={`سعر المنتج ${number}`}
                  value={item.values.price}
                  min={0}
                  style={{ width: 180 }}
                  onChange={(value) => set('price', typeof value === 'number' ? value : null)}
                />
              </Form.Item>
              <Form.Item
                label={FIELD_LABEL.stock}
                extra={reset('stock')}
                validateStatus={issueFor('stock') ? 'error' : undefined}
                help={issueFor('stock')}
              >
                <InputNumber
                  aria-label={`مخزون المنتج ${number}`}
                  value={item.values.stock}
                  min={0}
                  precision={0}
                  style={{ width: 140 }}
                  onChange={(value) => set('stock', typeof value === 'number' ? value : null)}
                />
              </Form.Item>
            </Flex>
          </Form>

          <div>
            <Typography.Title level={5} style={{ marginTop: 0 }}>
              الصورة الرئيسية
            </Typography.Title>
            <ImageTile
              image={item.primary}
              size={140}
              label={`الصورة الرئيسية للمنتج ${number}`}
              onRetry={controller.retryImage}
              onReplace={controller.replaceImage}
              testId="bulk-drawer-primary"
            />
          </div>

          <div data-testid="bulk-drawer-gallery">
            <Flex align="center" justify="space-between" wrap gap={8}>
              <Typography.Title level={5} style={{ margin: 0 }}>
                صور إضافية ({item.gallery.length}/{MAX_IMAGES_PER_PRODUCT - 1})
              </Typography.Title>
              <Upload
                accept={IMAGE_ACCEPT}
                multiple
                showUploadList={false}
                disabled={item.gallery.length >= MAX_IMAGES_PER_PRODUCT - 1}
                beforeUpload={(file, list) => {
                  if (file === list[0]) {
                    const result = controller.addGalleryFiles(item.key, list as unknown as File[])
                    if (result.dropped > 0) {
                      message.warning(`أُضيفت ${result.accepted} فقط — ${MAX_IMAGES_PER_PRODUCT} صور كحد أقصى للمنتج مع الرئيسية`)
                    }
                  }
                  return false
                }}
              >
                <Button
                  icon={<PlusOutlined />}
                  disabled={item.gallery.length >= MAX_IMAGES_PER_PRODUCT - 1}
                  data-testid="bulk-drawer-add-gallery"
                >
                  إضافة صور
                </Button>
              </Upload>
            </Flex>
            <Typography.Paragraph type="secondary" style={{ fontSize: 12, margin: '4px 0 8px' }}>
              اختيارية، وخاصّة بهذا المنتج وحده. تظهر بعد الصورة الرئيسية بهذا الترتيب.
            </Typography.Paragraph>
            <Flex gap={12} wrap>
              {item.gallery.map((image, position) => (
                <Flex key={image.key} vertical gap={4} align="center">
                  <ImageTile
                    image={image}
                    size={96}
                    label={`الصورة الإضافية ${position + 1}`}
                    onRetry={controller.retryImage}
                    onReplace={controller.replaceImage}
                    onRemove={() => controller.removeGalleryImage(item.key, image.key)}
                    testId={`bulk-drawer-gallery-${position + 1}`}
                  />
                  <Flex gap={4}>
                    <Button
                      size="small"
                      icon={<ArrowRightOutlined />}
                      aria-label={`تقديم الصورة الإضافية ${position + 1}`}
                      disabled={position === 0}
                      onClick={() => dispatch({ type: 'moveGallery', itemKey: item.key, from: position, to: position - 1 })}
                    />
                    <Button
                      size="small"
                      icon={<ArrowLeftOutlined />}
                      aria-label={`تأخير الصورة الإضافية ${position + 1}`}
                      disabled={position === item.gallery.length - 1}
                      onClick={() => dispatch({ type: 'moveGallery', itemKey: item.key, from: position, to: position + 1 })}
                    />
                  </Flex>
                </Flex>
              ))}
            </Flex>
          </div>
        </Space>
      )}
    </Drawer>
  )
}
