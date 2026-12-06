import type pg from 'pg';
import type { BannerLayout } from '../utils/bannerLayout.js';
import type { BannerRow, GovernorateRow } from '../types/index.js';
import { textOrNull } from '../utils/locale.js';
import { pricedOnly, publiclyVisible, saleOpen } from './catalogRepo.js';

/**
 * منتج وجهة البنر (`destination_value`) — نصٌّ حرّ في القاعدة (لا مفتاح أجنبي)،
 * فيُحوَّل إلى UUID بأمان: نصٌّ ليس معرّفاً لا يُلقي خطأ ولا يطابق منتجاً.
 */
const DESTINATION_PRODUCT_ID = (b: string) =>
  `(CASE WHEN ${b}.destination_value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         THEN ${b}.destination_value::uuid END)`;

/** بنرٌ وجهته منتجٌ محدَّد (لا «منتج» بلا قيمة — لا يقود إلى شيء أصلاً). */
const POINTS_TO_PRODUCT = (b: string) =>
  `(${b}.destination_type = 'product' AND NULLIF(btrim(${b}.destination_value), '') IS NOT NULL)`;

/**
 * [CRITICAL] (100) بنرٌ يقود إلى منتجٍ لا يراه هذا العميل لا يُعرض له — بقاعدة
 * المنتج نفسها لا بقاعدةٍ موازية: يُعرض البنر متى كانت صفحة المنتج ستُفتح لهذا
 * العميل (`publiclyVisible` + `pricedOnly` بترويسة `X-OG-Unpriced`). مخفيٌّ أو
 * مجدولٌ لم يحلّ موعده أو غير موجود ⇒ لا بنر؛ «قريباً» ظاهرٌ لمن يفهمه. البنر
 * وبياناته لا تُمسّ، ويعود من تلقائه حين يظهر المنتج.
 */
const DESTINATION_REACHABLE = (b: string, includeUnpriced: boolean) =>
  `(NOT ${POINTS_TO_PRODUCT(b)} OR EXISTS (
     SELECT 1 FROM products dp
      WHERE dp.id = ${DESTINATION_PRODUCT_ID(b)}
        AND ${publiclyVisible('dp')} AND ${pricedOnly('dp', includeUnpriced)}))`;

/**
 * حال منتج الوجهة للّوحة (100): `null` = الوجهة ليست منتجاً؛ `missing` = لا
 * منتج بهذا المعرّف؛ `not_public` = مخفي أو مجدول لم يظهر (البنر لا يُعرض)؛
 * `coming_soon` = ظاهرٌ بلا شراء (يُعرض للعملاء الأحدث فقط)؛ `visible` = يُباع.
 */
const ADMIN_SELECT = `
  SELECT b.*,
         CASE WHEN NOT ${POINTS_TO_PRODUCT('b')} THEN NULL
              WHEN dp.id IS NULL THEN 'missing'
              WHEN NOT ${publiclyVisible('dp')} THEN 'not_public'
              WHEN NOT ${saleOpen('dp')} OR dp.price IS NULL THEN 'coming_soon'
              ELSE 'visible' END AS destination_product_status
    FROM banners b
    LEFT JOIN products dp ON dp.id = ${DESTINATION_PRODUCT_ID('b')}`;

export type DestinationProductStatus = 'missing' | 'not_public' | 'coming_soon' | 'visible';

/**
 * التمثيل المعتمد للبنر — **مصدر الحقيقة الوحيد** لشكل استجابة البنر.
 *
 * [CRITICAL] كل مسار يعيد بنراً يمرّ من هنا: القائمة والإنشاء والتعديل.
 *
 * كان `create`/`update` يعيدان صفَّ القاعدة الخام (`image_url`،
 * `destination_type`، `is_active`) بينما تعيد القائمة camelCase. أي مستهلك
 * يثق بجواب الإنشاء — لوحة تحكم تعرض النتيجة مباشرةً بدل إعادة الجلب —
 * يقرأ `undefined` في كل حقل، بلا خطأ يكشف السبب. نفس صنف العطل الذي
 * أصاب المنتجات (§20)، على جدول آخر.
 */
export function toBannerDto(row: BannerRow) {
  return {
    id: row.id,
    imageUrl: row.image_url,
    /**
     * [I18N] نصّ البنر عربيٌّ في كل واجهة (2026-11-23، تقاعد المحتوى الكردي).
     * `title`/`subtitle` الزوج القديم و`titleAr`/`subtitleAr` الصريحان —
     * كلاهما العمودان العربيان (`null`/`''` = لا نصّ). `title_ckb`/`subtitle_ckb`
     * باقيان في القاعدة ولا يُقرآن.
     */
    title: textOrNull(row.title),
    subtitle: row.subtitle ?? '',
    titleAr: textOrNull(row.title),
    subtitleAr: textOrNull(row.subtitle),
    /** أين يظهر في الرئيسية: `hero` اللوحة الكبيرة، `promo` الشريط تحتها. */
    placement: row.placement ?? 'promo',
    destinationType: row.destination_type,
    destinationValue: row.destination_value,
    sortOrder: row.sort_order,
    isActive: row.is_active,
    // للّوحة وحدها (100): حال منتج الوجهة — لا يخرج في الرئيسية العامة.
    ...(row.destination_product_status !== undefined
      ? { destinationProductStatus: row.destination_product_status }
      : {}),
    /**
     * موضع صورة بنر البطل وحجمها كما ضبطهما المسؤول (101) — `null` = لم
     * يُضبط شيء، فيرسم التطبيق الموضع الافتراضي كما كان قبل المحرّر.
     */
    artPlacement: toArtPlacement(row),
    /**
     * التصميم الحرّ (105، STEP 93) — `null` = لا تصميم، فيرسم التطبيق الموضع
     * القائم أعلاه. نسخ التطبيق الأقدم لا تقرأ المفتاح فترسم القائم دائماً.
     */
    layout: (row.layout ?? null) as BannerLayout | null,
  };
}

/** موضع صورة البنر: نِسَبٌ لا بكسلات — انظر هجرة 101 لمعنى كل قيمة. */
export type BannerArtPlacement = { x: number; y: number; scale: number };

function toArtPlacement(row: BannerRow): BannerArtPlacement | null {
  if (row.art_x == null || row.art_y == null || row.art_scale == null) return null;
  return { x: Number(row.art_x), y: Number(row.art_y), scale: Number(row.art_scale) };
}

export type BannerDto = ReturnType<typeof toBannerDto>;

export const bannerRepo = {
  async listActive(
    db: pg.Pool | pg.PoolClient,
    placement?: 'hero' | 'promo',
    /** ترويسة `X-OG-Unpriced` (084) — بنر منتجٍ «قريباً» لمن يفهمه وحده. */
    { includeUnpriced = false }: { includeUnpriced?: boolean } = {},
  ) {
    const { rows } = await db.query<BannerRow>(
      `SELECT b.* FROM banners b
        WHERE b.is_active = TRUE ${placement ? 'AND b.placement = $1' : ''}
          AND ${DESTINATION_REACHABLE('b', includeUnpriced)}
        ORDER BY b.sort_order, b.created_at DESC`,
      placement ? [placement] : [],
    );
    return rows.map(toBannerDto);
  },

  async listAll(db: pg.Pool | pg.PoolClient) {
    const { rows } = await db.query<BannerRow>(
      `${ADMIN_SELECT} ORDER BY b.sort_order, b.created_at DESC`,
    );
    return rows.map(toBannerDto);
  },

  /** بنرٌ واحد بتمثيل اللوحة (مع حال منتج الوجهة) — بعد الإنشاء والتعديل. */
  async findAdmin(db: pg.Pool | pg.PoolClient, id: string) {
    const { rows } = await db.query<BannerRow>(`${ADMIN_SELECT} WHERE b.id = $1`, [id]);
    return rows[0] ? toBannerDto(rows[0]) : null;
  },

  async create(
    db: pg.Pool | pg.PoolClient,
    input: {
      imageUrl: string;
      /** نصّ البنر العربي — اختياري، والغياب/`null` = لا نصّ. */
      titleAr?: string | null;
      subtitleAr?: string | null;
      placement?: BannerRow['placement'];
      destinationType: BannerRow['destination_type'];
      destinationValue?: string | null;
      sortOrder?: number;
    },
  ) {
    const { rows } = await db.query<BannerRow>(
      `INSERT INTO banners
         (image_url, title, subtitle,
          placement, destination_type, destination_value, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [
        input.imageUrl,
        input.titleAr ?? null,
        // العمود العربي `NOT NULL DEFAULT ''` منذ 030: الفراغ فيه = «لا سطر».
        input.subtitleAr ?? '',
        input.placement ?? 'promo',
        input.destinationType,
        input.destinationValue ?? null,
        input.sortOrder ?? 0,
      ],
    );
    return toBannerDto(rows[0]!);
  },

  async update(
    db: pg.Pool | pg.PoolClient,
    id: string,
    input: {
      imageUrl?: string;
      titleAr?: string | null;
      subtitleAr?: string | null;
      placement?: BannerRow['placement'];
      destinationType?: BannerRow['destination_type'];
      destinationValue?: string | null;
      sortOrder?: number;
      isActive?: boolean;
      /** غائبٌ = لا تغيير؛ `null` = عودةٌ للموضع الافتراضي؛ قيمةٌ = موضعٌ جديد. */
      artPlacement?: BannerArtPlacement | null;
      /** غائبٌ = لا تغيير؛ `null` = بلا تصميمٍ حرّ؛ قيمةٌ = تصميمٌ تحقّق منه المستدعي. */
      layout?: BannerLayout | null;
    },
  ): Promise<BannerDto | null> {
    const sets: string[] = [];
    const values: unknown[] = [id];
    if (input.imageUrl !== undefined) {
      values.push(input.imageUrl);
      sets.push(`image_url = $${values.length}`);
    }
    // الحقل الغائب لا يُمسّ، و`null` صريحة تمسح النصّ. أعمدة الكردية لا تُكتب.
    if (input.titleAr !== undefined) {
      values.push(input.titleAr);
      sets.push(`title = $${values.length}`);
    }
    if (input.subtitleAr !== undefined) {
      values.push(input.subtitleAr ?? '');
      sets.push(`subtitle = $${values.length}`);
    }

    if (input.placement !== undefined) {
      values.push(input.placement);
      sets.push(`placement = $${values.length}`);
    }
    if (input.destinationType !== undefined) {
      values.push(input.destinationType);
      sets.push(`destination_type = $${values.length}`);
    }
    if (input.destinationValue !== undefined) {
      values.push(input.destinationValue);
      sets.push(`destination_value = $${values.length}`);
    }
    if (input.sortOrder !== undefined) {
      values.push(input.sortOrder);
      sets.push(`sort_order = $${values.length}`);
    }
    if (input.isActive !== undefined) {
      values.push(input.isActive);
      sets.push(`is_active = $${values.length}`);
    }
    // القيم الثلاث تُكتب معاً دائماً (قيد 101): لا موضعٌ نصف محفوظ.
    if (input.artPlacement !== undefined) {
      const art = input.artPlacement;
      for (const [column, value] of [
        ['art_x', art?.x ?? null],
        ['art_y', art?.y ?? null],
        ['art_scale', art?.scale ?? null],
      ] as const) {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      }
    }
    if (input.layout !== undefined) {
      values.push(input.layout === null ? null : JSON.stringify(input.layout));
      sets.push(`layout = $${values.length}::jsonb`);
    }
    if (sets.length === 0) {
      const { rows } = await db.query<BannerRow>('SELECT * FROM banners WHERE id = $1', [id]);
      return rows[0] ? toBannerDto(rows[0]) : null;
    }
    const { rows } = await db.query<BannerRow>(
      `UPDATE banners SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
      values,
    );
    return rows[0] ? toBannerDto(rows[0]) : null;
  },

  async delete(db: pg.Pool | pg.PoolClient, id: string): Promise<boolean> {
    const result = await db.query('DELETE FROM banners WHERE id = $1', [id]);
    return (result.rowCount ?? 0) > 0;
  },
};

/**
 * مدى رسوم المناطق النشطة للمحافظة — `null` حين لا مناطق لها.
 *
 * [CRITICAL] محافظةٌ لها مناطق نشطة (النجف: 3000 و4000) لا يُحتسب رسمها
 * المسطّح (BR-05)، فقائمة المحافظات تعرض هذا المدى لا `deliveryFee`. المدى
 * من الخادم كي تعرض اللوحة والمتجر والتطبيق الرقمين نفسيهما بلا جلبٍ لكل محافظة.
 */
const ZONE_FEE_RANGE = `(SELECT MIN(z.delivery_fee) FROM governorate_zones z
                          WHERE z.governorate_id = g.id AND z.is_active) AS zone_fee_min,
                        (SELECT MAX(z.delivery_fee) FROM governorate_zones z
                          WHERE z.governorate_id = g.id AND z.is_active) AS zone_fee_max`;

type ZoneFeeRange = { zone_fee_min: string | null; zone_fee_max: string | null };

function zoneFeeRange(row: ZoneFeeRange) {
  return {
    zoneFeeMin: row.zone_fee_min === null ? null : Number(row.zone_fee_min),
    zoneFeeMax: row.zone_fee_max === null ? null : Number(row.zone_fee_max),
  };
}

export const governorateRepo = {
  async listActive(db: pg.Pool | pg.PoolClient) {
    const { rows } = await db.query<GovernorateRow & ZoneFeeRange>(
      `SELECT g.*, ${ZONE_FEE_RANGE} FROM governorates g WHERE g.is_active = TRUE ORDER BY g.sort_order, g.name`,
    );
    // `nameCkb` يخرج من هنا وتحسمه الخدمة (`localizeNamed`) — كان مفقوداً
    // فلم تجد الخدمة ما تختاره وبقيت المحافظات عربيةً في الواجهة الكردية.
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      nameCkb: row.name_ckb,
      deliveryFee: Number(row.delivery_fee),
      ...zoneFeeRange(row),
      isActive: row.is_active,
    }));
  },

  /** كل المحافظات للأدمن — النشطة والمعطَّلة، الإدارة تحتاج رؤيتهما معاً. */
  async listAll(db: pg.Pool | pg.PoolClient) {
    const { rows } = await db.query<GovernorateRow & ZoneFeeRange>(
      `SELECT g.*, ${ZONE_FEE_RANGE} FROM governorates g ORDER BY g.is_active DESC, g.sort_order, g.name`,
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      // اللوحة تعدّل الاسم الكردي (اختياري، 2026-10-26) فتحتاج قيمته المحفوظة.
      nameCkb: row.name_ckb,
      deliveryFee: Number(row.delivery_fee),
      ...zoneFeeRange(row),
      isActive: row.is_active,
    }));
  },

  async create(
    db: pg.Pool | pg.PoolClient,
    input: { name: string; nameCkb?: string | null; deliveryFee: number },
  ) {
    const { rows } = await db.query<GovernorateRow>(
      'INSERT INTO governorates (name, name_ckb, delivery_fee) VALUES ($1, $2, $3) RETURNING *',
      [input.name, input.nameCkb ?? null, input.deliveryFee],
    );
    return rows[0]!;
  },

  async update(
    db: pg.Pool | pg.PoolClient,
    id: string,
    input: { name?: string; nameCkb?: string | null; deliveryFee?: number; isActive?: boolean },
  ): Promise<GovernorateRow | null> {
    const sets: string[] = [];
    const values: unknown[] = [id];
    if (input.name !== undefined) {
      values.push(input.name);
      sets.push(`name = $${values.length}`);
    }
    if (input.nameCkb !== undefined) {
      values.push(input.nameCkb);
      sets.push(`name_ckb = $${values.length}`);
    }
    if (input.deliveryFee !== undefined) {
      values.push(input.deliveryFee);
      sets.push(`delivery_fee = $${values.length}`);
    }
    if (input.isActive !== undefined) {
      values.push(input.isActive);
      sets.push(`is_active = $${values.length}`);
    }
    if (sets.length === 0) {
      const { rows } = await db.query<GovernorateRow>('SELECT * FROM governorates WHERE id = $1', [id]);
      return rows[0] ?? null;
    }
    const { rows } = await db.query<GovernorateRow>(
      `UPDATE governorates SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
      values,
    );
    return rows[0] ?? null;
  },

  /**
   * ما يعتمد على المحافظة.
   *
   * الطلبات تُحتسب أولاً: الطلب سجلٌّ تاريخي وحذف محافظته يمزّق سجلّاً
   * محاسبياً مُغلقاً. مناطق التوصيل تُحتسب أيضاً لأنها تنتمي للمحافظة.
   */
  async countDependents(db: pg.Pool | pg.PoolClient, id: string) {
    const { rows } = await db.query<{ orders: string; zones: string }>(
      `SELECT (SELECT COUNT(*)::text FROM orders WHERE governorate_id = $1)        AS orders,
              (SELECT COUNT(*)::text FROM governorate_zones WHERE governorate_id = $1) AS zones`,
      [id],
    );
    return {
      orders: Number(rows[0]?.orders ?? 0),
      zones: Number(rows[0]?.zones ?? 0),
    };
  },

  async delete(db: pg.Pool | pg.PoolClient, id: string): Promise<boolean> {
    const { rowCount } = await db.query('DELETE FROM governorates WHERE id = $1', [id]);
    return (rowCount ?? 0) > 0;
  },
};