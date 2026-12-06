import { notificationPrefsRepo } from '../repositories/notificationPrefsRepo.js';
import { pushOutboxRepo } from '../repositories/pushOutboxRepo.js';
import { pushReadiness } from './notificationsService.js';
import type pg from 'pg';
import { db, withTransaction } from '../database/pool.js';
import {
  categoryRepo,
  productRepo,
  subcategoryRepo,
  withBasePricing,
  type ProductVariant,
} from '../repositories/catalogRepo.js';
import { notificationRepo } from '../repositories/notificationsRepo.js';
import { orderRepo } from '../repositories/orderRepo.js';
import { pointsRepo } from '../repositories/pointsRepo.js';
import { bannerRepo, governorateRepo } from '../repositories/storefrontRepo.js';
import {
  userRepo,
  type BirthdayFilter,
  type CustomerSort,
} from '../repositories/userRepo.js';
import { config } from '../config/index.js';
import type { NotificationType, OrderStatus } from '../types/index.js';
import type { Gender } from '../types/index.js';
import { isValidDayForMonth } from './birthdayService.js';
import { AppError, Errors } from '../utils/errors.js';
import { SALE_BLOCKER_TEXTS } from '../domain/adminEventTexts.js';
import { processProductSchedules } from '../jobs/productScheduleJob.js';
import type { ProductNames } from '../utils/locale.js';
import { orderService } from './orderService.js';
import { restockService } from './restockService.js';
import {
  layoutViolation,
  type BannerLayout,
  type BannerLayoutPlacement,
} from '../utils/bannerLayout.js';
import { renumberPlacement, type AssignedOrder, type PlacementRow } from '../utils/bannerOrder.js';
import { franchiseRepo } from '../repositories/franchisesRepo.js';
import { adminAuditRepo } from '../repositories/adminAuditRepo.js';
import { analyticsPeriodsRepo } from '../repositories/analyticsPeriodsRepo.js';
import bcrypt from 'bcryptjs';
import { assertAcceptablePassword } from '../domain/passwordPolicy.js';
import {
  accountRequestRepo,
  type AccountRequestKind,
  type AccountRequestRow,
  type AccountRequestStatus,
} from '../repositories/accountRequestRepo.js';
import { placeOnLadder } from '../domain/galaxyPoints.js';

/** إدارة المتجر للمشرف (لوحة تحكم React مستقبلية). */
/**
 * قيود قاعدة البيانات على المنتج (السعر السابق أعلى من الحالي مثلاً) يجب
 * أن تصل للمسؤول كرسالة واضحة لا كـ500 مجهول.
 */
function mapProductConstraintError(error: unknown): never {
  const code = (error as { code?: string }).code;
  const constraint = (error as { constraint?: string }).constraint;
  if (code === '23514' && constraint === 'products_previous_price_higher') {
    throw Errors.badRequest(
      'السعر قبل الخصم يجب أن يكون أعلى من السعر الحالي',
      'INVALID_PREVIOUS_PRICE',
    );
  }
  if (code === '23514' && constraint === 'products_previous_price_needs_price') {
    throw Errors.badRequest(
      'لا «سعر قبل الخصم» لمنتجٍ لم يُعلن سعره بعد',
      'INVALID_PREVIOUS_PRICE',
    );
  }
  if (code === '23514' && constraint === 'products_pair_price_offer') {
    throw Errors.badRequest(
      'سعر القطعتين يجب ألا يقل عن سعر القطعة وأن يكون أقل من ضعفه — ولا عرض لمنتجٍ لم يُعلن سعره',
      'INVALID_PAIR_PRICE',
    );
  }
  if (code === '23514') {
    throw Errors.badRequest('قيمة غير صالحة لأحد حقول المنتج', 'INVALID_PRODUCT_FIELD');
  }
  if (code === '23503') {
    throw Errors.badRequest('قسم أو أنمي غير موجود', 'RELATED_NOT_FOUND');
  }
  throw error;
}

/**
 * مجموعة البنرات النشطة لموضعٍ ما، مقفولة (FOR UPDATE) كي تتسلسل تعديلات
 * الموضع المتزامنة. تُستقى بعد التحديث فيضمّ البنرُ بنفسه حتى عند تنقّله
 * من موضعه أو تفعيله للتو.
 */
async function bannerPlacementGroup(
  tx: pg.PoolClient,
  placement: string,
): Promise<PlacementRow[]> {
  const { rows } = await tx.query<{ id: string; sort_order: number; created_at: Date }>(
    `SELECT id, sort_order, created_at FROM banners
      WHERE placement = $1 AND is_active = TRUE
      ORDER BY sort_order, created_at
      FOR UPDATE`,
    [placement],
  );
  return rows.map((row) => ({
    id: row.id,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  }));
}

/**
 * تطبيق أوامر الترقيم على دفعة واحدة — على مرحلتين.
 *
 * جلستنا الأولى صفاً صفاً ثم دفعةٌ واحدة، كلاهما اصطدم بالفهرس الفريد
 * الجزئي (هجرة ٠٣٥): بوستغرِس يفحص الفائدة بعد كل صفٍّ داخل الجملة نفسها،
 * فتبادل ترتيبين يعني لحظةً يصطفّ فيها اثنان على نفس الترتيب. الحل مرحلتان:
 * (١) إزاحة الجميع بمقدار ثابت كبير — إزاحة متزاحة تحفظ التمييز فلا تصادم؛
 * (٢) تثبيت القيم النهائية الصغيرة على ساحة بلا عشّاقٍ سابقين.
 */
async function applyBannerOrders(tx: pg.PoolClient, assignments: AssignedOrder[]) {
  if (assignments.length === 0) return;
  const clauses = assignments
    .map((_, index) => `($${index * 2 + 1}::uuid, $${index * 2 + 2}::int)`)
    .join(', ');
  const params: unknown[] = [];
  for (const assignment of assignments) {
    params.push(assignment.id, assignment.sortOrder);
  }
  const values = `FROM (VALUES ${clauses}) AS v(id, sort_order) WHERE b.id = v.id`;
  const offsetParam = params.length + 1;
  await tx.query(
    `UPDATE banners b SET sort_order = b.sort_order + $${offsetParam} ${values}`,
    [...params, assignments.length + 1_000_000],
  );
  await tx.query(`UPDATE banners b SET sort_order = v.sort_order ${values}`, params);
}

/**
 * القسم الفرعي للمنتج يجب أن يتبع قسمَ المنتج نفسه.
 *
 * [CRITICAL] لا قيدٌ في القاعدة يربط `products.subcategory_id` بـ
 * `products.category_id` (المفتاحان الأجنبيان مستقلّان)، فكان الإنشاء
 * والتعديل يقبلان منتجاً قسمُه «ملابس» وقسمُه الفرعي من «حقائب» ويحفظانه —
 * فيظهر تحت شريحة قسمٍ ليس قسمه، ولا تراه لوحةُ التحكم لأن نموذجها يحصر
 * الاختيار في فرعيّات القسم المختار. الفحص هنا عند الحدّ، وبالقيم
 * **الفعلية** بعد التعديل: نقلُ القسم وحده مع فرعيٍّ قديم لا يتبعه تناقضٌ
 * كذلك ويُرفض، فينقل المسؤول الاثنين معاً أو يفرّغ الفرعي صراحةً.
 */
async function assertSubcategoryBelongs(
  tx: pg.PoolClient,
  categoryId: string,
  subcategoryId: string | null,
): Promise<void> {
  if (subcategoryId === null) return;
  const subcategory = await subcategoryRepo.findById(tx, subcategoryId);
  if (!subcategory || subcategory.categoryId !== categoryId) {
    throw Errors.badRequest('القسم الفرعي لا يتبع هذا القسم', 'SUBCATEGORY_MISMATCH');
  }
}

/** خيارٌ كما يصل من المدقّق — عربيٌّ وحده (`validators/admin.ts`). */
interface ProductOptionInput {
  name: string;
  values: string[];
}

async function insertProductOptions(
  tx: pg.PoolClient,
  productId: string,
  options: readonly ProductOptionInput[],
) {
  for (const option of options) {
    await tx.query(
      // `clock_timestamp()` لا `now()`: كل الخيارات تُدرج في معاملةٍ واحدة،
      // و`now()` يعطيها اللحظة نفسها فيضيع ترتيب إدخال المسؤول.
      `INSERT INTO product_options (product_id, name, values, created_at)
       VALUES ($1, $2, $3, clock_timestamp())`,
      [productId, option.name, option.values],
    );
  }
}

/**
 * يستبدل خيارات المنتج — مع إبقاء ترجمتها الكردية **الخاملة** كما هي.
 *
 * [CRITICAL] المحتوى الكردي متقاعد (2026-11-23): لا يُعرض ولا يُكتب، لكن
 * بياناته تبقى في القاعدة بلا مساس فيُعاد التقاعد دون نسخةٍ احتياطية. الحفظ
 * يحذف الخيارات ويُدرجها، فالنقل يقع **داخل القاعدة** في الجملة نفسها: خيارٌ
 * بالاسم والقيم نفسها حرفياً يأخذ `name_ckb`/`values_ckb` المحذوفين. خيارٌ
 * تغيّرت قيمه لا تُنقل له ترجمةٌ لم تعد تطابقه (ولا تُختلق).
 */
async function replaceProductOptions(
  tx: pg.PoolClient,
  productId: string,
  options: readonly ProductOptionInput[],
) {
  await tx.query(
    `CREATE TEMP TABLE IF NOT EXISTS og_dormant_option_ckb
       (name TEXT, values TEXT[], name_ckb TEXT, values_ckb TEXT[]) ON COMMIT DROP`,
  );
  await tx.query('TRUNCATE og_dormant_option_ckb');
  await tx.query(
    `WITH removed AS (
       DELETE FROM product_options WHERE product_id = $1
       RETURNING name, values, name_ckb, values_ckb
     )
     INSERT INTO og_dormant_option_ckb SELECT * FROM removed
      WHERE name_ckb IS NOT NULL OR cardinality(values_ckb) > 0`,
    [productId],
  );
  await insertProductOptions(tx, productId, options);
  await tx.query(
    `UPDATE product_options po
        SET name_ckb = d.name_ckb, values_ckb = d.values_ckb
       FROM (SELECT DISTINCT ON (name, values) * FROM og_dormant_option_ckb) d
      WHERE po.product_id = $1 AND po.name = d.name AND po.values = d.values`,
    [productId],
  );
}

/** لونٌ/تصميمٌ كما تكتبه اللوحة (087) — `validators/admin.ts` `variantInput`. */
interface ProductVariantInput {
  id?: string;
  colorName: string;
  colorHex?: string | null;
  imageUrl: string;
  stock: number;
  expectedStock?: number;
  isActive?: boolean;
  /**
   * سعرٌ خاص (096): رقمٌ = سعر هذا التصميم، `null` = يرث سعر المنتج، والغائب
   * = لا يُمسّ (للقائم؛ والجديد يرث).
   */
  price?: number | null;
}

/** حالات الطلب التي لم تُحسم بعد — طلبٌ فيها قد يُقبل أو يُرفض فيمسّ المخزون. */
const OPEN_ORDER_STATUSES = ['PENDING_ADMIN_CONFIRMATION', 'CONFIRMED', 'PREPARING', 'OUT_FOR_DELIVERY'];

const variantNameKey = (name: string) => name.trim().toLowerCase();

/**
 * يكتب ألوان المنتج (087) — داخل معاملة المسؤول وبعد قفل صفّ المنتج.
 *
 * `variants` القائمةُ الكاملة بترتيبها. لونٌ قائم يُحدَّث بمعرّفه، والجديد
 * يُدرج، والغائب يُحذف إن لم يرد في أي طلب وإلا يُوقف — لقطات الطلبات لا تحتاجه،
 * لكن إرجاع مخزون طلبٍ مقبولٍ يُرفض يحتاج لونه حيّاً.
 *
 * [CRITICAL] كل رفضٍ هنا يسبق أي كتابة على الألوان، فلا يُحفظ لونٌ دون آخر.
 */
async function writeProductVariants(
  tx: pg.PoolClient,
  productId: string,
  existing: readonly ProductVariant[],
  variants: readonly ProductVariantInput[],
) {
  const byId = new Map(existing.map((variant) => [variant.id, variant]));
  for (const variant of variants) {
    if (variant.id === undefined) continue;
    const current = byId.get(variant.id);
    if (!current) throw Errors.badRequest('اللون المختار غير موجود لهذا المنتج', 'INVALID_VARIANT');
    // [CRITICAL] مقارنةٌ ثم كتابة لكل لون — القاعدة نفسها لمخزون المنتج
    // (`STOCK_CHANGED`): قبولٌ نزّل اللون بين فتح الصفحة وحفظها لا يُمحى.
    if (variant.expectedStock !== undefined && variant.expectedStock !== current.stock) {
      throw Errors.conflict(
        `مخزون لون «${current.colorNameAr}» تغيّر منذ فتح الصفحة (الحالي: ${current.stock}) — راجع القيمة ثم احفظ`,
        'STOCK_CHANGED',
      );
    }
  }
  const kept = new Set(variants.flatMap((variant) => (variant.id ? [variant.id] : [])));
  if (kept.size !== variants.filter((variant) => variant.id).length) {
    throw Errors.badRequest('اللون نفسه مكرَّر في القائمة', 'INVALID_VARIANT');
  }
  const omitted = existing.filter((variant) => !kept.has(variant.id));
  const { rows: referenced } = await tx.query<{ variant_id: string }>(
    'SELECT DISTINCT variant_id FROM order_items WHERE variant_id = ANY($1::uuid[])',
    [omitted.map((variant) => variant.id)],
  );
  const sold = new Set(referenced.map((row) => row.variant_id));
  // لونان باسمٍ واحد لا يُفرَّق بينهما — والموقوف الباقي لطلباته يحجز اسمه.
  const names = [
    ...variants.map((variant) => variant.colorName),
    ...omitted.filter((variant) => sold.has(variant.id)).map((variant) => variant.colorNameAr),
  ].map(variantNameKey);
  if (new Set(names).size !== names.length) {
    throw Errors.badRequest(
      'لونان بالاسم نفسه في المنتج — اللون الموقوف يُعاد تفعيله بدل إضافته من جديد',
      'DUPLICATE_VARIANT_COLOR',
    );
  }

  for (const variant of omitted) {
    if (sold.has(variant.id)) {
      await tx.query('UPDATE product_variants SET is_active = FALSE WHERE id = $1 AND is_active', [variant.id]);
    } else {
      await tx.query('DELETE FROM product_variants WHERE id = $1', [variant.id]);
    }
  }
  // [CRITICAL] إعادة التسمية على مرحلتين: الفهرس الفريد على الاسم يُفحص لكل جملة،
  // فتبديل «أحمر»/«أزرق» — أو تسمية «أحمر» «أحمر غامق» وإضافة «أحمر» جديد — كان
  // يصطدم بصفٍّ لم يُعَد تسميته بعد، والقائمة النهائية سليمة (فُحصت أعلاه). كل لونٍ
  // يتغيّر اسمه يأخذ معرّفه اسماً مؤقتاً (٣٦ حرفاً لا يشبه اسماً حقيقياً) أولاً.
  const renamed = variants.flatMap((variant) => {
    const current = variant.id ? byId.get(variant.id) : undefined;
    return current && variantNameKey(current.colorNameAr) !== variantNameKey(variant.colorName) ? [current.id] : [];
  });
  if (renamed.length > 0) {
    await tx.query('UPDATE product_variants SET color_name = id::text WHERE id = ANY($1::uuid[])', [renamed]);
  }
  for (const [index, variant] of variants.entries()) {
    const values = [
      variant.colorName,
      variant.colorHex ?? null,
      variant.imageUrl,
      variant.stock,
      variant.isActive ?? true,
      index,
      variant.price ?? null,
    ];
    if (variant.id) {
      // [CRITICAL] الحقل الغائب في الطلب (`colorHex`/`isActive`/`price`) يبقى
      // كما حُفظ؛ `null` الصريح يمسحه — قاعدة الحقل الغائب في هذه الصفحة.
      // `color_name_ckb` (متقاعد) لا يُمسّ.
      await tx.query(
        `UPDATE product_variants
            SET color_name = $2,
                color_hex = CASE WHEN $9::boolean THEN $3 ELSE color_hex END,
                image_url = $4, stock = $5,
                is_active = CASE WHEN $10::boolean THEN $6 ELSE is_active END,
                sort_order = $7,
                price = CASE WHEN $11::boolean THEN $8::numeric ELSE price END
          WHERE id = $1 AND product_id = $12`,
        [
          variant.id,
          ...values,
          variant.colorHex !== undefined,
          variant.isActive !== undefined,
          variant.price !== undefined,
          productId,
        ],
      );
    } else {
      await tx.query(
        `INSERT INTO product_variants
           (product_id, color_name, color_hex, image_url, stock, is_active, sort_order, price)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [productId, ...values],
      );
    }
  }
}

/**
 * [CRITICAL] سعرٌ خاص لتصميمٍ في منتجٍ بلا سعرٍ معلن (084) لا معنى له: المنتج
 * «قريباً» كله. يُرفض بدل أن يُحفظ سعرٌ لا يُعرض — بعد كتابة التصاميم وقبل
 * الالتزام، فالمعاملة كلها تتراجع.
 */
async function assertVariantPricesHaveBase(tx: pg.PoolClient, productId: string) {
  const { rows } = await tx.query(
    `SELECT 1 FROM products p
      WHERE p.id = $1 AND p.price IS NULL
        AND EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.price IS NOT NULL)`,
    [productId],
  );
  if (rows.length > 0) {
    throw Errors.badRequest(
      'حدّد سعر المنتج أولاً — السعر الخاص للتصميم لا يُحفظ لمنتجٍ بلا سعر',
      'VARIANT_PRICE_WITHOUT_BASE',
    );
  }
}


/**
 * القائمة المرسلة = المجموعة الحالية بالضبط. معرّفٌ غريب ← 400 (لا ينتمي)،
 * ومعرّفٌ ناقص ← 409: أُضيف عنصرٌ بعد تحميل الصفحة، فالترتيب مبنيٌّ على قائمةٍ قديمة.
 */
function assertExactOrder(current: string[], submitted: string[], foreignMessage: string) {
  const known = new Set(current);
  if (submitted.some((id) => !known.has(id))) {
    throw Errors.badRequest(foreignMessage, 'ORDER_FOREIGN_ID');
  }
  if (submitted.length !== known.size) {
    throw Errors.conflict('تغيّرت القائمة منذ فتحها — حدّث الصفحة ثم أعد الترتيب', 'ORDER_STALE');
  }
}

/** موضع كل معرّف في القائمة (١، ٢، …) — جملةٌ واحدة، فلا ترتيبٌ نصف محفوظ. */
async function applySortOrder(tx: pg.PoolClient, table: 'categories' | 'subcategories', ids: string[]) {
  await tx.query(
    `UPDATE ${table} t SET sort_order = v.position
       FROM unnest($1::uuid[]) WITH ORDINALITY AS v(id, position)
      WHERE t.id = v.id AND t.sort_order IS DISTINCT FROM v.position::int`,
    [ids],
  );
}

/**
 * مُدخل إنشاء منتجٍ واحد — المسار الفردي (`POST /products`) والجملة
 * (`POST /products/bulk`، STEP 100) يمرّان بالحقول نفسها والقيود نفسها.
 */
export interface ProductCreateInput {
  /** المحتوى عربيٌّ وحده (2026-11-23). */
  nameAr: string;
  descriptionAr: string;
  /** `null` = «السعر يُعلن قريباً» (084). */
  price: number | null;
  /** سعر قطعتين (085)؛ الغائب/`null` = لا عرض. */
  pairPrice?: number | null;
  variantKind?: 'color' | 'design' | 'size';
  categoryId: string;
  subcategoryId?: string | null;
  /** لمنتجٍ بلا ألوان؛ مع ألوانٍ يُرفض (`STOCK_PER_VARIANT`). */
  stock?: number;
  images: string[];
  options: ProductOptionInput[];
  /** ألوان المنتج (087) — لكلٍّ صورته ومخزونه. */
  variants?: ProductVariantInput[];
  isOffer?: boolean;
  isSelected?: boolean;
  previousPrice?: number | null;
  hasDeliveryPromo?: boolean;
  deliveryPromoAmount?: number;
  franchiseIds?: string[];
  restockAt?: string | null;
  /** الجدولة (100): `false` = مسودّة مخفية؛ المواعيد بإزاحتها، الغائب = فوراً. */
  isActive?: boolean;
  publishAt?: string | null;
  availableForSaleAt?: string | null;
}

/**
 * يُنشئ منتجاً واحداً **داخل معاملة المستدعي** ويعيده بسعره الأساسي.
 *
 * استُخرج من `createProduct` بلا تغيير سلوك (STEP 100): الإنشاء الفردي يلفّه
 * بمعاملته، والجملة تستدعيه لكل بند في معاملةٍ واحدة فلا تُلتزم دفعةٌ ناقصة.
 */
export async function insertProduct(tx: pg.PoolClient, input: ProductCreateInput) {
  const variants = input.variants ?? [];
  // [CRITICAL] منتجٌ بألوان مخزونه مجموع ألوانه (زناد 087): مخزونٌ للمنتج معها
  // كان سيُكتب ثم يُمحى بصمت. يُرفض ويُسمّى السبب.
  if (variants.length > 0 && input.stock !== undefined) {
    throw Errors.badRequest('المخزون يُحدَّد لكل لون في منتجٍ بألوان', 'STOCK_PER_VARIANT');
  }
  await assertSubcategoryBelongs(tx, input.categoryId, input.subcategoryId ?? null);
  const { rows } = await tx.query(
    `INSERT INTO products (
       name, description, price, category_id, subcategory_id, stock,
       is_offer, is_selected, previous_price, has_delivery_promo,
       delivery_promo_amount, restock_at, pair_price,
       variant_kind, is_active, publish_at, available_for_sale_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
     RETURNING *`,
    [
      // `name`/`description` هما العمودان العربيان (046، موثَّقان في 066).
      input.nameAr,
      input.descriptionAr,
      input.price,
      input.categoryId,
      input.subcategoryId ?? null,
      input.stock ?? 0,
      input.isOffer ?? false,
      input.isSelected ?? false,
      input.previousPrice ?? null,
      input.hasDeliveryPromo ?? false,
      // القيد في القاعدة يرفض «مفعَّل بمبلغ صفر»، فنُصفّر المبلغ متى
      // كان الترويج مطفأً بدل تمرير قيمة متناقضة.
      input.hasDeliveryPromo ? (input.deliveryPromoAmount ?? 0) : 0,
      input.restockAt ?? null,
      input.pairPrice ?? null,
      input.variantKind ?? 'color',
      input.isActive ?? true,
      input.publishAt ?? null,
      input.availableForSaleAt ?? null,
    ],
  );
  const product = rows[0]!;
  if (input.franchiseIds !== undefined) {
    await franchiseRepo.setProductFranchises(tx, product.id, input.franchiseIds);
  }
  for (const [index, url] of input.images.entries()) {
    await tx.query(
      'INSERT INTO product_images (product_id, url, sort_order) VALUES ($1, $2, $3)',
      [product.id, url, index],
    );
  }
  await insertProductOptions(tx, product.id, input.options);
  if (variants.length > 0) {
    await writeProductVariants(tx, product.id, [], variants);
    await assertVariantPricesHaveBase(tx, product.id);
  }
  // موعدٌ في الماضي يُسجَّل انتقاله الآن لا في الدورة التالية (100).
  await processProductSchedules(tx, { productId: product.id });
  return withBasePricing((await productRepo.findById(tx, product.id))!);
}

export const adminService = {
  // ===== المنتجات =====
  async createProduct(input: ProductCreateInput) {
    return withTransaction((tx) => insertProduct(tx, input));
  },

  /**
   * منتجٌ واحد لصفحة التعديل — الموقوف أيضاً، مع خياراته. المسار العام يعيد
   * الموقوف 404 فكانت صفحته تُفتح بلا خيارات.
   */
  async getProductForEdit(id: string) {
    const product = await productRepo.findDetailById(db, id, { includeInactive: true });
    if (!product) throw Errors.notFound('المنتج غير موجود');
    // اللوحة تحرّر السعر الأساسي لا سعر الزبون بعد الحملة (102).
    return withBasePricing(product);
  },

  /**
   * منتجات الإدارة — بما فيها الموقوفة، مع ترشيح اختياري بالقسم.
   *
   * الترشيح على الخادم لا في المتصفح: قائمة مرقَّمة تُرشَّح بعد جلبها تعرض
   * منتجات الصفحة الحالية فقط، فيبدو القسم الفرعي فارغاً وفيه عشرات
   * المنتجات على الصفحة الثانية.
   */
  async listProducts(options: {
    page: number;
    limit: number;
    q?: string;
    categoryId?: string;
    subcategoryId?: string;
    offer?: boolean;
    selected?: boolean;
  }) {
    // `includeInactive` هو الفارق عن القائمة العامة: المسؤول يدير المنتجات
    // المعطّلة أيضاً — بما فيها المرفوعة كعروض — لا النشطة وحدها.
    const { offer, selected, q, ...rest } = options;
    const page = await productRepo.list(db, {
      ...rest,
      ...(q !== undefined ? { query: q } : {}),
      ...(offer !== undefined ? { isOffer: offer } : {}),
      ...(selected !== undefined ? { isSelected: selected } : {}),
      includeInactive: true,
      // «السعر يُعلن قريباً» (084): المسؤول يرى ما أعلنه ليسعّره لاحقاً.
      includeUnpriced: true,
    });
    // السعر الأساسي في اللوحة؛ `campaign` يبيّن السعر الفعلي (102).
    return { ...page, items: page.items.map((product) => withBasePricing(product)) };
  },

  async updateProduct(
    id: string,
    input: {
      /** المحتوى عربيٌّ وحده (2026-11-23): الغائب لا يُمسّ. */
      nameAr?: string;
      descriptionAr?: string;
      price?: number | null;
      /** `null` يزيل عرض القطعتين (085)؛ الغائب لا يُمسّ. */
      pairPrice?: number | null;
      variantKind?: 'color' | 'design' | 'size';
      categoryId?: string;
      subcategoryId?: string | null;
      stock?: number;
      /** المخزون الذي فُتحت عليه صفحة التعديل — يُقارَن تحت القفل (انظر أدناه). */
      expectedStock?: number;
      isActive?: boolean;
      isOffer?: boolean;
      isSelected?: boolean;
      images?: string[];
      options?: ProductOptionInput[];
      /** ألوان المنتج (087): الغائب لا يُمسّ، والحاضر القائمة كاملة. */
      variants?: ProductVariantInput[];
      previousPrice?: number | null;
      hasDeliveryPromo?: boolean;
      deliveryPromoAmount?: number;
      franchiseIds?: string[];
      /** موعد التوفر القادم — معلومة إرشادية، لا يغيّر المخزون. */
      restockAt?: string | null;
      /** الجدولة (100): كلٌّ مستقلّ؛ `null` يمسح (فوراً)، والغائب لا يُمسّ. */
      publishAt?: string | null;
      availableForSaleAt?: string | null;
    },
  ) {
    return withTransaction(async (tx) => {
      // [CRITICAL] قفل صفّ المنتج قبل قراءته.
      //
      // القرارات التالية كلها مبنيّة على المقارنة بين القديم والجديد: هل
      // عاد المخزون؟ هل تغيّر موعد التوفر؟ مسؤولان يحفظان معاً كانا يقرآن
      // القيمة القديمة نفسها ثم يكتبان، فيُرسل إشعارُ «تغيّر الموعد» مرتين
      // أو لا يُرسل إطلاقاً بحسب ترتيب الكتابة. القفل يُسلسلهما.
      await tx.query('SELECT id FROM products WHERE id = $1 FOR UPDATE', [id]);

      const found = await productRepo.findById(tx, id);
      if (!found) throw Errors.notFound('المنتج غير موجود');
      // السعر الأساسي: لا خصم حملة (102) في مقارنة السعر القديم بالجديد.
      const existing = withBasePricing(found);
      const previousStock = Number(existing.stock);
      const previousRestockAt = existing.restockAt;

      // [CRITICAL] مقارنةٌ ثم كتابة تحت القفل نفسه (compare-and-set).
      //
      // `stock` قيمةٌ مطلقة يكتبها المسؤول من صفحةٍ فُتحت قبل لحظات أو ساعات.
      // قبولُ طلبٍ بين الفتح والحفظ ينزّل المخزون؛ كتابةُ القيمة القديمة
      // فوقه تُرجع القطع المستهلكة إلى البيع — بيعٌ فوق المخزون الفعلي. القفل
      // وحده يُسلسل الكتابتين ولا يكشف أن إحداهما بُنيت على قراءةٍ قديمة.
      // الرفض هنا يسبق كل كتابة، فلا يُحفظ أي حقلٍ آخر من الطلب نفسه.
      if (
        input.stock !== undefined &&
        input.expectedStock !== undefined &&
        input.expectedStock !== previousStock
      ) {
        throw Errors.conflict(
          `المخزون تغيّر منذ فتح الصفحة (الحالي: ${previousStock}) — راجع القيمة ثم احفظ`,
          'STOCK_CHANGED',
        );
      }

      // ═══ الألوان (087) ═══ — كل رفضٍ قبل أي كتابة.
      const hasVariants = existing.variants.length > 0 || (input.variants?.length ?? 0) > 0;
      if (hasVariants && input.stock !== undefined) {
        throw Errors.badRequest('المخزون يُحدَّد لكل لون في منتجٍ بألوان', 'STOCK_PER_VARIANT');
      }
      // [CRITICAL] أول ألوانٍ لمنتجٍ في طلبٍ مفتوح: بند ذلك الطلب بلا لون، فلا
      // يُعرف عند قبوله (أو رفضه بعد القبول) من أي لونٍ يُنزَّل أو إلى أيٍّ يُرجَع.
      if (existing.variants.length === 0 && (input.variants?.length ?? 0) > 0) {
        const { rows: open } = await tx.query(
          `SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi.order_id
            WHERE oi.product_id = $1 AND o.status = ANY($2::text[]) LIMIT 1`,
          [id, OPEN_ORDER_STATUSES],
        );
        if (open.length > 0) {
          throw Errors.conflict(
            'للمنتج طلبات مفتوحة — احسمها قبل إضافة الألوان',
            'PRODUCT_HAS_OPEN_ORDERS',
          );
        }
      }

      await assertSubcategoryBelongs(
        tx,
        input.categoryId ?? existing.categoryId,
        input.subcategoryId === undefined ? existing.subcategoryId : input.subcategoryId,
      );

      const fields = [
        'name',
        'description',
        'price',
        'pair_price',
        'variant_kind',
        'category_id',
        'subcategory_id',
        'stock',
        'is_active',
        'is_offer',
        'is_selected',
        'previous_price',
        'has_delivery_promo',
        'delivery_promo_amount',
        'restock_at',
        'publish_at',
        'available_for_sale_at',
      ] as const;
      const map: Record<string, unknown> = {
        name: input.nameAr,
        description: input.descriptionAr,
        price: input.price,
        pair_price: input.pairPrice,
        variant_kind: input.variantKind,
        category_id: input.categoryId,
        subcategory_id: input.subcategoryId,
        stock: input.stock,
        is_active: input.isActive,
        is_offer: input.isOffer,
        is_selected: input.isSelected,
        previous_price: input.previousPrice,
        has_delivery_promo: input.hasDeliveryPromo,
        delivery_promo_amount: input.hasDeliveryPromo === false
          ? 0
          : input.deliveryPromoAmount,
        // التحديث لا يمسّ تاريخ الإعادة إلا إن حُدّد صراحةً — لا يحذفه أي
        // حفظٍ لاحقٍ لسعر أو مخزون.
        ...(input.restockAt !== undefined
          ? { restock_at: input.restockAt ?? null }
          : {}),
        // `null` صريحة تمسح الموعد — كـ`restock_at` (100).
        ...(input.publishAt !== undefined ? { publish_at: input.publishAt } : {}),
        ...(input.availableForSaleAt !== undefined
          ? { available_for_sale_at: input.availableForSaleAt }
          : {}),
      };
      const sets: string[] = [];
      const values: unknown[] = [id];
      for (const field of fields) {
        if (map[field] !== undefined) {
          values.push(map[field]);
          sets.push(`${field} = $${values.length}`);
        }
      }
      if (sets.length > 0) {
        await tx.query(`UPDATE products SET ${sets.join(', ')} WHERE id = $1`, values);
      }
      if (input.variants !== undefined) {
        await writeProductVariants(tx, id, existing.variants, input.variants);
      }
      // سعر المنتج أو تصاميمه تغيّر: لا سعر خاصّ بلا سعرٍ للمنتج (096).
      if (input.variants !== undefined || input.price !== undefined) {
        await assertVariantPricesHaveBase(tx, id);
      }

      // اسم المنتج **بعد** هذا الحفظ — قالب الإشعار بلغة كل مشترك
      // (`restockService`)، والاسم العربي الذي عدّله المسؤول للتوّ هو الصحيح.
      const names: ProductNames = { ar: input.nameAr ?? existing.nameAr };

      // عودة المخزون من صفر إلى ما فوق: إشعارات المشتركين وفراغ اشتراكاتهم
      // داخل معاملة التحديث نفسها — إمّا كاملة أو لا شيء.
      //
      // المخزون بعد الحفظ من القاعدة: لمنتجٍ بألوان هو مجموع ألوانه الفعّالة
      // (زناد 087) — لونٌ عاد من صفر والمنتج كله كان صفراً عودةٌ للتوفر.
      const { rows: saved } = await tx.query<{ stock: number }>(
        'SELECT stock FROM products WHERE id = $1',
        [id],
      );
      const stockAfter = Number(saved[0]!.stock);
      const cameBackInStock = previousStock === 0 && stockAfter > 0;
      // «قريباً» (084) أُعلن سعره ومخزونه موجود: صار قابلاً للشراء الآن، والمنتظرون
      // الذين أُجِّل تبليغهم ما دام بلا سعر (`stockReturned`) يُبلَّغون الآن.
      const priceAnnounced =
        existing.price === null && input.price !== undefined && input.price !== null && stockAfter > 0;
      // موقوفٌ أُعيد تفعيله (2026-11-20): من انتظره وهو موقوف — مخزونٌ عاد أو سعرٌ
      // أُعلن أثناء الإيقاف — يُبلَّغ الآن إن صار قابلاً للشراء. `stockReturned`
      // يحسم الشروط كلها (سعر، مخزون، فعّال) من الصفّ بعد الحفظ.
      const reactivated = existing.isActive === false && input.isActive === true && stockAfter > 0;
      // الجدولة (100): هذا الحفظ فتح البيع (مسح موعد البيع، أو إظهار منتجٍ حلّ موعد
      // بيعه) ومخزونه موجود — المنتظرون الذين أُجِّل تبليغهم يُبلَّغون الآن.
      const saleOpened = !existing.isOnSale && (await productRepo.findById(tx, id))!.isOnSale && stockAfter > 0;

      if (cameBackInStock || priceAnnounced || reactivated || saleOpened) {
        // إشعارات المشتركين وفراغ اشتراكاتهم ومسح الموعد المتوقَّع — التعريف
        // نفسه الذي يستعمله رفضُ طلبٍ مقبول حين يُرجع القطعة.
        await restockService.stockReturned(tx, id, names, saleOpened && !cameBackInStock && !priceAnnounced ? 'sale_opened' : 'restock');
      } else if (input.restockAt !== undefined) {
        // ═══ تغيّر موعد التوفر المتوقَّع ═══
        //
        // [CRITICAL] الإشعار مشروط بتغيّر **فعلي** في القيمة، لا بضغطة حفظ.
        // المسؤول الذي يفتح الصفحة ويحفظ نفس التاريخ لم يُحدث شيئاً يستحق
        // إزعاج مئة زبون به. المقارنة على اللحظة نفسها، فحفظُ اليوم ذاته
        // يُنتج القيمة ذاتها ولا يُشعر.
        //
        // ولا يقع هذا في نفس الحفظ الذي أعاد المخزون: هناك يفوز «عاد
        // للتوفر»، وهو الخبر الصحيح — لا موعدٌ متوقَّع لشيء صار متاحاً.
        const nextRestockAt = input.restockAt ?? null;
        const changed = !sameInstant(previousRestockAt, nextRestockAt);

        // إفراغ الموعد (تاريخ → لا شيء) لا يُشعر أحداً: ليس خبراً يُبلَّغ،
        // والحالة المعروضة للزبون تعود إلى «بانتظار التوفر» من تلقائها.
        //
        // (2026-11-20) وموعدٌ نُقل إلى الماضي لا يُعلَن — ليس موعداً يُنتظر —
        // ومنتجٌ موقوف لا يُشعَر عنه بشيء؛ اشتراكاته باقية حتى يعود.
        const nextIsAhead = nextRestockAt !== null && new Date(nextRestockAt).getTime() > Date.now();
        const activeAfter = input.isActive ?? existing.isActive;
        if (changed && nextIsAhead && activeAfter) {
          await restockService.notifyExpectedRestock(tx, {
            productId: id,
            productNames: names,
            restockAt: nextRestockAt,
            updated: previousRestockAt !== null,
          });
        }
      }

      // ألوانٌ صارت متاحة بهذا الحفظ (مخزون لون من صفر، تفعيل لون أو منتج، إعلان
      // سعر): مشتركو **ذلك اللون** يُبلَّغون (088) — مستقلاً عن مجموع المنتج.
      await restockService.variantsReturned(tx, id, names);

      if (input.franchiseIds !== undefined) {
        await franchiseRepo.setProductFranchises(tx, id, input.franchiseIds);
      }

      if (input.images !== undefined) {
        await tx.query('DELETE FROM product_images WHERE product_id = $1', [id]);
        for (const [index, url] of input.images.entries()) {
          await tx.query(
            'INSERT INTO product_images (product_id, url, sort_order) VALUES ($1, $2, $3)',
            [id, url, index],
          );
        }
      }
      if (input.options !== undefined) {
        await replaceProductOptions(tx, id, input.options);
      }
      // الجدولة (100): انتقالٌ حلّ بهذا الحفظ يُسجَّل الآن، وتنبيهٌ زال سببه (سعرٌ
      // أُضيف، موعدٌ تغيّر، منتجٌ أُخفي) يُحسم الآن — لا في الدورة التالية.
      await processProductSchedules(tx, { productId: id });
      return withBasePricing((await productRepo.findById(tx, id))!);
    });
  },

  /**
   * إجراءات النشر اليدوية (100) — تحت قفل صفّ المنتج.
   *
   * • `publish_now`: فعّال، وموعد الظهور «الآن» إن كان لاحقاً أو غائباً (موعدٌ ماضٍ
   *   يبقى سجلّاً). موعد البيع لا يُمسّ — منتجٌ «قريباً» يبقى «قريباً».
   * • `hide`: موقوف؛ المواعيد تبقى، فإعادة النشر تعود إليها.
   * • `start_sale`: يُفتح البيع الآن متى اكتملت شروطه — منتجٌ موقوف يُرفض
   *   (`PRODUCT_HIDDEN`)، وشرطٌ ناقص يُرفض بأسبابه (`SALE_REQUIREMENTS_MISSING`)
   *   بدل أن يُفتح بيعٌ لا يمكن. يُظهره أيضاً إن لم يكن ظاهراً بعد.
   */
  async productPublication(id: string, action: 'publish_now' | 'hide' | 'start_sale') {
    return withTransaction(async (tx) => {
      await tx.query('SELECT id FROM products WHERE id = $1 FOR UPDATE', [id]);
      const existing = await productRepo.findById(tx, id);
      if (!existing) throw Errors.notFound('المنتج غير موجود');

      if (action === 'hide') {
        await tx.query('UPDATE products SET is_active = FALSE WHERE id = $1', [id]);
      } else if (action === 'publish_now') {
        await tx.query(
          `UPDATE products
              SET is_active = TRUE,
                  publish_at = CASE WHEN publish_at IS NULL OR publish_at > now() THEN now() ELSE publish_at END,
                  -- موعد بيعٍ سبق «الآن» صار ماضياً قبل الظهور: يُفتح البيع مع الظهور.
                  available_for_sale_at = CASE WHEN available_for_sale_at < now() THEN now()
                                               ELSE available_for_sale_at END
            WHERE id = $1`,
          [id],
        );
      } else {
        if (!existing.isActive) {
          throw Errors.conflict('المنتج مخفي — انشره أولاً ثم افتح بيعه', 'PRODUCT_HIDDEN');
        }
        if (existing.saleBlockers.length > 0) {
          throw new AppError(
            409,
            'SALE_REQUIREMENTS_MISSING',
            `لا يمكن فتح البيع: ${existing.saleBlockers.map((r) => SALE_BLOCKER_TEXTS[r] ?? r).join('، ')}`,
            { reasons: existing.saleBlockers },
          );
        }
        await tx.query(
          `UPDATE products
              SET publish_at = CASE WHEN publish_at IS NULL OR publish_at > now() THEN now() ELSE publish_at END,
                  available_for_sale_at = now()
            WHERE id = $1`,
          [id],
        );
      }
      await processProductSchedules(tx, { productId: id });
      // فتح البيع يدوياً (أو نشرٌ فتحه): المنتظرون يُبلَّغون — `processProductSchedules`
      // يفعلها لموعد البيع؛ هذا لمن فتح بيعه النشرُ بلا موعد بيع.
      const after = (await productRepo.findById(tx, id))!;
      if (!existing.isOnSale && after.isOnSale && after.availableForSaleAt === null) {
        if (Number(after.stock) > 0) await restockService.stockReturned(tx, id, { ar: after.nameAr }, 'sale_opened');
        await restockService.variantsReturned(tx, id, { ar: after.nameAr }, 'sale_opened');
      }
      return after;
    });
  },

  /**
   * تنبيهات الجدولة القائمة (100): حلّ موعد البيع وتعذّر فتحه (`blocked`)، أو
   * تعطّلت المعالجة (`failed`) — حتى تُحسم. للّوحة: شريطٌ في المنتجات وصفحة المنتج.
   */
  async productScheduleAlerts() {
    const { rows } = await db.query<{
      id: string;
      product_id: string;
      product_name: string;
      kind: 'publish' | 'sale';
      scheduled_for: Date;
      status: 'blocked' | 'failed';
      reasons: string[];
      error: string | null;
      attempts: number;
      processed_at: Date;
    }>(
      `SELECT e.id::text, e.product_id, p.name AS product_name, e.kind, e.scheduled_for,
              e.status, e.reasons, e.error, e.attempts, e.processed_at
         FROM product_schedule_events e
         JOIN products p ON p.id = e.product_id
        WHERE e.status <> 'done' AND e.resolved_at IS NULL
        ORDER BY e.scheduled_for DESC, e.id DESC
        LIMIT 200`,
    );
    return rows.map((row) => ({
      id: row.id,
      productId: row.product_id,
      productName: row.product_name,
      kind: row.kind,
      scheduledFor: new Date(row.scheduled_for).toISOString(),
      status: row.status,
      reasons: row.reasons,
      reasonTexts: row.reasons.map((r) => SALE_BLOCKER_TEXTS[r] ?? r),
      error: row.error,
      attempts: row.attempts,
      processedAt: new Date(row.processed_at).toISOString(),
    }));
  },

  /** حذف ناعم: اختفاء من الواجهة مع بقاء السجل في قاعدة البيانات. */
  async softDeleteProduct(id: string) {
    const result = await db.query('UPDATE products SET is_active = FALSE WHERE id = $1', [id]);
    if ((result.rowCount ?? 0) === 0) throw Errors.notFound('المنتج غير موجود');
    return { id, isActive: false };
  },

  // ===== الأقسام =====
  async createCategory(input: { name: string; imageUrl?: string | null; sortOrder?: number }) {
    return categoryRepo.create(db, input);
  },

  /**
   * حذف قسم — مرفوض ما دام شيء يعتمد عليه.
   *
   * [CRITICAL] لا حذف متتالٍ. المنتج المحذوف يختفي من طلبات مغلقة ومن سلات
   * العملاء، والقسم الفرعي المحذوف يترك منتجاته بلا تصنيف. الرفض بـ409
   * برسالة تقول ما الذي يمنع، فيقرّر المسؤول: ينقل المنتجات أو يُعطّل القسم
   * (`isActive = false`) بدل حذفه.
   */
  async deleteCategory(id: string) {
    const dependents = await categoryRepo.countDependents(db, id);
    if (dependents.products > 0 || dependents.subcategories > 0) {
      const parts: string[] = [];
      if (dependents.products > 0) parts.push(`${dependents.products} منتجاً`);
      if (dependents.subcategories > 0) parts.push(`${dependents.subcategories} قسماً فرعياً`);
      throw Errors.conflict(
        `لا يمكن حذف القسم لأنه يحتوي ${parts.join(' و')}. انقلها أو عطّل القسم بدل حذفه.`,
        'CATEGORY_HAS_DEPENDENTS',
      );
    }
    const ok = await categoryRepo.delete(db, id);
    if (!ok) throw Errors.notFound('القسم غير موجود');
    return { id };
  },

  async updateSubcategory(
    id: string,
    input: { name?: string; sortOrder?: number; isActive?: boolean },
  ) {
    const updated = await subcategoryRepo.update(db, id, input);
    if (!updated) throw Errors.notFound('القسم الفرعي غير موجود');
    return updated;
  },

  /** حذف قسم فرعي — مرفوض ما دامت منتجات مرتبطة به. */
  async deleteSubcategory(id: string) {
    const dependents = await subcategoryRepo.countDependents(db, id);
    if (dependents.products > 0) {
      throw Errors.conflict(
        `لا يمكن حذف القسم الفرعي لأن ${dependents.products} منتجاً مرتبط به. انقلها أو عطّله بدل حذفه.`,
        'SUBCATEGORY_HAS_DEPENDENTS',
      );
    }
    const ok = await subcategoryRepo.delete(db, id);
    if (!ok) throw Errors.notFound('القسم الفرعي غير موجود');
    return { id };
  },

  async updateCategory(
    id: string,
    input: { name?: string; imageUrl?: string | null; isActive?: boolean; sortOrder?: number },
  ) {
    const updated = await categoryRepo.update(db, id, input);
    if (!updated) throw Errors.notFound('القسم غير موجود');
    return updated;
  },

  async listCategoriesAdmin() {
    return categoryRepo.list(db, true);
  },

  /**
   * ترتيب الأقسام الرئيسية كلها دفعةً واحدة (السحب في اللوحة).
   *
   * [CRITICAL] القائمة المرسلة يجب أن تساوي الأقسام الموجودة تماماً — تُقرأ
   * مقفولةً (`FOR NO KEY UPDATE`: لا يحجب إدراج منتجٍ يأخذ KEY SHARE على قسمه)
   * فيتسلسل حفظان متزامنان، والثاني يرى نتيجة الأول. الترتيب وحده يتغيّر:
   * الفرعيّات ومنتجاتها مربوطة بمعرّف القسم لا بموضعه.
   */
  async reorderCategories(ids: string[]) {
    return withTransaction(async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        'SELECT id FROM categories ORDER BY id FOR NO KEY UPDATE',
      );
      assertExactOrder(rows.map((row) => row.id), ids, 'قسمٌ لا وجود له');
      await applySortOrder(tx, 'categories', ids);
      return categoryRepo.list(tx, true);
    });
  },

  /**
   * ترتيب فرعيّات قسمٍ واحد. فرعيٌّ من قسمٍ آخر مرفوض — السحب لا ينقل بين
   * الأقسام، والقسم الأب لا يتغيّر هنا أبداً.
   */
  async reorderSubcategories(categoryId: string, ids: string[]) {
    return withTransaction(async (tx) => {
      const parent = await tx.query('SELECT id FROM categories WHERE id = $1 FOR NO KEY UPDATE', [categoryId]);
      if (parent.rowCount === 0) throw Errors.notFound('القسم غير موجود');
      const { rows } = await tx.query<{ id: string }>(
        'SELECT id FROM subcategories WHERE category_id = $1 ORDER BY id FOR NO KEY UPDATE',
        [categoryId],
      );
      assertExactOrder(rows.map((row) => row.id), ids, 'قسمٌ فرعيّ لا ينتمي إلى هذا القسم');
      await applySortOrder(tx, 'subcategories', ids);
      const categories = await categoryRepo.list(tx, true);
      return categories.find((category) => category.id === categoryId)!;
    });
  },

  async createSubcategory(input: { categoryId: string; name: string; sortOrder?: number }) {
    const category = await categoryRepo.update(db, input.categoryId, {});
    if (!category) throw Errors.notFound('القسم غير موجود');
    return subcategoryRepo.create(db, input);
  },

  // ===== البانرات والمحافظات =====
  /** البنرات مع ترتيبها — منها يبني لوحة التحكم قائمة «الترتيب» القابلة للتعديل. */
  async listBanners() {
    return bannerRepo.listAll(db);
  },

  /** طلبات «أخبرني عند توفره» من وجهة الإدارة — المنتجات النافدة وعليها اشتراكات. */
  async restockDemand() {
    return restockService.adminDemand();
  },

  async restockVariantDemand() {
    return restockService.adminVariantDemand();
  },

  async createBanner(input: {
    imageUrl: string;
    /** نصّ البنر العربي — اختياري، `null` = لا نصّ. */
    titleAr?: string | null;
    subtitleAr?: string | null;
    placement?: 'hero' | 'promo';
    destinationType: 'product' | 'category' | 'subcategory' | 'anime' | 'none';
    destinationValue?: string | null;
    sortOrder?: number;
  }) {
    return withTransaction(async (tx) => {
      const placement = input.placement ?? 'promo';
      // قفلُ صفّي الموضع يسلسل إدراجين متزامنين.
      await tx.query(
        'SELECT id FROM banners WHERE placement = $1 AND is_active = TRUE FOR UPDATE',
        [placement],
      );
      const group = await bannerPlacementGroup(tx, placement);
      const occupied = new Set(group.map((row) => row.sortOrder));
      const requested = input.sortOrder ?? 0;

      // إدراجٌ لا يصطدم بالفهرس الفريد الجزئي: القيمة الأقصى بالزيادة.
      const safeOrder =
        group.reduce((max, row) => Math.max(max, row.sortOrder), -1) + 1;
      const banner = await bannerRepo.create(tx, {
        ...input,
        placement,
        sortOrder: safeOrder,
      });

      // الإنشاء لا يزاحم أحداً: الترتيب الحر يُثبَّت كما طلبه المسؤول، والترتيب
      // المحجوز يُبقيه في مؤخرة الموضع. إعادةُ الترقيم شأنُ «النقلة» فقط
      // (تحديث البنر الموجود بترتيب جديد) — لا مصادفة خلف إنشاءٍ عابر.
      if (banner.isActive && !occupied.has(requested) && requested !== safeOrder) {
        await tx.query('UPDATE banners SET sort_order = $2 WHERE id = $1', [
          banner.id,
          requested,
        ]);
      }
      // بتمثيل اللوحة: حال منتج الوجهة (100) يُرى فور الحفظ.
      return (await bannerRepo.findAdmin(tx, banner.id)) ?? banner;
    });
  },

  async updateBanner(id: string, input: Record<string, unknown>) {
    return withTransaction(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        placement: BannerLayoutPlacement;
        is_active: boolean;
        has_layout: boolean;
      }>(
        `SELECT id, placement, is_active, layout IS NOT NULL AS has_layout
           FROM banners WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (rows.length === 0) throw Errors.notFound('البنر غير موجود');
      const before = rows[0]!;

      // التصميم الحرّ (105، STEP 93): حدود لوحة الموضع النهائي — تعتمد على
      // الموضع، فتُفحص هنا لا في المخطط. التداخل بين النصّ والصورة مسموح.
      const finalPlacement = (input.placement as BannerLayoutPlacement | undefined) ?? before.placement;
      if (input.layout !== undefined && input.layout !== null) {
        const violation = layoutViolation(input.layout as BannerLayout, finalPlacement);
        if (violation) throw Errors.badRequest(violation.message, 'BANNER_LAYOUT_INVALID');
      } else if (input.layout === undefined && before.has_layout && finalPlacement !== before.placement) {
        // التصميم مرسومٌ على لوحة موضعه (البطل ٣٧٦×١٩٧، الترويجي ١٩٦×١١٢):
        // نقل البنر دون تصميمٍ جديد يُسقطه (عودةٌ للرسم القائم). تغيير الصورة
        // وحدها يُبقيه — لا شيء في التصميم محسوبٌ من بكسلاتها.
        input = { ...input, layout: null };
      }

      // الترتيب يُحسم بإعادة الترقيم الذرّية لا كحقل تحديثٍ قد يصطدم
      // بصفٍّ آخر على نفس الموضع وهو لا يزال واقفاً في مكانه.
      const { sortOrder, ...fields } = input as Record<string, unknown> & { sortOrder?: number };
      const banner = await bannerRepo.update(tx, id, fields as never);

      // إعادة الترقيم فقط متى تغيّر انتماءُ البنر أو ترتيبه — تعديلُ الصورة
      // وحدها يبقى كما هو تماماً، فلا يُعاد خلط ترتيب موضعٍ لا مساس به.
      const membershipChanged =
        sortOrder !== undefined ||
        before.placement !== banner?.placement ||
        !before.is_active;
      if (banner?.isActive && membershipChanged) {
        const assigned = renumberPlacement(
          await bannerPlacementGroup(tx, banner.placement),
          banner.id,
          sortOrder ?? banner.sortOrder,
        );
        await applyBannerOrders(tx, assigned);
      }
      return banner ? ((await bannerRepo.findAdmin(tx, banner.id)) ?? banner) : banner;
    });
  },

  async deleteBanner(id: string) {
    const ok = await bannerRepo.delete(db, id);
    if (!ok) throw Errors.notFound('البنر غير موجود');
    return { id };
  },

  async listGovernorates() {
    return governorateRepo.listAll(db);
  },

  async createGovernorate(input: { name: string; nameCkb?: string | null; deliveryFee: number }) {
    return governorateRepo.create(db, input);
  },

  /**
   * حذف محافظة — مرفوض ما دامت طلبات تشير إليها.
   *
   * [CRITICAL] الطلب سجلٌّ محاسبي مغلق؛ حذف محافظته يمزّق تاريخاً لا
   * يُستعاد. القيد في القاعدة `ON DELETE RESTRICT` يمنع ذلك أصلاً، لكن
   * الفحص هنا يحوّل خطأ قاعدة غامضاً إلى رسالة يفهمها المسؤول.
   */
  async deleteGovernorate(id: string) {
    const dependents = await governorateRepo.countDependents(db, id);
    if (dependents.orders > 0 || dependents.zones > 0) {
      const parts: string[] = [];
      if (dependents.orders > 0) parts.push(`${dependents.orders} طلباً`);
      if (dependents.zones > 0) parts.push(`${dependents.zones} منطقة توصيل`);
      throw Errors.conflict(
        `لا يمكن حذف المحافظة لأن ${parts.join(' و')} مرتبط بها. عطّلها بدل حذفها.`,
        'GOVERNORATE_HAS_DEPENDENTS',
      );
    }
    const ok = await governorateRepo.delete(db, id);
    if (!ok) throw Errors.notFound('المحافظة غير موجودة');
    return { id };
  },

  async updateGovernorate(
    id: string,
    input: { name?: string; nameCkb?: string | null; deliveryFee?: number; isActive?: boolean },
  ) {
    const updated = await governorateRepo.update(db, id, input);
    if (!updated) throw Errors.notFound('المحافظة غير موجودة');
    return updated;
  },

  // ===== الطلبات =====
  async listOrders(status: OrderStatus | undefined, page: number, limit: number) {
    return orderService.adminList(page, limit, status);
  },

  async getOrder(orderId: string) {
    // المسار الإداري يقرأ الشكل الإداري: يحمل الفائض المحاسبي الذي لا
    // يخرج في استجابة العميل.
    const order = await orderRepo.findByIdForAdmin(db, orderId);
    if (!order) throw Errors.notFound('الطلب غير موجود');
    return order;
  },

  async updateOrderStatus(adminId: string, orderId: string, status: OrderStatus, note?: string) {
    // مسار موحّد عبر orderService: تحقق الانتقال + استهلاك المخزون عند القبول
    // (وإرجاعه عند رفض ما قُبل) في معاملة واحدة.
    const updated = await orderService.adminUpdateStatus(adminId, orderId, {
      status,
      note,
    });
    return updated!;
  },

  // ===== المستخدمون =====
  /**
   * قائمة الزبائن للإدارة — البحث والترشيح يجريان في القاعدة.
   *
   * الشكل المُعاد يحمل ما تحتاجه شاشة الزبائن للقرار (النقاط، عدد الطلبات،
   * آخر طلب) لا الصفَّ الخام: `password_hash` و`token_version` لا يخرجان
   * من هذه الطبقة أبداً.
   */
  async listUsers(options: {
    page: number;
    limit: number;
    search?: string;
    isActive?: boolean;
    hasBirthday?: boolean;
    hasOrders?: boolean;
    minPoints?: number;
    maxPoints?: number;
    gender?: Gender;
    sort?: CustomerSort;
  }) {
    // العدّادات تُحسب على كامل المطابق للبحث لا على الصفحة المعروضة، وتُرسل
    // مع كل صفحة ليبقى تصنيف اللوحة صحيحاً مهما تنقّل المسؤول.
    const [{ items, total }, genderCounts] = await Promise.all([
      userRepo.listCustomers(db, options),
      userRepo.genderCounts(db, {
        ...(options.search !== undefined ? { search: options.search } : {}),
        ...(options.isActive !== undefined ? { isActive: options.isActive } : {}),
      }),
    ]);
    return {
      items,
      page: options.page,
      limit: options.limit,
      total,
      hasMore: options.page * options.limit < total,
      genderCounts,
    };
  },

  /**
   * العملاء حسب حالة عيد الميلاد — قسم مستقل في لوحة التحكم.
   *
   * «اليوم» و«قريباً» تُحسبان بمنطقة المتجر الزمنية لا بساعة الخادم، وإلا
   * وصلت تهنئةُ الغد قبل منتصف ليل صاحبها بثلاث ساعات.
   */
  async listBirthdayCustomers(options: {
    page: number;
    limit: number;
    filter?: BirthdayFilter;
    windowDays?: number;
  }) {
    const [{ items, total }, counts] = await Promise.all([
      userRepo.listBirthdayCustomers(db, {
        ...options,
        timezone: config.storeTimezone,
      }),
      userRepo.birthdayCounts(db, config.storeTimezone, options.windowDays ?? 7),
    ]);
    return {
      items,
      page: options.page,
      limit: options.limit,
      total,
      hasMore: options.page * options.limit < total,
      counts,
      timezone: config.storeTimezone,
    };
  },

  /**
   * إيقاف/تفعيل حساب.
   *
   * الإيقاف يزيد `token_version` أيضاً، فتسقط كل التوكنات المُصدَرة قبله
   * فوراً. بدون ذلك كان «الإيقاف» يمنع تسجيل دخول جديد فقط بينما يواصل
   * الموقوف استعمال توكنه القائم على كل المسارات المحمية حتى تنتهي مدته.
   */
  /**
   * نقاط عميل واحد كما تراها الإدارة.
   *
   * تكشف ما يلزم لتفسير الرصيد ولا شيء غيره: الاسم والهاتف (وهما ما تعرضه
   * إدارة الزبائن أصلاً)، والرصيد، وحركات الدفتر بأسبابها. لا عناوين، ولا
   * محتويات طلبات، ولا أي حقل من ملف العميل خارج ما يفسّر النقاط.
   *
   * قراءة فقط: لا تعديل يدوي للنقاط لأن المنظومة لا تملك مساراً آمناً له —
   * كل حركة في الدفتر مشتقّة من حدث حقيقي (استلام طلب، اعتماد تقييم)
   * ومحميّة بفهرس فريد يمنع التكرار. منحٌ يدوي بلا حدث يكسر ذلك الضمان.
   */
  async customerPoints(userId: string) {
    const user = await userRepo.findById(db, userId);
    // [SECURITY] زبائن فقط: صفّ مسؤولٍ ليس «عميلاً» يُقرأ من هنا — وإلا قرأ
    // مسؤولٌ فرعي بصلاحية الزبائن اسمَ المسؤول الأعلى ورقمه بمعرّفه.
    if (!user || user.role !== 'customer') throw Errors.notFound('العميل غير موجود');

    const [balance, ledger] = await Promise.all([
      pointsRepo.balance(db, userId),
      pointsRepo.listLedgerForAdmin(db, userId),
    ]);

    return {
      customer: {
        id: user.id,
        username: user.username,
        phone: user.phone,
        isActive: user.is_active,
        createdAt: user.created_at,
      },
      balance,
      ledger,
    };
  },

  /** أرقام النقاط المجمَّعة — كلها مشتقّة من الدفتر نفسه. */
  async pointsSummary(topLimit = 20) {
    const [totals, byReason, top] = await Promise.all([
      pointsRepo.summary(db),
      pointsRepo.byReason(db),
      pointsRepo.topBalances(db, topLimit),
    ]);
    return { ...totals, byReason, topBalances: top };
  },

  /** الإشعارات كما تقرأها الإدارة — قراءة فقط، بترشيح وترقيم. */
  async listNotifications(options: {
    page: number;
    limit: number;
    type?: NotificationType;
    userId?: string;
    read?: boolean;
  }) {
    return notificationRepo.listForAdmin(db, options);
  },

  async notificationStats() {
    return notificationRepo.statsForAdmin(db);
  },

  /**
   * حظر/تفعيل حساب إلى الحالة **المقصودة** — تكرارُه آمن.
   *
   * [CRITICAL] `isActive` هو ما رآه المسؤول وقرّره في النافذة. الحالة نفسها
   * لا تغيّر شيئاً: «حظر» ثانٍ من لوحةٍ قديمة العرض، أو إعادةُ الضغط بعد
   * مهلة، يبقى حظراً ولا يرفع نسخة التوكن ثانيةً (جلسات الموقوف سقطت أصلاً)،
   * و«تفعيل» مكرَّر لا يُسقط الجلسة التي فتحها الزبون بين الضغطتين. غيابه
   * (نسخة لوحة أقدم) يقلب الحالة كما كان.
   */
  async setUserActive(userId: string, isActive?: boolean) {
    const user = await userRepo.findById(db, userId);
    // [SECURITY] إيقاف **الزبائن** وحدهم. كان المسار يقبل أي معرّف، فيوقف
    // مسؤولٌ فرعي بصلاحية الزبائن المسؤولَ الأعلى ويُسقط جلساته. إيقاف
    // المسؤولين مسارُه `PATCH /admin/admins/:id` للمسؤول الأعلى وحده.
    if (!user || user.role !== 'customer') throw Errors.notFound('المستخدم غير موجود');
    const nextActive = isActive ?? !user.is_active;
    if (nextActive === user.is_active) return { id: user.id, isActive: user.is_active };
    const updated = await userRepo.update(db, userId, {
      isActive: nextActive,
      bumpTokenVersion: !nextActive,
    });
    return { id: updated.id, isActive: updated.is_active };
  },

  // ═══════════════════════════════════════════════════════════════════
  // طلبات الحساب — إنشاءٌ وإعادةُ تعيين، تُحسم يدوياً بعد تحقّق واتساب.
  //
  // [CRITICAL] لا مسار هنا يقبل رمزاً أو بياناتِ تعريفٍ ليحسم آلياً. الحسم
  // فعلُ مسؤولٍ مصادَق (`requireAdmin` على المسار) يرى الطلب بجانب الحساب
  // المخزَّن ويقرّر بنفسه. معرّف الطلب وحده لا يُخوِّل شيئاً: كل فعلٍ يعيد
  // التحقّق من أن الطلب معلَّق ومن نوعه ومن ارتباطه بالحساب المستهدف.
  // ═══════════════════════════════════════════════════════════════════

  /**
   * الطلب ومعه لقطة الحساب المرتبط **لمقارنة** المسؤول — لا كلمة مرور ولا
   * تجزئة ولا نسخة توكن، ولا شيء يقول «مطابق ⇒ موافق».
   */
  async shapeAccountRequest(row: AccountRequestRow) {
    return (await this.shapeAccountRequests([row]))[0]!;
  },

  /**
   * صفحة طلبات دفعةً واحدة: الحسابات المرتبطة بجملة والأرصدة بجملة.
   *
   * كان كل صفٍّ يقرأ حسابه ثم رصيده (٢×N جملة لصفحة واحدة، تتزاحم كلها
   * على المجمّع معاً عبر `Promise.all`).
   */
  async shapeAccountRequests(rows: AccountRequestRow[]) {
    const userIds = [...new Set(rows.flatMap((row) => (row.user_id ? [row.user_id] : [])))];
    const users = await userRepo.findByIds(db, userIds);
    const balances = await pointsRepo.balances(db, [...users.keys()]);
    return rows.map((row) => {
      const user = row.user_id ? (users.get(row.user_id) ?? null) : null;
      const balance = user ? (balances.get(user.id) ?? 0) : null;
      return shapeAccountRequestRow(row, user, balance);
    });
  },

  async listAccountRequests(options: {
    page: number;
    limit: number;
    kind?: AccountRequestKind;
    status?: AccountRequestStatus;
    search?: string;
  }) {
    const [{ items, total }, pending] = await Promise.all([
      accountRequestRepo.list(db, options),
      accountRequestRepo.pendingCounts(db),
    ]);
    return {
      items: await this.shapeAccountRequests(items),
      page: options.page,
      limit: options.limit,
      total,
      hasMore: options.page * options.limit < total,
      pending,
    };
  },

  async getAccountRequest(id: string) {
    const row = await accountRequestRepo.findById(db, id);
    if (!row) throw Errors.notFound('الطلب غير موجود');
    return this.shapeAccountRequest(row);
  },

  /**
   * الموافقة على طلب **تسجيل**: يفعّل الحساب المعلَّق.
   *
   * طلب إعادة التعيين لا يُوافَق عليه من هنا عمداً: «موافقة» بلا كلمة مرور
   * جديدة لا معنى لها، والحسم الوحيد له هو `setCustomerPassword` مع معرّفه.
   * فلا يوجد مسار يضع طلب إعادة تعيين في حالة «موافَق» دون أن تُوضع كلمة.
   */
  async approveAccountRequest(id: string, adminId: string, note?: string | null) {
    const row = await accountRequestRepo.findById(db, id);
    if (!row) throw Errors.notFound('الطلب غير موجود');
    if (row.status !== 'pending') throw Errors.conflict('الطلب محسوم مسبقاً', 'REQUEST_RESOLVED');
    if (row.kind !== 'registration') {
      throw Errors.badRequest('طلب إعادة التعيين يُحسم بوضع كلمة مرور جديدة لا بالموافقة', 'USE_SET_PASSWORD');
    }
    if (!row.user_id) throw Errors.conflict('لا حساب مرتبط بهذا الطلب', 'NO_LINKED_ACCOUNT');
    const user = await userRepo.findById(db, row.user_id);
    if (!user) throw Errors.conflict('الحساب المرتبط لم يعد موجوداً', 'NO_LINKED_ACCOUNT');
    // [D5] الجنس إلزامي: حسابٌ بلا جنس (طلبٌ سبق الهجرة ٠٤٠) لا يُفعَّل حتى يُكمَل
    // بعد التحقّق عبر واتساب. زناد ٠٧٢ يمنع التفعيل أصلاً؛ هذه رسالته المفهومة.
    if (user.gender === null) {
      throw Errors.conflict('أكمل جنس الحساب (ذكر أو أنثى) بعد التحقّق عبر واتساب قبل القبول', 'GENDER_REQUIRED');
    }

    return withTransaction(async (tx) => {
      // [CONCURRENCY] الحساب قبل الطلب — الترتيب الذي يقفل به التسجيل
      // (`authService.register`) ووضعُ كلمة المرور. بالترتيب المعاكس كانت
      // الموافقة وإعادةُ التسجيل المتزامنة تتبادلان الانتظار (40P01 → 500).
      await tx.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);
      const resolved = await accountRequestRepo.resolve(tx, id, { status: 'approved', resolvedBy: adminId, note });
      if (!resolved) throw Errors.conflict('الطلب محسوم مسبقاً', 'REQUEST_RESOLVED');
      // التفعيل: الحساب يصير قابلاً للدخول هنا فقط — لا عند إنشائه.
      if (user.phone_verified_at === null) {
        await userRepo.update(tx, user.id, { phoneVerifiedAt: new Date() });
      }
      return this.shapeAccountRequest(resolved);
    });
  },

  /** الرفض يبقي الطلب في السجل بحالته وملاحظة المسؤول — لا حذف. */
  async rejectAccountRequest(id: string, adminId: string, note?: string | null) {
    const row = await accountRequestRepo.findById(db, id);
    if (!row) throw Errors.notFound('الطلب غير موجود');
    if (row.status !== 'pending') throw Errors.conflict('الطلب محسوم مسبقاً', 'REQUEST_RESOLVED');
    return withTransaction(async (tx) => {
      // [SECURITY] الرفض يقفل الحساب أولاً كالموافقة. التسجيل يقرّر «استئناف
      // معلَّق» تحت قفل الحساب ثم يكتب الطلب؛ رفضٌ لا ينتظر ذلك القفل كان يقع
      // بين القرار والكتابة، فيُفتح طلبٌ جديد يحمل كلمة الطالب المرفوض.
      if (row.user_id) await tx.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [row.user_id]);
      const resolved = await accountRequestRepo.resolve(tx, id, { status: 'rejected', resolvedBy: adminId, note });
      if (!resolved) throw Errors.conflict('الطلب محسوم مسبقاً', 'REQUEST_RESOLVED');
      return this.shapeAccountRequest(resolved);
    });
  },

  /**
   * المسؤول يضع كلمة مرور **جديدة دائمة** لزبون تحقّق منه عبر واتساب.
   *
   * ═══ القرار ═══ هذه كلمةُ المرور الفعلية للحساب، لا مؤقّتة ولا تنتهي ولا
   * تفرض تغييراً بعد الدخول. الزبون يستعملها كما هي إلى أن يغيّرها بنفسه من
   * الإعدادات إن شاء. لا حالة خاصة تُخزَّن ولا حقل يُضاف.
   *
   * [CRITICAL]
   * - الهدف زبونٌ فقط: لا يُغيَّر بها حساب مسؤول.
   * - كلمة المرور تُجزَّأ هنا ولا تُعاد ولا تُسجَّل — الردّ لا يحمل إلا معرّف
   *   الحساب وحالة الطلب.
   * - نسخة التوكن تُرفع: من استعاد حسابه بعد اختراقه يجب ألا يبقى للمخترق
   *   توكنٌ صالح.
   * - `requestId` اختياري: إن وُجد يجب أن يكون **معلَّقاً**، من نوع
   *   `password_reset`، ومرتبطاً **بهذا** الحساب — وإلّا رُفض. معرّف طلبٍ
   *   وحده لا يُخوِّل تغيير كلمة مرور حسابٍ آخر.
   */
  async setCustomerPassword(
    customerId: string,
    adminId: string,
    input: { newPassword: string; requestId?: string | null; note?: string | null },
    options: { requireRequest?: boolean } = {},
  ) {
    const user = await userRepo.findById(db, customerId);
    if (!user || user.role !== 'customer') throw Errors.notFound('الزبون غير موجود');
    // [SECURITY] مسؤولٌ بصلاحية «طلبات الحساب» دون «الزبائن» يحسم طلب إعادة
    // تعيينٍ قائماً فقط — لا يضع كلمة مرورٍ لأي زبونٍ بلا طلب.
    if (options.requireRequest && !input.requestId) {
      throw Errors.forbidden('لا تملك صلاحية هذا القسم', 'ADMIN_PERMISSION_DENIED');
    }

    let request: AccountRequestRow | null = null;
    if (input.requestId) {
      request = await accountRequestRepo.findById(db, input.requestId);
      if (!request || request.kind !== 'password_reset') throw Errors.notFound('الطلب غير موجود');
      if (request.status !== 'pending') throw Errors.conflict('الطلب محسوم مسبقاً', 'REQUEST_RESOLVED');
      if (request.user_id !== user.id) {
        throw Errors.badRequest('الطلب لا يخصّ هذا الحساب', 'REQUEST_ACCOUNT_MISMATCH');
      }
    }

    assertAcceptablePassword(input.newPassword, {
      identities: [{ phone: user.phone, username: user.username }],
    });
    const passwordHash = await bcrypt.hash(input.newPassword, config.bcryptRounds);
    return withTransaction(async (tx) => {
      await userRepo.update(tx, user.id, { passwordHash, bumpTokenVersion: true });
      let resolved: AccountRequestRow | null = null;
      if (request) {
        resolved = await accountRequestRepo.resolve(tx, request.id, {
          status: 'approved',
          resolvedBy: adminId,
          note: input.note ?? null,
        });
        if (!resolved) throw Errors.conflict('الطلب محسوم مسبقاً', 'REQUEST_RESOLVED');
      }
      return {
        customerId: user.id,
        request: resolved ? { id: resolved.id, status: resolved.status } : null,
      };
    });
  },

  /**
   * ملفّ الزبون الكامل من مكانٍ واحد: هوية، نقاط ومستوى، طلبات الشراء،
   * وتاريخ طلبات الحساب. لا تجزئة ولا توكن ولا نسخة توكن — أبداً.
   */
  /**
   * [STEP 97] حالة الإشعارات الفورية لزبونٍ واحد — قراءةٌ فقط.
   *
   * التفضيلات تُعرض ولا تُعدَّل من اللوحة: هي اختيار الزبون. والأجهزة بلا رموزها.
   */
  async customerPushOverview(customerId: string) {
    const user = await userRepo.findById(db, customerId);
    if (!user || user.role !== 'customer') throw Errors.notFound('الزبون غير موجود');
    const [prefs, devices, recent] = await Promise.all([
      notificationPrefsRepo.getAll(db, user.id),
      pushOutboxRepo.customerDevices(db, user.id),
      pushOutboxRepo.recentCustomerPushes(db, user.id),
    ]);
    return {
      push: pushReadiness(),
      prefs,
      devices,
      reachableDevices: devices.filter((d) => d.reachable).length,
      recent,
    };
  },

  async getCustomerDetail(customerId: string) {
    const user = await userRepo.findById(db, customerId);
    if (!user || user.role !== 'customer') throw Errors.notFound('الزبون غير موجود');
    const [balance, orders, requests] = await Promise.all([
      pointsRepo.balance(db, user.id),
      orderRepo.listByUser(db, user.id, 1, 20),
      accountRequestRepo.listForUser(db, user.id),
    ]);
    const placement = placeOnLadder(balance);
    return {
      profile: {
        id: user.id,
        username: user.username,
        phone: user.phone,
        gender: user.gender,
        avatarUrl: user.avatar_url,
        isActive: user.is_active,
        isVerified: user.phone_verified_at !== null,
        verifiedAt: user.phone_verified_at?.toISOString() ?? null,
        preferredLanguage: user.preferred_language,
        isInternalAccount: user.is_internal_account,
        createdAt: user.created_at.toISOString(),
      },
      points: {
        balance,
        levelKey: placement.current.key,
        levelNumber: placement.current.number,
        levelName: placement.current.nameMale,
        nextLevelKey: placement.next?.key ?? null,
        pointsToNextLevel: placement.pointsToNext,
      },
      orders: {
        items: orders.items,
        total: orders.total,
      },
      requests: await this.shapeAccountRequests(requests),
    };
  },

  /**
   * إكمال جنس حسابٍ قديم بلا جنس (D5) — لمرةٍ واحدة، بعد تحقّق واتساب.
   *
   * [CRITICAL] لا يغيّر جنساً مضبوطاً: اختيار صاحب الحساب لا يُستبدل من اللوحة
   * (`409 GENDER_ALREADY_SET`). الحساب يُقفل داخل المعاملة فلا يتسابق إكمالان،
   * والسجلّ الدلالي يُكتب في المعاملة نفسها، والأشهر المفتوحة تُعاد حسابها.
   */
  async completeCustomerGender(customerId: string, actorId: string, gender: Gender) {
    return withTransaction(async (tx) => {
      const { rows } = await tx.query<{ role: string; gender: Gender | null }>(
        'SELECT role, gender FROM users WHERE id = $1 FOR UPDATE',
        [customerId],
      );
      const row = rows[0];
      if (!row || row.role !== 'customer') throw Errors.notFound('الزبون غير موجود');
      if (row.gender !== null) {
        throw Errors.conflict('جنس هذا الحساب مضبوط ولا يُغيَّر من اللوحة', 'GENDER_ALREADY_SET');
      }
      await userRepo.update(tx, customerId, { gender });
      await analyticsPeriodsRepo.markOpenMonthsDirty(tx);
      await adminAuditRepo.record(tx, {
        actorId,
        action: 'customer.gender_completed',
        targetType: 'customer',
        targetId: customerId,
        details: { gender },
      });
      return { id: customerId, gender };
    });
  },

  /**
   * تصحيح تاريخ ميلادٍ **محفوظ** (STEP 76 D1).
   *
   * الزبون يضبط تاريخه مرةً واحدة (`birthdayService`)، ولا يغيّره أحدٌ غيره إلا
   * من هنا: مسؤولٌ بصلاحية «أعياد الميلاد»، بسببٍ مكتوب، وكل تصحيحٍ سطرٌ في
   * سجلّ التدقيق بالقيمتين القديمة والجديدة. حسابٌ لم يضبط تاريخه لا يُصحَّح
   * — ضبطه الأول للزبون وحده بشروطه (استلام أول طلب).
   *
   * [CRITICAL] خصم الميلاد السنوي لا يتأثر: الاستهلاك مفتاحه (الزبون، السنة)
   * في `birthday_discount_usage`، فنقلُ التاريخ إلى اليوم بعد استعمال خصم هذه
   * السنة لا يمنح خصماً ثانياً.
   */
  async correctCustomerBirthday(
    customerId: string,
    actorId: string,
    input: { day: number; month: number; reason: string },
  ) {
    if (!isValidDayForMonth(input.day, input.month)) throw Errors.validation('تاريخ غير صالح');
    return withTransaction(async (tx) => {
      const { rows } = await tx.query<{ role: string; birth_day: number | null; birth_month: number | null }>(
        'SELECT role, birth_day, birth_month FROM users WHERE id = $1 FOR UPDATE',
        [customerId],
      );
      const row = rows[0];
      if (!row || row.role !== 'customer') throw Errors.notFound('الزبون غير موجود');
      if (row.birth_day === null || row.birth_month === null) {
        throw Errors.conflict('لم يضبط الزبون تاريخ ميلاده بعد — لا شيء يُصحَّح', 'BIRTHDAY_NOT_SET');
      }
      const unchanged = row.birth_day === input.day && row.birth_month === input.month;
      if (!unchanged) {
        await tx.query('UPDATE users SET birth_day = $2, birth_month = $3 WHERE id = $1', [
          customerId,
          input.day,
          input.month,
        ]);
        await adminAuditRepo.record(tx, {
          actorId,
          action: 'customer.birthday_corrected',
          targetType: 'customer',
          targetId: customerId,
          details: {
            from: { day: row.birth_day, month: row.birth_month },
            to: { day: input.day, month: input.month },
            reason: input.reason,
          },
        });
      }
      return { id: customerId, day: input.day, month: input.month, changed: !unchanged };
    });
  },

  /**
   * تعليم حساب زبونٍ داخلياً/اختبارياً أو إلغاؤه (D2) — للمسؤول الأعلى وحده.
   *
   * يُخرج طلبات الحساب (السابقة واللاحقة) من تحليلات المتجر: الأشهر المفتوحة
   * تُعاد حسابها في الدور التالي، والمُغلقة لا تتغيّر إلا بإعادة بناءٍ مُدقَّقة.
   * تكراره بالقيمة نفسها لا يفعل شيئاً ولا يكتب سجلّاً.
   */
  async setCustomerInternal(customerId: string, actorId: string, input: { isInternal: boolean; reason: string }) {
    return withTransaction(async (tx) => {
      const { rows } = await tx.query<{ role: string; is_internal_account: boolean }>(
        'SELECT role, is_internal_account FROM users WHERE id = $1 FOR UPDATE',
        [customerId],
      );
      const row = rows[0];
      if (!row || row.role !== 'customer') throw Errors.notFound('الزبون غير موجود');
      if (row.is_internal_account === input.isInternal) {
        return { id: customerId, isInternalAccount: row.is_internal_account, changed: false };
      }
      await tx.query('UPDATE users SET is_internal_account = $2 WHERE id = $1', [customerId, input.isInternal]);
      await analyticsPeriodsRepo.markOpenMonthsDirty(tx);
      await adminAuditRepo.record(tx, {
        actorId,
        action: 'customer.internal_account_set',
        targetType: 'customer',
        targetId: customerId,
        details: { isInternal: input.isInternal, reason: input.reason },
      });
      return { id: customerId, isInternalAccount: input.isInternal, changed: true };
    });
  },
};

/** الطلب ومعه لقطة الحساب المرتبط — تحويلٌ خالص بعد أن قُرئ الحساب والرصيد. */
function shapeAccountRequestRow(
  row: AccountRequestRow,
  user: Awaited<ReturnType<typeof userRepo.findById>>,
  balance: number | null,
) {
  const level = balance === null ? null : placeOnLadder(balance).current;
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    submitted: {
      phone: row.submitted_phone,
      username: row.submitted_username,
      gender: row.submitted_gender,
      levelKey: row.submitted_level_key,
    },
    account: user
      ? {
          id: user.id,
          username: user.username,
          phone: user.phone,
          gender: user.gender,
          isActive: user.is_active,
          isVerified: user.phone_verified_at !== null,
          levelKey: level?.key ?? null,
          levelNumber: level?.number ?? null,
          points: balance,
          createdAt: user.created_at.toISOString(),
        }
      : null,
    // إشاراتٌ للعين لا قرار: المسؤول يقارن بنفسه ويسأل عبر واتساب.
    match: user
      ? {
          username: user.username.trim().toLowerCase() === row.submitted_username.trim().toLowerCase(),
          gender: user.gender !== null && user.gender === row.submitted_gender,
          level: level !== null && row.submitted_level_key !== null && level.key === row.submitted_level_key,
        }
      : null,
    adminNote: row.admin_note,
    resolvedAt: row.resolved_at?.toISOString() ?? null,
    resolvedBy: row.resolved_by,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * هل يشير التاريخان إلى اللحظة نفسها؟ (`null` يساوي `null`.)
 *
 * المقارنة على اللحظة لا على النصّ: `2026-09-15T00:00:00Z` و
 * `2026-09-15T03:00:00+03:00` نصّان مختلفان للحظة واحدة، وإشعارٌ بـ«تغيّر
 * الموعد» بينهما كذبٌ على الزبون.
 */
function sameInstant(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return new Date(a).getTime() === new Date(b).getTime();
}
