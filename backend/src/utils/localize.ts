import { pickLocalized, type AppLocale } from './locale.js';

/**
 * [I18N] المحتوى التجاري الذي تديره لوحة التحكم — المنتجات وتصاميمها وخياراتها
 * والأقسام والبنرات — **عربيٌّ في كل واجهة** (2026-11-23، تقاعد المحتوى الكردي).
 * لا يُحسم بلغةٍ، فلا دالة له هنا. أعمدة `*_ckb` باقية في القاعدة ببياناتها
 * ولا تُقرأ ولا تُكتب (قابلٌ للعكس دون استعادة نسخة).
 *
 * ما بقي هنا بياناتٌ مرجعية للتوصيل: المحافظات والمناطق باسمها الكردي (قرار
 * المالك 2026-11-23).
 */

/** المحافظات ومناطق التوصيل — الاسم الكردي الحاضر وإلا العربي. */
export function localizeNamed<
  T extends { name: string; nameCkb?: string | null },
>(entity: T, locale: AppLocale): Omit<T, 'nameCkb'> {
  const { nameCkb, ...rest } = entity;
  return { ...rest, name: pickLocalized(entity.name, nameCkb, locale) };
}


