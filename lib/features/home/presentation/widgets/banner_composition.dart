import 'package:flutter/material.dart';

import '../../../../core/design_system/design_system.dart';
import '../../../products/domain/entities/banner.dart' as model;

/// يرسم التصميم الحرّ للبنر (STEP 93) على لوحته، مكبَّراً بنسبةٍ واحدة إلى عرض
/// المساحة المتاحة. الأب يرسم البطاقة (تدرّجها وزاويتها وقصّها)؛ هذا يرسم
/// العناصر فوقها بترتيب طبقاتها.
///
/// [CRITICAL] قواعد الرسم نفسها في معاينة اللوحة
/// (`admin/src/components/bannerLayout/BannerCanvas.tsx`): الخطوط والأوزان
/// وارتفاع السطر وحشوة الكبسولة وتصغير النصّ ليتّسع صندوقه. تغيير أحدهما دون
/// الآخر يجعل المسؤول يرى غير ما يراه الزبون.
///
/// - النصّ لا يخرج من صندوقه أبداً: يلتفّ على عرضه، ويُصغَّر متناسباً إن طال
///   (`BoxFit.scaleDown`). فما يراه المسؤول من صندوقٍ هو ما يشغله النصّ عند
///   الزبون، مهما اختلف الخطّ أو اللغة (زرّ «تسوّق الآن» بالكردية أطول).
/// - النصّ والصورة يتداخلان كما وضعهما المسؤول (قرار المالك 2026-12-03،
///   المراجعة الثانية) — الطبقة `z` وحدها تحدّد أيّهما في المقدّمة.
/// - مقياس خطّ الجهاز لا يكبّر نصّ التصميم: النصّ جزءٌ من تركيبٍ ثابت النسبة،
///   وتكبيره كان سيخرجه عمّا صمّمه المسؤول. البطاقة كلّها تكبر مع عرض الشاشة.
class BannerComposition extends StatelessWidget {
  const BannerComposition({
    super.key,
    required this.layout,
    required this.canvas,
    required this.placement,
    this.imageUrl,
    this.title,
    this.subtitle,
    this.ctaLabel,
  });

  final model.BannerLayout layout;
  final Size canvas;
  final String placement;
  final String? imageUrl;
  final String? title;
  final String? subtitle;
  final String? ctaLabel;

  static const Color ctaInk = Color(0xFF25123F);

  /// مفتاح عنصرٍ مرسوم — للاختبارات.
  static Key elementKey(model.BannerElementKind kind) =>
      ValueKey<String>('banner-layout-${kind.name}');

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final s = constraints.maxWidth / canvas.width;
        return MediaQuery.withNoTextScaling(
          child: Directionality(
            textDirection: TextDirection.rtl,
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                for (final el in layout.paintOrder)
                  if (!el.hidden) ?_element(context, el, s),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget? _element(BuildContext context, model.BannerLayoutElement el, double s) {
    final Widget? child = switch (el.kind) {
      model.BannerElementKind.image => _image(el),
      model.BannerElementKind.title => _text(el, s, title, _titleStyle),
      model.BannerElementKind.subtitle => _text(
        el,
        s,
        subtitle,
        placement == 'hero' ? _pillSubtitleStyle : _plainSubtitleStyle,
      ),
      model.BannerElementKind.cta => _text(el, s, ctaLabel, _ctaStyle),
    };
    if (child == null) return null;
    return Positioned(
      key: elementKey(el.kind),
      left: el.x * s,
      top: el.y * s,
      width: el.w * s,
      height: el.h * s,
      child: child,
    );
  }

  Widget? _image(model.BannerLayoutElement el) {
    final url = imageUrl;
    if (url == null || url.isEmpty) return null;
    return Image.network(
      url,
      fit: el.fit == model.BannerImageFit.fill ? BoxFit.fill : BoxFit.contain,
      errorBuilder: (_, _, _) => const SizedBox.shrink(),
    );
  }

  Widget? _text(
    model.BannerLayoutElement el,
    double s,
    String? text,
    _TextKind kind,
  ) {
    if (text == null || text.trim().isEmpty) return null;
    final pad = kind.pill ? bannerPillPadding(el.w, el.h) : 0.0;
    final align = switch (el.align) {
      model.BannerTextAlign.left => (TextAlign.left, Alignment.centerLeft),
      model.BannerTextAlign.center => (TextAlign.center, Alignment.center),
      model.BannerTextAlign.right => (TextAlign.right, Alignment.centerRight),
    };
    final innerWidth = (el.w - 2 * pad) * s;
    // كل عائلةٍ مع احتياطها في السطر التالي (حارس font_fallback_contract).
    final family = kind.heading
        ? const TextStyle(
            fontFamily: AppFonts.heading,
            fontFamilyFallback: AppFonts.headingFallback,
          )
        : const TextStyle(
            fontFamily: AppFonts.body,
            fontFamilyFallback: AppFonts.bodyFallback,
          );
    final style = family.copyWith(
      fontSize: (el.fontSize ?? kind.defaultSize) * s,
      fontWeight: kind.weight,
      height: kind.lineHeight,
      letterSpacing: kind.heading ? -0.3 * s : 0,
      color: kind.color,
    );
    Widget body = Padding(
      padding: EdgeInsets.symmetric(horizontal: pad * s),
      child: FittedBox(
        fit: BoxFit.scaleDown,
        alignment: align.$2,
        child: SizedBox(
          width: innerWidth > 0 ? innerWidth : 0,
          child: Text(text, textAlign: align.$1, style: style),
        ),
      ),
    );
    if (kind.pill) {
      body = DecoratedBox(
        decoration: BoxDecoration(
          color: kind.background,
          borderRadius: BorderRadius.circular(el.h * s / 2),
        ),
        child: body,
      );
    }
    return body;
  }
}

/// حشوة الكبسولة الأفقية بوحدات اللوحة — نصف ارتفاعها، ولا تتجاوز خُمس عرضها.
double bannerPillPadding(double w, double h) => (h / 2).clamp(0, w / 5).toDouble();

class _TextKind {
  const _TextKind({
    required this.heading,
    required this.weight,
    required this.lineHeight,
    required this.defaultSize,
    required this.color,
    this.pill = false,
    this.background,
  });

  final bool heading;
  final FontWeight weight;
  final double lineHeight;
  final double defaultSize;
  final Color color;
  final bool pill;
  final Color? background;
}

const _titleStyle = _TextKind(
  heading: true,
  weight: FontWeight.w900,
  lineHeight: 1.3,
  defaultSize: 23,
  color: Colors.white,
);

const _pillSubtitleStyle = _TextKind(
  heading: false,
  weight: FontWeight.w800,
  lineHeight: 1.25,
  defaultSize: 10.5,
  color: Colors.white,
  pill: true,
  background: Color(0x42000000), // أسود ٢٦٪ — كبسولة البطل القائمة
);

const _plainSubtitleStyle = _TextKind(
  heading: false,
  weight: FontWeight.w500,
  lineHeight: 1.25,
  defaultSize: 11.5,
  color: Color(0xE0FFFFFF), // أبيض ٨٨٪ — سطر الترويجي القائم
);

const _ctaStyle = _TextKind(
  heading: false,
  weight: FontWeight.w800,
  lineHeight: 1.25,
  defaultSize: 12.5,
  color: BannerComposition.ctaInk,
  pill: true,
  background: Colors.white,
);
