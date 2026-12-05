// مركز الإشعارات (STEP 95): شارة الخادم، الصفحات، التعليم الفوري، وحالات الشاشة.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/core/design_system/design_system.dart';
import 'package:otaku_galaxy/core/errors/app_exception.dart';
import 'package:otaku_galaxy/features/notifications/domain/entities/app_notification.dart';
import 'package:otaku_galaxy/features/notifications/domain/repositories/notification_repository.dart';
import 'package:otaku_galaxy/features/notifications/presentation/cubit/notifications_cubit.dart';
import 'package:otaku_galaxy/features/notifications/presentation/screens/notifications_screen.dart';

AppNotification n(String id, {bool read = false, String? title, String? body}) =>
    AppNotification(
      id: id,
      type: NotificationType.orderAccepted,
      title: title ?? 'عنوان $id',
      body: body ?? 'نص $id',
      createdAt: DateTime.now(),
      read: read,
    );

/// خادمٌ مزيّف: صفحاتٌ بمؤشّر، وعددُ غير مقروءٍ مستقلّ عن المحمَّل.
class FakeRepo implements NotificationRepository {
  FakeRepo(this.all, {int? unread}) : unread = unread ?? all.where((x) => !x.read).length;

  final List<AppNotification> all;
  int unread;
  Object? failNext;
  Object? failAlways;
  Completer<void>? gate;
  final List<String?> requested = [];
  final List<String> marked = [];
  int markAllCalls = 0;

  @override
  Future<NotificationPage> fetchPage({String? before, int limit = 3}) async {
    requested.add(before);
    if (gate != null) await gate!.future;
    final error = failNext ?? failAlways;
    failNext = null;
    if (error != null) throw error;
    final start = before == null ? 0 : all.indexWhere((x) => x.id == before) + 1;
    final page = all.skip(start).take(limit).toList();
    final more = start + limit < all.length;
    return NotificationPage(
      items: page,
      unread: unread,
      nextCursor: more ? page.last.id : null,
    );
  }

  @override
  Future<void> markAllRead() async {
    markAllCalls++;
    unread = 0;
  }

  @override
  Future<int?> markRead(String id) async {
    marked.add(id);
    unread = unread > 0 ? unread - 1 : 0;
    return unread;
  }
}

Future<NotificationsCubit> pumpScreen(
  WidgetTester tester,
  NotificationRepository repo, {
  Size size = const Size(390, 844),
  double textScale = 1.0,
}) async {
  tester.view.physicalSize = size * tester.view.devicePixelRatio;
  addTearDown(tester.view.resetPhysicalSize);
  final cubit = NotificationsCubit(repo);
  addTearDown(cubit.close);
  await tester.pumpWidget(
    BlocProvider<NotificationsCubit>.value(
      value: cubit,
      child: MaterialApp(
        theme: AppTheme.light,
        locale: const Locale('ar'),
        builder: (context, child) => Directionality(
          textDirection: TextDirection.rtl,
          child: MediaQuery(
            data: MediaQuery.of(context).copyWith(
              textScaler: TextScaler.linear(textScale),
            ),
            child: child!,
          ),
        ),
        home: const NotificationsScreen(),
      ),
    ),
  );
  return cubit;
}

void main() {
  group('NotificationsCubit', () {
    test('the badge is the server count, including pages not loaded yet', () async {
      final repo = FakeRepo([for (var i = 0; i < 10; i++) n('$i')], unread: 42);
      final cubit = NotificationsCubit(repo);
      addTearDown(cubit.close);
      await cubit.load();
      expect(cubit.state.items, hasLength(3));
      expect(cubit.state.unreadCount, 42);
    });

    test('a failed refresh keeps the last known badge instead of dropping to 0', () async {
      final repo = FakeRepo([n('a'), n('b')], unread: 2);
      final cubit = NotificationsCubit(repo);
      addTearDown(cubit.close);
      await cubit.load();
      repo.failNext = const AppException('boom');
      await cubit.load();
      expect(cubit.state.error, isNotNull);
      expect(cubit.state.items, hasLength(2));
      expect(cubit.state.unreadCount, 2);
    });

    test('loadMore walks every page once and stops at the end', () async {
      final repo = FakeRepo([for (var i = 0; i < 8; i++) n('$i')]);
      final cubit = NotificationsCubit(repo);
      addTearDown(cubit.close);
      await cubit.load();
      while (cubit.state.hasMore) {
        await cubit.loadMore();
      }
      expect(cubit.state.items.map((x) => x.id), [for (var i = 0; i < 8; i++) '$i']);
      await cubit.loadMore(); // لا مزيد ⇒ لا طلب
      expect(repo.requested, [null, '2', '5']);
    });

    test('a failed next page keeps what is loaded and can be retried', () async {
      final repo = FakeRepo([for (var i = 0; i < 5; i++) n('$i')]);
      final cubit = NotificationsCubit(repo);
      addTearDown(cubit.close);
      await cubit.load();
      repo.failNext = const AppException('x', messageKey: 'errConnection');
      await cubit.loadMore();
      expect(cubit.state.items, hasLength(3));
      expect(cubit.state.loadMoreError, isNotNull);
      expect(cubit.state.hasMore, isTrue);
      await cubit.loadMore();
      expect(cubit.state.items, hasLength(5));
      expect(cubit.state.loadMoreError, isNull);
    });

    test('markRead is immediate, keeps the loaded pages and takes the server count', () async {
      final repo = FakeRepo([for (var i = 0; i < 5; i++) n('$i')], unread: 9);
      final cubit = NotificationsCubit(repo);
      addTearDown(cubit.close);
      await cubit.load();
      await cubit.loadMore();
      await cubit.markRead('4');
      expect(cubit.state.items, hasLength(5), reason: 'no reset to page one');
      expect(cubit.state.items.firstWhere((x) => x.id == '4').read, isTrue);
      expect(cubit.state.unreadCount, 8);
      expect(repo.marked, ['4']);
      expect(repo.requested, [null, '2'], reason: 'no reload after marking');
    });

    test('markAllRead clears the badge at once', () async {
      final repo = FakeRepo([n('a'), n('b')], unread: 30);
      final cubit = NotificationsCubit(repo);
      addTearDown(cubit.close);
      await cubit.load();
      await cubit.markAllRead();
      expect(cubit.state.unreadCount, 0);
      expect(cubit.state.items.every((x) => x.read), isTrue);
      expect(repo.markAllCalls, 1);
    });

    test('a late reply for the previous account never lands after clear()', () async {
      final repo = FakeRepo([n('old')])..gate = Completer<void>();
      final cubit = NotificationsCubit(repo);
      addTearDown(cubit.close);
      final pending = cubit.load();
      cubit.clear();
      repo.gate!.complete();
      await pending;
      expect(cubit.state.items, isEmpty);
      expect(cubit.state.unreadCount, 0);
    });
  });

  group('NotificationsScreen states', () {
    testWidgets('error: localized message, never the raw exception text', (tester) async {
      final repo = FakeRepo([])
        ..failAlways = ArgumentError('No enum value with that name: "restockScheduled"');
      await pumpScreen(tester, repo);
      await tester.pumpAndSettle();
      expect(find.text('تعذّر تحميل الإشعارات — حاول مرة أخرى.'), findsOneWidget);
      expect(find.textContaining('No enum value'), findsNothing);
      expect(find.textContaining('restockScheduled'), findsNothing);
    });

    testWidgets('error: offline gets the connection message', (tester) async {
      final repo = FakeRepo([])
        ..failAlways = const AppException('SocketException', messageKey: 'errConnection');
      await pumpScreen(tester, repo);
      await tester.pumpAndSettle();
      expect(find.text('لا يوجد اتصال بالإنترنت'), findsOneWidget);
      expect(find.text('تحقّق من اتصالك وحاول مرة أخرى.'), findsOneWidget);
      expect(find.textContaining('SocketException'), findsNothing);
    });

    testWidgets('retry after an error loads the list', (tester) async {
      final repo = FakeRepo([n('a')])..failNext = const AppException('x');
      await pumpScreen(tester, repo);
      await tester.pumpAndSettle();
      await tester.tap(find.text('إعادة المحاولة'));
      await tester.pumpAndSettle();
      expect(find.text('عنوان a'), findsOneWidget);
    });

    testWidgets('loading shows the skeleton, then the list', (tester) async {
      final repo = FakeRepo([n('a')])..gate = Completer<void>();
      await pumpScreen(tester, repo);
      await tester.pump();
      expect(find.byType(OtakuListSkeleton), findsOneWidget);
      repo.gate!.complete();
      await tester.pumpAndSettle();
      expect(find.byType(OtakuListSkeleton), findsNothing);
      expect(find.text('عنوان a'), findsOneWidget);
    });

    testWidgets('empty state', (tester) async {
      await pumpScreen(tester, FakeRepo([]));
      await tester.pumpAndSettle();
      expect(find.text('لا توجد إشعارات'), findsOneWidget);
    });

    testWidgets('scrolling to the end loads the next pages (beyond the first page)', (tester) async {
      final repo = FakeRepo([for (var i = 0; i < 9; i++) n('$i')]);
      final cubit = await pumpScreen(tester, repo);
      await tester.pumpAndSettle();
      for (var i = 0; i < 6 && cubit.state.hasMore; i++) {
        await tester.drag(find.byType(ListView), const Offset(0, -600));
        await tester.pumpAndSettle();
      }
      expect(cubit.state.items, hasLength(9));
      expect(cubit.state.hasMore, isFalse);
    });

    testWidgets('a failed refresh over a shown list keeps it and says why (snackbar)', (tester) async {
      final repo = FakeRepo([n('a')]);
      final cubit = await pumpScreen(tester, repo);
      await tester.pumpAndSettle();
      repo.failNext = const AppException('x', messageKey: 'errTimeout');
      await cubit.load();
      await tester.pump();
      expect(find.text('عنوان a'), findsOneWidget);
      expect(find.byType(SnackBar), findsOneWidget);
      expect(find.text('تحقّق من اتصالك وحاول مرة أخرى.'), findsOneWidget);
    });

    testWidgets('long Arabic content wraps without overflow on a narrow phone at 2× text', (tester) async {
      final long = List.filled(18, 'تم شحن طلبك رقم ١٢٣٤٥ وسيصلك خلال يومين إلى بغداد —').join(' ');
      final repo = FakeRepo([
        n('a', title: 'عنوانٌ طويل جداً ${'كلمة ' * 20}', body: long),
        n('b', read: true),
      ]);
      await pumpScreen(tester, repo, size: const Size(320, 640), textScale: 2.0);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(find.textContaining('تم شحن طلبك'), findsOneWidget);
    });

    testWidgets('tapping a row marks it read without reloading', (tester) async {
      final repo = FakeRepo([n('a')], unread: 1);
      final cubit = await pumpScreen(tester, repo);
      await tester.pumpAndSettle();
      await tester.tap(find.text('عنوان a'));
      await tester.pumpAndSettle();
      expect(repo.marked, ['a']);
      expect(cubit.state.unreadCount, 0);
      expect(repo.requested, [null]);
    });
  });
}
