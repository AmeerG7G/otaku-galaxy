import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/database/pool.js';
import { CATALOG_UNPRICED_HEADER } from '../src/controllers/catalogController.js';
import { api, createAdminUser, seedTestCatalog } from './helpers.js';

/**
 * [CRITICAL] بنرٌ يقود إلى منتجٍ لا يراه الزبون (100).
 *
 * القاعدة قاعدة المنتج نفسها: يُعرض البنر في الرئيسية متى كانت صفحة منتجه
 * ستُفتح لهذا العميل. مخفيٌّ أو مجدولٌ لم يظهر أو غير موجود ⇒ لا بنر؛ «قريباً»
 * يُعرض لمن يطلب المنتجات غير المسعَّرة (`X-OG-Unpriced: 1`)؛ المتاح للجميع.
 * البنر نفسه لا يُحذف ولا تُمسّ وجهته، ويعود من تلقائه حين يظهر المنتج. اللوحة
 * ترى كل البنرات مع حال منتج الوجهة.
 */
describe('[CRITICAL] بنرات المنتجات تتبع ظهور المنتج', () => {
  const TAG = `BANNER-VIS ${Date.now()}`;
  let catalog: Awaited<ReturnType<typeof seedTestCatalog>>;
  let adminToken: string;
  const admin = () => ({ Authorization: `Bearer ${adminToken}` });
  const optIn = { [CATALOG_UNPRICED_HEADER]: '1' };
  const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  const products: Record<string, string> = {};
  const banners: Record<string, string> = {};

  beforeAll(async () => {
    catalog = await seedTestCatalog();
    adminToken = await createAdminUser();
    const make = async (key: string, overrides: Record<string, unknown>) => {
      const res = await api.post('/api/admin/products').set(admin()).send({
        nameAr: `${TAG} ${key}`, descriptionAr: 'وصف', price: 5000, categoryId: catalog.categoryId,
        stock: 3, images: ['/uploads/b.webp'], options: [], ...overrides,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      products[key] = res.body.data.id;
    };
    await make('available', {});
    await make('hidden', { isActive: false });
    await make('scheduled', { publishAt: inHours(24) });
    await make('comingSoon', { availableForSaleAt: inHours(24) });
    const banner = async (key: string, destinationValue: string | null, placement = 'promo', destinationType = 'product') => {
      const res = await api.post('/api/admin/banners').set(admin()).send({
        imageUrl: '/uploads/banner/test/v.png', titleAr: `${TAG} ${key}`, placement, destinationType, destinationValue,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      banners[key] = res.body.data.id;
      return res.body.data;
    };
    for (const key of Object.keys(products)) await banner(key, products[key]!);
    await banner('missing', '00000000-0000-4000-8000-000000000000');
    await banner('notAnId', 'ليس-معرّفاً');
    await banner('category', catalog.categoryId, 'promo', 'category');
  });

  afterAll(async () => {
    await db.query(`DELETE FROM banners WHERE title LIKE '${TAG}%'`);
    await db.query(`DELETE FROM products WHERE name LIKE '${TAG}%'`);
  });

  const homeIds = async (headers: Record<string, string>) => {
    const home = (await api.get('/api/catalog/home').set(headers).expect(200)).body.data;
    const ids = (list: Array<{ id: string }>) => list.map((b) => b.id);
    return { all: ids(home.banners), promo: ids(home.promoBanners), hero: home.heroBanner?.id as string | undefined };
  };

  it('الرئيسية: لا بنر لمنتجٍ مخفي أو مجدول أو غير موجود؛ المتاح وغير المنتج كما كانا', async () => {
    for (const headers of [{}, optIn]) {
      const { all, promo } = await homeIds(headers);
      for (const list of [all, promo]) {
        expect(list).toContain(banners.available);
        expect(list).toContain(banners.category);
        expect(list).not.toContain(banners.hidden);
        expect(list).not.toContain(banners.scheduled);
        expect(list).not.toContain(banners.missing);
        expect(list).not.toContain(banners.notAnId);
      }
    }
  });

  it('«قريباً»: البنر لمن يفتح صفحة المنتج (الترويسة) وحده — كما المنتج نفسه', async () => {
    expect((await homeIds(optIn)).all).toContain(banners.comingSoon);
    expect((await homeIds({})).all).not.toContain(banners.comingSoon);
    // البنر يطابق ما تفعله صفحة المنتج للعميل نفسه.
    await api.get(`/api/catalog/products/${products.comingSoon}`).set(optIn).expect(200);
    await api.get(`/api/catalog/products/${products.comingSoon}`).expect(404);
  });

  it('اللوحة ترى كل البنرات بحال منتج الوجهة، والبيانات لا تُمسّ', async () => {
    const listed = (await api.get('/api/admin/banners').set(admin()).expect(200)).body.data.items as Array<Record<string, unknown>>;
    const status = (key: string) => listed.find((b) => b.id === banners[key]);
    expect(status('available')).toMatchObject({ destinationProductStatus: 'visible', destinationValue: products.available, isActive: true });
    expect(status('hidden')).toMatchObject({ destinationProductStatus: 'not_public', destinationValue: products.hidden, isActive: true });
    expect(status('scheduled')).toMatchObject({ destinationProductStatus: 'not_public' });
    expect(status('comingSoon')).toMatchObject({ destinationProductStatus: 'coming_soon' });
    expect(status('missing')).toMatchObject({ destinationProductStatus: 'missing' });
    expect(status('notAnId')).toMatchObject({ destinationProductStatus: 'missing', destinationValue: 'ليس-معرّفاً' });
    expect(status('category')).toMatchObject({ destinationProductStatus: null });
  });

  it('يعود البنر من تلقائه حين يُنشر المنتج، ويختفي حين يُخفى — بلا تعديل البنر', async () => {
    await api.post(`/api/admin/products/${products.hidden}/publication`).set(admin()).send({ action: 'publish_now' }).expect(200);
    expect((await homeIds({})).all).toContain(banners.hidden);
    await api.post(`/api/admin/products/${products.hidden}/publication`).set(admin()).send({ action: 'hide' }).expect(200);
    expect((await homeIds({})).all).not.toContain(banners.hidden);

    // موعد الظهور يحلّ ⇒ البنر يظهر في لحظته (لا ينتظر مهمة).
    await db.query(`UPDATE products SET publish_at = now() - interval '1 second' WHERE id = $1`, [products.scheduled]);
    expect((await homeIds({})).all).toContain(banners.scheduled);
  });

  it('اللوحة الكبيرة: بنرٌ لمنتجٍ مخفي لا يحتلّها — يأخذها التالي', async () => {
    const hero = async (key: string, product: string, sortOrder: number) =>
      (await api.post('/api/admin/banners').set(admin()).send({
        imageUrl: '/uploads/banner/test/h.png', titleAr: `${TAG} ${key}`, placement: 'hero',
        destinationType: 'product', destinationValue: product, sortOrder,
      }).expect(201)).body.data as { id: string; destinationProductStatus: string };
    await db.query(`UPDATE banners SET is_active = FALSE WHERE placement = 'hero' AND title NOT LIKE '${TAG}%' AND is_active`);
    const first = await hero('hero-hidden', products.hidden!, 0);
    const second = await hero('hero-visible', products.available!, 1);
    // الإنشاء يعيد حال الوجهة فوراً.
    expect(first.destinationProductStatus).toBe('not_public');
    expect((await homeIds({})).hero).toBe(second.id);
  });
});
