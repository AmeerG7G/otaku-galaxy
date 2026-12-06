// التصميم الحرّ للبنر (STEP 93، هجرة 105).
//
// - جدول الحالات المشترك مع الخادم واللوحة
//   (`test/fixtures/banner_layout_vectors.json`): الثلاثة يتّفقون على الصالح
//   والمرفوض.
// - قرار المالك (2026-12-03، المراجعة الثانية): النصّ يجوز أن يغطّي الصورة أو
//   يقع خلفها — الطبقة `z` تحدّد من يُرسم فوق مَن.
// - الرسم: البطاقة بنسبة لوحتها على عرضها الفعلي، وكل عنصرٍ حيث وضعه المسؤول
//   مكبَّراً بالنسبة نفسها، والنصّ لا يخرج من صندوقه بأي لغةٍ أو مقياس خطّ.
// - التوافق: بنرٌ بلا تصميم (أو بتصميمٍ لا يصلح) يُرسم بالشكل القائم حرفياً.

import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/core/design_system/design_system.dart';
import 'package:otaku_galaxy/core/l10n/locale_scope.dart';
import 'package:otaku_galaxy/features/home/presentation/widgets/banner_composition.dart';
import 'package:otaku_galaxy/features/home/presentation/widgets/home_compositions.dart';
import 'package:otaku_galaxy/features/products/domain/entities/banner.dart' as model;
import 'package:otaku_galaxy/features/settings/presentation/cubit/locale_cubit.dart';

import 'support/fake_network_image.dart';
import 'support/render_harness.dart';

const _img = 'https://fixture.test/uploads/banner/layout.png';
const _asset = 'assets/art/characters/29.png';

Map<String, dynamic> get _vectors => jsonDecode(
  File('test/fixtures/banner_layout_vectors.json').readAsStringSync(),
) as Map<String, dynamic>;

/// تصميمٌ للبطل: الشخصية يساراً كبيرةً تتجاوز الحافّة، والعنوان ملاصقٌ لها،
/// والكبسولة فوق الزرّ — طبقاتٌ غير مرتّبة بترتيب الأنواع.
const Map<String, Object> _heroLayout = {
  'version': 1,
  'elements': [
    {'kind': 'cta', 'x': 220, 'y': 150, 'w': 130, 'h': 36, 'z': 3, 'fontSize': 12.5, 'align': 'center'},
    {'kind': 'image', 'x': -30, 'y': -20, 'w': 200, 'h': 240, 'z': 0, 'aspect': 0.948, 'fit': 'contain'},
    {'kind': 'title', 'x': 170, 'y': 46, 'w': 190, 'h': 90, 'z': 2, 'fontSize': 26, 'align': 'right'},
    {'kind': 'subtitle', 'x': 250, 'y': 14, 'w': 110, 'h': 26, 'z': 1, 'fontSize': 10.5, 'align': 'center'},
  ],
};

const Map<String, Object> _promoLayout = {
  'version': 1,
  'elements': [
    {'kind': 'image', 'x': 110, 'y': 4, 'w': 84, 'h': 104, 'z': 0, 'aspect': 0.948, 'fit': 'contain'},
    {'kind': 'title', 'x': 10, 'y': 16, 'w': 100, 'h': 50, 'z': 1, 'fontSize': 16, 'align': 'left'},
    {'kind': 'subtitle', 'x': 10, 'y': 72, 'w': 100, 'h': 20, 'z': 1, 'fontSize': 11.5, 'align': 'left'},
  ],
};

model.Banner _banner(String placement, Map<String, Object>? layout) =>
    model.Banner.fromJson({
      'id': placement,
      'imageUrl': _img,
      'titleAr': 'اكتشف، اجمع، واستمتع بعالم الأنمي كلّه!',
      'subtitleAr': 'عرض الموسم',
      'placement': placement,
      'layout': layout,
    });

Future<void> _pump(
  WidgetTester tester,
  Widget child, {
  Size size = const Size(412, 892),
  AppLanguage language = AppLanguage.arabic,
  double textScale = 1.0,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  await tester.runAsync(() => cacheNetworkImage(_img, projectAssetBytes(_asset)));
  await tester.pumpWidget(
    MaterialApp(
      theme: AppTheme.light,
      home: MediaQuery(
        data: MediaQueryData(size: size, textScaler: TextScaler.linear(textScale)),
        child: LocaleScope(
          language: language,
          child: Directionality(
            textDirection: TextDirection.rtl,
            child: Scaffold(body: ListView(children: [child])),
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

Rect _elementRect(WidgetTester tester, model.BannerElementKind kind) =>
    tester.getRect(find.byKey(BannerComposition.elementKey(kind)));

/// حدود الحبر الفعلي لنصّ عنصر: صندوق فقرته بعد تصغير `FittedBox`.
Rect _inkRect(WidgetTester tester, model.BannerElementKind kind) {
  final paragraph = tester.renderObject<RenderParagraph>(
    find.descendant(
      of: find.byKey(BannerComposition.elementKey(kind)),
      matching: find.byType(RichText),
    ),
  );
  final topLeft = paragraph.localToGlobal(Offset.zero);
  final bottomRight = paragraph.localToGlobal(
    paragraph.size.bottomRight(Offset.zero),
  );
  return Rect.fromPoints(topLeft, bottomRight);
}

bool _inside(Rect inner, Rect outer) =>
    inner.left >= outer.left - 0.5 &&
    inner.top >= outer.top - 0.5 &&
    inner.right <= outer.right + 0.5 &&
    inner.bottom <= outer.bottom + 0.5;

void main() {
  setUpAll(loadProjectFonts);

  group('جدول الحالات المشترك', () {
    final vectors = _vectors;
    test('اللوحتان كما في الجدول', () {
      final canvas = vectors['canvas'] as Map<String, dynamic>;
      Size size(String key) {
        final c = canvas[key] as Map<String, dynamic>;
        return Size((c['width'] as num).toDouble(), (c['height'] as num).toDouble());
      }

      expect(size('hero'), model.BannerLayout.heroCanvas);
      expect(size('promo'), model.BannerLayout.promoCanvas);
    });

    for (final raw in vectors['cases'] as List<dynamic>) {
      final c = raw as Map<String, dynamic>;
      test(c['name'], () {
        final layout = model.BannerLayout.tryParse(c['layout'], c['placement'] as String);
        expect(layout != null, c['valid'], reason: 'valid');
      });
    }
  });

  group('القراءة من الخادم', () {
    test('خادمٌ أقدم بلا المفتاح، أو null ← لا تصميم', () {
      expect(model.Banner.fromJson({'id': 'h', 'placement': 'hero'}).layout, isNull);
      expect(_banner('hero', null).layout, isNull);
    });

    test('تصميم البطل على بنرٍ ترويجي لا يصلح ← الشكل القائم', () {
      expect(_banner('promo', _heroLayout).layout, isNull);
      expect(_banner('hero', _heroLayout).layout, isNotNull);
    });

    test('مفتاحٌ مجهول أو طبقةٌ كسرية ← null لا استثناء', () {
      final elements = (_heroLayout['elements']! as List).cast<Map<String, Object>>();
      for (final bad in [
        {..._heroLayout, 'elements': [{...elements[2], 'color': 'red'}]},
        {..._heroLayout, 'elements': [{...elements[2], 'z': 1.5}]},
        // المفتاح المتقاعد (حدود الشخصية) — مجهولٌ الآن.
        {..._heroLayout, 'elements': [{...elements[1], 'content': {'left': 0, 'top': 0, 'right': 1, 'bottom': 1}}]},
        {..._heroLayout, 'elements': 'title'},
        {'version': 2, 'elements': elements},
      ]) {
        expect(_banner('hero', bad).layout, isNull, reason: '$bad');
      }
    });
  });

  group('البطل بالتصميم الحرّ', () {
    for (final (width, language, scale) in [
      (412.0, AppLanguage.arabic, 1.0),
      (320.0, AppLanguage.arabic, 1.3),
      (375.0, AppLanguage.kurdish, 1.3),
      (800.0, AppLanguage.arabic, 1.0),
    ]) {
      testWidgets('عرض $width، ${language.code}، خطّ ×$scale: نسبة اللوحة والعناصر حيث وُضعت', (tester) async {
        final banner = _banner('hero', _heroLayout);
        await _pump(
          tester,
          HomeHeroCard(onShop: () {}, banner: banner),
          size: Size(width, 892),
          language: language,
          textScale: scale,
        );
        expect(find.byKey(HomeHeroCard.artBoxKey), findsNothing);
        final card = tester.getRect(find.byKey(HomeHeroCard.layoutCardKey));
        expect(card.width, closeTo(width - 36, 0.01));
        // الارتفاع بنسبة اللوحة — لا يتبع النصّ ولا مقياس الخطّ.
        expect(card.height, closeTo(card.width * 197 / 376, 0.01));
        final s = card.width / 376;

        for (final el in banner.layout!.elements) {
          final r = _elementRect(tester, el.kind);
          expect(r.left, closeTo(card.left + el.x * s, 0.01), reason: el.kind.name);
          expect(r.top, closeTo(card.top + el.y * s, 0.01), reason: el.kind.name);
          expect(r.width, closeTo(el.w * s, 0.01), reason: el.kind.name);
          expect(r.height, closeTo(el.h * s, 0.01), reason: el.kind.name);
        }

        // حبر كل نصٍّ داخل صندوقه بكل لغةٍ ومقياس — فالمعاينة تطابق التطبيق.
        for (final kind in [
          model.BannerElementKind.title,
          model.BannerElementKind.subtitle,
          model.BannerElementKind.cta,
        ]) {
          final ink = _inkRect(tester, kind);
          expect(_inside(ink, _elementRect(tester, kind)), isTrue, reason: '${kind.name} $ink');
        }
        expect(tester.takeException(), isNull);
      });
    }

    testWidgets('ترتيب الرسم = الطبقات (الأدنى أولاً)', (tester) async {
      await _pump(tester, HomeHeroCard(onShop: () {}, banner: _banner('hero', _heroLayout)));
      final stack = tester.widget<Stack>(
        find.descendant(of: find.byType(BannerComposition), matching: find.byType(Stack)).first,
      );
      expect(stack.children.map((w) => (w.key! as ValueKey<String>).value).toList(), [
        'banner-layout-image',
        'banner-layout-subtitle',
        'banner-layout-title',
        'banner-layout-cta',
      ]);
    });

    for (final (label, titleZ, imageZ, order) in [
      ('النصّ أمام الصورة', 2, 0, ['banner-layout-image', 'banner-layout-title']),
      ('النصّ خلف الصورة', 0, 2, ['banner-layout-title', 'banner-layout-image']),
    ]) {
      testWidgets('[CRITICAL] تداخلٌ مقصود — $label: يُقبل ويُرسم بطبقاته', (tester) async {
        final layout = {
          'version': 1,
          'elements': [
            {'kind': 'image', 'x': 10, 'y': 0, 'w': 180, 'h': 197, 'z': imageZ, 'aspect': 0.8, 'fit': 'contain'},
            {'kind': 'title', 'x': 40, 'y': 60, 'w': 130, 'h': 60, 'z': titleZ, 'fontSize': 24, 'align': 'center'},
          ],
        };
        final banner = _banner('hero', layout);
        expect(banner.layout, isNotNull, reason: 'التداخل ليس سبباً للرجوع للشكل القائم');
        await _pump(tester, HomeHeroCard(onShop: () {}, banner: banner));
        final stack = tester.widget<Stack>(
          find.descendant(of: find.byType(BannerComposition), matching: find.byType(Stack)).first,
        );
        expect(stack.children.map((w) => (w.key! as ValueKey<String>).value).toList(), order);
        // العنوان مرسومٌ داخل صندوق الصورة فعلاً.
        final title = _elementRect(tester, model.BannerElementKind.title);
        final image = _elementRect(tester, model.BannerElementKind.image);
        expect(_inside(title, image), isTrue, reason: '$title ⊄ $image');
        expect(tester.takeException(), isNull);
      });
    }

    test('aspect اختياري — تلميحٌ للمحرّر لا شرطٌ للرسم', () {
      final layout = {
        'version': 1,
        'elements': [
          {'kind': 'image', 'x': 0, 'y': 0, 'w': 120, 'h': 120, 'z': 0},
        ],
      };
      expect(_banner('hero', layout).layout, isNotNull);
    });

    testWidgets('العنصر المخفي والنصّ الغائب لا يُرسمان؛ البطاقة كلّها تفتح التسوّق', (tester) async {
      final elements = (_heroLayout['elements']! as List).cast<Map<String, Object>>();
      final layout = {
        ..._heroLayout,
        'elements': [
          for (final e in elements) e['kind'] == 'cta' ? {...e, 'hidden': true} : e,
        ],
      };
      var shopped = 0;
      final banner = model.Banner.fromJson({
        'id': 'h',
        'imageUrl': _img,
        'titleAr': 'عنوان',
        'placement': 'hero',
        'layout': layout,
      });
      await _pump(tester, HomeHeroCard(onShop: () => shopped++, banner: banner));
      expect(find.byKey(BannerComposition.elementKey(model.BannerElementKind.cta)), findsNothing);
      expect(find.byKey(BannerComposition.elementKey(model.BannerElementKind.subtitle)), findsNothing);
      expect(find.byKey(BannerComposition.elementKey(model.BannerElementKind.title)), findsOneWidget);
      await tester.tap(find.byKey(HomeHeroCard.layoutCardKey));
      expect(shopped, 1);
    });

    testWidgets('[CRITICAL] بلا تصميم: الشكل القائم كما هو', (tester) async {
      await _pump(tester, HomeHeroCard(onShop: () {}, banner: _banner('hero', null)));
      expect(find.byKey(HomeHeroCard.layoutCardKey), findsNothing);
      expect(find.byType(BannerComposition), findsNothing);
      expect(find.byKey(HomeHeroCard.artBoxKey), findsOneWidget);
    });
  });

  group('الشريط الترويجي بالتصميم الحرّ', () {
    for (final scale in [1.0, 1.3]) {
      testWidgets('خطّ ×$scale: البطاقة بارتفاع الصفّ وبنسبة لوحتها، بجوار بطاقةٍ قائمة', (tester) async {
        await _pump(
          tester,
          HomePromoRail(
            onTap: () {},
            banners: [_banner('promo', _promoLayout), _banner('promo', null)],
          ),
          textScale: scale,
        );
        final height = HomePromoRail.cardHeightFor(scale);
        final card = tester.getRect(find.byKey(const Key('home-promo-layout-card')));
        expect(card.height, closeTo(height, 0.01));
        expect(card.width, closeTo(196 * height / 112, 0.01));
        final s = height / 112;
        final title = _elementRect(tester, model.BannerElementKind.title);
        expect(title.left, closeTo(card.left + 10 * s, 0.01));
        expect(title.width, closeTo(100 * s, 0.01));
        expect(_inside(_inkRect(tester, model.BannerElementKind.title), title), isTrue);
        expect(tester.takeException(), isNull);
      });
    }
  });
}
