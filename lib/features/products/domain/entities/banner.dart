import '../../../../core/l10n/content_text.dart';
import '../../../../core/network/media_url.dart';
import 'banner_layout.dart';

export 'banner_layout.dart';

/// وجهة البنر عند الضغط — تطابق `destination_type` في القاعدة.
enum BannerDestination { product, category, subcategory, anime, none }

BannerDestination _destinationFrom(String? raw) {
  switch (raw) {
    case 'product':
      return BannerDestination.product;
    case 'category':
      return BannerDestination.category;
    case 'subcategory':
      return BannerDestination.subcategory;
    case 'anime':
      return BannerDestination.anime;
    default:
      return BannerDestination.none;
  }
}

/// بنر يديره المسؤول من لوحة التحكم.
///
/// الموضع (`placement`) يقرّره المسؤول لا التطبيق: `hero` اللوحة الكبيرة
/// أعلى الرئيسية، و`promo` الشريط الأفقي تحتها. الوجهة كذلك بيانات لا كود —
/// لا مسار تنقّل مخبوز في الواجهة.
///
/// النصّ (هجرة ٠٦٧): عنوانٌ وسطرٌ ثانٍ، كلٌّ اختياري — محتوى تجاري **عربيٌّ في
/// كل لغة واجهة** (2026-11-23). الشاشة تقرأ [title]/[subtitle].
class Banner {
  const Banner({
    required this.id,
    this.imageUrl,
    this.titleAr,
    this.subtitleAr,
    this.placement = 'promo',
    this.destination = BannerDestination.none,
    this.destinationValue,
    this.artPlacement,
    this.layout,
  });

  final String id;
  final String? imageUrl;

  /// العنوان بالعربية؛ `null` = لا عنوان عربي.
  final String? titleAr;

  /// السطر الثاني بالعربية؛ `null` = لا سطر عربي.
  final String? subtitleAr;

  final String placement;
  final BannerDestination destination;

  /// معرّف الوجهة (منتج/قسم/أنمي) — يفسَّر حسب [destination].
  final String? destinationValue;

  /// موضع صورة بنر البطل وحجمها كما ضبطهما المسؤول (هجرة 101). `null`: لم
  /// يُضبط شيء، فيُرسم الموضع الافتراضي كما كان قبل المحرّر.
  final BannerArtPlacement? artPlacement;

  /// التصميم الحرّ (هجرة 105، STEP 93) — حين يُعطى يُرسم البنر عليه بدل الشكل
  /// القائم ([artPlacement] والنصّ في عموده). `null`: لا تصميم، أو تصميمٌ
  /// لا يصلح لموضعه — فالشكل القائم كما هو.
  final BannerLayout? layout;

  /// العنوان المعروض — `null` بلا نصّ (فتعرض الواجهة نصّها الافتراضي).
  String? get title => presentContent(titleAr);

  /// السطر الثاني المعروض — `null` بلا نصّ.
  String? get subtitle => presentContent(subtitleAr);

  /// هل للبنر وجهة قابلة للفتح؟
  bool get isTappable =>
      destination != BannerDestination.none &&
      (destinationValue?.trim().isNotEmpty ?? false);

  factory Banner.fromJson(Map<String, dynamic> json) {
    return Banner(
      id: json['id']?.toString() ?? '',
      imageUrl: resolveMediaUrl(json['imageUrl'] as String?),
      titleAr: _explicitOrLegacy(json, 'titleAr', legacyKey: 'title'),
      subtitleAr: _explicitOrLegacy(json, 'subtitleAr', legacyKey: 'subtitle'),
      placement: json['placement']?.toString() ?? 'promo',
      destination: _destinationFrom(json['destinationType'] as String?),
      destinationValue: json['destinationValue'] as String?,
      artPlacement: BannerArtPlacement.tryParse(json['artPlacement']),
      layout: BannerLayout.tryParse(
        json['layout'],
        json['placement']?.toString() ?? 'promo',
      ),
    );
  }
}

/// موضع صورة البنر وحجمها — نِسَبٌ لا بكسلات، فتصدق على كل عرضٍ ولغة.
///
/// المعنى نفسه في الخادم (هجرة 101) ومعاينة لوحة التحكم:
/// - [x] ∈ [0, 1]: موضع الصورة أفقياً في المساحة الحرّة لصندوق الرسم — 0
///   ملتصقةٌ بجهة النهاية، 1 ملتصقةٌ بحدّ عمود النصّ. الصندوق يبدأ بعد النصّ،
///   فلا قيمةٌ تُدخل الصورة تحته.
/// - [y] ∈ [0, 1]: مركز الصورة عمودياً، نسبةً من ارتفاع الصندوق (0.5 الوسط).
/// - [scale] ∈ [0.5, 2]: مضاعِف الارتفاع الأساسي. العرض يتبع نسبة الصورة
///   ولا يتجاوز عرض الصندوق — تصغيرٌ متناسب لا تشويه.
class BannerArtPlacement {
  const BannerArtPlacement({
    required this.x,
    required this.y,
    required this.scale,
  });

  static const double minScale = 0.5;
  static const double maxScale = 2;

  final double x;
  final double y;
  final double scale;

  /// قيمةٌ صالحة أو `null` — ردٌّ ناقص أو خارج الحدود لا يكسر الرئيسية بل
  /// يعيد الرسم الافتراضي (الخادم يرفض ذلك أصلاً؛ هذا حزامُ أمان).
  static BannerArtPlacement? tryParse(Object? raw) {
    if (raw is! Map) return null;
    final x = raw['x'], y = raw['y'], scale = raw['scale'];
    if (x is! num || y is! num || scale is! num) return null;
    bool fraction(num v) => v.isFinite && v >= 0 && v <= 1;
    if (!fraction(x) || !fraction(y)) return null;
    if (!scale.isFinite || scale < minScale || scale > maxScale) return null;
    return BannerArtPlacement(
      x: x.toDouble(),
      y: y.toDouble(),
      scale: scale.toDouble(),
    );
  }

  @override
  bool operator ==(Object other) =>
      other is BannerArtPlacement &&
      other.x == x &&
      other.y == y &&
      other.scale == scale;

  @override
  int get hashCode => Object.hash(x, y, scale);
}

/// الحقل الصريح، أو — لردٍّ أقدم من ٠٦٧ لا يحمله — الحقل القديم.
///
/// [CRITICAL] القديم يُقرأ فقط حين **يغيب المفتاح الصريح** لا حين يكون
/// `null`: الخادم الجديد يرسل `titleAr: null` لبنرٍ بلا عنوان عربي، و`title`
/// محسوماً بلغة الطلب — أي الكردي احتياطاً. قراءته عندئذٍ كانت ستضع نصاً
/// كردياً في خانة العربية. والردّ الأقدم كان `title` فيه العمودَ العربي دائماً.
String? _explicitOrLegacy(
  Map<String, dynamic> json,
  String key, {
  required String legacyKey,
}) => json.containsKey(key) ? _text(json[key]) : _text(json[legacyKey]);

/// نصٌّ حاضر أو `null` — الفراغ والمسافات غياب (كـ`textOrNull` في الخادم).
String? _text(Object? raw) {
  final text = raw?.toString();
  return text == null || text.trim().isEmpty ? null : text;
}
