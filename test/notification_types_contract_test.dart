// أنواع الإشعارات: كل نوعٍ يكتبه الخادم يقرؤه التطبيق، والمجهول لا يُسقط القائمة.
//
// الحادثة (2026-12-04): الخادم يكتب `restockScheduled` منذ الهجرة ٠٤٤ والتطبيق
// لم يعرفه قط؛ `values.byName` رمى فظهرت شاشة الإشعارات خطأً بنصّ الاستثناء
// الخام. CD-7 في الخادم يطابق القاعدة == الخادم == اللوحة ولم يشمل فلاتر.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/core/design_system/design_system.dart';
import 'package:otaku_galaxy/core/network/api_client.dart';
import 'package:otaku_galaxy/features/notifications/data/repositories/api_notification_repository.dart';
import 'package:otaku_galaxy/features/notifications/domain/entities/app_notification.dart';
import 'package:otaku_galaxy/features/notifications/presentation/cubit/notifications_cubit.dart';
import 'package:otaku_galaxy/features/notifications/presentation/screens/notifications_screen.dart';

/// `NOTIFICATION_TYPES` كما في مصدر الخادم — المرجع الواحد للأنواع.
List<String> backendNotificationTypes() {
  final source = File('backend/src/types/index.ts').readAsStringSync();
  final block = RegExp(
    r'export const NOTIFICATION_TYPES = \[([^\]]*)\]',
  ).firstMatch(source);
  expect(block, isNotNull, reason: 'NOTIFICATION_TYPES not found in backend');
  return RegExp(
    r"'([A-Za-z]+)'",
  ).allMatches(block!.group(1)!).map((m) => m.group(1)!).toList();
}

Map<String, dynamic> row(String id, Object? type) => {
  'id': id,
  'type': type,
  'title': 'عنوان $id',
  'body': 'نص $id',
  'createdAt': DateTime.now().toIso8601String(),
  'read': false,
};

class _ListApi extends ApiClient {
  _ListApi(this.items);
  final List<Object?> items;

  @override
  Future<dynamic> get(
    String path, {
    Map<String, dynamic>? query,
    Map<String, String>? headers,
  }) async => <String, dynamic>{'items': items, 'unread': items.length};
}

void main() {
  group('contract with backend NOTIFICATION_TYPES', () {
    test('every backend type parses to its own value, never unknown', () {
      final types = backendNotificationTypes();
      expect(types, contains('restockScheduled'));
      for (final type in types) {
        final parsed = AppNotification.fromJson(row('x', type)).type;
        expect(parsed, isNot(NotificationType.unknown), reason: type);
        expect(parsed.name, type);
      }
    });

    test('the app knows no type the backend cannot send (besides unknown)', () {
      final backend = backendNotificationTypes().toSet();
      final app = NotificationType.values
          .where((t) => t != NotificationType.unknown)
          .map((t) => t.name)
          .toSet();
      expect(app, backend);
    });
  });

  group('tolerant parsing', () {
    test('an unknown or missing type reads as unknown instead of throwing', () {
      expect(
        AppNotification.fromJson(row('a', 'someFutureType')).type,
        NotificationType.unknown,
      );
      expect(
        AppNotification.fromJson(row('b', null)).type,
        NotificationType.unknown,
      );
      // الاسم الداخلي لا يُقبل من الخادم على أنه نوعٌ معروف.
      expect(
        NotificationType.fromWire('unknown'),
        NotificationType.unknown,
      );
    });

    test('one unreadable row is skipped; the rest of the list survives', () async {
      final repo = ApiNotificationRepository(
        api: _ListApi([
          row('1', 'orderAccepted'),
          row('2', 'restockScheduled'),
          {'id': '3', 'type': 'promotion'}, // بلا عنوان ولا تاريخ — تالف
          'not a map',
          row('5', 'someFutureType'),
        ]),
      );
      final items = (await repo.fetchPage()).items;
      expect(items.map((n) => n.id), ['1', '2', '5']);
      expect(items[1].type, NotificationType.restockScheduled);
      expect(items[2].type, NotificationType.unknown);
    });
  });

  testWidgets(
    'the bell screen renders a restockScheduled notification (screenshot case)',
    (tester) async {
      final cubit = NotificationsCubit(
        ApiNotificationRepository(
          api: _ListApi([
            row('1', 'restockScheduled'),
            row('2', 'orderAccepted'),
            row('3', 'someFutureType'),
          ]),
        ),
      );
      addTearDown(cubit.close);

      await tester.pumpWidget(
        BlocProvider<NotificationsCubit>.value(
          value: cubit,
          child: MaterialApp(
            theme: AppTheme.light,
            locale: const Locale('ar'),
            home: const Directionality(
              textDirection: TextDirection.rtl,
              child: NotificationsScreen(),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(cubit.state.error, isNull);
      expect(find.text('عنوان 1'), findsOneWidget);
      expect(find.text('عنوان 2'), findsOneWidget);
      expect(find.text('عنوان 3'), findsOneWidget);
      expect(find.byIcon(Icons.event_available_outlined), findsOneWidget);
      expect(find.byIcon(Icons.notifications_none_rounded), findsOneWidget);
      expect(find.textContaining('No enum value'), findsNothing);
      expect(cubit.state.unreadCount, 3);
    },
  );
}
