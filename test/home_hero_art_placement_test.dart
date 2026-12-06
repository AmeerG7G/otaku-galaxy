// موضع صورة بنر البطل وحجمها كما يحفظهما المسؤول من محرّر اللوحة (هجرة 101).
//
// [CRITICAL] النموذج نِسَبٌ لا بكسلات، والمعادلة نفسها في معاينة اللوحة
// (`admin/src/components/heroArtGeometry.ts`):
// - العرض ≤ عرض صندوق الرسم (الصندوق يبدأ بعد عمود النصّ) — لا تشويه ولا
//   دخول تحت النصّ.
// - `x`: نسبةٌ من المساحة الحرّة مقيسةً من جهة النهاية (اليسار في RTL).
// - `y`: مركز الصورة عند `y` × ارتفاع الصندوق.
// - `scale`: مضاعِف الارتفاع الأساسي (١٦٨).
// وبلا موضعٍ محفوظ (`null`) يبقى الرسم الافتراضي كما كان حرفياً.

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/core/design_system/design_system.dart';
import 'package:otaku_galaxy/core/l10n/locale_scope.dart';
import 'package:otaku_galaxy/features/home/presentation/widgets/home_compositions.dart';
import 'package:otaku_galaxy/features/products/domain/entities/banner.dart' as model;
import 'package:otaku_galaxy/features/settings/presentation/cubit/locale_cubit.dart';

import 'support/fake_network_image.dart';
import 'support/render_harness.dart';

const _img = 'https://fixture.test/uploads/banner/hero-placement.png';

/// الصورة 29: ٤٤٠ × ٤٦٤ تقريباً — نسبةٌ قريبة من المربّع.
const _asset = 'assets/art/characters/29.png';

model.Banner _hero({model.BannerArtPlacement? placement}) => model.Banner(
  id: 'hero',
  imageUrl: _img,
  titleAr: 'اكتشف، اجمع، واستمتع!',
  placement: 'hero',
  artPlacement: placement,
);

Future<void> _pump(
  WidgetTester tester, {
  required model.Banner banner,
  Size size = const Size(412, 892),
  TextDirection direction = TextDirection.rtl,
  AppLanguage language = AppLanguage.arabic,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  await tester.runAsync(
    () => cacheNetworkImage(_img, projectAssetBytes(_asset)),
  );
  await tester.pumpWidget(
    MaterialApp(
      theme: AppTheme.light,
      home: MediaQuery(
        data: MediaQueryData(size: size),
        child: LocaleScope(
          language: language,
          child: Directionality(
            textDirection: direction,
            child: Scaffold(
              body: ListView(
                children: [HomeHeroCard(onShop: () {}, banner: banner)],
              ),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.runAsync(() async {
    await Future<void>.delayed(const Duration(milliseconds: 200));
  });
  await tester.pump();
}

Rect _box(WidgetTester tester) =>
    tester.getRect(find.byKey(HomeHeroCard.artBoxKey));

Rect _painted(WidgetTester tester) => tester.getRect(
  find.descendant(
    of: find.byType(HomeHeroCard),
    matching: find.byType(RawImage),
  ),
);

double _aspect(WidgetTester tester) {
  final raw = tester.widget<RawImage>(
    find.descendant(
      of: find.byType(HomeHeroCard),
      matching: find.byType(RawImage),
    ),
  );
  return raw.image!.width / raw.image!.height;
}

void main() {
  setUpAll(loadProjectFonts);

  group('قراءة الموضع من الخادم', () {
    test('الموضع الصالح يُقرأ كما هو', () {
      final banner = model.Banner.fromJson({
        'id': 'h',
        'placement': 'hero',
        'artPlacement': {'x': 0.25, 'y': 0.6, 'scale': 1.35},
      });
      expect(
        banner.artPlacement,
        const model.BannerArtPlacement(x: 0.25, y: 0.6, scale: 1.35),
      );
    });

    test('الغياب و`null` = الرسم الافتراضي', () {
      expect(model.Banner.fromJson({'id': 'h'}).artPlacement, isNull);
      expect(
        model.Banner.fromJson({'id': 'h', 'artPlacement': null}).artPlacement,
        isNull,
      );
    });

    for (final bad in <Object?>[
      {'x': 1.2, 'y': 0.5, 'scale': 1},
      {'x': 0.5, 'y': -0.1, 'scale': 1},
      {'x': 0.5, 'y': 0.5, 'scale': 0.2},
      {'x': 0.5, 'y': 0.5, 'scale': 3},
      {'x': '0.5', 'y': 0.5, 'scale': 1},
      {'x': 0.5, 'y': 0.5},
      'x=0.5',
    ]) {
      test('ردٌّ تالف لا يكسر الرئيسية: $bad ← الافتراضي', () {
        expect(
          model.Banner.fromJson({'id': 'h', 'artPlacement': bad}).artPlacement,
          isNull,
        );
      });
    }
  });

  group('[CRITICAL] بلا موضعٍ محفوظ — الرسم القديم حرفياً', () {
    testWidgets('لا تخطيط موضع، والإزاحة ١٥٪ كما كانت', (tester) async {
      await _pump(tester, banner: _hero());
      expect(find.byType(CustomSingleChildLayout), findsNothing);
      final translation = tester.widget<FractionalTranslation>(
        find.descendant(
          of: find.byType(HomeHeroCard),
          matching: find.byType(FractionalTranslation),
        ),
      );
      expect(translation.translation, const Offset(0, HomeHeroCard.imageDrop));
      expect(tester.takeException(), isNull);
    });
  });

  group('[CRITICAL] الموضع المحفوظ يُطبَّق', () {
    const sizes = {
      'هاتف صغير': Size(320, 640),
      'هاتف': Size(412, 892),
      'لوح عرضي': Size(1194, 834),
    };
    for (final entry in sizes.entries) {
      for (final direction in TextDirection.values) {
        final label = '${entry.key} — ${direction.name}';

        testWidgets('$label — x=0: ملتصقةٌ بجهة النهاية، موسَّطة', (
          tester,
        ) async {
          await _pump(
            tester,
            size: entry.value,
            direction: direction,
            banner: _hero(
              placement: const model.BannerArtPlacement(
                x: 0,
                y: 0.5,
                scale: 1,
              ),
            ),
          );
          final box = _box(tester);
          final art = _painted(tester);
          // النهاية = اليسار في RTL واليمين في LTR.
          if (direction == TextDirection.rtl) {
            expect(art.left, closeTo(box.left, 0.5));
          } else {
            expect(art.right, closeTo(box.right, 0.5));
          }
          expect(art.center.dy, closeTo(box.center.dy, 0.5));
          // ١٦٨ أو ما يتّسع له عرض الصندوق بنسبة الصورة — أيّهما أصغر.
          final aspect = _aspect(tester);
          final expected = 168 < box.width / aspect ? 168 : box.width / aspect;
          expect(art.height, closeTo(expected, 0.5));
          expect(art.width / art.height, closeTo(aspect, 0.01));
          expect(tester.takeException(), isNull);
        });

        testWidgets('$label — x=1: ملتصقةٌ بحدّ النصّ ولا تدخل تحته', (
          tester,
        ) async {
          await _pump(
            tester,
            size: entry.value,
            direction: direction,
            banner: _hero(
              placement: const model.BannerArtPlacement(
                x: 1,
                y: 0,
                scale: 1,
              ),
            ),
          );
          final box = _box(tester);
          final art = _painted(tester);
          if (direction == TextDirection.rtl) {
            expect(art.right, closeTo(box.right, 0.5));
          } else {
            expect(art.left, closeTo(box.left, 0.5));
          }
          // y=0: المركز على حافّة الصندوق العليا (النصف الأعلى تقصّه البطاقة).
          expect(art.center.dy, closeTo(box.top, 0.5));
          expect(art.width, lessThanOrEqualTo(box.width + 0.5));
          expect(tester.takeException(), isNull);
        });
      }
    }

    testWidgets('الحجم يضاعف الارتفاع ويحفظ النسبة', (tester) async {
      await _pump(
        tester,
        size: const Size(1194, 834),
        banner: _hero(
          placement: const model.BannerArtPlacement(x: 0, y: 0.5, scale: 1.5),
        ),
      );
      final art = _painted(tester);
      expect(art.height, closeTo(168 * 1.5, 0.5));
      expect(art.width / art.height, closeTo(_aspect(tester), 0.01));
      expect(tester.takeException(), isNull);
    });

    testWidgets('الصورة الأعرض من الصندوق تُصغَّر متناسبةً لا تُقصّ أفقياً', (
      tester,
    ) async {
      // ٣٢٠: الصندوق أضيق من ٢٠٠٪ × ١٦٨ × النسبة.
      await _pump(
        tester,
        size: const Size(320, 640),
        banner: _hero(
          placement: const model.BannerArtPlacement(x: 0.5, y: 0.5, scale: 2),
        ),
      );
      final box = _box(tester);
      final art = _painted(tester);
      expect(art.width, lessThanOrEqualTo(box.width + 0.5));
      expect(art.left, greaterThanOrEqualTo(box.left - 0.5));
      expect(art.right, lessThanOrEqualTo(box.right + 0.5));
      expect(art.height, lessThan(168 * 2));
      expect(art.width / art.height, closeTo(_aspect(tester), 0.01));
      expect(tester.takeException(), isNull);
    });

    testWidgets('x في الوسط يقسم المساحة الحرّة بالنسبة نفسها', (tester) async {
      await _pump(
        tester,
        banner: _hero(
          placement: const model.BannerArtPlacement(x: 0.25, y: 0.75, scale: 0.6),
        ),
      );
      final box = _box(tester);
      final art = _painted(tester);
      final free = box.width - art.width;
      // RTL: النهاية يسار، فالبُعد عن اليسار = ٢٥٪ من المساحة الحرّة.
      expect(art.left - box.left, closeTo(free * 0.25, 0.5));
      expect(art.center.dy, closeTo(box.top + box.height * 0.75, 0.5));
      expect(art.height, closeTo(168 * 0.6, 0.5));
    });

    testWidgets('النصّ لا يتغيّر بالموضع: العنوان باقٍ مرئياً', (tester) async {
      await _pump(
        tester,
        banner: _hero(
          placement: const model.BannerArtPlacement(x: 1, y: 0.5, scale: 2),
        ),
      );
      expect(find.text('اكتشف، اجمع، واستمتع!'), findsOneWidget);
      // أقصى اليمين وأكبر حجم: الصورة لا تتجاوز حدّ الصندوق نحو النصّ (RTL).
      expect(_painted(tester).right, lessThanOrEqualTo(_box(tester).right + 0.5));
      expect(tester.takeException(), isNull);
    });
  });
}
