// «قريباً» مجدول البيع (100، STEP 90) في التطبيق — 2026-11-23.
//
// [CRITICAL] الخادم يُعيد المنتج الظاهر الذي لم يُفتح بيعه **بلا سعر**
// (`price: null`) ومعه `availableForSaleAt`. التطبيق لا يشتري ما لا سعر له
// (الحارس القائم منذ 084)، ويقول موعد فتح البيع بدل «السعر لم يُعلن» — بيوم
// بغداد ورقمياً كموعد التوفر. لا يُقارَن الموعد بساعة الجهاز.

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get_it/get_it.dart';
import 'package:otaku_galaxy/core/design_system/design_system.dart';
import 'package:otaku_galaxy/core/l10n/app_strings.dart';
import 'package:otaku_galaxy/core/utils/formatters.dart';
import 'package:otaku_galaxy/features/product_detail/presentation/screens/product_detail_screen.dart';
import 'package:otaku_galaxy/features/products/domain/entities/product.dart';
import 'package:otaku_galaxy/features/restock/data/restock_repository.dart';
import 'package:otaku_galaxy/features/restock/presentation/restock_notify_button.dart';
import 'package:otaku_galaxy/features/settings/presentation/cubit/locale_cubit.dart';

import 'support/auth_stub.dart';
import 'support/render_harness.dart';
import 'support/screen_fixtures.dart';

Map<String, dynamic> _json({Object? price, String? availableForSaleAt, int stock = 4}) => {
  'id': 'p1',
  'nameAr': 'مجسم',
  'descriptionAr': 'وصف',
  'images': <String>[],
  'price': price,
  'stock': stock,
  'availableForSaleAt': availableForSaleAt,
};

Future<void> _pump(WidgetTester tester, Widget child, {double width = 180}) async {
  await tester.pumpWidget(
    MaterialApp(
      theme: AppTheme.light,
      home: Directionality(
        textDirection: TextDirection.rtl,
        child: Scaffold(body: Center(child: SizedBox(width: width, child: child))),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  // ٠٦:٠٠Z = ٠٩:٠٠ ببغداد — اليوم والساعة.
  final saleLabel = AppStrings.arabic.p('saleStartsOn', {'date': '2099-02-23 09:00'});

  group('التحليل والحالة', () {
    test('[CRITICAL] «قريباً»: لا سعر، لا شراء، والموعد محفوظ', () {
      final p = Product.fromJson(_json(availableForSaleAt: '2099-02-23T06:00:00.000Z'));
      expect(p.priceAnnounced, isFalse);
      expect(p.saleStartsAt!.toUtc(), DateTime.utc(2099, 2, 23, 6));
      expect(p.availability, ProductAvailability.priceComingSoon);
      expect(p.availability.canAddToCart, isFalse);
      expect(p.availability.showsRestockAction, isFalse);
    });

    test('منتجٌ يُباع (الخادم يرسل الموعد null) — كما كان تماماً', () {
      final p = Product.fromJson(_json(price: 25000, availableForSaleAt: null));
      expect(p.saleStartsAt, isNull);
      expect(p.priceAnnounced, isTrue);
      expect(p.availability, ProductAvailability.available);
    });

    test('ردٌّ أقدم بلا المفتاح، أو نصٌّ معطوب ← بلا موعد، لا انهيار', () {
      final legacy = _json(price: 25000)..remove('availableForSaleAt');
      expect(Product.fromJson(legacy).saleStartsAt, isNull);
      expect(Product.fromJson(_json(availableForSaleAt: 'غدًا')).saleStartsAt, isNull);
    });
  });

  group('العرض', () {
    testWidgets('[CRITICAL] البطاقة: «يُطرح للبيع ٢٠٩٩-٠٢-٢٣ ٠٩:٠٠» مكان السعر، بلا «٠ د.ع» ولا نفاد', (tester) async {
      final p = Product.fromJson(_json(availableForSaleAt: '2099-02-23T06:00:00.000Z', stock: 0));
      await _pump(tester, AnimeProductCard(product: p, onTap: () {}));
      expect(find.text(saleLabel), findsOneWidget);
      expect(find.textContaining('د.ع'), findsNothing);
      expect(find.text(AppStrings.arabic('outOfStock')), findsNothing);
      expect(find.text(AppStrings.arabic('priceNotAnnounced')), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('الصفّ (٣٢٠ — أضيق هاتف): الموعد بلا فيضان', (tester) async {
      tester.view.physicalSize = const Size(320, 640);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final p = Product.fromJson(_json(availableForSaleAt: '2099-02-23T06:00:00.000Z'));
      await _pump(tester, AnimeProductRow(product: p), width: 320);
      expect(find.text(saleLabel), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    test('يوم بغداد وساعتها لا الجهاز: 21:30Z = 00:30 من اليوم التالي، ومنتصف الليل يومٌ وحده', () {
      expect(formatStoreIsoDateTime(DateTime.utc(2099, 2, 22, 21, 30)), '2099-02-23 00:30');
      expect(formatStoreIsoDateTime(DateTime.utc(2099, 2, 22, 21)), '2099-02-23');
      expect(formatStoreIsoDateTime(DateTime.utc(2099, 2, 23, 6).toLocal()), '2099-02-23 09:00');
    });
  });

  group('صفحة المنتج', () {
    setUpAll(loadProjectFonts);
    for (final language in AppLanguage.values) {
      testWidgets('[CRITICAL] ${language.code}: الموعد مكان السعر و«أعلمني» مكان الإضافة، ولا سعر ولا حالة مخزون', (tester) async {
        useGeoView(tester, kGeoViews.first);
        await pumpFixtureApp(
          tester,
          home: const ProductDetailScreen(productId: fixtureScheduledSaleId),
          language: language,
          textScale: 1.0,
        );
        await settleFixture(tester);
        final label = AppStrings.of(language).p('saleStartsOn', {'date': '2099-02-23 09:00'});
        expect(find.text(label), findsOneWidget, reason: 'الموعد مكان السعر');
        // الإجراء «أعلمني عند توفره» (المسار القائم) لا زرٌّ معطَّل ولا إضافة.
        expect(find.byKey(const Key('product_notify_on_sale')), findsOneWidget);
        expect(find.byKey(const Key('product_not_on_sale')), findsNothing);
        expect(find.byKey(const Key('product_add_to_cart')), findsNothing);
        expect(find.textContaining('د.ع'), findsNothing);
        expect(find.text(AppStrings.of(language)('available')), findsNothing);
        expect(tester.takeException(), isNull);
      });
    }

    testWidgets('D5: المجدول مع restockAt مستقبلي يعرض زرّ «أعلمني» لا «ذكرني»', (tester) async {
      useGeoView(tester, kGeoViews.first);
      final scheduledWithRestock = Product(
        id: 'p-scheduled-restock',
        nameAr: 'مجسم مجدول',
        descriptionAr: 'وصف',
        price: 0,
        priceAnnounced: false,
        images: const [],
        stock: 4,
        categoryId: 'c1',
        saleStartsAt: DateTime.utc(2099, 2, 23, 6),
        restockAt: DateTime.utc(2099, 3, 1, 21),
      );
      await pumpFixtureApp(
        tester,
        home: ProductDetailScreen(
          productId: scheduledWithRestock.id,
          initialProduct: scheduledWithRestock,
        ),
        language: AppLanguage.arabic,
        textScale: 1.0,
      );
      await settleFixture(tester);
      expect(find.byKey(const Key('product_notify_on_sale')), findsOneWidget);
      expect(find.byKey(const Key('product_remind_me')), findsNothing);
      expect(tester.takeException(), isNull);
    });
  });
  // «أعلمني» على «قريباً» (100) — المسار القائم نفسه (`/restock-subscriptions`).
  group('أعلمني عند فتح البيع', () {
    tearDown(() => GetIt.I.reset());

    Future<_Restock> pumpNotify(WidgetTester tester, {RestockWaiting? waiting, RestockSubscription? result, Object? error}) async {
      final repo = _Restock(waiting: waiting, result: result, error: error);
      await GetIt.I.reset();
      GetIt.I.registerSingleton<RestockRepository>(repo);
      final auth = stubAuthCubit(gender: 'male');
      await auth.loadSession();
      await tester.pumpWidget(
        BlocProvider.value(
          value: auth,
          child: MaterialApp(
            theme: AppTheme.light,
            home: const Directionality(
              textDirection: TextDirection.rtl,
              child: Scaffold(body: RestockNotifyButton(productId: 'p1', ignoreRestockDate: true)),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      return repo;
    }

    testWidgets('[CRITICAL] اشتراكٌ واحد مهما تكرّر الضغط، ثم «بانتظار التوفر»', (tester) async {
      final repo = await pumpNotify(tester);
      repo.gate = Completer<void>();
      await tester.tap(find.text('أعلمني عند توفر المنتج'));
      await tester.pump();
      expect(find.text('...'), findsOneWidget, reason: 'حالة التحميل');
      await tester.tap(find.text('...'));
      await tester.pump();
      repo.gate!.complete();
      await tester.pumpAndSettle();
      expect(repo.subscribeCalls, 1);
      expect(find.text('بانتظار التوفر — إلغاء التنبيه'), findsOneWidget);
      expect(find.text('سنُعلمك فور توفّره 🔔'), findsOneWidget);
    });

    testWidgets('مشتركٌ سلفاً: «أنت على قائمة الانتظار مسبقاً»', (tester) async {
      final repo = await pumpNotify(
        tester,
        result: const RestockSubscription(subscribed: true, alreadySubscribed: true),
      );
      await tester.tap(find.text('أعلمني عند توفر المنتج'));
      await tester.pumpAndSettle();
      expect(repo.subscribeCalls, 1);
      expect(find.text('أنت على قائمة الانتظار مسبقاً'), findsOneWidget);
    });

    testWidgets('فشل الطلب: رسالة خطأ والحالة لا تتغيّر', (tester) async {
      await pumpNotify(tester, error: Exception('offline'));
      await tester.tap(find.text('أعلمني عند توفر المنتج'));
      await tester.pumpAndSettle();
      expect(find.text('أعلمني عند توفر المنتج'), findsOneWidget);
      expect(find.text('بانتظار التوفر — إلغاء التنبيه'), findsNothing);
    });

    testWidgets('[CRITICAL] «موعد التوفر المتوقَّع» لا يحلّ محلّ موعد البيع: الإلغاء متاح', (tester) async {
      final repo = await pumpNotify(
        tester,
        waiting: RestockWaiting(productId: 'p1', restockAt: DateTime(2099, 3, 1)),
      );
      expect(find.textContaining('بانتظار توفيره'), findsNothing);
      await tester.tap(find.text('بانتظار التوفر — إلغاء التنبيه'));
      await tester.pumpAndSettle();
      expect(repo.unsubscribeCalls, 1);
      expect(find.text('أعلمني عند توفر المنتج'), findsOneWidget);
    });
  });
}

class _Restock implements RestockRepository {
  _Restock({this.waiting, this.result, this.error});

  RestockWaiting? waiting;
  final RestockSubscription? result;
  final Object? error;
  Completer<void>? gate;
  int subscribeCalls = 0;
  int unsubscribeCalls = 0;

  @override
  Future<List<RestockWaiting>> mine() async => waiting == null ? const [] : [waiting!];

  @override
  Future<RestockSubscription> subscribe(String productId) async {
    subscribeCalls++;
    if (gate != null) await gate!.future;
    if (error != null) throw error!;
    return result ?? const RestockSubscription(subscribed: true, alreadySubscribed: false);
  }

  @override
  Future<void> unsubscribe(String productId) async {
    unsubscribeCalls++;
    waiting = null;
  }
}
