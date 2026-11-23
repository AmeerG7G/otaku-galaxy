// [CRITICAL REGRESSION GUARD] الجلسة المنزلقة وسباق الـ401 المتأخّر (2026-11-20).
//
// ١) ردٌّ 401 متأخّر لطلبٍ أُرسل بتوكنٍ قديم كان يمسح جلسةً أحدث (دخولٌ جديد،
//    أو تغيير كلمة مرور حُفظ توكنه). الآن يُمسح التوكن المرفوض وحده.
// ٢) 401 بلا رمز توكنٍ معروف (ردٌّ ليس من الـAPI) لا يُنهي الجلسة.
// ٣) التجديد يُطلب من حدث نشاطٍ حقيقي ومرةً في اليوم على الأكثر، ولا يُخرج
//    أحداً بنفسه، ولا يكتب فوق توكنٍ أحدث.
// ٤) قراءة المخزن الآمن حين تفشل: جلسةٌ غائبة، لا تطبيقٌ لا يقلع.

import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/core/config/app_config.dart';
import 'package:otaku_galaxy/core/errors/app_exception.dart';
import 'package:otaku_galaxy/core/network/api_client.dart';
import 'package:otaku_galaxy/features/auth/data/datasources/auth_local_storage.dart';
import 'package:otaku_galaxy/features/auth/domain/entities/session_renewal.dart';
import 'package:otaku_galaxy/features/auth/domain/entities/user.dart';
import 'package:otaku_galaxy/features/auth/presentation/cubit/auth_cubit.dart';
import 'package:otaku_galaxy/features/auth/presentation/cubit/auth_state.dart';

import 'support/auth_stub.dart';

const _user = User(id: 'u1', username: 'مدقق', phone: '07701234567', role: 'customer');

/// توكنٌ بشكل JWT يحمل `iat` — التوقيع لا يُفحص في العميل.
String _jwt(DateTime issuedAt, {String tag = 'a'}) {
  String part(Map<String, dynamic> json) => base64Url.encode(utf8.encode(jsonEncode(json))).replaceAll('=', '');
  final iat = issuedAt.millisecondsSinceEpoch ~/ 1000;
  return '${part({'alg': 'HS256'})}.${part({'sub': 'u1', 'iat': iat, 'tag': tag})}.sig';
}

class _Storage implements AuthLocalStorage {
  String? _token;
  String? _userJson;

  @override
  bool get isLoggedIn => _token != null && _token!.isNotEmpty;
  @override
  String? get token => _token;
  @override
  String? getUserJson() => _userJson;
  @override
  Future<void> load() async {}
  @override
  Future<void> saveSession(String token, String userJson) async {
    _token = token;
    _userJson = userJson;
  }

  @override
  Future<void> updateUser(String userJson) async => _userJson = userJson;
  @override
  Future<void> logout() async {
    _token = null;
    _userJson = null;
  }

  @override
  Future<void> replaceToken(String token) async => _token = token;
}

AuthCubit _cubit(
  _Storage storage, {
  Future<SessionRenewal> Function()? renew,
  DateTime Function()? clock,
}) => buildStubAuthCubit(storage: storage, renewSession: renew, clock: clock);

class _StubAdapter implements HttpClientAdapter {
  _StubAdapter(this.status, this.body, {this.contentType = 'application/json', this.whileInFlight});
  final int status;
  final String body;
  final String contentType;
  final void Function()? whileInFlight;
  final seenAuthorization = <String?>[];

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<List<int>>? requestStream, Future<void>? cancelFuture) async {
    seenAuthorization.add(options.headers['Authorization'] as String?);
    whileInFlight?.call();
    return ResponseBody.fromString(body, status, headers: {
      Headers.contentTypeHeader: [contentType],
    });
  }

  @override
  void close({bool force = false}) {}
}

ApiClient _client(_StubAdapter adapter, {required String? Function() token, required void Function(String?) onRejected}) {
  final dio = Dio(BaseOptions(baseUrl: 'http://stub.invalid/api'))..httpClientAdapter = adapter;
  return ApiClient(config: AppConfig.development, dio: dio, tokenProvider: token, onUnauthorized: onRejected);
}

String _failure(String code) => jsonEncode({
  'success': false,
  'data': null,
  'message': 'x',
  'error': {'code': code},
});

void main() {
  group('سباق الـ401 المتأخّر', () {
    test('[CRITICAL] رفضٌ لتوكنٍ قديم بعد دخولٍ جديد لا يمسح الجلسة الجديدة', () async {
      final storage = _Storage();
      await storage.saveSession('old-token', jsonEncode(_user.toJson()));
      final cubit = _cubit(storage);
      addTearDown(cubit.close);

      // دخولٌ جديد قبل أن يصل ردّ الطلب القديم.
      await storage.saveSession('new-token', jsonEncode(_user.toJson()));
      await cubit.sessionRejected('old-token');

      expect(storage.token, 'new-token');
    });

    test('رفضٌ للتوكن الحالي يمسح الجلسة', () async {
      final storage = _Storage();
      await storage.saveSession('current', jsonEncode(_user.toJson()));
      final cubit = _cubit(storage);
      addTearDown(cubit.close);

      await cubit.sessionRejected('current');

      expect(storage.token, isNull);
      expect(cubit.state, isA<AuthUnauthenticated>());
    });

    test('رفضٌ لطلبٍ بلا توكن لا يمسح شيئاً', () async {
      final storage = _Storage();
      await storage.saveSession('current', jsonEncode(_user.toJson()));
      final cubit = _cubit(storage);
      addTearDown(cubit.close);

      await cubit.sessionRejected(null);

      expect(storage.token, 'current');
    });

    test('[CRITICAL] العميل يمرّر التوكن الذي أُرسل فعلاً — لا المحفوظ لحظة الردّ', () async {
      String? stored = 'sent-token';
      String? rejected;
      // دخولٌ جديد بعد خروج الطلب وقبل وصول ردّه.
      final adapter = _StubAdapter(401, _failure('SESSION_REVOKED'), whileInFlight: () => stored = 'newer-token');
      final api = _client(adapter, token: () => stored, onRejected: (t) => rejected = t);

      await expectLater(api.get('/cart'), throwsA(isA<AppException>()));

      expect(adapter.seenAuthorization.single, 'Bearer sent-token');
      expect(rejected, 'sent-token');
    });
  });

  group('401 بلا رمز توكن', () {
    for (final (label, body, type) in [
      ('HTML من وسيط', '<html>401 Authorization Required</html>', 'text/html'),
      ('JSON بلا رمز', jsonEncode({'success': false, 'message': 'no'}), 'application/json'),
      ('رمزٌ غير معروف', _failure('SOME_OTHER_CODE'), 'application/json'),
    ]) {
      test('[CRITICAL] $label لا يُنهي الجلسة', () async {
        var called = false;
        final api = _client(
          _StubAdapter(401, body, contentType: type),
          token: () => 't',
          onRejected: (_) => called = true,
        );
        await expectLater(api.get('/cart'), throwsA(isA<AppException>()));
        expect(called, isFalse);
      });
    }

    test('UNAUTHORIZED و SESSION_REVOKED و ACCOUNT_SUSPENDED تُنهيها', () async {
      for (final (status, code) in [(401, 'UNAUTHORIZED'), (401, 'SESSION_REVOKED'), (403, 'ACCOUNT_SUSPENDED')]) {
        String? rejected;
        final api = _client(_StubAdapter(status, _failure(code)), token: () => 't', onRejected: (t) => rejected = t);
        await expectLater(api.get('/cart'), throwsA(isA<AppException>()));
        expect(rejected, 't', reason: code);
      }
    });
  });

  group('تجديد الجلسة', () {
    final now = DateTime(2026, 11, 20, 12);

    test('[CRITICAL] توكنٌ عمره يومان يُجدَّد ويُحفظ الجديد', () async {
      final storage = _Storage();
      await storage.saveSession(_jwt(now.subtract(const Duration(days: 2))), jsonEncode(_user.toJson()));
      var calls = 0;
      final cubit = _cubit(storage, clock: () => now, renew: () async {
        calls++;
        return const SessionRenewal(renewed: true, token: 'renewed-token');
      });
      addTearDown(cubit.close);

      await cubit.renewIfDue();

      expect(calls, 1);
      expect(storage.token, 'renewed-token');
      expect(storage.getUserJson(), isNotNull, reason: 'بيانات المستخدم كما هي');
    });

    test('توكنٌ أحدث من يوم: لا طلب تجديد', () async {
      final storage = _Storage();
      final token = _jwt(now.subtract(const Duration(hours: 5)));
      await storage.saveSession(token, jsonEncode(_user.toJson()));
      var calls = 0;
      final cubit = _cubit(storage, clock: () => now, renew: () async {
        calls++;
        return const SessionRenewal(renewed: true, token: 'x');
      });
      addTearDown(cubit.close);

      await cubit.renewIfDue();

      expect(calls, 0);
      expect(storage.token, token);
    });

    test('[CRITICAL] فشل الشبكة أثناء التجديد لا يُخرج أحداً ولا يغيّر التوكن', () async {
      final storage = _Storage();
      final token = _jwt(now.subtract(const Duration(days: 3)));
      await storage.saveSession(token, jsonEncode(_user.toJson()));
      final cubit = _cubit(storage, clock: () => now, renew: () async {
        throw const AppException('timeout', messageKey: 'errTimeout');
      });
      addTearDown(cubit.close);

      await cubit.renewIfDue();

      expect(storage.token, token);
      expect(cubit.state, isNot(isA<AuthUnauthenticated>()));
    });

    test('[CRITICAL] دخولٌ آخر أثناء التجديد: التوكن الأحدث يبقى', () async {
      final storage = _Storage();
      await storage.saveSession(_jwt(now.subtract(const Duration(days: 3))), jsonEncode(_user.toJson()));
      final gate = Completer<SessionRenewal>();
      final cubit = _cubit(storage, clock: () => now, renew: () => gate.future);
      addTearDown(cubit.close);

      final renewing = cubit.renewIfDue();
      await storage.saveSession('fresh-login-token', jsonEncode(_user.toJson()));
      gate.complete(const SessionRenewal(renewed: true, token: 'renewed-old'));
      await renewing;

      expect(storage.token, 'fresh-login-token');
    });

    test('نداءاتٌ متزامنة (عودةٌ متكرّرة للواجهة) = طلب تجديدٍ واحد', () async {
      final storage = _Storage();
      await storage.saveSession(_jwt(now.subtract(const Duration(days: 2))), jsonEncode(_user.toJson()));
      var calls = 0;
      final gate = Completer<SessionRenewal>();
      final cubit = _cubit(storage, clock: () => now, renew: () {
        calls++;
        return gate.future;
      });
      addTearDown(cubit.close);

      final a = cubit.renewIfDue();
      final b = cubit.renewIfDue();
      gate.complete(const SessionRenewal(renewed: true, token: 'once'));
      await Future.wait([a, b]);

      expect(calls, 1);
      expect(storage.token, 'once');
    });

    test('الخادم يقول «حديثٌ بما يكفي»: التوكن كما هو', () async {
      final storage = _Storage();
      final token = _jwt(now.subtract(const Duration(days: 2)));
      await storage.saveSession(token, jsonEncode(_user.toJson()));
      final cubit = _cubit(storage, clock: () => now, renew: () async => const SessionRenewal(renewed: false));
      addTearDown(cubit.close);

      await cubit.renewIfDue();

      expect(storage.token, token);
    });

    test('توكنٌ لا يُقرأ منه iat: لا تجديد ولا خطأ', () async {
      final storage = _Storage();
      await storage.saveSession('not-a-jwt', jsonEncode(_user.toJson()));
      var calls = 0;
      final cubit = _cubit(storage, clock: () => now, renew: () async {
        calls++;
        return const SessionRenewal(renewed: true, token: 'x');
      });
      addTearDown(cubit.close);

      await cubit.renewIfDue();

      expect(calls, 0);
      expect(storage.token, 'not-a-jwt');
    });
  });

  group('المخزن الآمن', () {
    TestWidgetsFlutterBinding.ensureInitialized();
    const channel = MethodChannel('plugins.it_nomads.com/flutter_secure_storage');

    tearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, null);
    });

    test('[CRITICAL] قراءةٌ ترمي (تشفيرٌ لا يُفكّ) = جلسةٌ غائبة، لا تطبيقٌ لا يقلع', () async {
      final calls = <String>[];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, (call) async {
        calls.add(call.method);
        if (call.method == 'read') {
          throw PlatformException(code: 'Exception encountered', message: 'javax.crypto.BadPaddingException');
        }
        return null;
      });

      final storage = AuthLocalStorage();
      await storage.load();

      expect(storage.isLoggedIn, isFalse);
      expect(storage.token, isNull);
      expect(calls, contains('delete'), reason: 'ما لا يُقرأ يُمسح كي لا تتكرّر المحاولة');
    });
  });
}
