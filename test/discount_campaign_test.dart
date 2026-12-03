import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/core/design_system/design_system.dart';
import 'package:otaku_galaxy/core/network/api_client.dart';
import 'package:otaku_galaxy/core/utils/formatters.dart';
import 'package:otaku_galaxy/features/auth/presentation/cubit/auth_cubit.dart';
import 'package:otaku_galaxy/features/cart/data/repositories/cart_repository_impl.dart';
import 'package:otaku_galaxy/features/cart/presentation/cubit/cart_cubit.dart';
import 'package:otaku_galaxy/features/cart/presentation/cubit/cart_state.dart';
import 'package:otaku_galaxy/features/cart/presentation/screens/cart_screen.dart';
import 'package:otaku_galaxy/features/orders/domain/entities/order.dart';
import 'package:otaku_galaxy/features/products/domain/entities/product.dart';

import 'support/auth_stub.dart';

/// حملات «العروض والخصومات» (102) في التطبيق.
///
/// [CRITICAL] التطبيق لا يطرح خصماً ولا يختار حملة: `price` من الخادم بعد
/// الخصم و`previousPrice` قبله. ما يُختبر هنا أن الحقول تُقرأ كما أُرسلت، وأن
/// السلة تُبلغ الزبون حين ينتهي العرض أو يبدأ، وأن الطلب يعرض لقطته لا الحاضر.

/// خادمٌ مزيّف بشكل `GET /cart` الحقيقي — سطرٌ واحد، وحملةٌ تُشغَّل وتُطفأ.
class _CampaignCartServer implements HttpClientAdapter {
  bool campaign = true;
  bool offline = false;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    if (offline) {
      throw DioException.connectionError(
        requestOptions: options,
        reason: 'offline',
      );
    }
    final unit = campaign ? 9000 : 10000;
    final body = jsonEncode({
      'success': true,
      'data': {
        'items': [
          {
            'id': 'l1',
            'productId': 'p1',
            'productName': 'ميدالية',
            'productImage': null,
            'optionValue': null,
            'quantity': 2,
            'unitPrice': unit,
            'lineTotal': unit * 2,
            'stock': 10,
            'hasDeliveryPromo': false,
            'deliveryPromoAmount': 0,
            'pairPrice': null,
            'campaignDiscount': campaign ? 1000 : null,
            'originalUnitPrice': campaign ? 10000 : null,
            'campaignPercent': campaign ? 10 : null,
            'campaignEndsAt': campaign ? '2026-12-05T18:00:00.000Z' : null,
          },
        ],
        'adjustments': <Object>[],
      },
      'message': null,
    });
    return ResponseBody.fromString(
      body,
      200,
      headers: {
        Headers.contentTypeHeader: ['application/json'],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

(CartCubit, _CampaignCartServer) _cart() {
  final server = _CampaignCartServer();
  final dio = Dio(BaseOptions(baseUrl: 'https://test.local/api'))
    ..httpClientAdapter = server;
  return (CartCubit(CartRepositoryImpl(api: ApiClient(dio: dio))), server);
}

void main() {
  group('المنتج يقرأ الحملة كما أرسلها الخادم', () {
    test('price بعد الخصم، previousPrice قبله، والخصم والانتهاء', () {
      final product = Product.fromJson({
        'id': 'p1',
        'nameAr': 'ميدالية',
        'price': 9000,
        'previousPrice': 10000,
        'discountPercent': 10,
        'stock': 3,
        'campaign': {
          'id': 'c1',
          'amount': 1000,
          'originalPrice': 10000,
          'finalPrice': 9000,
          'percent': 10,
          'endsAt': '2026-12-05T18:00:00.000Z',
        },
      });
      expect(product.price, 9000);
      expect(product.previousPrice, 10000);
      expect(product.hasDiscount, isTrue);
      expect(product.hasCampaign, isTrue);
      expect(product.campaignDiscount, 1000);
      expect(product.campaignEndsAt, DateTime.utc(2026, 12, 5, 18));
      // يبقى بعد نسخ المنتج (المفضلة).
      expect(product.copyWith(inFavorites: true).campaignEndsAt, product.campaignEndsAt);
    });

    test('بلا حملة (ردٌّ أقدم أو منتجٌ عادي) = لا حملة، والعرض اليدوي كما هو', () {
      final manual = Product.fromJson({
        'id': 'p2',
        'nameAr': 'يدوي',
        'price': 9000,
        'previousPrice': 12000,
        'discountPercent': 25,
        'campaign': null,
      });
      expect(manual.hasCampaign, isFalse);
      expect(manual.hasDiscount, isTrue);
      expect(manual.campaignEndsAt, isNull);
    });

    test('موعد الانتهاء يُعرض بتوقيت بغداد مع الساعة', () {
      // ١٨:٠٠Z = ٢١:٠٠ بغداد؛ ٢٢:٣٠Z = ٠١:٣٠ من اليوم التالي في بغداد.
      expect(formatStoreOfferEnd(DateTime.utc(2026, 12, 5, 18)), '2026-12-05 21:00');
      expect(formatStoreOfferEnd(DateTime.utc(2026, 12, 5, 22, 30)), '2026-12-06 01:30');
      // منتصف الليل لا يُحذف: العرض منتهٍ في أوّل ذلك اليوم.
      expect(formatStoreOfferEnd(DateTime.utc(2026, 12, 4, 21)), '2026-12-05 00:00');
    });
  });

  group('السلة تتبع الحملة وتُبلغ الزبون', () {
    test('سطر الحملة يحمل الأصلي والنسبة والخصم من الخادم', () async {
      final (cart, _) = _cart();
      await cart.load();
      final item = cart.state.items.single;
      expect(item.product.price, 9000);
      expect(item.product.previousPrice, 10000);
      expect(item.product.discountPercent, 10);
      expect(item.product.campaignDiscount, 1000);
      expect(item.lineTotal, 18000);
      expect(cart.state.total, 18000);
    });

    test('[CRITICAL] انتهى العرض ⇒ السعر يعود والمجموع يُعاد ورسالة «انتهى العرض» لا «تحدّث السعر»', () async {
      final (cart, server) = _cart();
      await cart.load();
      server.campaign = false;
      final notice = await cart.sync();
      expect(notice!.offerEnded, isTrue);
      expect(notice.priceChanged, isFalse);
      expect(notice.messageKeys, ['cartSyncOfferEnded']);
      final item = cart.state.items.single;
      expect(item.product.price, 10000);
      expect(item.product.hasCampaign, isFalse);
      expect(item.product.previousPrice, isNull);
      expect(cart.state.total, 20000);
    });

    test('بدأ عرضٌ على سطرٍ في السلة ⇒ يُخفَّض وتُبلَّغ البداية', () async {
      final (cart, server) = _cart();
      server.campaign = false;
      await cart.load();
      server.campaign = true;
      final notice = await cart.sync();
      expect(notice!.offerStarted, isTrue);
      expect(notice.messageKeys, ['cartSyncOfferStarted']);
      expect(cart.state.total, 18000);
    });

    testWidgets('السطر يعرض السعر الأصلي مشطوباً أثناء الحملة ويخفيه بعدها', (tester) async {
      tester.view.physicalSize = const Size(420, 1400);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      final (cart, server) = _cart();
      final auth = stubAuthCubit();
      await auth.loadSession();
      await tester.runAsync(cart.load);
      await tester.pumpWidget(
        MultiBlocProvider(
          providers: [
            BlocProvider<AuthCubit>.value(value: auth),
            BlocProvider<CartCubit>.value(value: cart),
          ],
          child: MaterialApp(
            theme: AppTheme.light,
            home: const Directionality(
              textDirection: TextDirection.rtl,
              child: Scaffold(body: CartScreen()),
            ),
          ),
        ),
      );
      await tester.pump();
      final original = find.byKey(const Key('cart_line_original_price'));
      expect(original, findsOneWidget);
      expect(tester.widget<Text>(original).data, contains('20000'));
      expect(tester.widget<Text>(original).style?.decoration, TextDecoration.lineThrough);

      server.campaign = false;
      await tester.runAsync(cart.sync);
      await tester.pump();
      expect(find.byKey(const Key('cart_line_original_price')), findsNothing);
    });
  });

  group('غير متصل: الأسعار المعروضة غير مؤكَّدة', () {
    test('[CRITICAL] فشل التحديث يُبقي آخر أسعار الخادم ويعلّمها غير مؤكَّدة؛ النجاح يزيل العلامة', () async {
      final (cart, server) = _cart();
      await cart.load();
      expect((cart.state as CartLoaded).pricesUnverified, isFalse);

      server.offline = true;
      server.campaign = false; // انتهى العرض على الخادم، والزبون لا يعرف بعد.
      expect(await cart.sync(), isNull);
      final stale = cart.state as CartLoaded;
      expect(stale.pricesUnverified, isTrue);
      // لا سعر محلي مخترَع: آخر ما أكّده الخادم كما هو.
      expect(stale.items.single.product.price, 9000);

      server.offline = false;
      final notice = await cart.sync();
      expect(notice!.offerEnded, isTrue);
      final fresh = cart.state as CartLoaded;
      expect(fresh.pricesUnverified, isFalse);
      expect(fresh.items.single.product.price, 10000);
    });

    testWidgets('السلة تقول إن الأسعار لم تُحدَّث', (tester) async {
      tester.view.physicalSize = const Size(420, 1400);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      final (cart, server) = _cart();
      final auth = stubAuthCubit();
      await auth.loadSession();
      await tester.runAsync(cart.load);
      await tester.pumpWidget(
        MultiBlocProvider(
          providers: [
            BlocProvider<AuthCubit>.value(value: auth),
            BlocProvider<CartCubit>.value(value: cart),
          ],
          child: MaterialApp(
            theme: AppTheme.light,
            home: const Directionality(
              textDirection: TextDirection.rtl,
              child: Scaffold(body: CartScreen()),
            ),
          ),
        ),
      );
      await tester.pump();
      expect(find.byKey(const Key('cart_prices_unverified')), findsNothing);
      server.offline = true;
      await tester.runAsync(cart.sync);
      await tester.pump();
      expect(find.byKey(const Key('cart_prices_unverified')), findsOneWidget);
    });
  });

  group('الطلب يعرض لقطته', () {
    test('بندٌ بحملة: السعر المدفوع والأصلي من اللقطة؛ بندٌ بلا حملة: لا أصلي', () {
      final order = Order.fromJson({
        'id': 'o1',
        'number': '1001',
        'status': 'PENDING_ADMIN_CONFIRMATION',
        'items': [
          {
            'productId': 'p1',
            'productNameAr': 'ميدالية',
            'price': 9000,
            'quantity': 3,
            'lineTotal': 27000,
            'campaignDiscount': 1000,
            'originalPrice': 10000,
          },
          {
            'productId': 'p2',
            'productNameAr': 'دفتر',
            'price': 3000,
            'quantity': 1,
            'lineTotal': 3000,
            'campaignDiscount': null,
            'originalPrice': null,
          },
        ],
      });
      final campaignLine = order.items.first;
      expect(campaignLine.product.price, 9000);
      expect(campaignLine.product.previousPrice, 10000);
      expect(campaignLine.product.hasCampaign, isTrue);
      // لا موعد انتهاء على الطلب: انتهاء العرض بعده لا يعني هذا الطلب.
      expect(campaignLine.product.campaignEndsAt, isNull);
      expect(campaignLine.lineTotal, 27000);
      final plain = order.items.last;
      expect(plain.product.hasCampaign, isFalse);
      expect(plain.product.previousPrice, isNull);
    });
  });
}
