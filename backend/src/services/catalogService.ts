import { favoriteRepo } from '../repositories/favoritesRepo.js';
import { restockRepo } from '../repositories/restockRepo.js';
import { db } from '../database/pool.js';
import { categoryRepo, productRepo } from '../repositories/catalogRepo.js';
import { bannerRepo, governorateRepo } from '../repositories/storefrontRepo.js';
import type { ProductSort } from '../types/index.js';
import { Errors } from '../utils/errors.js';
import type { AppLocale } from '../utils/locale.js';
import { localizeNamed } from '../utils/localize.js';

/**
 * قسمٌ ومعه أقسامه الفرعية — باسميهما العربيين في كل واجهة (المحتوى التجاري
 * عربيٌّ وحده، 2026-11-23).
 *
 * `key` هوية القسم الثابتة عبر البيئات: اسمه العربي الفريد (الهجرة 002)، لا
 * نصٌّ يُعرض. التطبيق يقفل الترتيب المعتمد وألوان البطاقات عليها. يبقى حقلاً
 * مستقلاً عن `name` لأن التطبيقات المثبّتة تقرؤه.
 */
function withCategoryKey<T extends { name: string }>(category: T) {
  return { ...category, key: category.name };
}

export const catalogService = {
  /** بيانات الصفحة الرئيسية: بانرات، عروض، مختارات، أقسام، اكتشاف عشوائي. */
  async getHome({ includeUnpriced = false }: { includeUnpriced?: boolean } = {}) {
    // بذرة ثابتة ← ترتيب «اكتشف» مستقر بين الطلبات بدل قائمة تتبدّل بكل تحديث.
    const DISCOVER_SEED = 'home';
    const DISCOVER_LIMIT = 10;

    const [banners, heroBanners, promoBanners, offers, selected, categories, discover] =
      await Promise.all([
      // بنرٌ لمنتجٍ لا يراه هذا العميل لا يُعرض له (100) — بقاعدة المنتج نفسها.
      bannerRepo.listActive(db, undefined, { includeUnpriced }),
      bannerRepo.listActive(db, 'hero', { includeUnpriced }),
      bannerRepo.listActive(db, 'promo', { includeUnpriced }),
      productRepo.list(db, { page: 1, limit: 8, isOffer: true, includeUnpriced }),
      productRepo.list(db, { page: 1, limit: 8, isSelected: true, includeUnpriced }),
      categoryRepo.list(db),
      // كان هنا استعلامٌ وتحويلٌ يدويان أسقطا `deliveryPromoAmount`، فتظهر
      // المنتجات في «اكتشف» بلا خصم التوصيل الذي تُظهره بقية الشاشات.
      productRepo.listDiscover(db, DISCOVER_SEED, DISCOVER_LIMIT, includeUnpriced),
    ]);

    return {
      banners,
      /**
       * لوحة البطل — واحدة تُعرض: الأولى ترتيباً.
       *
       * الموضع واحد في التصميم، فإرسال قائمة كان سيترك التطبيق يقرّر أيّها
       * يعرض — قرارٌ يخصّ المسؤول لا الجهاز. الترتيب في اللوحة هو الجواب.
       */
      heroBanner: heroBanners[0] ?? null,
      /** الشريط الترويجي — عدد مفتوح بترتيب المسؤول. */
      promoBanners,
      offers: offers.items,
      selectedProducts: selected.items,
      categories: categories.map(withCategoryKey),
      discover,
    };
  },

  async listCategories() {
    const items = await categoryRepo.list(db);
    return items.map(withCategoryKey);
  },

  async listProducts(options: {
    page: number;
    limit: number;
    categoryId?: string;
    subcategoryId?: string;
    isOffer?: boolean;
    isSelected?: boolean;
    sort?: ProductSort;
    /** «السعر يُعلن قريباً» (084) — لمن يطلبه صراحةً فقط. */
    includeUnpriced?: boolean;
  }) {
    return productRepo.list(db, options);
  },

  /**
   * البحث في المحتوى العربي — ما تعرضه كل واجهة (المحتوى التجاري عربيٌّ وحده،
   * 2026-11-23). لغة الواجهة لا تغيّر النتائج.
   */
  async search(query: string, page: number, limit: number, includeUnpriced = false) {
    return productRepo.search(db, query, page, limit, includeUnpriced);
  },

  async productDetail(id: string, includeUnpriced = false) {
    // تمثيل المنتج يأتي من المُحوِّل المعتمد؛ الخيارات وحدها إضافة التفاصيل.
    // بلا سعرٍ معلن ولم يُطلب ⇒ ٤٠٤ كالمعطَّل: التطبيق المثبَّت لا يرى «٠ د.ع».
    const product = await productRepo.findDetailById(db, id, { includeUnpriced });
    if (!product) throw Errors.notFound('المنتج غير موجود');
    return product;
  },

  /**
   * ما يخصّ الزبون صاحب الجلسة في صفحة منتج: هل هو في مفضلته، وبماذا اشترك
   * من تنبيهات التوفر (المنتج كله، والألوان). قراءة واحدة لكلٍّ، بلا أثر جانبي.
   */
  async viewerState(userId: string, productId: string) {
    const [isFavorite, restock] = await Promise.all([
      favoriteRepo.isFavorite(db, userId, productId),
      restockRepo.viewerState(db, userId, productId),
    ]);
    return {
      isFavorite,
      restockSubscribed: restock.product,
      restockVariantIds: restock.variantIds,
    };
  },

  async listGovernorates(locale: AppLocale) {
    const items = await governorateRepo.listActive(db);
    return items.map((g) => localizeNamed(g as never, locale));
  },
};