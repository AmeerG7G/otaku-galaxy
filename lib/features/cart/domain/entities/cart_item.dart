import '../../../../core/l10n/content_text.dart';
import '../../../products/domain/entities/product.dart';

/// لون سطر سلة أو طلب (STEP 74) كما أرسله الخادم مع السطر.
///
/// [CRITICAL] الاسم **عربي** كاسم المنتج في كل لغة واجهة (محتوى تجاري). في
/// الطلب هو **لقطة** وقت الطلب: تعديل اللون أو حذفه لاحقاً لا يغيّره.
class LineColor {
  const LineColor({
    required this.variantId,
    required this.name,
    this.colorHex,
    this.kind = VariantKind.color,
  });

  /// `null` حين لا يحمل السطر لوناً (سطرٌ قديم، أو ردٌّ أقدم من 087).
  static LineColor? fromLineJson(Map<String, dynamic> json) {
    final id = json['variantId']?.toString();
    if (id == null || id.isEmpty) return null;
    final hex = json['variantColorHex']?.toString().trim();
    return LineColor(
      variantId: id,
      name: ContentText.fromJson(
        json,
        arKey: 'variantColorNameAr',
        legacyKey: 'variantColorName',
      ).ar,
      colorHex: hex == null || hex.isEmpty ? null : hex,
      // لقطة الطلب أو المنتج الحالي للعربة (090)؛ الغائب لون.
      kind: VariantKind.parse(json['variantKind']),
    );
  }

  final String variantId;
  final String name;
  final String? colorHex;

  /// ما يمثّله الخيار — يسمّي السطر «اللون:» أو «التصميم:» أو «المقاس:».
  final VariantKind kind;
}

class CartItem {
  const CartItem({
    required this.product,
    this.quantity = 1,
    this.selectedOption,
    this.lineId,
    this.serverLineTotal,
    this.color,
  });

  final Product product;
  final int quantity;
  final String? selectedOption;

  /// معرّف سطر العربة لدى الخادم (لتحديث الكمية/الحذف).
  final String? lineId;

  /// مبلغ السطر كما حسبه الخادم (`lineTotal`) — بعد عرض «قطعتان بسعر» (085)
  /// على أسطر المنتج كلها، فقد يقلّ عن السعر × الكمية. `null` = سطرٌ لم يصل من
  /// الخادم (اختبارات، أو ردٌّ أقدم) فيُحسب كما كان.
  final double? serverLineTotal;

  /// لون السطر (STEP 74)؛ `null` = سطر منتجٍ بلا ألوان. المنتج نفسه بلونين
  /// سطران مستقلّان، وصورة السطر ([Product.images]) صورة اللون.
  final LineColor? color;

  /// [CRITICAL] لا يُعاد حساب العرض هنا: قطعتان بخيارين من المنتج نفسه عرضٌ
  /// واحد يعرفه الخادم وحده، والسطر يعرض ما سيُحفظ في الطلب.
  double get lineTotal => serverLineTotal ?? product.price * quantity;

  // [REMOVED] `CartItem.fromJson` — لم يكن يُستدعى قط، وكان يقرأ
  // `json['product']` بينما الخادم يعيد سطر سلة مسطّحاً بلا هذا المفتاح
  // إطلاقاً. أي استعمال له كان سيرمي وقت التشغيل. التحويل الحقيقي والوحيد
  // هو `CartRepositoryImpl._mapLine`، وهو يقرأ الشكل الذي يرسله الخادم فعلاً.

  CartItem copyWith({int? quantity, String? selectedOption, String? lineId}) {
    return CartItem(
      product: product,
      quantity: quantity ?? this.quantity,
      selectedOption: selectedOption ?? this.selectedOption,
      lineId: lineId ?? this.lineId,
      // مبلغ الخادم يخصّ كميته — كميةٌ أخرى تنتظر ردّه لا تحمل مبلغاً قديماً.
      serverLineTotal:
          quantity == null || quantity == this.quantity ? serverLineTotal : null,
      color: color,
    );
  }
}

/// اسم السطر للعرض في جملة («المنتج — اللون»)، بالصيغة التي يكتبها الخادم في
/// رسائله. سطرٌ بلا لون = اسم المنتج وحده. الاسمان عربيان في كل واجهة.
String lineDisplayName(CartItem item) {
  final name = item.product.nameAr;
  final color = item.color;
  return color == null ? name : '$name — ${color.name}';
}
