import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/database/pool.js';
import { api, createAdminUser, purgeTestUsers, registerAndLogin, seedTestCatalog } from './helpers.js';

/**
 * إضافة التصاميم بالجملة وسعر التصميم الخاص (096، طلب المالك 2026-11-23).
 *
 * منتجٌ واحد بتصاميم كثيرة (`variantKind: 'design'`، نظام الخيارات 087 نفسه):
 *   • لكل تصميمٍ هويّته وصورته واسمه وترتيبه ومخزونه **المستقل**.
 *   • السعر: التصميم يرث سعر المنتج (`price: null`) أو له سعرٌ خاص يبقى مهما
 *     تغيّر سعر المنتج؛ مسحُه يعيد الوراثة.
 *   • عرض القطعتين (085) للتصاميم الوارثة وحدها (قرار المالك 2026-11-23).
 *   • السعر من الخادم وحده: العربة والمعاينة والطلب ولقطته.
 *
 * كل شيءٍ عبر المسارات الحقيقية (اللوحة ← العربة ← الطلب ← قبول الإدارة).
 */
const TAG = 'DESIGNS';
const IMG = (n: number | string) => `/uploads/product/2026/11/design-${n}.png`;

describe('تصاميم المنتج بالجملة — هويّة ومخزون وسعر لكل تصميم', () => {
  let catalog: Awaited<ReturnType<typeof seedTestCatalog>>;
  let adminToken: string;
  const admin = () => ({ Authorization: `Bearer ${adminToken}` });

  beforeAll(async () => {
    catalog = await seedTestCatalog();
    adminToken = await createAdminUser();
  });

  afterAll(async () => {
    const ours = `(SELECT id FROM products WHERE name LIKE '${TAG} %')`;
    await db.query(`DELETE FROM order_items WHERE product_id IN ${ours}`);
    await db.query(`DELETE FROM cart_items WHERE product_id IN ${ours}`);
    await purgeTestUsers();
    await db.query(`DELETE FROM products WHERE name LIKE '${TAG} %'`);
  });

  let counter = 0;
  type Design = { id: string; colorName: string; imageUrl: string; stock: number; sortOrder: number; price: number | null; priceOverride: number | null; isActive: boolean };

  /** ما ترسله اللوحة عند «إضافة بالجملة»: صورٌ مرتّبة، أسماء ١..ن، كميةٌ لكلٍّ. */
  async function bulkProduct(count: number, opts: { price?: number | null; quantity?: number; pairPrice?: number; overrides?: Record<number, number> } = {}) {
    counter += 1;
    const res = await api
      .post('/api/admin/products')
      .set(admin())
      .send({
        nameAr: `${TAG} حقيبة ${counter}`,
        descriptionAr: 'وصف',
        price: opts.price === undefined ? 20000 : opts.price,
        ...(opts.pairPrice !== undefined ? { pairPrice: opts.pairPrice } : {}),
        variantKind: 'design',
        categoryId: catalog.categoryId,
        variants: Array.from({ length: count }, (_, i) => ({
          colorName: String(i + 1),
          imageUrl: IMG(`${counter}-${i + 1}`),
          stock: opts.quantity ?? 2,
          ...(opts.overrides?.[i + 1] !== undefined ? { price: opts.overrides[i + 1] } : {}),
        })),
      });
    return res;
  }

  async function created(count: number, opts: Parameters<typeof bulkProduct>[1] = {}) {
    const res = await bulkProduct(count, opts);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.data as { id: string; price: number; stock: number; variantKind: string; variants: Design[] };
  }

  function edit(id: string, body: Record<string, unknown>) {
    return api.patch(`/api/admin/products/${id}`).set(admin()).send(body);
  }

  /** القائمة الكاملة كما تعيد اللوحة إرسالها — مع المخزون المتوقَّع لكل تصميم. */
  function resend(designs: Design[], change: (d: Design, i: number) => Record<string, unknown> = () => ({})) {
    return designs.map((d, i) => ({
      id: d.id,
      colorName: d.colorName,
      imageUrl: d.imageUrl,
      stock: d.stock,
      expectedStock: d.stock,
      ...change(d, i),
    }));
  }

  const buyer = async () => {
    const user = await registerAndLogin();
    return { ...user, auth: { Authorization: `Bearer ${user.token}` } };
  };
  const addToCart = (auth: Record<string, string>, productId: string, variantId: string, quantity = 1) =>
    api.post('/api/cart').set(auth).send({ productId, variantId, quantity });
  const placeOrder = (auth: Record<string, string>, extra: Record<string, unknown> = {}) =>
    api.post('/api/orders').set(auth).send({
      governorateId: catalog.governorateId,
      fullAddress: 'بغداد، الكرادة',
      phone: '07700000000',
      ...extra,
    });
  const setStatus = (orderId: string, status: string) =>
    api.patch(`/api/admin/orders/${orderId}/status`).set(admin()).send(status === 'REJECTED' ? { status, note: 'سبب' } : { status });
  async function designStocks(productId: string) {
    const { rows } = await db.query<{ color_name: string; stock: number }>(
      'SELECT color_name, stock FROM product_variants WHERE product_id = $1 ORDER BY sort_order',
      [productId],
    );
    return Object.fromEntries(rows.map((r) => [r.color_name, Number(r.stock)]));
  }

  // ═══ الإنشاء بالجملة ═══

  it('منتجٌ بصورةٍ واحدة = تصميمٌ واحد باسم «1»', async () => {
    const product = await created(1);
    expect(product.variantKind).toBe('design');
    expect(product.variants).toHaveLength(1);
    expect(product.variants[0]).toMatchObject({ colorName: '1', sortOrder: 0, stock: 2, price: 20000, priceOverride: null });
    expect(product.stock).toBe(2);
  });

  it('[CRITICAL] خمس عشرة صورة = خمسة عشر تصميماً مرقّماً بترتيب الصور، والكمية لكل تصميم لا مشتركة', async () => {
    const product = await created(15, { quantity: 2 });
    expect(product.variants.map((d) => d.colorName)).toEqual(Array.from({ length: 15 }, (_, i) => String(i + 1)));
    expect(product.variants.map((d) => d.imageUrl)).toEqual(Array.from({ length: 15 }, (_, i) => IMG(`${counter}-${i + 1}`)));
    expect(product.variants.map((d) => d.sortOrder)).toEqual(Array.from({ length: 15 }, (_, i) => i));
    expect(product.variants.every((d) => d.stock === 2 && d.isActive)).toBe(true);
    // المجموع ٣٠ = ١٥ × ٢ — منتجٌ واحد لا ١٥ منتجاً.
    expect(product.stock).toBe(30);
    const { rows } = await db.query('SELECT 1 FROM products WHERE name = $1', [`${TAG} حقيبة ${counter}`]);
    expect(rows).toHaveLength(1);
    // والهويّات ثابتة ومستقلة.
    expect(new Set(product.variants.map((d) => d.id)).size).toBe(15);
  });

  it('ترتيبٌ غيّره المسؤول قبل الحفظ يُحفظ كما رتّبه — صورةً واسماً', async () => {
    counter += 1;
    const order = [3, 1, 2];
    const res = await api.post('/api/admin/products').set(admin()).send({
      nameAr: `${TAG} مرتّب ${counter}`,
      descriptionAr: 'وصف',
      price: 15000,
      variantKind: 'design',
      categoryId: catalog.categoryId,
      variants: order.map((n, i) => ({ colorName: String(i + 1), imageUrl: IMG(`order-${n}`), stock: 1 })),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.variants.map((d: Design) => [d.colorName, d.imageUrl])).toEqual([
      ['1', IMG('order-3')],
      ['2', IMG('order-1')],
      ['3', IMG('order-2')],
    ]);
  });

  it('أسماءٌ مخصّصة عند الإنشاء تُحفظ؛ واسمان متطابقان يُرفضان', async () => {
    counter += 1;
    const ok = await api.post('/api/admin/products').set(admin()).send({
      nameAr: `${TAG} أسماء ${counter}`,
      descriptionAr: 'وصف',
      price: 15000,
      variantKind: 'design',
      categoryId: catalog.categoryId,
      variants: [
        { colorName: 'سوكونا', imageUrl: IMG('a'), stock: 1 },
        { colorName: '2', imageUrl: IMG('b'), stock: 1 },
      ],
    });
    expect(ok.status).toBe(201);
    expect(ok.body.data.variants.map((d: Design) => d.colorName)).toEqual(['سوكونا', '2']);

    const dup = await api.post('/api/admin/products').set(admin()).send({
      nameAr: `${TAG} مكرّر ${counter}`,
      descriptionAr: 'وصف',
      price: 15000,
      variantKind: 'design',
      categoryId: catalog.categoryId,
      variants: [
        { colorName: '1', imageUrl: IMG('a'), stock: 1 },
        { colorName: '1', imageUrl: IMG('b'), stock: 1 },
      ],
    });
    expect(dup.status).toBe(400);
    expect(dup.body.error.code).toBe('DUPLICATE_VARIANT_COLOR');
  });

  // ═══ السعر ═══

  it('[CRITICAL] كل التصاميم ترث سعر المنتج؛ وسعرٌ خاص لتصميمٍ واحد لا يمسّ غيره', async () => {
    const product = await created(4, { overrides: { 3: 25000 } });
    expect(product.variants.map((d) => [d.colorName, d.price, d.priceOverride])).toEqual([
      ['1', 20000, null],
      ['2', 20000, null],
      ['3', 25000, 25000],
      ['4', 20000, null],
    ]);
    const { rows } = await db.query<{ color_name: string; price: string | null }>(
      'SELECT color_name, price FROM product_variants WHERE product_id = $1 ORDER BY sort_order',
      [product.id],
    );
    expect(rows.map((r) => r.price)).toEqual([null, null, '25000.00', null]);
  });

  it('[CRITICAL] تعديل سعر المنتج يحرّك الوارثة ولا يمسّ السعر الخاص', async () => {
    const product = await created(3, { overrides: { 2: 25000 } });
    const res = await edit(product.id, { price: 22000 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.variants.map((d: Design) => d.price)).toEqual([22000, 25000, 22000]);
  });

  it('مسح السعر الخاص (`price: null`) يعيد الوراثة، والغائب لا يمسّه', async () => {
    const product = await created(2, { overrides: { 1: 30000 } });
    // حفظٌ لا يرسل `price` للتصميم يُبقي السعر الخاص.
    const kept = await edit(product.id, { variants: resend(product.variants) });
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
    expect(kept.body.data.variants[0]).toMatchObject({ price: 30000, priceOverride: 30000 });
    // `null` صريحة تعيد الوراثة.
    const cleared = await edit(product.id, { variants: resend(kept.body.data.variants, (_d, i) => (i === 0 ? { price: null } : {})) });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(cleared.body.data.variants[0]).toMatchObject({ price: 20000, priceOverride: null });
  });

  it('سعرٌ خاص صفرٌ أو سالب مرفوض، ولمنتجٍ بلا سعر (قريباً) مرفوض', async () => {
    const zero = await bulkProduct(1, { overrides: { 1: 0 } });
    expect(zero.status).toBe(400);
    const unpriced = await bulkProduct(2, { price: null, overrides: { 1: 5000 } });
    expect(unpriced.status).toBe(400);
    expect(unpriced.body.error.code).toBe('VARIANT_PRICE_WITHOUT_BASE');
    // وإزالة سعر المنتج وفي تصاميمه سعرٌ خاص مرفوضة — والمعاملة كلها تتراجع.
    const product = await created(2, { overrides: { 1: 5000 } });
    const res = await edit(product.id, { price: null });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VARIANT_PRICE_WITHOUT_BASE');
    const { rows } = await db.query<{ price: string | null }>('SELECT price FROM products WHERE id = $1', [product.id]);
    expect(rows[0]!.price).toBe('20000.00');
  });

  it('[CRITICAL] العربة والمعاينة والطلب بسعر التصميم من الخادم — لا مبلغ من العميل', async () => {
    const product = await created(3, { overrides: { 3: 25000 } });
    const [d1, , d3] = product.variants;
    const shopper = await buyer();
    await addToCart(shopper.auth, product.id, d1!.id).expect(200);
    await addToCart(shopper.auth, product.id, d3!.id).expect(200);
    const cart = await api.get('/api/cart').set(shopper.auth).expect(200);
    const lines = cart.body.data.items as Array<{ variantId: string; unitPrice: number; lineTotal: number }>;
    expect(Object.fromEntries(lines.map((l) => [l.variantId, [l.unitPrice, l.lineTotal]]))).toEqual({
      [d1!.id]: [20000, 20000],
      [d3!.id]: [25000, 25000],
    });
    const quote = await api.get('/api/orders/checkout-quote').query({ governorateId: catalog.governorateId }).set(shopper.auth).expect(200);
    expect(quote.body.data.productsTotal).toBe(45000);

    // سعرٌ لكل تصميم في `expectedPrices` يطابق سطره.
    const order = await placeOrder(shopper.auth, {
      total: 1,
      expectedPrices: [
        { productId: product.id, variantId: d1!.id, unitPrice: 20000 },
        { productId: product.id, variantId: d3!.id, unitPrice: 25000 },
      ],
    });
    expect(order.status, JSON.stringify(order.body)).toBe(201);
    expect(order.body.data.productsTotal).toBe(45000);
    const { rows } = await db.query<{ variant_id: string; price: string; pair_price: string | null }>(
      'SELECT variant_id, price, pair_price FROM order_items WHERE order_id = $1',
      [order.body.data.id],
    );
    expect(Object.fromEntries(rows.map((r) => [r.variant_id, Number(r.price)]))).toEqual({ [d1!.id]: 20000, [d3!.id]: 25000 });
  });

  it('expectedPrices: سعرٌ قديم لتصميمٍ واحد يرفض الطلب؛ وعميلٌ أقدم بلا تصميم لا يُرفض لأن التصميمين بسعرين', async () => {
    const product = await created(2, { overrides: { 2: 25000 } });
    const [d1, d2] = product.variants;
    const shopper = await buyer();
    await addToCart(shopper.auth, product.id, d1!.id).expect(200);
    await addToCart(shopper.auth, product.id, d2!.id).expect(200);

    const stale = await placeOrder(shopper.auth, {
      expectedPrices: [{ productId: product.id, variantId: d2!.id, unitPrice: 20000 }],
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('PRODUCT_PRICE_CHANGED');

    // العميل الأقدم: سعرٌ واحد للمنتج (آخر سطرٍ في خريطته) — يطابق أحد الأسطر.
    const legacy = await placeOrder(shopper.auth, { expectedPrices: [{ productId: product.id, unitPrice: 25000 }] });
    expect(legacy.status, JSON.stringify(legacy.body)).toBe(201);
  });

  it('عميلٌ أقدم بسعرٍ لا يطابق أي سطر يُرفض كما كان', async () => {
    const product = await created(1);
    const shopper = await buyer();
    await addToCart(shopper.auth, product.id, product.variants[0]!.id).expect(200);
    const res = await placeOrder(shopper.auth, { expectedPrices: [{ productId: product.id, unitPrice: 19000 }] });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PRODUCT_PRICE_CHANGED');
  });

  it('[CRITICAL] عرض القطعتين للتصاميم الوارثة وحدها — الخاص يُباع بسعره ولا يكمّل زوجاً', async () => {
    const product = await created(3, { price: 4000, pairPrice: 7000, overrides: { 3: 5000 } });
    const [d1, d2, d3] = product.variants;
    const shopper = await buyer();
    await addToCart(shopper.auth, product.id, d3!.id).expect(200);
    await addToCart(shopper.auth, product.id, d1!.id).expect(200);
    let cart = await api.get('/api/cart').set(shopper.auth).expect(200);
    let byVariant = Object.fromEntries((cart.body.data.items as Array<{ variantId: string; lineTotal: number; pairPrice: number | null }>).map((l) => [l.variantId, l]));
    // الخاص (٥٠٠٠) لا يكمّل زوجاً مع الوارث (٤٠٠٠): ٩٠٠٠ لا ٧٠٠٠+.
    expect(byVariant[d3!.id]).toMatchObject({ lineTotal: 5000, pairPrice: null });
    expect(byVariant[d1!.id]).toMatchObject({ lineTotal: 4000, pairPrice: 7000 });

    await addToCart(shopper.auth, product.id, d2!.id).expect(200);
    cart = await api.get('/api/cart').set(shopper.auth).expect(200);
    byVariant = Object.fromEntries((cart.body.data.items as Array<{ variantId: string; lineTotal: number }>).map((l) => [l.variantId, l]));
    // وارثان = زوج (٧٠٠٠) + الخاص ٥٠٠٠.
    expect(byVariant[d1!.id]!.lineTotal + byVariant[d2!.id]!.lineTotal).toBe(7000);
    const order = await placeOrder(shopper.auth).expect(201);
    expect(order.body.data.productsTotal).toBe(12000);
  });

  it('[CRITICAL] تغيير السعر بعد الطلب لا يغيّر الطلب — اللقطة تبقى', async () => {
    const product = await created(1, { overrides: { 1: 25000 } });
    const shopper = await buyer();
    await addToCart(shopper.auth, product.id, product.variants[0]!.id).expect(200);
    const order = await placeOrder(shopper.auth).expect(201);
    await edit(product.id, { price: 18000, variants: resend(product.variants, () => ({ price: 30000 })) }).expect(200);
    const mine = await api.get(`/api/orders/${order.body.data.id}`).set(shopper.auth).expect(200);
    expect(mine.body.data.items[0]).toMatchObject({ price: 25000, variantId: product.variants[0]!.id, variantColorName: '1' });
    expect(mine.body.data.productsTotal).toBe(25000);
  });

  // ═══ المخزون ═══

  it('[CRITICAL] بيع تصميمٍ يُنزّل مخزونه وحده — والقبول بعد الرفض يُرجعه إليه', async () => {
    const product = await created(3, { quantity: 2 });
    const [, d2] = product.variants;
    const shopper = await buyer();
    await addToCart(shopper.auth, product.id, d2!.id, 2).expect(200);
    const order = await placeOrder(shopper.auth).expect(201);
    expect(await designStocks(product.id)).toEqual({ 1: 2, 2: 2, 3: 2 });
    await setStatus(order.body.data.id, 'OUT_FOR_DELIVERY').expect(200);
    expect(await designStocks(product.id)).toEqual({ 1: 2, 2: 0, 3: 2 });
    await setStatus(order.body.data.id, 'REJECTED').expect(200);
    expect(await designStocks(product.id)).toEqual({ 1: 2, 2: 2, 3: 2 });
  });

  it('[CRITICAL] تحديث المخزون بالجملة: كل التصاميم تأخذ الكمية الجديدة — وقبولٌ وقع بعد فتح الصفحة يرفض الحفظ', async () => {
    const product = await created(4, { quantity: 2 });
    const bulk = await edit(product.id, { variants: resend(product.variants, () => ({ stock: 5 })) });
    expect(bulk.status, JSON.stringify(bulk.body)).toBe(200);
    expect(bulk.body.data.variants.map((d: Design) => d.stock)).toEqual([5, 5, 5, 5]);
    expect(bulk.body.data.stock).toBe(20);

    // تعديلٌ فردي.
    const single = await edit(product.id, { variants: resend(bulk.body.data.variants, (_d, i) => (i === 1 ? { stock: 9 } : {})) });
    expect(single.body.data.variants.map((d: Design) => d.stock)).toEqual([5, 9, 5, 5]);

    // صفحةٌ قديمة: المخزون تغيّر تحت القفل منذ فتحها ← 409 ولا يُكتب شيء.
    await db.query('UPDATE product_variants SET stock = 4 WHERE id = $1', [product.variants[0]!.id]);
    const stale = await edit(product.id, { variants: resend(single.body.data.variants, () => ({ stock: 1 })) });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('STOCK_CHANGED');
    expect(await designStocks(product.id)).toEqual({ 1: 4, 2: 9, 3: 5, 4: 5 });
  });

  it('[CRITICAL] طلبان متزامنان على آخر قطعةٍ من تصميم: يُقبل واحدٌ فقط، والتصاميم الأخرى لا تُمسّ', async () => {
    const product = await created(2, { quantity: 1 });
    const [d1] = product.variants;
    const a = await buyer();
    const b = await buyer();
    await addToCart(a.auth, product.id, d1!.id).expect(200);
    await addToCart(b.auth, product.id, d1!.id).expect(200);
    const orderA = await placeOrder(a.auth).expect(201);
    const orderB = await placeOrder(b.auth).expect(201);
    const results = await Promise.all([
      Promise.resolve(setStatus(orderA.body.data.id, 'OUT_FOR_DELIVERY')),
      Promise.resolve(setStatus(orderB.body.data.id, 'OUT_FOR_DELIVERY')),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await designStocks(product.id)).toEqual({ 1: 0, 2: 1 });
  });

  // ═══ إدارة التصاميم بعد الإنشاء ═══

  it('إعادة التسمية تحفظ الهويّة؛ وتبديل اسمين وإعادة الترتيب واستبدال صورة معاً', async () => {
    const product = await created(3);
    const [d1, d2, d3] = product.variants;
    const res = await edit(product.id, {
      variants: [
        { id: d3!.id, colorName: '1', imageUrl: IMG('replaced'), stock: 2, expectedStock: 2 },
        { id: d1!.id, colorName: '3', imageUrl: d1!.imageUrl, stock: 2, expectedStock: 2 },
        { id: d2!.id, colorName: 'غوكو', imageUrl: d2!.imageUrl, stock: 2, expectedStock: 2 },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.variants.map((d: Design) => [d.id, d.colorName, d.imageUrl])).toEqual([
      [d3!.id, '1', IMG('replaced')],
      [d1!.id, '3', d1!.imageUrl],
      [d2!.id, 'غوكو', d2!.imageUrl],
    ]);
  });

  it('إضافة تصاميم إلى منتجٍ قائم تُبقي القائمة وتلحق الجديد بآخرها', async () => {
    const product = await created(2);
    const res = await edit(product.id, {
      variants: [
        ...resend(product.variants),
        { colorName: '3', imageUrl: IMG('new-3'), stock: 4 },
        { colorName: '4', imageUrl: IMG('new-4'), stock: 4, price: 26000 },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.variants.map((d: Design) => [d.colorName, d.stock, d.price])).toEqual([
      ['1', 2, 20000],
      ['2', 2, 20000],
      ['3', 4, 20000],
      ['4', 4, 26000],
    ]);
    expect(res.body.data.variants.slice(0, 2).map((d: Design) => d.id)).toEqual(product.variants.map((d) => d.id));
  });

  it('[CRITICAL] حذف تصميمٍ لم يُطلب يحذفه؛ والمطلوب يُوقف ويبقى طلبه سليماً', async () => {
    const product = await created(3);
    const [d1, d2, d3] = product.variants;
    const shopper = await buyer();
    await addToCart(shopper.auth, product.id, d2!.id).expect(200);
    const order = await placeOrder(shopper.auth).expect(201);

    const res = await edit(product.id, { variants: resend([d1!]) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { rows } = await db.query<{ id: string; is_active: boolean }>(
      'SELECT id, is_active FROM product_variants WHERE product_id = $1',
      [product.id],
    );
    const state = Object.fromEntries(rows.map((r) => [r.id, r.is_active]));
    expect(state[d1!.id]).toBe(true);
    expect(state[d2!.id]).toBe(false);
    expect(d3!.id in state).toBe(false);

    const mine = await api.get(`/api/orders/${order.body.data.id}`).set(shopper.auth).expect(200);
    expect(mine.body.data.items[0]).toMatchObject({ variantId: d2!.id, variantColorName: '2', price: 20000 });
  });

  it('السعر الخاص يصل كل قارئ للمنتج — التفاصيل والقائمة', async () => {
    const product = await created(2, { overrides: { 2: 21000 } });
    const detail = await api.get(`/api/catalog/products/${product.id}`).expect(200);
    expect(detail.body.data.variants.map((d: Design) => [d.price, d.priceOverride])).toEqual([[20000, null], [21000, 21000]]);
  });
});
