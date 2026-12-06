import { isValidImageRef } from '../utils/media'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  App,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tag,
} from 'antd'
import {
  BgColorsOutlined,
  DragOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons'
import {
  createBanner,
  deleteBanner,
  listAdminBanners,
  updateBanner,
} from '../api/bannersApi'
import { listAdminCategories } from '../api/categoriesApi'
import { listProducts } from '../api/productsApi'
import { ApiError } from '../api/client'
import type {
  AdminBanner,
  BannerArtPlacement,
  BannerContent,
  BannerDestinationType,
  BannerLayout,
  BannerPlacement,
} from '../types/banners'
import { PLACEMENT_HINTS, PLACEMENT_LABELS } from '../types/banners'
import type { AdminCategory } from '../types/categories'
import type { Product } from '../types/products'
import EmptyState from '../components/EmptyState'
import HeroArtEditor from '../components/HeroArtEditor'
import BannerLayoutEditor from '../components/bannerLayout/BannerLayoutEditor'
import ImageUploadField from '../components/ImageUploadField'
import { MediaThumb } from '../components/ui/MediaThumb'
import { PageHeader } from '../components/ui/PageHeader'
import { ProductLink } from '../components/ui/ProductLink'
import { ConfirmDangerButton } from '../components/ui/ConfirmDangerButton'
import { SectionHeader } from '../components/ui/SectionHeader'

/** حال منتج الوجهة كما يعيده الخادم (100) — لماذا لا يرى الزبون البنر. */
const DESTINATION_PRODUCT_NOTE: Record<'missing' | 'not_public' | 'coming_soon', string> = {
  not_public: 'المنتج غير ظاهر — البنر مخفي عن الزبائن حتى يُنشر',
  missing: 'المنتج غير موجود — البنر مخفي عن الزبائن',
  coming_soon: 'المنتج «قريباً» — لا يظهر في التطبيقات القديمة',
}

const DESTINATION_LABELS: Record<BannerDestinationType, string> = {
  product: 'منتج',
  category: 'قسم',
  subcategory: 'قسم فرعي',
  anime: 'أنمي',
  none: 'بدون وجهة',
}

interface BannerFormValues {
  imageUrl: string
  placement: BannerPlacement
  /** نصّ البنر العربي — اختياري (المحتوى الكردي متقاعد، 2026-11-23). */
  titleAr?: string
  subtitleAr?: string
  destinationType: BannerDestinationType
  destinationValue?: string
  sortOrder?: number
}

const CONTENT_FIELDS = ['titleAr', 'subtitleAr'] as const

/** نصٌّ مقصوص أو `null` — الفراغ «لا نصّ بهذه اللغة»، كما يحفظه الخادم. */
function cleanText(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim()
  return trimmed === '' ? null : trimmed
}

function contentOf(values: Partial<Record<keyof BannerContent, string | null>>): BannerContent {
  return {
    titleAr: cleanText(values.titleAr),
    subtitleAr: cleanText(values.subtitleAr),
  }
}

/**
 * [CRITICAL] التعديل يرسل من النصّين ما تغيّر وحده. الحقل الغائب لا يُمسّ على
 * الخادم — ولو عدّله مسؤولٌ آخر بين فتح النموذج وحفظه.
 */
function changedContent(
  values: BannerFormValues,
  initial: BannerContent,
): Partial<BannerContent> {
  const next = contentOf(values)
  const before = contentOf(initial)
  const changed: Partial<BannerContent> = {}
  for (const field of CONTENT_FIELDS) {
    if (next[field] !== before[field]) changed[field] = next[field]
  }
  return changed
}

/** حدود كل حقل نصّ. */
function textRules(kind: 'title' | 'subtitle') {
  return kind === 'title'
    ? [{ max: 100, message: 'العنوان يجب ألا يتجاوز 100 حرف' }]
    : [{ max: 160, message: 'السطر الثاني يجب ألا يتجاوز 160 حرفاً' }]
}

export default function BannersPage() {
  const { message } = App.useApp()
  const queryClient = useQueryClient()
  const [editor, setEditor] = useState<{ banner?: AdminBanner } | null>(null)
  /** بنر البطل المفتوح في محرّر موضع الصورة. */
  const [artEditor, setArtEditor] = useState<AdminBanner | null>(null)
  /** البنر المفتوح في محرّر التصميم الحرّ (STEP 93). */
  const [layoutEditor, setLayoutEditor] = useState<AdminBanner | null>(null)

  const bannersQuery = useQuery({
    queryKey: ['banners'],
    queryFn: listAdminBanners,
  })

  const categoriesQuery = useQuery({
    queryKey: ['admin-categories'],
    queryFn: listAdminCategories,
  })

  const productsQuery = useQuery({
    queryKey: ['banner-products'],
    queryFn: () => listProducts({ page: 1, limit: 50 }),
  })
  // أسماء المنتجات لعمود «الوجهة» — من القائمة المحمّلة للنموذج أصلاً.
  const productNames = new Map((productsQuery.data?.items ?? []).map((p) => [p.id, p.name]))

  const invalidateBanners = () => {
    queryClient.invalidateQueries({ queryKey: ['banners'] })
  }

  const createMutation = useMutation({
    mutationFn: (values: BannerFormValues) =>
      createBanner({
        imageUrl: values.imageUrl,
        ...contentOf(values),
        placement: values.placement,
        destinationType: values.destinationType,
        destinationValue: values.destinationValue ?? null,
        sortOrder: values.sortOrder,
      }),
    onSuccess: (result) => {
      message.success(result.message)
      setEditor(null)
      invalidateBanners()
    },
    onError: (error) => {
      message.error(error instanceof ApiError ? error.message : 'حدث خطأ غير متوقع')
    },
  })

  const updateMutation = useMutation({
    // تعديل جزئي: الحقول الغائبة تعني «لا تغيير» كما في PATCH. مفتاح
    // التفعيل يرسل `isActive` وحده بلا أن يعيد كتابة بقية البنر.
    mutationFn: (input: {
      id: string
      values: BannerFormValues | { isActive: boolean }
      /** النصوص كما فُتح بها النموذج — منها يُعرف ما تغيّر. */
      initial?: BannerContent
    }) =>
      'isActive' in input.values && !('imageUrl' in input.values)
        ? updateBanner(input.id, { isActive: input.values.isActive })
        : updateBanner(input.id, {
            imageUrl: (input.values as BannerFormValues).imageUrl,
            ...changedContent(
              input.values as BannerFormValues,
              input.initial ?? contentOf({}),
            ),
            placement: (input.values as BannerFormValues).placement,
            destinationType: (input.values as BannerFormValues).destinationType,
            destinationValue:
              (input.values as BannerFormValues).destinationValue ?? null,
            sortOrder: (input.values as BannerFormValues).sortOrder,
          }),
    onSuccess: (result) => {
      message.success(result.message)
      setEditor(null)
      invalidateBanners()
    },
    onError: (error) => {
      message.error(error instanceof ApiError ? error.message : 'حدث خطأ غير متوقع')
    },
  })

  // موضع صورة البطل وحده — PATCH لا يحمل غير `artPlacement`، فلا يمسّ نصّ
  // البنر ولا وجهته ولا ترتيبه (هجرة ١٠١).
  const artMutation = useMutation({
    mutationFn: (input: { id: string; artPlacement: BannerArtPlacement | null }) =>
      updateBanner(input.id, { artPlacement: input.artPlacement }),
    onSuccess: (result) => {
      message.success(result.message)
      setArtEditor(null)
      invalidateBanners()
    },
    onError: (error) => {
      message.error(error instanceof ApiError ? error.message : 'حدث خطأ غير متوقع')
    },
  })

  // التصميم الحرّ وحده — PATCH لا يحمل غير `layout` (هجرة ١٠٥).
  const layoutMutation = useMutation({
    mutationFn: (input: { id: string; layout: BannerLayout | null }) =>
      updateBanner(input.id, { layout: input.layout }),
    onSuccess: (result) => {
      message.success(result.message)
      setLayoutEditor(null)
      invalidateBanners()
    },
    onError: (error) => {
      message.error(error instanceof ApiError ? error.message : 'حدث خطأ غير متوقع')
    },
  })

  const deleteMutation = useMutation({
    mutationFn: deleteBanner,
    onSuccess: (messageText) => {
      message.success(messageText)
      invalidateBanners()
    },
    onError: (error) => {
      message.error(error instanceof ApiError ? error.message : 'حدث خطأ غير متوقع')
    },
  })

  const columns = [
    {
      title: 'الصورة',
      key: 'image',
      width: 110,
      render: (_: unknown, banner: AdminBanner) => (
        <MediaThumb
          reference={banner.imageUrl}
          width={88}
          height={48}
          radius={6}
        />
      ),
    },
    {
      title: 'العنوان',
      key: 'title',
      render: (_: unknown, banner: AdminBanner) => <span lang="ar">{banner.titleAr ?? '—'}</span>,
    },
    {
      // الموضع أول ما يحتاج المسؤول معرفته: بنر في «الشريط الترويجي» لا
      // يظهر في اللوحة الكبيرة مهما كان ترتيبه.
      title: 'الموضع',
      key: 'placement',
      width: 140,
      render: (_: unknown, banner: AdminBanner) => (
        <Space direction="vertical" size={2}>
          <Tag color={banner.placement === 'hero' ? 'purple' : 'blue'}>
            {PLACEMENT_LABELS[banner.placement]}
          </Tag>
          {banner.layout && (
            <Tag color="magenta" data-testid={`banner-layout-tag-${banner.id}`}>
              تصميم حرّ
            </Tag>
          )}
        </Space>
      ),
    },
    {
      title: 'الوجهة',
      key: 'destination',
      render: (_: unknown, banner: AdminBanner) =>
        banner.destinationType === 'none' ? (
          DESTINATION_LABELS.none
        ) : banner.destinationType === 'product' && banner.destinationValue ? (
          // وجهةٌ منتج ⇒ رابطٌ إلى صفحته (STEP 64 §3)، باسمه إن عُرف.
          <Space direction="vertical" size={2}>
            <ProductLink
              productId={banner.destinationValue}
              name={productNames.get(banner.destinationValue) ?? `${DESTINATION_LABELS.product} (${banner.destinationValue})`}
            />
            {/* المنتج لا يظهر للزبائن ⇒ البنر لا يُعرض حتى يظهر (100). البنر نفسه باقٍ. */}
            {banner.destinationProductStatus && banner.destinationProductStatus !== 'visible' && (
              <Tag
                color={banner.destinationProductStatus === 'coming_soon' ? 'gold' : 'red'}
                data-testid={`banner-destination-${banner.destinationProductStatus}`}
              >
                {DESTINATION_PRODUCT_NOTE[banner.destinationProductStatus]}
              </Tag>
            )}
          </Space>
        ) : (
          `${DESTINATION_LABELS[banner.destinationType]} (${banner.destinationValue ?? '—'})`
        ),
    },
    {
      title: 'الترتيب',
      dataIndex: 'sortOrder',
      key: 'sortOrder',
      width: 90,
    },
    {
      title: 'مفعّل',
      dataIndex: 'isActive',
      key: 'isActive',
      width: 100,
      // الخادم يقبل `isActive` في PATCH منذ البداية؛ كانت الشاشة تقول إنه
      // لا يقبله وتطلب الحذف وإعادة الإنشاء لتغيير الحالة.
      render: (value: boolean, banner: AdminBanner) => (
        <Switch
          size="small"
          checked={value}
          loading={updateMutation.isPending && updateMutation.variables?.id === banner.id}
          onChange={(checked) =>
            updateMutation.mutate({
              id: banner.id,
              values: { isActive: checked },
            })
          }
        />
      ),
    },
    {
      title: 'الإجراءات',
      key: 'actions',
      width: 320,
      render: (_: unknown, banner: AdminBanner) => (
        <Space size={4} wrap>
          <Button icon={<EditOutlined />} onClick={() => setEditor({ banner })}>
            تعديل
          </Button>
          <Button icon={<BgColorsOutlined />} onClick={() => setLayoutEditor(banner)}>
            التصميم الحرّ
          </Button>
          {/* الموضع والحجم يخصّان صورة اللوحة الكبيرة وحدها — التطبيق لا
              يطبّقهما على الشريط الترويجي. */}
          {banner.placement === 'hero' && (
            <Button icon={<DragOutlined />} onClick={() => setArtEditor(banner)}>
              موضع الصورة
            </Button>
          )}
          <ConfirmDangerButton
            title="حذف البنر؟"
            description="سيُحذف البنر نهائياً من قاعدة البيانات ولا يمكن التراجع."
            confirmText="حذف"
            confirmLoading={
              deleteMutation.isPending && deleteMutation.variables === banner.id
            }
            onConfirm={() => deleteMutation.mutate(banner.id)}
          >
            حذف
          </ConfirmDangerButton>
        </Space>
      ),
    },
  ]

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <PageHeader
        title="البنرات"
        extra={
          <Space>
            <Button
              icon={<ReloadOutlined />}
              loading={bannersQuery.isFetching}
              onClick={() => bannersQuery.refetch()}
            >
              تحديث
            </Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => setEditor({})}
            >
              إضافة بنر
            </Button>
          </Space>
        }
      />


      <Card>
        {bannersQuery.isError ? (
          <Alert
            type="error"
            showIcon
            message="تعذر تحميل البنرات"
            description={bannersQuery.error.message}
            action={
              <Button size="small" onClick={() => bannersQuery.refetch()}>
                إعادة المحاولة
              </Button>
            }
          />
        ) : (
          <Table
            rowKey="id"
            columns={columns}
            dataSource={bannersQuery.data?.items ?? []}
            loading={bannersQuery.isPending || bannersQuery.isFetching}
            scroll={{ x: 1030 }}
            locale={{
              emptyText: (
                <EmptyState
                  description="لا توجد بنرات حالياً"
                  actionLabel="إضافة بنر"
                  onAction={() => setEditor({})}
                />
              ),
            }}
          />
        )}
      </Card>

      <Modal
        open={editor !== null && !editor.banner}
        title="إضافة بنر"
        onCancel={() => setEditor(null)}
        destroyOnHidden
        footer={null}
      >
        <BannerForm
          submitting={createMutation.isPending}
          onSubmit={(values) => createMutation.mutate(values)}
          onCancel={() => setEditor(null)}
          categories={categoriesQuery.data?.items ?? []}
          products={productsQuery.data?.items ?? []}
          destinationDataLoading={
            productsQuery.isPending || categoriesQuery.isPending
          }
        />
      </Modal>

      <Modal
        open={editor?.banner != null}
        title="تعديل البنر"
        onCancel={() => setEditor(null)}
        destroyOnHidden
        footer={null}
      >
        {editor?.banner?.layout && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            title="لهذا البنر تصميمٌ حرّ: تغيير الموضع يزيله (يعود للشكل القائم) لأن لوحة كل موضعٍ مختلفة، وتغيير الصورة يُبقيه. أعد فتح «التصميم الحرّ» بعد تغيير الموضع."
          />
        )}
        {editor?.banner && (
          <BannerForm
            initialValues={{
              imageUrl: editor.banner.imageUrl,
              titleAr: editor.banner.titleAr ?? undefined,
              subtitleAr: editor.banner.subtitleAr ?? undefined,
              placement: editor.banner.placement,
              destinationType: editor.banner.destinationType,
              destinationValue: editor.banner.destinationValue ?? undefined,
              sortOrder: editor.banner.sortOrder,
            }}
            submitting={updateMutation.isPending}
            onSubmit={(values) =>
              updateMutation.mutate({
                id: editor.banner!.id,
                values,
                initial: contentOf(editor.banner!),
              })
            }
            onCancel={() => setEditor(null)}
            categories={categoriesQuery.data?.items ?? []}
            products={productsQuery.data?.items ?? []}
            destinationDataLoading={
              productsQuery.isPending || categoriesQuery.isPending
            }
          />
        )}
      </Modal>

      <Modal
        open={artEditor !== null}
        title="موضع صورة اللوحة الكبيرة وحجمها"
        onCancel={() => setArtEditor(null)}
        destroyOnHidden
        footer={null}
        width="min(880px, calc(100vw - 16px))"
        style={{ top: 8, paddingBottom: 8 }}
      >
        {artEditor && (
          <HeroArtEditor
            key={artEditor.id}
            banner={artEditor}
            saving={artMutation.isPending}
            onSave={(artPlacement) => artMutation.mutate({ id: artEditor.id, artPlacement })}
            onCancel={() => setArtEditor(null)}
          />
        )}
      </Modal>

      <Modal
        open={layoutEditor !== null}
        title={
          layoutEditor
            ? `التصميم الحرّ — ${PLACEMENT_LABELS[layoutEditor.placement]}`
            : 'التصميم الحرّ'
        }
        onCancel={() => setLayoutEditor(null)}
        destroyOnHidden
        footer={null}
        // يتكيّف مع الشاشة: عرضها كاملاً تقريباً على الهاتف، وحتى ١٢٠٠ على
        // الحاسوب. لا اختيار جهاز — المحرّر يقيس مساحته بنفسه.
        width="min(1200px, calc(100vw - 16px))"
        style={{ top: 8, paddingBottom: 8, maxWidth: 'calc(100vw - 16px)' }}
        styles={{ body: { minWidth: 0 } }}
        maskClosable={false}
      >
        {layoutEditor && (
          <BannerLayoutEditor
            key={layoutEditor.id}
            banner={layoutEditor}
            saving={layoutMutation.isPending}
            onSave={(layout) => layoutMutation.mutate({ id: layoutEditor.id, layout })}
            onCancel={() => setLayoutEditor(null)}
          />
        )}
      </Modal>
    </Space>
  )
}

interface BannerFormProps {
  initialValues?: Partial<BannerFormValues>
  submitting: boolean
  onSubmit: (values: BannerFormValues) => void
  onCancel: () => void
  categories: AdminCategory[]
  products: Product[]
  destinationDataLoading: boolean
}

function BannerForm({
  initialValues,
  submitting,
  onSubmit,
  onCancel,
  categories,
  products,
  destinationDataLoading,
}: BannerFormProps) {
  const [form] = Form.useForm<BannerFormValues>()
  const destinationType = Form.useWatch('destinationType', form) ?? 'none'
  const placement: BannerPlacement =
    Form.useWatch('placement', form) ?? 'promo'

  const subcategories = categories.flatMap((category) =>
    category.subcategories.map((subcategory) => ({
      value: subcategory.id,
      label: `${category.name} ← ${subcategory.name}`,
    })),
  )

  let destinationOptions: { value: string; label: string }[] = []
  if (destinationType === 'product') {
    destinationOptions = products.map((product) => ({
      value: product.id,
      label: product.name,
    }))
  } else if (destinationType === 'category') {
    destinationOptions = categories.map((category) => ({
      value: category.id,
      label: category.name,
    }))
  } else if (destinationType === 'subcategory') {
    destinationOptions = subcategories
  }

  return (
    <Form<BannerFormValues>
      form={form}
      layout="vertical"
      initialValues={initialValues}
      onFinish={onSubmit}
      style={{ marginTop: 8 }}
    >
      <Form.Item
        name="imageUrl"
        label="صورة البنر"
        rules={[
          { required: true, message: 'صورة البنر مطلوبة' },
          {
            validator: (_rule, value: string) =>
              !value || isValidImageRef(value)
                ? Promise.resolve()
                : Promise.reject(new Error('رابط الصورة غير صالح')),
          },
        ]}
      >
        <ImageUploadField purpose="banner" />
      </Form.Item>
      <Form.Item
        name="placement"
        label="موضع العرض"
        rules={[{ required: true, message: 'اختر الموضع' }]}
        extra={PLACEMENT_HINTS[placement]}
      >
        <Segmented
          block
          options={(Object.keys(PLACEMENT_LABELS) as BannerPlacement[]).map(
            (key) => ({ value: key, label: PLACEMENT_LABELS[key] }),
          )}
        />
      </Form.Item>
      <SectionHeader title="محتوى البنر" />
      <Card
        size="small"
        data-testid="banner-content-ar"
        style={{ marginBottom: 24 }}
      >
        <Form.Item name="titleAr" label="العنوان" rules={textRules('title')}>
          <Input lang="ar" dir="rtl" placeholder="موسم جديد من عالم الأنمي" />
        </Form.Item>
        <Form.Item
          name="subtitleAr"
          label="السطر الثاني"
          rules={textRules('subtitle')}
          style={{ marginBottom: 0 }}
        >
          <Input lang="ar" dir="rtl" placeholder="تشكيلة جديدة" />
        </Form.Item>
      </Card>
      <Form.Item
        name="destinationType"
        label="نوع الوجهة"
        rules={[{ required: true, message: 'اختر نوع الوجهة' }]}
      >
        <Select
          options={(
            Object.keys(DESTINATION_LABELS) as BannerDestinationType[]
          ).map((key) => ({ value: key, label: DESTINATION_LABELS[key] }))}
          placeholder="ماذا يفتح البنر عند الضغط عليه؟"
        />
      </Form.Item>
      {destinationType !== 'none' && (
        <Form.Item
          name="destinationValue"
          label="الوجهة"
          rules={[{ required: true, message: 'اختر الوجهة' }]}
        >
          <Select
            options={destinationOptions}
            showSearch
            optionFilterProp="label"
            loading={destinationDataLoading}
            placeholder={
              destinationOptions.length === 0
                ? 'لا توجد عناصر متاحة لهذه الوجهة'
                : 'اختر…'
            }
          />
        </Form.Item>
      )}
      <Form.Item name="sortOrder" label="الترتيب">
        <InputNumber min={0} max={1000} style={{ width: '100%' }} precision={0} />
      </Form.Item>
      <Space>
        <Button type="primary" htmlType="submit" loading={submitting}>
          حفظ
        </Button>
        <Button onClick={onCancel} disabled={submitting} type="text">
          إلغاء
        </Button>
      </Space>
    </Form>
  )
}