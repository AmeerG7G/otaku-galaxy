import { createHash } from 'node:crypto';
import type pg from 'pg';
import { config } from '../config/index.js';
import { withTransaction } from '../database/pool.js';
import { productRepo } from '../repositories/catalogRepo.js';
import { adminAuditRepo } from '../repositories/adminAuditRepo.js';
import { AppError, Errors } from '../utils/errors.js';
import type { AdminProductBulkCreateInput } from '../validators/admin.js';
import { insertProduct } from './adminService.js';

/**
 * إنشاء المنتجات بالجملة (STEP 100، هجرة 108).
 *
 * كل بندٍ منتجٌ مستقلّ عاديّ — `insertProduct` نفسه الذي يمرّ به الإنشاء الفردي،
 * بقيوده وجدولته (`processProductSchedules`) ومخزونه في `products.stock`. لا
 * ألوان ولا تصاميم: هذه ليست ميزة «التصاميم بالجملة» (STEP 86).
 *
 * [CRITICAL] الكل أو لا شيء: الدفعة كلها في معاملةٍ واحدة؛ بندٌ واحد فاشل يُرجع
 * المعاملة كلها فلا تُلتزم دفعةٌ ناقصة. ومفتاح `Idempotency-Key` يُحجز **أول**
 * المعاملة في `product_bulk_batches`: إعادة الطلب بعد ردٍّ ضائع تعيد الدفعة نفسها،
 * وطلبٌ متزامن بالمفتاح نفسه ينتظر على الفهرس الفريد ثم يقرأ ما التُزم.
 */

/** تفصيل خطأٍ لبندٍ بعينه — `index` موضعه في `items` (من الصفر)، و`field` حقله. */
export interface BulkItemIssue {
  index: number | null;
  field: string | null;
  message: string;
}

/** عطلٌ أثناء إدراج بندٍ بعينه — يحمل موضعه ليُترجَم في المتحكّم مع رقم المنتج. */
export class BulkItemFailure extends Error {
  constructor(
    readonly index: number,
    override readonly cause: unknown,
  ) {
    super(`bulk item ${index} failed`);
    this.name = 'BulkItemFailure';
  }
}

export interface BulkCreatedProduct {
  index: number;
  id: string;
  nameAr: string;
}

export interface BulkCreateResult {
  count: number;
  products: BulkCreatedProduct[];
  replayed: boolean;
}

/** رقم المنتج كما يراه المسؤول (١، ٢، …) — أرقامٌ غربية كبقية رسائل اللوحة. */
export const itemLabel = (index: number) => `المنتج ${index + 1}`;

/** خطأ تحقّقٍ بتفاصيل كل البنود المعنية، ورسالته أول مشكلة مع رقم منتجها. */
export function bulkValidationError(issues: BulkItemIssue[]): AppError {
  const first = issues[0];
  const message = first
    ? first.index === null
      ? first.message
      : `${itemLabel(first.index)}: ${first.message}`
    : 'بيانات غير صالحة';
  return new AppError(400, 'VALIDATION_ERROR', message, { items: issues.slice(0, 200) });
}

/**
 * بصمة الطلب بعد التحقق — نفس المدخل يعطي البصمة نفسها مهما كان ترتيب المفاتيح
 * في الجسم الخام (المدقّق يعيد بناء الكائن بترتيب المخطّط).
 */
export function bulkFingerprint(input: AdminProductBulkCreateInput): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

/**
 * المراجع قبل أي إدراج: القسم موجود، وكل صورة **مرفوعةٌ صورةَ منتج** في
 * `media_files`، ولا مرجع صورةٍ يتكرّر بين منتجين (أو داخل المنتج نفسه).
 *
 * الإنشاء الفردي يقبل أي مرجع `/uploads/…` أو https (صورٌ قديمة محفوظة). هنا
 * أضيق عن قصد: ٨٠ منتجاً يُربط كلٌّ بصورته دفعةً واحدة، ومرجعٌ خاطئ أو مكرّر
 * يعني منتجاً بصورة غيره — يُرفض قبل أن يُكتب شيء.
 */
async function assertBulkReferences(tx: pg.PoolClient, input: AdminProductBulkCreateInput) {
  const { rowCount: categoryFound } = await tx.query('SELECT 1 FROM categories WHERE id = $1', [
    input.categoryId,
  ]);
  if (!categoryFound) {
    throw bulkValidationError([{ index: null, field: 'categoryId', message: 'القسم غير موجود' }]);
  }

  const issues: BulkItemIssue[] = [];
  const firstUse = new Map<string, number>();
  const uploadsPrefix = `${config.uploads.publicPath}/`;
  for (const [index, item] of input.items.entries()) {
    for (const [position, url] of item.images.entries()) {
      const field = position === 0 ? 'images.0' : `images.${position}`;
      if (!url.startsWith(uploadsPrefix)) {
        issues.push({ index, field, message: 'الصورة يجب أن تكون مرفوعة من الجهاز' });
        continue;
      }
      const owner = firstUse.get(url);
      if (owner !== undefined) {
        issues.push({
          index,
          field,
          message:
            owner === index
              ? 'الصورة نفسها مكرّرة في معرض هذا المنتج'
              : `الصورة نفسها مستعملة في ${itemLabel(owner)} — لكل منتج صوره`,
        });
        continue;
      }
      firstUse.set(url, index);
    }
  }

  const urls = [...firstUse.keys()];
  if (urls.length > 0) {
    const { rows } = await tx.query<{ url: string; purpose: string }>(
      'SELECT url, purpose FROM media_files WHERE url = ANY($1::text[])',
      [urls],
    );
    const purposeOf = new Map(rows.map((row) => [row.url, row.purpose]));
    for (const [index, item] of input.items.entries()) {
      for (const [position, url] of item.images.entries()) {
        if (firstUse.get(url) !== index) continue; // مرفوضٌ أعلاه (خارجي أو مكرّر)
        const field = `images.${position}`;
        const purpose = purposeOf.get(url);
        if (purpose === undefined) {
          issues.push({ index, field, message: 'الصورة غير موجودة على الخادم — أعد رفعها' });
        } else if (purpose !== 'product') {
          issues.push({ index, field, message: 'هذه الصورة ليست صورة منتج — ارفعها من جديد' });
        }
      }
    }
  }

  if (issues.length > 0) {
    issues.sort((a, b) => (a.index ?? -1) - (b.index ?? -1));
    throw bulkValidationError(issues);
  }
}

async function replay(
  tx: pg.PoolClient,
  productIds: string[],
): Promise<BulkCreateResult> {
  const products: BulkCreatedProduct[] = [];
  for (const [index, id] of productIds.entries()) {
    // منتجٌ حُذف بعد الدفعة يُتخطّى — الإعادة لا تُحييه ولا تُنشئ بديلاً.
    const product = await productRepo.findById(tx, id);
    if (product) products.push({ index, id, nameAr: product.nameAr });
  }
  return { count: products.length, products, replayed: true };
}

export const productBulkService = {
  async createProductsBulk(
    input: AdminProductBulkCreateInput,
    context: { adminId: string; idempotencyKey: string },
  ): Promise<BulkCreateResult> {
    const fingerprint = bulkFingerprint(input);

    return withTransaction(async (tx) => {
      // حجز المفتاح أولاً. متزامنٌ بالمفتاح نفسه ينتظر هنا حتى تُحسم معاملتنا:
      // إن التُزمت لا يُدرج شيئاً ويقرأ دفعتنا؛ وإن تراجعت يُكمل هو.
      const claim = await tx.query(
        `INSERT INTO product_bulk_batches (idempotency_key, admin_id, fingerprint)
         VALUES ($1, $2, $3)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [context.idempotencyKey, context.adminId, fingerprint],
      );
      if (claim.rowCount === 0) {
        const { rows } = await tx.query<{ admin_id: string | null; fingerprint: string; product_ids: string[] }>(
          'SELECT admin_id, fingerprint, product_ids FROM product_bulk_batches WHERE idempotency_key = $1',
          [context.idempotencyKey],
        );
        const existing = rows[0];
        if (!existing || existing.fingerprint !== fingerprint || existing.admin_id !== context.adminId) {
          throw Errors.conflict(
            'مفتاح عدم التكرار مستخدم لدفعةٍ أخرى — أعد فتح صفحة الإنشاء بالجملة',
            'IDEMPOTENCY_KEY_REUSED',
          );
        }
        return replay(tx, existing.product_ids);
      }

      await assertBulkReferences(tx, input);

      const products: BulkCreatedProduct[] = [];
      for (const [index, item] of input.items.entries()) {
        try {
          const product = await insertProduct(tx, {
            nameAr: item.nameAr,
            descriptionAr: item.descriptionAr,
            price: item.price,
            stock: item.stock,
            images: item.images,
            options: [],
            categoryId: input.categoryId,
            subcategoryId: input.subcategoryId ?? null,
            // افتراضيّ صفحة «إضافة منتج» — يسمّي ما يُضاف للمنتج لاحقاً «تصاميم».
            variantKind: 'design',
            isActive: input.isActive ?? true,
            publishAt: input.publishAt ?? null,
            availableForSaleAt: input.availableForSaleAt ?? null,
          });
          products.push({ index, id: product.id, nameAr: product.nameAr });
        } catch (error) {
          throw new BulkItemFailure(index, error);
        }
      }

      const productIds = products.map((product) => product.id);
      await tx.query('UPDATE product_bulk_batches SET product_ids = $2::uuid[] WHERE idempotency_key = $1', [
        context.idempotencyKey,
        productIds,
      ]);
      await adminAuditRepo.record(tx, {
        actorId: context.adminId,
        action: 'product.bulk_create',
        targetType: 'product_bulk_batch',
        targetId: context.idempotencyKey,
        details: {
          count: productIds.length,
          categoryId: input.categoryId,
          subcategoryId: input.subcategoryId ?? null,
          isActive: input.isActive ?? true,
          publishAt: input.publishAt ?? null,
          availableForSaleAt: input.availableForSaleAt ?? null,
          // [NOTE] لا قائمة معرّفات هنا: سجلّ التدقيق يقصّ المصفوفات الطويلة
          // (`scrubSecrets`)، وقائمةٌ مقصوصة بصمت أسوأ من لا قائمة. المعرّفات
          // كاملةً بترتيبها في `product_bulk_batches` بمفتاح `target_id`.
          firstProductId: productIds[0] ?? null,
        },
      });
      return { count: products.length, products, replayed: false };
    });
  },
};
