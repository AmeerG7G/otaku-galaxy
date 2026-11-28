import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '../src/database/pool.js';
import { CATALOG_UNPRICED_HEADER } from '../src/controllers/catalogController.js';
import { runProductScheduleCycle } from '../src/jobs/productScheduleJob.js';
import { restockService } from '../src/services/restockService.js';
import { PARAM_TEMPLATES } from '../src/domain/notificationTemplates.js';
import { api, createAdminUser, purgeTestUsers, registerAndLogin, seedTestCatalog } from './helpers.js';

/**
 * [CRITICAL] جدولة الظهور والبيع (100، STEP 90).
 *
 *   مخفي/مجدول ── publish_at ──▶ «قريباً» ── available_for_sale_at ──▶ يُباع (متى اكتملت الشروط)
 *
 * الظهور والبيع يُحسمان وقت الاستعلام بساعة القاعدة؛ «مرور الوقت» هنا تحريكُ
 * الموعد إلى الماضي في القاعدة (`UPDATE … = now() - …`) — الأثر نفسه بلا انتظار.
 * المهمة تسجّل الانتقال مرةً واحدة، وتنبّه حين يتعذّر فتح البيع، وتبلّغ المنتظرين.
 */
describe('[CRITICAL] جدولة ظهور المنتج وطرحه للبيع', () => {
  const TAG = `SCHED ${Date.now()}`;
  let catalog: Awaited<ReturnType<typeof seedTestCatalog>>;
  let adminToken: string;
  const admin = () => ({ Authorization: `Bearer ${adminToken}` });
  const optIn = { [CATALOG_UNPRICED_HEADER]: '1' };
  const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  /** موعد بغداد كما ترسله اللوحة: ٢٠٢٧-٠٢-٢٣ ٠٩:٠٠ +03:00. */
  const BAGHDAD_SALE = '2027-02-23T09:00:00+03:00';

  beforeAll(async () => {
    catalog = await seedTestCatalog();
    adminToken = await createAdminUser();
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    const owned = `(SELECT id FROM products WHERE name LIKE '${TAG}%')`;
    await db.query(`DELETE FROM order_items WHERE product_id IN ${owned}`);
    await db.query(`DELETE FROM cart_items WHERE product_id IN ${owned}`);
    await db.query(`DELETE FROM favorites WHERE product_id IN ${owned}`);
    await db.query(`DELETE FROM restock_subscriptions WHERE product_id IN ${owned}`);
    await db.query(`DELETE FROM restock_variant_subscriptions WHERE product_id IN ${owned}`);
    await db.query(`DELETE FROM notifications WHERE product_id IN ${owned}`);
    await purgeTestUsers();
    await db.query(`DELETE FROM products WHERE name LIKE '${TAG}%'`);
  });

  async function create(name: string, overrides: Record<string, unknown> = {}) {
    const res = await api
      .post('/api/admin/products')
      .set(admin())
      .send({
        nameAr: `${TAG} ${name}`,
        descriptionAr: 'وصف',
        price: 5000,
        categoryId: catalog.categoryId,
        stock: 5,
        images: ['/uploads/scheduled.webp'],
        options: [],
        isSelected: true,
        ...overrides,
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.data as Record<string, unknown> & { id: string };
  }

  /** «يمرّ الوقت»: الموعدان إلى الماضي بالترتيب الذي يحفظ قيد البيع-بعد-الظهور. */
  async function elapse(id: string, which: 'publish' | 'both') {
    await db.query(
      `UPDATE products
          SET publish_at = now() - interval '2 minutes',
              available_for_sale_at = CASE WHEN $2 THEN now() - interval '1 minute' ELSE available_for_sale_at END
        WHERE id = $1`,
      [id, which === 'both'],
    );
  }

  const listIds = async (headers: Record<string, string> = optIn) =>
    ((await api.get('/api/catalog/products').query({ limit: 50, selected: 'true' }).set(headers).expect(200)).body
      .data.items as Array<{ id: string }>).map((p) => p.id);
  const searchIds = async (headers: Record<string, string> = optIn) =>
    ((await api.get('/api/catalog/products/search').query({ q: TAG, limit: 50 }).set(headers).expect(200)).body
      .data.items as Array<{ id: string }>).map((p) => p.id);
  const events = async (id: string) =>
    (
      await db.query<{ kind: string; status: string; reasons: string[]; attempts: number; resolved_at: Date | null }>(
        'SELECT kind, status, reasons, attempts, resolved_at FROM product_schedule_events WHERE product_id = $1 ORDER BY id',
        [id],
      )
    ).rows;

  async function buyer() {
    const user = await registerAndLogin();
    return { ...user, auth: { Authorization: `Bearer ${user.token}`, ...optIn } };
  }

  it('١. المخفي والمجدول لا يصلان أي مسارٍ عام — قائمة، بحث، تفاصيل، رئيسية، مفضلة، عربة، توفّر', async () => {
    const draft = await create('مسودة', { isActive: false, price: null });
    const scheduled = await create('مجدول', { publishAt: inHours(24), availableForSaleAt: inHours(48), price: null });
    expect(draft.lifecycle).toBe('hidden');
    expect(scheduled.lifecycle).toBe('scheduled');
    const user = await buyer();

    for (const p of [draft, scheduled]) {
      for (const headers of [{}, optIn]) {
        expect(await listIds(headers)).not.toContain(p.id);
        expect(await searchIds(headers)).not.toContain(p.id);
        await api.get(`/api/catalog/products/${p.id}`).set(headers).expect(404);
      }
      const home = (await api.get('/api/catalog/home').set(optIn).expect(200)).body.data;
      for (const list of [home.selectedProducts, home.offers, home.discover]) {
        expect((list as Array<{ id: string }>).map((x) => x.id)).not.toContain(p.id);
      }
      await api.post('/api/favorites').set(user.auth).send({ productId: p.id }).expect(404);
      await api.post('/api/cart').set(user.auth).send({ productId: p.id, quantity: 1 }).expect(404);
      await api.post('/api/restock-subscriptions').set(user.auth).send({ productId: p.id }).expect(404);
    }

    // اللوحة تراهما بكل حقولهما.
    const edit = await api.get(`/api/admin/products/${scheduled.id}`).set(admin()).expect(200);
    expect(edit.body.data.publishAt).toBe(scheduled.publishAt);
  });

  it('٢. يظهر تلقائياً في موعده، والمهمة تسجّل الانتقال مرةً واحدة', async () => {
    const p = await create('ينشر', { publishAt: inHours(1) });
    expect(await listIds()).not.toContain(p.id);

    await elapse(p.id, 'publish');
    // الظهور لا ينتظر المهمة: الاستعلام يحسمه بساعة القاعدة.
    expect(await listIds()).toContain(p.id);
    expect(await listIds({})).toContain(p.id); // مسعَّرٌ ويُباع: يصل التطبيق الأقدم أيضاً

    await runProductScheduleCycle();
    await runProductScheduleCycle();
    expect((await events(p.id)).filter((e) => e.kind === 'publish')).toEqual([
      expect.objectContaining({ kind: 'publish', status: 'done' }),
    ]);
  });

  it('٣. «قريباً» يظهر بلا سعر — والسعر المحدَّد لا يُكشف قبل البيع', async () => {
    const unpriced = await create('قريباً بلا سعر', { price: null, availableForSaleAt: BAGHDAD_SALE });
    const priced = await create('قريباً بسعر', { price: 9000, pairPrice: 16000, availableForSaleAt: inHours(24) });

    expect(unpriced.lifecycle).toBe('coming_soon');
    // التوقيت: +03:00 بغداد ⇒ 06:00 UTC، يُعاد ISO بالـUTC.
    expect(unpriced.availableForSaleAt).toBe('2027-02-23T06:00:00.000Z');

    for (const p of [unpriced, priced]) {
      const detail = (await api.get(`/api/catalog/products/${p.id}`).set(optIn).expect(200)).body.data;
      expect(detail.price).toBeNull();
      expect(detail.pairPrice).toBeNull();
      expect(detail.availableForSaleAt).toBe(p.availableForSaleAt);
      expect(detail.images).toEqual(['/uploads/scheduled.webp']);
      for (const key of ['publishAt', 'lifecycle', 'saleBlockers', 'isOnSale']) expect(detail).not.toHaveProperty(key);
      // التطبيق الأقدم (بلا الترويسة) يقرأ السعر الغائب صفراً: لا يصله.
      await api.get(`/api/catalog/products/${p.id}`).expect(404);
      expect(await listIds({})).not.toContain(p.id);
    }
    expect(await searchIds()).toEqual(expect.arrayContaining([unpriced.id, priced.id]));
    const admin9000 = (await api.get(`/api/admin/products/${priced.id}`).set(admin()).expect(200)).body.data;
    expect(admin9000.price).toBe(9000);

    // الترتيب بالسعر لا يكشف السعر المخفي: يُرتَّب كمنتجٍ بلا سعر (في الآخر).
    const sorted = (await api.get('/api/catalog/products').query({ limit: 50, sort: 'price_desc', categoryId: catalog.categoryId }).set(optIn).expect(200))
      .body.data.items as Array<{ id: string; price: number | null }>;
    // القسم مشترك بين السويتات: قد تملأ منتجاتٌ مسعَّرة الصفحة الأولى كلها، فلا
    // «قريباً» فيها — وهذا نفسه ترتيبٌ صحيح.
    const firstNull = sorted.findIndex((x) => x.price === null);
    if (firstNull !== -1) expect(sorted.slice(firstNull).every((x) => x.price === null)).toBe(true);
    const at = sorted.findIndex((x) => x.id === priced.id);
    if (at !== -1) expect(at).toBeGreaterThanOrEqual(firstNull);
  });

  it('٤. لا شراء قبل موعد البيع — ولا عبر طلباتٍ مصطنعة', async () => {
    const p = await create('ممنوع', { price: 7000, availableForSaleAt: inHours(24) });
    const user = await buyer();

    const add = await api.post('/api/cart').set(user.auth).send({ productId: p.id, quantity: 1 });
    expect(add.status).toBe(409);
    expect(add.body.error.code).toBe('PRODUCT_NOT_ON_SALE');

    // سطرٌ مُدسوس في العربة مباشرةً (عميلٌ معدَّل، أو أُعيدت جدولته بعد الإضافة).
    await api.get('/api/cart').set(user.auth).expect(200);
    await db.query(
      `INSERT INTO cart_items (cart_id, product_id, quantity)
       SELECT c.id, $2, 1 FROM carts c WHERE c.user_id = $1`,
      [user.userId, p.id],
    );
    // المزامنة تُزيله كغير القابل للبيع وتبلّغ الزبون مرةً واحدة.
    const cart = await api.get('/api/cart').set(user.auth).expect(200);
    expect(JSON.stringify(cart.body.data.items)).not.toContain(p.id);
    expect(cart.body.data.adjustments).toEqual([expect.objectContaining({ productId: p.id, quantity: 0 })]);

    await db.query(
      `INSERT INTO cart_items (cart_id, product_id, quantity)
       SELECT c.id, $2, 1 FROM carts c WHERE c.user_id = $1 ON CONFLICT DO NOTHING`,
      [user.userId, p.id],
    );
    const quote = await api.get('/api/orders/checkout-quote').query({ governorateId: catalog.governorateId }).set(user.auth).expect(200);
    expect(quote.body.data.issues).toContainEqual({ code: 'PRODUCT_UNAVAILABLE', productId: p.id });
    const order = await api
      .post('/api/orders')
      .set(user.auth)
      .send({ governorateId: catalog.governorateId, fullAddress: 'بغداد، الكرادة', phone: '07700000000' });
    expect(order.status).toBe(409);
    expect(order.body.error.code).toBe('PRODUCT_UNAVAILABLE');
    const { rows } = await db.query('SELECT 1 FROM order_items WHERE product_id = $1', [p.id]);
    expect(rows).toHaveLength(0);
  });

  it('٥. يُباع في موعده متى اكتملت الشروط — والمنتظرون يُبلَّغون', async () => {
    const p = await create('يُطرح', { price: 4000, stock: 3, availableForSaleAt: inHours(24) });
    const waiting = await buyer();
    // «أخبرني» على منتجٍ «قريباً» مخزونه موجود: مقبول — يعني «عند فتح البيع».
    await api.post('/api/restock-subscriptions').set(waiting.auth).send({ productId: p.id }).expect((r) => expect([200, 201]).toContain(r.status));

    await elapse(p.id, 'both');
    const result = await runProductScheduleCycle();
    expect(result.saleOpened).toBeGreaterThanOrEqual(1);
    expect((await events(p.id)).find((e) => e.kind === 'sale')).toMatchObject({ status: 'done' });
    const { rows: notified } = await db.query(
      `SELECT 1 FROM notifications WHERE user_id = $1 AND product_id = $2 AND type = 'backInStock'`,
      [waiting.userId, p.id],
    );
    expect(notified).toHaveLength(1);
    // نصّ «بدأ البيع» لا «عاد للتوفر» — النوع نفسه (`backInStock`)، فالعميل الأقدم يعرضه.
    const { rows: texts } = await db.query<{ title: string }>(
      `SELECT title FROM notifications WHERE user_id = $1 AND product_id = $2`,
      [waiting.userId, p.id],
    );
    expect(texts[0]!.title).toBe(PARAM_TEMPLATES.saleStarted.ar(`${TAG} يُطرح`).title);

    const detail = (await api.get(`/api/catalog/products/${p.id}`).expect(200)).body.data;
    expect(detail.price).toBe(4000);
    expect(detail.availableForSaleAt).toBeNull();

    const user = await buyer();
    await api.post('/api/cart').set(user.auth).send({ productId: p.id, quantity: 2 }).expect(200);
    const order = await api
      .post('/api/orders')
      .set(user.auth)
      .send({ governorateId: catalog.governorateId, fullAddress: 'بغداد، الكرادة', phone: '07700000000' })
      .expect(201);
    expect(order.body.data.productsTotal).toBe(8000);
  });

  it('٦. حلّ الموعد بلا سعر: يبقى ظاهراً بلا شراء، وتنبيهٌ للمسؤول حتى يُسعَّر', async () => {
    const p = await create('بلا سعر', { price: null, availableForSaleAt: inHours(24) });
    await elapse(p.id, 'both');
    await runProductScheduleCycle();

    expect((await events(p.id)).find((e) => e.kind === 'sale')).toMatchObject({ status: 'blocked', reasons: ['NO_PRICE'] });
    const alerts = (await api.get('/api/admin/products/schedule-alerts').set(admin()).expect(200)).body.data as Array<Record<string, unknown>>;
    expect(alerts.find((a) => a.productId === p.id)).toMatchObject({ status: 'blocked', reasons: ['NO_PRICE'], reasonTexts: ['لا سعر للمنتج'] });
    expect((await api.get(`/api/admin/products/${p.id}`).set(admin()).expect(200)).body.data.lifecycle).toBe('sale_blocked');

    const user = await buyer();
    expect((await api.get(`/api/catalog/products/${p.id}`).set(optIn).expect(200)).body.data.price).toBeNull();
    const add = await api.post('/api/cart').set(user.auth).send({ productId: p.id, quantity: 1 });
    expect(add.body.error.code).toBe('PRODUCT_NOT_PRICED');

    // دورةٌ ثانية لا تكرّر التنبيه.
    await runProductScheduleCycle();
    expect((await events(p.id)).filter((e) => e.kind === 'sale')).toHaveLength(1);

    // التسعير يحسم التنبيه في الحفظ نفسه.
    await api.patch(`/api/admin/products/${p.id}`).set(admin()).send({ price: 3000 }).expect(200);
    expect((await events(p.id)).find((e) => e.kind === 'sale')?.resolved_at).not.toBeNull();
    const after = (await api.get('/api/admin/products/schedule-alerts').set(admin()).expect(200)).body.data as Array<{ productId: string }>;
    expect(after.map((a) => a.productId)).not.toContain(p.id);
    await api.post('/api/cart').set(user.auth).send({ productId: p.id, quantity: 1 }).expect(200);
  });

  it('٧. حلّ الموعد بلا مخزون: تنبيه «لا مخزون» ولا شراء — وتصميمٌ بلا مخزون كذلك', async () => {
    const p = await create('بلا مخزون', { stock: 0, availableForSaleAt: inHours(24) });
    const designs = await create('تصاميم بلا مخزون', {
      stock: undefined,
      variantKind: 'design',
      variants: [
        { colorName: 'تصميم ١', imageUrl: '/uploads/d1.webp', stock: 0 },
        { colorName: 'تصميم ٢', imageUrl: '/uploads/d2.webp', stock: 0, price: 6500 },
      ],
      availableForSaleAt: inHours(24),
    });
    for (const id of [p.id, designs.id]) await elapse(id, 'both');
    await runProductScheduleCycle();
    for (const id of [p.id, designs.id]) {
      expect((await events(id)).find((e) => e.kind === 'sale')).toMatchObject({ status: 'blocked', reasons: ['NO_STOCK'] });
    }
    const user = await buyer();
    expect((await api.post('/api/cart').set(user.auth).send({ productId: p.id, quantity: 1 })).status).toBe(409);
  });

  it('٨. إعادة التشغيل: ما حلّ أثناء التوقّف يُعالَج في أول دورة، والعطل يُسجَّل ويُعاد', async () => {
    // منتجٌ حلّ موعداه «أثناء التوقّف» — لا صفّ له في السجلّ بعد.
    const p = await create('فاته الموعد', { price: 2500, publishAt: inHours(1), availableForSaleAt: inHours(2) });
    await elapse(p.id, 'both');
    expect(await events(p.id)).toEqual([]);

    // أول دورة بعد الإقلاع تتعطّل في التبليغ: يُسجَّل `failed` بنصّه ويظهر للمسؤول.
    const spy = vi.spyOn(restockService, 'variantsReturned').mockRejectedValueOnce(new Error('انقطاع مؤقت'));
    await runProductScheduleCycle();
    expect(spy).toHaveBeenCalled();
    const failed = (await events(p.id)).find((e) => e.kind === 'sale');
    expect(failed).toMatchObject({ status: 'failed', attempts: 1 });
    const alerts = (await api.get('/api/admin/products/schedule-alerts').set(admin()).expect(200)).body.data as Array<Record<string, unknown>>;
    expect(alerts.find((a) => a.productId === p.id)).toMatchObject({ status: 'failed', error: 'انقطاع مؤقت' });
    // الشراء لا ينتظر المهمة.
    const user = await buyer();
    await api.post('/api/cart').set(user.auth).send({ productId: p.id, quantity: 1 }).expect(200);

    // الدورة التالية تعيدها فتنجح — صفٌّ واحد، محاولتان.
    await runProductScheduleCycle();
    expect((await events(p.id)).filter((e) => e.kind === 'sale')).toEqual([
      expect.objectContaining({ status: 'done', attempts: 2 }),
    ]);
    expect((await events(p.id)).filter((e) => e.kind === 'publish')).toHaveLength(1);
  });

  it('٨ب. دورتان متزامنتان (نسختان من الخادم) لا تكرّران انتقالاً', async () => {
    const p = await create('تزامن', { price: null, publishAt: inHours(1), availableForSaleAt: inHours(2) });
    await elapse(p.id, 'both');
    const results = await Promise.all([runProductScheduleCycle(), runProductScheduleCycle(), runProductScheduleCycle()]);
    expect(results.some((r) => r.skipped)).toBe(true);
    expect((await events(p.id)).map((e) => `${e.kind}:${e.status}`).sort()).toEqual(['publish:done', 'sale:blocked']);
    const { rows } = await db.query(
      `SELECT count(*)::int AS n FROM push_outbox WHERE event_key = 'product_schedule' AND data->>'productId' = $1`,
      [p.id],
    );
    // لا جهاز مسؤولٍ مسجَّل في السويت: لا صفوف — والأهمّ ألّا تتضاعف.
    expect(rows[0]!.n).toBeLessThanOrEqual(1);
  });

  it('٩. إعادة الجدولة: كل موعدٍ مستقل، والتنبيه القديم يُحسم، والموعد الجديد صفٌّ جديد', async () => {
    const p = await create('يُعاد', { price: null, availableForSaleAt: inHours(24) });
    await elapse(p.id, 'both');
    await runProductScheduleCycle();
    expect((await events(p.id)).find((e) => e.kind === 'sale')?.status).toBe('blocked');

    // البيع إلى الغد: «قريباً» من جديد، والتنبيه عن الموعد القديم يزول.
    const res = await api.patch(`/api/admin/products/${p.id}`).set(admin()).send({ availableForSaleAt: inHours(24) }).expect(200);
    expect(res.body.data.lifecycle).toBe('coming_soon');
    expect((await events(p.id)).find((e) => e.kind === 'sale')?.resolved_at).not.toBeNull();

    // موعد الظهور وحده إلى المستقبل — البيع بعده يبقى كما هو.
    const both = await api.patch(`/api/admin/products/${p.id}`).set(admin()).send({ publishAt: inHours(12) }).expect(200);
    expect(both.body.data.lifecycle).toBe('scheduled');
    expect(both.body.data.availableForSaleAt).toBe(res.body.data.availableForSaleAt);

    // بيعٌ قبل الظهور مرفوض — في الطلب الواحد وفي مقابل المحفوظ.
    const inOne = await api.patch(`/api/admin/products/${p.id}`).set(admin()).send({ publishAt: inHours(10), availableForSaleAt: inHours(5) });
    expect(inOne.status).toBe(400);
    const vsSaved = await api.patch(`/api/admin/products/${p.id}`).set(admin()).send({ availableForSaleAt: inHours(6) });
    expect(vsSaved.status).toBe(400);
    expect(vsSaved.body.error.code).toBe('SALE_BEFORE_PUBLISH');
    const garbage = await api.patch(`/api/admin/products/${p.id}`).set(admin()).send({ publishAt: '2027-01-23 10:00' });
    expect(garbage.status).toBe(400);

    // `null` يمسح كل موعدٍ وحده.
    const cleared = await api.patch(`/api/admin/products/${p.id}`).set(admin()).send({ publishAt: null }).expect(200);
    expect(cleared.body.data.publishAt).toBeNull();
    expect(cleared.body.data.lifecycle).toBe('coming_soon');
  });

  it('١٠. النشر اليدوي قبل موعده، وفتح البيع يدوياً متى اكتملت الشروط فقط', async () => {
    const p = await create('يدوي', { price: null, publishAt: inHours(24), availableForSaleAt: inHours(48) });
    const publish = await api.post(`/api/admin/products/${p.id}/publication`).set(admin()).send({ action: 'publish_now' }).expect(200);
    expect(publish.body.data.lifecycle).toBe('coming_soon');
    expect(await listIds()).toContain(p.id);

    const blocked = await api.post(`/api/admin/products/${p.id}/publication`).set(admin()).send({ action: 'start_sale' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('SALE_REQUIREMENTS_MISSING');
    expect(blocked.body.error.details).toEqual({ reasons: ['NO_PRICE'] });

    const waiting = await buyer();
    await api.post('/api/restock-subscriptions').set(waiting.auth).send({ productId: p.id }).expect((r) => expect([200, 201]).toContain(r.status));
    await api.patch(`/api/admin/products/${p.id}`).set(admin()).send({ price: 8000 }).expect(200);
    const opened = await api.post(`/api/admin/products/${p.id}/publication`).set(admin()).send({ action: 'start_sale' }).expect(200);
    expect(opened.body.data.lifecycle).toBe('on_sale');
    expect((await events(p.id)).find((e) => e.kind === 'sale')).toMatchObject({ status: 'done' });
    const { rows } = await db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND product_id = $2`, [waiting.userId, p.id]);
    expect(rows).toHaveLength(1);

    const unknown = await api.post(`/api/admin/products/${p.id}/publication`).set(admin()).send({ action: 'publish_now', price: 1 });
    expect(unknown.status).toBe(400);
  });

  it('١١. إخفاء منتجٍ منشور: يختفي فوراً، ولا يُفتح بيعه وهو مخفي، ويعود بنشره', async () => {
    const p = await create('يُخفى');
    expect(await listIds({})).toContain(p.id);
    const hidden = await api.post(`/api/admin/products/${p.id}/publication`).set(admin()).send({ action: 'hide' }).expect(200);
    expect(hidden.body.data.lifecycle).toBe('hidden');
    await api.get(`/api/catalog/products/${p.id}`).set(optIn).expect(404);
    const sale = await api.post(`/api/admin/products/${p.id}/publication`).set(admin()).send({ action: 'start_sale' });
    expect(sale.body.error.code).toBe('PRODUCT_HIDDEN');
    await api.post(`/api/admin/products/${p.id}/publication`).set(admin()).send({ action: 'publish_now' }).expect(200);
    expect(await listIds({})).toContain(p.id);
  });

  it('تصاميم المنتج: لا تصميم يُشترى قبل منتجه، وأسعارها لا تُكشف «قريباً»', async () => {
    const p = await create('تصاميم قريباً', {
      price: 5000,
      stock: undefined,
      variantKind: 'design',
      variants: [
        { colorName: 'أ', imageUrl: '/uploads/a.webp', stock: 4 },
        { colorName: 'ب', imageUrl: '/uploads/b.webp', stock: 4, price: 7000 },
      ],
      availableForSaleAt: inHours(24),
    });
    const detail = (await api.get(`/api/catalog/products/${p.id}`).set(optIn).expect(200)).body.data;
    expect(detail.variants.map((v: { price: unknown; priceOverride: unknown }) => [v.price, v.priceOverride])).toEqual([[null, null], [null, null]]);
    const user = await buyer();
    const variantId = detail.variants[1].id as string;
    const add = await api.post('/api/cart').set(user.auth).send({ productId: p.id, variantId, quantity: 1 });
    expect(add.body.error.code).toBe('PRODUCT_NOT_ON_SALE');

    await elapse(p.id, 'both');
    const open = (await api.get(`/api/catalog/products/${p.id}`).expect(200)).body.data;
    expect(open.variants.map((v: { price: number }) => v.price)).toEqual([5000, 7000]);
    await api.post('/api/cart').set(user.auth).send({ productId: p.id, variantId, quantity: 1 }).expect(200);
  });

  it('١٢. «أعلمني» على «قريباً»: اشتراكٌ واحد، حالته صحيحة، وإشعارٌ واحد عند فتح البيع مهما تكرّرت الدورات', async () => {
    const p = await create('أعلمني', { price: 6000, stock: 3, availableForSaleAt: inHours(24) });
    const design = await create('أعلمني تصاميم', {
      stock: undefined,
      variantKind: 'design',
      variants: [{ colorName: 'أ', imageUrl: '/uploads/a.webp', stock: 2 }],
      availableForSaleAt: inHours(24),
    });
    const designVariant = (await api.get(`/api/catalog/products/${design.id}`).set(optIn).expect(200)).body.data.variants[0].id as string;
    const waiting = await buyer();
    const other = await buyer();

    // مكرَّرٌ آمن: الثاني «مشترك سلفاً»، وصفٌّ واحد.
    const first = await api.post('/api/restock-subscriptions').set(waiting.auth).send({ productId: p.id }).expect(200);
    expect(first.body.data).toMatchObject({ subscribed: true, alreadySubscribed: false });
    const again = await api.post('/api/restock-subscriptions').set(waiting.auth).send({ productId: p.id }).expect(200);
    expect(again.body.data.alreadySubscribed).toBe(true);
    const { rows: subs } = await db.query('SELECT 1 FROM restock_subscriptions WHERE product_id = $1', [p.id]);
    expect(subs).toHaveLength(1);
    // تصميمٌ بعينه من منتجٍ «قريباً» مقبولٌ كذلك.
    await api
      .post('/api/restock-subscriptions')
      .set(waiting.auth)
      .send({ productId: design.id, variantId: designVariant })
      .expect(200);

    // «تنبيهاتي»: مخزونه موجود ولم يُفتح بيعه — ليس «متوفراً الآن».
    const mine = (await api.get('/api/restock-subscriptions/mine').set(waiting.auth).expect(200)).body.data as Array<{ productId: string; inStock: boolean }>;
    expect(mine.find((x) => x.productId === p.id)?.inStock).toBe(false);
    const mineVariants = (await api.get('/api/restock-subscriptions/mine/variants').set(waiting.auth).expect(200)).body.data;
    const variantRows = (Array.isArray(mineVariants) ? mineVariants : mineVariants.items) as Array<{ variantId: string; inStock: boolean }>;
    expect(variantRows.find((x) => x.variantId === designVariant)?.inStock).toBe(false);

    // الإلغاء ثم إعادة الاشتراك — للآخر، وملكيته وحده.
    await api.post('/api/restock-subscriptions').set(other.auth).send({ productId: p.id }).expect(200);
    await api.delete(`/api/restock-subscriptions/${p.id}`).set(other.auth).expect(200);
    const { rows: still } = await db.query('SELECT user_id FROM restock_subscriptions WHERE product_id = $1', [p.id]);
    expect(still.map((r) => r.user_id)).toEqual([waiting.userId]);

    // فتح البيع (الخادم كان متوقفاً وقت الموعد): دوراتٌ متزامنة ثم دورةٌ لاحقة — إشعارٌ واحد لكلٍّ.
    await elapse(p.id, 'both');
    await elapse(design.id, 'both');
    await Promise.all([runProductScheduleCycle(), runProductScheduleCycle()]);
    await runProductScheduleCycle();
    const { rows: notified } = await db.query<{ product_id: string; n: number }>(
      `SELECT product_id, count(*)::int AS n FROM notifications
        WHERE user_id = $1 AND product_id = ANY($2::uuid[]) AND type = 'backInStock' GROUP BY product_id`,
      [waiting.userId, [p.id, design.id]],
    );
    expect(Object.fromEntries(notified.map((r) => [r.product_id, r.n]))).toEqual({ [p.id]: 1, [design.id]: 1 });
    // الاشتراك يُستهلك بالإشعار، والمنتج «متوفر» يُرفض الاشتراك به من جديد.
    const { rows: left } = await db.query(
      'SELECT 1 FROM restock_subscriptions WHERE product_id = $1 UNION ALL SELECT 1 FROM restock_variant_subscriptions WHERE product_id = $2',
      [p.id, design.id],
    );
    expect(left).toHaveLength(0);
    const refused = await api.post('/api/restock-subscriptions').set(waiting.auth).send({ productId: p.id });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('PRODUCT_IN_STOCK');
  });

  it('١٤. «عاد للتوفر» العادي لا يُبلّغ «قريباً»، وبدء البيع لا يستهلك إلا اشتراكاته — والنصّان مختلفان', async () => {
    const soon = await create('قريباً نافد', { price: 3000, stock: 0, availableForSaleAt: inHours(24) });
    const plain = await create('عادي نافد', { price: 3000, stock: 0 });
    const waiting = await buyer();
    await api.post('/api/restock-subscriptions').set(waiting.auth).send({ productId: soon.id }).expect(200);
    await api.post('/api/restock-subscriptions').set(waiting.auth).send({ productId: plain.id }).expect(200);

    // مخزونٌ يعود للاثنين: العادي يُبلَّغ بـ«عاد للتوفر»، و«قريباً» لا يُبلَّغ ولا يُستهلك اشتراكه.
    await api.patch(`/api/admin/products/${soon.id}`).set(admin()).send({ stock: 4 }).expect(200);
    await api.patch(`/api/admin/products/${plain.id}`).set(admin()).send({ stock: 4 }).expect(200);
    const titleOf = async (id: string) =>
      (await db.query<{ title: string }>('SELECT title FROM notifications WHERE user_id = $1 AND product_id = $2', [waiting.userId, id])).rows.map((r) => r.title);
    expect(await titleOf(plain.id)).toEqual([PARAM_TEMPLATES.backInStock.ar(`${TAG} عادي نافد`).title]);
    expect(await titleOf(soon.id)).toEqual([]);
    const { rows: kept } = await db.query('SELECT 1 FROM restock_subscriptions WHERE product_id = $1', [soon.id]);
    expect(kept).toHaveLength(1);

    // فتح البيع: إشعارٌ واحد بنصّ «بدأ بيعه»، ويُستهلك الاشتراك.
    await elapse(soon.id, 'both');
    await runProductScheduleCycle();
    await runProductScheduleCycle();
    expect(await titleOf(soon.id)).toEqual([PARAM_TEMPLATES.saleStarted.ar(`${TAG} قريباً نافد`).title]);
    const { rows: gone } = await db.query('SELECT 1 FROM restock_subscriptions WHERE product_id = $1', [soon.id]);
    expect(gone).toHaveLength(0);
  });

  it('١٣. المنتجات القائمة (بلا مواعيد) كما كانت تماماً', async () => {
    const p = await create('قائم');
    expect(p).toMatchObject({ publishAt: null, availableForSaleAt: null, lifecycle: 'on_sale', isPublished: true, isOnSale: true });
    const detail = (await api.get(`/api/catalog/products/${p.id}`).expect(200)).body.data;
    expect(detail.price).toBe(5000);
    expect(detail.availableForSaleAt).toBeNull();
    await runProductScheduleCycle();
    expect(await events(p.id)).toEqual([]);
  });
});
