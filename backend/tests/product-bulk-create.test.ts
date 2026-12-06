import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config/index.js';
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
 * [CRITICAL] إنشاء المنتجات بالجملة (STEP 100، هجرة 108).
 *
 * صورةٌ رئيسية ← منتجٌ مستقلّ كامل (معرّف، اسم، وصف، سعر، مخزون، قسم، معرض،
 * نشر). الدفعة كلها أو لا شيء، ومفتاح `Idempotency-Key` يمنع التكرار عند الإعادة.
 * كل صفٍّ يُنشئه هذا الملف يحمل `TAG` ويُحذف في `afterAll` (قاعدة فارغة في CI).
 */
describe('[CRITICAL] POST /api/admin/products/bulk', () => {
  const TAG = `BULK ${Date.now()}`;
  let catalog: Awaited<ReturnType<typeof seedTestCatalog>>;
  let adminToken: string;
  let otherCategoryId: string;
  let otherSubcategoryId: string;
  const createdMedia: string[] = [];
  const usedKeys: string[] = [];
  const admin = () => ({ Authorization: `Bearer ${adminToken}` });

  /** صورة منتجٍ «مرفوعة» — صفّ `media_files` كما يكتبه مسار الرفع الحقيقي. */
  async function productImage(purpose = 'product'): Promise<string> {
    const key = `${purpose}/bulk-test/${randomUUID()}.webp`;
    const url = `${config.uploads.publicPath}/${key}`;
    await db.query(
      `INSERT INTO media_files (storage_key, url, purpose, mime_type, size_bytes, uploaded_by)
       VALUES ($1, $2, $3, 'image/webp', 2048, NULL)`,
      [key, url, purpose],
    );
    createdMedia.push(url);
    return url;
  }

  async function items(count: number, extraImages = 0) {
    const out = [];
    for (let i = 0; i < count; i += 1) {
      const images = [await productImage()];
      for (let j = 0; j < extraImages; j += 1) images.push(await productImage());
      out.push({
        nameAr: `${TAG} قلم`,
        descriptionAr: 'وصف مشترك',
        price: 5000,
        stock: 7,
        images,
      });
    }
    return out;
  }

  function post(body: unknown, key: string | null = randomUUID(), headers = admin()) {
    if (key) usedKeys.push(key);
    const req = api.post('/api/admin/products/bulk').set(headers);
    return key ? req.set('Idempotency-Key', key).send(body as object) : req.send(body as object);
  }

  const countTagged = async () =>
    Number((await db.query(`SELECT count(*) FROM products WHERE name LIKE $1`, [`${TAG}%`])).rows[0].count);

  beforeAll(async () => {
    catalog = await seedTestCatalog();
    adminToken = await createAdminUser();
    const category = await db.query<{ id: string }>(
      `INSERT INTO categories (name, image_url) VALUES ($1, '') RETURNING id`,
      [`${TAG} قسم آخر`],
    );
    otherCategoryId = category.rows[0]!.id;
    const sub = await db.query<{ id: string }>(
      `INSERT INTO subcategories (category_id, name) VALUES ($1, $2) RETURNING id`,
      [otherCategoryId, `${TAG} فرعي`],
    );
    otherSubcategoryId = sub.rows[0]!.id;
  });

  afterAll(async () => {
    await db.query(`DELETE FROM admin_audit_log WHERE action = 'product.bulk_create' AND target_id = ANY($1::text[])`, [usedKeys]);
    await db.query('DELETE FROM product_bulk_batches WHERE idempotency_key = ANY($1::uuid[])', [usedKeys]);
    await db.query(`DELETE FROM products WHERE name LIKE $1`, [`${TAG}%`]);
    await db.query('DELETE FROM media_files WHERE url = ANY($1::text[])', [createdMedia]);
    await db.query('DELETE FROM subcategories WHERE id = $1', [otherSubcategoryId]);
    await db.query('DELETE FROM categories WHERE id = $1', [otherCategoryId]);
    await purgeSubAdmins();
  });

  it('creates 80 independent products, each with its own gallery, stock and category', async () => {
    const batch = await items(80);
    // معارض مختلفة الطول: الأول ٣ صور، الثاني صورتان، والبقية الرئيسية وحدها.
    batch[0]!.images.push(await productImage(), await productImage());
    batch[1]!.images.push(await productImage());
    batch[0]!.nameAr = `${TAG} قلم ناروتو`;
    batch[5]!.price = 7000;
    batch[9]!.stock = 0;
    const key = randomUUID();

    const res = await post(
      { categoryId: catalog.categoryId, subcategoryId: catalog.subcategoryId, items: batch },
      key,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.count).toBe(80);
    expect(res.body.data.replayed).toBe(false);
    const created = res.body.data.products as Array<{ index: number; id: string; nameAr: string }>;
    expect(created.map((p) => p.index)).toEqual([...Array(80).keys()]);
    expect(new Set(created.map((p) => p.id)).size).toBe(80);

    const { rows } = await db.query<{
      id: string; name: string; description: string; price: string; stock: number;
      category_id: string; subcategory_id: string; is_active: boolean; publish_at: Date | null; variant_kind: string;
    }>(
      `SELECT id, name, description, price, stock, category_id, subcategory_id, is_active, publish_at, variant_kind
         FROM products WHERE id = ANY($1::uuid[])`,
      [created.map((p) => p.id)],
    );
    expect(rows).toHaveLength(80);
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const [index, item] of batch.entries()) {
      const row = byId.get(created[index]!.id)!;
      expect(row.name).toBe(item.nameAr);
      expect(row.description).toBe('وصف مشترك');
      expect(Number(row.price)).toBe(item.price);
      expect(row.stock).toBe(item.stock);
      expect(row.category_id).toBe(catalog.categoryId);
      expect(row.subcategory_id).toBe(catalog.subcategoryId);
      expect(row.is_active).toBe(true);
      expect(row.publish_at).toBeNull();
      expect(row.variant_kind).toBe('design');
      const gallery = await db.query<{ url: string }>(
        'SELECT url FROM product_images WHERE product_id = $1 ORDER BY sort_order',
        [row.id],
      );
      // معرض كل منتج صوره وحدها، بترتيبها، والرئيسية أولاً.
      expect(gallery.rows.map((g) => g.url)).toEqual(item.images);
    }
    // لا ألوان ولا تصاميم: كل منتجٍ مخزونه في `products.stock`.
    const variants = await db.query('SELECT 1 FROM product_variants WHERE product_id = ANY($1::uuid[])', [
      created.map((p) => p.id),
    ]);
    expect(variants.rowCount).toBe(0);

    const batchRow = await db.query<{ product_ids: string[] }>(
      'SELECT product_ids FROM product_bulk_batches WHERE idempotency_key = $1',
      [key],
    );
    expect(batchRow.rows[0]!.product_ids).toEqual(created.map((p) => p.id));

    // سجلّ تدقيقٍ واحد بالعدد والمعرّفات — لا صفّ عامٌّ ثانٍ من الوسيط.
    const audit = await db.query<{ action: string; target_type: string; details: Record<string, unknown> }>(
      `SELECT action, target_type, details FROM admin_audit_log
        WHERE target_id = $1 OR (action = 'POST /products/bulk' AND created_at > now() - interval '1 minute')`,
      [key],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]!.action).toBe('product.bulk_create');
    expect(audit.rows[0]!.target_type).toBe('product_bulk_batch');
    expect(audit.rows[0]!.details).toMatchObject({
      count: 80,
      categoryId: catalog.categoryId,
      subcategoryId: catalog.subcategoryId,
      isActive: true,
      publishAt: null,
      firstProductId: created[0]!.id,
    });
    // المعرّفات كاملةً في سجلّ الدفعة (أعلاه) لا في التدقيق المقصوص.
    expect(audit.rows[0]!.details).not.toHaveProperty('productIds');
  }, 60_000);

  it('rejects 81 products before creating anything', async () => {
    const before = await countTagged();
    const res = await post({ categoryId: catalog.categoryId, items: await items(81) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.items[0]).toMatchObject({ index: null, field: 'items' });
    expect(await countTagged()).toBe(before);
  }, 30_000);

  it('reports every invalid item and field at once, with the product number', async () => {
    const batch = await items(4);
    batch[1]!.nameAr = 'ق';
    batch[2]!.images = [];
    (batch[3] as Record<string, unknown>).price = -1;
    const res = await post({ categoryId: catalog.categoryId, items: batch });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/^المنتج 2: /);
    const issues = res.body.error.details.items as Array<{ index: number; field: string }>;
    expect(issues.map((i) => [i.index, i.field])).toEqual([
      [1, 'nameAr'],
      [2, 'images'],
      [3, 'price'],
    ]);
  });

  it('requires a primary image that is an uploaded product image', async () => {
    const before = await countTagged();
    const cases: Array<[string, () => Promise<string>, RegExp]> = [
      ['missing', async () => `${config.uploads.publicPath}/product/bulk-test/${randomUUID()}.webp`, /غير موجودة/],
      ['review photo', async () => registerUploadedPhoto(), /ليست صورة منتج/],
      ['avatar purpose', async () => productImage('avatar'), /ليست صورة منتج/],
      ['external url', async () => 'https://example.com/a.png', /مرفوعة من الجهاز/],
    ];
    for (const [label, make, message] of cases) {
      const batch = await items(2);
      const bad = await make();
      batch[1]!.images = [bad];
      const res = await post({ categoryId: catalog.categoryId, items: batch });
      expect(res.status, label).toBe(400);
      expect(res.body.error.details.items, label).toEqual([
        expect.objectContaining({ index: 1, field: 'images.0', message: expect.stringMatching(message) }),
      ]);
      if (label === 'review photo') await db.query('DELETE FROM media_files WHERE url = $1', [bad]);
    }
    expect(await countTagged()).toBe(before);
  });

  it('rejects an image reference reused across products or inside one gallery', async () => {
    const batch = await items(3);
    batch[2]!.images.push(batch[0]!.images[0]!);
    batch[1]!.images.push(batch[1]!.images[0]!);
    const res = await post({ categoryId: catalog.categoryId, items: batch });
    expect(res.status).toBe(400);
    const issues = res.body.error.details.items as Array<{ index: number; field: string; message: string }>;
    expect(issues).toEqual([
      expect.objectContaining({ index: 1, field: 'images.1', message: expect.stringMatching(/مكرّرة في معرض هذا المنتج/) }),
      expect.objectContaining({ index: 2, field: 'images.1', message: expect.stringMatching(/المنتج 1/) }),
    ]);
  });

  it('checks the category and that the subcategory belongs to it', async () => {
    const batch = await items(1);
    const missing = await post({ categoryId: randomUUID(), items: batch });
    expect(missing.status).toBe(400);
    expect(missing.body.error.details.items[0]).toMatchObject({ index: null, field: 'categoryId' });

    const mismatch = await post({ categoryId: catalog.categoryId, subcategoryId: otherSubcategoryId, items: batch });
    expect(mismatch.status).toBe(400);
    expect(await countTagged()).toBeGreaterThanOrEqual(0);
    const leaked = await db.query('SELECT 1 FROM products WHERE subcategory_id = $1', [otherSubcategoryId]);
    expect(leaked.rowCount).toBe(0);
  });

  it('rejects unknown and retired keys instead of dropping them silently', async () => {
    const batch = await items(1);
    const kurdish = await post({ categoryId: catalog.categoryId, items: [{ ...batch[0], nameCkb: 'x' }] });
    expect(kurdish.status).toBe(400);
    expect(kurdish.body.error.details.items[0]).toMatchObject({ index: 0 });
    const variants = await post({ categoryId: catalog.categoryId, variants: [], items: batch });
    expect(variants.status).toBe(400);
  });

  it('[CRITICAL] a failure in one item rolls back the whole batch, and the key stays usable', async () => {
    const before = await countTagged();
    const failing = `${TAG} يفشل`;
    // حقن عطلٍ في البند الثالث فقط — بعد أن يُدرج البندان الأولان داخل المعاملة.
    await db.query(`
      CREATE OR REPLACE FUNCTION bulk_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.name = '${failing}' THEN
          RAISE EXCEPTION 'injected' USING ERRCODE = '23514', CONSTRAINT = 'bulk_test_injected';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER bulk_test_fail BEFORE INSERT ON products FOR EACH ROW EXECUTE FUNCTION bulk_test_fail();
    `);
    const key = randomUUID();
    const batch = await items(5);
    try {
      batch[2]!.nameAr = failing;
      const res = await post({ categoryId: catalog.categoryId, items: batch }, key);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_PRODUCT_FIELD');
      expect(res.body.message).toMatch(/^المنتج 3: /);
      expect(res.body.error.details.items).toEqual([expect.objectContaining({ index: 2 })]);
    } finally {
      await db.query('DROP TRIGGER IF EXISTS bulk_test_fail ON products; DROP FUNCTION IF EXISTS bulk_test_fail();');
    }
    expect(await countTagged()).toBe(before);
    const images = await db.query('SELECT 1 FROM product_images WHERE url = ANY($1::text[])', [
      batch.flatMap((item) => item.images),
    ]);
    expect(images.rowCount).toBe(0);
    const claimed = await db.query('SELECT 1 FROM product_bulk_batches WHERE idempotency_key = $1', [key]);
    expect(claimed.rowCount).toBe(0);

    // المفتاح لم يُستهلك: المسؤول يصحّح ويعيد بالمفتاح نفسه فتُنشأ الدفعة.
    batch[2]!.nameAr = `${TAG} مصحّح`;
    const retry = await post({ categoryId: catalog.categoryId, items: batch }, key);
    expect(retry.status).toBe(201);
    expect(await countTagged()).toBe(before + 5);
  });

  it('[CRITICAL] a retry with the same key and payload replays the batch; a different payload is 409', async () => {
    const key = randomUUID();
    const body = { categoryId: catalog.categoryId, items: await items(3) };
    const first = await post(body, key);
    expect(first.status).toBe(201);
    const afterFirst = await countTagged();

    const again = await post(body, key);
    expect(again.status).toBe(200);
    expect(again.headers['idempotency-replayed']).toBe('true');
    expect(again.body.data.replayed).toBe(true);
    expect(again.body.data.products).toEqual(first.body.data.products);
    expect(await countTagged()).toBe(afterFirst);

    const changed = await post({ ...body, items: body.items.map((item) => ({ ...item, price: 9000 })) }, key);
    expect(changed.status).toBe(409);
    expect(changed.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await countTagged()).toBe(afterFirst);

    // مفتاحٌ واحد لا يعيد دفعة مسؤولٍ آخر حتى بالجسم نفسه.
    const sub = await createSubAdmin(['products'], { suffix: 41 });
    const other = await post(body, key, { Authorization: `Bearer ${sub.token}` });
    expect(other.status).toBe(409);
  });

  it('[CRITICAL] concurrent submissions with one key create a single batch', async () => {
    const key = randomUUID();
    const body = { categoryId: catalog.categoryId, items: await items(10) };
    const before = await countTagged();
    const [a, b, c] = await Promise.all([post(body, key), post(body, key), post(body, key)]);
    const statuses = [a.status, b.status, c.status].sort();
    expect(statuses).toEqual([200, 200, 201]);
    const ids = [a, b, c].map((r) => (r.body.data.products as Array<{ id: string }>).map((p) => p.id).join());
    expect(new Set(ids).size).toBe(1);
    expect(await countTagged()).toBe(before + 10);
  });

  it('requires a valid Idempotency-Key header', async () => {
    const body = { categoryId: catalog.categoryId, items: await items(1) };
    const none = await post(body, null);
    expect(none.status).toBe(400);
    expect(none.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const bad = await api.post('/api/admin/products/bulk').set(admin()).set('Idempotency-Key', 'not-a-uuid').send(body);
    expect(bad.status).toBe(400);
  });

  describe('publication uses the existing scheduling (100)', () => {
    const publicStatus = async (id: string) => (await api.get(`/api/catalog/products/${id}`)).status;

    it('a scheduled batch stays hidden until publish_at, then appears without any job', async () => {
      const publishAt = new Date(Date.now() + 3 * 3_600_000).toISOString();
      const res = await post({ categoryId: catalog.categoryId, publishAt, items: await items(2) });
      expect(res.status).toBe(201);
      const ids = (res.body.data.products as Array<{ id: string }>).map((p) => p.id);
      const rows = await db.query<{ publish_at: Date; is_active: boolean }>(
        'SELECT publish_at, is_active FROM products WHERE id = ANY($1::uuid[])',
        [ids],
      );
      for (const row of rows.rows) {
        expect(row.publish_at.toISOString()).toBe(publishAt);
        expect(row.is_active).toBe(true);
      }
      for (const id of ids) expect(await publicStatus(id)).toBe(404);

      await db.query(`UPDATE products SET publish_at = now() - interval '1 minute' WHERE id = ANY($1::uuid[])`, [ids]);
      for (const id of ids) expect(await publicStatus(id)).toBe(200);
    });

    it('a sale time before the publish time is rejected like the single form', async () => {
      const res = await post({
        categoryId: catalog.categoryId,
        publishAt: '2030-01-02T09:00:00+03:00',
        availableForSaleAt: '2030-01-01T09:00:00+03:00',
        items: await items(1),
      });
      expect(res.status).toBe(400);
      expect(res.body.error.details.items[0]).toMatchObject({ index: null, field: 'availableForSaleAt' });
    });

    it('a hidden batch (isActive false) is not public; immediate batches are', async () => {
      const hidden = await post({ categoryId: catalog.categoryId, isActive: false, items: await items(1) });
      expect(hidden.status).toBe(201);
      expect(await publicStatus(hidden.body.data.products[0].id)).toBe(404);
      const now = await post({ categoryId: catalog.categoryId, items: await items(1) });
      expect(await publicStatus(now.body.data.products[0].id)).toBe(200);
    });
  });

  describe('permissions', () => {
    it('a sub-admin with the products section can create; without it cannot', async () => {
      const allowed = await createSubAdmin(['products'], { suffix: 42 });
      const ok = await post(
        { categoryId: catalog.categoryId, items: await items(1) },
        randomUUID(),
        { Authorization: `Bearer ${allowed.token}` },
      );
      expect(ok.status).toBe(201);
      const audit = await db.query<{ actor_id: string }>(
        `SELECT actor_id FROM admin_audit_log WHERE action = 'product.bulk_create' AND target_id = $1`,
        [usedKeys[usedKeys.length - 1]],
      );
      expect(audit.rows[0]!.actor_id).toBe(allowed.userId);

      const denied = await createSubAdmin(['banners', 'offers'], { suffix: 43 });
      const before = await countTagged();
      const res = await post(
        { categoryId: catalog.categoryId, items: await items(1) },
        randomUUID(),
        { Authorization: `Bearer ${denied.token}` },
      );
      expect(res.status).toBe(403);
      expect(await countTagged()).toBe(before);
    });
  });
});
