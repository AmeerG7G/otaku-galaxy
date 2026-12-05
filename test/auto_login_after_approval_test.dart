// الدخول التلقائي بعد موافقة الإدارة — دورة التذكرة كاملةً في التطبيق.
//
// يجري فوق المستودع الحقيقي (`AuthRepositoryImpl` + `HttpRegistrationClaimApi`
// + `ApiClient`) وخادمٍ وهمي على مستوى Dio يحاكي عقد
// `POST /auth/register` و`POST /auth/register/claim` كما في الخادم.
//
// أهداف الأفخاخ:
//   A. حفظ كلمة المرور أو إرسالها مع التذكرة ← تسقط «لا كلمة مرور».
//   B. اعتبار «معلَّق» دخولاً، أو مسح التذكرة عند انقطاع الشبكة ← تسقط.
//   C. إبقاء التذكرة بعد رفضٍ أو بطلان ← تسقط (تُسأل بها الخادم إلى الأبد).
//   D. عودة التطبيق من الخلفية لا تسأل الخادم ← تسقط «العودة بعد الموافقة».

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:auto_route/auto_route.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/core/design_system/design_system.dart';
import 'package:otaku_galaxy/core/l10n/app_strings.dart';
import 'package:otaku_galaxy/core/network/api_client.dart';
import 'package:otaku_galaxy/core/router/app_router.dart';
import 'package:otaku_galaxy/features/auth/data/datasources/auth_local_storage.dart';
import 'package:otaku_galaxy/features/auth/data/datasources/pending_registration_store.dart';
import 'package:otaku_galaxy/features/auth/data/repositories/auth_repository_impl.dart';
import 'package:otaku_galaxy/features/auth/data/repositories/registration_claim_api.dart';
import 'package:otaku_galaxy/features/auth/domain/entities/account_request.dart';
import 'package:otaku_galaxy/features/auth/domain/entities/registration_claim.dart';
import 'package:otaku_galaxy/features/auth/domain/usecases/change_password_usecase.dart';
import 'package:otaku_galaxy/features/auth/domain/usecases/forgot_password_usecase.dart';
import 'package:otaku_galaxy/features/auth/domain/usecases/get_me_usecase.dart';
import 'package:otaku_galaxy/features/auth/domain/usecases/login_usecase.dart';
import 'package:otaku_galaxy/features/auth/domain/usecases/register_usecase.dart';
import 'package:otaku_galaxy/features/auth/domain/usecases/update_profile_usecase.dart';
import 'package:otaku_galaxy/features/auth/presentation/cubit/auth_cubit.dart';
import 'package:otaku_galaxy/features/auth/presentation/cubit/auth_state.dart';
import 'package:otaku_galaxy/features/auth/presentation/pending_registration_watcher.dart';
import 'package:otaku_galaxy/features/settings/presentation/cubit/locale_cubit.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _password = 'amber-falcon-482';
const _phone = '+9647701234567';

/// ما يقرّره الخادم عن الطلب.
enum _Verdict { pending, approved, rejected, invalid, suspended, offline }

/// خادمٌ وهمي بعقد الخادم الحقيقي.
class _FakeServer implements HttpClientAdapter {
  _FakeServer({this.issueClaim = true});

  bool issueClaim;
  _Verdict verdict = _Verdict.pending;
  int claimCalls = 0;
  final List<Map<String, dynamic>> claimBodies = [];
  Completer<void>? hold;

  static const claimId = '6f1c2a34-1b2c-4d5e-8f90-0123456789ab';
  static const secret = 'Qx7-secret-from-server-0123456789abcdefghij';

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final body = options.data is Map<String, dynamic>
        ? options.data as Map<String, dynamic>
        : <String, dynamic>{};
    if (options.path.endsWith('/auth/register')) {
      return _json(202, {
        'success': true,
        'message': 'استلمنا طلبك',
        'data': {
          'user': {'id': 'u-new', 'username': body['username'], 'phone': _phone, 'role': 'customer'},
          'request': {'id': 'req-1', 'status': 'pending', 'createdAt': '2026-11-23T10:00:00.000Z'},
          'claim': issueClaim
              ? {'id': claimId, 'secret': secret, 'expiresAt': '2026-12-23T10:00:00.000Z'}
              : null,
        },
      });
    }
    if (options.path.endsWith('/auth/register/claim')) {
      claimCalls++;
      claimBodies.add(Map.of(body));
      if (hold != null) await hold!.future;
      if (body['claimId'] != claimId || body['secret'] != secret) {
        return _error(410, 'REGISTRATION_CLAIM_INVALID');
      }
      return switch (verdict) {
        _Verdict.pending => _json(202, {
          'success': true,
          'message': 'طلبك قيد مراجعة الإدارة',
          'data': {'status': 'pending', 'expiresAt': '2026-12-23T10:00:00.000Z'},
        }),
        _Verdict.approved => _json(200, {
          'success': true,
          'message': 'تم تسجيل الدخول',
          'data': {
            'token': 'jwt-after-approval',
            'user': {'id': 'u-new', 'username': 'زبون', 'phone': _phone, 'role': 'customer', 'gender': 'male'},
          },
        }),
        _Verdict.rejected => _error(403, 'ACCOUNT_REQUEST_REJECTED'),
        _Verdict.invalid => _error(410, 'REGISTRATION_CLAIM_INVALID'),
        _Verdict.suspended => _error(403, 'ACCOUNT_SUSPENDED'),
        _Verdict.offline => throw DioException.connectionError(
          requestOptions: options,
          reason: 'offline',
        ),
      };
    }
    if (options.path.endsWith('/auth/login')) {
      return _json(200, {
        'success': true,
        'message': 'تم تسجيل الدخول',
        'data': {
          'token': 'manual-token',
          'user': {'id': 'u-new', 'username': 'زبون', 'phone': _phone, 'role': 'customer'},
        },
      });
    }
    return _error(404, 'NOT_FOUND');
  }

  ResponseBody _json(int status, Map<String, dynamic> body) => ResponseBody.fromString(
    jsonEncode(body),
    status,
    headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    },
  );

  ResponseBody _error(int status, String code) => _json(status, {
    'success': false,
    'message': 'رسالة الخادم',
    'error': {'code': code},
  });

  @override
  void close({bool force = false}) {}
}

/// تخزين الجلسة في الذاكرة — بديل `FlutterSecureStorage` بلا منصّة.
class _MemoryAuthStorage implements AuthLocalStorage {
  String? _token;
  String? _user;

  @override
  bool get isLoggedIn => _token != null;
  @override
  String? get token => _token;
  @override
  String? getUserJson() => _user;
  @override
  Future<void> load() async {}
  @override
  Future<void> saveSession(String token, String userJson) async {
    _token = token;
    _user = userJson;
  }

  @override
  Future<void> replaceToken(String token) async => _token = token;
  @override
  Future<void> updateUser(String userJson) async => _user = userJson;
  @override
  Future<void> logout() async {
    _token = null;
    _user = null;
  }
}

class _Harness {
  _Harness({bool issueClaim = true, DateTime? now, Duration? startupTimeout})
    : server = _FakeServer(issueClaim: issueClaim) {
    final api = ApiClient(
      dio: Dio(BaseOptions(baseUrl: 'http://api.test/api'))..httpClientAdapter = server,
      tokenProvider: () => storage.token,
    );
    final repo = AuthRepositoryImpl(api: api);
    auth = AuthCubit(
      localStorage: storage,
      loginUsecase: LoginUsecase(repo),
      registerUsecase: RegisterUsecase(repo),
      forgotPasswordUsecase: ForgotPasswordUsecase(repo),
      getMeUsecase: GetMeUsecase(repo),
      updateProfileUsecase: UpdateProfileUsecase(repo),
      changePasswordUsecase: ChangePasswordUsecase(repo),
      pendingRegistrationStore: store,
      registrationClaimApi: HttpRegistrationClaimApi(api),
      now: now == null ? null : () => now,
      startupClaimTimeout: startupTimeout ?? const Duration(seconds: 8),
    );
  }

  final _FakeServer server;
  final _MemoryAuthStorage storage = _MemoryAuthStorage();
  final MemoryPendingRegistrationStore store = MemoryPendingRegistrationStore();
  late final AuthCubit auth;

  Future<AccountRequestReceipt> register() => auth.register(
    username: 'زبون',
    phone: _phone,
    password: _password,
    gender: 'male',
  );

  /// «أُغلق التطبيق وفُتح من جديد»: مكعّبٌ جديد على التخزين نفسه.
  _Harness reopen() {
    final next = _Harness(issueClaim: server.issueClaim);
    next.server.verdict = server.verdict;
    next.store.value = store.value;
    if (storage.isLoggedIn) next.storage.saveSession(storage.token!, storage.getUserJson()!);
    return next;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('[CRITICAL] من التسجيل إلى الدخول التلقائي', () {
    test('التسجيل يحفظ التذكرة في التخزين الآمن — لا كلمة مرور ولا جلسة', () async {
      final h = _Harness();
      addTearDown(h.auth.close);
      await h.auth.loadSession();

      final receipt = await h.register();
      expect(receipt.status, 'pending');
      expect(h.storage.isLoggedIn, isFalse);
      final stored = h.store.value!;
      expect(stored.id, _FakeServer.claimId);
      expect(stored.secret, _FakeServer.secret);
      expect(stored.phone, _phone);
      expect(jsonEncode(stored.toJson()), isNot(contains(_password)));
      expect(h.auth.state, isA<AuthUnauthenticated>());
    });

    test('[CRITICAL] معلَّق: إعادة الفتح لا تُدخل والتذكرة باقية؛ بعد الموافقة: إعادة الفتح تُدخل', () async {
      var h = _Harness();
      await h.auth.loadSession();
      await h.register();
      await h.auth.close();

      // أُغلق التطبيق، والطلب ما زال معلَّقاً.
      h = h.reopen();
      await h.auth.loadSession();
      expect(h.auth.state, isA<AuthUnauthenticated>());
      expect(h.store.value, isNotNull);
      expect(h.server.claimCalls, 1);
      await h.auth.close();

      // وافقت الإدارة، ثم فُتح التطبيق.
      h = h.reopen()..server.verdict = _Verdict.approved;
      await h.auth.loadSession();
      expect(h.auth.state, isA<AuthAuthenticated>());
      expect(h.storage.token, 'jwt-after-approval');
      expect(h.store.value, isNull, reason: 'التذكرة تُستهلك مرةً واحدة');
      // ما خرج إلى الخادم: المعرّف والسرّ فقط.
      expect(h.server.claimBodies.single.keys.toSet(), {'claimId', 'secret'});
      expect(jsonEncode(h.server.claimBodies), isNot(contains(_password)));
      await h.auth.close();

      // الفتح التالي جلسةٌ عادية: لا تذكرة ولا سؤال.
      final again = h.reopen();
      addTearDown(again.auth.close);
      expect(again.store.value, isNull);
      expect(again.server.claimCalls, 0);
    });

    test('بلا تذكرة من الخادم (استئنافٌ بكلمةٍ أخرى) لا يُحفظ شيء ولا يُسأل', () async {
      final h = _Harness(issueClaim: false);
      addTearDown(h.auth.close);
      await h.auth.loadSession();
      await h.register();
      expect(h.store.value, isNull);
      expect(await h.auth.completePendingRegistration(), RegistrationClaimOutcome.none);
      expect(h.server.claimCalls, 0);
    });
  });

  group('[SECURITY] ما لا يُدخل — وما يُمسح', () {
    Future<_Harness> registered(_Verdict verdict) async {
      final h = _Harness();
      addTearDown(h.auth.close);
      await h.auth.loadSession();
      await h.register();
      h.server.verdict = verdict;
      return h;
    }

    test('الرفض: تُمسح التذكرة، ولا جلسة، ويُعلَن «مرفوض»', () async {
      final h = await registered(_Verdict.rejected);
      expect(await h.auth.completePendingRegistration(), RegistrationClaimOutcome.rejected);
      expect(h.store.value, isNull);
      expect(h.storage.isLoggedIn, isFalse);
      expect(h.auth.registrationClaimNotice.value, RegistrationClaimOutcome.rejected);
    });

    test('تذكرةٌ غير صالحة (410): تُمسح، والرقم جاهزٌ للدخول اليدوي بصيغته المحلية', () async {
      final h = await registered(_Verdict.invalid);
      expect(await h.auth.completePendingRegistration(), RegistrationClaimOutcome.unavailable);
      expect(h.store.value, isNull);
      expect(h.storage.isLoggedIn, isFalse);
      expect(h.auth.recoveryPhone, '07701234567');
      expect(h.auth.registrationClaimNotice.value, RegistrationClaimOutcome.unavailable);
    });

    test('حسابٌ موقوف: تُمسح التذكرة ولا جلسة', () async {
      final h = await registered(_Verdict.suspended);
      expect(await h.auth.completePendingRegistration(), RegistrationClaimOutcome.unavailable);
      expect(h.store.value, isNull);
      expect(h.storage.isLoggedIn, isFalse);
    });

    test('[CRITICAL] انقطاع الشبكة: التذكرة باقية، ولا جلسة، والمحاولة التالية تُدخل', () async {
      final h = await registered(_Verdict.offline);
      expect(await h.auth.completePendingRegistration(), RegistrationClaimOutcome.unreachable);
      expect(h.store.value, isNotNull);
      expect(h.storage.isLoggedIn, isFalse);
      expect(h.auth.registrationClaimNotice.value, isNull);

      h.server.verdict = _Verdict.approved;
      expect(await h.auth.completePendingRegistration(), RegistrationClaimOutcome.approved);
      expect(h.auth.state, isA<AuthAuthenticated>());
    });

    test('تذكرةٌ انتهى أجلها محلياً تُمسح بلا طلبٍ إلى الخادم', () async {
      final h = _Harness(now: DateTime.utc(2027, 1, 1));
      addTearDown(h.auth.close);
      await h.auth.loadSession();
      await h.register();
      h.server.claimCalls = 0;
      expect(await h.auth.completePendingRegistration(), RegistrationClaimOutcome.unavailable);
      expect(h.server.claimCalls, 0);
      expect(h.store.value, isNull);
    });

    test('الدخول اليدوي يمسح التذكرة', () async {
      final h = await registered(_Verdict.pending);
      expect(h.store.value, isNotNull);
      await h.auth.login(_phone, _password);
      expect(h.store.value, isNull);
      h.server.claimCalls = 0;
      expect(await h.auth.completePendingRegistration(), RegistrationClaimOutcome.none);
      expect(h.server.claimCalls, 0);
    });

    test('[CONCURRENCY] الإقلاع والعودة معاً: طلبٌ واحد إلى الخادم', () async {
      final h = await registered(_Verdict.approved);
      h.server.claimCalls = 0;
      h.server.hold = Completer<void>();
      final first = h.auth.completePendingRegistration();
      final second = h.auth.completePendingRegistration();
      h.server.hold!.complete();
      expect(await Future.wait([first, second]), [
        RegistrationClaimOutcome.approved,
        RegistrationClaimOutcome.approved,
      ]);
      expect(h.server.claimCalls, 1);
    });

    test('خادمٌ بطيء لا يحبس شاشة البداية — والجلسة تصدر حين يردّ', () async {
      final h = _Harness(startupTimeout: const Duration(milliseconds: 50));
      addTearDown(h.auth.close);
      await h.auth.loadSession();
      await h.register();
      final reopened = h.reopen();
      final slow = _Harness(startupTimeout: const Duration(milliseconds: 50));
      addTearDown(slow.auth.close);
      slow.store.value = reopened.store.value;
      slow.server
        ..verdict = _Verdict.approved
        ..hold = Completer<void>();
      await reopened.auth.close();

      await slow.auth.loadSession();
      expect(slow.auth.state, isA<AuthUnauthenticated>());
      slow.server.hold!.complete();
      await pumpEventQueue();
      expect(slow.auth.state, isA<AuthAuthenticated>());
      expect(slow.store.value, isNull);
    });
  });

  group('[CRITICAL] العودة إلى التطبيق بعد الموافقة', () {
    testWidgets('العودة من الخلفية تسأل الخادم، فتصدر الجلسة ويُنتقل إلى الرئيسية', (tester) async {
      SharedPreferences.setMockInitialValues({'app_language_code': 'ar'});
      final prefs = await SharedPreferences.getInstance();
      final locale = LocaleCubit(prefs)..loadPreference();
      addTearDown(locale.close);
      final h = _Harness();
      addTearDown(h.auth.close);
      await tester.runAsync(() async {
        await h.auth.loadSession();
        await h.register();
      });
      var approvedNavigations = 0;

      await tester.pumpWidget(
        MultiBlocProvider(
          providers: [
            BlocProvider<LocaleCubit>.value(value: locale),
            BlocProvider<AuthCubit>.value(value: h.auth),
          ],
          child: MaterialApp(
            theme: AppTheme.light,
            home: PendingRegistrationWatcher(
              onApproved: () => approvedNavigations++,
              onSignIn: () {},
              child: const Scaffold(body: SizedBox.shrink()),
            ),
          ),
        ),
      );

      // معلَّق: العودة لا تُدخل ولا تنقل.
      await tester.runAsync(() async {
        tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
        tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
        await pumpEventQueue();
      });
      await tester.pump();
      expect(approvedNavigations, 0);
      expect(h.auth.state, isA<AuthUnauthenticated>());

      // وافقت الإدارة والتطبيق في الخلفية.
      h.server.verdict = _Verdict.approved;
      await tester.runAsync(() async {
        tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
        tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
        for (var i = 0; i < 20 && approvedNavigations == 0; i++) {
          await Future<void>.delayed(const Duration(milliseconds: 10));
        }
      });
      await tester.pump();
      expect(approvedNavigations, 1);
      expect(h.auth.state, isA<AuthAuthenticated>());
      expect(h.storage.token, 'jwt-after-approval');
    });

    testWidgets('تعذّر الدخول التلقائي: رسالةٌ بلغة الواجهة وزرّ دخولٍ يدوي', (tester) async {
      SharedPreferences.setMockInitialValues({'app_language_code': 'ar'});
      final prefs = await SharedPreferences.getInstance();
      final locale = LocaleCubit(prefs)..loadPreference();
      addTearDown(locale.close);
      final h = _Harness();
      addTearDown(h.auth.close);
      await tester.runAsync(() async {
        await h.auth.loadSession();
        await h.register();
      });
      var signIns = 0;

      await tester.pumpWidget(
        MultiBlocProvider(
          providers: [
            BlocProvider<LocaleCubit>.value(value: locale),
            BlocProvider<AuthCubit>.value(value: h.auth),
          ],
          child: MaterialApp(
            theme: AppTheme.light,
            home: PendingRegistrationWatcher(
              onApproved: () {},
              onSignIn: () => signIns++,
              child: const Scaffold(body: SizedBox.shrink()),
            ),
          ),
        ),
      );

      h.server.verdict = _Verdict.invalid;
      await tester.runAsync(() => h.auth.completePendingRegistration());
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text(AppStrings.across('autoLoginUnavailable').first), findsOneWidget);
      await tester.tap(find.text(AppStrings.across('login').first));
      await tester.pump();
      expect(signIns, 1);
      expect(h.auth.registrationClaimNotice.value, isNull);
      await tester.pump(const Duration(seconds: 3));
    });
  });

  group('شاشة الانتظار', () {
    /// شاشة الانتظار بعد تسجيلٍ حفظ تذكرةً على هذا الجهاز، بمقاس هاتفٍ معيّن.
    Future<_Harness> pumpPending(WidgetTester tester, Size size) async {
      SharedPreferences.setMockInitialValues({'app_language_code': 'ar'});
      final prefs = await SharedPreferences.getInstance();
      final locale = LocaleCubit(prefs)..loadPreference();
      addTearDown(locale.close);
      final h = _Harness();
      addTearDown(h.auth.close);
      await tester.runAsync(() async {
        await h.auth.loadSession();
        await h.register();
      });
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      final router = _Router();

      await tester.pumpWidget(
        MultiBlocProvider(
          providers: [
            BlocProvider<LocaleCubit>.value(value: locale),
            BlocProvider<AuthCubit>.value(value: h.auth),
          ],
          child: MaterialApp.router(theme: AppTheme.light, routerConfig: router.config()),
        ),
      );
      await tester.pump();
      router.push(AccountPendingRoute(kind: AccountRequestKind.registration));
      await tester.runAsync(pumpEventQueue);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 700));
      return h;
    }

    // [2026-12-05] لقطة المالك: زرّ «التحقق من الموافقة الآن» لم يُطلب — متطلَّب
    // STEP 89 دخولٌ تلقائي عند فتح التطبيق أو العودة إليه، بلا خطوة يدوية.
    testWidgets('مع تذكرة: الخطوة الثالثة «دخولٌ تلقائي» ولا زرّ تحقّقٍ يدوي', (tester) async {
      await pumpPending(tester, const Size(412, 1100));

      String ar(String key) => AppStrings.across(key).first;
      expect(find.text(ar('stepAutoLoginAfterApproval')), findsOneWidget);
      expect(find.text(ar('stepLoginWithPassword')), findsNothing);
      expect(find.byKey(const ValueKey('check-approval-now')), findsNothing);
      expect(find.text('التحقق من الموافقة الآن'), findsNothing);
      expect(AppStrings.keys, isNot(contains('checkApprovalNow')));
      // الأزرار السفلية كما قبل STEP 89: العودة لتسجيل الدخول ومتابعة التسوق فقط.
      expect(find.text(ar('backToLogin')), findsOneWidget);
      expect(find.text(ar('continueShopping')), findsOneWidget);
      expect(find.byType(TextButton), findsOneWidget);
    });
  });
}

class _Router extends RootStackRouter {
  @override
  List<AutoRoute> get routes => [
    AutoRoute(initial: true, path: '/home', page: PageInfo('HomePlaceholderRoute', builder: (_) => const Scaffold(body: SizedBox.shrink()))),
    AutoRoute(path: '/main', page: PageInfo(MainNavigationRoute.name, builder: (_) => const Scaffold(body: SizedBox.shrink()))),
    AutoRoute(path: '/login', page: LoginRoute.page),
    AutoRoute(path: '/account-pending', page: AccountPendingRoute.page),
  ];
  @override
  RouteType get defaultRouteType => const RouteType.material();
}
