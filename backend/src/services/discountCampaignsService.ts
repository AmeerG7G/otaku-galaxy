import type pg from 'pg';
import { db, withTransaction } from '../database/pool.js';
import {
  campaignPercent,
  campaignSkipReason,
  campaignStatus,
  nextCampaignState,
  type CampaignAction,
  type CampaignSkipReason,
  type CampaignState,
  type CampaignStatus,
} from '../domain/campaignPricing.js';
import { CAMPAIGN_OFFER_SQL } from '../repositories/catalogRepo.js';
import { Errors } from '../utils/errors.js';
import type {
  CreateDiscountCampaignInput,
  PreviewDiscountCampaignInput,
  UpdateDiscountCampaignInput,
} from '../validators/discountCampaigns.js';

/**
 * «العروض والخصومات» (102) — إدارة الحملات ومعاينتها.
 *
 * [CRITICAL] هذا الملف لا يسعّر منتجاً لزبون. سعر الزبون من المحلِّل الوحيد
 * `product_campaign_offer` عبر `mapProduct`/العربة. هنا: كتابة الحملة ونطاقها،
 * والانتقالات، والمعاينة التي تشرح للمسؤول ما سيحدث بالقواعد نفسها.
 *
 * لا مهمة مجدولة: البدء والانتهاء يُحسمان ساعة القراءة، فحملةٌ تبدأ في الثالثة
 * تخفّض أول طلبٍ بعد الثالثة ولو لم يفتح أحدٌ اللوحة.
 */

type Db = pg.Pool | pg.PoolClient;

interface CampaignRow {
  id: string;
  name: string;
  amount: string;
  starts_at: Date;
  ends_at: Date | null;
  state: CampaignState;
  ended_at: Date | null;
  created_at: Date;
  updated_at: Date;
  created_by_name: string | null;
  db_now: Date;
}

export interface CampaignScope {
  categoryIds: string[];
  subcategoryIds: string[];
  productIds: string[];
  excludedProductIds: string[];
}

function mapCampaign(row: CampaignRow) {
  return {
    id: row.id,
    name: row.name,
    amount: Number(row.amount),
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at ? row.ends_at.toISOString() : null,
    /** ما قرّره المسؤول. */
    state: row.state,
    /** المعروض: المخزَّن + الوقت (مجدولة/نشطة/منتهية مشتقّة). */
    status: campaignStatus(
      { state: row.state, startsAt: row.starts_at, endsAt: row.ends_at },
      row.db_now,
    ) as CampaignStatus,
    endedAt: row.ended_at ? row.ended_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    createdByName: row.created_by_name,
  };
}

const CAMPAIGN_SELECT = `
  SELECT c.*, u.username AS created_by_name, now() AS db_now
    FROM discount_campaigns c
    LEFT JOIN users u ON u.id = c.created_by`;

async function readScope(client: Db, campaignId: string): Promise<CampaignScope> {
  const { rows } = await client.query<{
    kind: string;
    category_id: string | null;
    subcategory_id: string | null;
    product_id: string | null;
  }>(
    `SELECT kind, category_id, subcategory_id, product_id
       FROM discount_campaign_targets WHERE campaign_id = $1 ORDER BY id`,
    [campaignId],
  );
  return {
    categoryIds: rows.filter((r) => r.kind === 'category').map((r) => r.category_id!),
    subcategoryIds: rows.filter((r) => r.kind === 'subcategory').map((r) => r.subcategory_id!),
    productIds: rows.filter((r) => r.kind === 'product').map((r) => r.product_id!),
    excludedProductIds: rows.filter((r) => r.kind === 'exclude').map((r) => r.product_id!),
  };
}

/**
 * يرفض معرّفاً لا وجود له بـ400 صريح — بدل خطأ مفتاحٍ أجنبي غامض، أو نطاقٍ
 * يُحفظ ناقصاً بصمت.
 */
async function assertScopeExists(client: Db, scope: CampaignScope) {
  const checks: Array<[string, string[], string]> = [
    ['categories', scope.categoryIds, 'CAMPAIGN_CATEGORY_NOT_FOUND'],
    ['subcategories', scope.subcategoryIds, 'CAMPAIGN_SUBCATEGORY_NOT_FOUND'],
    ['products', [...scope.productIds, ...scope.excludedProductIds], 'CAMPAIGN_PRODUCT_NOT_FOUND'],
  ];
  for (const [table, ids, code] of checks) {
    if (ids.length === 0) continue;
    const { rows } = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ${table} WHERE id = ANY($1::uuid[])`,
      [ids],
    );
    if (Number(rows[0]!.n) !== new Set(ids).size) {
      throw Errors.badRequest('عنصرٌ في نطاق الحملة غير موجود', code);
    }
  }
}

async function writeScope(client: pg.PoolClient, campaignId: string, scope: CampaignScope) {
  await client.query('DELETE FROM discount_campaign_targets WHERE campaign_id = $1', [campaignId]);
  await client.query(
    `INSERT INTO discount_campaign_targets (campaign_id, kind, category_id, subcategory_id, product_id)
     SELECT $1::uuid, 'category', id, NULL::uuid, NULL::uuid FROM unnest($2::uuid[]) AS id
     UNION ALL SELECT $1::uuid, 'subcategory', NULL::uuid, id, NULL::uuid FROM unnest($3::uuid[]) AS id
     UNION ALL SELECT $1::uuid, 'product', NULL::uuid, NULL::uuid, id FROM unnest($4::uuid[]) AS id
     UNION ALL SELECT $1::uuid, 'exclude', NULL::uuid, NULL::uuid, id FROM unnest($5::uuid[]) AS id`,
    [campaignId, scope.categoryIds, scope.subcategoryIds, scope.productIds, scope.excludedProductIds],
  );
}

async function readCampaign(client: Db, id: string, lock = false) {
  const { rows } = await client.query<CampaignRow>(
    `${CAMPAIGN_SELECT} WHERE c.id = $1${lock ? ' FOR UPDATE OF c' : ''}`,
    [id],
  );
  if (!rows[0]) throw Errors.notFound('الحملة غير موجودة', 'CAMPAIGN_NOT_FOUND');
  return rows[0];
}

async function recordEvent(
  client: pg.PoolClient,
  campaignId: string,
  action: 'created' | 'updated' | 'published' | 'paused' | 'resumed' | 'ended',
  actorId: string | null,
) {
  const row = await readCampaign(client, campaignId);
  const scope = await readScope(client, campaignId);
  const { db_now: _now, created_by_name: _name, ...stored } = row;
  await client.query(
    `INSERT INTO discount_campaign_events (campaign_id, action, actor_id, snapshot)
     VALUES ($1, $2, $3, $4)`,
    [campaignId, action, actorId, JSON.stringify({ ...stored, scope })],
  );
}

/**
 * نشرٌ أو استئنافٌ لحملةٍ انقضت نافذتها لا يفعل شيئاً — يُرفض بسببه بدل حالةٍ
 * «منشورة» لا تخفّض شيئاً. التمديد بتعديل الانتهاء أولاً.
 */
function assertWindowOpen(row: CampaignRow) {
  if (row.ends_at !== null && row.ends_at.getTime() <= row.db_now.getTime()) {
    throw Errors.conflict('انتهى موعد هذه الحملة — مدّد تاريخ الانتهاء أولاً', 'CAMPAIGN_WINDOW_OVER');
  }
}

export interface PreviewItem {
  productId: string;
  name: string;
  imageUrl: string | null;
  categoryName: string | null;
  subcategoryName: string | null;
  isActive: boolean;
  /** كيف دخل المنتج النطاق: فردياً، أو بقسمه الفرعي، أو بقسمه. */
  includedVia: 'product' | 'subcategory' | 'category' | null;
  excluded: boolean;
  originalPrice: number | null;
  previousPrice: number | null;
  pairPrice: number | null;
  /** `null` = مؤهَّل لخصم هذه الحملة. */
  skipReason: CampaignSkipReason | null;
  /** السعر بعد خصم **هذه** الحملة لو فازت؛ `null` لغير المؤهَّل. */
  finalPrice: number | null;
  percent: number | null;
  /** حملاتٌ منشورة أخرى تشمله في نافذةٍ تتقاطع مع هذه. */
  overlaps: Array<{ id: string; name: string; amount: number; startsAt: string; endsAt: string | null }>;
  /**
   * أيّ حملةٍ تفوز إن اجتمعت الحملات المتداخلة — بالقاعدة نفسها في المحلِّل:
   * الأكبر مبلغاً، ثم الأسبق بدءاً، ثم الأسبق إنشاءً.
   */
  winner: { id: string | null; name: string | null; reason: 'only' | 'larger_amount' | 'earlier_start' | 'earlier_created' } | null;
  /** الحملة التي تخفّضه **الآن** فعلاً (من المحلِّل)، إن وُجدت. */
  currentOffer: { campaignId: string; amount: number } | null;
}

/** سقف المعاينة: قسمٌ كبير لا يعيد آلاف الصفوف للوحة. */
export const PREVIEW_LIMIT = 1000;

async function preview(client: Db, input: PreviewDiscountCampaignInput & { createdAt?: Date }) {
  const scope: CampaignScope = {
    categoryIds: input.categoryIds,
    subcategoryIds: input.subcategoryIds,
    productIds: input.productIds,
    excludedProductIds: input.excludedProductIds,
  };
  const { rows } = await client.query<{
    id: string;
    name: string;
    price: string | null;
    previous_price: string | null;
    pair_price: string | null;
    is_active: boolean;
    category_name: string | null;
    subcategory_name: string | null;
    image_url: string | null;
    via: 'product' | 'subcategory' | 'category' | null;
    excluded: boolean;
    offer_campaign_id: string | null;
    offer_amount: string | null;
    total: string;
  }>(
    `SELECT p.id, p.name, p.price, p.previous_price, p.pair_price, p.is_active,
            c.name AS category_name, s.name AS subcategory_name,
            (SELECT pi.url FROM product_images pi WHERE pi.product_id = p.id
              ORDER BY pi.sort_order LIMIT 1) AS image_url,
            CASE WHEN p.id = ANY($3::uuid[]) THEN 'product'
                 WHEN p.subcategory_id = ANY($2::uuid[]) THEN 'subcategory'
                 WHEN p.category_id = ANY($1::uuid[]) THEN 'category' END AS via,
            p.id = ANY($4::uuid[]) AS excluded,
            o.campaign_id AS offer_campaign_id, o.amount AS offer_amount,
            count(*) OVER ()::text AS total
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN subcategories s ON s.id = p.subcategory_id
       LEFT JOIN LATERAL ${CAMPAIGN_OFFER_SQL('p')} o ON TRUE
      WHERE p.id = ANY($3::uuid[]) OR p.subcategory_id = ANY($2::uuid[])
         OR p.category_id = ANY($1::uuid[]) OR p.id = ANY($4::uuid[])
      ORDER BY (p.id = ANY($4::uuid[])), p.name, p.id
      LIMIT ${PREVIEW_LIMIT}`,
    [scope.categoryIds, scope.subcategoryIds, scope.productIds, scope.excludedProductIds],
  );
  const ids = rows.map((r) => r.id);

  // الحملات المنشورة الأخرى التي تشمل هذه المنتجات في نافذةٍ تتقاطع مع نافذة
  // هذه الحملة — شرط الشمول والاستثناء نفسه في المحلِّل.
  const { rows: overlapRows } = ids.length === 0
    ? { rows: [] as Array<{ product_id: string; id: string; name: string; amount: string; starts_at: Date; ends_at: Date | null; created_at: Date }> }
    : await client.query<{
        product_id: string;
        id: string;
        name: string;
        amount: string;
        starts_at: Date;
        ends_at: Date | null;
        created_at: Date;
      }>(
        `SELECT p.id AS product_id, c.id, c.name, c.amount, c.starts_at, c.ends_at, c.created_at
           FROM products p
           JOIN discount_campaigns c
             ON c.state = 'published'
            AND ($2::uuid IS NULL OR c.id <> $2)
            AND (c.ends_at IS NULL OR c.ends_at > now())
            AND (c.ends_at IS NULL OR c.ends_at > $3)
            AND ($4::timestamptz IS NULL OR c.starts_at < $4)
          WHERE p.id = ANY($1::uuid[])
            AND EXISTS (
              SELECT 1 FROM discount_campaign_targets t
               WHERE t.campaign_id = c.id
                 AND ((t.kind = 'product' AND t.product_id = p.id)
                   OR (t.kind = 'category' AND t.category_id = p.category_id)
                   OR (t.kind = 'subcategory' AND t.subcategory_id = p.subcategory_id)))
            AND NOT EXISTS (
              SELECT 1 FROM discount_campaign_targets x
               WHERE x.campaign_id = c.id AND x.kind = 'exclude' AND x.product_id = p.id)
          ORDER BY c.amount DESC, c.starts_at, c.created_at, c.id`,
        [ids, input.campaignId, input.startsAt, input.endsAt],
      );
  const overlapsByProduct = new Map<string, typeof overlapRows>();
  for (const row of overlapRows) {
    const list = overlapsByProduct.get(row.product_id) ?? [];
    list.push(row);
    overlapsByProduct.set(row.product_id, list);
  }

  const selfStarts = new Date(input.startsAt);
  const selfCreated = input.createdAt ?? new Date(8.64e15);
  const items: PreviewItem[] = rows.map((row) => {
    const originalPrice = row.price === null ? null : Number(row.price);
    const previousPrice = row.previous_price === null ? null : Number(row.previous_price);
    const pairPrice = row.pair_price === null ? null : Number(row.pair_price);
    const skipReason = campaignSkipReason(
      { price: originalPrice, previousPrice, pairPrice, isActive: row.is_active, excluded: row.excluded },
      input.amount,
    );
    // المتداخلة لا تعني شيئاً لمنتجٍ لا تخفّضه هذه الحملة أصلاً — لكنها تُعرض.
    const overlaps = (overlapsByProduct.get(row.id) ?? []).filter(
      (o) => originalPrice !== null && Number(o.amount) < originalPrice,
    );
    let winner: PreviewItem['winner'] = null;
    if (skipReason === null || skipReason === 'inactive') {
      const top = overlaps[0];
      if (!top) {
        winner = { id: input.campaignId, name: null, reason: 'only' };
      } else {
        const topAmount = Number(top.amount);
        const selfWins =
          input.amount !== topAmount
            ? input.amount > topAmount
            : selfStarts.getTime() !== top.starts_at.getTime()
              ? selfStarts.getTime() < top.starts_at.getTime()
              : selfCreated.getTime() < top.created_at.getTime();
        const reason =
          input.amount !== topAmount
            ? 'larger_amount'
            : selfStarts.getTime() !== top.starts_at.getTime()
              ? 'earlier_start'
              : 'earlier_created';
        winner = selfWins
          ? { id: input.campaignId, name: null, reason }
          : { id: top.id, name: top.name, reason };
      }
    }
    return {
      productId: row.id,
      name: row.name,
      imageUrl: row.image_url,
      categoryName: row.category_name,
      subcategoryName: row.subcategory_name,
      isActive: row.is_active,
      includedVia: row.via,
      excluded: row.excluded,
      originalPrice,
      previousPrice,
      pairPrice,
      skipReason,
      finalPrice: skipReason === null && originalPrice !== null ? originalPrice - input.amount : null,
      percent: skipReason === null && originalPrice !== null ? campaignPercent(input.amount, originalPrice) : null,
      overlaps: overlaps.map((o) => ({
        id: o.id,
        name: o.name,
        amount: Number(o.amount),
        startsAt: o.starts_at.toISOString(),
        endsAt: o.ends_at ? o.ends_at.toISOString() : null,
      })),
      winner,
      currentOffer:
        row.offer_campaign_id && row.offer_amount !== null
          ? { campaignId: row.offer_campaign_id, amount: Number(row.offer_amount) }
          : null,
    };
  });
  const total = rows[0] ? Number(rows[0].total) : 0;
  return {
    items,
    total,
    truncated: total > rows.length,
    summary: {
      covered: items.filter((i) => !i.excluded).length,
      eligible: items.filter((i) => i.skipReason === null).length,
      excluded: items.filter((i) => i.excluded).length,
      skipped: items.filter((i) => !i.excluded && i.skipReason !== null).length,
      losesToOther: items.filter(
        (i) => i.skipReason === null && i.winner !== null && i.winner.id !== input.campaignId,
      ).length,
    },
  };
}

async function scopeNames(client: Db, scope: CampaignScope) {
  const [cats, subs, prods] = await Promise.all([
    client.query<{ id: string; name: string }>(
      'SELECT id, name FROM categories WHERE id = ANY($1::uuid[]) ORDER BY sort_order, name',
      [scope.categoryIds],
    ),
    client.query<{ id: string; name: string; category_name: string }>(
      `SELECT s.id, s.name, c.name AS category_name FROM subcategories s
         JOIN categories c ON c.id = s.category_id
        WHERE s.id = ANY($1::uuid[]) ORDER BY c.sort_order, s.sort_order, s.name`,
      [scope.subcategoryIds],
    ),
    client.query<{ id: string; name: string; price: string | null }>(
      'SELECT id, name, price FROM products WHERE id = ANY($1::uuid[]) ORDER BY name',
      [[...scope.productIds, ...scope.excludedProductIds]],
    ),
  ]);
  const product = (id: string) => {
    const row = prods.rows.find((p) => p.id === id);
    return { id, name: row?.name ?? null, price: row?.price == null ? null : Number(row.price) };
  };
  return {
    categories: cats.rows,
    subcategories: subs.rows.map((s) => ({ id: s.id, name: s.name, categoryName: s.category_name })),
    products: scope.productIds.map(product),
    excludedProducts: scope.excludedProductIds.map(product),
  };
}

export const discountCampaignsService = {
  async list() {
    const { rows } = await db.query<CampaignRow & { targets: string; excludes: string }>(
      `SELECT c.*, u.username AS created_by_name, now() AS db_now,
              (SELECT count(*) FROM discount_campaign_targets t
                WHERE t.campaign_id = c.id AND t.kind <> 'exclude')::text AS targets,
              (SELECT count(*) FROM discount_campaign_targets t
                WHERE t.campaign_id = c.id AND t.kind = 'exclude')::text AS excludes
         FROM discount_campaigns c
         LEFT JOIN users u ON u.id = c.created_by
        ORDER BY (c.state = 'ended'), c.starts_at DESC, c.created_at DESC`,
    );
    return rows.map((row) => ({
      ...mapCampaign(row),
      targetCount: Number(row.targets),
      excludedCount: Number(row.excludes),
    }));
  },

  async get(id: string) {
    const row = await readCampaign(db, id);
    const scope = await readScope(db, id);
    const [names, events] = await Promise.all([
      scopeNames(db, scope),
      db.query<{ action: string; created_at: Date; actor_name: string | null }>(
        `SELECT e.action, e.created_at, u.username AS actor_name
           FROM discount_campaign_events e LEFT JOIN users u ON u.id = e.actor_id
          WHERE e.campaign_id = $1 ORDER BY e.created_at DESC, e.id DESC LIMIT 50`,
        [id],
      ),
    ]);
    return {
      ...mapCampaign(row),
      scope,
      scopeNames: names,
      events: events.rows.map((e) => ({
        action: e.action,
        at: e.created_at.toISOString(),
        actorName: e.actor_name,
      })),
    };
  },

  async create(input: CreateDiscountCampaignInput, actorId: string) {
    const id = await withTransaction(async (tx) => {
      const scope: CampaignScope = {
        categoryIds: input.categoryIds,
        subcategoryIds: input.subcategoryIds,
        productIds: input.productIds,
        excludedProductIds: input.excludedProductIds,
      };
      await assertScopeExists(tx, scope);
      if (input.endsAt !== null) {
        const { rows } = await tx.query<{ past: boolean }>('SELECT $1::timestamptz <= now() AS past', [
          input.endsAt,
        ]);
        if (rows[0]!.past) {
          throw Errors.badRequest('موعد الانتهاء مضى', 'CAMPAIGN_WINDOW_OVER');
        }
      }
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO discount_campaigns (name, amount, starts_at, ends_at, state, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`,
        [input.name, input.amount, input.startsAt, input.endsAt, input.publish ? 'published' : 'draft', actorId],
      );
      const campaignId = rows[0]!.id;
      await writeScope(tx, campaignId, scope);
      await recordEvent(tx, campaignId, 'created', actorId);
      if (input.publish) await recordEvent(tx, campaignId, 'published', actorId);
      return campaignId;
    });
    return this.get(id);
  },

  /**
   * تعديل حملة — ولو كانت نشطة: العربات تُعيد التسعير عند المزامنة التالية،
   * والإرسال يقارن بالسعر الحالي فيرفض ما راجعه الزبون بالسعر القديم (409).
   * الطلبات القائمة لا تتأثّر: لقطتها مجمَّدة. المنتهية يدوياً لا تُعدَّل.
   */
  async update(id: string, input: UpdateDiscountCampaignInput, actorId: string) {
    await withTransaction(async (tx) => {
      const row = await readCampaign(tx, id, true);
      if (row.state === 'ended') {
        throw Errors.conflict('الحملة منتهية — لا تُعدَّل', 'CAMPAIGN_ENDED');
      }
      const current = await readScope(tx, id);
      const scope: CampaignScope = {
        categoryIds: input.categoryIds ?? current.categoryIds,
        subcategoryIds: input.subcategoryIds ?? current.subcategoryIds,
        productIds: input.productIds ?? current.productIds,
        excludedProductIds: input.excludedProductIds ?? current.excludedProductIds,
      };
      if (scope.categoryIds.length + scope.subcategoryIds.length + scope.productIds.length === 0) {
        throw Errors.badRequest('اختر قسماً أو قسماً فرعياً أو منتجاً واحداً على الأقل', 'CAMPAIGN_SCOPE_EMPTY');
      }
      const excluded = new Set(scope.excludedProductIds);
      if (scope.productIds.some((p) => excluded.has(p))) {
        throw Errors.badRequest('منتجٌ لا يكون مشمولاً ومستثنى في الحملة نفسها', 'CAMPAIGN_SCOPE_AMBIGUOUS');
      }
      const startsAt = input.startsAt ?? row.starts_at.toISOString();
      const endsAt = input.endsAt !== undefined ? input.endsAt : row.ends_at?.toISOString() ?? null;
      if (endsAt !== null && Date.parse(endsAt) <= Date.parse(startsAt)) {
        throw Errors.badRequest('الانتهاء يجب أن يكون بعد البدء', 'CAMPAIGN_WINDOW_INVALID');
      }
      if (input.endsAt !== undefined && input.endsAt !== null && Date.parse(input.endsAt) <= row.db_now.getTime()) {
        throw Errors.badRequest('موعد الانتهاء مضى — لإيقاف الحملة الآن استعمل «إنهاء»', 'CAMPAIGN_WINDOW_OVER');
      }
      await assertScopeExists(tx, scope);
      await tx.query(
        `UPDATE discount_campaigns
            SET name = $2, amount = $3, starts_at = $4, ends_at = $5, updated_by = $6
          WHERE id = $1`,
        [id, input.name ?? row.name, input.amount ?? Number(row.amount), startsAt, endsAt, actorId],
      );
      const scopeChanged =
        input.categoryIds !== undefined ||
        input.subcategoryIds !== undefined ||
        input.productIds !== undefined ||
        input.excludedProductIds !== undefined;
      if (scopeChanged) await writeScope(tx, id, scope);
      await recordEvent(tx, id, 'updated', actorId);
    });
    return this.get(id);
  },

  async transition(id: string, action: CampaignAction, actorId: string) {
    await withTransaction(async (tx) => {
      const row = await readCampaign(tx, id, true);
      const next = nextCampaignState(row.state, action);
      if (next === null) {
        throw Errors.conflict('لا يمكن هذا الفعل في حالة الحملة الحالية', 'CAMPAIGN_INVALID_TRANSITION');
      }
      if (next === 'published') assertWindowOpen(row);
      await tx.query(
        `UPDATE discount_campaigns
            SET state = $2, updated_by = $3,
                ended_at = CASE WHEN $2 = 'ended' THEN now() ELSE NULL END
          WHERE id = $1`,
        [id, next, actorId],
      );
      const event = (
        { publish: 'published', pause: 'paused', resume: 'resumed', end: 'ended' } as const
      )[action];
      await recordEvent(tx, id, event, actorId);
    });
    return this.get(id);
  },

  async preview(input: PreviewDiscountCampaignInput) {
    let createdAt: Date | undefined;
    if (input.campaignId) {
      const row = await readCampaign(db, input.campaignId);
      createdAt = row.created_at;
    }
    return preview(db, { ...input, ...(createdAt ? { createdAt } : {}) });
  },
};
