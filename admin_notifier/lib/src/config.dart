import 'package:firebase_core/firebase_core.dart';

/// إعداد البناء — كلّه من `--dart-define-from-file=config/prod.json`.
///
/// قيم Firebase ليست أسراراً (تُشحن داخل كل APK)؛ السرّ الوحيد — مفتاح حساب
/// الخدمة — على الخادم. بناءٌ بلا قيم Firebase يعمل (دخول/خروج) والإشعارات
/// معطّلة فيه بوضوح، وبوّابة Gradle تمنع بناء الإصدار بلا قيم.
class AppConfig {
  const AppConfig({
    required this.apiBaseUrl,
    required this.adminWebUrl,
    required this.firebaseApiKey,
    required this.firebaseAppId,
    required this.firebaseProjectId,
    required this.firebaseSenderId,
  });

  static const fromEnvironment = AppConfig(
    apiBaseUrl: String.fromEnvironment(
      'API_BASE_URL',
      defaultValue: 'https://api.otakugalaxystore.com/api',
    ),
    adminWebUrl: String.fromEnvironment(
      'ADMIN_WEB_URL',
      defaultValue: 'https://admin.otakugalaxystore.com',
    ),
    firebaseApiKey: String.fromEnvironment('FIREBASE_API_KEY'),
    firebaseAppId: String.fromEnvironment('FIREBASE_APP_ID'),
    firebaseProjectId: String.fromEnvironment('FIREBASE_PROJECT_ID'),
    firebaseSenderId: String.fromEnvironment('FIREBASE_MESSAGING_SENDER_ID'),
  );

  final String apiBaseUrl;
  final String adminWebUrl;
  final String firebaseApiKey;
  final String firebaseAppId;
  final String firebaseProjectId;
  final String firebaseSenderId;

  /// الأربعة كلّها أو لا شيء.
  bool get firebaseConfigured => [
    firebaseApiKey,
    firebaseAppId,
    firebaseProjectId,
    firebaseSenderId,
  ].every((value) => value.trim().isNotEmpty);

  FirebaseOptions toFirebaseOptions() => FirebaseOptions(
    apiKey: firebaseApiKey.trim(),
    appId: firebaseAppId.trim(),
    projectId: firebaseProjectId.trim(),
    messagingSenderId: firebaseSenderId.trim(),
  );

  /// رابط اللوحة لمسار الحدث (`data.url` من الخادم، مثل `/orders/…`).
  ///
  /// [SECURITY] مسارٌ داخل اللوحة فقط — كما عامل خدمة اللوحة (`safePath`): لا
  /// رابط خارجي يُفتح من إشعار.
  Uri dashboardUri([Object? path]) {
    final base = adminWebUrl.endsWith('/')
        ? adminWebUrl.substring(0, adminWebUrl.length - 1)
        : adminWebUrl;
    final safe =
        path is String && path.startsWith('/') && !path.startsWith('//')
        ? path
        : '/';
    return Uri.parse('$base$safe');
  }
}
