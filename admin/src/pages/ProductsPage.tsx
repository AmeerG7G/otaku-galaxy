import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  App,
  Button,
  Card,
  Flex,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd'
import {
  AppstoreAddOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  StarFilled,
} from '@ant-design/icons'
import { deleteProduct, listProducts, listProductScheduleAlerts } from '../api/productsApi'
import { formatStoreInstant, LIFECYCLE_COLOR, LIFECYCLE_LABEL } from '../utils/productSchedule'
import { listAdminCategories } from '../api/categoriesApi'
import { ApiError } from '../api/client'
import type { Product, VariantKind } from '../types/products'
import EmptyState from '../components/EmptyState'
import { ProductLink } from '../components/ui/ProductLink'
import { SearchField } from '../components/ui/SearchField'
import { PageHeader } from '../components/ui/PageHeader'
import { useTableState } from '../hooks/useTableState'
import ProductPriceText from '../components/ProductPriceText'
import { productCover } from '../utils/gallery'
import { thumbReference } from '../utils/media'

const PAGE_LIMIT = 12

/** وسم عدد الخيارات في عمود المخزون — باسم نوعها (090). */
const VARIANT_COUNT_NOUN: Record<VariantKind, string> = { color: 'لون', design: 'تصميم', size: 'مقاس' }

/** مهلة سكون الكتابة قبل إرسال البحث — نفس إيقاع صفحة العملاء. */
const SEARCH_DEBOUNCE_MS = 350

export default function ProductsPage() {
  const navigate = useNavigate()
  const { message, modal } = App.useApp()
  const queryClient = useQueryClient()
  const { page, setPage, value, setSearchParams } = useTableState()

  // الترشيح يأتي من الرابط، فيبقى المسار «قسم ← قسم فرعي ← منتجاته» قابلاً
  // للمشاركة والرجوع إليه بزرّ المتصفح.
  const categoryId = value('categoryId')
  const subcategoryId = value('subcategoryId')

  // البحث بالاسم: يُكتب محلياً، ويُدفع إلى الرابط (`q`) بعد سكون الكتابة،
  // ويعود بالقائمة إلى صفحتها الأولى — البقاء على الصفحة الخامسة بعد تضييق
  // النتائج يعرض جدولاً فارغاً بلا سبب ظاهر. البحث نفسه على الخادم.
  //
  // [CRITICAL] الرابط مصدرُ الحقيقة للبحث المُثبَت. `q` قد يتغيّر من خارج
  // الحقل — رجوع/تقدّم المتصفّح، رابط قسم، «عرض كل المنتجات» — وكان الحقل
  // يحتفظ بقيمته ثم تدفعها مهلةُ السكون إلى الرابط من جديد، فيعود بحثٌ قديم
  // يطمس ما اختاره المسؤول للتوّ. `lastPushed` يميّز صدى دفعتنا (يُتجاهَل،
  // فلا تُقاطَع الكتابة) عن تغيّرٍ خارجي (يُنسخ إلى الحقل).
  const search = value('q') ?? ''
  const [searchInput, setSearchInput] = useState(search)
  const lastPushed = useRef(search)

  useEffect(() => {
    if (search === lastPushed.current) return
    lastPushed.current = search
    setSearchInput(search)
  }, [search])

  useEffect(() => {
    const next = searchInput.trim()
    if (next === search) return
    const timer = setTimeout(() => {
      lastPushed.current = next
      // الصيغة الوظيفية تقرأ أحدث معاملات الرابط لحظةَ الدفع لا لحظةَ
      // الجدولة — فلا تُلتقط نسخةٌ قديمة ولا حاجة لإدراجها في الاعتماديات.
      setSearchParams((current) => {
        const nextParams = new URLSearchParams(current)
        if (next === '') nextParams.delete('q')
        else nextParams.set('q', next)
        nextParams.set('page', '1')
        return nextParams
      })
    }, SEARCH_DEBOUNCE_MS)
    // تغيّرُ `search` من الخارج أثناء السكون يُلغي المؤقّت هنا، ويُعيد
    // الأثرُ الأول ضبطَ الحقل — فلا تصل الدفعة العالقة إلى الرابط أبداً.
    return () => clearTimeout(timer)
  }, [searchInput, search, setSearchParams])

  // تنبيهات الجدولة (100): موعد بيعٍ حلّ وتعذّر فتحه، أو عطل معالجة.
  const scheduleAlerts = useQuery({ queryKey: ['product-schedule-alerts'], queryFn: listProductScheduleAlerts })
  const productsQuery = useQuery({
    queryKey: ['products', { page, categoryId, subcategoryId, q: search }],
    queryFn: () =>
      listProducts({
        page,
        limit: PAGE_LIMIT,
        ...(search ? { q: search } : {}),
        ...(categoryId ? { categoryId } : {}),
        ...(subcategoryId ? { subcategoryId } : {}),
      }),
  })

  const categoriesQuery = useQuery({
    queryKey: ['admin-categories'],
    queryFn: listAdminCategories,
  })

  const categoryNames = new Map(
    (categoriesQuery.data?.items ?? []).map((category) => [category.id, category.name]),
  )
  const subcategoryNames = new Map(
    (categoriesQuery.data?.items ?? []).flatMap((category) =>
      category.subcategories.map((subcategory) => [subcategory.id, subcategory.name] as const),
    ),
  )

  /** وصف الترشيح الجاري — يظهر في العنوان بدل جدول يبدو ناقصاً بلا سبب. */
  const activeScope = subcategoryId
    ? subcategoryNames.get(subcategoryId)
    : categoryId
      ? categoryNames.get(categoryId)
      : undefined

  const scopeSearch = new URLSearchParams({
    ...(categoryId ? { categoryId } : {}),
    ...(subcategoryId ? { subcategoryId } : {}),
  }).toString()

  const deactivateMutation = useMutation({
    mutationFn: (product: Product) => deleteProduct(product.id),
    onSuccess: (messageText) => {
      message.success(messageText)
      queryClient.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (error) => {
      message.error(error instanceof ApiError ? error.message : 'حدث خطأ غير متوقع')
    },
  })

  function confirmDeactivate(product: Product) {
    modal.confirm({
      title: 'هل أنت متأكد من تعطيل المنتج؟',
      content: `«${product.nameAr}» — لن يظهر المنتج للزبائن، ولن يتم حذفه من قاعدة البيانات.`,
      okText: 'تعطيل المنتج',
      okButtonProps: { danger: true },
      cancelText: 'إلغاء',
      onOk: () => deactivateMutation.mutateAsync(product),
    })
  }

  const columns = [
    {
      title: 'المنتج',
      key: 'name',
      // الصورة والاسم رابطٌ إلى صفحة المنتج (STEP 64 §3) — الاسم العربي الصريح.
      render: (_: unknown, product: Product) => (
        <ProductLink
          productId={product.id}
          image={thumbReference(productCover(product.images, product.variants), product.imageVariants)}
          imageSize={52}
          name={<span lang="ar">{product.nameAr}</span>}
        />
      ),
    },
    {
      title: 'القسم',
      key: 'category',
      render: (_: unknown, product: Product) =>
        categoryNames.get(product.categoryId) ?? '—',
    },
    {
      title: 'القسم الفرعي',
      key: 'subcategory',
      render: (_: unknown, product: Product) =>
        product.subcategoryId ? subcategoryNames.get(product.subcategoryId) ?? '—' : '—',
    },
    {
      title: 'السعر',
      dataIndex: 'price',
      key: 'price',
      render: (value: number | null, product: Product) => (
        <ProductPriceText price={value} pairPrice={product.pairPrice} campaign={product.campaign} />
      ),
    },
    {
      title: 'المخزون',
      dataIndex: 'stock',
      key: 'stock',
      render: (value: number, product: Product) => (
        <Space size={4} wrap>
          {value === 0 ? (
            <Tag color="red">نفدت الكمية</Tag>
          ) : (
            <Tag color="green">متوفر ({value})</Tag>
          )}
          {/* المنتج الملوَّن: المخزون مجموع ألوانه النشطة (STEP 74). */}
          {(product.variants?.length ?? 0) > 0 && (
            <Tag color="purple">{`${product.variants!.length} ${VARIANT_COUNT_NOUN[product.variantKind ?? 'color']}`}</Tag>
          )}
        </Space>
      ),
    },
    {
      title: 'التقييم',
      key: 'rating',
      render: (_: unknown, product: Product) => (
        <Space size={4}>
          <StarFilled style={{ color: '#faad14' }} />
          <span>{product.rating !== null ? product.rating.toFixed(1) : '—'}</span>
          <Typography.Text type="secondary">
            ({product.reviewCount})
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: 'الحالة',
      dataIndex: 'isActive',
      key: 'isActive',
      // المرحلة (100) من الخادم؛ خادمٌ أقدم بلا مرحلة: نشط/غير نشط كما كان.
      render: (value: boolean, product: Product) => {
        if (!product.lifecycle) {
          return value ? <Tag color="green">نشط</Tag> : <Tag color="default">غير نشط</Tag>
        }
        const when =
          product.lifecycle === 'scheduled' && product.publishAt
            ? product.publishAt
            : product.lifecycle === 'coming_soon' && product.availableForSaleAt
              ? product.availableForSaleAt
              : null
        return (
          <Space direction="vertical" size={2}>
            <Tag color={LIFECYCLE_COLOR[product.lifecycle]}>{LIFECYCLE_LABEL[product.lifecycle]}</Tag>
            {when && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }} dir="ltr">
                {formatStoreInstant(when)}
              </Typography.Text>
            )}
          </Space>
        )
      },
    },
    {
      title: 'العرض',
      dataIndex: 'isOffer',
      key: 'isOffer',
      render: (value: boolean) => (value ? <Tag color="magenta">نعم</Tag> : 'لا'),
    },
    {
      title: 'المختار',
      dataIndex: 'isSelected',
      key: 'isSelected',
      render: (value: boolean) => (value ? <Tag color="geekblue">نعم</Tag> : 'لا'),
    },
    {
      title: 'الإجراءات',
      key: 'actions',
      width: 170,
      render: (_: unknown, product: Product) => (
        <Space size={4}>
          <Button
            size="small"
            icon={<EditOutlined />}
            onClick={() => navigate(`/products/${product.id}/edit`)}
          >
            تعديل
          </Button>
          {product.isActive ? (
            <Button
              size="small"
              danger
              loading={deactivateMutation.isPending && deactivateMutation.variables?.id === product.id}
              onClick={() => confirmDeactivate(product)}
            >
              تعطيل
            </Button>
          ) : (
            <Link to={`/products/${product.id}/edit`}>
              <Button size="small">تفعيل</Button>
            </Link>
          )}
        </Space>
      ),
    },
  ]

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <PageHeader
        title="المنتجات"
        description={
          activeScope
            ? `منتجات «${activeScope}»`
            : 'إدارة منتجات المتجر: إضافة، تعديل، تعطيل، والعروض والمختارات.'
        }
        extra={
          <Space wrap>
            {activeScope && (
              <Button onClick={() => setSearchParams({})}>عرض كل المنتجات</Button>
            )}
            <Button
              icon={<ReloadOutlined />}
              loading={productsQuery.isFetching}
              onClick={() => productsQuery.refetch()}
            >
              تحديث
            </Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              // الترشيح الحالي يُمرَّر إلى نموذج الإضافة، فيبدأ المنتج الجديد
              // في القسم الذي كان المسؤول يتصفّحه بدل أن يعيد اختياره.
              onClick={() =>
                navigate({
                  pathname: '/products/new',
                  search: scopeSearch,
                })
              }
            >
              إضافة منتج
            </Button>
            <Button
              icon={<AppstoreAddOutlined />}
              // منتجاتٌ مستقلة، صورةٌ لكلٍّ (STEP 100) — القسم المتصفَّح يُمرَّر كما في «إضافة منتج».
              onClick={() => navigate({ pathname: '/products/bulk-new', search: scopeSearch })}
              data-testid="products-bulk-new"
            >
              إضافة منتجات بالجملة
            </Button>
          </Space>
        }
      />

      {Array.isArray(scheduleAlerts.data) && scheduleAlerts.data.length > 0 && (
        <Alert
          type="warning"
          showIcon
          data-testid="schedule-alerts"
          message={`مواعيد بيعٍ تعذّر تنفيذها (${scheduleAlerts.data!.length})`}
          description={
            <Space direction="vertical" size={2}>
              {scheduleAlerts.data!.map((alert) => (
                <Link key={alert.id} to={`/products/${alert.productId}/edit`}>
                  «{alert.productName}» — {formatStoreInstant(alert.scheduledFor)}:{' '}
                  {alert.status === 'failed' ? `عطل في المعالجة (${alert.error ?? ''})` : alert.reasonTexts.join('، ')}
                </Link>
              ))}
            </Space>
          }
        />
      )}

      <Card>
        {/*
          [STEP 64 §4] كان `Space wrap` يلفّ كل عنصر في صندوقه فلا يتشاركان
          خطّ الوسط، والحقل بعرض 360 ثابت. الآن صفّ أدوات واحد: حقل البحث
          الموحّد يتمدّد (سطرٌ كامل على الهاتف)، والمربّع بارتفاع عناصر التحكّم
          نفسه ومحاذىً إلى وسطها.
        */}
        <Flex wrap gap={12} align="center" style={{ marginBottom: 16 }}>
          <SearchField
            placeholder="ابحث باسم المنتج"
            aria-label="بحث المنتجات بالاسم"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </Flex>
        {productsQuery.isError ? (
          <Alert
            type="error"
            showIcon
            message="تعذر تحميل المنتجات"
            description={productsQuery.error.message}
            action={
              <Button size="small" onClick={() => productsQuery.refetch()}>
                إعادة المحاولة
              </Button>
            }
          />
        ) : (
          <Table
            rowKey="id"
            columns={columns}
            dataSource={productsQuery.data?.items ?? []}
            loading={productsQuery.isPending || productsQuery.isFetching}
            scroll={{ x: 1300 }}
            locale={{
              emptyText: (
                search ? (
                  <EmptyState description={`لا منتج يطابق «${search}»`} />
                ) : (
                  <EmptyState
                    description="لا توجد منتجات حالياً"
                    actionLabel="إضافة أول منتج"
                    onAction={() => navigate('/products/new')}
                  />
                )
              ),
            }}
            pagination={{
              current: page,
              pageSize: PAGE_LIMIT,
              total: productsQuery.data?.total ?? 0,
              showSizeChanger: false,
              showTotal: (total) => `إجمالي المنتجات: ${total}`,
              onChange: (nextPage) => setPage(nextPage),
            }}
          />
        )}
      </Card>
    </Space>
  )
}