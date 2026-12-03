import '../../../../core/network/media_url.dart';
import '../../../cart/domain/entities/cart_item.dart';
import '../../../products/domain/entities/product.dart';

enum OrderStatus {
  pending,
  waitingAdmin,
  confirmed,
  processing,
  delivering,
  completed,
  rejected;

  static OrderStatus fromString(String value) {
    switch (value) {
      case 'PENDING_ADMIN_CONFIRMATION':
        return OrderStatus.waitingAdmin;
      case 'CONFIRMED':
        return OrderStatus.confirmed;
      case 'PREPARING':
        return OrderStatus.processing;
      case 'OUT_FOR_DELIVERY':
        return OrderStatus.delivering;
      case 'COMPLETED':
        return OrderStatus.completed;
      case 'REJECTED':
        return OrderStatus.rejected;
      default:
        return OrderStatus.pending;
    }
  }
}

class Order {
  const Order({
    required this.id,
    required this.number,
    required this.province,
    required this.deliveryCost,
    required this.fullAddress,
    required this.phone,
    required this.total,
    required this.status,
    this.productsTotal = 0,
    this.discount = 0,
    this.loyaltyDiscount = 0,
    this.deliveryDiscount = 0,
    this.items = const [],
    this.createdAt,
    this.rejectionReason,
    this.zoneName,
    this.deliveryNote,
    this.deliveredAt,
    this.canReview = false,
    this.reviewableProductCount = 0,
    this.statusHistory = const [],
    this.loyaltyGiftActivated = false,
  });

  final String id;
  final String number;
  final String province;
  final double deliveryCost;
  final String fullAddress;
  final String phone;
  final double total;

  /// إجمالي سعر المنتجات قبل التوصيل (من الخادم).
  final double productsTotal;

  /// الخصم المطبق (من الخادم).
  final double discount;

  /// ما جاء من مزيّة مستوى داخل [discount] — `orders.loyalty_discount` المحفوظ.
  final double loyaltyDiscount;

  /// ما بقي من [discount] بعد المزيّة (خصم الميلاد).
  double get otherDiscount =>
      (discount - loyaltyDiscount).clamp(0, double.infinity);

  /// خصم التوصيل المطبَّق وقت الطلب — لقطة تاريخية من الخادم.
  final double deliveryDiscount;

  /// رسوم التوصيل بعد الخصم — ما يدفعه العميل فعلاً مقابل التوصيل.
  double get payableDelivery =>
      (deliveryCost - deliveryDiscount).clamp(0, double.infinity);

  /// توصيل مجاني: الخصم غطّى الرسوم بالكامل (ورسوم أصلية أكبر من صفر).
  bool get isFreeDelivery => deliveryCost > 0 && payableDelivery == 0;
  final OrderStatus status;
  final List<CartItem> items;
  final DateTime? createdAt;

  /// سبب الرفض من الإدارة — غير فارغ فقط عندما تكون الحالة [OrderStatus.rejected].
  final String? rejectionReason;

  /// منطقة التوصيل داخل المحافظة وقت الطلب (النجف)؛ null لغيرها.
  final String? zoneName;

  /// وقت الوصول المتوقع الذي أدخلته الإدارة (مثل: سيصل غداً).
  final String? deliveryNote;

  /// لحظة تأكيد الاستلام كما سجّلها الخادم؛ null قبل الاستلام.
  final DateTime? deliveredAt;

  /// هل يستطيع صاحب الطلب تقييم منتجاته الآن؟
  ///
  /// [CRITICAL] يقرّرها الخادم ويرسلها جاهزة — التطبيق يعرض ولا يحسب. لا
  /// تُشتقّ من الحالة ولا من الطوابع الزمنية ولا من ساعة الجهاز، وإخفاء
  /// الزرّ ليس الحارس: الخادم يرفض أي إرسال لطلبٍ لم يُستلم.
  ///
  /// حلّت محل `ratingAvailable` و`ratingAvailableAt`. تلك كانت تحمل مهلةً
  /// يضبطها المسؤول تفصل بين تأكيد الاستلام وفتح التقييم؛ صار التقييم
  /// يُفتح بالاستلام نفسه، فلا موعد يُنتظر ولا وقت متبقٍّ يُعرض.
  final bool canReview;

  /// منتجات الطلب التي لم يقيّمها صاحبه بعد — من الخادم.
  ///
  /// [CRITICAL] `canReview` بوّابة الاستلام وتبقى صحيحة إلى الأبد؛ هذا العدد
  /// هو ما يُخفي زرّ «قيّم طلبك» بعد أن قُيّم كل منتج.
  ///
  /// التوافق: خادمٌ **أقدم** لا يرسل الحقل أصلاً — تطبيقٌ من المتجر قد يسبق
  /// نشر الخادم بساعات. غيابُ الحقل يعني «لا نعرف»، فيُفترض أن كل المنتجات
  /// قابلة للتقييم (سلوك ما قبل الحقل: الزرّ ظاهر، وشاشة التقييم تعرض حالة
  /// كل منتج من `ReviewsCubit`، والخادم يرفض التكرار بـ`REVIEW_EXISTS`).
  /// إخفاءُ الزرّ عند الغياب كان يعطّل التقييم كلّه حتى يُنشر الخادم. أما
  /// الحقل الحاضر — ولو صفراً أو `null` — فهو كلمة الخادم وتُحترم.
  final int reviewableProductCount;

  /// هل بقي في الطلب ما يُقيَّم؟ — الشرط الكامل لعرض أي دعوة تقييم.
  bool get hasReviewableProducts => canReview && reviewableProductCount > 0;

  /// مسار الطلب بأوقاته كما سجّله الخادم (بلا هوية من غيّر الحالة).
  final List<OrderStatusEvent> statusHistory;

  /// هل فعَّل الزبون هديةَ مستوى مرتبطة بهذا الطلب؟
  ///
  /// [CRITICAL] هديةٌ فيزيائية — لا تأثير على الأرقام. خادمٌ أقدم لا يرسل
  /// الحقل: غيابه = لا هدية (false).
  final bool loyaltyGiftActivated;

  factory Order.fromJson(Map<String, dynamic> json) {
    final items = (json['items'] as List? ?? const [])
        .map((e) => _mapItem(e as Map<String, dynamic>))
        .toList();
    return Order(
      id: json['id']?.toString() ?? '',
      number: json['number']?.toString() ?? '',
      province: json['province'] as String? ?? '',
      deliveryCost: (json['deliveryFee'] as num?)?.toDouble() ?? 0,
      fullAddress: json['fullAddress'] as String? ?? '',
      phone: json['phone'] as String? ?? '',
      total: (json['total'] as num?)?.toDouble() ?? 0,
      productsTotal: (json['productsTotal'] as num?)?.toDouble() ?? 0,
      discount: (json['discount'] as num?)?.toDouble() ?? 0,
      loyaltyDiscount: (json['loyaltyDiscount'] as num?)?.toDouble() ?? 0,
      deliveryDiscount: (json['deliveryDiscount'] as num?)?.toDouble() ?? 0,
      status: OrderStatus.fromString(json['status'] as String? ?? ''),
      items: items,
      createdAt: DateTime.tryParse(json['createdAt'] as String? ?? ''),
      rejectionReason: json['rejectionReason'] as String?,
      zoneName: json['zoneName'] as String?,
      deliveryNote: json['deliveryNote'] as String?,
      deliveredAt: DateTime.tryParse(json['deliveredAt'] as String? ?? ''),
      canReview: json['canReview'] as bool? ?? false,
      reviewableProductCount: json.containsKey('reviewableProductCount')
          ? (json['reviewableProductCount'] as num?)?.toInt() ?? 0
          // خادمٌ أقدم: افتراض ما قبل الحقل — انظر تعليق الحقل.
          : items.length,
      statusHistory: (json['statusHistory'] as List? ?? const [])
          .map((e) => OrderStatusEvent.fromJson(e as Map<String, dynamic>))
          .toList(),
      loyaltyGiftActivated: json['loyaltyGiftActivated'] as bool? ?? false,
    );
  }

  /// يحوّل عنصر طلب الخادم
  /// ({ productId, productNameAr, productNameCkb, imageUrl, optionValue, price,
  ///    quantity, lineTotal })
  /// إلى [CartItem] بالنموذج الذي تعرضه الواجهة.
  ///
  /// الاسم **لقطة** وقت الطلب باللغتين (هجرة ٠٦٦) — تعديل المنتج لاحقاً لا
  /// يغيّرها، والواجهة تختار منها بلغتها. طلبٌ أقدم من 066 بلا كردية ⇒
  /// `nameCkb: null` صريحة، لا اسمٌ كرديٌّ حاليّ يُلصق بتاريخٍ مضى.
  static CartItem _mapItem(Map<String, dynamic> json) {
    final image = resolveMediaUrl(json['imageUrl'] as String?);
    return CartItem(
      product: Product.fromJson({
        'id': json['productId']?.toString() ?? '',
        'nameAr': json['productNameAr'] ?? json['productName'] ?? '',
        'nameCkb': json['productNameCkb'],
        'price': (json['price'] as num?)?.toDouble() ?? 0,
        'images': image != null && image.isNotEmpty ? [image] : const [],
        'stock': (json['quantity'] as num?)?.toInt() ?? 0,
        // لقطة حملة الخصم ساعة الطلب (102) — السعر قبلها والخصم؛ لا موعد
        // انتهاء: الطلب أُنشئ والعرض ساري، وانتهاؤه بعدها لا يعني هذا الطلب.
        'previousPrice': json['originalPrice'],
        if (json['campaignDiscount'] != null)
          'campaign': {'amount': json['campaignDiscount']},
      }),
      quantity: json['quantity'] as int? ?? 1,
      selectedOption: json['optionValue'] as String?,
      // ما دفعه الزبون عن السطر — لقطةٌ محفوظة، قد تقلّ عن السعر × الكمية
      // بعرض القطعتين (085).
      serverLineTotal: (json['lineTotal'] as num?)?.toDouble(),
      // لقطة اللون وقت الطلب (STEP 74)؛ `imageUrl` أعلاه صورة اللون المحفوظة.
      color: LineColor.fromLineJson(json),
    );
  }
}

/// حدث واحد في مسار الطلب كما يسجّله الخادم.
class OrderStatusEvent {
  const OrderStatusEvent({
    required this.status,
    required this.createdAt,
    this.note,
  });

  final OrderStatus status;
  final DateTime createdAt;

  /// ملاحظة الإدارة المرتبطة بالانتقال (سبب رفض / وقت وصول متوقع).
  final String? note;

  factory OrderStatusEvent.fromJson(Map<String, dynamic> json) {
    return OrderStatusEvent(
      status: OrderStatus.fromString(json['status'] as String? ?? ''),
      createdAt:
          DateTime.tryParse(json['createdAt'] as String? ?? '') ??
          DateTime.now(),
      note: json['note'] as String?,
    );
  }
}
