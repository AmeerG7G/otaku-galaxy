import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/database/pool.js';
import { api, createAdminUser, purgeTestUsers, registerAndLogin, seedTestCatalog } from './helpers.js';

/**
 * [I18N] تقاعد المحتوى الكردي التجاري (طلب المالك 2026-11-23).
 *
 * الكردية لغةُ **واجهة** فقط. ما تديره لوحة التحكم — المنتجات وتصاميمها
 * وخياراتها والأقسام والبنرات — عربيٌّ في كل واجهة:
 *   • الكتابة: كل مفتاحٍ كردي مرفوضٌ صراحةً (400) لا يُسقط بصمت.
 *   • القراءة: لا حقل كردي في أي ردّ، و`name`/`title` عربيان مهما كانت اللغة.
 *   • البيانات: أعمدة `*_ckb` باقية ببياناتها — لا تُقرأ ولا تُكتب ولا تُمحى
 *     (التقاعد قابلٌ للعكس دون نسخةٍ احتياطية).
 *   • البحث بالمحتوى العربي في كل واجهة.
 *   • لقطات الطلب والتقييم الجديدة عربية؛ القديمة باقية في القاعدة.
 */
const TAG = 'CKBRETIRED';
const IMG = (n: string) => `/uploads/product/2026/11/${n}.png`;
const RETIRED = 'المحتوى الكردي لم يعد مدعوماً — المحتوى التجاري بالعربية فقط. حدّث لوحة التحكم';

let catalog: Awaited<ReturnType<typeof seedTestCatalog>>;
let adminToken: string;
const admin = () => ({ Authorization: `Bearer ${adminToken}` });
const bannerIds: string[] = [];

beforeAll(async () => {
  catalog = await seedTestCatalog();
  adminToken = await createAdminUser();
});

afterAll(async () => {
  const ours = `(SELECT id FROM products WHERE name LIKE '${TAG} %')`;
  await db.query(`DELETE FROM reviews WHERE product_id IN ${ours}`);
  await db.query(`DELETE FROM order_items WHERE product_id IN ${ours}`);
  await db.query(`DELETE FROM cart_items WHERE product_id IN ${ours}`);
  await purgeTestUsers();
  await db.query(`DELETE FROM products WHERE name LIKE '${TAG} %'`);
  await db.query('DELETE FROM banners WHERE id = ANY($1::uuid[])', [bannerIds]);
});

let counter = 0;
function product(extra: Record<string, unknown> = {}) {
  counter += 1;
  return api
    .post('/api/admin/products')
    .set(admin())
    .send({
      nameAr: `${TAG} منتج ${counter}`,
      descriptionAr: 'وصف عربي',
      price: 10000,
      categoryId: catalog.categoryId,
      stock: 5,
      ...extra,
    });
}

const noKurdishKeys = (value: unknown): string[] =>
  JSON.stringify(value).match(/"[A-Za-z]*(Ckb|_ckb|kurdishMissing)"/g) ?? [];

describe('الكتابة — الحقول الكردية مرفوضة صراحةً', () => {
  it.each([
    ['nameCkb', 'بەرهەم'],
    ['descriptionCkb', 'وەسف'],
    ['nameCkb', null],
  ] as const)('إنشاء منتج مع %s ← 400 برسالةٍ تسمّي السبب', async (key, value) => {
    const res = await product({ [key]: value });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(RETIRED);
  });

  it('تعديل منتج مع nameCkb ← 400 ولا يُكتب شيء', async () => {
    const created = (await product().expect(201)).body.data;
    const res = await api.patch(`/api/admin/products/${created.id}`).set(admin()).send({ nameAr: `${TAG} معدّل`, nameCkb: 'x' });
    expect(res.status).toBe(400);
    const { rows } = await db.query<{ name: string }>('SELECT name FROM products WHERE id = $1', [created.id]);
    expect(rows[0]!.name).toBe(created.nameAr);
  });

  it('خيارٌ بـnameCkb/valuesCkb، وتصميمٌ بـcolorNameCkb ← 400', async () => {
    const option = await product({ options: [{ name: 'المقاس', values: ['S'], valuesCkb: ['S'] }] });
    expect(option.status).toBe(400);
    const variant = await product({
      stock: undefined,
      variants: [{ colorName: '1', colorNameCkb: 'یەک', imageUrl: IMG('v1'), stock: 1 }],
    });
    expect(variant.status).toBe(400);
    expect(variant.body.message).toBe(RETIRED);
  });

  it('بنرٌ بـtitleCkb/subtitleCkb ← 400، وبالعربية وحدها يُنشأ', async () => {
    const refused = await api.post('/api/admin/banners').set(admin()).send({ imageUrl: IMG('b'), titleAr: 'عرض', titleCkb: 'ئۆفەر' });
    expect(refused.status).toBe(400);
    expect(refused.body.message).toBe(RETIRED);
    const ok = await api.post('/api/admin/banners').set(admin()).send({ imageUrl: IMG('b'), titleAr: 'عرض', subtitleAr: 'سطر' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    bannerIds.push(ok.body.data.id);
    expect(noKurdishKeys(ok.body.data)).toEqual([]);
  });
});

describe('القراءة — المحتوى عربيٌّ في الواجهة الكردية، والبيانات الخاملة لا تصل ولا تُمحى', () => {
  let productId: string;
  let variantId: string;

  beforeAll(async () => {
    const created = (
      await product({
        stock: undefined,
        variantKind: 'design',
        variants: [{ colorName: 'سوكونا', imageUrl: IMG('d1'), stock: 3 }],
        options: [{ name: 'المقاس', values: ['S', 'M'] }],
      }).expect(201)
    ).body.data;
    productId = created.id;
    variantId = created.variants[0].id;
    // بيانات كردية «قديمة» كما تركتها 047 واللوحة قبل التقاعد.
    await db.query(`UPDATE products SET name_ckb = 'بەرهەم', description_ckb = 'وەسف' WHERE id = $1`, [productId]);
    await db.query(`UPDATE product_variants SET color_name_ckb = 'سوکونا' WHERE id = $1`, [variantId]);
    await db.query(`UPDATE product_options SET name_ckb = 'قەبارە', values_ckb = ARRAY['س','م'] WHERE product_id = $1`, [productId]);
  });

  it('[CRITICAL] التفاصيل بالكردية: الاسم والوصف والتصميم والخيار عربية، ولا حقل كردي', async () => {
    const res = await api.get(`/api/catalog/products/${productId}`).set('Accept-Language', 'ckb').expect(200);
    expect(res.body.data).toMatchObject({
      name: `${TAG} منتج ${counter}`,
      description: 'وصف عربي',
      variants: [expect.objectContaining({ colorName: 'سوكونا', colorNameAr: 'سوكونا' })],
      options: [expect.objectContaining({ name: 'المقاس', values: ['S', 'M'] })],
    });
    expect(noKurdishKeys(res.body.data)).toEqual([]);
  });

  it('القوائم والرئيسية والبحث بالكردية عربية', async () => {
    const list = await api.get('/api/catalog/products').query({ categoryId: catalog.categoryId, limit: 50 }).set('Accept-Language', 'ckb').expect(200);
    const mine = (list.body.data.items as Array<{ id: string; name: string }>).find((p) => p.id === productId);
    expect(mine?.name).toBe(`${TAG} منتج ${counter}`);
    const home = await api.get('/api/catalog/home').set('Accept-Language', 'ckb').expect(200);
    expect(noKurdishKeys(home.body.data)).toEqual([]);
  });

  it('[CRITICAL] البحث بالعربية يجد المنتج في الواجهة الكردية؛ والكلمة الكردية الخاملة لا تجده', async () => {
    const { token } = await registerAndLogin();
    const ar = await api.get('/api/catalog/products/search').query({ q: `${TAG} منتج` }).set('Authorization', `Bearer ${token}`).set('Accept-Language', 'ckb').expect(200);
    expect((ar.body.data.items as Array<{ id: string }>).some((p) => p.id === productId)).toBe(true);
    const ckb = await api.get('/api/catalog/products/search').query({ q: 'بەرهەم' }).set('Authorization', `Bearer ${token}`).set('Accept-Language', 'ckb').expect(200);
    expect((ckb.body.data.items as Array<{ id: string }>).some((p) => p.id === productId)).toBe(false);
  });

  it('[CRITICAL] حفظ المنتج من اللوحة لا يمحو البيانات الكردية الخاملة', async () => {
    const detail = (await api.get(`/api/admin/products/${productId}`).set(admin()).expect(200)).body.data;
    const res = await api.patch(`/api/admin/products/${productId}`).set(admin()).send({
      nameAr: detail.nameAr,
      price: 11000,
      options: [{ name: 'المقاس', values: ['S', 'M'] }],
      variants: detail.variants.map((v: { id: string; colorName: string; imageUrl: string; stock: number }) => ({
        id: v.id,
        colorName: v.colorName,
        imageUrl: v.imageUrl,
        stock: v.stock,
        expectedStock: v.stock,
      })),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(noKurdishKeys(res.body.data)).toEqual([]);
    const { rows: p } = await db.query('SELECT name_ckb, description_ckb FROM products WHERE id = $1', [productId]);
    expect(p[0]).toEqual({ name_ckb: 'بەرهەم', description_ckb: 'وەسف' });
    const { rows: v } = await db.query('SELECT color_name_ckb FROM product_variants WHERE id = $1', [variantId]);
    expect(v[0]).toEqual({ color_name_ckb: 'سوکونا' });
    const { rows: o } = await db.query('SELECT name_ckb, values_ckb FROM product_options WHERE product_id = $1', [productId]);
    expect(o[0]).toEqual({ name_ckb: 'قەبارە', values_ckb: ['س', 'م'] });
  });

  it('خيارٌ تغيّرت قيمه لا تُنقل إليه ترجمةٌ لم تعد تطابقه', async () => {
    await api.patch(`/api/admin/products/${productId}`).set(admin()).send({ options: [{ name: 'المقاس', values: ['S', 'M', 'L'] }] }).expect(200);
    const { rows } = await db.query('SELECT name_ckb, values_ckb FROM product_options WHERE product_id = $1', [productId]);
    expect(rows[0]).toEqual({ name_ckb: null, values_ckb: [] });
  });

  it('[CRITICAL] السلة والطلب ولقطته عربية في الواجهة الكردية؛ ولا لقطة كردية جديدة', async () => {
    const shopper = await registerAndLogin();
    const auth = { Authorization: `Bearer ${shopper.token}` };
    await api.patch('/api/auth/me').set(auth).send({ preferredLanguage: 'ckb' }).expect(200);
    await api.post('/api/cart').set(auth).send({ productId, variantId, quantity: 1, optionValue: 'S' }).expect(200);
    const cart = await api.get('/api/cart').set(auth).expect(200);
    expect(cart.body.data.items[0]).toMatchObject({ productName: `${TAG} منتج ${counter}`, variantColorName: 'سوكونا' });
    expect(noKurdishKeys(cart.body.data)).toEqual([]);
    const order = await api
      .post('/api/orders')
      .set(auth)
      .send({ governorateId: catalog.governorateId, fullAddress: 'بغداد', phone: '07700000000' });
    expect(order.status, JSON.stringify(order.body)).toBe(201);
    expect(noKurdishKeys(order.body.data)).toEqual([]);
    const { rows } = await db.query(
      'SELECT product_name, product_name_ckb, variant_color_name, variant_color_name_ckb FROM order_items WHERE order_id = $1',
      [order.body.data.id],
    );
    expect(rows[0]).toEqual({
      product_name: `${TAG} منتج ${counter}`,
      product_name_ckb: null,
      variant_color_name: 'سوكونا',
      variant_color_name_ckb: null,
    });
  });

  it('[CRITICAL] طلبٌ قديم بلقطةٍ كردية يُقرأ عربياً — واللقطة باقية في القاعدة', async () => {
    const { rows } = await db.query<{ order_id: string }>(
      `UPDATE order_items SET product_name_ckb = 'لقطە' WHERE product_id = $1 RETURNING order_id`,
      [productId],
    );
    const orderId = rows[0]!.order_id;
    const res = await api.get(`/api/admin/orders/${orderId}`).set(admin()).expect(200);
    expect(res.body.data.items[0].productName).toBe(`${TAG} منتج ${counter}`);
    expect(noKurdishKeys(res.body.data)).toEqual([]);
    const { rows: kept } = await db.query('SELECT product_name_ckb FROM order_items WHERE order_id = $1', [orderId]);
    expect(kept[0]).toEqual({ product_name_ckb: 'لقطە' });
  });
});

describe('البنرات — عربية في الواجهة الكردية', () => {
  it('[CRITICAL] بنرٌ بكرديةٍ خاملة يُعرض بعربيّته؛ وبنرٌ كرديُّ النصّ وحده يُعرض بلا نصّ', async () => {
    const both = (await api.post('/api/admin/banners').set(admin()).send({ imageUrl: IMG('b1'), titleAr: 'عرض الشتاء' }).expect(201)).body.data;
    bannerIds.push(both.id);
    await db.query(`UPDATE banners SET title_ckb = 'ئۆفەری زستان' WHERE id = $1`, [both.id]);
    const onlyCkb = (await api.post('/api/admin/banners').set(admin()).send({ imageUrl: IMG('b2') }).expect(201)).body.data;
    bannerIds.push(onlyCkb.id);
    await db.query(`UPDATE banners SET title_ckb = 'تەنها کوردی' WHERE id = $1`, [onlyCkb.id]);

    const home = await api.get('/api/catalog/home').set('Accept-Language', 'ckb').expect(200);
    const banners = home.body.data.banners as Array<{ id: string; title: string | null; titleAr: string | null }>;
    expect(banners.find((b) => b.id === both.id)).toMatchObject({ title: 'عرض الشتاء', titleAr: 'عرض الشتاء' });
    expect(banners.find((b) => b.id === onlyCkb.id)).toMatchObject({ title: null, titleAr: null });
    expect(noKurdishKeys(home.body.data)).toEqual([]);

    // تعديل الصورة لا يمحو الكردية الخاملة.
    await api.patch(`/api/admin/banners/${both.id}`).set(admin()).send({ imageUrl: IMG('b1-v2') }).expect(200);
    const { rows } = await db.query('SELECT title_ckb FROM banners WHERE id = $1', [both.id]);
    expect(rows[0]).toEqual({ title_ckb: 'ئۆفەری زستان' });
  });
});
