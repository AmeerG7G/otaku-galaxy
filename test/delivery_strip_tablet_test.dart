// بطاقة التوصيل على الشاشات العريضة (آيباد): الرسم 11 وطبقته العلوية يجب أن
// يستندا إلى الحافة نفسها. كانت البطاقة تنكمش إلى عرض نصّها داخل الـStack
// الخارجي العريض، فيثبت الرسم بجوار النص وتنجرف الطبقة العلوية إلى حافة الشاشة.

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/core/design_system/design_system.dart';
import 'package:otaku_galaxy/core/l10n/locale_scope.dart';
import 'package:otaku_galaxy/features/home/presentation/widgets/home_compositions.dart';
import 'package:otaku_galaxy/features/settings/presentation/cubit/locale_cubit.dart';
import 'package:otaku_galaxy/features/visuals/domain/visual_slot.dart';
import 'package:otaku_galaxy/features/visuals/presentation/character_artwork.dart';

import 'support/render_harness.dart';

// [CRITICAL] داخل sliver كما في الرئيسية: هو ما يفرض العرض الكامل على الشريط.
// تحت قيودٍ مرنة (Scaffold/SingleChildScrollView مباشرةً) ينكمش الشريط كلّه مع
// البطاقة فيتطابق الرسمان ويختفي العطب.
Widget _app(AppLanguage language) => MaterialApp(
  theme: AppTheme.light,
  locale: const Locale('ar'),
  builder: (context, child) => LocaleScope(
    language: language,
    child: Directionality(textDirection: TextDirection.rtl, child: child!),
  ),
  home: const Scaffold(
    body: CustomScrollView(
      slivers: [SliverToBoxAdapter(child: DeliveryAssuranceStrip())],
    ),
  ),
);

void main() {
  setUpAll(loadProjectFonts);

  for (final language in AppLanguage.values) {
    for (final width in [412.0, 768.0, 820.0, 1024.0]) {
      testWidgets('${language.code} ${width.toInt()}: the card spans the strip '
          'and the overlay sits on the artwork', (tester) async {
        tester.view.physicalSize = Size(width, 1180);
        tester.view.devicePixelRatio = 1.0;
        addTearDown(tester.view.reset);
        await tester.pumpWidget(_app(language));

        final strip = find.byType(DeliveryAssuranceStrip);
        final card = tester.getRect(
          find.descendant(of: strip, matching: find.byType(Container)).first,
        );
        final art = tester.getRect(
          find.byWidgetPredicate(
            (w) => w is CharacterArtwork && w.slot == VisualSlots.homeDelivery,
          ),
        );
        final overlay = tester.getRect(find.byKey(deliveryOverlayKey));

        expect(tester.getSize(strip).width, width);
        expect(card.left, closeTo(18, 0.001));
        expect(card.right, closeTo(width - 18, 0.001));

        // الحافة النهائية (اليسار في RTL): ٦٣ خارج البطاقة، للطبقتين معاً.
        expect(overlay.left, closeTo(card.left - 63, 0.001));
        expect(art.left, closeTo(overlay.left, 0.001));
        expect(art.top, closeTo(overlay.top, 0.001));
        expect(art.size, overlay.size);
        expect(tester.takeException(), isNull);
      });
    }
  }
}
