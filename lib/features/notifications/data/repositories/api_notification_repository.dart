import 'dart:developer';

import '../../../../core/constants/api_endpoints.dart';
import '../../../../core/network/api_client.dart';
import '../../domain/entities/app_notification.dart';
import '../../domain/repositories/notification_repository.dart';

/// تنفيذ [NotificationRepository] عبر الـ API الحقيقي.
class ApiNotificationRepository implements NotificationRepository {
  ApiNotificationRepository({ApiClient? api}) : _api = api ?? ApiClient();

  final ApiClient _api;

  /// حجم الصفحة — الخادم يقبل حتى ١٠٠.
  static const int pageSize = 30;

  @override
  Future<NotificationPage> fetchPage({
    String? before,
    int limit = pageSize,
  }) async {
    final data = await _api.get(
      ApiEndpoints.notifications,
      query: {'limit': limit, 'before': ?before},
    );
    final map = (data as Map<String, dynamic>?) ?? const {};
    final items = <AppNotification>[];
    for (final raw in map['items'] as List? ?? const []) {
      // صفٌّ واحد لا يُقرأ لا يُسقط القائمة كلها: يُتخطّى ويُسجَّل، ويرى
      // الزبون بقية إشعاراته.
      try {
        items.add(AppNotification.fromJson(raw as Map<String, dynamic>));
      } catch (error) {
        log('Skipped unreadable notification: $error');
      }
    }
    final unread = map['unread'];
    final cursor = map['nextCursor'];
    return NotificationPage(
      items: items,
      unread: unread is num ? unread.toInt() : null,
      nextCursor: cursor is String && cursor.isNotEmpty ? cursor : null,
    );
  }

  @override
  Future<void> markAllRead() async {
    await _api.post(ApiEndpoints.notificationsReadAll);
  }

  @override
  Future<int?> markRead(String id) async {
    final data = await _api.post('${ApiEndpoints.notifications}/$id/read');
    final unread = data is Map ? data['unread'] : null;
    return unread is num ? unread.toInt() : null;
  }
}
