import 'dart:async';
import 'dart:convert';
import 'dart:developer';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:timezone/data/latest.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;
import 'package:url_launcher/url_launcher.dart';

import 'config.dart';

/// قناة أندرويد لإشعارات الإدارة — تطابق `ADMIN_ANDROID_CHANNEL_ID` في الخادم
/// (`backend/src/services/push/index.ts`) و`default_notification_channel_id` في
/// `AndroidManifest.xml`.
const kAdminChannelId = 'otaku_admin';
const kAdminChannelName = 'إشعارات الإدارة';
const kSmallIcon = 'ic_stat_otaku';
const _reminderId = 7001;

/// ما يحتاجه المتحكّم من الإشعارات — واجهةٌ لتُستبدل في الاختبارات.
abstract class PushGateway {
  /// Firebase مهيّأ في هذه النسخة.
  bool get available;

  /// الإذن (أندرويد ١٣+) ثم رمز FCM؛ `null` = رُفض الإذن أو تعذّر الرمز.
  Future<String?> requestPermissionAndToken();

  /// يحذف رمز FCM من هذا الهاتف (عند الخروج) — المسؤول التالي يأخذ رمزاً جديداً.
  Future<void> deleteToken();

  Stream<String> get onTokenRefresh;

  /// تذكيرٌ محلي عند انتهاء الجلسة: بعده لا يصل شيء حتى دخولٍ جديد.
  Future<void> scheduleExpiryReminder(DateTime at);
  Future<void> cancelExpiryReminder();
}

class UnavailablePush implements PushGateway {
  @override
  bool get available => false;
  @override
  Future<String?> requestPermissionAndToken() async => null;
  @override
  Future<void> deleteToken() async {}
  @override
  Stream<String> get onTokenRefresh => const Stream.empty();
  @override
  Future<void> scheduleExpiryReminder(DateTime at) async {}
  @override
  Future<void> cancelExpiryReminder() async {}
}

/// FCM + الإشعارات المحلية.
///
/// - التطبيق مغلق أو في الخلفية: الخادم يرسل إشعاراً (`notification`) فيعرضه
///   أندرويد على قناة [kAdminChannelId] بلا أي كود هنا.
/// - التطبيق مفتوح: FCM لا يعرض شيئاً، فنعرضه محلياً على القناة نفسها.
/// - النقر في كل الحالات يفتح اللوحة على مسار الحدث في المتصفّح.
class FirebasePush implements PushGateway {
  FirebasePush._(this._config, this._local);

  final AppConfig _config;
  final FlutterLocalNotificationsPlugin _local;

  /// يهيّئ Firebase والقناة ومعالجات النقر؛ أي فشل ⇒ [UnavailablePush].
  static Future<PushGateway> init(AppConfig config) async {
    if (!config.firebaseConfigured) return UnavailablePush();
    try {
      await Firebase.initializeApp(options: config.toFirebaseOptions());
      tzdata.initializeTimeZones();
      final local = FlutterLocalNotificationsPlugin();
      final push = FirebasePush._(config, local);
      await local.initialize(
        settings: const InitializationSettings(
          android: AndroidInitializationSettings(kSmallIcon),
        ),
        onDidReceiveNotificationResponse: (response) =>
            push._openFromPayload(response.payload),
      );
      await local
          .resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin
          >()
          ?.createNotificationChannel(
            const AndroidNotificationChannel(
              kAdminChannelId,
              kAdminChannelName,
              description:
                  'طلبات جديدة، طلبات الحسابات، طلبات التوفّر، جدولة المنتجات',
              importance: Importance.high,
            ),
          );

      FirebaseMessaging.onMessage.listen((message) {
        final title =
            message.notification?.title ?? message.data['title'] as String?;
        final body =
            message.notification?.body ?? message.data['body'] as String?;
        if (title == null && body == null) return;
        unawaited(
          local.show(
            id: message.messageId.hashCode & 0x7fffffff,
            title: title ?? 'لوحة مجرة الأوتاكو',
            body: body ?? '',
            payload: jsonEncode({'url': message.data['url']}),
            notificationDetails: const NotificationDetails(
              android: AndroidNotificationDetails(
                kAdminChannelId,
                kAdminChannelName,
                importance: Importance.high,
                priority: Priority.high,
                icon: kSmallIcon,
              ),
            ),
          ),
        );
      });
      FirebaseMessaging.onMessageOpenedApp.listen(
        (message) => push.openDashboard(message.data['url']),
      );
      final initial = await FirebaseMessaging.instance.getInitialMessage();
      if (initial != null) unawaited(push.openDashboard(initial.data['url']));
      final launch = await local.getNotificationAppLaunchDetails();
      if (launch?.didNotificationLaunchApp ?? false) {
        push._openFromPayload(launch!.notificationResponse?.payload);
      }
      return push;
    } catch (error, stack) {
      log('Push unavailable: $error', stackTrace: stack);
      return UnavailablePush();
    }
  }

  void _openFromPayload(String? payload) {
    // بلا حمولة = تذكير انتهاء الجلسة: يكفي أن يفتح التطبيق نفسه.
    if (payload == null) return;
    Object? path;
    try {
      final decoded = jsonDecode(payload);
      path = decoded is Map ? decoded['url'] : null;
    } catch (_) {
      path = null;
    }
    unawaited(openDashboard(path));
  }

  Future<void> openDashboard([Object? path]) => openDashboardUrl(_config, path);

  @override
  bool get available => true;

  @override
  Future<String?> requestPermissionAndToken() async {
    try {
      final settings = await FirebaseMessaging.instance.requestPermission();
      final granted =
          settings.authorizationStatus == AuthorizationStatus.authorized ||
          settings.authorizationStatus == AuthorizationStatus.provisional;
      if (!granted) return null;
      final token = await FirebaseMessaging.instance.getToken();
      return token == null || token.isEmpty ? null : token;
    } catch (error) {
      log('FCM token unavailable: $error');
      return null;
    }
  }

  @override
  Future<void> deleteToken() => FirebaseMessaging.instance.deleteToken();

  @override
  Stream<String> get onTokenRefresh =>
      FirebaseMessaging.instance.onTokenRefresh;

  @override
  Future<void> scheduleExpiryReminder(DateTime at) async {
    await cancelExpiryReminder();
    if (!at.isAfter(DateTime.now())) return;
    try {
      await _local.zonedSchedule(
        id: _reminderId,
        title: 'انتهت جلسة إشعارات الإدارة',
        body: 'لن تصلك إشعارات حتى تفتح التطبيق وتسجّل الدخول من جديد',
        scheduledDate: tz.TZDateTime.from(at.toUtc(), tz.UTC),
        notificationDetails: const NotificationDetails(
          android: AndroidNotificationDetails(
            kAdminChannelId,
            kAdminChannelName,
            importance: Importance.high,
            priority: Priority.high,
            icon: kSmallIcon,
          ),
        ),
        androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
      );
    } catch (error) {
      log('Expiry reminder not scheduled: $error');
    }
  }

  @override
  Future<void> cancelExpiryReminder() => _local.cancel(id: _reminderId);
}

/// يفتح اللوحة في المتصفّح (لا داخل التطبيق: جلستها وكلمة مرورها في المتصفّح).
Future<void> openDashboardUrl(AppConfig config, [Object? path]) async {
  try {
    await launchUrl(
      config.dashboardUri(path),
      mode: LaunchMode.externalApplication,
    );
  } catch (error) {
    log('Could not open dashboard: $error');
  }
}

/// لون العلامة في الواجهة.
const kBrand = Color(0xFF6C3BD1);
