import '../../../../core/l10n/content_text.dart';
import '../../../../core/network/media_url.dart';

/// لون واحد من ألوان المنتج (STEP 74، هجرة ٠٨٧) — بصورته ومخزونه.
///
/// [CRITICAL] الهوية هي [id] لا ترتيب اللون في القائمة: يُرسَل `variantId`
/// إلى السلة، والخادم يحسب مخزون كل لون على حدة. المنتج بلا ألوان (`[]`)
/// منتجٌ قديم يعمل كما كان تماماً.
class ProductVariant {
  const ProductVariant({
    required this.id,
    required this.name,
    this.colorHex,
    this.imageUrl,
    this.stock = 0,
    this.isActive = true,
    this.sortOrder = 0,
    this.priceOverride,
    this.price,
  });

  factory ProductVariant.fromJson(Map<String, dynamic> json) {
    // الحقل الصريح كاسم المنتج؛ `colorName` لردٍّ لا يحمل غيره.
    final name = ContentText.fromJson(
      json,
      arKey: 'colorNameAr',
      legacyKey: 'colorName',
    );
    final image = resolveMediaUrl(json['imageUrl'] as String?);
    final hex = json['colorHex']?.toString().trim();
    return ProductVariant(
      id: json['id']?.toString() ?? '',
      name: name.ar,
      colorHex: hex == null || hex.isEmpty ? null : hex,
      imageUrl: image == null || image.isEmpty ? null : image,
      stock: (json['stock'] as num?)?.toInt() ?? 0,
      isActive: json['isActive'] as bool? ?? true,
      sortOrder: (json['sortOrder'] as num?)?.toInt() ?? 0,
      priceOverride: (json['priceOverride'] as num?)?.toDouble(),
      price: (json['price'] as num?)?.toDouble(),
    );
  }

  final String id;

  /// اسم اللون/التصميم — عربيٌّ في كل لغة واجهة (محتوى تجاري، [ContentText]).
  final String name;

  /// `#RRGGBB` أو `null` — بلا لونٍ معلن تُعرض صورة اللون مصغّرةً بدلاً منه.
  final String? colorHex;

  /// صورة هذا اللون (مسارٌ محلول) — تحلّ محلّ صورة المنتج حين يُختار.
  final String? imageUrl;

  /// مخزون هذا اللون وحده.
  final int stock;

  /// غير الفعّال لا يُباع ولا يُعرض للزبون.
  final bool isActive;

  final int sortOrder;

  /// السعر الخاص بهذا التصميم (096)؛ `null` = يرث سعر المنتج. خادمٌ أقدم
  /// لا يرسله فيرث.
  final double? priceOverride;

  /// السعر الذي يُباع به كما حسبه الخادم (الخاص وإلا سعر المنتج)؛ `null` من
  /// خادمٍ أقدم أو لمنتجٍ «يُعلن سعره لاحقاً».
  final double? price;

  /// لونٌ نفد مخزونه يُعرض معطَّلاً ولا يُختار.
  bool get inStock => stock > 0;

  /// للتصميم سعرٌ خاص يختلف عن سعر المنتج؟ — يُباع به ولا يدخل عرض القطعتين.
  bool get hasOwnPrice => priceOverride != null;

  /// سعر هذا التصميم للعرض: سعر الخادم، وإلا الخاص، وإلا سعر المنتج [base].
  /// العرض وحده — العربة والطلب يُسعَّران على الخادم.
  double unitPriceOr(double base) => price ?? priceOverride ?? base;
}

/// ما تمثّله خيارات المنتج (090، STEP 77): لون أو تصميم أو مقاس.
///
/// نظام الخيارات نفسه (صورةٌ ومخزونٌ لكل خيار) — النوع يسمّي المحدّد للزبون
/// وحده، فلا يُقال «اللون» لحقيبةٍ بتصميمين. الغائب أو المجهول (خادمٌ أقدم)
/// لون، كما كان كل منتجٍ بخيارات قبل هذا الحقل.
enum VariantKind {
  color('productColor', 'chooseColorFirst', 'colorValue'),
  design('productDesign', 'chooseDesignFirst', 'designValue'),
  size('productSize', 'chooseSizeFirst', 'sizeValue');

  const VariantKind(this.headingKey, this.chooseFirstKey, this.lineValueKey);

  /// عنوان المحدّد في صفحة المنتج.
  final String headingKey;

  /// نصّ زرّ الإضافة قبل اختيار خيار.
  final String chooseFirstKey;

  /// «النوع: الاسم» في سطر السلة والطلب — معاملُه `{color}`.
  final String lineValueKey;

  static VariantKind parse(Object? value) => switch (value) {
    'design' => VariantKind.design,
    'size' => VariantKind.size,
    _ => VariantKind.color,
  };
}
