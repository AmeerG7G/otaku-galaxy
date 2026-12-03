import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/database/pool.js';
import {
  campaignPercent,
  campaignSkipReason,
  campaignStatus,
  nextCampaignState,
} from '../src/domain/campaignPricing.js';
import { api, createAdminUser, createSubAdmin, purgeSubAdmins, purgeTestUsers, registerAndLogin, seedTestCatalog } from './helpers.js';

/**
 * [CRITICAL] «العروض والخصومات» — حملات خصمٍ بمبلغٍ ثابت (هجرة 102).
 *
 * ═══ قرار المالك (2026-12-02) ═══
 * - المبلغ يُطرح من سعر **كل** منتجٍ مشمول على حدة؛ لا تراكم.
 * - لا خصم حملة لمنتجٍ بسعرٍ سابق يدوي، ولا بسعر قطعتين، ولا لمنتجٍ سعره ≤ المبلغ.
 * - التداخل: الأكبر مبلغاً، ثم الأسبق بدءاً، ثم الأسبق إنشاءً.
 * - الطلب يجمّد السعر والخصم والحملة ساعة إنشائه؛ ما يحدث للحملة بعدها لا يمسّه.
 *
 * كل منتجٍ وقسمٍ هنا خاصٌّ بهذا الملف (`TAG`) — حملةٌ على قسمٍ مشترك كانت
 * ستغيّر أسعار ملفّات اختبارٍ أخرى تعمل في الوقت نفسه.
 */

describe('قواعد الحملة الخالصة', () => {
  it('النسبة معلومةٌ لكل منتج: مبلغٌ ÷ السعر الأصلي، مقرّبةً لأقرب عددٍ صحيح', () => {
    expect(campaignPercent(1000, 10000)).toBe(10);
    expect(campaignPercent(1000, 20000)).toBe(5);
    expect(campaignPercent(1000, 5000)).toBe(20);
    // كسور: ٣٣٫٣٣ ← ٣٣، ١٦٫٦٦ ← ١٧، ١٢٫٥ ← ١٣ (نصف لأعلى كـ`Math.round`).
    expect(campaignPercent(1000, 3000)).toBe(33);
    expect(campaignPercent(1000, 6000)).toBe(17);
    expect(campaignPercent(1000, 8000)).toBe(13);
    expect(campaignPercent(1000, 1000)).toBeNull();
    expect(campaignPercent(1000, 0)).toBeNull();
  });

  it('سبب التخطّي بترتيبٍ ثابت، والمؤهَّل null', () => {
    const base = { price: 10000, previousPrice: null, pairPrice: null, isActive: true, excluded: false };
    expect(campaignSkipReason(base, 1000)).toBeNull();
    expect(campaignSkipReason({ ...base, excluded: true }, 1000)).toBe('excluded');
    expect(campaignSkipReason({ ...base, price: null }, 1000)).toBe('unpriced');
    expect(campaignSkipReason({ ...base, previousPrice: 12000 }, 1000)).toBe('manual_offer');
    expect(campaignSkipReason({ ...base, pairPrice: 18000 }, 1000)).toBe('pair_offer');
    expect(campaignSkipReason(base, 10000)).toBe('amount_not_below_price');
    expect(campaignSkipReason(base, 15000)).toBe('amount_not_below_price');
    expect(campaignSkipReason({ ...base, isActive: false }, 1000)).toBe('inactive');
  });

  it('الحالة المعروضة: تبدأ عند البدء تماماً وتنتهي عند الانتهاء تماماً', () => {
    const startsAt = new Date('2026-12-01T10:00:00Z');
    const endsAt = new Date('2026-12-02T10:00:00Z');
    const c = { state: 'published' as const, startsAt, endsAt };
    expect(campaignStatus(c, new Date('2026-12-01T09:59:59.999Z'))).toBe('scheduled');
    expect(campaignStatus(c, startsAt)).toBe('active');
    expect(campaignStatus(c, new Date('2026-12-02T09:59:59.999Z'))).toBe('active');
    expect(campaignStatus(c, endsAt)).toBe('expired');
    expect(campaignStatus({ ...c, endsAt: null }, new Date('2099-01-01T00:00:00Z'))).toBe('active');
    expect(campaignStatus({ ...c, state: 'paused' }, startsAt)).toBe('paused');
    expect(campaignStatus({ ...c, state: 'draft' }, startsAt)).toBe('draft');
    expect(campaignStatus({ ...c, state: 'ended' }, startsAt)).toBe('ended');
  });

  it('الانتقالات المسموحة وحدها', () => {
    expect(nextCampaignState('draft', 'publish')).toBe('published');
    expect(nextCampaignState('draft', 'pause')).toBeNull();
    expect(nextCampaignState('draft', 'end')).toBe('ended');
    expect(nextCampaignState('published', 'pause')).toBe('paused');
    expect(nextCampaignState('published', 'publish')).toBeNull();
    expect(nextCampaignState('published', 'resume')).toBeNull();
    expect(nextCampaignState('paused', 'resume')).toBe('published');
    expect(nextCampaignState('paused', 'end')).toBe('ended');
    for (const action of ['publish', 'pause', 'resume', 'end'] as const) {
      expect(nextCampaignState('ended', action)).toBeNull();
    }
  });
});

describe('[CRITICAL] حملات الخصم من اللوحة إلى الطلب', () => {
  const TAG = `CAMPAIGN ${Date.now()}`;
  let adminToken: string;
  let governorateId: string;
  let categoryId: string;
  let subcategoryId: string;
  let otherCategoryId: string;
  const admin = () => ({ Authorization: `Bearer ${adminToken}` });
  const address = () => ({ fullAddress: 'بغداد، الكرادة', phone: '07700000000' });
  const hour = 3600_000;
  const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

  beforeAll(async () => {
    adminToken = await createAdminUser();
    governorateId = (await seedTestCatalog()).governorateId;
    const cat = await db.query<{ id: string }>(
      `INSERT INTO categories (name, image_url) VALUES ($1, '') RETURNING id`,
      [`${TAG} ميداليات`],
    );
    categoryId = cat.rows[0]!.id;
    const other = await db.query<{ id: string }>(
      `INSERT INTO categories (name, image_url) VALUES ($1, '') RETURNING id`,
      [`${TAG} أخرى`],
    );
    otherCategoryId = other.rows[0]!.id;
    const sub = await db.query<{ id: string }>(
      `INSERT INTO subcategories (category_id, name) VALUES ($1, $2) RETURNING id`,
      [categoryId, `${TAG} فرعي`],
    );
    subcategoryId = sub.rows[0]!.id;
  });

  afterAll(async () => {
    const owned = `(SELECT id FROM products WHERE name LIKE '${TAG}%')`;
    await db.query(`DELETE FROM discount_campaigns WHERE name LIKE '${TAG}%'`);
    await db.query(`DELETE FROM order_items WHERE product_id IN ${owned}`);
    await db.query(`DELETE FROM cart_items WHERE product_id IN ${owned}`);
    await purgeTestUsers();
    await purgeSubAdmins();
    await db.query(`DELETE FROM products WHERE name LIKE '${TAG}%'`);
    await db.query(`DELETE FROM categories WHERE name LIKE '${TAG}%'`);
  });

  async function product(
    name: string,
    price: number | null,
    extra: { previousPrice?: number; pairPrice?: number; sub?: boolean; categoryId?: string; stock?: number } = {},
  ) {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO products (name, description, price, previous_price, pair_price, category_id, subcategory_id, stock)
       VALUES ($1, 'وصف', $2, $3, $4, $5, $6, $7) RETURNING id`,
      [
        `${TAG} ${name}`,
        price,
        extra.previousPrice ?? null,
        extra.pairPrice ?? null,
        extra.categoryId ?? categoryId,
        extra.sub ? subcategoryId : null,
        extra.stock ?? 20,
      ],
    );
    return rows[0]!.id;
  }

  async function campaign(body: Record<string, unknown>, expectStatus = 201) {
    const res = await api
      .post('/api/admin/discount-campaigns')
      .set(admin())
      .send({ name: `${TAG} حملة`, amount: 1000, startsAt: iso(-hour), publish: true, ...body });
    expect(res.status, JSON.stringify(res.body)).toBe(expectStatus);
    return res.body.data;
  }

  const action = (id: string, verb: string) =>
    api.post(`/api/admin/discount-campaigns/${id}/${verb}`).set(admin()).send();

  async function shown(id: string) {
    const res = await api.get(`/api/catalog/products/${id}`).expect(200);
    return res.body.data as {
      price: number;
      previousPrice: number | null;
      discountPercent: number | null;
      campaign: null | { amount: number; originalPrice: number; finalPrice: number; percent: number; endsAt: string | null };
    };
  }

  async function buyer() {
    const user = await registerAndLogin();
    return { Authorization: `Bearer ${user.token}` };
  }

  const placeOrder = (auth: Record<string, string>, body: Record<string, unknown> = {}, key?: string) => {
    const req = api.post('/api/orders').set(auth);
    if (key) req.set('Idempotency-Key', key);
    return req.send({ governorateId, ...address(), ...body });
  };

  it('مبلغٌ ثابت يُطرح من كل منتجٍ على حدة: ١٠٠٠٠←٩٠٠٠، ٢٠٠٠٠←١٩٠٠٠، ٥٠٠٠←٤٠٠٠', async () => {
    const a = await product('A', 10000);
    const b = await product('B', 20000);
    const c = await product('C', 5000);
    const created = await campaign({ productIds: [a, b, c] });
    expect(created).toMatchObject({ amount: 1000, state: 'published', status: 'active', endsAt: null });

    expect(await shown(a)).toMatchObject({
      price: 9000,
      previousPrice: 10000,
      discountPercent: 10,
      campaign: { amount: 1000, originalPrice: 10000, finalPrice: 9000, percent: 10, endsAt: null },
    });
    expect(await shown(b)).toMatchObject({ price: 19000, discountPercent: 5 });
    expect(await shown(c)).toMatchObject({ price: 4000, discountPercent: 20 });
    // الزبون لا يرى اسم الحملة.
    expect(JSON.stringify(await shown(a))).not.toContain(`${TAG} حملة`);
    await action(created.id, 'end').expect(200);
  });

  it('قسمٌ كامل مع استثناء ثلاثة منتجات: المستثنى لا يُخفَّض أبداً', async () => {
    const included = await product('ميدالية 1', 8000);
    const included2 = await product('ميدالية 2', 8000, { sub: true });
    const excluded = [await product('مستثنى 1', 8000), await product('مستثنى 2', 8000), await product('مستثنى 3', 8000)];
    const outside = await product('خارج القسم', 8000, { categoryId: otherCategoryId });
    const created = await campaign({ categoryIds: [categoryId], excludedProductIds: excluded });

    expect((await shown(included)).price).toBe(7000);
    expect((await shown(included2)).price).toBe(7000);
    for (const id of excluded) expect(await shown(id)).toMatchObject({ price: 8000, campaign: null });
    expect((await shown(outside)).price).toBe(8000);

    // القائمة والبحث تقرأ المحلِّل نفسه.
    const list = await api.get('/api/catalog/products').query({ categoryId, limit: 50 }).expect(200);
    const byId = new Map((list.body.data.items as Array<{ id: string; price: number }>).map((p) => [p.id, p.price]));
    expect(byId.get(included)).toBe(7000);
    expect(byId.get(excluded[0]!)).toBe(8000);
    await action(created.id, 'end').expect(200);
  });

  it('القسم الفرعي مع استثناء، والمنتج المنقول إلى قسمٍ آخر يخرج من الحملة', async () => {
    const inSub = await product('في الفرعي', 6000, { sub: true });
    const inSubExcluded = await product('في الفرعي مستثنى', 6000, { sub: true });
    const notInSub = await product('ليس في الفرعي', 6000);
    const created = await campaign({ subcategoryIds: [subcategoryId], excludedProductIds: [inSubExcluded] });
    expect((await shown(inSub)).price).toBe(5000);
    expect((await shown(inSubExcluded)).price).toBe(6000);
    expect((await shown(notInSub)).price).toBe(6000);

    await db.query('UPDATE products SET category_id = $2, subcategory_id = NULL WHERE id = $1', [inSub, otherCategoryId]);
    expect(await shown(inSub)).toMatchObject({ price: 6000, campaign: null });
    await action(created.id, 'end').expect(200);
  });

  it('لا خصم لمنتجٍ بسعرٍ سابق يدوي أو بسعر قطعتين أو سعره ≤ المبلغ — والحملة صالحة لغيره', async () => {
    const manual = await product('يدوي', 9000, { previousPrice: 12000 });
    const pair = await product('قطعتين', 4000, { pairPrice: 7000 });
    const equal = await product('يساوي', 1000);
    const cheaper = await product('أرخص', 800);
    const fine = await product('عادي', 3000);
    const created = await campaign({ productIds: [manual, pair, equal, cheaper, fine] });

    // العرض اليدوي باقٍ كما هو حرفياً.
    expect(await shown(manual)).toMatchObject({ price: 9000, previousPrice: 12000, discountPercent: 25, campaign: null });
    expect(await shown(pair)).toMatchObject({ price: 4000, campaign: null });
    expect(await shown(equal)).toMatchObject({ price: 1000, campaign: null });
    expect(await shown(cheaper)).toMatchObject({ price: 800, campaign: null });
    expect(await shown(fine)).toMatchObject({ price: 2000 });

    // المعاينة تشرح السبب لكل منتج — من الخادم.
    const preview = await api
      .post('/api/admin/discount-campaigns/preview')
      .set(admin())
      .send({ amount: 1000, startsAt: iso(-hour), productIds: [manual, pair, equal, cheaper, fine], campaignId: created.id })
      .expect(200);
    const reasons = Object.fromEntries(
      (preview.body.data.items as Array<{ productId: string; skipReason: string | null }>).map((i) => [i.productId, i.skipReason]),
    );
    expect(reasons).toEqual({
      [manual]: 'manual_offer',
      [pair]: 'pair_offer',
      [equal]: 'amount_not_below_price',
      [cheaper]: 'amount_not_below_price',
      [fine]: null,
    });
    expect(preview.body.data.summary).toMatchObject({ eligible: 1, skipped: 4, excluded: 0 });

    // رفع السعر لاحقاً يجعل المنتج مؤهَّلاً من جديد.
    await db.query('UPDATE products SET price = 1500 WHERE id = $1', [equal]);
    expect((await shown(equal)).price).toBe(500);
    await action(created.id, 'end').expect(200);
  });

  it('حملتان على المنتج نفسه: لا تراكم، الأكبر مبلغاً يفوز، والتعادل للأسبق بدءاً', async () => {
    const id = await product('متداخل', 10000);
    const small = await campaign({ name: `${TAG} صغيرة`, amount: 1000, productIds: [id] });
    const big = await campaign({ name: `${TAG} كبيرة`, amount: 2500, categoryIds: [categoryId], startsAt: iso(-2 * hour) });
    expect(await shown(id)).toMatchObject({ price: 7500, campaign: { amount: 2500 } });

    // المعاينة تبيّن الفائز وسببه.
    const preview = await api
      .post('/api/admin/discount-campaigns/preview')
      .set(admin())
      .send({ amount: 1000, startsAt: iso(-hour), productIds: [id], campaignId: small.id })
      .expect(200);
    expect(preview.body.data.items[0]).toMatchObject({
      skipReason: null,
      overlaps: [expect.objectContaining({ id: big.id, amount: 2500 })],
      winner: { id: big.id, reason: 'larger_amount' },
      currentOffer: { campaignId: big.id, amount: 2500 },
    });

    // تعديلٌ يقلب الفائز: الصغيرة تصير ٢٥٠٠ أيضاً — التعادل للأسبق بدءاً (الكبيرة).
    await api.patch(`/api/admin/discount-campaigns/${small.id}`).set(admin()).send({ amount: 2500 }).expect(200);
    const tie = await db.query<{ campaign_id: string }>(
      `SELECT o.campaign_id FROM products p, product_campaign_offer(p.id, p.category_id, p.subcategory_id,
         p.price, p.previous_price, p.pair_price, now()) o WHERE p.id = $1`,
      [id],
    );
    expect(tie.rows[0]!.campaign_id).toBe(big.id);
    // ثم ٣٠٠٠: الأكبر يفوز.
    await api.patch(`/api/admin/discount-campaigns/${small.id}`).set(admin()).send({ amount: 3000 }).expect(200);
    expect(await shown(id)).toMatchObject({ price: 7000, campaign: { amount: 3000 } });

    // إيقاف الفائزة يعيد الأخرى — لا الصفر ولا الاثنتين معاً.
    await action(small.id, 'pause').expect(200);
    expect((await shown(id)).price).toBe(7500);
    await action(small.id, 'end').expect(200);
    await action(big.id, 'end').expect(200);
    expect(await shown(id)).toMatchObject({ price: 10000, campaign: null, previousPrice: null });
  });

  it('الحدّان في المحلِّل: تبدأ عند البدء تماماً وتنتهي عند الانتهاء تماماً', async () => {
    const id = await product('حدود', 10000);
    const startsAt = new Date(Date.now() + 10 * hour);
    const endsAt = new Date(Date.now() + 20 * hour);
    const created = await campaign({ productIds: [id], startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() });
    expect(created.status).toBe('scheduled');
    // مجدولة: لا خصم الآن ولو كانت منشورة — بلا أي مهمة مجدولة.
    expect((await shown(id)).price).toBe(10000);

    const at = async (when: Date) => {
      const { rows } = await db.query<{ amount: string }>(
        `SELECT o.amount FROM products p, product_campaign_offer(p.id, p.category_id, p.subcategory_id,
           p.price, p.previous_price, p.pair_price, $2::timestamptz) o WHERE p.id = $1`,
        [id, when.toISOString()],
      );
      return rows[0] ? Number(rows[0].amount) : null;
    };
    expect(await at(new Date(startsAt.getTime() - 1))).toBeNull();
    expect(await at(startsAt)).toBe(1000);
    expect(await at(new Date(endsAt.getTime() - 1))).toBe(1000);
    expect(await at(endsAt)).toBeNull();
    await action(created.id, 'end').expect(200);
  });

  it('الدورة: مسودّة ← نشر ← إيقاف ← استئناف ← إنهاء، والمنتهية لا تُعدَّل ولا تُستأنف', async () => {
    const id = await product('دورة', 10000);
    const draft = await campaign({ productIds: [id], publish: false });
    expect(draft.status).toBe('draft');
    expect((await shown(id)).price).toBe(10000);

    await action(draft.id, 'pause').expect(409);
    expect((await action(draft.id, 'publish').expect(200)).body.data.status).toBe('active');
    expect((await shown(id)).price).toBe(9000);
    expect((await action(draft.id, 'pause').expect(200)).body.data.status).toBe('paused');
    expect((await shown(id)).price).toBe(10000);
    expect((await action(draft.id, 'resume').expect(200)).body.data.status).toBe('active');
    expect((await shown(id)).price).toBe(9000);
    expect((await action(draft.id, 'end').expect(200)).body.data.status).toBe('ended');
    expect((await shown(id)).price).toBe(10000);

    for (const verb of ['publish', 'pause', 'resume', 'end']) {
      const res = await action(draft.id, verb);
      expect(res.status, verb).toBe(409);
      expect(res.body.error.code).toBe('CAMPAIGN_INVALID_TRANSITION');
    }
    const edit = await api.patch(`/api/admin/discount-campaigns/${draft.id}`).set(admin()).send({ amount: 500 });
    expect(edit.status).toBe(409);
    expect(edit.body.error.code).toBe('CAMPAIGN_ENDED');
    await action(draft.id, 'nonsense').expect(404);

    const detail = await api.get(`/api/admin/discount-campaigns/${draft.id}`).set(admin()).expect(200);
    expect(detail.body.data.events.map((e: { action: string }) => e.action)).toEqual([
      'ended',
      'resumed',
      'paused',
      'published',
      'created',
    ]);
  });

  it('انتهت نافذتها بالوقت ⇒ «منتهية»، بلا خصم، ولا تُستأنف حتى تُمدَّد', async () => {
    const id = await product('منقضية', 10000);
    const created = await campaign({ productIds: [id], endsAt: iso(hour) });
    expect((await shown(id)).price).toBe(9000);
    // نقلٌ للنافذة إلى الماضي مباشرةً في القاعدة: كأنّ ساعةً مرّت.
    await db.query(
      `UPDATE discount_campaigns SET starts_at = now() - interval '3 hours', ends_at = now() - interval '1 second' WHERE id = $1`,
      [created.id],
    );
    expect((await shown(id)).price).toBe(10000);
    const listed = await api.get('/api/admin/discount-campaigns').set(admin()).expect(200);
    expect(listed.body.data.items.find((c: { id: string }) => c.id === created.id).status).toBe('expired');

    await action(created.id, 'pause').expect(200);
    const resumed = await action(created.id, 'resume');
    expect(resumed.status).toBe(409);
    expect(resumed.body.error.code).toBe('CAMPAIGN_WINDOW_OVER');
    await api.patch(`/api/admin/discount-campaigns/${created.id}`).set(admin()).send({ endsAt: iso(hour) }).expect(200);
    await action(created.id, 'resume').expect(200);
    expect((await shown(id)).price).toBe(9000);
    await action(created.id, 'end').expect(200);
  });

  it('المُدخلات: لا سالب ولا كسر ولا صفر، لا نافذة مقلوبة، لا نطاق فارغ أو غامض، لا حقول مجهولة', async () => {
    const id = await product('تحقق', 10000);
    const bad: Array<[Record<string, unknown>, string?]> = [
      [{ amount: 0, productIds: [id] }],
      [{ amount: -1000, productIds: [id] }],
      [{ amount: 999.5, productIds: [id] }],
      [{ amount: '1000', productIds: [id] }],
      [{ productIds: [] }],
      [{ productIds: [id], excludedProductIds: [id] }],
      [{ productIds: [id], startsAt: iso(2 * hour), endsAt: iso(hour) }],
      [{ productIds: [id], endsAt: iso(-1000) }, 'CAMPAIGN_WINDOW_OVER'],
      [{ productIds: [id], state: 'published' }],
      [{ productIds: [id], createdBy: '00000000-0000-0000-0000-000000000000' }],
      [{ productIds: ['00000000-0000-4000-8000-000000000000'] }, 'CAMPAIGN_PRODUCT_NOT_FOUND'],
      [{ categoryIds: ['00000000-0000-4000-8000-000000000000'] }, 'CAMPAIGN_CATEGORY_NOT_FOUND'],
      [{ productIds: ['not-a-uuid'] }],
    ];
    for (const [body, code] of bad) {
      const res = await api
        .post('/api/admin/discount-campaigns')
        .set(admin())
        .send({ name: `${TAG} سيئة`, amount: 1000, startsAt: iso(-hour), ...body });
      expect(res.status, JSON.stringify(body)).toBe(400);
      if (code) expect(res.body.error.code).toBe(code);
    }
    const { rows } = await db.query(`SELECT 1 FROM discount_campaigns WHERE name = $1`, [`${TAG} سيئة`]);
    expect(rows).toHaveLength(0);
  });

  it('الصلاحيات: الزبون لا يصل، و«العروض» لا يقرأ ولا يكتب، و«المنتجات» يكتب', async () => {
    const customer = await buyer();
    await api.get('/api/admin/discount-campaigns').set(customer).expect(403);
    await api.post('/api/admin/discount-campaigns').set(customer).send({}).expect(403);
    await api.get('/api/admin/discount-campaigns').expect(401);

    const offers = await createSubAdmin(['offers'], { suffix: 9101 });
    const asOffers = { Authorization: `Bearer ${offers.token}` };
    await api.get('/api/admin/discount-campaigns').set(asOffers).expect(403);
    const id = await product('صلاحية', 10000);
    await api
      .post('/api/admin/discount-campaigns')
      .set(asOffers)
      .send({ name: `${TAG} ممنوعة`, amount: 1000, startsAt: iso(-hour), productIds: [id] })
      .expect(403);

    const products = await createSubAdmin(['products'], { suffix: 9102 });
    const res = await api
      .post('/api/admin/discount-campaigns')
      .set({ Authorization: `Bearer ${products.token}` })
      .send({ name: `${TAG} مسموحة`, amount: 1000, startsAt: iso(-hour), productIds: [id] })
      .expect(201);
    expect(res.body.data.state).toBe('draft');
  });

  it('اللوحة تحرّر السعر الأساسي: حفظ المنتج أثناء الحملة لا يخفّضه مرتين', async () => {
    const id = await product('أساسي', 10000);
    const created = await campaign({ productIds: [id] });
    const edit = await api.get(`/api/admin/products/${id}`).set(admin()).expect(200);
    expect(edit.body.data).toMatchObject({ price: 10000, previousPrice: null, campaign: { finalPrice: 9000 } });
    const list = await api.get('/api/admin/products').query({ q: `${TAG} أساسي` }).set(admin()).expect(200);
    expect(list.body.data.items[0]).toMatchObject({ price: 10000 });

    // حفظ النموذج كما فُتح (السعر الأساسي) لا يغيّر شيئاً.
    await api.patch(`/api/admin/products/${id}`).set(admin()).send({ price: edit.body.data.price }).expect(200);
    expect((await db.query('SELECT price FROM products WHERE id = $1', [id])).rows[0].price).toBe('10000.00');
    expect((await shown(id)).price).toBe(9000);
    // تغيير السعر أثناء الحملة: الخصم يُطرح من الجديد.
    await api.patch(`/api/admin/products/${id}`).set(admin()).send({ price: 12000 }).expect(200);
    expect((await shown(id)).price).toBe(11000);
    await action(created.id, 'end').expect(200);
  });

  it('العربة تتبع الحملة: تبدأ ⇒ يُخفَّض السطر، تُوقف ⇒ يعود، والإرسال بالسعر القديم يُرفض', async () => {
    const id = await product('عربة', 10000);
    const other = await product('عربة 2', 4000);
    const auth = await buyer();
    // أُضيف قبل الحملة.
    await api.post('/api/cart').set(auth).send({ productId: id, quantity: 2 }).expect(200);
    await api.post('/api/cart').set(auth).send({ productId: other, quantity: 1 }).expect(200);
    const before = await api.get('/api/cart').set(auth).expect(200);
    const line = (cart: typeof before, pid: string) =>
      (cart.body.data.items as Array<Record<string, unknown>>).find((i) => i.productId === pid)!;
    expect(line(before, id)).toMatchObject({ unitPrice: 10000, campaignDiscount: null, lineTotal: 20000 });

    const created = await campaign({ productIds: [id, other] });
    const during = await api.get('/api/cart').set(auth).expect(200);
    expect(line(during, id)).toMatchObject({
      unitPrice: 9000,
      originalUnitPrice: 10000,
      campaignDiscount: 1000,
      campaignPercent: 10,
      lineTotal: 18000,
    });
    expect(line(during, other)).toMatchObject({ unitPrice: 3000, lineTotal: 3000 });
    const quote = await api.get('/api/orders/checkout-quote').query({ governorateId }).set(auth).expect(200);
    expect(quote.body.data.productsTotal).toBe(21000);

    // الزبون راجع عربته بالسعر المخفَّض، ثم أُوقفت الحملة قبل الإرسال.
    const reviewed = (during.body.data.items as Array<{ productId: string; unitPrice: number }>).map((i) => ({
      productId: i.productId,
      unitPrice: i.unitPrice,
    }));
    await action(created.id, 'pause').expect(200);
    const after = await api.get('/api/cart').set(auth).expect(200);
    expect(line(after, id)).toMatchObject({ unitPrice: 10000, campaignDiscount: null, originalUnitPrice: null, lineTotal: 20000 });
    const stale = await placeOrder(auth, { expectedPrices: reviewed });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('PRODUCT_PRICE_CHANGED');
    // والبصمة كذلك: معاينةٌ أثناء الحملة لا تُقبل بعدها.
    expect(quote.body.data.fingerprint).toEqual(expect.any(String));
    const fingerprint = await placeOrder(auth, { expectedQuote: quote.body.data.fingerprint });
    expect(fingerprint.status).toBe(409);
    expect(fingerprint.body.error.code).toBe('QUOTE_CHANGED');
    // لا طلب أُنشئ.
    const { rows } = await db.query('SELECT 1 FROM order_items WHERE product_id = $1', [id]);
    expect(rows).toHaveLength(0);
    // المراجعة من جديد بالسعر الحالي تنجح بلا حملة.
    const fresh = (after.body.data.items as Array<{ productId: string; unitPrice: number }>).map((i) => ({
      productId: i.productId,
      unitPrice: i.unitPrice,
    }));
    const order = await placeOrder(auth, { expectedPrices: fresh }).expect(201);
    expect(order.body.data.productsTotal).toBe(24000);
    expect(order.body.data.items.every((i: { campaignDiscount: number | null }) => i.campaignDiscount === null)).toBe(true);
    await action(created.id, 'end').expect(200);
  });

  it('[CRITICAL] الطلب يجمّد سعر الحملة: انتهاؤها أو تعديلها بعده لا يغيّر شيئاً', async () => {
    const id = await product('لقطة', 10000);
    const plain = await product('لقطة بلا حملة', 3000, { categoryId: otherCategoryId });
    const created = await campaign({ name: `${TAG} الجمعة`, productIds: [id], endsAt: iso(hour) });
    const auth = await buyer();
    await api.post('/api/cart').set(auth).send({ productId: id, quantity: 3 }).expect(200);
    await api.post('/api/cart').set(auth).send({ productId: plain, quantity: 1 }).expect(200);
    const cart = await api.get('/api/cart').set(auth).expect(200);
    const expectedPrices = (cart.body.data.items as Array<{ productId: string; unitPrice: number }>).map((i) => ({
      productId: i.productId,
      unitPrice: i.unitPrice,
    }));
    // مبالغ العميل لا تُقرأ.
    const res = await placeOrder(auth, { expectedPrices, total: 1, items: [{ productId: id, price: 1 }] }, `camp-${Date.now()}`);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const order = res.body.data;
    expect(order.productsTotal).toBe(27000 + 3000);
    const item = order.items.find((i: { productId: string }) => i.productId === id);
    expect(item).toMatchObject({ price: 9000, campaignDiscount: 1000, originalPrice: 10000, quantity: 3, lineTotal: 27000 });
    expect(item).not.toHaveProperty('campaignName');
    expect(order.items.find((i: { productId: string }) => i.productId === plain)).toMatchObject({
      price: 3000,
      campaignDiscount: null,
      originalPrice: null,
    });

    const snapshot = async () =>
      (
        await db.query<{ price: string; list_price: string; campaign_id: string; campaign_name: string; campaign_discount: string; line_total: string }>(
          'SELECT price, list_price, campaign_id, campaign_name, campaign_discount, line_total FROM order_items WHERE order_id = $1 AND product_id = $2',
          [order.id, id],
        )
      ).rows[0]!;
    expect(await snapshot()).toMatchObject({
      price: '9000.00',
      list_price: '10000.00',
      campaign_id: created.id,
      campaign_name: `${TAG} الجمعة`,
      campaign_discount: '1000.00',
      line_total: '27000.00',
    });

    // بعد الطلب: تعديل المبلغ والاسم، ثم الإنهاء، ثم تغيير سعر المنتج.
    await api
      .patch(`/api/admin/discount-campaigns/${created.id}`)
      .set(admin())
      .send({ amount: 4000, name: `${TAG} اسم جديد` })
      .expect(200);
    await action(created.id, 'end').expect(200);
    await db.query('UPDATE products SET price = 15000 WHERE id = $1', [id]);

    expect(await snapshot()).toMatchObject({ price: '9000.00', campaign_discount: '1000.00', campaign_name: `${TAG} الجمعة` });
    const mine = await api.get(`/api/orders/${order.id}`).set(auth).expect(200);
    expect(mine.body.data).toMatchObject({ productsTotal: 30000, total: order.total });
    expect(mine.body.data.items.find((i: { productId: string }) => i.productId === id)).toMatchObject({
      price: 9000,
      campaignDiscount: 1000,
      originalPrice: 10000,
    });
    const adminView = await api.get(`/api/admin/orders/${order.id}`).set(admin()).expect(200);
    expect(adminView.body.data.items.find((i: { productId: string }) => i.productId === id)).toMatchObject({
      price: 9000,
      campaignDiscount: 1000,
      campaignName: `${TAG} الجمعة`,
      campaignId: created.id,
    });

    // اللقطة لا تُكتب فوقها.
    await expect(
      db.query('UPDATE order_items SET campaign_discount = 2000 WHERE order_id = $1 AND product_id = $2', [order.id, id]),
    ).rejects.toThrow(/immutable/);
    await expect(
      db.query('UPDATE order_items SET price = 1 WHERE order_id = $1 AND product_id = $2', [order.id, id]),
    ).rejects.toThrow(/immutable/);

    // القبول بعد انتهاء الحملة يبقي السعر.
    await api.patch(`/api/admin/orders/${order.id}/status`).set(admin()).send({ status: 'OUT_FOR_DELIVERY' }).expect(200);
    expect(await snapshot()).toMatchObject({ price: '9000.00' });
  });

  it('[CRITICAL] إعادة إرسال المفتاح نفسه بعد انتهاء الحملة تعيد الطلب نفسه لا طلباً جديداً', async () => {
    const id = await product('تكرار', 10000);
    const created = await campaign({ productIds: [id] });
    const auth = await buyer();
    await api.post('/api/cart').set(auth).send({ productId: id, quantity: 1 }).expect(200);
    const key = `camp-dup-${Date.now()}`;
    const first = await placeOrder(auth, {}, key).expect(201);
    await action(created.id, 'end').expect(200);
    const again = await placeOrder(auth, {}, key);
    expect([200, 201]).toContain(again.status);
    expect(again.body.data.id).toBe(first.body.data.id);
    expect(again.body.data.items[0]).toMatchObject({ price: 9000, campaignDiscount: 1000 });
    const { rows } = await db.query('SELECT count(*)::int AS n FROM order_items WHERE product_id = $1', [id]);
    expect(rows[0].n).toBe(1);
  });

  it('[CRITICAL] لقطةٌ غير متّسقة تُسقط الإدراج: list_price = price + campaign_discount', async () => {
    const id = await product('قيد', 10000);
    const { rows: [order] } = await db.query<{ id: string }>(
      `SELECT o.id FROM orders o JOIN order_items oi ON oi.order_id = o.id LIMIT 1`,
    );
    if (!order) return; // لا طلب في القاعدة بعد — الحالات أعلاه تغطّي الإدراج الصحيح.
    await expect(
      db.query(
        `INSERT INTO order_items (order_id, product_id, product_name, price, quantity, line_total,
           campaign_id, campaign_name, campaign_discount)
         VALUES ($1, $2, 'x', 8000, 1, 8000, gen_random_uuid(), 'x', 1000)`,
        [order.id, id],
      ),
    ).rejects.toThrow(/order_items_campaign_snapshot/);
  });

  it('الترتيب بالسعر يتبع السعر الفعلي', async () => {
    const cat = await db.query<{ id: string }>(
      `INSERT INTO categories (name, image_url) VALUES ($1, '') RETURNING id`,
      [`${TAG} ترتيب`],
    );
    const sortCategory = cat.rows[0]!.id;
    const a = await product('ترتيب أ', 5000, { categoryId: sortCategory });
    const b = await product('ترتيب ب', 6000, { categoryId: sortCategory });
    const created = await campaign({ productIds: [b], amount: 2000 });
    const res = await api.get('/api/catalog/products').query({ categoryId: sortCategory, sort: 'price_asc' }).expect(200);
    expect(res.body.data.items.map((p: { id: string; price: number }) => [p.id, p.price])).toEqual([
      [b, 4000],
      [a, 5000],
    ]);
    await action(created.id, 'end').expect(200);
  });

  it('[CRITICAL] التصميم بسعرٍ خاص (096) لا يناله الخصم؛ الوارث يناله — في العربة واللقطة (قرار المالك 2026-12-03)', async () => {
    const id = await product('تصاميم', 10000);
    const design = async (name: string, price: number | null) =>
      (
        await db.query<{ id: string }>(
          `INSERT INTO product_variants (product_id, color_name, image_url, stock, price)
           VALUES ($1, $2, '/uploads/x.png', 10, $3) RETURNING id`,
          [id, name, price],
        )
      ).rows[0]!.id;
    const inheriting = await design('وارث', null);
    const ownPriced = await design('خاص', 15000);
    const created = await campaign({ productIds: [id] });

    const detail = await shown(id);
    expect(detail).toMatchObject({ price: 9000, campaign: { amount: 1000 } });
    const variants = (detail as unknown as { variants: Array<{ id: string; price: number }> }).variants;
    expect(variants.find((v) => v.id === inheriting)!.price).toBe(9000);
    expect(variants.find((v) => v.id === ownPriced)!.price).toBe(15000);

    const auth = await buyer();
    await api.post('/api/cart').set(auth).send({ productId: id, variantId: inheriting, quantity: 1 }).expect(200);
    await api.post('/api/cart').set(auth).send({ productId: id, variantId: ownPriced, quantity: 1 }).expect(200);
    const cart = await api.get('/api/cart').set(auth).expect(200);
    const line = (v: string) =>
      (cart.body.data.items as Array<Record<string, unknown>>).find((i) => i.variantId === v)!;
    expect(line(inheriting)).toMatchObject({ unitPrice: 9000, campaignDiscount: 1000, originalUnitPrice: 10000 });
    expect(line(ownPriced)).toMatchObject({ unitPrice: 15000, campaignDiscount: null, originalUnitPrice: null });

    const order = await placeOrder(auth).expect(201);
    const { rows } = await db.query<{ variant_id: string; price: string; campaign_discount: string | null; campaign_id: string | null }>(
      'SELECT variant_id, price, campaign_discount, campaign_id FROM order_items WHERE order_id = $1',
      [order.body.data.id],
    );
    const snap = (v: string) => rows.find((r) => r.variant_id === v)!;
    expect(snap(inheriting)).toMatchObject({ price: '9000.00', campaign_discount: '1000.00', campaign_id: created.id });
    expect(snap(ownPriced)).toMatchObject({ price: '15000.00', campaign_discount: null, campaign_id: null });
    expect(order.body.data.productsTotal).toBe(24000);
    await action(created.id, 'end').expect(200);
  });

  it('منتجٌ كل تصاميمه بأسعارٍ خاصة: لا شارة حملة ولا خصم', async () => {
    const id = await product('كلها خاصة', 10000);
    await db.query(
      `INSERT INTO product_variants (product_id, color_name, image_url, stock, price)
       VALUES ($1, 'أ', '/uploads/x.png', 5, 12000), ($1, 'ب', '/uploads/x.png', 5, 13000)`,
      [id],
    );
    const created = await campaign({ productIds: [id] });
    const detail = await shown(id);
    expect(detail).toMatchObject({ campaign: null, previousPrice: null });
    await action(created.id, 'end').expect(200);
  });

  it('«قريباً» (100): لا سعر ولا خصم حملة يُكشف قبل فتح البيع، ثم يظهر عند فتحه', async () => {
    const id = await product('قريباً', 10000);
    await db.query(`UPDATE products SET available_for_sale_at = now() + interval '2 days' WHERE id = $1`, [id]);
    const created = await campaign({ productIds: [id] });
    // التطبيق المثبَّت لا يرى منتجاً بلا سعر (084)؛ الموقع يطلبه صراحةً.
    await api.get(`/api/catalog/products/${id}`).expect(404);
    const soon = await api.get(`/api/catalog/products/${id}`).set({ 'X-OG-Unpriced': '1' }).expect(200);
    expect(soon.body.data).toMatchObject({ price: null, previousPrice: null, discountPercent: null, campaign: null });
    await db.query(`UPDATE products SET available_for_sale_at = now() - interval '1 minute' WHERE id = $1`, [id]);
    expect(await shown(id)).toMatchObject({ price: 9000, campaign: { amount: 1000 } });
    await action(created.id, 'end').expect(200);
  });

  it('الخصمان الآخران يُحسبان بعد الحملة: الميلاد/المزيّة على مجموع المنتجات المخفَّض، وترويج التوصيل كما هو', async () => {
    const id = await product('ترويج', 10000);
    await db.query('UPDATE products SET has_delivery_promo = TRUE, delivery_promo_amount = 1500 WHERE id = $1', [id]);
    const created = await campaign({ productIds: [id] });
    const auth = await buyer();
    await api.post('/api/cart').set(auth).send({ productId: id, quantity: 2 }).expect(200);
    const quote = await api.get('/api/orders/checkout-quote').query({ governorateId }).set(auth).expect(200);
    expect(quote.body.data.productsTotal).toBe(18000);
    // ترويج التوصيل: ١٥٠٠ × ٢ مسقوفاً برسوم المحافظة (٤٠٠٠) — لا يتأثّر بالحملة.
    expect(quote.body.data.deliveryDiscount).toBe(3000);
    const order = await placeOrder(auth).expect(201);
    expect(order.body.data).toMatchObject({ productsTotal: 18000, deliveryDiscount: 3000 });
    expect(order.body.data.total).toBe(18000 + 4000 - 3000 - Number(order.body.data.discount));
    await action(created.id, 'end').expect(200);
  });
});
