// عارض صور المنتج بملء الشاشة (تكبير صور المنتج للزبون).
//
// لمس صورة المعرض يفتح العارض على الصورة نفسها من قائمة المعرض نفسها
// بترتيبها؛ التكبير بإصبعين أو بلمستين والسحب داخل المكبَّرة؛ زرّ إغلاقٍ ظاهر
// والرجوع يغلقه كذلك؛ قيد التحميل وفشله لا يُسقطان الشاشة؛ الصورة كاملةً
// بنسبتها (`BoxFit.contain`). تفاعلات المعرض واختيار التصميم داخل صفحة المنتج
// يقيسها `product_image_gallery_test.dart`.

import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/core/design_system/design_system.dart';
import 'package:otaku_galaxy/core/l10n/app_strings.dart';
import 'package:otaku_galaxy/core/l10n/locale_scope.dart';
import 'package:otaku_galaxy/features/product_detail/presentation/widgets/product_image_gallery.dart';
import 'package:otaku_galaxy/features/settings/presentation/cubit/locale_cubit.dart';

import 'support/render_harness.dart';

const _images = [
  'https://cdn.test/front.png',
  'https://cdn.test/back.png',
  'https://cdn.test/design-red.png',
];

final _viewer = find.byKey(const Key('product_image_viewer'));
final _close = find.byKey(const Key('product_image_viewer_close'));
final _counter = find.byKey(const Key('product_image_viewer_counter'));
final _pages = find.byKey(const Key('product_image_viewer_pages'));
Finder _page(int i) => find.byKey(Key('product_image_viewer_page_$i'));
Finder _open(int i) => find.byKey(Key('product_gallery_open_$i'));

/// صور الشبكة تفشل في بيئة الاختبار (HTTP 400) — وهي حالة «فشل التحميل».
void _drainImageErrors(WidgetTester tester) {
  Object? error;
  while ((error = tester.takeException()) != null) {
    if (error is! NetworkImageLoadException) throw error!;
  }
}

Future<void> _settle(WidgetTester tester) async {
  await tester.pumpAndSettle();
  _drainImageErrors(tester);
}

/// المعرض وحده في فتحةٍ بارتفاع صفحة المنتج، تحت `MaterialApp` عربي.
Future<void> _pumpGallery(
  WidgetTester tester, {
  List<String> images = _images,
}) async {
  tester.view.physicalSize = const Size(412, 900);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      theme: AppTheme.light,
      locale: const Locale('ar'),
      supportedLocales: const [Locale('ar')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      builder: (context, child) => LocaleScope(
        language: AppLanguage.arabic,
        child: child ?? const SizedBox.shrink(),
      ),
      home: Scaffold(
        body: Column(
          children: [
            SizedBox(height: 360, child: ProductImageGallery(images: images)),
          ],
        ),
      ),
    ),
  );
  await tester.pump();
  _drainImageErrors(tester);
}

Future<void> _openViewer(WidgetTester tester, int index) async {
  await tester.tap(_open(index));
  await _settle(tester);
}

/// رابط الصورة في صفحة العارض [i].
String _viewerUrl(WidgetTester tester, int i) {
  final image = tester.widget<Image>(
    find.descendant(of: _page(i), matching: find.byType(Image)),
  );
  return (image.image as NetworkImage).url;
}

/// الصفحة الظاهرة في العارض: الوحيدة المبنيّة في منتصف الشاشة.
int _visiblePage(WidgetTester tester) {
  final center = tester.getCenter(_pages);
  for (var i = 0; i < _images.length; i++) {
    final f = _page(i);
    if (f.evaluate().isEmpty) continue;
    if (tester.getRect(f).contains(center)) return i;
  }
  fail('لا صفحة ظاهرة في العارض');
}

double _scaleOf(WidgetTester tester, int page) => tester
    .widget<InteractiveViewer>(
      find.descendant(
        of: _page(page),
        matching: find.byType(InteractiveViewer),
      ),
    )
    .transformationController!
    .value
    .getMaxScaleOnAxis();

ScrollPhysics? _pagePhysics(WidgetTester tester) =>
    tester.widget<PageView>(_pages).physics;

String? _heroUrl(WidgetTester tester) => tester
    .widget<ProductPhotoSlot>(find.byKey(const Key('product_hero_image')))
    .imageUrl;

/// عميل HTTP لا يجيب أبداً — الصورة تبقى «قيد التحميل».
class _PendingHttpClient implements HttpClient {
  @override
  Future<HttpClientRequest> getUrl(Uri url) =>
      Completer<HttpClientRequest>().future;

  @override
  bool autoUncompress = false;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  setUpAll(loadProjectFonts);

  group('فتح العارض', () {
    testWidgets('لمس الصورة يفتح العارض بملء الشاشة على الصورة نفسها', (
      tester,
    ) async {
      await _pumpGallery(tester);
      expect(_viewer, findsNothing);
      await _openViewer(tester, 0);
      expect(_viewer, findsOneWidget);
      expect(_visiblePage(tester), 0);
      expect(_viewerUrl(tester, 0), _images[0]);
      expect(tester.widget<Text>(_counter).data, '1 / 3');
      // يغطّي الشاشة كلها.
      expect(tester.getSize(_viewer), const Size(412, 900));
    });

    testWidgets('صورٌ متعدّدة: يُفتح على الصورة الملموسة بترتيب المعرض نفسه', (
      tester,
    ) async {
      await _pumpGallery(tester);
      // إلى صورة التصميم (الثالثة) في المعرض ثم لمسها.
      await tester.tap(find.byKey(const Key('product_gallery_dot_2')));
      await _settle(tester);
      await _openViewer(tester, 2);
      expect(_visiblePage(tester), 2);
      expect(_viewerUrl(tester, 2), _images[2]);
      expect(tester.widget<Text>(_counter).data, '3 / 3');

      // الترتيب نفسه داخل العارض: السابقة هي الثانية ثم الأولى.
      await tester.fling(_pages, const Offset(-300, 0), 1500);
      await _settle(tester);
      expect(_visiblePage(tester), 1);
      expect(_viewerUrl(tester, 1), _images[1]);
      await tester.fling(_pages, const Offset(-300, 0), 1500);
      await _settle(tester);
      expect(_visiblePage(tester), 0);
      expect(_viewerUrl(tester, 0), _images[0]);
    });

    testWidgets('صورةٌ واحدة: تُفتح بلا عدّاد', (tester) async {
      await _pumpGallery(tester, images: [_images[1]]);
      await _openViewer(tester, 0);
      expect(_viewerUrl(tester, 0), _images[1]);
      expect(_counter, findsNothing);
    });

    testWidgets('منتجٌ بلا صور: لا شيء يُلمس ولا عارض', (tester) async {
      await _pumpGallery(tester, images: const []);
      expect(_open(0), findsNothing);
      await tester.tap(
        find.byKey(const Key('product_hero_image')),
        warnIfMissed: false,
      );
      await _settle(tester);
      expect(_viewer, findsNothing);
    });
  });

  group('إغلاق العارض', () {
    testWidgets('زرّ الإغلاق ظاهر ومسمّى ويعيد إلى المعرض', (tester) async {
      await _pumpGallery(tester);
      await _openViewer(tester, 0);
      final button = tester.widget<IconButton>(_close);
      expect(button.tooltip, AppStrings.arabic('back'));
      expect(
        tester.getSize(_close).width,
        greaterThanOrEqualTo(48),
        reason: 'مساحة لمسٍ كافية',
      );
      await tester.tap(_close);
      await _settle(tester);
      expect(_viewer, findsNothing);
      expect(_heroUrl(tester), _images[0], reason: 'المعرض لم يتحرّك');
    });

    testWidgets('زرّ الرجوع في النظام يغلقه كذلك', (tester) async {
      await _pumpGallery(tester);
      await _openViewer(tester, 0);
      await tester.binding.handlePopRoute();
      await _settle(tester);
      expect(_viewer, findsNothing);
    });

    testWidgets('بعد الإغلاق يعرض المعرض آخر صورةٍ رآها الزبون في العارض', (
      tester,
    ) async {
      await _pumpGallery(tester);
      await _openViewer(tester, 0);
      await tester.fling(_pages, const Offset(300, 0), 1500);
      await _settle(tester);
      await tester.fling(_pages, const Offset(300, 0), 1500);
      await _settle(tester);
      expect(_visiblePage(tester), 2);
      await tester.tap(_close);
      await _settle(tester);
      expect(_heroUrl(tester), _images[2]);
    });
  });

  group('التكبير', () {
    testWidgets(
      'لمستان تكبّران وتوقفان تقليب الصفحات؛ لمستان ثانيةً تعيدانها',
      (tester) async {
        await _pumpGallery(tester);
        await _openViewer(tester, 0);
        expect(_scaleOf(tester, 0), 1);
        expect(_pagePhysics(tester), isA<PageScrollPhysics>());

        final center = tester.getCenter(_page(0));
        await tester.tapAt(center);
        await tester.pump(const Duration(milliseconds: 50));
        await tester.tapAt(center);
        await _settle(tester);
        expect(_scaleOf(tester, 0), closeTo(2.5, 0.01));
        expect(_pagePhysics(tester), isA<NeverScrollableScrollPhysics>());

        // السحب الأفقي أثناء التكبير يحرّك الصورة ولا يقلب الصفحة.
        await tester.drag(_page(0), const Offset(250, 0));
        await _settle(tester);
        expect(_visiblePage(tester), 0);
        expect(_viewer, findsOneWidget);

        await tester.tapAt(center);
        await tester.pump(const Duration(milliseconds: 50));
        await tester.tapAt(center);
        await _settle(tester);
        expect(_scaleOf(tester, 0), closeTo(1, 0.01));
        expect(_pagePhysics(tester), isA<PageScrollPhysics>());
      },
    );

    testWidgets('التكبير بإصبعين ثم التصغير', (tester) async {
      await _pumpGallery(tester);
      await _openViewer(tester, 0);
      final center = tester.getCenter(_page(0));

      Future<void> pinch(double from, double to) async {
        final a = await tester.startGesture(center - Offset(from, 0));
        final b = await tester.startGesture(
          center + Offset(from, 0),
          pointer: 7,
        );
        for (var step = 1; step <= 8; step++) {
          final d = from + (to - from) * step / 8;
          await a.moveTo(center - Offset(d, 0));
          await b.moveTo(center + Offset(d, 0));
          await tester.pump(const Duration(milliseconds: 16));
        }
        await a.up();
        await b.up();
        await _settle(tester);
      }

      await pinch(40, 120);
      expect(_scaleOf(tester, 0), greaterThan(1.5));
      expect(_pagePhysics(tester), isA<NeverScrollableScrollPhysics>());

      await pinch(120, 20);
      expect(
        _scaleOf(tester, 0),
        closeTo(1, 0.01),
        reason: 'لا أصغر من الحجم الأصلي',
      );
      expect(_pagePhysics(tester), isA<PageScrollPhysics>());
    });

    testWidgets('الصورة كاملةً بنسبتها الأصلية — لا قصّ', (tester) async {
      await _pumpGallery(tester);
      await _openViewer(tester, 0);
      final image = tester.widget<Image>(
        find.descendant(of: _page(0), matching: find.byType(Image)),
      );
      expect(image.fit, BoxFit.contain);
    });
  });

  group('التحميل والفشل', () {
    testWidgets(
      'صورةٌ يفشل تحميلها: بديلٌ ظاهر، والعارض يبقى قابلاً للتنقّل والإغلاق',
      (tester) async {
        // كل صور الشبكة تفشل هنا (٤٠٠).
        await _pumpGallery(tester);
        await _openViewer(tester, 0);
        expect(
          find.descendant(
            of: _page(0),
            matching: find.byKey(const Key('product_image_viewer_error')),
          ),
          findsOneWidget,
        );
        await tester.fling(_pages, const Offset(300, 0), 1500);
        await _settle(tester);
        expect(_visiblePage(tester), 1);
        expect(
          find.descendant(
            of: _page(1),
            matching: find.byKey(const Key('product_image_viewer_error')),
          ),
          findsOneWidget,
        );
        await tester.tap(_close);
        await _settle(tester);
        expect(_viewer, findsNothing);
      },
    );

    testWidgets('قيد التحميل: مؤشّرٌ لا فراغ ولا خطأ، والإغلاق متاح', (
      tester,
    ) async {
      imageCache
        ..clear()
        ..clearLiveImages();
      debugNetworkImageHttpClientProvider = _PendingHttpClient.new;
      try {
        await _pumpGallery(tester);
        await tester.tap(_open(0));
        // المؤشّر يدور أبداً فلا `pumpAndSettle`: إطاراتٌ تكفي لانتقال المسار.
        for (var i = 0; i < 10; i++) {
          await tester.pump(const Duration(milliseconds: 200));
        }
        expect(
          find.descendant(
            of: _page(0),
            matching: find.byKey(const Key('product_image_viewer_loading')),
          ),
          findsOneWidget,
        );
        expect(
          find.byKey(const Key('product_image_viewer_error')),
          findsNothing,
        );
        await tester.tap(_close);
        // المؤشّر يدور أبداً فلا `pumpAndSettle`: إطاراتٌ تكفي لانتقال المسار.
        for (var i = 0; i < 10; i++) {
          await tester.pump(const Duration(milliseconds: 200));
        }
        expect(_viewer, findsNothing);
      } finally {
        await tester.pumpWidget(const SizedBox.shrink());
        debugNetworkImageHttpClientProvider = null;
        imageCache
          ..clear()
          ..clearLiveImages();
      }
    });
  });

  group('إتاحة', () {
    testWidgets(
      'صورة المعرض زرٌّ مسمّى لقارئ الشاشة، وصورة العارض مسمّاة برقمها',
      (tester) async {
        final semantics = tester.ensureSemantics();
        await _pumpGallery(tester);
        expect(
          tester.getSemantics(_open(0)),
          matchesSemantics(
            label: AppStrings.arabic('productPhoto'),
            isButton: true,
            hasTapAction: true,
            isFocusable: false,
          ),
        );
        await tester.tap(find.byKey(const Key('product_gallery_dot_1')));
        await _settle(tester);
        await _openViewer(tester, 1);
        expect(
          find.bySemanticsLabel('${AppStrings.arabic('productPhoto')} 2 / 3'),
          findsOneWidget,
        );
        semantics.dispose();
      },
    );
  });
}
