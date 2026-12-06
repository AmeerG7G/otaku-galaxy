import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';

import '../../core/config/app_config.dart';
import '../../core/design_system/design_system.dart';
import '../../core/di/injection_container.dart' as di;
import '../../core/l10n/locale_scope.dart';
import '../../core/router/app_router.dart';
import '../../features/auth/presentation/cubit/auth_cubit.dart';
import '../../features/auth/presentation/cubit/auth_state.dart';
import '../../features/auth/presentation/gender_required_gate.dart';
import '../../features/auth/presentation/pending_registration_watcher.dart';
import '../../features/cart/presentation/cubit/cart_cubit.dart';
import '../../features/collections/presentation/cubit/collections_cubit.dart';
import '../../features/app_update/data/app_version_repository.dart';
import '../../features/app_update/presentation/force_update_gate.dart';
import '../../features/connectivity/presentation/offline_gate.dart';
import '../../features/main_navigation/presentation/screens/main_navigation_screen.dart';
import '../../features/notifications/presentation/cubit/notifications_cubit.dart';
import '../../features/points/presentation/cubit/points_cubit.dart';
import '../../features/reviews/domain/repositories/review_repository.dart';
import '../../features/reviews/presentation/cubit/reviews_cubit.dart';
import '../../features/favorites/presentation/cubit/favorites_cubit.dart';
import '../../features/settings/presentation/cubit/locale_cubit.dart';
import '../../features/settings/presentation/cubit/theme_cubit.dart';
import '../../features/settings/presentation/cubit/theme_state.dart';
import '../../features/orders/domain/usecases/fetch_order_details_usecase.dart';
import '../../features/orders/domain/usecases/fetch_my_orders_usecase.dart';
import '../../features/orders/domain/usecases/place_order_usecase.dart';
import '../../features/orders/domain/usecases/fetch_checkout_quote_usecase.dart';
import '../../features/products/domain/usecases/fetch_categories_usecase.dart';
import '../../features/products/domain/usecases/fetch_category_products_usecase.dart';
import '../../features/products/domain/usecases/fetch_governorates_usecase.dart';
import '../../features/products/domain/usecases/fetch_home_usecase.dart';
import '../../features/products/domain/usecases/fetch_product_details_usecase.dart';
import '../../features/products/domain/usecases/fetch_products_usecase.dart';
import '../../features/products/domain/usecases/search_products_usecase.dart';
import '../../features/birthday/data/birthday_storage.dart';
import '../../features/notifications/data/push_registrar.dart';

/// جذر التطبيق: يربط الثيم والرواتر والاعتماديات المشتركة.
class OtakuGalaxyApp extends StatelessWidget {
  const OtakuGalaxyApp({super.key, required this.config});

  final AppConfig config;

  @override
  Widget build(BuildContext context) {
    // [CRITICAL] إعداد الموجّه يُبنى مرة واحدة. `config()` يُنشئ محلّل مسارات
    // جديداً في كل نداء، فكان كل تبديل لغة أو مظهر يُخطر `_RouterScope`
    // ومعتمِديه بلا داع — وأي معتمِدٍ يتيم هناك يُسقط التطبيق بشاشة حمراء.
    final routerConfig = di.sl<AppRouter>().routerConfig;
    return MultiRepositoryProvider(
      providers: [
        RepositoryProvider.value(value: di.sl<FetchHomeUsecase>()),
        RepositoryProvider.value(value: di.sl<FetchCategoriesUsecase>()),
        RepositoryProvider.value(value: di.sl<FetchCategoryProductsUsecase>()),
        RepositoryProvider.value(value: di.sl<SearchProductsUsecase>()),
        RepositoryProvider.value(value: di.sl<FetchProductDetailsUsecase>()),
        RepositoryProvider.value(value: di.sl<FetchProductsUsecase>()),
        RepositoryProvider.value(value: di.sl<PlaceOrderUsecase>()),
        RepositoryProvider.value(value: di.sl<FetchCheckoutQuoteUsecase>()),
        RepositoryProvider.value(value: di.sl<FetchMyOrdersUsecase>()),
        RepositoryProvider.value(value: di.sl<FetchOrderDetailsUsecase>()),
        RepositoryProvider.value(value: di.sl<FetchGovernoratesUsecase>()),
        // شاشة المجتمع تقرأ مستودع التقييمات مباشرة.
        RepositoryProvider.value(value: di.sl<ReviewRepository>()),
      ],
      child: MultiBlocProvider(
        providers: [
          BlocProvider<AuthCubit>.value(value: di.sl<AuthCubit>()),
          BlocProvider<CartCubit>.value(value: di.sl<CartCubit>()),
          BlocProvider<FavoritesCubit>.value(value: di.sl<FavoritesCubit>()),
          BlocProvider<ThemeCubit>.value(value: di.sl<ThemeCubit>()),
          BlocProvider<LocaleCubit>.value(value: di.sl<LocaleCubit>()),
          BlocProvider<ReviewsCubit>.value(value: di.sl<ReviewsCubit>()),
          BlocProvider<PointsCubit>.value(value: di.sl<PointsCubit>()),
          BlocProvider<NotificationsCubit>.value(
            value: di.sl<NotificationsCubit>(),
          ),
          BlocProvider<CollectionsCubit>.value(
            value: di.sl<CollectionsCubit>(),
          ),
        ],
        child: BlocListener<AuthCubit, AuthState>(
          // [NOTE]: دورة حياة الجلسة موحّدة هنا: السلة والمفضلة خاصيتا
          // حساب فقط — عند الدخول تُحمَّلان من الخادم، وعند الخروج تُمسحان
          // محلياً (لا سلة زائر). التصفح كزائر مسموح للتصفح فقط؛ الشاشات
          // التي تحتاج حساباً تعرض دعوة تسجيل الدخول عند الحاجة.
          //
          // [CRITICAL] الانتقال بين **أنواع** الحالة وحده يهمّ هنا: تحديث
          // الملف الشخصي (اسم، صورة، لغة) يُصدر `AuthAuthenticated` جديدة
          // لكنه ليس دخولاً — إعادة تشغيل هذه الكتلة عنده كانت تعيد تسجيل
          // الجهاز وتحميل كل شيء مع كل تبديل لغة.
          listenWhen: (previous, current) =>
              previous.runtimeType != current.runtimeType,
          listener: (context, state) {
            if (state is AuthAuthenticated) {
              // إن كان المستخدم زائراً طلب تبويباً محمياً قبل الدخول
              // (السلة/الحساب) ننقله إليه الآن — «يصل إلى ما كان يريده».
              final pending = pendingProtectedTab;
              pendingProtectedTab = null;
              if (pending != null) {
                mainNavIndex.value = pending.clamp(0, MainTab.count - 1);
              }
              di.sl<CartCubit>().load();
              di.sl<FavoritesCubit>().load();
              // حالة عيد الميلاد تُقرأ من الخادم لكل حساب على حدة.
              di.sl<BirthdayStorage>().refresh();
              di.sl<NotificationsCubit>().load();
              di.sl<PointsCubit>().load();
              // تقييمات الحساب تغذّي لافتتَي «صورتك قيد المراجعة» و«لم تُقبل»
              // في المجتمع؛ كانت تُحمَّل في `initState` شاشة المجتمع فقط — أي
              // قبل استعادة الجلسة في الإقلاع البارد — فتبقى خاويةً أو قديمة.
              di.sl<ReviewsCubit>().load();
              // ربط الجهاز بالحساب للإشعارات الفورية. لا يُنتظر: طلب الإذن
              // وجلب الرمز لا يجوز أن يؤخّرا دخول المستخدم، والفشل صامت
              // (الإشعار الفوري تحسين لا شرط).
              unawaited(di.sl<PushRegistrar>().onLogin());
            } else if (state is AuthUnauthenticated) {
              // كل ما يخص الحساب يُمسح فوراً حتى لا يظهر لحساب آخر، ويعود
              // التبويب إلى الرئيسية فلا يبقى الزائر على تبويب محمي بعد خروجه.
              pendingProtectedTab = null;
              mainNavIndex.value = MainTab.home;
              // إلغاء تسجيل الجهاز يحدث في `AuthCubit.logout` قبل مسح التوكن
              // (`beforeLogout`). هنا يبقى لخروج الـ401: يوقف متابعة تدوير
              // الرمز وينسى الرمز الحالي — وفي الخروج العادي لا يفعل شيئاً.
              unawaited(di.sl<PushRegistrar>().onLogout());
              di.sl<CartCubit>().clear();
              di.sl<FavoritesCubit>().clear();
              di.sl<BirthdayStorage>().clear();
              di.sl<PointsCubit>().clear();
              di.sl<NotificationsCubit>().clear();
              di.sl<CollectionsCubit>().clear();
              di.sl<ReviewsCubit>().clear();
            }
          },
          child: BlocBuilder<LocaleCubit, AppLanguage>(
            builder: (context, language) =>
                BlocBuilder<ThemeCubit, ThemeState>(
            builder: (context, themeState) {
              return MaterialApp.router(
                title: config.appName,
                debugShowCheckedModeBanner: false,
                theme: AppTheme.light,
                darkTheme: AppTheme.dark,
                themeMode:
                    themeState.isDark ? ThemeMode.dark : ThemeMode.light,
                // [NOTE]: تبديل فوري بدون وميض رمادي بين المظهرين.
                themeAnimationDuration: Duration.zero,
                themeAnimationCurve: Curves.linear,
                // العربية والكردية كلتاهما RTL — الاتجاه ثابت بينهما.
                locale: language.locale,
                supportedLocales: AppLanguage.values.map((l) => l.locale),
                localizationsDelegates: const [
                  GlobalMaterialLocalizations.delegate,
                  GlobalWidgetsLocalizations.delegate,
                  GlobalCupertinoLocalizations.delegate,
                ],
                // الكردية (ckb) بلا حزمة ترجمة في Flutter — نُبقي تعريبات
                // Material العربية كأقرب بديل بدل الرجوع للإنجليزية.
                localeResolutionCallback: (locale, supported) =>
                    const Locale('ar'),
                // حاجز الاتصال يغلّف كل الشاشات — زائر أو مسجّل أو عائد،
                // بلا استثناء؛ لا محتوى فارغ أوفلاين.
                // [CRITICAL] ترتيب الحاجزين مقصود: إجبار التحديث **فوق**
                // كل شيء بما فيه حاجز الاتصال والرواتر. حين يجب التحديث
                // لا يُبنى الرواتر أصلاً، فلا مسار ولا رابط عميق ولا وضع
                // زائر يصل إلى شيء. وحاجز الاتصال يبقى تحته كما كان.
                // [CRITICAL] أسلوب أشرطة النظام يُطبَّق هنا لا عند الإقلاع:
                // هذا الموضع فوق الرواتر والأوراق والحوارات وكل حاجز، فيسري
                // على **كل** شاشة بلا استثناء ويتبدّل مع تبدّل المظهر. ضبطه
                // مرة واحدة في `bootstrap` كان يترك الشريط أبيض في الوضع
                // الداكن وأيقونات الحالة داكنةً على خلفية داكنة.
                // [CRITICAL] `LocaleScope` هنا — فوق الموجّه والأوراق والحوارات
                // — هو ما يجعل تبديل اللغة يعيد رسم كل شاشة قرأت نصّاً، لا
                // `BlocBuilder<LocaleCubit>` وحده: إعادة بناء `MaterialApp`
                // لا تعيد بناء المسارات المركّبة. انظر `locale_scope.dart`.
                builder: (context, child) => LocaleScope(
                  language: language,
                  child: AnnotatedRegion<SystemUiOverlayStyle>(
                    value: otakuSystemOverlay(
                      themeState.isDark ? Brightness.dark : Brightness.light,
                    ),
                    child: ForceUpdateGate(
                      repository: di.sl<AppVersionRepository>(),
                      child: OfflineGate(
                        // [D5] حاجز إكمال الجنس تحت حاجز الاتصال: بلا شبكة لا
                        // حفظ، فحاجز الاتصال يُقدَّم عليه.
                        child: GenderRequiredGate(
                          // الدخول التلقائي بعد موافقة الإدارة حين يعود
                          // الزبون إلى التطبيق — فوق الموجّه ليصل أيّ شاشة.
                          child: PendingRegistrationWatcher(
                            onApproved: () => di.sl<AppRouter>().replaceAll([
                              const MainNavigationRoute(),
                            ]),
                            onSignIn: () =>
                                di.sl<AppRouter>().push(const LoginRoute()),
                            child: child ?? const SizedBox.shrink(),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
                routerConfig: routerConfig,
              );
            },
                ),
          ),
        ),
      ),
    );
  }
}
