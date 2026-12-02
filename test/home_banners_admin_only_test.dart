// البنرات في الرئيسية هي ما أنشأه المسؤول وحده — لا احتياط ولا بنر خصومات.
//
// [CRITICAL REGRESSION GUARD] (المالك، 2026-12-02) شكويان من مصدرٍ واحد:
// ١) «حذفتُ كل البنرات وما زال بنرٌ يظهر».
// ٢) «خصمٌ ٩٪ على منتجٍ أظهر بنراً يعلن عنه».
// الخادم بريء (`banner-independence-and-art.test.ts`): يحذف البنر فعلاً ولا
// يركّب بنراً من الأسعار. المصدر كان `HomeScreen` نفسها: تحسب أعلى نسبة خصمٍ
// في منتجات الرئيسية وتمرّرها لـ`HomePromoRail`، فيرسم بطاقة «خصومات فعّالة ·
// حتى X٪» كلّما خلا من بنرات `promo`. هنا تُضخّ الشاشة الحقيقية ببيانات
// الخادم كما هي — لا مكوّنٌ مركّب يدوياً — كي لا يعود الاحتياط من أي طبقة.

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/core/design_system/design_system.dart';
import 'package:otaku_galaxy/features/auth/presentation/cubit/auth_cubit.dart';
import 'package:otaku_galaxy/features/favorites/presentation/cubit/favorites_cubit.dart';
import 'package:otaku_galaxy/features/home/presentation/screens/home_screen.dart';
import 'package:otaku_galaxy/features/home/presentation/widgets/home_compositions.dart';
import 'package:otaku_galaxy/features/notifications/domain/entities/app_notification.dart';
import 'package:otaku_galaxy/features/notifications/domain/repositories/notification_repository.dart';
import 'package:otaku_galaxy/features/notifications/presentation/cubit/notifications_cubit.dart';
import 'package:otaku_galaxy/features/products/domain/entities/banner.dart' as model;
import 'package:otaku_galaxy/features/products/domain/entities/category.dart';
import 'package:otaku_galaxy/features/products/domain/entities/home_data.dart';
import 'package:otaku_galaxy/features/products/domain/entities/product.dart';
import 'package:otaku_galaxy/features/products/domain/entities/product_page.dart';
import 'package:otaku_galaxy/features/products/domain/entities/product_sort.dart';
import 'package:otaku_galaxy/features/products/domain/repositories/product_repository.dart';
import 'package:otaku_galaxy/features/products/domain/usecases/fetch_home_usecase.dart';
import 'package:otaku_galaxy/features/products/domain/usecases/fetch_products_usecase.dart';
import 'package:otaku_galaxy/features/settings/presentation/cubit/locale_cubit.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'support/auth_stub.dart';
import 'support/render_harness.dart';

/// مستودعٌ يجيب طلبات الرئيسية بالترتيب من [homes].
class _Repo implements ProductRepository {
  _Repo(this.homes);
  final List<HomeData> homes;
  int homeCalls = 0;

  @override
  Future<HomeData> fetchHome() async =>
      homes[(homeCalls++).clamp(0, homes.length - 1)];

  @override
  Future<ProductPage> fetchProducts({
    int page = 1,
    int limit = 20,
    String? categoryId,
    String? subcategoryId,
  }) async => const ProductPage(items: [], hasMore: false);

  @override
  Future<List<Category>> fetchCategories() async => const [];
  @override
  Future<List<Product>> fetchCategoryProducts(String categoryId, {ProductSort? sort}) async => const [];
  @override
  Future<ProductPage> searchProducts(String query, {int page = 1, int limit = 20}) async =>
      const ProductPage(items: [], hasMore: false);
  @override
  Future<Product> fetchProductDetails(String id) async => throw UnimplementedError();
}

class _NoNotifications implements NotificationRepository {
  @override
  Future<List<AppNotification>> fetchAll() async => const [];
  @override
  Future<void> markAllRead() async {}
  @override
  Future<void> markRead(String id) async {}
}

/// منتجٌ بخصم ٩٪ كما يشتقّه الخادم (٢٥٠٠٠ من ٢٧٤٧٣).
Product _discounted(String id, {int percent = 9}) => Product(
  id: id,
  nameAr: 'منتج $id',
  price: 25000,
  previousPrice: 27473,
  discountPercent: percent,
  images: const [],
  stock: 5,
);

model.Banner _banner(String id, String placement, String title) =>
    model.Banner.fromJson({
      'id': id,
      'imageUrl': null,
      'titleAr': title,
      'placement': placement,
      'destinationType': 'none',
    });

/// الصفحة الرئيسية بلا أيّ بنر، وفي كل قسمٍ منتجٌ مخفَّض.
HomeData _noBannersWithDiscounts({int percent = 9}) => HomeData(
  offers: [_discounted('o1', percent: percent)],
  selectedProducts: [_discounted('s1', percent: percent)],
  discover: [_discounted('d1', percent: percent)],
);

Future<_Repo> _pump(WidgetTester tester, List<HomeData> homes) async {
  tester.view.physicalSize = const Size(412, 892);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  SharedPreferences.setMockInitialValues({});
  final locale = LocaleCubit(await SharedPreferences.getInstance());
  addTearDown(locale.close);
  final repo = _Repo(homes);
  await tester.pumpWidget(
    MultiRepositoryProvider(
      providers: [
        RepositoryProvider.value(value: FetchHomeUsecase(repo)),
        RepositoryProvider.value(value: FetchProductsUsecase(repo)),
      ],
      child: MultiBlocProvider(
        providers: [
          BlocProvider<LocaleCubit>.value(value: locale),
          BlocProvider<AuthCubit>(create: (_) => stubAuthCubit(gender: 'male')),
          BlocProvider<FavoritesCubit>(create: (_) => FavoritesCubit()),
          BlocProvider<NotificationsCubit>(create: (_) => NotificationsCubit(_NoNotifications())),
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
          home: const Scaffold(body: HomeScreen()),
        ),
      ),
    ),
  );
  await _frames(tester);
  return repo;
}

Future<void> _frames(WidgetTester tester) async {
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 500));
}

/// لا بطل، ولا شريط ترويج بارتفاعٍ، ولا نصّ بطاقة الخصومات المركّبة.
void _expectNoBanners(WidgetTester tester) {
  expect(find.byType(HomeHeroCard), findsNothing, reason: 'بطلٌ بلا بنر');
  final rail = find.byType(HomePromoRail, skipOffstage: false);
  if (rail.evaluate().isNotEmpty) {
    expect(tester.getSize(rail).height, 0, reason: 'شريط ترويجٍ بلا بنر');
  }
  expect(find.text('خصومات فعّالة', skipOffstage: false), findsNothing);
  expect(find.textContaining('حتى 9', skipOffstage: false), findsNothing);
}

void main() {
  setUpAll(loadProjectFonts);

  testWidgets('[CRITICAL] صفر بنرات ← صفر بنرات معروضة، مع خصومٍ ٩٪ في كل قسم', (
    tester,
  ) async {
    await _pump(tester, [_noBannersWithDiscounts()]);
    _expectNoBanners(tester);
    // الخصم نفسه ما يزال يُرى حيث مكانه: قسم «العروض».
    expect(find.text('العروض'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('[CRITICAL] حذف آخر بنر لا يُظهر بنراً احتياطياً', (tester) async {
    final repo = await _pump(tester, [
      HomeData(
        heroBanner: _banner('h', 'hero', 'بطل يدوي'),
        promoBanners: [_banner('p', 'promo', 'ترويج يدوي')],
        offers: [_discounted('o1')],
      ),
      // بعد حذف المسؤول كل البنرات: الخادم يعيد الأسعار نفسها بلا بنرات.
      _noBannersWithDiscounts(),
    ]);
    expect(find.text('بطل يدوي'), findsOneWidget);
    expect(find.text('ترويج يدوي'), findsOneWidget);

    // سحبٌ للتحديث — كما يفعل الزبون بعد الحذف.
    await tester.fling(find.byType(CustomScrollView), const Offset(0, 500), 1000);
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));
    expect(repo.homeCalls, 2);

    expect(find.text('بطل يدوي'), findsNothing);
    expect(find.text('ترويج يدوي'), findsNothing);
    _expectNoBanners(tester);
    expect(tester.takeException(), isNull);
  });

  for (final percent in [9, 50]) {
    testWidgets('خصم $percent٪ لا يُنشئ بنراً ولا يغيّر البنرات اليدوية', (
      tester,
    ) async {
      await _pump(tester, [
        HomeData(
          heroBanner: _banner('h', 'hero', 'بطل يدوي'),
          promoBanners: [_banner('p', 'promo', 'ترويج يدوي')],
          offers: [_discounted('o1', percent: percent)],
          discover: [_discounted('d1', percent: percent)],
        ),
      ]);
      expect(find.byType(HomeHeroCard), findsOneWidget);
      expect(find.text('بطل يدوي'), findsOneWidget);
      expect(find.text('ترويج يدوي'), findsOneWidget);
      expect(find.text('خصومات فعّالة', skipOffstage: false), findsNothing);
      expect(find.textContaining('حتى $percent', skipOffstage: false), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('البنرات المُنشأة صراحةً تُعرض كلّها وبترتيبها', (tester) async {
    await _pump(tester, [
      HomeData(
        heroBanner: _banner('h', 'hero', 'بطل يدوي'),
        promoBanners: [
          _banner('p1', 'promo', 'عرض الصيف'),
          _banner('p2', 'promo', 'وصل حديثاً'),
        ],
      ),
    ]);
    expect(find.text('بطل يدوي'), findsOneWidget);
    final first = tester.getRect(find.text('عرض الصيف'));
    final second = tester.getRect(find.text('وصل حديثاً'));
    // RTL: الأول يمين الثاني.
    expect(first.left, greaterThan(second.left));
    expect(tester.takeException(), isNull);
  });
}
