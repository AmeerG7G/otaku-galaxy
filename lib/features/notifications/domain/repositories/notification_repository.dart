import '../entities/app_notification.dart';

/// صفحة من إشعارات الحساب (STEP 95).
///
/// [unread] عدد غير المقروء في **كل** القائمة كما يحسبه الخادم — منه شارة
/// الجرس، لا من الصفحات المحمَّلة. `null` = خادمٌ لم يرسله.
/// [nextCursor] معرّف آخر إشعار حين يبقى بعده شيء، وإلا `null`.
class NotificationPage {
  const NotificationPage({
    required this.items,
    this.unread,
    this.nextCursor,
  });

  final List<AppNotification> items;
  final int? unread;
  final String? nextCursor;
}

/// واجهة مستودع الإشعارات (تعريف فقط).
abstract class NotificationRepository {
  /// الصفحة الأولى بلا [before]، وما بعد الإشعار [before] غير ذلك.
  Future<NotificationPage> fetchPage({String? before, int limit});

  Future<void> markAllRead();

  /// يعيد عدد غير المقروء بعد التعليم كما يحسبه الخادم (`null` إن غاب).
  Future<int?> markRead(String id);
}
