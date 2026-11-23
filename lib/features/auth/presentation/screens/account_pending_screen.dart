import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../../core/design_system/design_system.dart';
import '../../../../core/l10n/app_strings.dart';
import '../../../../core/router/app_router.dart';
import '../../../visuals/domain/visual_slot.dart';
import '../../../visuals/presentation/character_artwork.dart';
import '../../domain/entities/account_request.dart';
import '../../domain/entities/registration_claim.dart';
import '../cubit/auth_cubit.dart';

/// شاشة «طلبك قيد المراجعة» — بعد التسجيل وبعد نسيان كلمة المرور.
///
/// ═══ القرار ═══ لا رمز SMS ولا بريد: الطلب تحسمه الإدارة يدوياً بعد
/// تحقّق واتساب. هذه الشاشة تقول ذلك بوضوح وتنتهي — لا حقل رمز، لا عدّاد
/// إعادة إرسال، لا انتظار داخل التطبيق. الزبون يعود لتسجيل الدخول متى
/// بلّغته الإدارة.
///
/// التصميم هو تصميم شاشة نجاح الطلب نفسه (`OrderSuccessView`): رسمٌ طافٍ،
/// عنوان، كبسولة حالة، ملاحظة، ثم «الخطوات الجاية» — الزبون يعرف هذا
/// النمط من الطلبات، ونفس الوعد: «سنتواصل معك عبر واتساب».
///
/// [2026-11-23] الدخول التلقائي بعد الموافقة: إن حفظ التسجيلُ تذكرةً على هذا
/// الجهاز، فالخطوة الثالثة تقول إن الدخول تلقائي، وزرّ «التحقق من الموافقة» يسأل
/// الخادم الآن (العودة إلى التطبيق تسأله وحدها — `PendingRegistrationWatcher`).
/// بلا تذكرة تبقى الشاشة كما كانت: الدخول اليدوي بكلمة المرور.
@RoutePage()
class AccountPendingScreen extends StatefulWidget {
  const AccountPendingScreen({super.key, required this.kind});

  final AccountRequestKind kind;

  @override
  State<AccountPendingScreen> createState() => _AccountPendingScreenState();
}

class _AccountPendingScreenState extends State<AccountPendingScreen>
    with SingleTickerProviderStateMixin {
  late final AnimationController _float = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 4600),
  )..repeat(reverse: true);

  /// على هذا الجهاز تذكرةُ دخولٍ تلقائي لهذا التسجيل؟
  bool _autoLogin = false;
  bool _checking = false;

  @override
  void initState() {
    super.initState();
    if (_isRegistration) unawaited(_loadAutoLogin());
  }

  Future<void> _loadAutoLogin() async {
    final has = await context.read<AuthCubit>().hasPendingRegistration();
    if (mounted && has != _autoLogin) setState(() => _autoLogin = has);
  }

  @override
  void dispose() {
    _float.dispose();
    super.dispose();
  }

  bool get _isRegistration => widget.kind == AccountRequestKind.registration;

  /// يسأل الخادم الآن. الرفض والتعذّر يعرضهما `PendingRegistrationWatcher`؛
  /// هنا الانتقال عند الموافقة، و«ما زال قيد المراجعة» أو انقطاع الشبكة.
  Future<void> _checkNow() async {
    if (_checking) return;
    setState(() => _checking = true);
    final outcome = await context.read<AuthCubit>().completePendingRegistration();
    if (!mounted) return;
    setState(() => _checking = false);
    switch (outcome) {
      case RegistrationClaimOutcome.approved:
        context.router.replaceAll([const MainNavigationRoute()]);
      case RegistrationClaimOutcome.pending:
        showOtakuSnack(context, message: context.strings('stillPendingReview'));
      case RegistrationClaimOutcome.unreachable:
        showOtakuSnack(
          context,
          message: context.strings('offlineBody'),
          tone: OtakuSnackTone.error,
        );
      case RegistrationClaimOutcome.rejected:
      case RegistrationClaimOutcome.unavailable:
      case RegistrationClaimOutcome.none:
        setState(() => _autoLogin = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    // [CRITICAL] (البوّابة ٧، 2026-10-10) كل نصوص الشاشة مناطق `BoundedText`
    // تحجز ما تحتاجه أطول ترجماتها، فلا يُنزل نصٌّ كرديٌّ أطول الكبسولةَ
    // ولوحةَ الخطوات (كانت +١٢ إلى +٧٢). العنوان والكبسولة والخطوات أسطرٌ
    // تُصغَّر أولاً؛ التوضيح فقرة.
    final titleKey = _isRegistration ? 'accountPendingTitle' : 'resetPendingTitle';
    final bodyKey = _isRegistration ? 'accountPendingBody' : 'resetPendingBody';
    final steps = _isRegistration
        ? [
            'stepAdminContactsWhatsapp',
            'stepAdminApprovesAccount',
            _autoLogin ? 'stepAutoLoginAfterApproval' : 'stepLoginWithPassword',
          ]
        : const [
            'stepAdminContactsWhatsapp',
            'stepAdminSetsPassword',
            'stepLoginWithNewPassword',
          ];

    return Scaffold(
      body: Stack(
        children: [
          PositionedDirectional(
            top: -90,
            start: -70,
            child: _Glow(color: AppColors.secondary, size: 280, opacity: 0.24),
          ),
          PositionedDirectional(
            bottom: -60,
            end: -80,
            child: _Glow(color: AppColors.primary, size: 260, opacity: 0.22),
          ),
          SafeArea(
            child: Column(
              children: [
                Expanded(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.fromLTRB(22, 36, 22, 12),
                    child: Column(
                      children: [
                        AnimatedBuilder(
                          animation: _float,
                          builder: (context, child) => Transform.translate(
                            offset: Offset(0, -10 * _float.value),
                            child: child,
                          ),
                          // موضعان مستقلّان لا فتحةُ شاشةِ الطلب: تبديل
                          // شخصية الانتظار لا يمسّ ترويسة إنشاء الحساب أو
                          // الاستعادة، والعكس (الهجرة ٠٥٤).
                          child: CharacterArtwork(
                            slot: _isRegistration
                                ? VisualSlots.registerPending
                                : VisualSlots.forgotPasswordPending,
                            width: 235,
                          ),
                        ),
                        const SizedBox(height: 8),
                        BoundedText(
                          context.strings(titleKey),
                          maxLines: 3,
                          reserveFor: AppStrings.across(titleKey),
                          alignment: Alignment.topCenter,
                          textAlign: TextAlign.center,
                          style: theme.textTheme.headlineSmall?.copyWith(
                            fontFamily: AppFonts.heading,
                            fontFamilyFallback: AppFonts.headingFallback,
                            fontWeight: AppDimens.weightBlack,
                            fontSize: 22,
                            letterSpacing: -0.4,
                          ),
                        ),
                        const SizedBox(height: 14),
                        const _StatusCapsule(labelKey: 'pendingAdminReview'),
                        const SizedBox(height: 16),
                        ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 300),
                          child: BoundedText(
                            context.strings(bodyKey),
                            maxLines: 12,
                            minScale: 1,
                            reserveFor: AppStrings.across(bodyKey),
                            alignment: Alignment.topCenter,
                            textAlign: TextAlign.center,
                            style: theme.textTheme.bodyMedium?.copyWith(
                              fontSize: 13.5,
                              height: 1.9,
                              color: theme.colorScheme.onSurfaceVariant,
                            ),
                          ),
                        ),
                        // لا جملة عن «رمز التحقق» هنا: لا رمز أصلاً، وذكرُ
                        // غيابه يُدخل المفهوم الذي أُزيل. أُزيلت بطلب المنتج.
                        const SizedBox(height: 22),
                        OtakuPanel(
                          padding: const EdgeInsets.all(18),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                context.strings('nextSteps'),
                                style: theme.textTheme.titleSmall?.copyWith(
                                  fontFamily: AppFonts.heading,
                                  fontFamilyFallback: AppFonts.headingFallback,
                                  fontSize: 14.5,
                                  fontWeight: AppDimens.weightExtraBold,
                                ),
                              ),
                              const SizedBox(height: 14),
                              for (final (index, key) in steps.indexed) ...[
                                if (index > 0) const SizedBox(height: 13),
                                _StepRow(number: index + 1, labelKey: key),
                              ],
                            ],
                          ),
                        ),
                        // [SECURITY] (2026-11-20) الخادم يردّ على الرقم المسجَّل
                        // سلفاً بالإيصال نفسه (لا تعداد)، فصاحب الحساب الذي
                        // نسيه يُدَلّ هنا على الدخول أو الاستعادة.
                        if (_isRegistration) ...[
                          const SizedBox(height: 16),
                          ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 300),
                            child: BoundedText(
                              context.strings('accountPendingAlreadyRegisteredHint'),
                              textKey: const Key('account_pending_already_registered_hint'),
                              maxLines: 6,
                              minScale: 1,
                              reserveFor: AppStrings.across('accountPendingAlreadyRegisteredHint'),
                              alignment: Alignment.topCenter,
                              textAlign: TextAlign.center,
                              style: theme.textTheme.bodySmall?.copyWith(
                                fontSize: 12.5,
                                height: 1.8,
                                color: theme.colorScheme.onSurfaceVariant,
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(22, 12, 22, 20),
                  child: Column(
                    children: [
                      if (_autoLogin) ...[
                        AnimeTextButton(
                          key: const ValueKey('check-approval-now'),
                          label: context.strings('checkApprovalNow'),
                          onPressed: _checking ? null : _checkNow,
                        ),
                        const SizedBox(height: 6),
                      ],
                      AnimePrimaryButton(
                        label: context.strings('backToLogin'),
                        onPressed: () =>
                            context.router.replaceAll([const LoginRoute()]),
                        height: AppDimens.buttonHeightXl,
                        borderRadius: AppDimens.radiusMd,
                        gradient: AppColors.ctaGradient,
                      ),
                      const SizedBox(height: 10),
                      AnimeTextButton(
                        label: context.strings('continueShopping'),
                        onPressed: () => context.router.replaceAll([
                          const MainNavigationRoute(),
                        ]),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _StatusCapsule extends StatelessWidget {
  const _StatusCapsule({required this.labelKey});

  final String labelKey;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    // [CRITICAL] `Flexible` + التفاف: الكبسولة نفسها في شاشة الطلب تحمل
    // «بانتظار الموافقة» القصيرة، أمّا «چاوەڕوانی پێداچوونەوەی بەڕێوەبەرایەتی»
    // فتفيض عن عرض الهاتف لو بقي الصفّ صلباً — وقد فاض فعلاً في الاختبار.
    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 320),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 9),
        decoration: BoxDecoration(
          color: AppColors.accent.withValues(alpha: 0.15),
          borderRadius: BorderRadius.circular(AppDimens.radiusLg),
          border: Border.all(color: AppColors.accent.withValues(alpha: 0.32)),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 7,
              height: 7,
              decoration: const BoxDecoration(
                color: AppColors.accent,
                shape: BoxShape.circle,
              ),
            ),
            const SizedBox(width: 9),
            Flexible(
              child: BoundedText(
                context.strings(labelKey),
                maxLines: 2,
                reserveFor: AppStrings.across(labelKey),
                textAlign: TextAlign.center,
                alignment: Alignment.center,
                style: theme.textTheme.labelMedium?.copyWith(
                  fontSize: 12.5,
                  fontWeight: AppDimens.weightBold,
                  color: AppColors.accent,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _StepRow extends StatelessWidget {
  const _StepRow({required this.number, required this.labelKey});

  final int number;
  final String labelKey;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Row(
      children: [
        Container(
          width: 26,
          height: 26,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: theme.colorScheme.surfaceContainerHighest,
            borderRadius: BorderRadius.circular(9),
            border: Border.all(color: theme.colorScheme.outlineVariant),
          ),
          child: Text(
            context.strings(
              ['stepNumeral1', 'stepNumeral2', 'stepNumeral3'][number - 1],
            ),
            style: theme.textTheme.labelSmall?.copyWith(
              fontSize: 12,
              fontWeight: AppDimens.weightExtraBold,
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: BoundedText(
            context.strings(labelKey),
            maxLines: 3,
            reserveFor: AppStrings.across(labelKey),
            alignment: AlignmentDirectional.topStart,
            style: theme.textTheme.bodyMedium?.copyWith(
              fontSize: 13,
              height: 1.5,
            ),
          ),
        ),
      ],
    );
  }
}

class _Glow extends StatelessWidget {
  const _Glow({required this.color, required this.size, required this.opacity});

  final Color color;
  final double size;
  final double opacity;

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          gradient: RadialGradient(
            colors: [
              color.withValues(alpha: opacity),
              color.withValues(alpha: 0),
            ],
            stops: const [0, 0.68],
          ),
        ),
      ),
    );
  }
}
