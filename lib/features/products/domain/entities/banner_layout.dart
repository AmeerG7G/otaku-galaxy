import 'dart:ui' show Rect, Size;

/// التصميم الحرّ للبنر (STEP 93، هجرة 105) — المسؤول يضع النصّ والصورة ويحدّد
/// حجم كلٍّ وطبقته بحرّية على لوحة البنر.
///
/// [CRITICAL] النموذج نفسه في الخادم
/// (`backend/src/utils/bannerLayout.ts`) واللوحة
/// (`admin/src/components/bannerLayout/geometry.ts`)، وجدول الحالات المشترك
/// `test/fixtures/banner_layout_vectors.json` يثبّت تطابقها.
///
/// - اللوحة ثابتة النسبة لكل موضع ([canvasFor])، بوحدات تصميمٍ تساوي بكسل
///   البطاقة المرجعية. البطاقة تُرسم بنسبةٍ واحدة على عرضها الفعلي، فما يراه
///   المسؤول في المعاينة هو ما يراه الزبون بكل مقاس.
/// - الإحداثيات فيزيائية (يسار/أعلى)، لا تنعكس باتجاه الواجهة.
/// - قرار المالك (2026-12-03، المراجعة الثانية): تحكّمٌ إبداعيٌّ كامل — النصّ
///   يجوز أن يتداخل مع الصورة أو يغطّيها أو يقع خلفها، والترتيب بالطبقة `z`
///   ([paintOrder]). تصميمٌ فاسد الشكل أو خارج حدود اللوحة يُرفض هنا
///   ([tryParse] ← `null`) فيُرسم البنر بالشكل القائم — حزامُ أمانٍ خلف رفض
///   الخادم. قاعدة «لا نصّ فوق الشخصية» في الشكل القائم لا تتغيّر.
class BannerLayout {
  const BannerLayout(this.elements);

  static const int version = 1;

  /// لوحة البطل: هاتف ٤١٢ (بطاقة ٣٧٦) بالعربية بخطٍّ عادي — ارتفاعه ١٩٧.
  static const Size heroCanvas = Size(376, 197);

  /// لوحة البطاقة الترويجية — المرجع `196×112`.
  static const Size promoCanvas = Size(196, 112);

  static const double minElementSize = 8;
  static const double maxImageFactor = 4;
  static const double minVisible = 4;
  static const double fontSizeMin = 6;
  static const double fontSizeMax = 96;
  static const int zMax = 99;
  static const double epsilon = 0.01;

  static Size canvasFor(String placement) =>
      placement == 'hero' ? heroCanvas : promoCanvas;

  /// العناصر بترتيب الرسم: الطبقة الأدنى أولاً، والتعادل بترتيب الأنواع.
  final List<BannerLayoutElement> elements;

  List<BannerLayoutElement> get paintOrder {
    final sorted = [...elements];
    sorted.sort((a, b) {
      final byZ = a.z.compareTo(b.z);
      return byZ != 0 ? byZ : a.kind.index.compareTo(b.kind.index);
    });
    return sorted;
  }

  BannerLayoutElement? elementOf(BannerElementKind kind) {
    for (final element in elements) {
      if (element.kind == kind) return element;
    }
    return null;
  }

  /// تصميمٌ صالحٌ للوحة [placement]، أو `null` (شكلٌ مجهول أو خارج الحدود) —
  /// فيرسم التطبيق الشكل القائم بدل تصميمٍ معطوب.
  static BannerLayout? tryParse(Object? raw, String placement) {
    if (raw is! Map) return null;
    if (raw['version'] != version) return null;
    final list = raw['elements'];
    if (list is! List || list.isEmpty || list.length > BannerElementKind.values.length) {
      return null;
    }
    final elements = <BannerLayoutElement>[];
    final seen = <BannerElementKind>{};
    for (final item in list) {
      final element = BannerLayoutElement.tryParse(item);
      if (element == null || !seen.add(element.kind)) return null;
      elements.add(element);
    }
    final layout = BannerLayout(List.unmodifiable(elements));
    return layout.violation(canvasFor(placement)) == null ? layout : null;
  }

  /// أول مخالفةٍ لحدود [canvas]، أو `null`. التداخل بين النصّ والصورة ليس
  /// مخالفة — من فوق مَن تحدّده الطبقات.
  String? violation(Size canvas) {
    const e = epsilon;
    for (final el in elements) {
      if (el.kind == BannerElementKind.image) {
        if (el.w > canvas.width * maxImageFactor + e ||
            el.h > canvas.height * maxImageFactor + e) {
          return 'bounds';
        }
        if (el.x + el.w < minVisible - e ||
            el.x > canvas.width - minVisible + e ||
            el.y + el.h < minVisible - e ||
            el.y > canvas.height - minVisible + e) {
          return 'bounds';
        }
      } else if (el.x < -e ||
          el.y < -e ||
          el.x + el.w > canvas.width + e ||
          el.y + el.h > canvas.height + e) {
        return 'bounds';
      }
    }
    return null;
  }
}

/// أنواع العناصر — بترتيبٍ يحسم تعادل الطبقات.
enum BannerElementKind { image, title, subtitle, cta }

enum BannerImageFit { contain, fill }

enum BannerTextAlign { left, center, right }

/// عنصرٌ واحد: صندوقه بوحدات اللوحة وطبقته، وخصائص نوعه.
class BannerLayoutElement {
  const BannerLayoutElement({
    required this.kind,
    required this.x,
    required this.y,
    required this.w,
    required this.h,
    required this.z,
    this.hidden = false,
    this.fit = BannerImageFit.contain,
    this.aspect,
    this.fontSize,
    this.align = BannerTextAlign.right,
  });

  final BannerElementKind kind;
  final double x, y, w, h;
  final int z;
  final bool hidden;

  /// الصورة: `contain` تحفظ نسبتها داخل الصندوق، `fill` تملؤه (اختيار المسؤول).
  final BannerImageFit fit;

  /// نسبة الصورة الطبيعية (عرض ÷ ارتفاع) — تلميحٌ للمحرّر (قفل النسبة)؛
  /// الرسم يستعمل نسبة الصورة الحقيقية.
  final double? aspect;

  /// النصّ: حجم الخطّ بوحدات اللوحة.
  final double? fontSize;
  final BannerTextAlign align;

  bool get isText => kind != BannerElementKind.image;

  Rect get rect => Rect.fromLTWH(x, y, w, h);

  static const _keys = {
    'kind', 'x', 'y', 'w', 'h', 'z', 'hidden', 'fit', 'aspect', 'fontSize',
    'align',
  };

  static BannerLayoutElement? tryParse(Object? raw) {
    if (raw is! Map) return null;
    if (raw.keys.any((key) => !_keys.contains(key))) return null;
    final kind = BannerElementKind.values
        .where((k) => k.name == raw['kind'])
        .firstOrNull;
    if (kind == null) return null;
    double? number(Object? v) =>
        v is num && v.isFinite ? v.toDouble() : null;
    final x = number(raw['x']), y = number(raw['y']);
    final w = number(raw['w']), h = number(raw['h']);
    final z = raw['z'];
    if (x == null || y == null || w == null || h == null) return null;
    if (w < BannerLayout.minElementSize || h < BannerLayout.minElementSize) {
      return null;
    }
    if (z is! int || z < 0 || z > BannerLayout.zMax) return null;
    final hidden = raw['hidden'];
    if (hidden != null && hidden is! bool) return null;

    final fitRaw = raw['fit'];
    final fit = fitRaw == null
        ? BannerImageFit.contain
        : BannerImageFit.values.where((f) => f.name == fitRaw).firstOrNull;
    if (fit == null) return null;

    final aspect = raw.containsKey('aspect') ? number(raw['aspect']) : null;
    if (raw.containsKey('aspect') && (aspect == null || aspect < 0.05 || aspect > 20)) {
      return null;
    }

    final fontSize = raw.containsKey('fontSize') ? number(raw['fontSize']) : null;
    if (raw.containsKey('fontSize') &&
        (fontSize == null ||
            fontSize < BannerLayout.fontSizeMin ||
            fontSize > BannerLayout.fontSizeMax)) {
      return null;
    }

    final alignRaw = raw['align'];
    final align = alignRaw == null
        ? BannerTextAlign.right
        : BannerTextAlign.values.where((a) => a.name == alignRaw).firstOrNull;
    if (align == null) return null;

    return BannerLayoutElement(
      kind: kind,
      x: x,
      y: y,
      w: w,
      h: h,
      z: z,
      hidden: hidden == true,
      fit: fit,
      aspect: aspect,
      fontSize: fontSize,
      align: align,
    );
  }
}
