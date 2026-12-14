import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// ما يحفظه التطبيق بين التشغيلات.
class StoredSession {
  const StoredSession({
    this.token,
    this.userId,
    this.username,
    this.phone,
    this.pushWantedFor,
    this.registeredFcmToken,
  });

  /// توكن جلسة المسؤول (JWT) — في التخزين المشفّر وحده.
  final String? token;
  final String? userId;
  final String? username;

  /// آخر رقم دخل به — لملء حقل الدخول بعد انتهاء الجلسة.
  final String? phone;

  /// المسؤول الذي فعّل الإشعارات على هذا الهاتف: دخولُه من جديد بعد انتهاء
  /// الجلسة يعيد تسجيل الجهاز تلقائياً. مسؤولٌ آخر لا يرث هذه الرغبة.
  final String? pushWantedFor;

  /// رمز FCM المسجَّل على الخادم لهذه الجلسة (لإلغائه عند الإطفاء/الخروج).
  final String? registeredFcmToken;
}

abstract class SessionStore {
  Future<StoredSession> read();
  Future<void> write(StoredSession session);
}

class SecureSessionStore implements SessionStore {
  SecureSessionStore([FlutterSecureStorage? storage])
    : _storage = storage ?? const FlutterSecureStorage();

  final FlutterSecureStorage _storage;

  static const _keys = [
    'token',
    'userId',
    'username',
    'phone',
    'pushWantedFor',
    'registeredFcmToken',
  ];

  @override
  Future<StoredSession> read() async {
    final values = {
      for (final key in _keys) key: await _storage.read(key: key),
    };
    return StoredSession(
      token: values['token'],
      userId: values['userId'],
      username: values['username'],
      phone: values['phone'],
      pushWantedFor: values['pushWantedFor'],
      registeredFcmToken: values['registeredFcmToken'],
    );
  }

  @override
  Future<void> write(StoredSession session) async {
    final values = {
      'token': session.token,
      'userId': session.userId,
      'username': session.username,
      'phone': session.phone,
      'pushWantedFor': session.pushWantedFor,
      'registeredFcmToken': session.registeredFcmToken,
    };
    for (final entry in values.entries) {
      if (entry.value == null) {
        await _storage.delete(key: entry.key);
      } else {
        await _storage.write(key: entry.key, value: entry.value);
      }
    }
  }
}

class MemorySessionStore implements SessionStore {
  MemorySessionStore([this.session = const StoredSession()]);

  StoredSession session;

  @override
  Future<StoredSession> read() async => session;

  @override
  Future<void> write(StoredSession value) async => session = value;
}
