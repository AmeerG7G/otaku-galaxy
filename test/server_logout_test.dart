// [CRITICAL REGRESSION GUARD] خروج الجهاز من الخادم — STEP 94.
//
// ١) الخروج يستدعي `POST /auth/logout` بتوكن هذا الجهاز، بعد إلغاء تسجيل الإشعارات
//    وقبل المسح المحلي.
// ٢) المسح المحلي يكتمل **دائماً**: بلا شبكة، بمهلةٍ تنقضي، بخطأ خادم، بـ401.
// ٣) ردّ الخروج — أياً كان — لا يطلق مسحاً ثانياً عبر `onUnauthorized`.
// ٤) الخروج المكرَّر (الخادم: ٢٠٠ `revoked: false`) لا يبدو خطأً، ولا طلب بلا جلسة.

import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/core/config/app_config.dart';
import 'package:otaku_galaxy/core/errors/app_exception.dart';
import 'package:otaku_galaxy/core/network/api_client.dart';
import 'package:otaku_galaxy/features/auth/data/datasources/auth_local_storage.dart';
import 'package:otaku_galaxy/features/auth/data/repositories/auth_repository_impl.dart';
import 'package:otaku_galaxy/features/auth/domain/entities/user.dart';
import 'package:otaku_galaxy/features/auth/presentation/cubit/auth_cubit.dart';
import 'package:otaku_galaxy/features/auth/presentation/cubit/auth_state.dart';

import 'support/auth_stub.dart';

const _user = User(id: 'u1', username: 'مدقق', phone: '07701234567', role: 'customer');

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

Future<_Storage> _signedIn([String token = 'device-a-token']) async {
  final storage = _Storage();
  await storage.saveSession(token, jsonEncode(_user.toJson()));
  return storage;
}

/// محوّل Dio يسجّل الطلبات ويردّ بما يعطيه الاختبار — أو يرمي (بلا شبكة).
class _Adapter implements HttpClientAdapter {
  _Adapter({this.status = 200, this.body, this.offline = false});
  final int status;
  final String? body;
  final bool offline;
  final requests = <RequestOptions>[];

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<List<int>>? requestStream, Future<void>? cancelFuture) async {
    requests.add(options);
    if (offline) {
      throw DioException.connectionError(requestOptions: options, reason: 'offline');
    }
    return ResponseBody.fromString(body ?? '', status, headers: {
      Headers.contentTypeHeader: ['application/json'],
    });
  }

  @override
  void close({bool force = false}) {}
}

String _ok(Map<String, dynamic> data) => jsonEncode({'success': true, 'data': data, 'message': 'ok'});
String _failure(String code) => jsonEncode({
  'success': false,
  'data': null,
  'message': 'x',
  'error': {'code': code},
});

ApiClient _client(_Adapter adapter, {required String? Function() token, void Function(String?)? onRejected}) {
  final dio = Dio(BaseOptions(baseUrl: 'http://stub.invalid/api'))..httpClientAdapter = adapter;
  return ApiClient(config: AppConfig.development, dio: dio, tokenProvider: token, onUnauthorized: onRejected);
}

void main() {
  group('ترتيب الخروج', () {
    test('[CRITICAL] إلغاء الإشعارات ← إبطال الجلسة على الخادم (بالتوكن نفسه) ← المسح المحلي', () async {
      final storage = await _signedIn();
      final steps = <String>[];
      late final AuthCubit cubit;
      cubit = buildStubAuthCubit(
        storage: storage,
        beforeLogout: () async => steps.add('unregister:${storage.token}'),
        endServerSession: () async => steps.add('logout:${storage.token}'),
      );
      addTearDown(cubit.close);

      await cubit.logout();

      expect(steps, ['unregister:device-a-token', 'logout:device-a-token']);
      expect(storage.token, isNull);
      expect(cubit.state, isA<AuthUnauthenticated>());
    });

    test('الإلغاء يفشل: الإبطال يُطلب مع ذلك، والمسح يكتمل', () async {
      final storage = await _signedIn();
      var serverCalls = 0;
      final cubit = buildStubAuthCubit(
        storage: storage,
        beforeLogout: () async => throw StateError('push down'),
        endServerSession: () async => serverCalls++,
      );
      addTearDown(cubit.close);

      await cubit.logout();

      expect(serverCalls, 1);
      expect(storage.token, isNull);
    });
  });

  group('المسح المحلي يكتمل دائماً', () {
    for (final (label, Future<void> Function() failure) in [
      ('بلا شبكة', () async => throw const AppException('offline', messageKey: 'errNoConnection')),
      ('خطأ خادم ٥٠٠', () async => throw const AppException('http_500', statusCode: 500)),
      ('٤٠١ من الخروج نفسه', () async => throw const AppException('x', statusCode: 401, code: 'UNAUTHORIZED')),
      ('استثناءٌ غير متوقَّع', () async => throw StateError('boom')),
    ]) {
      test('[CRITICAL] $label → الجلسة المحلية تُمسح', () async {
        final storage = await _signedIn();
        final cubit = buildStubAuthCubit(storage: storage, endServerSession: failure);
        addTearDown(cubit.close);

        await cubit.logout();

        expect(storage.token, isNull);
        expect(cubit.state, isA<AuthUnauthenticated>());
      });
    }

    test('[CRITICAL] خادمٌ لا يردّ: المهلة تنقضي والمسح يكتمل', () async {
      final storage = await _signedIn();
      final never = Completer<void>();
      final cubit = buildStubAuthCubit(
        storage: storage,
        endServerSession: () => never.future,
        endServerSessionTimeout: const Duration(milliseconds: 50),
      );
      addTearDown(cubit.close);

      final watch = Stopwatch()..start();
      await cubit.logout();

      expect(watch.elapsed, lessThan(const Duration(seconds: 2)));
      expect(storage.token, isNull);
      expect(cubit.state, isA<AuthUnauthenticated>());
    });

    test('[CRITICAL] من البداية للنهاية: عميل الـAPI بلا شبكة — الخروج يمسح الجلسة', () async {
      final storage = await _signedIn();
      final adapter = _Adapter(offline: true);
      final repo = AuthRepositoryImpl(api: _client(adapter, token: () => storage.token));
      final cubit = buildStubAuthCubit(storage: storage, endServerSession: repo.endServerSession);
      addTearDown(cubit.close);

      await cubit.logout();

      expect(adapter.requests.single.path, '/auth/logout');
      expect(storage.token, isNull);
    });
  });

  group('طلب الخروج نفسه', () {
    test('[CRITICAL] `POST /auth/logout` بترويسة توكن هذا الجهاز — والردّ المكرَّر نجاح', () async {
      final adapter = _Adapter(body: _ok({'loggedOut': true, 'revoked': false}));
      final repo = AuthRepositoryImpl(api: _client(adapter, token: () => 'device-a-token'));

      await repo.endServerSession();

      final request = adapter.requests.single;
      expect(request.method, 'POST');
      expect(request.path, '/auth/logout');
      expect(request.headers['Authorization'], 'Bearer device-a-token');
    });

    test('[CRITICAL] ٤٠١ من الخروج لا يطلق `onUnauthorized` — و٤٠١ من طلبٍ عادي يطلقه', () async {
      for (final code in ['UNAUTHORIZED', 'SESSION_REVOKED']) {
        final rejected = <String?>[];
        final api = _client(_Adapter(status: 401, body: _failure(code)), token: () => 't', onRejected: rejected.add);
        await expectLater(api.postEndingSession('/auth/logout'), throwsA(isA<AppException>()));
        expect(rejected, isEmpty, reason: code);

        await expectLater(api.get('/cart'), throwsA(isA<AppException>()));
        expect(rejected, ['t'], reason: 'control: $code');
      }
    });

    test('[CRITICAL] خروجٌ ثانٍ بعد المسح لا يُرسل طلباً بلا جلسة', () async {
      final storage = await _signedIn();
      var serverCalls = 0;
      final cubit = buildStubAuthCubit(storage: storage, endServerSession: () async => serverCalls++);
      addTearDown(cubit.close);

      await cubit.logout();
      await cubit.logout();

      expect(serverCalls, 1);
      expect(cubit.state, isA<AuthUnauthenticated>());
    });

    test('بلا جلسة أصلاً: لا طلب خروج', () async {
      final storage = _Storage();
      var serverCalls = 0;
      final cubit = buildStubAuthCubit(storage: storage, endServerSession: () async => serverCalls++);
      addTearDown(cubit.close);

      await cubit.logout();

      expect(serverCalls, 0);
    });
  });

  group('التوافق', () {
    test('[CRITICAL] توكنٌ قديم بلا `sid` وتوكنٌ جديد بـ`sid`: العميل لا يقرأ `sid` — كلاهما يخرج بالطلب نفسه', () async {
      String jwt(Map<String, dynamic> claims) {
        String part(Map<String, dynamic> json) => base64Url.encode(utf8.encode(jsonEncode(json))).replaceAll('=', '');
        return '${part({'alg': 'HS256'})}.${part(claims)}.sig';
      }

      final iat = DateTime(2026, 12, 1).millisecondsSinceEpoch ~/ 1000;
      for (final token in [
        jwt({'sub': 'u1', 'iat': iat, 'tv': 0}),
        jwt({'sub': 'u1', 'iat': iat, 'tv': 0, 'sid': '6f1c2b8e-0d4f-4a7e-9b1a-2c3d4e5f6a7b'}),
      ]) {
        final adapter = _Adapter(body: _ok({'loggedOut': true, 'revoked': true}));
        final storage = await _signedIn(token);
        final repo = AuthRepositoryImpl(api: _client(adapter, token: () => storage.token));
        final cubit = buildStubAuthCubit(storage: storage, endServerSession: repo.endServerSession);
        addTearDown(cubit.close);

        await cubit.logout();

        expect(adapter.requests.single.headers['Authorization'], 'Bearer $token');
        expect(storage.token, isNull);
      }
    });
  });
}
