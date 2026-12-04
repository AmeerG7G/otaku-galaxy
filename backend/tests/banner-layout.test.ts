import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/database/pool.js';
import {
  BANNER_CANVAS,
  bannerLayoutSchema,
  layoutViolation,
  type BannerLayoutPlacement,
} from '../src/utils/bannerLayout.js';
import { api, createAdminUser, createSubAdmin, purgeSubAdmins, registerUploadedPhoto } from './helpers.js';

/**
 * التصميم الحرّ للبنر (STEP 93، هجرة 105).
 *
 * - جدول الحالات المشترك مع اللوحة والتطبيق: الثلاثة يتّفقون على الصالح
 *   والمرفوض.
 * - قرار المالك (2026-12-03، المراجعة الثانية): تحكّمٌ إبداعيٌّ كامل — النصّ
 *   يتداخل مع الصورة أو يغطّيها أو يقع خلفها، بالطبقة `z`. يُرفض الشكل
 *   الفاسد وما يخرج عن حدود اللوحة فقط.
 * - الحفظ والقراءة عبر الـAPI: التصميم يعود حرفياً في قائمة اللوحة والرئيسية،
 *   و`null` يعيد الرسم القائم.
 * - التوافق: بنرٌ بلا تصميم = `layout: null` ومفاتيح الردّ القديمة كما هي.
 */

interface Vector {
  name: string;
  placement: BannerLayoutPlacement;
  layout: unknown;
  valid: boolean;
  reason?: 'shape' | 'bounds';
}

const vectors = JSON.parse(
  readFileSync(new URL('../../test/fixtures/banner_layout_vectors.json', import.meta.url), 'utf8'),
) as { canvas: typeof BANNER_CANVAS; cases: Vector[] };

describe('جدول الحالات المشترك', () => {
  it('اللوحتان كما في الجدول', () => {
    expect(vectors.canvas).toEqual(BANNER_CANVAS);
  });

  it.each(vectors.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const parsed = bannerLayoutSchema.safeParse(c.layout);
    if (!parsed.success) {
      expect(c.valid).toBe(false);
      expect(c.reason).toBe('shape');
      return;
    }
    const violation = layoutViolation(parsed.data, c.placement);
    expect(violation === null).toBe(c.valid);
    if (!c.valid) expect(violation?.reason).toBe(c.reason);
  });
});

let adminToken: string;
let imageUrl: string;
let otherImageUrl: string;
const created: string[] = [];

const HERO_LAYOUT = {
  version: 1,
  elements: [
    { kind: 'image', x: -20, y: -10, w: 190, h: 228, z: 0, aspect: 0.8333, fit: 'contain' },
    { kind: 'title', x: 160, y: 30, w: 200, h: 80, z: 2, fontSize: 28, align: 'right' },
    { kind: 'subtitle', x: 250, y: 120, w: 110, h: 24, z: 3, fontSize: 10.5, align: 'center', hidden: true },
    { kind: 'cta', x: 200, y: 150, w: 120, h: 36, z: 1, fontSize: 12.5, align: 'center' },
  ],
};

/** العنوان فوق الصورة تماماً (صندوقه داخل صندوقها) — بطبقةٍ أعلى أو أدنى. */
function titleOverImage(titleZ: number, imageZ: number) {
  return {
    version: 1,
    elements: [
      { kind: 'image', x: 10, y: 0, w: 180, h: 197, z: imageZ, aspect: 0.8, fit: 'contain' },
      { kind: 'title', x: 40, y: 60, w: 130, h: 60, z: titleZ, fontSize: 24, align: 'center' },
    ],
  };
}

async function createBanner(body: Record<string, unknown>) {
  const res = await api
    .post('/api/admin/banners')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ imageUrl, destinationType: 'none', titleAr: 'عنوان التصميم الحرّ', ...body })
    .expect(201);
  created.push(res.body.data.id);
  return res.body.data as { id: string; layout: unknown; artPlacement: unknown };
}

function patchBanner(id: string, body: Record<string, unknown>, token = adminToken) {
  return api.patch(`/api/admin/banners/${id}`).set('Authorization', `Bearer ${token}`).send(body);
}

async function adminItem(id: string) {
  const res = await api.get('/api/admin/banners').set('Authorization', `Bearer ${adminToken}`).expect(200);
  return (res.body.data.items as { id: string; layout: unknown }[]).find((b) => b.id === id)!;
}

async function homeBanner(id: string) {
  const res = await api.get('/api/catalog/home').expect(200);
  return (res.body.data.banners as { id: string; layout: unknown; artPlacement: unknown }[]).find(
    (b) => b.id === id,
  );
}

const errorCode = (body: { error?: { code?: string }; code?: string }) => body.error?.code ?? body.code;

beforeAll(async () => {
  adminToken = await createAdminUser();
  imageUrl = await registerUploadedPhoto();
  otherImageUrl = await registerUploadedPhoto();
});

afterAll(async () => {
  if (created.length > 0) await db.query('DELETE FROM banners WHERE id = ANY($1::uuid[])', [created]);
  await purgeSubAdmins();
});

describe('حفظ التصميم وقراءته', () => {
  it('بنرٌ جديد بلا تصميم: layout = null، والمفاتيح القديمة كما هي', async () => {
    const hero = await createBanner({ placement: 'hero' });
    expect(hero.layout).toBeNull();
    expect(hero.artPlacement).toBeNull();
    const fromHome = await homeBanner(hero.id);
    expect(fromHome?.layout).toBeNull();
    expect(fromHome).toHaveProperty('artPlacement', null);
  });

  it('يُحفظ ويعود حرفياً في اللوحة والرئيسية، ولا يمسّ موضع ١٠١', async () => {
    const hero = await createBanner({ placement: 'hero' });
    await patchBanner(hero.id, { artPlacement: { x: 0.2, y: 0.5, scale: 1.2 } }).expect(200);
    const res = await patchBanner(hero.id, { layout: HERO_LAYOUT }).expect(200);
    expect(res.body.data.layout).toEqual(HERO_LAYOUT);
    expect(res.body.data.artPlacement).toEqual({ x: 0.2, y: 0.5, scale: 1.2 });
    expect((await adminItem(hero.id)).layout).toEqual(HERO_LAYOUT);
    const fromHome = await homeBanner(hero.id);
    expect(fromHome?.layout).toEqual(HERO_LAYOUT);
    // النسخ الأقدم تقرأ artPlacement وحده — باقٍ كما حُفظ.
    expect(fromHome?.artPlacement).toEqual({ x: 0.2, y: 0.5, scale: 1.2 });
  });

  it('تعديلٌ آخر بلا layout لا يمسّه؛ null يعيد الرسم القائم', async () => {
    const hero = await createBanner({ placement: 'hero' });
    await patchBanner(hero.id, { layout: HERO_LAYOUT }).expect(200);
    await patchBanner(hero.id, { titleAr: 'عنوانٌ آخر', sortOrder: 3 }).expect(200);
    expect((await adminItem(hero.id)).layout).toEqual(HERO_LAYOUT);
    const res = await patchBanner(hero.id, { layout: null }).expect(200);
    expect(res.body.data.layout).toBeNull();
  });

  it('الشريط الترويجي يقبل تصميماً على لوحته', async () => {
    const promo = await createBanner({ placement: 'promo' });
    const layout = {
      version: 1,
      elements: [
        { kind: 'image', x: 120, y: 4, w: 72, h: 104, z: 1, aspect: 0.7, fit: 'contain' },
        { kind: 'title', x: 8, y: 20, w: 110, h: 50, z: 0, fontSize: 17, align: 'left' },
      ],
    };
    const res = await patchBanner(promo.id, { layout }).expect(200);
    expect(res.body.data.layout).toEqual(layout);
  });
});

describe('تحكّمٌ إبداعيٌّ كامل: النصّ فوق الصورة أو خلفها مقبول', () => {
  it.each([
    ['النصّ أمام الصورة (طبقةٌ أعلى)', 2, 0],
    ['النصّ خلف الصورة (طبقةٌ أدنى)', 0, 2],
  ])('%s يُحفظ ويعود بالطبقات كما هي', async (_label, titleZ, imageZ) => {
    const hero = await createBanner({ placement: 'hero' });
    const layout = titleOverImage(titleZ, imageZ);
    const res = await patchBanner(hero.id, { layout }).expect(200);
    expect(res.body.data.layout).toEqual(layout);
    expect((await homeBanner(hero.id))?.layout).toEqual(layout);
  });

  it('الترويجي: نصٌّ يغطّي الصورة مقبول', async () => {
    const promo = await createBanner({ placement: 'promo' });
    const layout = {
      version: 1,
      elements: [
        { kind: 'image', x: 0, y: 0, w: 196, h: 112, z: 0, fit: 'fill' },
        { kind: 'title', x: 20, y: 30, w: 150, h: 50, z: 1, fontSize: 18, align: 'center' },
      ],
    };
    await patchBanner(promo.id, { layout }).expect(200);
  });

  it('aspect اختياري — تلميحٌ للمحرّر لا قيد', async () => {
    const hero = await createBanner({ placement: 'hero' });
    const layout = { version: 1, elements: [{ kind: 'image', x: 0, y: 0, w: 120, h: 120, z: 0 }] };
    await patchBanner(hero.id, { layout }).expect(200);
  });
});

describe('ما زال يُرفض: الشكل الفاسد وما يخرج عن اللوحة', () => {
  it.each([
    ['نصٌّ يخرج من البطاقة', { version: 1, elements: [{ ...HERO_LAYOUT.elements[1], x: 300 }] }],
    ['صورةٌ خارج البطاقة كلّها', { version: 1, elements: [{ ...HERO_LAYOUT.elements[0], x: 400 }] }],
    ['صورةٌ أكبر من أربعة أضعاف البطاقة', { version: 1, elements: [{ ...HERO_LAYOUT.elements[0], w: 376 * 4 + 20 }] }],
  ])('حدود: %s ← 400 BANNER_LAYOUT_INVALID ولا يُكتب شيء', async (_label, layout) => {
    const hero = await createBanner({ placement: 'hero' });
    const res = await patchBanner(hero.id, { layout, titleAr: 'لا يُكتب' }).expect(400);
    expect(errorCode(res.body)).toBe('BANNER_LAYOUT_INVALID');
    const row = await adminItem(hero.id);
    expect(row.layout).toBeNull();
    expect((row as unknown as { titleAr: string }).titleAr).toBe('عنوان التصميم الحرّ');
  });

  it('تصميم البطل على بنرٍ ترويجي يُرفض (حدود اللوحة بحسب الموضع)', async () => {
    const promo = await createBanner({ placement: 'promo' });
    await patchBanner(promo.id, { layout: HERO_LAYOUT }).expect(400);
  });

  it('الموضع الجديد في الطلب نفسه هو ما يُفحص', async () => {
    const promo = await createBanner({ placement: 'promo' });
    // نقل بنرٍ نشط بين الموضعين يصطدم بفهرس (placement, sort_order) قبل إعادة
    // الترقيم — سلوكٌ سابق لهذه الميزة (مبلَّغ في STEP 93)، فيُنقل موقوفاً.
    await patchBanner(promo.id, { isActive: false }).expect(200);
    const res = await patchBanner(promo.id, { placement: 'hero', layout: HERO_LAYOUT }).expect(200);
    expect(res.body.data.placement).toBe('hero');
    expect(res.body.data.layout).toEqual(HERO_LAYOUT);
  });

  it.each([
    ['إصدارٌ مجهول', { ...HERO_LAYOUT, version: 2 }],
    ['مفتاحٌ مجهول في عنصر', { version: 1, elements: [{ ...HERO_LAYOUT.elements[1], color: 'red' }] }],
    ['المفتاح المتقاعد content', { version: 1, elements: [{ ...HERO_LAYOUT.elements[0], content: { left: 0, top: 0, right: 1, bottom: 1 } }] }],
    ['نوع عنصرٍ مجهول', { version: 1, elements: [{ kind: 'logo', x: 0, y: 0, w: 20, h: 20, z: 0 }] }],
    ['طبقةٌ كسرية', { version: 1, elements: [{ ...HERO_LAYOUT.elements[1], z: 1.5 }] }],
    ['طبقةٌ فوق ٩٩', { version: 1, elements: [{ ...HERO_LAYOUT.elements[1], z: 100 }] }],
    ['ضلعٌ أصغر من ٨', { version: 1, elements: [{ ...HERO_LAYOUT.elements[1], h: 6 }] }],
    ['حجم خطٍّ خارج المدى', { version: 1, elements: [{ ...HERO_LAYOUT.elements[1], fontSize: 200 }] }],
    ['محاذاةٌ مجهولة', { version: 1, elements: [{ ...HERO_LAYOUT.elements[1], align: 'justify' }] }],
    ['عنصرٌ مكرّر', { version: 1, elements: [HERO_LAYOUT.elements[1], HERO_LAYOUT.elements[1]] }],
    ['مصفوفةٌ فارغة', { version: 1, elements: [] }],
    ['ليس كائناً', 'layout'],
  ])('شكل: %s ← 400', async (_label, layout) => {
    const hero = await createBanner({ placement: 'hero' });
    await patchBanner(hero.id, { layout }).expect(400);
    expect((await adminItem(hero.id)).layout).toBeNull();
  });

  it('قيد القاعدة حزامُ أمان: كتابةٌ مباشرة بإصدارٍ آخر تفشل', async () => {
    const hero = await createBanner({ placement: 'hero' });
    await expect(
      db.query(`UPDATE banners SET layout = '{"version":2,"elements":[]}'::jsonb WHERE id = $1`, [hero.id]),
    ).rejects.toThrow(/banners_layout_shape/);
  });
});

describe('الصورة والموضع بعد الحفظ', () => {
  it('صورةٌ أخرى تُبقي التصميم (لا شيء فيه محسوبٌ من بكسلاتها)', async () => {
    const hero = await createBanner({ placement: 'hero' });
    await patchBanner(hero.id, { layout: HERO_LAYOUT }).expect(200);
    const res = await patchBanner(hero.id, { imageUrl: otherImageUrl }).expect(200);
    expect(res.body.data.imageUrl).toBe(otherImageUrl);
    expect(res.body.data.layout).toEqual(HERO_LAYOUT);
  });

  it('موضعٌ آخر ← layout = null (لوحة الموضع تغيّرت)', async () => {
    const hero = await createBanner({ placement: 'hero' });
    await patchBanner(hero.id, { layout: HERO_LAYOUT, isActive: false }).expect(200);
    const res = await patchBanner(hero.id, { placement: 'promo' }).expect(200);
    expect(res.body.data.layout).toBeNull();
  });
});

describe('الصلاحيات', () => {
  it('مسؤولٌ فرعي بلا صلاحية البنرات لا يحفظ تصميماً', async () => {
    const hero = await createBanner({ placement: 'hero' });
    const { token: subToken } = await createSubAdmin(['products']);
    await patchBanner(hero.id, { layout: HERO_LAYOUT }, subToken).expect(403);
    expect((await adminItem(hero.id)).layout).toBeNull();
  });
});
