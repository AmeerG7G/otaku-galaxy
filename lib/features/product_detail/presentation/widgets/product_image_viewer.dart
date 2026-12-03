import 'package:flutter/material.dart';

import '../../../../core/design_system/design_system.dart';
import '../../../../core/l10n/app_strings.dart';

/// يفتح عارض صور المنتج بملء الشاشة على الصورة [initialIndex] من [images].
///
/// [images] هي قائمة المعرض نفسها بترتيبها (`productGalleryImages`: صور
/// العرض ثم صور التصاميم/الألوان) — العارض لا يعيد ترتيبها ولا يصفّيها.
/// [onPageChanged] يُبلَّغ بكل صفحةٍ يصل إليها الزبون، فيعود المعرض عند
/// الإغلاق إلى آخر صورةٍ رآها. التصفّح هنا مثل المعرض: **لا يختار** تصميماً.
///
/// المسار على الملّاح الجذري فيغطّي شريط التنقّل السفلي.
Future<void> showProductImageViewer(
  BuildContext context, {
  required List<String> images,
  required int initialIndex,
  ValueChanged<int>? onPageChanged,
}) {
  return Navigator.of(context, rootNavigator: true).push<void>(
    MaterialPageRoute<void>(
      fullscreenDialog: true,
      builder: (_) => ProductImageViewer(
        images: images,
        initialIndex: initialIndex,
        onPageChanged: onPageChanged,
      ),
    ),
  );
}

/// عارض صور المنتج بملء الشاشة — تكبيرٌ بإصبعين أو بلمستين، وسحبٌ داخل
/// الصورة المكبَّرة، وتنقّلٌ بين الصور حين لا تكون مكبَّرة.
///
/// الصورة تُعرض كاملةً بنسبتها الأصلية (`BoxFit.contain`) بلا قصّ، وبمفتاح
/// [NetworkImage] نفسه الذي يستعمله المعرض، فالصورة المعروضة هناك تأتي من
/// مخزن الصور بلا تنزيلٍ ثانٍ. التحميل المسبق كالمعرض: الجارتان وحدهما.
///
/// أثناء التكبير يتوقّف تقليب الصفحات، فالسحب الأفقي يحرّك الصورة لا المعرض.
class ProductImageViewer extends StatefulWidget {
  const ProductImageViewer({
    super.key,
    required this.images,
    this.initialIndex = 0,
    this.onPageChanged,
  });

  final List<String> images;
  final int initialIndex;
  final ValueChanged<int>? onPageChanged;

  @override
  State<ProductImageViewer> createState() => _ProductImageViewerState();
}

class _ProductImageViewerState extends State<ProductImageViewer> {
  late int _index = widget.images.isEmpty
      ? 0
      : widget.initialIndex.clamp(0, widget.images.length - 1);
  late final PageController _controller = PageController(initialPage: _index);
  bool _zoomed = false;

  void _precacheAround(int index) {
    final images = widget.images;
    for (final i in [index - 1, index + 1]) {
      if (i < 0 || i >= images.length) continue;
      // الفشل يعرضه [_ZoomableImage] ببديله — لا شيء يُبلَّغ هنا.
      precacheImage(NetworkImage(images[i]), context, onError: (_, _) {});
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _precacheAround(_index);
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final images = widget.images;
    final count = images.length;

    return Scaffold(
      key: const Key('product_image_viewer'),
      backgroundColor: AppColors.groundDark,
      body: Stack(
        fit: StackFit.expand,
        children: [
          PageView.builder(
            key: const Key('product_image_viewer_pages'),
            controller: _controller,
            itemCount: count,
            // المكبَّرة تحتفظ بالسحب الأفقي لنفسها.
            physics: _zoomed
                ? const NeverScrollableScrollPhysics()
                : const PageScrollPhysics(),
            onPageChanged: (i) {
              setState(() {
                _index = i;
                _zoomed = false;
              });
              _precacheAround(i);
              widget.onPageChanged?.call(i);
            },
            itemBuilder: (context, i) => Semantics(
              image: true,
              label: count > 1
                  ? '${context.strings('productPhoto')} ${i + 1} / $count'
                  : context.strings('productPhoto'),
              child: _ZoomableImage(
                key: Key('product_image_viewer_page_$i'),
                url: images[i],
                onZoomChanged: (zoomed) {
                  if (i == _index && zoomed != _zoomed) {
                    setState(() => _zoomed = zoomed);
                  }
                },
              ),
            ),
          ),
          // صفّ علوي بزرّ إغلاقٍ وعدّاد — كعارض صور المجتمع.
          SafeArea(
            bottom: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 12, 18, 0),
              child: Row(
                children: [
                  Material(
                    color: Colors.white.withValues(alpha: 0.13),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(13),
                    ),
                    clipBehavior: Clip.antiAlias,
                    child: IconButton(
                      key: const Key('product_image_viewer_close'),
                      tooltip: context.strings('back'),
                      onPressed: () => Navigator.of(context).maybePop(),
                      icon: const Icon(
                        Icons.close_rounded,
                        size: 22,
                        color: Colors.white,
                      ),
                    ),
                  ),
                  const Spacer(),
                  if (count > 1)
                    ExcludeSemantics(
                      child: Text(
                        '${_index + 1} / $count',
                        key: const Key('product_image_viewer_counter'),
                        textDirection: TextDirection.ltr,
                        style: theme.textTheme.labelLarge?.copyWith(
                          fontSize: 12.5,
                          fontWeight: AppDimens.weightBold,
                          color: Colors.white.withValues(alpha: 0.8),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// صورةٌ واحدة قابلة للتكبير: بإصبعين (حتى ×٥) أو بلمستين (×٢٫٥ عند موضع
/// اللمس، واللمستان ثانيةً تعيدانها). تُبلّغ [onZoomChanged] حين تدخل التكبير
/// أو تخرج منه.
class _ZoomableImage extends StatefulWidget {
  const _ZoomableImage({
    super.key,
    required this.url,
    required this.onZoomChanged,
  });

  final String url;
  final ValueChanged<bool> onZoomChanged;

  @override
  State<_ZoomableImage> createState() => _ZoomableImageState();
}

class _ZoomableImageState extends State<_ZoomableImage>
    with SingleTickerProviderStateMixin {
  static const _doubleTapScale = 2.5;

  final _transform = TransformationController();
  late final AnimationController _animation = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 220),
  )..addListener(_onAnimate);
  late final _curve = CurvedAnimation(
    parent: _animation,
    curve: Curves.easeOut,
  );
  Matrix4Tween? _tween;
  Offset? _doubleTapAt;
  bool _zoomed = false;

  @override
  void initState() {
    super.initState();
    _transform.addListener(_onTransform);
  }

  void _onAnimate() {
    final tween = _tween;
    if (tween == null) return;
    _transform.value = tween.evaluate(_curve);
  }

  void _onTransform() {
    final zoomed = _transform.value.getMaxScaleOnAxis() > 1.01;
    if (zoomed == _zoomed) return;
    setState(() => _zoomed = zoomed);
    widget.onZoomChanged(zoomed);
  }

  void _toggleZoom(Size viewport) {
    final Matrix4 end;
    if (_zoomed) {
      end = Matrix4.identity();
    } else {
      final at = _doubleTapAt ?? viewport.center(Offset.zero);
      const s = _doubleTapScale;
      // تكبيرٌ حول نقطة اللمس: النقطة تبقى تحت الإصبع.
      end = Matrix4.diagonal3Values(s, s, 1)
        ..setTranslationRaw(-at.dx * (s - 1), -at.dy * (s - 1), 0);
    }
    _tween = Matrix4Tween(begin: _transform.value, end: end);
    _animation.forward(from: 0);
  }

  @override
  void dispose() {
    _curve.dispose();
    _animation.dispose();
    _transform.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) => GestureDetector(
        onDoubleTapDown: (d) => _doubleTapAt = d.localPosition,
        onDoubleTap: () => _toggleZoom(constraints.biggest),
        child: InteractiveViewer(
          transformationController: _transform,
          minScale: 1,
          maxScale: 5,
          panEnabled: _zoomed,
          child: SizedBox.expand(
            child: Image.network(
              widget.url,
              // الصورة كاملةً بنسبتها — لا قصّ.
              fit: BoxFit.contain,
              frameBuilder: (context, child, frame, wasSynchronouslyLoaded) =>
                  wasSynchronouslyLoaded || frame != null
                  ? child
                  : const Center(
                      key: Key('product_image_viewer_loading'),
                      child: SizedBox(
                        width: 34,
                        height: 34,
                        child: CircularProgressIndicator(
                          strokeWidth: 2.5,
                          color: Colors.white,
                        ),
                      ),
                    ),
              errorBuilder: (_, _, _) => Center(
                key: const Key('product_image_viewer_error'),
                child: Icon(
                  Icons.broken_image_outlined,
                  size: 90,
                  color: Colors.white.withValues(alpha: 0.45),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
