/// نوع الإشعار — يحدد الأيقونة واللون في الواجهة.
///
/// [NOTE] لا نوع لمنح النقاط نفسه: الرصيد يظهر في شاشة النقاط، وإشعارٌ عند
/// كل نقطة ضجيج. ولعيد الميلاد نوعٌ منذ STEP 96 ([birthday]).
///
/// [rewardClaimed] استثناءٌ مقصود: المطالبة بمزيّة مستوى تُنشئ التزاماً على
/// المتجر يُنفَّذ يدوياً (هدية تُسلَّم، أو خصم ينتظر الطلب القادم)، فلا يجوز
/// أن تمرّ بلا أثر يراه صاحبها. وهو نوع مستقل لا يُحشر في [promotion]: ذاك
/// تصنيف ترويجي معطَّل افتراضياً في تفضيلات الزبون، فكان إخفاءُ تأكيدٍ طلبه
/// بنفسه خلف مفتاح دعايةٍ أغلقه.
enum NotificationType {
  orderAccepted,
  orderRejected,
  deliveryUpdate,
  receiptReminder,
  reviewApproved,
  reviewRejected,
  backInStock,
  promotion,
  rewardClaimed,

  /// موعد توفّرٍ متوقَّع (أو تعديله) لمنتجٍ طلب الزبون إشعاره بتوفّره —
  /// يكتبه الخادم منذ الهجرة ٠٤٤ ويفتح المنتج نفسه.
  restockScheduled,

  /// يوم ميلاد الزبون ومكافأته (STEP 96، هجرة ١٠٦) — يفتح شاشة الهدية. الخادم
  /// لا يرسله إلا لعميلٍ يعلن `X-Notification-Schema: 2`.
  birthday,

  /// نوعٌ لا تعرفه هذه النسخة من التطبيق (أضافه خادمٌ أحدث).
  ///
  /// [CRITICAL] لا يأتي من الخادم بهذا الاسم أبداً؛ هو ما يُقرأ إليه كل نوعٍ
  /// مجهول. كان `values.byName` يرمي على النوع المجهول فتسقط قائمة الإشعارات
  /// كلها بإشعارٍ واحد («No enum value with that name: restockScheduled»).
  unknown;

  /// قراءة النوع من الخادم — المجهول [unknown] لا استثناء.
  static NotificationType fromWire(Object? name) {
    for (final type in values) {
      if (type != unknown && type.name == name) return type;
    }
    return unknown;
  }
}

/// إشعار داخل التطبيق.
///
/// تُنشئه خدمات الخادم عند تغيّر حالة الطلب أو مراجعة التقييم، ويُقرأ عبر
/// [NotificationRepository]. إشعارات الدفع (push) لم تُفعَّل بعد.
class AppNotification {
  const AppNotification({
    required this.id,
    required this.type,
    required this.title,
    required this.body,
    required this.createdAt,
    this.read = false,
    this.orderId,
    this.reviewId,
    this.productId,
  });

  final String id;
  final NotificationType type;
  final String title;
  final String body;
  final DateTime createdAt;
  final bool read;

  /// وجهة الإشعار — يفتحها التطبيق عند الضغط عليه (طلب/تقييم/منتج).
  final String? orderId;
  final String? reviewId;
  final String? productId;

  AppNotification copyWith({bool? read}) => AppNotification(
    id: id,
    type: type,
    title: title,
    body: body,
    createdAt: createdAt,
    read: read ?? this.read,
    orderId: orderId,
    reviewId: reviewId,
    productId: productId,
  );

  Map<String, dynamic> toJson() => {
    'id': id,
    'type': type.name,
    'title': title,
    'body': body,
    'createdAt': createdAt.toIso8601String(),
    'read': read,
  };

  factory AppNotification.fromJson(Map<String, dynamic> json) =>
      AppNotification(
        id: json['id'] as String,
        type: NotificationType.fromWire(json['type']),
        title: json['title'] as String,
        body: json['body'] as String,
        createdAt: DateTime.parse(json['createdAt'] as String),
        read: json['read'] as bool? ?? false,
        orderId: json['orderId'] as String?,
        reviewId: json['reviewId'] as String?,
        productId: json['productId'] as String?,
      );
}
