import 'dart:async';

import 'package:flutter/foundation.dart';

import 'api.dart';
import 'push.dart';
import 'session_store.dart';

enum SessionState { loading, loggedOut, active, expired }

/// حالة التطبيق كلّها: الجلسة، وتفعيل الإشعارات على هذا الهاتف.
///
/// [CRITICAL] الجهاز مربوطٌ بجلسة الدخول على الخادم (هجرة ٠٨٢): حين تنتهي
/// الجلسة (٧ أيام) يتوقّف الإرسال إلى هذا الهاتف، ولا يعود إلا بدخولٍ جديد —
/// والتطبيق يقول ذلك بوضوح بدل أن يبدو مفعّلاً وهو صامت.
class AppController extends ChangeNotifier {
  AppController({
    required this.api,
    required this.store,
    required this.push,
    DateTime Function()? now,
  }) : _now = now ?? DateTime.now;

  final AdminApi api;
  final SessionStore store;
  final PushGateway push;
  final DateTime Function() _now;

  StoredSession _session = const StoredSession();
  SessionState state = SessionState.loading;
  bool busy = false;
  String? error;
  String? info;

  /// الدفع مضبوطٌ على الخادم (`/admin/push/status`) — `null` = لم يُعرف بعد.
  bool? serverPushConfigured;
  StreamSubscription<String>? _refreshSub;

  String? get username => _session.username;
  String? get lastPhone => _session.phone;
  bool get pushEnabled => _session.registeredFcmToken != null;
  DateTime? get sessionExpiresAt =>
      _session.token == null ? null : jwtExpiry(_session.token!)?.toLocal();

  Future<void> start() async {
    _session = await store.read();
    _refreshSub ??= push.onTokenRefresh.listen(
      (token) => unawaited(_onTokenRefresh(token)),
    );
    if (_session.token == null) {
      _set(SessionState.loggedOut);
      return;
    }
    if (_expired()) {
      await _markExpired();
      return;
    }
    _set(SessionState.active);
    await refresh();
  }

  bool _expired() {
    final exp = jwtExpiry(_session.token!);
    return exp != null && !exp.isAfter(_now().toUtc());
  }

  /// يتحقّق من الجلسة على الخادم (عند الفتح والعودة إلى التطبيق).
  Future<void> refresh() async {
    if (state != SessionState.active || _session.token == null) return;
    if (_expired()) {
      await _markExpired();
      return;
    }
    try {
      final status = await api.pushStatus(_session.token!);
      serverPushConfigured = status['configured'] == true;
      error = null;
      notifyListeners();
    } on ApiException catch (e) {
      if (e.endsSession) {
        await _markExpired();
      } else {
        error = e.message;
        notifyListeners();
      }
    }
  }

  Future<void> login(String phone, String password) async {
    await _guard(() async {
      final result = await api.login(phone.trim(), password);
      if (result.role != 'admin') {
        // توكن زبونٍ لا يُحفظ ولا يُستعمل؛ يُبطَل على الخادم بأفضل جهد.
        unawaited(api.logout(result.token).catchError((_) {}));
        throw ApiException('هذا الحساب ليس حساب إدارة');
      }
      final keepWish = _session.pushWantedFor == result.userId
          ? result.userId
          : null;
      _session = StoredSession(
        token: result.token,
        userId: result.userId,
        username: result.username,
        phone: phone.trim(),
        pushWantedFor: keepWish,
      );
      await store.write(_session);
      _set(SessionState.active);
      // دخولٌ بعد انتهاء الجلسة: من كان مفعّلاً يعود مفعّلاً بلا خطوة إضافية.
      if (keepWish != null) await _enable(quiet: true);
      unawaited(refresh());
    });
  }

  Future<void> enable() => _guard(() => _enable(quiet: false));

  Future<void> _enable({required bool quiet}) async {
    if (!push.available) {
      throw ApiException(
        'الإشعارات غير مُعدّة في هذه النسخة من التطبيق (ينقصها إعداد Firebase)',
      );
    }
    final fcm = await push.requestPermissionAndToken();
    if (fcm == null) {
      throw ApiException(
        'لم يُسمح بالإشعارات — فعّلها لهذا التطبيق من إعدادات الهاتف ثم أعد المحاولة',
      );
    }
    await api.registerDevice(_session.token!, fcm);
    _session = _copy(registeredFcmToken: fcm, pushWantedFor: _session.userId);
    await store.write(_session);
    final exp = sessionExpiresAt;
    if (exp != null) await push.scheduleExpiryReminder(exp);
    if (!quiet) info = 'فُعّلت الإشعارات على هذا الهاتف';
  }

  Future<void> disable() => _guard(() async {
    final fcm = _session.registeredFcmToken;
    if (fcm != null) await api.unregisterDevice(_session.token!, fcm);
    _session = _copy(registeredFcmToken: null, pushWantedFor: null);
    await store.write(_session);
    await push.cancelExpiryReminder();
    info = 'أُطفئت الإشعارات على هذا الهاتف';
  });

  /// الخروج: إلغاء تسجيل الجهاز **أولاً** (بتوكن الجلسة نفسها)، ثم إبطال الجلسة،
  /// ثم المسح المحلي — مهما فشل ما قبله.
  Future<void> logout() async {
    busy = true;
    notifyListeners();
    final token = _session.token;
    final fcm = _session.registeredFcmToken;
    if (token != null && fcm != null) {
      try {
        await api.unregisterDevice(token, fcm);
      } catch (_) {
        // الخروج التالي يُبطل الجلسة، والخادم لا يرسل لجهاز جلسةٍ مُبطلة.
      }
    }
    if (token != null) {
      try {
        await api.logout(token);
      } catch (_) {}
    }
    try {
      await push.deleteToken();
    } catch (_) {}
    await push.cancelExpiryReminder();
    _session = StoredSession(phone: _session.phone);
    await store.write(_session);
    busy = false;
    error = null;
    info = null;
    serverPushConfigured = null;
    _set(SessionState.loggedOut);
  }

  Future<void> _markExpired() async {
    // الخادم توقّف عن الإرسال لهذا الجهاز بانتهاء الجلسة؛ لا إلغاء ممكن بتوكنٍ
    // منتهٍ. نُبقي رغبة التفعيل ليعود بالدخول التالي للمسؤول نفسه.
    _session = StoredSession(
      userId: _session.userId,
      username: _session.username,
      phone: _session.phone,
      pushWantedFor: _session.pushWantedFor,
    );
    await store.write(_session);
    await push.cancelExpiryReminder();
    serverPushConfigured = null;
    _set(SessionState.expired);
  }

  Future<void> _onTokenRefresh(String token) async {
    if (state != SessionState.active || _session.registeredFcmToken == null) {
      return;
    }
    try {
      await api.registerDevice(_session.token!, token);
      _session = _copy(registeredFcmToken: token);
      await store.write(_session);
    } on ApiException catch (e) {
      if (e.endsSession) await _markExpired();
    }
  }

  Future<void> _guard(Future<void> Function() action) async {
    busy = true;
    error = null;
    info = null;
    notifyListeners();
    try {
      await action();
    } on ApiException catch (e) {
      if (e.endsSession && state == SessionState.active) {
        await _markExpired();
      } else {
        error = e.message;
      }
    } catch (e) {
      error = 'حدث خطأ غير متوقّع';
    } finally {
      busy = false;
      notifyListeners();
    }
  }

  StoredSession _copy({
    Object? registeredFcmToken = _keep,
    Object? pushWantedFor = _keep,
  }) => StoredSession(
    token: _session.token,
    userId: _session.userId,
    username: _session.username,
    phone: _session.phone,
    pushWantedFor: identical(pushWantedFor, _keep)
        ? _session.pushWantedFor
        : pushWantedFor as String?,
    registeredFcmToken: identical(registeredFcmToken, _keep)
        ? _session.registeredFcmToken
        : registeredFcmToken as String?,
  );

  void _set(SessionState next) {
    state = next;
    notifyListeners();
  }

  @override
  void dispose() {
    _refreshSub?.cancel();
    super.dispose();
  }
}

const _keep = Object();
