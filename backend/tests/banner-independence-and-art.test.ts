import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/database/pool.js';
import {
  api,
  createAdminUser,
  createSubAdmin,
  purgeSubAdmins,
  registerUploadedPhoto,
  seedTestCatalog,
} from './helpers.js';

/**
 * البنرات يديرها المسؤول وحده (2026-12-02).
 *
 * شكويان: «حذفتُ كل البنرات وما زال بنرٌ يظهر» و«خصمٌ ٩٪ على منتجٍ أظهر بنراً
 * يعلن عنه». المصدر كان التطبيق (بطاقة «خصومات فعّالة» مركّبة من أسعار
 * المنتجات)، لا الخادم — وهذه السويت تثبّت أن الخادم لا يركّب بنراً ولا
 * يمسّ البنرات حين يتغيّر سعر منتج، كي لا ينتقل الاحتياط إلى هنا يوماً.
 *
 * ثم موضع صورة بنر البطل وحجمها (101): الافتراضي `null`، الحفظ، العودة،
 * والحدود.
 */

const PRODUCT_PREFIX = 'منتج استقلال البنر';

let adminToken: string;
let imageUrl: string;
let productId: string;

async function home() {
  const res = await api.get('/api/catalog/home').expect(200);
  return res.body.data as {
    banners: { id: string }[];
    heroBanner: { id: string; artPlacement: unknown } | null;
    promoBanners: { id: string }[];
    offers: { id: string; discountPercent: number | null }[];
  };
}

async function bannerRows() {
  const { rows } = await db.query(
    `SELECT id, image_url, title, subtitle, placement, destination_type, destination_value,
            sort_order, is_active, art_x, art_y, art_scale, updated_at
       FROM banners ORDER BY id`,
  );
  return rows;
}

async function createBanner(body: Record<string, unknown>) {
  const res = await api
    .post('/api/admin/banners')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ imageUrl, destinationType: 'none', ...body })
    .expect(201);
  return res.body.data as { id: string; artPlacement: unknown };
}

function patchBanner(id: string, body: Record<string, unknown>, token = adminToken) {
  return api.patch(`/api/admin/banners/${id}`).set('Authorization', `Bearer ${token}`).send(body);
}

function setPreviousPrice(previousPrice: number | null) {
  return api
    .patch(`/api/admin/products/${productId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ previousPrice })
    .expect(200);
}

beforeAll(async () => {
  await seedTestCatalog();
  adminToken = await createAdminUser();
  imageUrl = await registerUploadedPhoto();
  // منتجٌ عرضٌ بسعر ٢٥٠٠٠ — يظهر في «العروض» على الرئيسية.
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (name, description, price, stock, category_id, is_active, is_offer)
     VALUES ($1, 'وصف', 25000, 5,
             (SELECT id FROM categories ORDER BY created_at LIMIT 1), TRUE, TRUE)
     RETURNING id`,
    [`${PRODUCT_PREFIX} ${Math.random().toString(36).slice(2, 8)}`],
  );
  productId = rows[0]!.id;
  await db.query(
    `INSERT INTO product_images (product_id, url, sort_order) VALUES ($1, '/uploads/a.png', 0)`,
    [productId],
  );
});

beforeEach(async () => {
  await db.query('DELETE FROM banners');
  await db.query('UPDATE products SET previous_price = NULL WHERE id = $1', [productId]);
});

afterAll(async () => {
  await db.query('DELETE FROM banners');
  await db.query('DELETE FROM products WHERE name LIKE $1', [`${PRODUCT_PREFIX}%`]);
  await purgeSubAdmins();
});

describe('لا بنر إلا ما أنشأه المسؤول', () => {
  it('صفر بنرات نشطة ← صفر بنرات في الرئيسية، حتى مع خصمٍ حقيقي', async () => {
    await setPreviousPrice(27_473); // ٢٥٠٠٠ من ٢٧٤٧٣ = خصم ٩٪
    const data = await home();
    expect(data.offers.find((p) => p.id === productId)?.discountPercent).toBe(9);
    expect(data.banners).toEqual([]);
    expect(data.heroBanner).toBeNull();
    expect(data.promoBanners).toEqual([]);
  });

  it('حذف آخر بنر لا يُرجع بنراً احتياطياً', async () => {
    const hero = await createBanner({ placement: 'hero' });
    const promo = await createBanner({ placement: 'promo' });
    expect((await home()).heroBanner?.id).toBe(hero.id);

    for (const id of [hero.id, promo.id]) {
      await api
        .delete(`/api/admin/banners/${id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
    }
    const data = await home();
    expect(data.banners).toEqual([]);
    expect(data.heroBanner).toBeNull();
    expect(data.promoBanners).toEqual([]);
    expect(await bannerRows()).toEqual([]);
  });

  it('البنر الموقوف لا يُعاد محتوىً نشطاً', async () => {
    const hero = await createBanner({ placement: 'hero' });
    await patchBanner(hero.id, { isActive: false }).expect(200);
    const data = await home();
    expect(data.heroBanner).toBeNull();
    expect(data.banners).toEqual([]);
  });

  it('خصم ٩٪ على منتج لا يُنشئ بنراً', async () => {
    await setPreviousPrice(27_473);
    expect(await bannerRows()).toEqual([]);
    expect((await home()).promoBanners).toEqual([]);
  });

  it('تغيير الخصم أو إزالته لا يمسّ البنرات اليدوية', async () => {
    const hero = await createBanner({ placement: 'hero', titleAr: 'بطل يدوي' });
    const promo = await createBanner({ placement: 'promo', titleAr: 'ترويج يدوي' });
    const before = await bannerRows();

    await setPreviousPrice(27_473); // ٩٪
    await setPreviousPrice(50_000); // ٥٠٪
    await setPreviousPrice(null); // إزالة الخصم

    expect(await bannerRows()).toEqual(before);
    const data = await home();
    expect(data.heroBanner?.id).toBe(hero.id);
    expect(data.promoBanners.map((b) => b.id)).toEqual([promo.id]);
  });

  it('البنرات المُنشأة صراحةً تظهر كما هي', async () => {
    const hero = await createBanner({ placement: 'hero' });
    const first = await createBanner({ placement: 'promo', sortOrder: 0 });
    const second = await createBanner({ placement: 'promo', sortOrder: 1 });
    const data = await home();
    expect(data.heroBanner?.id).toBe(hero.id);
    expect(data.promoBanners.map((b) => b.id)).toEqual([first.id, second.id]);
  });
});

describe('موضع صورة بنر البطل وحجمها (101)', () => {
  it('البنر الجديد والقائم بلا موضع: `null` = الرسم الافتراضي', async () => {
    const hero = await createBanner({ placement: 'hero' });
    expect(hero.artPlacement).toBeNull();
    expect((await home()).heroBanner?.artPlacement).toBeNull();
  });

  it('الحفظ يصل التطبيق ويبقى بعد إعادة الجلب، ولا يمسّ بقية الحقول', async () => {
    const hero = await createBanner({ placement: 'hero', titleAr: 'عنوان', destinationType: 'none' });
    const placement = { x: 0.25, y: 0.6, scale: 1.35 };
    const res = await patchBanner(hero.id, { artPlacement: placement }).expect(200);
    expect(res.body.data.artPlacement).toEqual(placement);
    expect(res.body.data.titleAr).toBe('عنوان');

    const list = await api
      .get('/api/admin/banners')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(list.body.data.items.find((b: { id: string }) => b.id === hero.id).artPlacement).toEqual(placement);
    expect((await home()).heroBanner?.artPlacement).toEqual(placement);

    // حفظ الموضع لا يمسّ أي عمودٍ آخر: النصّ والوجهة والترتيب والتفعيل والموضع.
    const columns = `image_url, title, subtitle, title_ckb, subtitle_ckb, placement,
                     destination_type, destination_value, sort_order, is_active`;
    const before = await db.query(`SELECT ${columns} FROM banners WHERE id = $1`, [hero.id]);
    await patchBanner(hero.id, { artPlacement: { x: 0.9, y: 0.1, scale: 0.75 } }).expect(200);
    const after = await db.query(`SELECT ${columns} FROM banners WHERE id = $1`, [hero.id]);
    expect(after.rows[0]).toEqual(before.rows[0]);
    await patchBanner(hero.id, { artPlacement: placement }).expect(200);

    // تعديلٌ آخر بلا `artPlacement` لا يمسّ الموضع.
    await patchBanner(hero.id, { titleAr: 'عنوان جديد' }).expect(200);
    expect((await home()).heroBanner?.artPlacement).toEqual(placement);
  });

  it('`null` يعيد الموضع الافتراضي', async () => {
    const hero = await createBanner({ placement: 'hero' });
    await patchBanner(hero.id, { artPlacement: { x: 1, y: 0, scale: 2 } }).expect(200);
    const res = await patchBanner(hero.id, { artPlacement: null }).expect(200);
    expect(res.body.data.artPlacement).toBeNull();
    const { rows } = await db.query('SELECT art_x, art_y, art_scale FROM banners WHERE id = $1', [hero.id]);
    expect(rows[0]).toEqual({ art_x: null, art_y: null, art_scale: null });
  });

  it.each([
    ['x فوق ١', { x: 1.01, y: 0.5, scale: 1 }],
    ['x سالب', { x: -0.1, y: 0.5, scale: 1 }],
    ['y فوق ١', { x: 0.5, y: 1.5, scale: 1 }],
    ['حجمٌ أصغر من ٠٫٥', { x: 0.5, y: 0.5, scale: 0.4 }],
    ['حجمٌ أكبر من ٢', { x: 0.5, y: 0.5, scale: 2.5 }],
    ['قيمة نصّية', { x: '0.5', y: 0.5, scale: 1 }],
    ['قيمة ناقصة', { x: 0.5, y: 0.5 }],
    ['مفتاح مجهول', { x: 0.5, y: 0.5, scale: 1, rotate: 10 }],
  ])('يُرفض: %s', async (_label, artPlacement) => {
    const hero = await createBanner({ placement: 'hero' });
    const res = await patchBanner(hero.id, { artPlacement }).expect(400);
    expect(typeof res.body.message).toBe('string');
    const { rows } = await db.query('SELECT art_x FROM banners WHERE id = $1', [hero.id]);
    expect(rows[0].art_x).toBeNull();
  });

  it('الحدود مقبولة كما هي', async () => {
    const hero = await createBanner({ placement: 'hero' });
    for (const placement of [
      { x: 0, y: 0, scale: 0.5 },
      { x: 1, y: 1, scale: 2 },
    ]) {
      const res = await patchBanner(hero.id, { artPlacement: placement }).expect(200);
      expect(res.body.data.artPlacement).toEqual(placement);
    }
  });

  it('قيد القاعدة: الموضع الثلاثي معاً أو لا شيء، وفي حدوده', async () => {
    const hero = await createBanner({ placement: 'hero' });
    await expect(db.query('UPDATE banners SET art_x = 0.5 WHERE id = $1', [hero.id])).rejects.toThrow(
      /banners_art_placement_complete/,
    );
    await expect(
      db.query('UPDATE banners SET art_x = 2, art_y = 0.5, art_scale = 1 WHERE id = $1', [hero.id]),
    ).rejects.toThrow(/banners_art_placement_range/);
  });

  it('مسؤولٌ بلا صلاحية البنرات لا يحفظ موضعاً', async () => {
    const hero = await createBanner({ placement: 'hero' });
    const { token: subToken } = await createSubAdmin(['products']);
    await patchBanner(hero.id, { artPlacement: { x: 0.5, y: 0.5, scale: 1 } }, subToken).expect(403);
    await api
      .patch(`/api/admin/banners/${hero.id}`)
      .send({ artPlacement: { x: 0.5, y: 0.5, scale: 1 } })
      .expect(401);
  });
});
