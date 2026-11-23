// المحتوى التجاري عربيٌّ في كل لغة واجهة، وسعر التصميم الخاص (2026-11-23).
//
// [I18N] الكردية لغة **واجهة**: الأزرار والعناوين والرسائل تُترجم، أما ما
// تديره لوحة التحكم — اسم المنتج ووصفه وأسماء تصاميمه، والبنرات، ولقطات
// الطلب والتقييم — فعربيٌّ في الواجهتين. والتطبيق لا يقرأ حقلاً كردياً من ردٍّ
// قديمٍ مخزَّن أو خادمٍ أقدم.
//
// والتصميم بسعرٍ خاص (096) يُعرض بسعره هو في صفحة المنتج، بلا سعرٍ مشطوب
// ولا عرض قطعتين؛ والطلب يرسل سعر كل سطرٍ مع تصميمه (`expectedPrices`).

import 'package:flutter/material.dart' hide Banner;
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/core/design_system/design_system.dart';
import 'package:otaku_galaxy/core/l10n/app_strings.dart';
import 'package:otaku_galaxy/core/l10n/locale_scope.dart';
import 'package:otaku_galaxy/features/auth/presentation/cubit/auth_cubit.dart';
import 'package:otaku_galaxy/features/cart/domain/entities/cart_item.dart';
import 'package:otaku_galaxy/features/favorites/presentation/cubit/favorites_cubit.dart';
import 'package:otaku_galaxy/features/orders/domain/entities/order.dart';
import 'package:otaku_galaxy/features/orders/domain/entities/order_data.dart';
import 'package:otaku_galaxy/features/product_detail/presentation/screens/product_detail_screen.dart';
import 'package:otaku_galaxy/features/products/domain/entities/banner.dart';
import 'package:otaku_galaxy/features/products/domain/entities/category.dart';
import 'package:otaku_galaxy/features/products/domain/entities/home_data.dart';
import 'package:otaku_galaxy/features/products/domain/entities/product.dart';
import 'package:otaku_galaxy/features/products/domain/entities/product_page.dart';
import 'package:otaku_galaxy/features/products/domain/entities/product_sort.dart';
import 'package:otaku_galaxy/features/products/domain/repositories/product_repository.dart';
import 'package:otaku_galaxy/features/products/domain/usecases/fetch_product_details_usecase.dart';
import 'package:otaku_galaxy/features/reviews/domain/entities/review.dart';
import 'package:otaku_galaxy/features/reviews/domain/repositories/review_repository.dart';
import 'package:otaku_galaxy/features/settings/presentation/cubit/locale_cubit.dart';

import 'support/auth_stub.dart';
import 'support/render_harness.dart';

const _nameAr = 'حقيبة ناروتو';
const _descAr = 'حقيبة مدرسية بتصميم ناروتو';

/// ردٌّ يحمل حقولاً كردية خاملة — من خادمٍ أقدم أو نسخةٍ مخزَّنة.
Map<String, dynamic> _productJson({List<Map<String, dynamic>> variants = const []}) => {
  'id': 'p1',
  'name': 'جانتای ناروتۆ',
  'description': 'وەسف',
  'nameAr': _nameAr,
  'descriptionAr': _descAr,
  'nameCkb': 'جانتای ناروتۆ',
  'descriptionCkb': 'جانتای قوتابخانە',
  'kurdishMissing': false,
  'price': 20000,
  'previousPrice': 24000,
  'discountPercent': 17,
  'pairPrice': 36000,
  'stock': 6,
  'images': <String>[],
  'variantKind': 'design',
  'variants': variants,
};

Map<String, dynamic> _design(String id, String name, {double? own}) => {
  'id': id,
  'colorName': name,
  'colorNameAr': name,
  'colorNameCkb': 'دیزاین $name',
  'imageUrl': null,
  'stock': 3,
  'isActive': true,
  'sortOrder': 0,
  'price': own ?? 20000,
  'priceOverride': own,
};

class _Products implements ProductRepository {
  _Products(this.detail);

  final Product detail;

  @override
  Future<Product> fetchProductDetails(String id) async => detail;
  @override
  Future<ProductPage> searchProducts(String query, {int page = 1, int limit = 20, ProductSort? sort}) async =>
      const ProductPage(items: [], hasMore: false);
  @override
  Future<List<Category>> fetchCategories() async => const [];
  @override
  Future<List<Product>> fetchCategoryProducts(String categoryId, {ProductSort? sort}) async => const [];
  @override
  Future<HomeData> fetchHome() async => const HomeData();
  @override
  Future<ProductPage> fetchProducts({int page = 1, int limit = 20, String? categoryId, String? subcategoryId}) async =>
      const ProductPage(items: [], hasMore: false);
}

class _NoReviews implements ReviewRepository {
  @override
  Future<List<Review>> fetchMyReviews() async => const [];
  @override
  Future<Review?> findReview({required String orderId, required String productId}) async => null;
  @override
  Future<List<Review>> fetchApprovedReviewsForProduct(String productId) async => const [];
  @override
  Future<List<Review>> fetchApprovedPhotoReviews({String? categoryId}) async => const [];
  @override
  Future<Review> submitReview({
    required String orderId,
    required String productId,
    required String productName,
    required int rating,
    required String comment,
    List<String> photoUrls = const [],
  }) async => throw UnimplementedError();
  @override
  Future<Review> resubmitReview(
    String reviewId, {
    required int rating,
    required String comment,
    List<String> photoUrls = const [],
  }) async => throw UnimplementedError();
}

Future<void> _pumpDetail(WidgetTester tester, AppLanguage language, Product product) async {
  tester.view.physicalSize = const Size(412, 915);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  final auth = stubAuthCubit(gender: 'male');
  await tester.pumpWidget(
    MultiRepositoryProvider(
      providers: [
        RepositoryProvider<FetchProductDetailsUsecase>.value(
          value: FetchProductDetailsUsecase(_Products(product)),
        ),
        RepositoryProvider<ReviewRepository>.value(value: _NoReviews()),
      ],
      child: MultiBlocProvider(
        providers: [
          BlocProvider<FavoritesCubit>(create: (_) => FavoritesCubit()),
          BlocProvider<AuthCubit>.value(value: auth),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          locale: const Locale('ar'),
          supportedLocales: const [Locale('ar')],
          localizationsDelegates: const [
            GlobalMaterialLocalizations.delegate,
            GlobalWidgetsLocalizations.delegate,
            GlobalCupertinoLocalizations.delegate,
          ],
          builder: (context, child) =>
              LocaleScope(language: language, child: child ?? const SizedBox.shrink()),
          home: ProductDetailScreen(productId: product.id),
        ),
      ),
    ),
  );
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 50));
}

String _price(num amount) => AppStrings.arabic('priceIqd').replaceAll('{amount}', amount.toStringAsFixed(0));

void main() {
  setUpAll(loadProjectFonts);

  group('[I18N] القراءة — لا حقل كردي يصل الشاشة', () {
    test('المنتج: الاسم والوصف العربيان، والكردية في الردّ لا تُقرأ', () {
      final product = Product.fromJson(_productJson(variants: [_design('d1', '1')]));
      expect(product.nameAr, _nameAr);
      expect(product.descriptionAr, _descAr);
      expect(product.activeVariants.single.name, '1');
    });

    test('ردٌّ أقدم بنصٍّ واحد يُقرأ اسماً — لا انهيار', () {
      final old = Product.fromJson({'id': 'x', 'name': 'اسم', 'description': 'وصف', 'price': 1});
      expect(old.nameAr, 'اسم');
      expect(old.descriptionAr, 'وصف');
    });

    test('لقطة الطلب والتقييم: الاسم العربي، ولقطة الكردية القديمة لا تُعرض', () {
      final order = Order.fromJson({
        'id': 'o1',
        'status': 'COMPLETED',
        'items': [
          {'productId': 'p1', 'productNameAr': _nameAr, 'productNameCkb': 'جانتا', 'price': 1000, 'quantity': 1, 'lineTotal': 1000},
        ],
      });
      expect(order.items.single.product.nameAr, _nameAr);
      final review = Review.fromJson({
        'id': 'r1',
        'productId': 'p1',
        'productName': _nameAr,
        'productNameAr': _nameAr,
        'productNameCkb': 'جانتا',
        'orderId': 'o1',
        'rating': 5,
        'comment': '',
        'status': 'approved',
        'customerName': 'زبون',
        'createdAt': '2026-11-23T10:00:00Z',
      });
      expect(review.productName, _nameAr);
      expect(review.toJson().keys.where((key) => key.toLowerCase().contains('ckb')), isEmpty);
    });

    test('البنر: العربي وحده، والفراغ لا نصّ — والكردي وحده لا يُعرض', () {
      final both = Banner.fromJson({'id': 'b1', 'titleAr': 'عرض', 'subtitleAr': ' ', 'titleCkb': 'ئۆفەر'});
      expect(both.title, 'عرض');
      expect(both.subtitle, isNull);
      final onlyCkb = Banner.fromJson({'id': 'b2', 'titleAr': null, 'title': 'ئۆفەر', 'titleCkb': 'ئۆفەر'});
      expect(onlyCkb.title, isNull, reason: 'المفتاح الصريح حاضرٌ null — القديم لا يُقرأ');
    });
  });

  group('[I18N] تفاصيل المنتج — الواجهة كردية والمحتوى عربي', () {
    testWidgets('الكردية: الاسم والوصف عربيان، والعنوان «الوصف» كردي، ولا إعلان نقص', (tester) async {
      await _pumpDetail(tester, AppLanguage.kurdish, Product.fromJson(_productJson()));
      expect(find.text(_nameAr), findsWidgets);
      expect(find.text(_descAr), findsOneWidget);
      expect(find.text(AppStrings.kurdish('description')), findsOneWidget);
      expect(find.text('جانتای ناروتۆ'), findsNothing);
      expect(find.text(AppStrings.kurdish('productKurdishMissingNote')), findsNothing);
    });

    testWidgets('العربية: المحتوى نفسه', (tester) async {
      await _pumpDetail(tester, AppLanguage.arabic, Product.fromJson(_productJson()));
      expect(find.text(_nameAr), findsWidgets);
      expect(find.text(_descAr), findsOneWidget);
    });
  });

  group('سعر التصميم الخاص (096) في صفحة المنتج', () {
    final product = Product.fromJson(
      _productJson(variants: [_design('d1', '1'), _design('d2', '2', own: 25000)]),
    );

    Text priceText(WidgetTester tester) => tester.widget<Text>(find.byKey(const Key('product_price')));

    testWidgets('قبل الاختيار: سعر المنتج والمشطوب وعرض القطعتين', (tester) async {
      await _pumpDetail(tester, AppLanguage.arabic, product);
      expect(priceText(tester).data, _price(20000));
      expect(find.text('24000'), findsOneWidget);
      expect(find.byKey(const Key('product_pair_offer')), findsOneWidget);
    });

    testWidgets('[CRITICAL] تصميمٌ بسعرٍ خاص: سعره هو، بلا مشطوب ولا عرض قطعتين', (tester) async {
      await _pumpDetail(tester, AppLanguage.arabic, product);
      await tester.ensureVisible(find.byKey(const Key('color_option_d2')));
      await tester.tap(find.byKey(const Key('color_option_d2')));
      await tester.pump();
      expect(priceText(tester).data, _price(25000));
      expect(find.text('24000'), findsNothing);
      expect(find.byKey(const Key('product_pair_offer')), findsNothing);
    });

    testWidgets('تصميمٌ وارث: سعر المنتج وعرضه كما هما', (tester) async {
      await _pumpDetail(tester, AppLanguage.arabic, product);
      await tester.ensureVisible(find.byKey(const Key('color_option_d1')));
      await tester.tap(find.byKey(const Key('color_option_d1')));
      await tester.pump();
      expect(priceText(tester).data, _price(20000));
      expect(find.byKey(const Key('product_pair_offer')), findsOneWidget);
    });
  });

  group('expectedPrices — سعر كل سطرٍ مع تصميمه', () {
    test('[CRITICAL] كل سطرٍ يرسل `variantId` وسعره كما وصل من الخادم', () {
      CartItem line(String id, double price, {String? variant, double? pair}) => CartItem(
        product: Product(id: 'p1', nameAr: _nameAr, price: price, images: const [], stock: 3, pairPrice: pair),
        lineId: id,
        color: variant == null ? null : LineColor(variantId: variant, name: variant),
      );
      final data = OrderData(
        governorateId: 'g1',
        province: 'بغداد',
        deliveryCost: 0,
        fullAddress: 'الكرادة',
        phone: '07700000000',
        items: [line('l1', 20000, variant: 'd1', pair: 36000), line('l2', 25000, variant: 'd2'), line('l3', 5000)],
      );
      final sent = data.toJson()['expectedPrices'] as List;
      expect(sent, [
        {'productId': 'p1', 'variantId': 'd1', 'unitPrice': 20000.0, 'pairPrice': 36000.0},
        {'productId': 'p1', 'variantId': 'd2', 'unitPrice': 25000.0, 'pairPrice': null},
        {'productId': 'p1', 'variantId': null, 'unitPrice': 5000.0, 'pairPrice': null},
      ]);
    });
  });
}
