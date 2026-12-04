import 'dart:developer';

import '../../../../core/constants/api_endpoints.dart';
import '../../../../core/network/api_client.dart';
import '../../domain/entities/app_notification.dart';
import '../../domain/repositories/notification_repository.dart';

/// تنفيذ [NotificationRepository] عبر الـ API الحقيقي.
class ApiNotificationRepository implements NotificationRepository {
  ApiNotificationRepository({ApiClient? api}) : _api = api ?? ApiClient();

  final ApiClient _api;

  @override
  Future<List<AppNotification>> fetchAll() async {
    final data = await _api.get(ApiEndpoints.notifications);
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
    return items;
  }

  @override
  Future<void> markAllRead() async {
    await _api.post(ApiEndpoints.notificationsReadAll);
  }

  @override
  Future<void> markRead(String id) async {
    await _api.post('${ApiEndpoints.notifications}/$id/read');
  }
}
