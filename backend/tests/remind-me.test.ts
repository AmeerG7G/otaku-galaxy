import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/database/pool.js';
import { isReminderEligible } from '../src/services/restockService.js';
import { api, createAdminUser, purgeTestUsers, registerAndLogin, seedTestCatalog } from './helpers.js';

/**
 * «ذكرني» — منتجٌ لم يُعلن سعره وله موعد توفرٍ قادم (2026-11-20).
 *
 * القاعدة المعتمدة: **الإشعار حين يصير المنتج قابلاً للشراء** — سعرٌ معلن،
 * مخزونٌ موجب، منتجٌ فعّال. الموعد وحده لا يُطلق شيئاً، وإعلان السعر وحده لا
 * يُطلق شيئاً. الاشتراك يبقى معلَّقاً حتى تجتمع الشروط الثلاثة، ثم يُستهلك
 * مع إشعاره في المعاملة نفسها — فلا إشعار مكرَّر.
 */
const AR_BODY = 'المنتج الذي طلبت تذكيراً به أصبح متاحاً الآن! يمكنك زيارة المتجر للاطلاع عليه.';
const TAG = 'ذكرني-اختبار';
const inDays = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

describe('«ذكرني»', () => {
  let catalog: Awaited<ReturnType<typeof seedTestCatalog>>;
  let adminToken: string;

  async function makeProduct(opts: { price?: number | null; stock?: number; restockAt?: string | null; active?: boolean }) {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO products (name, description, price, category_id, stock, is_active, restock_at)
       VALUES ($1, 'وصف', $2, $3, $4, $5, $6)
       RETURNING id`,
      [
        `${TAG} ${Math.random().toString(36).slice(2, 8)}`,
        opts.price === undefined ? null : opts.price,
        catalog.categoryId,
        opts.stock ?? 0,
        opts.active ?? true,
        opts.restockAt === undefined ? inDays(10) : opts.restockAt,
      ],
    );
    return rows[0]!.id;
  }

  const subscribe = (token: string, productId: string) =>
    api.post('/api/restock-subscriptions').set('Authorization', `Bearer ${token}`).send({ productId });

  const adminPatch = (id: string, body: Record<string, unknown>) =>
    api.patch(`/api/admin/products/${id}`).set('Authorization', `Bearer ${adminToken}`).send(body).expect(200);

  async function notificationsFor(userId: string, productId: string) {
    const { rows } = await db.query<{ type: string; title: string; body: string }>(
      'SELECT type, title, body FROM notifications WHERE user_id = $1 AND product_id = $2 ORDER BY created_at',
      [userId, productId],
    );
    return rows;
  }

  async function subscriptionKind(userId: string, productId: string) {
    const { rows } = await db.query<{ kind: string }>(
      'SELECT kind FROM restock_subscriptions WHERE user_id = $1 AND product_id = $2',
      [userId, productId],
    );
    return rows[0]?.kind ?? null;
  }

  beforeAll(async () => {
    catalog = await seedTestCatalog();
    adminToken = await createAdminUser();
  });

  afterAll(async () => {
    await db.query('DELETE FROM notifications WHERE product_id IN (SELECT id FROM products WHERE name LIKE $1)', [`${TAG}%`]);
    await db.query('DELETE FROM products WHERE name LIKE $1', [`${TAG}%`]);
    await purgeTestUsers();
  });

  describe('شرط الظهور والاشتراك', () => {
    it('الشرط: فعّال + بلا سعر + موعدٌ قادم — وكل نقصٍ يُسقطه', () => {
      const base = { price: null, isActive: true, restockAt: inDays(3) };
      expect(isReminderEligible(base)).toBe(true);
      expect(isReminderEligible({ ...base, price: 5000 })).toBe(false);
      expect(isReminderEligible({ ...base, isActive: false })).toBe(false);
      expect(isReminderEligible({ ...base, restockAt: null })).toBe(false);
      expect(isReminderEligible({ ...base, restockAt: inDays(-1) })).toBe(false);
    });

    it('[CRITICAL] اشتراكٌ على منتجٍ بلا سعر وبموعد قادم — حتى لو كان مخزونه موجوداً', async () => {
      const customer = await registerAndLogin();
      const withStock = await makeProduct({ stock: 4 });
      const res = await subscribe(customer.token, withStock).expect(200);
      expect(res.body.data.kind).toBe('reminder');
      expect(await subscriptionKind(customer.userId, withStock)).toBe('reminder');
    });

    it('[CRITICAL] بلا موعد، أو بموعدٍ مضى (لمنتجٍ ظاهر): 409 REMINDER_NOT_AVAILABLE', async () => {
      const customer = await registerAndLogin();
      for (const id of [
        await makeProduct({ restockAt: null }),
        await makeProduct({ restockAt: inDays(-2) }),
      ]) {
        const res = await subscribe(customer.token, id);
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('REMINDER_NOT_AVAILABLE');
      }
    });

    it('[CRITICAL] منتجٌ موقوف أو مخفيّ: 404 لا يكشف وجوده (STEP 100)', async () => {
      const customer = await registerAndLogin();
      const inactiveId = await makeProduct({ active: false });
      await subscribe(customer.token, inactiveId).expect(404);
    });

    it('الضغط المكرّر لا يكرّر الاشتراك، والإلغاء يحذفه', async () => {
      const customer = await registerAndLogin();
      const id = await makeProduct({});
      await subscribe(customer.token, id).expect(200);
      const again = await subscribe(customer.token, id).expect(200);
      expect(again.body.data.alreadySubscribed).toBe(true);
      const { rows } = await db.query('SELECT 1 FROM restock_subscriptions WHERE user_id = $1 AND product_id = $2', [
        customer.userId,
        id,
      ]);
      expect(rows).toHaveLength(1);
      await api
        .delete(`/api/restock-subscriptions/${id}`)
        .set('Authorization', `Bearer ${customer.token}`)
        .expect(200);
      expect(await subscriptionKind(customer.userId, id)).toBeNull();
    });

    it('الزائر بلا جلسة يُرفض بـ401', async () => {
      const id = await makeProduct({});
      await api.post('/api/restock-subscriptions').send({ productId: id }).expect(401);
    });

    it('المنتج المسعَّر النافد يبقى «أخبرني عند توفره» كما كان (restock)', async () => {
      const customer = await registerAndLogin();
      const id = await makeProduct({ price: 9000, stock: 0, restockAt: null });
      const res = await subscribe(customer.token, id).expect(200);
      expect(res.body.data.kind).toBe('restock');
      const inStock = await makeProduct({ price: 9000, stock: 3, restockAt: null });
      expect((await subscribe(customer.token, inStock)).body.error.code).toBe('PRODUCT_IN_STOCK');
    });
  });

  describe('متى يُرسل الإشعار', () => {
    it('[CRITICAL] إعلان السعر ومخزونٌ صفر: لا إشعار، والاشتراك باقٍ — ثم المخزون يعود: إشعارٌ واحد بالنصّ المعتمد', async () => {
      const customer = await registerAndLogin();
      const id = await makeProduct({ stock: 0 });
      await subscribe(customer.token, id).expect(200);
      const scheduled = (await notificationsFor(customer.userId, id)).length; // «موعد التوفر» عند الاشتراك

      await adminPatch(id, { price: 12000 });
      expect(await notificationsFor(customer.userId, id)).toHaveLength(scheduled);
      expect(await subscriptionKind(customer.userId, id)).toBe('reminder');

      await adminPatch(id, { stock: 5 });
      const after = await notificationsFor(customer.userId, id);
      expect(after).toHaveLength(scheduled + 1);
      expect(after.at(-1)!.type).toBe('backInStock');
      expect(after.at(-1)!.body).toBe(AR_BODY);
      expect(await subscriptionKind(customer.userId, id)).toBeNull();

      // حفظٌ لاحق (مخزون يتغيّر) لا يكرّر الإشعار.
      await adminPatch(id, { stock: 4 });
      await adminPatch(id, { stock: 0 });
      await adminPatch(id, { stock: 6 });
      expect(await notificationsFor(customer.userId, id)).toHaveLength(scheduled + 1);
    });

    it('[CRITICAL] المخزون يصل والسعر غير معلن: لا إشعار — ثم السعر يُعلن: إشعار (قبل الموعد)', async () => {
      const customer = await registerAndLogin();
      const id = await makeProduct({ stock: 0, restockAt: inDays(30) });
      await subscribe(customer.token, id).expect(200);
      const base = (await notificationsFor(customer.userId, id)).length;

      await adminPatch(id, { stock: 3 });
      expect(await notificationsFor(customer.userId, id)).toHaveLength(base);
      expect(await subscriptionKind(customer.userId, id)).toBe('reminder');

      await adminPatch(id, { price: 15000 });
      const after = await notificationsFor(customer.userId, id);
      expect(after).toHaveLength(base + 1);
      expect(after.at(-1)!.body).toBe(AR_BODY);
    });

    it('[CRITICAL] الموعد يمرّ بلا سعر أو بلا مخزون: الاشتراك يبقى معلَّقاً بلا إشعار', async () => {
      const customer = await registerAndLogin();
      const id = await makeProduct({ stock: 0 });
      await subscribe(customer.token, id).expect(200);
      const base = (await notificationsFor(customer.userId, id)).length;
      // مرور الموعد = الموعد في الماضي؛ لا جدولة تقرأه ولا شيء يحدث.
      await db.query(`UPDATE products SET restock_at = now() - interval '1 day' WHERE id = $1`, [id]);
      await adminPatch(id, { descriptionAr: 'وصف محدَّث' });
      expect(await notificationsFor(customer.userId, id)).toHaveLength(base);
      expect(await subscriptionKind(customer.userId, id)).toBe('reminder');
      // وبعد مرور الموعد: سعرٌ ثم مخزون — الإشعار يصل.
      await adminPatch(id, { price: 8000 });
      await adminPatch(id, { stock: 2 });
      expect((await notificationsFor(customer.userId, id)).at(-1)!.body).toBe(AR_BODY);
    });

    it('[CRITICAL] منتجٌ موقوف لا يُبلَّغ عنه ولا تُحذف اشتراكاته — إعادة تفعيله تُبلّغ إن صار قابلاً للشراء', async () => {
      const customer = await registerAndLogin();
      const id = await makeProduct({ stock: 0 });
      await subscribe(customer.token, id).expect(200);
      const base = (await notificationsFor(customer.userId, id)).length;

      await adminPatch(id, { isActive: false });
      await adminPatch(id, { price: 11000 });
      await adminPatch(id, { stock: 7 });
      expect(await notificationsFor(customer.userId, id)).toHaveLength(base);
      expect(await subscriptionKind(customer.userId, id)).toBe('reminder');

      await adminPatch(id, { isActive: true });
      const after = await notificationsFor(customer.userId, id);
      expect(after).toHaveLength(base + 1);
      expect(after.at(-1)!.body).toBe(AR_BODY);
      expect(await subscriptionKind(customer.userId, id)).toBeNull();
    });

    it('الحذف الناعم من اللوحة يُبقي الاشتراكات (يوقف المنتج فقط)', async () => {
      const customer = await registerAndLogin();
      const id = await makeProduct({ stock: 0 });
      await subscribe(customer.token, id).expect(200);
      await api.delete(`/api/admin/products/${id}`).set('Authorization', `Bearer ${adminToken}`).expect(200);
      expect(await subscriptionKind(customer.userId, id)).toBe('reminder');
    });

    it('إعادة التفعيل بلا سعر أو بلا مخزون لا تُرسل شيئاً', async () => {
      const customer = await registerAndLogin();
      const id = await makeProduct({ stock: 0 });
      await subscribe(customer.token, id).expect(200);
      const base = (await notificationsFor(customer.userId, id)).length;
      await adminPatch(id, { isActive: false });
      await adminPatch(id, { stock: 2 });
      await adminPatch(id, { isActive: true });
      expect(await notificationsFor(customer.userId, id)).toHaveLength(base);
      expect(await subscriptionKind(customer.userId, id)).toBe('reminder');
    });

    it('المشترك العادي ومشترك «ذكرني» على المنتج نفسه: كلٌّ بنصّه', async () => {
      const reminderUser = await registerAndLogin();
      const restockUser = await registerAndLogin();
      const id = await makeProduct({ stock: 0 });
      await subscribe(reminderUser.token, id).expect(200);
      await adminPatch(id, { price: 10000 });
      // صار مسعَّراً ونافداً: الاشتراك الجديد «أخبرني عند توفره».
      expect((await subscribe(restockUser.token, id).expect(200)).body.data.kind).toBe('restock');
      await adminPatch(id, { stock: 3 });
      expect((await notificationsFor(reminderUser.userId, id)).at(-1)!.body).toBe(AR_BODY);
      const restockLast = (await notificationsFor(restockUser.userId, id)).at(-1)!;
      expect(restockLast.type).toBe('backInStock');
      expect(restockLast.body).not.toBe(AR_BODY);
    });

    it('[I18N] زبونٌ بالكردية يتلقّى نصّ التذكير الكردي', async () => {
      const customer = await registerAndLogin();
      await db.query(`UPDATE users SET preferred_language = 'ckb' WHERE id = $1`, [customer.userId]);
      const id = await makeProduct({ stock: 0 });
      await subscribe(customer.token, id).expect(200);
      await adminPatch(id, { price: 9500 });
      await adminPatch(id, { stock: 1 });
      const last = (await notificationsFor(customer.userId, id)).at(-1)!;
      expect(last.body).toMatch(/بیرخستنەوە/);
    });

    it('[CRITICAL] حفظان متزامنان يعيدان المخزون: إشعارٌ واحد لا اثنان', async () => {
      const customer = await registerAndLogin();
      const id = await makeProduct({ price: null, stock: 0 });
      await subscribe(customer.token, id).expect(200);
      await adminPatch(id, { price: 7000 });
      const base = (await notificationsFor(customer.userId, id)).length;
      await Promise.all([
        api.patch(`/api/admin/products/${id}`).set('Authorization', `Bearer ${adminToken}`).send({ stock: 5 }),
        api.patch(`/api/admin/products/${id}`).set('Authorization', `Bearer ${adminToken}`).send({ stock: 6 }),
      ]);
      expect(await notificationsFor(customer.userId, id)).toHaveLength(base + 1);
    });

    it('الإشعار يصل صندوق الدفع الصادر بتفضيل «المخزون» — مرةً واحدة', async () => {
      const customer = await registerAndLogin();
      const id = await makeProduct({ stock: 0 });
      await subscribe(customer.token, id).expect(200);
      await adminPatch(id, { price: 6000 });
      await adminPatch(id, { stock: 2 });
      const { rows } = await db.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM push_outbox
          WHERE user_id = $1 AND data->>'productId' = $2 AND data->>'type' = 'backInStock'`,
        [customer.userId, id],
      );
      expect(rows[0]!.n).toBe('1');
    });
  });

  describe('تعديل الموعد', () => {
    it('[CRITICAL] تغيير الموعد يُبلّغ المشتركين بالموعد الجديد مرةً — والحفظ بالموعد نفسه لا يكرّر', async () => {
      const customer = await registerAndLogin();
      const id = await makeProduct({ stock: 0, restockAt: inDays(10) });
      await subscribe(customer.token, id).expect(200);
      const base = (await notificationsFor(customer.userId, id)).length;
      const next = inDays(20);
      await adminPatch(id, { restockAt: next });
      await adminPatch(id, { restockAt: next });
      const after = await notificationsFor(customer.userId, id);
      expect(after).toHaveLength(base + 1);
      expect(after.at(-1)!.type).toBe('restockScheduled');
      expect(after.at(-1)!.body).toContain(next.slice(0, 4));
    });

    it('[CRITICAL] موعدٌ نُقل إلى الماضي أو أُزيل: لا إشعار، والاشتراك باقٍ', async () => {
      const customer = await registerAndLogin();
      const id = await makeProduct({ stock: 0, restockAt: inDays(10) });
      await subscribe(customer.token, id).expect(200);
      const base = (await notificationsFor(customer.userId, id)).length;
      await adminPatch(id, { restockAt: inDays(-3) });
      await adminPatch(id, { restockAt: null });
      expect(await notificationsFor(customer.userId, id)).toHaveLength(base);
      expect(await subscriptionKind(customer.userId, id)).toBe('reminder');
    });

    it('منتجٌ موقوف: تغيير موعده لا يُبلَّغ', async () => {
      const customer = await registerAndLogin();
      const id = await makeProduct({ stock: 0, restockAt: inDays(10) });
      await subscribe(customer.token, id).expect(200);
      const base = (await notificationsFor(customer.userId, id)).length;
      await adminPatch(id, { isActive: false });
      await adminPatch(id, { restockAt: inDays(40) });
      expect(await notificationsFor(customer.userId, id)).toHaveLength(base);
    });
  });
});
