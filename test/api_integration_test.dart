@Tags(['integration'])
library;

import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/core/network/api_client.dart';
import 'package:otaku_galaxy/core/errors/app_exception.dart';
import 'package:otaku_galaxy/features/auth/domain/entities/auth_session.dart';
import 'package:otaku_galaxy/features/auth/data/repositories/auth_repository_impl.dart';
import 'package:otaku_galaxy/features/auth/domain/repositories/auth_repository.dart';
import 'package:otaku_galaxy/features/cart/data/repositories/cart_repository_impl.dart';
import 'package:otaku_galaxy/features/cart/domain/entities/cart_sync.dart';
import 'package:otaku_galaxy/features/cart/domain/repositories/cart_repository.dart';
import 'package:otaku_galaxy/features/cart/presentation/cubit/cart_cubit.dart';
import 'package:otaku_galaxy/features/cart/presentation/cubit/cart_state.dart';
import 'package:otaku_galaxy/features/favorites/data/repositories/favorites_repository_impl.dart';
import 'package:otaku_galaxy/features/favorites/domain/repositories/favorites_repository.dart';
import 'package:otaku_galaxy/features/orders/data/repositories/order_repository_impl.dart';
import 'package:otaku_galaxy/features/orders/domain/entities/order.dart';
import 'package:otaku_galaxy/features/orders/domain/entities/order_data.dart';
import 'package:otaku_galaxy/features/orders/domain/repositories/order_repository.dart';
import 'package:otaku_galaxy/features/products/data/repositories/governorate_repository_impl.dart';
import 'package:otaku_galaxy/features/products/data/repositories/product_repository_impl.dart';
import 'package:otaku_galaxy/features/products/domain/entities/product.dart';
import 'package:otaku_galaxy/features/products/domain/repositories/governorate_repository.dart';
import 'package:otaku_galaxy/features/products/domain/repositories/product_repository.dart';

/// فحص تكاملي شامل: يشغّل طبقة البيانات الحقيقية (Dio + المستودعات + النماذج)
/// ضد الخادم المحلي. يُتخطى تلقائياً إذا كان الخادم متوقفاً.
void main() {
  const base = 'http://localhost:4000/api';

  late ApiClient api;
  late AuthRepository auth;
  late ProductRepository products;
  late GovernorateRepository governorates;
  late CartRepository cart;
  late FavoritesRepository favorites;
  late OrderRepository orders;

  final phone =
      '077${(DateTime.now().millisecondsSinceEpoch % 100000000).toString().padLeft(8, '0')}';

  /// الصيغة المعتمدة على الخادم بعد التطبيع (`+9647XXXXXXXXX`).
  ///
  /// [CRITICAL] الخادم يطبّع كل رقم إلى E.164 قبل تخزينه، فما يعود من
  /// `/auth/me` ليس ما أُرسل حرفياً. توقّعُ الصيغة المحلية هنا كان يقيس
  /// «هل يعيد الخادم ما أعطيتَه» بدل «هل يعيد الرقم نفسه بصيغته المعتمدة»
  /// — والأول ينكسر مع كل تطبيع صحيح.
  final canonicalPhone = '+964${phone.substring(1)}';
  // STEP 84: the blocklist rejects «Test@12345»; any non-guessable 12+ char value passes.
  const password = 'Qw7-rLm2-vXk9';

  setUpAll(() async {
    final up = await _backendUp();
    if (!up) {
      markTestSkipped(
        'خادم التطوير متوقف — شغّله عبر npm run dev ثم أعد التشغيل',
      );
      return;
    }
    api = ApiClient(dio: Dio(BaseOptions(baseUrl: base)));
    auth = AuthRepositoryImpl(api: api);
    products = ProductRepositoryImpl(api: api);
    governorates = GovernorateRepositoryImpl(api: api);
    cart = CartRepositoryImpl(api: api);
    favorites = FavoritesRepositoryImpl(api: api);
    orders = OrderRepositoryImpl(api: api);

    try {
      final receipt = await auth.register(
        username: 'فحص تكاملي',
        phone: phone,
        password: password,
        gender: 'male',
      );
      // لا رمز: الحساب يُفعَّل بموافقة الإدارة عبر المسار الإداري الحقيقي.
      // بلا مسؤولٍ مزروع لا يمكن تفعيل أي حساب، فتُتخطّى السويت كلّها —
      // وهذا هو السلوك المطلوب لا عيباً في الاختبار.
      // [CRITICAL] بيانات المسؤول من بيئة البذر نفسها (`SEED_ADMIN_PHONE`/
      // `SEED_ADMIN_PASSWORD`، كما في اختبار الموقع). كانت ثابتةً هنا
      // (`07700000000`/`admin123`) والبذر يرفض كلمة مرورٍ دون ١٢ حرفاً، فلم
      // يكن بالإمكان زرع هذا المسؤول أصلاً وتُتخطّى السويت كلها دائماً.
      final adminPhone = Platform.environment['SEED_ADMIN_PHONE'] ?? '';
      final adminPassword = Platform.environment['SEED_ADMIN_PASSWORD'] ?? '';
      if (adminPhone.isEmpty || adminPassword.isEmpty) {
        markTestSkipped(
          'SEED_ADMIN_PHONE و SEED_ADMIN_PASSWORD غير مضبوطين — '
          'اضبطهما بقيم db:seed ثم أعد التشغيل',
        );
        return;
      }
      final adminApi = ApiClient(dio: Dio(BaseOptions(baseUrl: base)));
      final AuthSession adminSession;
      try {
        adminSession = await AuthRepositoryImpl(api: adminApi)
            .login(adminPhone, adminPassword);
      } on AppException catch (e) {
        markTestSkipped(
          'لا مسؤول مزروع في قاعدة التطوير (${e.message}) — '
          'شغّل db:seed مع SEED_ADMIN_PHONE و SEED_ADMIN_PASSWORD',
        );
        return;
      }
      adminApi.tokenProvider = () => adminSession.token;
      await adminApi.post('/admin/account-requests/${receipt.id}/approve');
      final session = await auth.login(phone, password);
      api.tokenProvider = () => session.token;
    } catch (e) {
      if (e is AppException && e.message.contains('طلبات كثيرة')) {
        markTestSkipped(
          'تجاوز حد طلبات التحقق في الخادم — أعد تشغيله أو انتظر 15 دقيقة',
        );
        return;
      }
      rethrow;
    }
  });

  test('التسجيل/التفعيل/الدخول ثم جلب الملف الشخصي', () async {
    final me = await auth.me();
    expect(me.phone, canonicalPhone);
  });

  test('الرئيسية والتصنيفات والمحافظات والبحث وتفاصيل المنتج', () async {
    final home = await products.fetchHome();
    expect(home.banners, isNotNull);

    final categories = await products.fetchCategories();
    expect(categories, isNotEmpty);
    expect(
      categories.where((c) => c.subcategories.isNotEmpty),
      isNotEmpty,
      reason: 'التصنيفات يجب أن تعرض مجموعاتها الفرعية',
    );

    final govs = await governorates.fetchGovernorates();
    expect(govs, isNotEmpty);
    expect(govs.first.id, isNotEmpty);
    expect(govs.first.name, isNotEmpty);

    final someProducts = await products.fetchProducts(page: 1, limit: 1);
    expect(someProducts.items, isNotEmpty);
    final sample = someProducts.items.first.nameAr.trim();
    final term = sample.length >= 3 ? sample.substring(0, 3) : sample;
    final search = await products.searchProducts(term, limit: 5);
    expect(
      search.items,
      isNotEmpty,
      reason: 'البحث بالاسم يجب أن يعيد المنتج المطابق',
    );

    final details = await products.fetchProductDetails(
      someProducts.items.first.id,
    );
    expect(details.id, someProducts.items.first.id);
  });

  test('التصفّح بترقيم الصفحات', () async {
    final page1 = await products.fetchProducts(page: 1, limit: 2);
    expect(page1.items, isNotEmpty);
    expect(page1.page, 1);
    if (page1.hasMore) {
      final page2 = await products.fetchProducts(page: 2, limit: 2);
      expect(page2.items, isNotEmpty);
      expect(page2.page, 2);
      expect(page2.items.first.id, isNot(page1.items.map((p) => p.id).toSet()));
    }
  });

  test(
    'أقسام الإكسسوارات والحقائب: تحميل منتجاتها ومجموعاتها الفرعية',
    () async {
      final categories = await products.fetchCategories();

      for (final target in ['إكسسوارات', 'حقائب']) {
        final match = categories.where((c) => c.name.trim() == target).toList();
        expect(
          match,
          isNotEmpty,
          reason: 'القسم "$target" يجب أن يكون موجوداً في الخادم',
        );

        final category = match.first;
        expect(
          category.subcategories,
          isNotEmpty,
          reason: 'القسم "$target" يجب أن يعرض مجموعاته الفرعية',
        );

        final items = await products.fetchCategoryProducts(category.id);
        expect(
          items,
          isNotEmpty,
          reason: 'القسم "$target" يجب أن يحتوي منتجات',
        );

        // الفلترة تتم عبر subcategoryId الذي يصدّره الخادم مع المنتجات،
        // مع رجوع لاسم القسم الفرعي عند غياب المعرّف (توافق قديم).
        // التصنيف المعتمد يحمل مجموعاتٍ فرعية بلا منتجات بعد (البذر نفسه:
        // «سلاسل مفاتيح»، «حقائب كتف») — فالمقياس أن الفلترة تُسند كل منتج
        // إلى مجموعته، لا أن كل مجموعةٍ ممتلئة.
        var filled = 0;
        for (final sub in category.subcategories) {
          final subId = category.subcategoryIds[sub];
          final subItems = subId != null
              ? items.where((p) => p.subcategoryId == subId).toList()
              : items.where((p) => p.subcategory == sub).toList();
          if (subItems.isNotEmpty) filled++;
        }
        expect(
          filled,
          greaterThan(0),
          reason: 'لا مجموعة فرعية في القسم "$target" تُسند إليها منتجاته',
        );
        final ids = category.subcategoryIds.values.toSet();
        for (final p in items.where((p) => p.subcategoryId != null)) {
          expect(
            ids,
            contains(p.subcategoryId),
            reason: 'منتج "${p.id}" في مجموعةٍ فرعية لا يعرضها القسم "$target"',
          );
        }
      }
    },
  );

  test('المفضلة: إضافة ثم إزالة', () async {
    final page = await products.fetchProducts(page: 1, limit: 1);
    final id = page.items.first.id;
    await favorites.addFavorite(id);
    var list = await favorites.fetchFavorites();
    expect(list.map((p) => p.id), contains(id));
    await favorites.removeFavorite(id);
    list = await favorites.fetchFavorites();
    expect(list.map((p) => p.id), isNot(contains(id)));
  });

  test('العربة: إضافة/تحديث/إزالة', () async {
    final product = await _pickInStockProduct(products);

    var items = await cart.addToCart(product.id, quantity: 1);
    expect(items, isNotEmpty);
    expect(items.first.lineId, isNotNull);

    items = await cart.updateQuantity(items.first.lineId!, 2);
    expect(items.first.quantity, 2);

    items = await cart.removeFromCart(items.first.lineId!);
    expect(items, isEmpty);
  });

  test('واجهة السلة: إضافة تظهر فوراً → زيادة → نقصان → حذف', () async {
    final product = await _pickInStockProduct(products);

    final cubit = CartCubit(CartRepositoryImpl(api: api));
    try {
      await cubit.add(product);
      var state = cubit.state;
      expect(state, isA<CartLoaded>());
      expect(
        state.items.map((i) => i.product.id),
        contains(product.id),
        reason: 'العنصر المضاف يجب أن يظهر فوراً في حالة السلة',
      );
      expect(state.count, 1);

      await cubit.increase(product.id);
      state = cubit.state;
      expect(
        state.items.first.quantity,
        2,
        reason: 'زيادة الكمية يجب أن تنعكس على الحالة',
      );
      expect(state.count, 2);

      await cubit.decrease(product.id);
      state = cubit.state;
      expect(
        state.items.first.quantity,
        1,
        reason: 'إنقاص الكمية يجب أن يعيدها إلى 1',
      );

      await cubit.remove(product.id);
      expect(cubit.state, isA<CartEmpty>(), reason: 'الحذف يجب أن يفرغ السلة');
    } finally {
      // عودة للوضع النظيف
      for (final item in cubit.state.items) {
        await cubit.remove(item.product.id);
      }
    }
  });

  test(
    'استعادة السلة بعد إعادة تشغيل (حالة جديدة + تحميل من الخادم)',
    () async {
      final product = await _pickInStockProduct(products);
      await cart.addToCart(product.id, quantity: 1);

      // محاكاة إعادة تشغيل التطبيق: مثيل جديد تماماً يقرأ من الخادم.
      final fresh = CartCubit(CartRepositoryImpl(api: api));
      await fresh.load();
      expect(fresh.state, isA<CartLoaded>());
      expect(
        fresh.state.items,
        isNotEmpty,
        reason: 'السلة المحفوظة على الخادم يجب أن تستعاد بعد إعادة التشغيل',
      );

      for (final item in fresh.state.items) {
        await fresh.remove(item.product.id);
      }
    },
  );

  /// [B-1/B-2] بيانات العرض يجب أن تكون واحدة عبر كل سطح — عبر الخادم
  /// الحقيقي وطبقة بيانات التطبيق الحقيقية، لا حمولات مُصطنعة.
  ///
  /// كان المنتج الواحد يصل مخفَّضاً إلى الرئيسية والبحث، وبلا أي بيانات عرض
  /// إلى المفضلة، وبلا `deliveryPromoAmount` إلى التفاصيل و«اكتشف».
  test('العرض نفسه يصل متطابقاً إلى التفاصيل والمفضلة والرئيسية', () async {
    // منتج مخفَّض فعلاً من الكتالوج — إن لم يوجد، لا شيء يُفحص.
    Product? discounted;
    for (var page = 1; page <= 5 && discounted == null; page++) {
      final result = await products.fetchProducts(page: page, limit: 50);
      for (final p in result.items) {
        if (p.hasDiscount && p.hasDeliveryPromo && p.deliveryPromoAmount > 0) {
          discounted = p;
          break;
        }
      }
      if (!result.hasMore) break;
    }
    if (discounted == null) {
      markTestSkipped('لا يوجد منتج بعرض كامل في قاعدة التطوير');
      return;
    }

    final fromList = discounted;

    // 1) التفاصيل — كانت تصل بلا deliveryPromoAmount.
    final detail = await products.fetchProductDetails(fromList.id);
    expect(detail.previousPrice, fromList.previousPrice);
    expect(detail.discountPercent, fromList.discountPercent);
    expect(detail.hasDeliveryPromo, fromList.hasDeliveryPromo);
    expect(
      detail.deliveryPromoAmount,
      fromList.deliveryPromoAmount,
      reason: 'تفاصيل المنتج يجب أن تحمل نفس قيمة خصم التوصيل',
    );

    // 2) المفضلة — كانت تصل بلا أي بيانات عرض إطلاقاً.
    await favorites.addFavorite(fromList.id);
    final favs = await favorites.fetchFavorites();
    final fromFav = favs.firstWhere((p) => p.id == fromList.id);
    expect(fromFav.previousPrice, fromList.previousPrice);
    expect(fromFav.discountPercent, fromList.discountPercent);
    expect(fromFav.hasDiscount, isTrue);
    expect(fromFav.hasDeliveryPromo, fromList.hasDeliveryPromo);
    expect(
      fromFav.deliveryPromoAmount,
      fromList.deliveryPromoAmount,
      reason: 'المفضلة يجب أن تعرض نفس الخصم الذي تعرضه بقية الشاشات',
    );
    await favorites.removeFavorite(fromList.id);

    // 3) «اكتشف» — العقد كامل لكل منتجاته، أياً كانت القائمة العشوائية.
    final home = await products.fetchHome();
    expect(home.discover, isNotEmpty);
    for (final p in home.discover) {
      if (p.hasDeliveryPromo) {
        expect(
          p.deliveryPromoAmount,
          greaterThan(0),
          reason: 'شارة ترويج التوصيل بلا مبلغ = سطر مخفيّ في البطاقة',
        );
      }
      if (p.previousPrice != null) {
        expect(p.discountPercent, isNotNull);
      }
    }
  });

  /// [MEDIA] كل مرجع وسائط يصل من الخادم يجب أن يكون قابلاً للتحميل فعلاً
  /// بعد تمريره على `resolveMediaUrl` — لا تحقّق شكليّ فقط.
  ///
  /// هذا يغلق السلسلة كاملة داخل طبقة التطبيق الحقيقية:
  /// الخادم → النموذج → المحوِّل → طلب HTTP فعلي → 200 بمحتوى صورة.
  test('كل صورة يعيدها الخادم تُحمَّل فعلاً بعد التحويل', () async {
    final home = await products.fetchHome();

    final refs = <String>{};
    for (final banner in home.banners) {
      final url = banner.imageUrl;
      if (url != null && url.isNotEmpty) refs.add(url);
    }
    for (final category in home.categories) {
      final url = category.imageUrl;
      if (url != null && url.isNotEmpty) refs.add(url);
    }
    for (final bucket in [home.offers, home.selectedProducts, home.discover]) {
      for (final product in bucket) {
        refs.addAll(product.images.where((i) => i.isNotEmpty));
      }
    }

    expect(refs, isNotEmpty, reason: 'لا صور في الرئيسية — لا شيء يُفحص');

    // الروابط الخارجية (بذور placehold.co) تُستثنى: الفحص لسلامة أنبوب
    // الوسائط لدينا، لا لتوفّر خدمة طرف ثالث أثناء الاختبار.
    final ours = refs.where((u) => u.contains('/uploads/')).toList();

    // عميل واحد بمهلة قصيرة — لا عميل جديد لكل صورة ولا انتظار مفتوح.
    final media = Dio(
      BaseOptions(
        connectTimeout: const Duration(seconds: 3),
        receiveTimeout: const Duration(seconds: 3),
        responseType: ResponseType.bytes,
        validateStatus: (_) => true,
      ),
    );

    final failures = <String>[];
    for (final url in ours) {
      // كل رابط هنا مطلق أصلاً — `resolveMediaUrl` طبّقه في النموذج.
      expect(
        url.startsWith('http'),
        isTrue,
        reason: 'المحوِّل لم يُنتج رابطاً مطلقاً: $url',
      );
      try {
        final res = await media.get<List<int>>(url);
        final type = res.headers.value('content-type') ?? '';
        if (res.statusCode != 200 || !type.startsWith('image/')) {
          failures.add('$url -> ${res.statusCode} $type');
        }
      } catch (e) {
        failures.add('$url -> $e');
      }
    }
    media.close(force: true);

    expect(failures, isEmpty, reason: failures.join(' | '));
  }, timeout: const Timeout(Duration(minutes: 2)));

  /// CA-14 (STEP 59) عبر الخادم الحقيقي: المسؤول يغيّر السعر ثم المخزون، والسلة
  /// الحيّة تتبعهما عبر `GET /cart` نفسه (Dio + المستودع + الكيوبت)، ويُبلَّغ
  /// الزبون برسالة واحدة لكل مزامنة؛ وإرسالٌ بعد تعطيل المنتج يُرفض بـ409.
  test('[CA-14] السلة الحيّة تتبع السعر والمخزون على الخادم، والإرسال شبكة أمان', () async {
    final adminApi = ApiClient(dio: Dio(BaseOptions(baseUrl: base)));
    final AuthSession adminSession;
    try {
      final seeded = _seedAdmin();
      if (seeded == null) throw const AppException('SEED_ADMIN_PHONE/SEED_ADMIN_PASSWORD غير مضبوطين');
      adminSession = await AuthRepositoryImpl(api: adminApi).login(seeded.phone, seeded.password);
    } on AppException catch (e) {
      markTestSkipped('لا مسؤول مزروع (${e.message})');
      return;
    }
    adminApi.tokenProvider = () => adminSession.token;

    Product? product;
    for (var page = 1; page <= 5 && product == null; page++) {
      final result = await products.fetchProducts(page: page, limit: 50);
      for (final p in result.items) {
        // بلا خيارات: السطر يُضاف بـ`optionValue: null` (انظر `_pickInStockProduct`).
        if (p.stock >= 2 &&
            ((await products.fetchProductDetails(p.id)).options ?? const []).isEmpty) {
          product = p;
          break;
        }
      }
      if (!result.hasMore) break;
    }
    if (product == null) {
      markTestSkipped('لا منتج بمخزون ٢ على الأقل');
      return;
    }
    final target = product;
    Future<void> admin(Map<String, dynamic> body) =>
        adminApi.patch('/admin/products/${target.id}', body: body);

    final cubit = CartCubit(CartRepositoryImpl(api: api));
    final notices = <CartSyncNotice>[];
    final sub = cubit.notices.listen(notices.add);
    try {
      await cubit.load();
      for (final item in [...cubit.state.items]) {
        await cubit.remove(item.product.id);
      }
      await cubit.add(target, quantity: 2);

      await admin({'price': target.price + 1000});
      var notice = await cubit.sync();
      expect(notice?.priceChanged, isTrue);
      expect(cubit.state.items.single.product.price, target.price + 1000);
      expect(cubit.state.total, (target.price + 1000) * 2);

      await admin({'stock': 1});
      notice = await cubit.sync();
      expect(notice?.quantityReduced, isTrue);
      expect(cubit.state.items.single.quantity, 1);

      await admin({'stock': 0});
      notice = await cubit.sync();
      expect(notice?.itemRemoved, isTrue);
      expect(cubit.state, isA<CartEmpty>());
      await Future<void>.delayed(Duration.zero);
      expect(notices, hasLength(3), reason: 'رسالة واحدة لكل مزامنة غيّرت شيئاً');

      // شبكة الأمان: منتجٌ عُطِّل بعد آخر مزامنة يرفض الإرسال — لا إسقاط صامت.
      await admin({'stock': target.stock});
      await cubit.add(target);
      await cubit.sync();
      await admin({'isActive': false});
      final gov = (await governorates.fetchGovernorates()).first;
      await expectLater(
        orders.placeOrder(OrderData(
          governorateId: gov.id,
          province: gov.name,
          deliveryCost: gov.deliveryFee,
          fullAddress: 'شارع الاختبار — مجرة 7',
          phone: '07700000000',
          items: const [],
        )),
        throwsA(isA<AppException>()
            .having((e) => e.statusCode, 'statusCode', 409)
            .having((e) => e.code, 'code', 'PRODUCT_UNAVAILABLE')),
      );
      notice = await cubit.sync();
      expect(notice?.itemRemoved, isTrue, reason: 'المزامنة التالية تُزيله وتبلّغ به');
    } finally {
      await sub.cancel();
      await admin({'price': target.price, 'stock': target.stock, 'isActive': true});
      final left = await cart.fetchCart();
      for (final line in left) {
        if (line.lineId != null) await cart.removeFromCart(line.lineId!);
      }
      await cubit.close();
    }
  });

  /// CA-14 الخيار (أ) عبر الخادم الحقيقي — السيناريو المطلوب حرفياً: الزبون يرى
  /// X، المسؤول يغيّره إلى Y، الإرسال يحمل X ⇒ `409 PRODUCT_PRICE_CHANGED` بلا طلب،
  /// ثم المزامنة تُظهر Y مع رسالة السعر، وإعادة الإرسال تمرّ بـY.
  test('[CA-14 option A] سعرٌ تغيّر بعد المراجعة: 409 بلا طلب، ثم مزامنة تُظهر الجديد وإعادةٌ تنجح', () async {
    final adminApi = ApiClient(dio: Dio(BaseOptions(baseUrl: base)));
    final AuthSession adminSession;
    try {
      final seeded = _seedAdmin();
      if (seeded == null) throw const AppException('SEED_ADMIN_PHONE/SEED_ADMIN_PASSWORD غير مضبوطين');
      adminSession = await AuthRepositoryImpl(api: adminApi).login(seeded.phone, seeded.password);
    } on AppException catch (e) {
      markTestSkipped('لا مسؤول مزروع (${e.message})');
      return;
    }
    adminApi.tokenProvider = () => adminSession.token;

    final target = await _pickInStockProduct(products);
    final x = target.price;
    final y = x + 2000;
    Future<void> admin(Map<String, dynamic> body) =>
        adminApi.patch('/admin/products/${target.id}', body: body);
    final gov = (await governorates.fetchGovernorates()).first;
    OrderData checkoutFrom(CartCubit cubit) => OrderData(
      governorateId: gov.id,
      province: gov.name,
      deliveryCost: gov.deliveryFee,
      fullAddress: 'شارع الاختبار — مجرة 7',
      phone: '07700000000',
      items: cubit.state.items,
    );

    final cubit = CartCubit(CartRepositoryImpl(api: api));
    final notices = <CartSyncNotice>[];
    final sub = cubit.notices.listen(notices.add);
    try {
      await cubit.load();
      for (final item in [...cubit.state.items]) {
        await cubit.remove(item.product.id);
      }
      await cubit.add(target);
      await cubit.sync();
      expect(cubit.state.items.single.product.price, x, reason: 'الزبون يرى X');
      final reviewed = checkoutFrom(cubit);
      final ordersBefore = (await orders.fetchMyOrders()).length;

      await admin({'price': y});

      await expectLater(
        orders.placeOrder(reviewed),
        throwsA(isA<AppException>()
            .having((e) => e.statusCode, 'statusCode', 409)
            .having((e) => e.code, 'code', 'PRODUCT_PRICE_CHANGED')),
      );
      expect((await orders.fetchMyOrders()).length, ordersBefore, reason: 'لا طلب');

      final notice = await cubit.sync();
      expect(notice?.priceChanged, isTrue, reason: 'الزبون يُبلَّغ');
      expect(cubit.state.items.single.product.price, y, reason: 'السلة تعرض Y');
      await Future<void>.delayed(Duration.zero);
      expect(notices.where((n) => n.priceChanged), hasLength(1));

      final retried = await orders.placeOrder(checkoutFrom(cubit));
      expect(retried.id, isNotEmpty, reason: 'إعادة الإرسال تمرّ بالسعر الجديد');
      expect(retried.productsTotal, y);
    } finally {
      await sub.cancel();
      await admin({'price': target.price, 'stock': target.stock, 'isActive': true});
      final left = await cart.fetchCart();
      for (final line in left) {
        if (line.lineId != null) await cart.removeFromCart(line.lineId!);
      }
      await cubit.close();
    }
  });

  test('الطلب: إنشاء → قائمة → تفاصيل مع حالة "بانتظار التأكيد"', () async {
    final product = await _pickInStockProduct(products);
    await cart.addToCart(product.id, quantity: 1);
    final gov = (await governorates.fetchGovernorates()).first;

    final data = OrderData(
      governorateId: gov.id,
      province: gov.name,
      deliveryCost: gov.deliveryFee,
      fullAddress: 'شارع الاختبار — مجرة 7',
      phone: '07700000000',
      items: const [],
    );
    final created = await orders.placeOrder(data);
    expect(created.id, isNotEmpty);
    expect(created.number, isNotEmpty);

    final list = await orders.fetchMyOrders();
    expect(list.map((o) => o.id), contains(created.id));

    final details = await orders.fetchOrderDetails(created.id);
    expect(details.id, created.id);
    expect(details.productsTotal, greaterThan(0));
    expect(details.deliveryCost, greaterThan(0));
    expect(
      details.status,
      anyOf(OrderStatus.waitingAdmin, OrderStatus.pending),
      reason: 'الطلب الجديد يجب أن يظهر بانتظار تأكيد الإدارة',
    );
  });

  test(
    'دخول المدير المعتمد (seed) عبر طبقة التطبيق وجلب الملف الإداري',
    () async {
      // بيانات المدير المعرّفة في backend/scripts/seed.ts (بيئة تطوير محلية).
      //
      // [NOTE] الرقم يُرسل بالصيغة المحلية كما يكتبه المستخدم، ويعود من
      // الخادم بالصيغة المعتمدة — والتطبيع هو ما يجعل الاثنين رقماً واحداً.
      final seeded = _seedAdmin();
      if (seeded == null) {
        markTestSkipped('SEED_ADMIN_PHONE و SEED_ADMIN_PASSWORD غير مضبوطين');
        return;
      }
      final adminPhone = seeded.phone;
      final adminPassword = seeded.password;
      // الصيغة التي يخزّنها الخادم (E.164) لرقمٍ محلي `07…`.
      final canonicalAdminPhone =
          adminPhone.startsWith('0') ? '+964${adminPhone.substring(1)}' : adminPhone;

      final adminApi = ApiClient(dio: Dio(BaseOptions(baseUrl: base)));
      final adminAuth = AuthRepositoryImpl(api: adminApi);

      // [NOTE] `scripts/seed.ts` لم يعد يُنشئ مسؤولاً بكلمة مرور مخبوزة؛
      // صار يتطلّب `SEED_ADMIN_PHONE` و`SEED_ADMIN_PASSWORD` صراحةً — وهو
      // التشديد الصحيح. فحين لا يكون مسؤولٌ مزروعاً، يُتخطّى هذا الفحص بدل
      // أن يفشل على بيانات اعتماد قرّر المشروع ألّا يُنشئها.
      final AuthSession session;
      try {
        session = await adminAuth.login(adminPhone, adminPassword);
      } on AppException catch (e) {
        markTestSkipped(
          'لا مسؤول مزروع في قاعدة التطوير (${e.message}) — '
          'شغّل db:seed مع SEED_ADMIN_PHONE و SEED_ADMIN_PASSWORD',
        );
        return;
      }
      expect(session.token, isNotEmpty);

      adminApi.tokenProvider = () => session.token;
      final me = await adminAuth.me();
      expect(me.role, 'admin');
      expect(me.phone, canonicalAdminPhone);
    },
  );
}

Future<bool> _backendUp() async {
  try {
    final client = Dio(
      BaseOptions(
        baseUrl: 'http://localhost:4000',
        connectTimeout: const Duration(seconds: 2),
        receiveTimeout: const Duration(seconds: 2),
      ),
    );
    final res = await client.get<dynamic>('/health');
    return res.statusCode == 200;
  } catch (_) {
    return false;
  }
}

/// يعيد أول منتج متوفر في المخزون (تتجنب عروض المخزون الصفري التي ترفضها السلة).
/// منتجٌ متوفر **بلا خيارات** — تضيفه هذه الفحوص بـ`optionValue: null`.
///
/// [CRITICAL] منذ صار الخادم يطابق خيار السطر بخيارات المنتج الحقيقية
/// (`INVALID_PRODUCT_OPTION`)، منتجٌ له خيارات يحتاج قيمةً لكل خيار. القائمة
/// لا تحمل الخيارات، فتُقرأ من التفاصيل كما يفعل التطبيق نفسه.
Future<Product> _pickInStockProduct(ProductRepository repo) async {
  for (var page = 1; page <= 5; page++) {
    final result = await repo.fetchProducts(page: page, limit: 50);
    for (final product in result.items) {
      if (product.stock <= 0) continue;
      final detail = await repo.fetchProductDetails(product.id);
      if ((detail.options ?? const []).isEmpty) return product;
    }
    if (!result.hasMore) break;
  }
  throw StateError('لا يوجد منتج متوفر في المخزون بلا خيارات');
}

/// المسؤول المزروع (`db:seed`) من البيئة نفسها التي زرعته — لا بيانات ثابتة.
({String phone, String password})? _seedAdmin() {
  final phone = Platform.environment['SEED_ADMIN_PHONE'] ?? '';
  final password = Platform.environment['SEED_ADMIN_PASSWORD'] ?? '';
  if (phone.isEmpty || password.isEmpty) return null;
  return (phone: phone, password: password);
}
