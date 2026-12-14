import 'dart:async';
import 'dart:convert';

import 'package:admin_notifier/src/api.dart';
import 'package:admin_notifier/src/config.dart';
import 'package:admin_notifier/src/controller.dart';
import 'package:admin_notifier/src/push.dart';
import 'package:admin_notifier/src/session_store.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

String jwt({required DateTime exp}) {
  String part(Map<String, Object> m) =>
      base64Url.encode(utf8.encode(jsonEncode(m))).replaceAll('=', '');
  return '${part({'alg': 'HS256'})}.${part({'sub': 'u1', 'exp': exp.millisecondsSinceEpoch ~/ 1000})}.sig';
}

class FakePush implements PushGateway {
  FakePush({this.available = true, this.token = 'fcm-1'});

  @override
  final bool available;
  String? token;
  final refresh = StreamController<String>.broadcast();
  int deleted = 0;
  DateTime? reminderAt;
  int cancelled = 0;

  @override
  Future<String?> requestPermissionAndToken() async => token;
  @override
  Future<void> deleteToken() async => deleted++;
  @override
  Stream<String> get onTokenRefresh => refresh.stream;
  @override
  Future<void> scheduleExpiryReminder(DateTime at) async => reminderAt = at;
  @override
  Future<void> cancelExpiryReminder() async => cancelled++;
}

/// خادمٌ مزيّف: يسجّل الطلبات بترتيبها ويردّ بالظرف `{success, data, message}`.
class FakeServer {
  final requests = <http.Request>[];
  String role = 'admin';
  int statusCode = 200;
  late final String token = jwt(
    exp: DateTime.now().add(const Duration(days: 7)),
  );

  http.Client get client => MockClient((request) async {
    requests.add(request);
    final path = request.url.path;
    Map<String, Object?> data = {};
    if (path.endsWith('/auth/login')) {
      final body = jsonDecode(request.body) as Map;
      if (body['password'] != 'pw') {
        return http.Response.bytes(
          utf8.encode(
            jsonEncode({
              'success': false,
              'data': null,
              'message': 'رقم الهاتف أو كلمة المرور غير صحيحة',
              'error': {'code': 'INVALID_CREDENTIALS'},
            }),
          ),
          401,
        );
      }
      data = {
        'token': token,
        'user': {'id': 'u1', 'username': 'أمير', 'role': role},
      };
    } else if (path.endsWith('/admin/push/status')) {
      if (statusCode != 200) {
        return http.Response.bytes(
          utf8.encode(
            jsonEncode({
              'success': false,
              'data': null,
              'message': 'انتهت صلاحية الجلسة',
              'error': {'code': 'SESSION_REVOKED'},
            }),
          ),
          statusCode,
        );
      }
      data = {'configured': true};
    }
    return http.Response.bytes(
      utf8.encode(jsonEncode({'success': true, 'data': data, 'message': null})),
      200,
    );
  });

  List<String> get paths =>
      requests.map((r) => r.url.path.replaceFirst('/api', '')).toList();
}

void main() {
  late FakeServer server;
  late FakePush push;
  late MemorySessionStore store;
  late AppController c;

  setUp(() {
    server = FakeServer();
    push = FakePush();
    store = MemorySessionStore();
    c = AppController(
      api: AdminApi(baseUrl: 'https://api.test/api', client: server.client),
      store: store,
      push: push,
    );
  });

  test(
    'login → enable registers this phone as an android admin device',
    () async {
      await c.start();
      expect(c.state, SessionState.loggedOut);
      await c.login(' 07701234567 ', 'pw');
      expect(c.state, SessionState.active);
      await c.enable();
      expect(c.pushEnabled, isTrue);
      final register = server.requests.firstWhere(
        (r) => r.url.path == '/api/admin/devices',
      );
      expect(jsonDecode(register.body), {
        'token': 'fcm-1',
        'platform': 'android',
      });
      expect(register.headers['Authorization'], 'Bearer ${server.token}');
      expect(push.reminderAt, isNotNull);
    },
  );

  test('a customer account is refused and not kept', () async {
    server.role = 'customer';
    await c.start();
    await c.login('07701234567', 'pw');
    expect(c.state, SessionState.loggedOut);
    expect(c.error, 'هذا الحساب ليس حساب إدارة');
    expect(store.session.token, isNull);
  });

  test('wrong password shows the server message', () async {
    await c.start();
    await c.login('07701234567', 'bad');
    expect(c.state, SessionState.loggedOut);
    expect(c.error, 'رقم الهاتف أو كلمة المرور غير صحيحة');
  });

  test('logout unregisters the device BEFORE ending the session, then clears locally', () async {
    await c.start();
    await c.login('07701234567', 'pw');
    await c.enable();
    await c.logout();
    final tail = server.paths
        .where((p) => p == '/admin/devices/unregister' || p == '/auth/logout')
        .toList();
    expect(tail, ['/admin/devices/unregister', '/auth/logout']);
    expect(
      jsonDecode(
        server.requests
            .firstWhere((r) => r.url.path.endsWith('/unregister'))
            .body,
      ),
      {'token': 'fcm-1'},
    );
    expect(c.state, SessionState.loggedOut);
    expect(store.session.token, isNull);
    expect(store.session.registeredFcmToken, isNull);
    expect(store.session.phone, '07701234567');
    expect(push.deleted, 1);
  });

  test('disable unregisters and turns the switch off', () async {
    await c.start();
    await c.login('07701234567', 'pw');
    await c.enable();
    await c.disable();
    expect(c.pushEnabled, isFalse);
    expect(server.paths, contains('/admin/devices/unregister'));
  });

  test('an expired token on start shows the expired state; re-login re-enables push for the same admin', () async {
    store.session = StoredSession(
      token: jwt(exp: DateTime.now().subtract(const Duration(minutes: 1))),
      userId: 'u1',
      username: 'أمير',
      phone: '07701234567',
      pushWantedFor: 'u1',
      registeredFcmToken: 'fcm-old',
    );
    await c.start();
    expect(c.state, SessionState.expired);
    expect(c.lastPhone, '07701234567');
    expect(store.session.token, isNull);
    expect(server.requests, isEmpty, reason: 'an expired token is never sent');

    await c.login('07701234567', 'pw');
    expect(c.state, SessionState.active);
    expect(c.pushEnabled, isTrue);
    expect(server.paths, contains('/admin/devices'));
  });

  test(
    'a 401 from the server (revoked session) switches to the expired state',
    () async {
      await c.start();
      await c.login('07701234567', 'pw');
      server.statusCode = 401;
      await c.refresh();
      expect(c.state, SessionState.expired);
    },
  );

  test(
    'without Firebase config the switch cannot enable and says why',
    () async {
      c = AppController(
        api: AdminApi(baseUrl: 'https://api.test/api', client: server.client),
        store: store,
        push: FakePush(available: false),
      );
      await c.start();
      await c.login('07701234567', 'pw');
      await c.enable();
      expect(c.pushEnabled, isFalse);
      expect(c.error, contains('Firebase'));
    },
  );

  test(
    'FCM token refresh re-registers the new token for an enabled phone',
    () async {
      await c.start();
      await c.login('07701234567', 'pw');
      await c.enable();
      push.refresh.add('fcm-2');
      await Future<void>.delayed(Duration.zero);
      await Future<void>.delayed(Duration.zero);
      expect(store.session.registeredFcmToken, 'fcm-2');
    },
  );

  group('AppConfig.dashboardUri', () {
    const config = AppConfig(
      apiBaseUrl: 'x',
      adminWebUrl: 'https://admin.otakugalaxystore.com',
      firebaseApiKey: '',
      firebaseAppId: '',
      firebaseProjectId: '',
      firebaseSenderId: '',
    );
    test('opens the event path inside the dashboard only', () {
      expect(
        config.dashboardUri('/orders/1').toString(),
        'https://admin.otakugalaxystore.com/orders/1',
      );
      expect(
        config.dashboardUri(null).toString(),
        'https://admin.otakugalaxystore.com/',
      );
      expect(
        config.dashboardUri('//evil.com').toString(),
        'https://admin.otakugalaxystore.com/',
      );
      expect(
        config.dashboardUri('https://evil.com').toString(),
        'https://admin.otakugalaxystore.com/',
      );
      expect(config.firebaseConfigured, isFalse);
    });
  });

  test('jwtExpiry reads exp', () {
    final exp = DateTime.utc(2030, 1, 2, 3, 4, 5);
    expect(jwtExpiry(jwt(exp: exp)), exp);
    expect(jwtExpiry('garbage'), isNull);
  });
}
