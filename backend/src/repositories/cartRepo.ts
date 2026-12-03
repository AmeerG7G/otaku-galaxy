import type pg from 'pg';
import type { CartAdjustment, CartSyncLine } from '../domain/cartSync.js';
import { pairPricedLineTotals } from '../domain/orderPricing.js';
import { CAMPAIGN_OFFER_SQL, publiclyVisible, saleOpen } from './catalogRepo.js';
import { campaignPercent } from '../domain/campaignPricing.js';
import type { CartItemRow } from '../types/index.js';

export interface CartLine {
  id: string;
  productId: string;
  /** اسم المنتج بالعربية — الحقل القديم، باقٍ بمعناه لعملاءٍ أقدم. */
  productName: string;
  /** الاسم العربي صراحةً — المحتوى التجاري عربيٌّ في كل واجهة (2026-11-23). */
  productNameAr: string;
  /** صورة اللون لسطرٍ بلون (087)، وإلا أولى صور المنتج. */
  productImage: string | null;
  /**
   * لون/تصميم السطر (087) — `null` لمنتجٍ بلا خيارات. الاسم بالعربية كاسم المنتج.
   */
  variantId: string | null;
  variantColorName: string | null;
  variantColorNameAr: string | null;
  variantColorHex: string | null;
  /** ما يمثّله الخيار (090) — `null` لسطرٍ بلا خيار. */
  variantKind: 'color' | 'design' | 'size' | null;
  optionValue: string | null;
  quantity: number;
  /**
   * `null` فقط في أسطر الإرسال والمعاينة لمنتجٍ أُزيل سعره (084)؛ العربة التي
   * يراها الزبون (`listItems`) لا تعيد سطراً بلا سعر — التطبيق يقرأ الغائب صفراً.
   *
   * سعر التصميم (096): سعرُه الخاص إن حُدِّد وإلا سعر المنتج — من القاعدة وحدها.
   */
  unitPrice: number | null;
  /**
   * سعر قطعتين من المنتج نفسه (085)؛ `null` = لا عرض. تصميمٌ بسعرٍ خاص (096)
   * لا عرض له (قرار المالك 2026-11-23) — `null` هنا ولا يُحسب في القطعتين.
   */
  pairPrice: number | null;
  /**
   * خصم الحملة الساري الآن على القطعة (102)؛ `null` = لا حملة. `unitPrice` بعده،
   * و`originalUnitPrice` قبله. يتغيّر مع الحملة حتى ساعة الطلب، ثم يُجمَّد فيه.
   */
  campaignDiscount: number | null;
  originalUnitPrice: number | null;
  /** نسبة خصم الحملة على هذا المنتج — معلومةٌ للعرض (`campaignPercent`). */
  campaignPercent: number | null;
  campaignEndsAt: string | null;
  /**
   * مبلغ السطر بعد عرض القطعتين، محسوباً عبر أسطر المنتج كلها في العربة
   * (`pairPricedLineTotals`) — قد يقلّ عن `unitPrice × quantity`. العميل يعرضه
   * كما هو ولا يحسبه.
   */
  lineTotal: number | null;
  /** مخزون اللون لسطرٍ بلون، وإلا مخزون المنتج. */
  stock: number;
  /**
   * ترويج التوصيل على المنتج — تحتاجه السلة والدفع لعرض «خصم التوصيل»
   * قبل الطلب. القيمة معاينة فقط؛ الخادم يعيد حسابها عند الإنشاء.
   */
  hasDeliveryPromo: boolean;
  deliveryPromoAmount: number;
  createdAt: Date;
}

/** يضمن وجود عربة للمستخدم ويعيد معرّفها. */
async function ensureCart(db: pg.Pool | pg.PoolClient, userId: string): Promise<string> {
  await db.query('INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
  const { rows } = await db.query<{ id: string }>('SELECT id FROM carts WHERE user_id = $1', [userId]);
  return rows[0]!.id;
}

/** كل أسطر العربة — المعطَّل منها أيضاً. للإرسال وحده (انظر `listItemsForCheckout`). */
const LINE_FROM = `
  SELECT ci.id, ci.product_id AS "productId", ci.option_value AS "optionValue",
         ci.quantity, ci.created_at AS "createdAt",
         p.name AS "productName",
         COALESCE(pv.stock, p.stock) AS stock,
         -- [CRITICAL] سعر الزبون الآن: سعر التصميم الخاص (096) كما هو، وإلا سعر
         -- المنتج ناقص خصم الحملة الفائزة (102) — من المحلِّل نفسه الذي يقرأ به
         -- الكتالوج والطلب. التصميم بسعرٍ خاص لا يناله الخصم (قرار المالك 2026-12-03).
         CASE WHEN p.price IS NULL THEN NULL
              WHEN pv.price IS NOT NULL THEN pv.price
              ELSE p.price - COALESCE(co.amount, 0) END AS "unitPrice",
         CASE WHEN pv.price IS NULL THEN p.pair_price END AS "pairPrice",
         CASE WHEN pv.price IS NULL AND co.amount IS NOT NULL THEN p.price END AS "originalUnitPrice",
         CASE WHEN pv.price IS NULL THEN co.amount END AS "campaignDiscount",
         CASE WHEN pv.price IS NULL AND co.amount IS NOT NULL THEN co.ends_at END AS "campaignEndsAt",
         p.has_delivery_promo AS "hasDeliveryPromo",
         p.delivery_promo_amount AS "deliveryPromoAmount",
         ci.variant_id AS "variantId", pv.color_name AS "variantColorName",
         pv.color_hex AS "variantColorHex",
         CASE WHEN ci.variant_id IS NULL THEN NULL ELSE p.variant_kind END AS "variantKind",
         COALESCE(pv.image_url,
           (SELECT pi.url FROM product_images pi
            WHERE pi.product_id = p.id ORDER BY pi.sort_order LIMIT 1)) AS "productImage"
  FROM cart_items ci
  JOIN products p ON p.id = ci.product_id
  LEFT JOIN product_variants pv ON pv.id = ci.variant_id
  LEFT JOIN LATERAL ${CAMPAIGN_OFFER_SQL('p')} co ON TRUE
  WHERE ci.cart_id = $1`;

/**
 * العربة المعروضة: لا معطَّل ولا بلا سعر (084)، ولا لونٌ موقوف، ولا سطرٌ بلا
 * لون لمنتجٍ صار بألوان (087) — ما ستُزيله المزامنة لا يُعرض. الإرسال يرى الكل
 * فيرفض بالسبب.
 */
const LINE_SELECT = `${LINE_FROM} AND ${publiclyVisible('p')} AND ${saleOpen('p')} AND p.price IS NOT NULL
  AND (ci.variant_id IS NULL OR pv.is_active)
  AND (ci.variant_id IS NOT NULL
       OR NOT EXISTS (SELECT 1 FROM product_variants x WHERE x.product_id = p.id))`;

function mapLine(row: Record<string, unknown>): CartLine {
  return {
    id: row.id as string,
    productId: row.productId as string,
    productName: row.productName as string,
    productNameAr: row.productName as string,
    productImage: (row.productImage as string | null) ?? null,
    variantId: (row.variantId as string | null) ?? null,
    variantColorName: (row.variantColorName as string | null) ?? null,
    variantColorNameAr: (row.variantColorName as string | null) ?? null,
    variantColorHex: (row.variantColorHex as string | null) ?? null,
    variantKind: (row.variantKind as CartLine['variantKind']) ?? null,
    optionValue: (row.optionValue as string | null) ?? null,
    quantity: Number(row.quantity),
    // `Number(null)` صفر — والصفر سعرٌ لا «بلا سعر».
    unitPrice: row.unitPrice === null ? null : Number(row.unitPrice),
    pairPrice: row.pairPrice === null ? null : Number(row.pairPrice),
    campaignDiscount:
      row.campaignDiscount === null || row.campaignDiscount === undefined ? null : Number(row.campaignDiscount),
    originalUnitPrice:
      row.originalUnitPrice === null || row.originalUnitPrice === undefined ? null : Number(row.originalUnitPrice),
    campaignPercent:
      row.campaignDiscount === null || row.campaignDiscount === undefined || row.originalUnitPrice === null
        ? null
        : campaignPercent(Number(row.campaignDiscount), Number(row.originalUnitPrice)),
    campaignEndsAt: row.campaignEndsAt ? new Date(row.campaignEndsAt as string).toISOString() : null,
    // مبدئي لسطرٍ وحده؛ `withPairTotals` يضبطه حين تُقرأ أسطر العربة معاً.
    lineTotal: row.unitPrice === null ? null : Number(row.unitPrice) * Number(row.quantity),
    stock: Number(row.stock),
    hasDeliveryPromo: row.hasDeliveryPromo === true,
    deliveryPromoAmount: Number(row.deliveryPromoAmount ?? 0),
    createdAt: new Date(row.createdAt as string),
  };
}

/**
 * مبالغ الأسطر بعد عرض «قطعتان بسعر» (085) — على أسطر العربة **معاً**، لأن
 * قطعتين بخيارين من المنتج نفسه عرضٌ واحد. سطرٌ بلا سعر يبقى `null`.
 */
function withPairTotals(lines: CartLine[]): CartLine[] {
  const totals = pairPricedLineTotals(
    lines.flatMap((line) =>
      line.unitPrice === null
        ? []
        : [{
            id: line.id,
            productId: line.productId,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            pairPrice: line.pairPrice,
            createdAt: line.createdAt,
          }],
    ),
  );
  return lines.map((line) => ({ ...line, lineTotal: totals.get(line.id) ?? null }));
}

export const cartRepo = {
  async listItems(db: pg.Pool | pg.PoolClient, userId: string): Promise<CartLine[]> {
    const cartId = await ensureCart(db, userId);
    const { rows } = await db.query<Record<string, unknown>>(`${LINE_SELECT}
      ORDER BY ci.created_at DESC`, [cartId]);
    return withPairTotals(rows.map(mapLine));
  },

  /**
   * أسطر العربة **كلها** بلا قفل — لمعاينة الدفع (`orderService.checkoutQuote`).
   *
   * الأسطر نفسها التي يقرؤها الإرسال (`listItemsForCheckout`) ومنها المعطَّل،
   * فتُبلغ المعاينةُ الزبونَ بما سيرفضه الإنشاء (`PRODUCT_UNAVAILABLE`) بدل أن
   * تُخفيه عنه. القراءة لا تكتب ولا تقفل: المعاينة ليست وعداً.
   */
  async listAllItems(db: pg.Pool | pg.PoolClient, userId: string): Promise<CartLine[]> {
    const cartId = await ensureCart(db, userId);
    const { rows } = await db.query<Record<string, unknown>>(`${LINE_FROM}
      ORDER BY ci.created_at DESC`, [cartId]);
    return withPairTotals(rows.map(mapLine));
  },

  /**
   * يقفل صفّ العربة داخل معاملة ثم يقرأ عناصرها — لإنشاء الطلب وحده.
   *
   * [CRITICAL] بلا هذا القفل كان إرسالان متزامنان (نقرتان سريعتان، أو إعادة
   * إرسال شبكية) يقرآن العربة نفسها معاً، ولا يفصل بينهما إلا قفل صفوف
   * المنتجات — فإن كفى المخزون خرج طلبان بالمبلغ نفسه. مقيسٌ قبل الإصلاح:
   * ثلاثة إرسالات متزامنة ⇒ ثلاثة طلبات. `FOR UPDATE` على صفّ `carts` يجعل
   * الثاني ينتظر الأول حتى يُفرغ العربة داخل معاملته، فيقرأ عربةً فارغة
   * ويُرفض بـ«العربة فارغة» كما لو أرسل متأخّراً.
   *
   * [CRITICAL] يقرأ الأسطر **كلها** — منتجاً عُطِّل أيضاً (CA-14). كان يقرأ
   * بمرشِّح `is_active` فيُسقط السطر المعطَّل من الطلب بصمت، ويمحوه تفريغُ
   * العربة، ويخرج طلبٌ غير الذي زُومن للزبون. الآن يصل السطر إلى فحص
   * `orderService.create` فيُرفض الإرسال بـ`409 PRODUCT_UNAVAILABLE`،
   * والمزامنة التالية تُزيله وتبلّغ الزبون.
   */
  async listItemsForCheckout(tx: pg.PoolClient, userId: string): Promise<CartLine[]> {
    const cartId = await ensureCart(tx, userId);
    await tx.query('SELECT id FROM carts WHERE id = $1 FOR UPDATE', [cartId]);
    const { rows } = await tx.query<Record<string, unknown>>(`${LINE_FROM}
      ORDER BY ci.created_at DESC`, [cartId]);
    return withPairTotals(rows.map(mapLine));
  },

  /**
   * أسطر العربة كما تحتاجها المزامنة (`planCartSync`) — بعد قفل صفّ العربة.
   *
   * [CRITICAL] `FOR UPDATE` نفسه الذي يأخذه الإرسال: مزامنةٌ لا تتداخل مع
   * طلبٍ قيد الإنشاء (يقرأ الأسطر ثم يفرّغها)، ولا مع دمج كميةٍ (`upsertItem`
   * يأخذ `KEY SHARE`). الترتيب بالإضافة — الأقدم يحتفظ بقطعه أولاً.
   */
  async lockForSync(tx: pg.PoolClient, userId: string): Promise<CartSyncLine[]> {
    const cartId = await ensureCart(tx, userId);
    await tx.query('SELECT id FROM carts WHERE id = $1 FOR UPDATE', [cartId]);
    const { rows } = await tx.query<{
      id: string;
      product_id: string;
      name: string;
      option_value: string | null;
      quantity: number;
      stock: number;
      is_active: boolean;
      priced: boolean;
      variant_id: string | null;
      color_name: string | null;
      variant_active: boolean | null;
      has_variants: boolean;
    }>(
      `SELECT ci.id, ci.product_id, p.name, ci.option_value, ci.quantity,
              COALESCE(pv.stock, p.stock) AS stock,
              -- «قابلٌ للبيع الآن» (100): فعّالٌ وظاهرٌ ونافذة بيعه مفتوحة. منتجٌ أُخفي
              -- أو أُعيدت جدولة بيعه بعد الإضافة يُزال كالمعطَّل.
              (${publiclyVisible('p')} AND ${saleOpen('p')}) AS is_active,
              p.price IS NOT NULL AS priced,
              ci.variant_id, pv.color_name, pv.is_active AS variant_active,
              EXISTS (SELECT 1 FROM product_variants x WHERE x.product_id = p.id) AS has_variants
         FROM cart_items ci
         JOIN products p ON p.id = ci.product_id
         LEFT JOIN product_variants pv ON pv.id = ci.variant_id
        WHERE ci.cart_id = $1
        ORDER BY ci.created_at, ci.id`,
      [cartId],
    );
    return rows.map((row) => ({
      id: row.id,
      productId: row.product_id,
      productName: row.name,
      optionValue: row.option_value,
      quantity: Number(row.quantity),
      stock: Number(row.stock),
      isActive: row.is_active,
      priced: row.priced,
      variantId: row.variant_id,
      variantColorName: row.color_name,
      // سطرٌ بلونٍ موقوف، أو بلا لون لمنتجٍ صار بألوان: لا يُشترى كما هو.
      variantSellable: row.variant_id !== null ? row.variant_active === true : !row.has_variants,
    }));
  },

  /** يطبّق خطة المزامنة: صفرٌ يحذف السطر، وغيره يضبط الكمية. */
  async applySync(tx: pg.PoolClient, adjustments: readonly CartAdjustment[]): Promise<void> {
    const removed = adjustments.filter((a) => a.quantity === 0).map((a) => a.lineId);
    if (removed.length > 0) {
      await tx.query('DELETE FROM cart_items WHERE id = ANY($1::uuid[])', [removed]);
    }
    for (const adjustment of adjustments.filter((a) => a.quantity > 0)) {
      await tx.query('UPDATE cart_items SET quantity = $2 WHERE id = $1', [
        adjustment.lineId,
        adjustment.quantity,
      ]);
    }
  },

  /**
   * إضافة/دمج منتج في العربة؛ إن وُجد سطر مطابق تُدمج الكمية.
   *
   * [CRITICAL] القفل `KEY SHARE` على صفّ العربة **في الجملة نفسها**. السطر
   * الجديد يأخذه ضمناً (فحص المفتاح الأجنبي) فينتظر طلباً قيد الإنشاء يمسك
   * العربة `FOR UPDATE` (`listItemsForCheckout`)؛ أمّا الدمج في سطرٍ قائم
   * (`ON CONFLICT … DO UPDATE`) فلا يُدرج صفّاً ولا يفحص مفتاحاً، فكان يلتزم
   * فوراً ثم يمحوه تفريغ العربة: الزيادة لا في الطلب ولا في العربة، بردّ
   * ٢٠٠ (CA-6). بالقفل الصريح ينتظر الدمجُ كالسطر الجديد، ثم يقع على عربة
   * ما بعد الطلب — ترتيبٌ تسلسلي: الطلب ثم الإضافة.
   *
   * الإدراج **يقرأ** من `locked` عمداً: تعبير `WITH` غير المعدِّل لا يُنفَّذ
   * إن لم يُشر إليه، فالقفل بلا إشارة لا يُؤخذ أصلاً.
   */
  async upsertItem(
    db: pg.Pool | pg.PoolClient,
    userId: string,
    input: { productId: string; variantId: string | null; optionValue: string | null; quantity: number },
  ): Promise<CartLine> {
    const cartId = await ensureCart(db, userId);
    const { rows } = await db.query(
      `WITH locked AS (SELECT id FROM carts WHERE id = $1 FOR KEY SHARE)
       INSERT INTO cart_items (cart_id, product_id, variant_id, option_value, quantity)
       SELECT locked.id, $2::uuid, $5::uuid, $3::text, $4::int FROM locked
       ON CONFLICT (cart_id, product_id, variant_id, option_value)
       DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity
       RETURNING *`,
      [cartId, input.productId, input.optionValue, input.quantity, input.variantId],
    );
    const row = rows[0]!;
    // إعادة جلب السطر الكامل.
    const { rows: lineRows } = await db.query<Record<string, unknown>>(
      `${LINE_SELECT} AND ci.id = $2
      ORDER BY ci.created_at DESC`,
      [cartId, row.id],
    );
    return mapLine(lineRows[0]!);
  },

  async findItem(
    db: pg.Pool | pg.PoolClient,
    userId: string,
    itemId: string,
  ): Promise<CartLine | null> {
    const cartId = await ensureCart(db, userId);
    const { rows } = await db.query<Record<string, unknown>>(
      `${LINE_SELECT} AND ci.id = $2
      ORDER BY ci.created_at DESC`,
      [cartId, itemId],
    );
    return rows[0] ? mapLine(rows[0]) : null;
  },

  async updateQuantity(
    db: pg.Pool | pg.PoolClient,
    userId: string,
    itemId: string,
    quantity: number,
  ): Promise<boolean> {
    const cartId = await ensureCart(db, userId);
    const result = await db.query(
      'UPDATE cart_items SET quantity = $3 WHERE id = $1 AND cart_id = $2',
      [itemId, cartId, quantity],
    );
    return (result.rowCount ?? 0) > 0;
  },

  async removeItem(db: pg.Pool | pg.PoolClient, userId: string, itemId: string): Promise<boolean> {
    const cartId = await ensureCart(db, userId);
    const result = await db.query('DELETE FROM cart_items WHERE id = $1 AND cart_id = $2', [itemId, cartId]);
    return (result.rowCount ?? 0) > 0;
  },

  async clear(db: pg.Pool | pg.PoolClient, userId: string): Promise<void> {
    const cartId = await ensureCart(db, userId);
    await db.query('DELETE FROM cart_items WHERE cart_id = $1', [cartId]);
  },
};