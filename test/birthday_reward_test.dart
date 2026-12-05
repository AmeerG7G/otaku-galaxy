// هدية عيد الميلاد (STEP 96): الشاشة التي يفتحها إشعار الميلاد، ووجهة كل نوع
// إشعارٍ عند لمسه، ورأس المخطّط الذي يطلب به التطبيق الأنواع الجديدة.
import 'package:auto_route/auto_route.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get_it/get_it.dart';
import 'package:otaku_galaxy/core/design_system/design_system.dart';
import 'package:otaku_galaxy/core/network/api_client.dart';
import 'package:otaku_galaxy/core/router/app_router.dart';
import 'package:otaku_galaxy/features/birthday/data/birthday_storage.dart';
import 'package:otaku_galaxy/features/birthday/presentation/screens/birthday_reward_screen.dart';
import 'package:otaku_galaxy/features/notifications/domain/entities/app_notification.dart';
import 'package:otaku_galaxy/features/notifications/push/push_tap_router.dart';

class _BirthdayApi extends ApiClient {
  _BirthdayApi(this.reply);

  /// ردّ `GET /birthday`، أو `null` ⇒ فشل الطلب.
  Map<String, dynamic>? reply;

  @override
  Future<dynamic> get(
    String path, {
    Map<String, dynamic>? query,
    Map<String, String>? headers,
  }) async {
    final value = reply;
    if (value == null) throw DioException(requestOptions: RequestOptions(path: path));
    return value;
  }
}

Map<String, dynamic> status({
  bool unlocked = true,
  int? day = 4,
  int? month = 12,
  bool today = false,
  bool available = false,
  String? usedOrderId,
}) => {
  'unlocked': unlocked,
  'day': day,
  'month': month,
  'hasBirthday': day != null,
  'isBirthdayToday': today,
  'rewardAvailable': available,
  'discountPercent': 5,
  'validUntil': today ? '2026-12-04T21:00:00.000Z' : null,
  'usedThisYear': usedOrderId == null
      ? null
      : {'orderId': usedOrderId, 'amount': 1000, 'usedAt': '2026-12-04T10:00:00.000Z'},
};

Future<_BirthdayApi> _pumpReward(WidgetTester tester, Map<String, dynamic>? reply) async {
  final api = _BirthdayApi(reply);
  await GetIt.I.reset();
  GetIt.I.registerSingleton<BirthdayStorage>(BirthdayStorage(api: api));
  addTearDown(() => GetIt.I.reset());
  await tester.pumpWidget(
    MaterialApp(
      theme: AppTheme.light,
      locale: const Locale('ar'),
      home: const Directionality(
        textDirection: TextDirection.rtl,
        child: BirthdayRewardScreen(),
      ),
    ),
  );
  await tester.pumpAndSettle();
  return api;
}

void main() {
  group('BirthdayRewardScreen — every state comes from the server', () {
    testWidgets('birthday today, unused: the discount, how it applies, and a way to shop', (tester) async {
      await _pumpReward(tester, status(today: true, available: true));
      expect(find.byKey(const ValueKey('birthday-available')), findsOneWidget);
      expect(find.text('🎂 عيد ميلاد سعيد!'), findsOneWidget);
      expect(find.textContaining('خصم 5٪ على طلبك اليوم'), findsOneWidget);
      expect(find.textContaining('يُطبَّق الخصم تلقائياً'), findsOneWidget);
      expect(find.text('تسوّق الآن'), findsOneWidget);
    });

    testWidgets('already used this year: says so and links the order', (tester) async {
      await _pumpReward(tester, status(today: true, usedOrderId: 'o-1'));
      expect(find.byKey(const ValueKey('birthday-used')), findsOneWidget);
      expect(find.text('خصم عيد الميلاد مستخدم هذه السنة.'), findsOneWidget);
      expect(find.text('تفاصيل الطلب'), findsOneWidget);
    });

    testWidgets('locked until the first received order', (tester) async {
      await _pumpReward(tester, status(unlocked: false, day: null, month: null));
      expect(find.byKey(const ValueKey('birthday-locked')), findsOneWidget);
      expect(find.text('هدية عيد الميلاد تُفتح بعد استلام أول طلب لك.'), findsOneWidget);
    });

    testWidgets('unlocked without a date: offers to add it', (tester) async {
      await _pumpReward(tester, status(day: null, month: null));
      expect(find.byKey(const ValueKey('birthday-missing')), findsOneWidget);
      expect(find.text('إضافة تاريخ الميلاد'), findsOneWidget);
    });

    testWidgets('another day: the saved date and what awaits — no discount claimed', (tester) async {
      await _pumpReward(tester, status());
      expect(find.byKey(const ValueKey('birthday-waiting')), findsOneWidget);
      expect(find.textContaining('4/12'), findsOneWidget);
      expect(find.textContaining('على طلبك اليوم'), findsNothing);
    });

    testWidgets('load failure: a localized error and retry — never a fake empty state', (tester) async {
      final api = await _pumpReward(tester, null);
      expect(find.text('تعذّر تحميل هدية عيد ميلادك — حاول مرة أخرى.'), findsOneWidget);
      expect(find.byKey(const ValueKey('birthday-available')), findsNothing);
      api.reply = status(today: true, available: true);
      await tester.tap(find.text('إعادة المحاولة'));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('birthday-available')), findsOneWidget);
    });

    testWidgets('long text at 2× on a narrow phone does not overflow', (tester) async {
      tester.view.physicalSize = const Size(320, 640) * tester.view.devicePixelRatio;
      addTearDown(tester.view.resetPhysicalSize);
      final api = _BirthdayApi(status(today: true, available: true));
      await GetIt.I.reset();
      GetIt.I.registerSingleton<BirthdayStorage>(BirthdayStorage(api: api));
      addTearDown(() => GetIt.I.reset());
      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.light,
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context).copyWith(textScaler: const TextScaler.linear(2)),
            child: Directionality(textDirection: TextDirection.rtl, child: child!),
          ),
          home: const BirthdayRewardScreen(),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    });
  });

  group('tap destination for every notification type (bell and push alike)', () {
    test('order and product ids win; then the type\'s own screen; otherwise none', () {
      for (final type in NotificationType.values) {
        final withOrder = routeForNotification(type: type, orderId: 'o1', productId: 'p1');
        expect(withOrder, isA<OrderDetailRoute>(), reason: '$type with orderId');
        final withProduct = routeForNotification(type: type, productId: 'p1');
        expect(withProduct, isA<ProductDetailRoute>(), reason: '$type with productId');
      }
      final bare = {
        for (final type in NotificationType.values) type: routeForNotification(type: type),
      };
      expect(bare[NotificationType.birthday], isA<BirthdayRewardRoute>());
      expect(bare[NotificationType.rewardClaimed], isA<GalaxyPointsRoute>());
      final rest = bare.entries
          .where((e) => e.key != NotificationType.birthday && e.key != NotificationType.rewardClaimed)
          .map((e) => e.value);
      expect(rest, everyElement(isNull));
    });

    test('a birthday push opens the reward; an unrouted one opens the bell', () {
      PageRouteInfo<Object?>? route(Map<String, Object?> data) => routeForPushData(data);
      expect(route({'type': 'birthday', 'notificationId': 'n1'}), isA<BirthdayRewardRoute>());
      expect(route({'type': 'rewardClaimed', 'notificationId': 'n2'}), isA<GalaxyPointsRoute>());
      expect(route({'type': 'promotion', 'notificationId': 'n3'}), isA<NotificationsRoute>());
      expect(route({'type': 'someFutureType', 'notificationId': 'n4'}), isA<NotificationsRoute>());
      expect(route({}), isNull);
    });
  });

  test('every request declares notification schema 2 (else the server hides new types)', () async {
    final dio = Dio();
    final client = ApiClient(dio: dio);
    final seen = <String, Object?>{};
    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) {
          seen.addAll(options.headers);
          handler.resolve(
            Response(requestOptions: options, statusCode: 200, data: {'success': true, 'data': <String, dynamic>{}}),
          );
        },
      ),
    );
    await client.get('/notifications');
    expect(seen['X-Notification-Schema'], '2');
    expect(notificationSchema, '2');
  });
}
