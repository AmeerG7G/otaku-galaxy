import { isValidImageRef, resolveMediaUrl } from '../utils/media'
import { useState } from 'react'
import { App, Button, Form, Image, Space, Upload } from 'antd'
import { DeleteOutlined, UploadOutlined } from '@ant-design/icons'
import { uploadImage, type UploadPurpose } from '../api/uploadsApi'

const MAX_IMAGES = 10

const PLACEHOLDER_IMAGE =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="#f0f0f0"/><text x="24" y="28" font-size="12" text-anchor="middle" fill="#999">صورة</text></svg>',
  )

export default function ImagesEditor({
  purpose = 'product',
}: {
  purpose?: UploadPurpose
}) {
  const { message } = App.useApp()
  const form = Form.useFormInstance()
  const images: string[] = Form.useWatch('images', form) ?? []
  const [uploading, setUploading] = useState(false)

  /** يرفع الملف للخادم ثم يضيف الرابط الناتج لقائمة الصور. */
  async function handleUpload(file: File) {
    if (images.length >= MAX_IMAGES) {
      message.warning(`الحد الأقصى ${MAX_IMAGES} صور`)
      return false
    }
    setUploading(true)
    try {
      const url = await uploadImage(file, purpose)
      // القائمة كما هي **الآن** لا لقطتها وقت بدء الرفع: الرفع يستغرق ثوانيَ على
      // خطٍّ حقيقي، وصورةٌ حذفها المسؤول خلاله كانت تعود مع الإلحاق.
      const current: string[] = form.getFieldValue('images') ?? []
      form.setFieldValue('images', [...current, url])
      message.success('رُفعت الصورة')
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'تعذر رفع الصورة')
    } finally {
      setUploading(false)
    }
    // نمنع الرفع التلقائي لأننا نتولّاه بأنفسنا.
    return false
  }

  return (
    <Form.List name="images">
      {(fields, { remove }) => (
        <>
          {fields.map((field) => (
            <Space key={field.key} align="start" style={{ display: 'flex' }} wrap>
              <Form.Item
                name={field.name}
                rules={[
                  {
                    // صورٌ محفوظة سابقاً قد تكون روابط خارجية؛ تبقى كما هي ما دامت صالحة.
                    validator: (_rule, value: string) =>
                      value && isValidImageRef(value)
                        ? Promise.resolve()
                        : Promise.reject(new Error('رابط الصورة غير صالح')),
                  },
                ]}
                style={{ marginBottom: 8 }}
              >
                <StoredImage />
              </Form.Item>
              <Button
                danger
                type="text"
                icon={<DeleteOutlined />}
                aria-label="حذف الصورة"
                onClick={() => remove(field.name)}
              />
            </Space>
          ))}
          <Space wrap>
            <Upload
              accept="image/jpeg,image/png,image/webp"
              showUploadList={false}
              beforeUpload={handleUpload}
              disabled={uploading || fields.length >= MAX_IMAGES}
            >
              <Button
                type="primary"
                icon={<UploadOutlined />}
                loading={uploading}
                disabled={fields.length >= MAX_IMAGES}
              >
                رفع صورة من الجهاز ({fields.length}/{MAX_IMAGES})
              </Button>
            </Upload>
          </Space>
        </>
      )}
    </Form.List>
  )
}

/**
 * صورةٌ محفوظة في القائمة: عرضٌ فقط. الطريقة الوحيدة لإضافة صورة هي الرفع من
 * الجهاز (لا إدخال رابط يدوياً)؛ ‎Form.Item‎ يمرّر القيمة لتبقى مسجّلةً وتُتحقَّق.
 */
function StoredImage({ value }: { value?: string }) {
  return (
    <Image
      src={resolveMediaUrl(value)}
      width={72}
      height={72}
      alt="صورة المنتج"
      style={{ objectFit: 'cover', borderRadius: 6 }}
      fallback={PLACEHOLDER_IMAGE}
    />
  )
}
