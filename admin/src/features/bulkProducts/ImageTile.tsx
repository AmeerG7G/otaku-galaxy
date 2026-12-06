import { memo } from 'react'
import { Button, Flex, Progress, Tooltip, Typography, Upload } from 'antd'
import { DeleteOutlined, ReloadOutlined, SwapOutlined } from '@ant-design/icons'
import { resolveMediaUrl } from '../../utils/media'
import { NO_IMAGE_PLACEHOLDER } from '../../components/ui/placeholder'
import type { DraftImage } from './bulkDraft'

/** الأنواع التي يقبلها الخادم (التوقيع هو الحكم، هذا تيسيرٌ للاختيار فقط). */
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp'

const STATE_TEXT: Record<DraftImage['state'], string> = {
  queued: 'في الانتظار',
  uploading: 'قيد الرفع',
  waiting: 'بانتظار السماح بالرفع',
  done: 'رُفعت',
  failed: 'تعذّر الرفع',
}

/**
 * صورةٌ واحدة في المسودّة: معاينتها وحالة رفعها وأفعالها (إعادة، استبدال، حذف).
 * `<img>` عادي بتحميلٍ كسول — أخفّ من `antd/Image` لثمانين بطاقة.
 */
function ImageTileImpl({
  image,
  size = 120,
  label,
  onRetry,
  onReplace,
  onRemove,
  removeLabel = 'حذف الصورة',
  testId,
}: {
  image: DraftImage
  size?: number
  label: string
  onRetry?: (imageKey: string) => void
  onReplace?: (imageKey: string, file: File) => void
  onRemove?: () => void
  removeLabel?: string
  testId?: string
}) {
  const src = image.previewUrl ?? resolveMediaUrl(image.ref) ?? NO_IMAGE_PLACEHOLDER
  const busy = image.state === 'queued' || image.state === 'uploading' || image.state === 'waiting'

  return (
    <div data-testid={testId} data-state={image.state} style={{ width: size }}>
      <div
        style={{
          position: 'relative',
          width: size,
          height: size,
          borderRadius: 8,
          overflow: 'hidden',
          border: `1px solid ${image.state === 'failed' ? 'var(--ant-color-error, #ff4d4f)' : 'var(--og-border)'}`,
          background: 'var(--og-surface-muted, #f5f5f5)',
        }}
      >
        <img
          src={src}
          alt={label}
          loading="lazy"
          decoding="async"
          width={size}
          height={size}
          style={{ objectFit: 'cover', width: '100%', height: '100%', opacity: busy ? 0.55 : 1 }}
        />
        {image.state !== 'done' && (
          <Flex
            vertical
            align="center"
            justify="center"
            style={{ position: 'absolute', inset: 0, padding: 6, background: busy ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.6)' }}
          >
            {image.state === 'uploading' ? (
              <Progress type="circle" size={44} percent={Math.round(image.progress * 100)} aria-label="تقدّم الرفع" />
            ) : (
              <Typography.Text style={{ fontSize: 12, textAlign: 'center' }} type={image.state === 'failed' ? 'danger' : undefined}>
                {STATE_TEXT[image.state]}
              </Typography.Text>
            )}
          </Flex>
        )}
      </div>
      {image.state === 'failed' && image.error && (
        <Typography.Text type="danger" style={{ fontSize: 12, display: 'block' }} data-testid={testId ? `${testId}-error` : undefined}>
          {image.error}
        </Typography.Text>
      )}
      <Flex gap={4} wrap style={{ marginTop: 4 }}>
        {image.state === 'failed' && onRetry && image.file && (
          <Tooltip title="إعادة المحاولة">
            <Button size="small" icon={<ReloadOutlined />} aria-label={`إعادة رفع ${label}`} onClick={() => onRetry(image.key)} />
          </Tooltip>
        )}
        {onReplace && (
          <Upload
            accept={IMAGE_ACCEPT}
            showUploadList={false}
            beforeUpload={(file) => {
              onReplace(image.key, file as unknown as File)
              return false
            }}
          >
            <Tooltip title="استبدال الصورة">
              <Button size="small" icon={<SwapOutlined />} aria-label={`استبدال ${label}`} />
            </Tooltip>
          </Upload>
        )}
        {onRemove && (
          <Tooltip title={removeLabel}>
            <Button size="small" danger icon={<DeleteOutlined />} aria-label={`${removeLabel}: ${label}`} onClick={onRemove} />
          </Tooltip>
        )}
      </Flex>
    </div>
  )
}

export const ImageTile = memo(ImageTileImpl)
