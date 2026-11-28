// رسم البنر الرئيسي داخل بطاقته — لا يخرج من اليسار ولا من الأسفل ولا يُقصّ.
//
// [CRITICAL] كان الرسم `PositionedDirectional(bottom: -12, end: -34)` بلا عرضٍ
// أقصى. في RTL «end» هو اليسار، فكانت ٣٤ بكسل من الشخصية خارج يسار البطاقة
// و١٢ تحت أسفلها، يقصّها `clipBehavior` فلا تُرى أبداً. الطلب: أقلّ يميناً
// وأعلى، والصورة كاملةً داخل البطاقة على كل مقاس.
//
// الحدّ: الرسم في صندوقٍ داخل البطاقة بإزاحة r·(1 − 1/√2) من كل جهة — أصغر
// إزاحةٍ متساوية تُبقي زاوية الصورة داخل انحناء زاوية البطاقة (r = ٣٨).
//
// (2026-10-26) لا بطل مضمَّن ولا شخصية بديلة: البطاقة لبنرٍ نشط، والمقيس هو
// صورة المسؤول نفسها — تُقدَّم بايتاتها (الصورة 29 بأبعادها الحقيقية) عبر
// `serveNetworkImages`، فتبقى الحدود مقيسةً على صورةٍ مفكوكة لا على صندوق.
//
// (2026-10-26، المالك) الصورة تُرسم أنزل بـ`HomeHeroCard.imageDrop` (١٥٪ من
// ارتفاعها) ولا بأس أن تتجاوز حافّة البطاقة. الإزاحة رسمٌ فقط: حدود التخطيط أدناه
// (`_art`) تُقاس على صندوق الصورة قبل الإزاحة، والإزاحة نفسها في مجموعتها.
//
// (2026-11-23، المالك) سقف الصورة ١٫٥ × ١٦٨ = ٢٥٢، ومركزها عند ٤٠٪ من عرض
// البطاقة من اليسار ما اتّسع المكان، وإلا تُدفع حتى تلامس حدّ عمود النصّ. البطاقة
// تطول بقدر ما ترسمه الصورة فعلاً (`HomeHeroCard.minHeightFor`): على اللوح ٢٥٢،
// وعلى الهاتف بصورةٍ عريضة لا شيء (العرض يحدّها قبل الارتفاع). الحدود المقيسة
// قبل التغيير وبعده في مجموعة ذلك التاريخ آخر الملف.

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/core/design_system/design_system.dart';
import 'package:otaku_galaxy/core/l10n/locale_scope.dart';
import 'package:otaku_galaxy/features/home/presentation/widgets/home_compositions.dart';
import 'package:otaku_galaxy/features/products/domain/entities/banner.dart' as model;
import 'package:otaku_galaxy/features/settings/presentation/cubit/locale_cubit.dart';
import 'package:otaku_galaxy/features/visuals/presentation/character_artwork.dart';

import 'support/fake_network_image.dart';
import 'support/render_harness.dart';

/// رابط صورة البنر في الاختبار — يُجاب ببايتات الصورة 29.
const _img = 'https://fixture.test/uploads/banner/hero.png';

const _phones = <String, Size>{
  'هاتف صغير': Size(320, 640),
  'هاتف ٣٦٠': Size(360, 780),
  'هاتف ٣٩٣': Size(393, 852),
  'هاتف': Size(412, 892),
  'هاتف كبير': Size(430, 932),
  'لوح': Size(834, 1112),
};

/// البنر الرئيسي في قاعدة التطوير — عنوانه وبلا عنوانٍ فرعي.
const _devHero = model.Banner(
  id: 'hero',
  imageUrl: _img,
  titleAr: 'اكتشف، اجمع، واستمتع!',
  placement: 'hero',
);

final double _inset = AppDimens.radiusXl * (1 - 0.7071067811865476);

/// بنرٌ بلغتين وسطرٍ ثانٍ — أطول نصّاً من بنر التطوير.
const _bilingualHero = model.Banner(
  id: 'hero-2',
  imageUrl: _img,
  titleAr: 'موسم جديد من\nعالم الأنمي',
  subtitleAr: 'تشكيلة جديدة',
  placement: 'hero',
);

Future<void> _pump(
  WidgetTester tester, {
  bool serve = true,
  required Size size,
  required model.Banner banner,
  double textScale = 1.0,
  AppLanguage language = AppLanguage.arabic,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  if (banner.imageUrl case final url? when serve) {
    await tester.runAsync(
      () => cacheNetworkImage(
        url,
        projectAssetBytes('assets/art/characters/29.png'),
      ),
    );
  }

  await tester.pumpWidget(
    MaterialApp(
      theme: AppTheme.light,
      home: MediaQuery(
        data: MediaQueryData(
          size: size,
          textScaler: TextScaler.linear(textScale),
        ),
        child: LocaleScope(
          language: language,
          child: Directionality(
            textDirection: TextDirection.rtl,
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

Rect _card(WidgetTester tester) => tester.getRect(
  find
      .descendant(
        of: find.byType(HomeHeroCard),
        matching: find.byType(Container),
      )
      .first,
);

/// صندوق صورة البنر في التخطيط — قبل إزاحة الرسم نحو الأسفل.
Rect _art(WidgetTester tester) => tester.getRect(
  find.descendant(
    of: find.byType(HomeHeroCard),
    matching: find.byType(FractionalTranslation),
  ),
);

/// الصورة كما تُرسم — بعد الإزاحة.
Rect _painted(WidgetTester tester) => tester.getRect(
  find.descendant(
    of: find.byType(HomeHeroCard),
    matching: find.byType(RawImage),
  ),
);

/// أبعد ما يصله نصّ البطاقة نحو الرسم (يسار العمود في RTL): نصوصها وخلفيتا
/// الكبسولة والزرّ.
double _textLeft(WidgetTester tester) {
  final hero = find.byType(HomeHeroCard);
  final texts = find.descendant(of: hero, matching: find.byType(RichText));
  final boxes = find.descendant(
    of: hero,
    matching: find.byWidgetPredicate(
      (w) =>
          w is Container &&
          w.decoration is BoxDecoration &&
          (w.decoration! as BoxDecoration).borderRadius ==
              BorderRadius.circular(AppDimens.radiusFull),
    ),
  );
  return [
    for (final e in [...texts.evaluate(), ...boxes.evaluate()])
      (e.renderObject! as RenderBox).localToGlobal(Offset.zero).dx,
  ].reduce((a, b) => a < b ? a : b);
}

void _expectInsideRoundedCard(Rect art, Rect card) {
  final rounded = RRect.fromRectAndRadius(
    card,
    const Radius.circular(AppDimens.radiusXl),
  ).inflate(0.5);
  for (final corner in [
    art.topLeft,
    art.topRight,
    art.bottomLeft,
    art.bottomRight,
  ]) {
    expect(
      rounded.contains(corner),
      isTrue,
      reason: 'زاوية الرسم $corner خارج البطاقة $card — تُقصّ',
    );
  }
}

void main() {
  setUpAll(loadProjectFonts);

  group('[CRITICAL] داخل البطاقة على كل مقاس', () {
    for (final language in AppLanguage.values) {
      for (final entry in _phones.entries) {
        for (final banner in [_devHero, _bilingualHero]) {
          final which = banner == _devHero ? 'بنر التطوير' : 'بنر بلغتين وسطرٍ ثانٍ';
          testWidgets('${language.name} — ${entry.key} — $which', (
            tester,
          ) async {
            await _pump(
              tester,
              size: entry.value,
              banner: banner,
              language: language,
            );
            final card = _card(tester);
            final art = _art(tester);
            expect(art.width, greaterThan(0), reason: 'الرسم لم يُفكّ');

            // لا يخرج من اليسار ولا من الأسفل — لا من البطاقة ولا من الشاشة.
            expect(art.left, greaterThanOrEqualTo(card.left));
            expect(art.bottom, lessThanOrEqualTo(card.bottom));
            expect(art.left, greaterThanOrEqualTo(0));
            expect(art.right, lessThanOrEqualTo(entry.value.width));
            // ولا يُقصّ في الزوايا المدوَّرة.
            _expectInsideRoundedCard(art, card);
            expect(tester.takeException(), isNull);
          });
        }
      }
    }
  });

  group('الموضع: جهة اليسار، وموسَّطٌ عمودياً (STEP 64 §17)', () {
    for (final entry in _phones.entries) {
      testWidgets(
        '${entry.key} — يسار البطاقة، والفراغ فوقه يساوي الفراغ تحته',
        (tester) async {
          await _pump(tester, size: entry.value, banner: _devHero);
          final card = _card(tester);
          final art = _art(tester);

          // [2026-11-23] أفقياً: مركزه عند ٤٠٪ من عرض البطاقة من اليسار —
          // قرب الوسط ومنحرفٌ قليلاً يساراً — ما اتّسع المكان؛ وإلا يُدفع حتى
          // يلامس حدّ عمود النصّ، ولا يتجاوز إزاحة الزاوية يساراً أبداً.
          final centre = card.left +
              HomeHeroCard.artCentreFromEnd * card.width;
          expect(art.left, greaterThanOrEqualTo(card.left + _inset - 0.5));
          if (centre - art.width / 2 >= card.left + _inset &&
              centre + art.width / 2 <= _textLeft(tester)) {
            expect(art.center.dx, closeTo(centre, 0.5));
          } else {
            expect(art.center.dx, lessThan(centre + 0.5));
          }
          // [STEP 64] عمودياً: موسَّط — كان مثبَّتاً في القاع فيبقى فوقه شريطٌ
          // فارغ يكبر مع ارتفاع البطاقة («الشخصية نازلة»).
          expect(art.top - card.top, closeTo(card.bottom - art.bottom, 0.5));
          // [CRITICAL] (2026-10-12) لا يدخل تحت عمود النصّ: يُصغَّر إلى ما
          // يبقى بجواره (كان ١٦٨ دائماً فيقع العنوان على يده وذراعه)، وبارتفاعه
          // الأصلي حيث يتّسع المكان (اللوح).
          expect(art.right, lessThanOrEqualTo(_textLeft(tester) + 0.5));
          expect(art.height, lessThanOrEqualTo(HomeHeroCard.artHeight + 0.5));
          // حيث يتّسع العرض (اللوح) يأخذ الارتفاع كلّه: [artHeight] — والبطاقة
          // تطول له (2026-11-23).
          if (entry.value.width >= 834) {
            expect(art.height, closeTo(HomeHeroCard.artHeight, 0.5));
            expect(card.height, greaterThanOrEqualTo(art.height + 2 * _inset));
          }
        },
      );
    }

    for (final language in AppLanguage.values) {
      for (final scale in const [1.15, 1.3]) {
        testWidgets(
          '[regression] ${language.name} — خطّ ${scale}x: البطاقة أطول والرسم ما يزال في وسطها لا في قاعها',
          (tester) async {
            // مقيس قبل الإصلاح: بطاقة ٢١٠–٢٨٠ والرسم في القاع بفراغ ٣١–١٠١ فوقه.
            await _pump(
              tester,
              size: const Size(393, 852),
              banner: const model.Banner(
                id: 'hero',
                imageUrl: _img,
                // عنوانٌ يلتفّ عند ×١٫١٥ فتطول البطاقة — كان الكردي الأطول يفعل
                // ذلك قبل أن يصير المحتوى عربياً في كل واجهة (2026-11-23).
                titleAr: 'اكتشف عالم الأنمي، اجمع مقتنياتك واستمتع بكل جديد!',
                placement: 'hero',
              ),
              textScale: scale,
              language: language,
            );
            final card = _card(tester);
            final art = _art(tester);
            expect(card.height, greaterThan(200));
            final top = art.top - card.top;
            final bottom = card.bottom - art.bottom;
            expect(
              top,
              closeTo(bottom, 0.5),
              reason: 'فوقه $top وتحته $bottom',
            );
            _expectInsideRoundedCard(art, card);
          },
        );
      }
    }
  });

  test('عمود النصّ ١٩٠ ولا يضيق بنسبة البطاقة — إلا إلى ما بين حشوتيه', () {
    // [CRITICAL] (2026-10-13) عمودٌ بنسبة البطاقة (١٤٣٫٥ عند ٣٢٠) لفّ العنوان
    // سطراً رابعاً عند ×١٫٣ فنزل زرّ «تسوّق الآن» تحت شريط التنقّل.
    expect(HomeHeroCard.textColumnFor(376), 190);
    expect(HomeHeroCard.textColumnFor(284), 190);
    expect(HomeHeroCard.textColumnFor(798), 190);
    expect(HomeHeroCard.textColumnFor(204), 160);
  });

  group('(2026-10-26) الصورة تُرسم أنزل بـ١٥٪ من ارتفاعها — والبطاقة كما هي', () {
    test('النسبة ١٥٪', () => expect(HomeHeroCard.imageDrop, 0.15));

    for (final language in AppLanguage.values) {
      for (final entry in _phones.entries) {
        testWidgets('${language.name} — ${entry.key}', (tester) async {
          await _pump(
            tester,
            size: entry.value,
            banner: _bilingualHero,
            language: language,
          );
          final card = _card(tester);
          final box = _art(tester);
          final painted = _painted(tester);

          // نازلةٌ ١٥٪ من ارتفاعها، بلا تغيّرٍ أفقي ولا في الحجم.
          expect(painted.top - box.top, closeTo(0.15 * box.height, 0.5));
          expect(painted.left, closeTo(box.left, 0.5));
          expect(painted.width, closeTo(box.width, 0.01));
          expect(painted.height, closeTo(box.height, 0.01));
          // رأسها داخل البطاقة، والنصّ ما يزال بجوارها لا فوقها.
          expect(painted.top, greaterThan(card.top));
          expect(painted.right, lessThanOrEqualTo(_textLeft(tester) + 0.5));
          expect(painted.left, greaterThanOrEqualTo(0));
          expect(painted.right, lessThanOrEqualTo(entry.value.width));
          expect(tester.takeException(), isNull);
        });
      }
    }

    testWidgets('الإزاحة رسمٌ فقط: ارتفاع البطاقة لا يتغيّر بها', (tester) async {
      await _pump(tester, size: const Size(393, 852), banner: _devHero);
      final withImage = _card(tester).height;
      await _pump(
        tester,
        size: const Size(393, 852),
        banner: const model.Banner(
          id: 'hero',
          titleAr: 'اكتشف، اجمع، واستمتع!',
          placement: 'hero',
        ),
      );
      expect(_card(tester).height, withImage);
    });
  });

  group('الحدود تحمي حتى حين لا يتّسع المكان', () {
    testWidgets('بطاقة أقصر من الرسم — يُصغَّر ولا يُقصّ', (tester) async {
      // عنوانٌ من سطرٍ واحد على لوحٍ عريض: البطاقة عند حدّها الأدنى (١٧٤)،
      // والرسم ١٦٨ + إزاحتان لا يتّسع — فيُصغَّر إلى المتاح بدل الخروج.
      await _pump(
        tester,
        size: const Size(834, 1112),
        banner: const model.Banner(
          id: 'h',
          imageUrl: _img,
          titleAr: 'عرض',
          subtitleAr: 'جديد',
        ),
      );
      final card = _card(tester);
      final art = _art(tester);
      expect(art.height, lessThanOrEqualTo(card.height - 2 * _inset + 0.5));
      expect(art.top, greaterThanOrEqualTo(card.top + _inset - 0.5));
      _expectInsideRoundedCard(art, card);
      expect(tester.takeException(), isNull);
    });

    testWidgets('بطاقة أضيق من الرسم — لا يتجاوز عرضها', (tester) async {
      // رسم البطل أفقيّ (أعرض من ارتفاعه): عند ١٦٨ ارتفاعاً يزيد عرضه على
      // بطاقةٍ ضيّقة جداً. العرض يُقصر على البطاقة بدل أن يخرج من يمينها.
      await _pump(tester, size: const Size(240, 640), banner: _devHero);
      final card = _card(tester);
      final art = _art(tester);
      expect(art.width, lessThanOrEqualTo(card.width - 2 * _inset + 0.5));
      _expectInsideRoundedCard(art, card);
      expect(tester.takeException(), isNull);
    });

    testWidgets('خطٌّ مكبَّر ١٫٣ — ما يزال داخل البطاقة', (tester) async {
      await _pump(
        tester,
        size: const Size(360, 780),
        banner: _devHero,
        textScale: 1.3,
      );
      _expectInsideRoundedCard(_art(tester), _card(tester));
      expect(tester.takeException(), isNull);
    });

    testWidgets('صورة المسؤول تفشل — لا شخصية بديلة، والبطاقة سليمة', (
      tester,
    ) async {
      // بلا `serveNetworkImages`: `flutter test` يجيب كل طلب شبكة بـ٤٠٠ — المسار
      // نفسه الذي يأخذه جهازٌ بلا اتصال. كان البديل الشخصية 29؛ أُزيل
      // (2026-10-26): لا صورة تُخترع مكان صورة المسؤول.
      await _pump(
        serve: false,
        tester,
        size: const Size(412, 892),
        banner: const model.Banner(
          id: 'h',
          titleAr: 'اكتشف، اجمع، واستمتع!',
          imageUrl: 'https://example.invalid/banner.png',
        ),
      );
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 300)),
      );
      await tester.pump();
      expect(
        find.descendant(
          of: find.byType(HomeHeroCard),
          matching: find.byType(CharacterArtwork),
        ),
        findsNothing,
      );
      expect(
        find.descendant(
          of: find.byType(HomeHeroCard),
          matching: find.byType(RawImage),
        ),
        findsNothing,
      );
      expect(find.text('اكتشف، اجمع، واستمتع!'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });

  group('(2026-11-23) الصورة ١٫٥ ضعف ١٦٨ — والبطاقة تطول بقدر ما ترسمه فقط', () {
    test('السقف ٢٥٢ والمركز ٤٠٪', () {
      expect(HomeHeroCard.artHeight, 252);
      expect(HomeHeroCard.artCentreFromEnd, 0.40);
    });

    test('أدنى ارتفاعٍ للبطاقة يتبع ما يتّسع له الرسم فعلاً', () {
      // صورة لم تُفكّ أو فشلت: لا تطيل البطاقة.
      expect(
        HomeHeroCard.minHeightFor(cardWidth: 376, artStart: 194, aspect: null),
        174,
      );
      // عريضةٌ على الهاتف: العرض يحدّها قبل الارتفاع، فلا تطول البطاقة.
      expect(
        HomeHeroCard.minHeightFor(cardWidth: 376, artStart: 194, aspect: 1.31),
        174,
      );
      // طوليةٌ على الهاتف، وأيّ صورةٍ على اللوح: ٢٥٢ بين إزاحتي الزاوية.
      expect(
        HomeHeroCard.minHeightFor(cardWidth: 376, artStart: 194, aspect: 0.5),
        closeTo(252 + 2 * _inset, 0.01),
      );
      expect(
        HomeHeroCard.minHeightFor(cardWidth: 798, artStart: 194, aspect: 1.65),
        closeTo(252 + 2 * _inset, 0.01),
      );
    });

    testWidgets('اللوح: الرسم ١٫٥ ضعف ما كان (٢٥٢ لا ١٦٨) بعيداً عن النصّ', (
      tester,
    ) async {
      await _pump(tester, size: const Size(834, 1112), banner: _devHero);
      final card = _card(tester);
      final art = _art(tester);
      expect(art.height / 168, closeTo(1.5, 0.005));
      expect(art.right, lessThan(_textLeft(tester)));
      expect(art.center.dx - card.left, closeTo(0.40 * card.width, 0.5));
      _expectInsideRoundedCard(art, card);
    });

    testWidgets('هاتف ٤١٢ بصورةٍ عريضة: البطاقة والرسم كما كانا', (
      tester,
    ) async {
      await _pump(tester, size: const Size(412, 892), banner: _devHero);
      // البنر بلا سطرٍ ثانٍ: البطاقة عند حدّها الأدنى ١٧٤ كما كانت، والصورة
      // يحدّها عرض ما بجوار النصّ (أقلّ من ١٦٨ ارتفاعاً) ملاصقةً له.
      expect(_card(tester).height, closeTo(174, 0.5));
      expect(_art(tester).height, lessThan(168));
      expect(_art(tester).right, closeTo(_textLeft(tester), 0.5));
    });
  });
}
