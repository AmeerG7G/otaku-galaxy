import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/design_system/components/feedback/otaku_snack.dart';
import '../../../core/l10n/app_strings.dart';
import '../domain/entities/registration_claim.dart';
import 'cubit/auth_cubit.dart';

/// الدخول التلقائي بعد موافقة الإدارة — حين **يعود** الزبون إلى التطبيق.
///
/// الإقلاع البارد تتولّاه `AuthCubit.loadSession` (شاشة البداية تنتظرها ثم تنتقل
/// إلى الرئيسية مسجَّلاً). هنا ما بعده: التطبيق في الخلفية، وافقت الإدارة، عاد
/// الزبون — يُسأل الخادم، فإن صدرت الجلسة انتقل إلى الرئيسية ([onApproved]).
///
/// ويعرض ما انتهت إليه التذكرة حين لا دخول: رُفض الطلب، أو تعذّر الدخول
/// التلقائي فيُدعى إلى الدخول اليدوي برقمه ([onSignIn]) — الحساب والطلب على
/// الخادم باقيان، فلا يضيع التسجيل.
///
/// [SECURITY] لا يقرأ إشعاراً ولا يثق بحالةٍ محلية: كل ما يفعله سؤال الخادم
/// بالتذكرة عبر [AuthCubit.completePendingRegistration].
class PendingRegistrationWatcher extends StatefulWidget {
  const PendingRegistrationWatcher({
    super.key,
    required this.child,
    required this.onApproved,
    required this.onSignIn,
  });

  final Widget child;

  /// صدرت الجلسة بعد عودة الزبون — الانتقال إلى الرئيسية.
  final VoidCallback onApproved;

  /// الدخول اليدوي بعد أن تعذّر التلقائي.
  final VoidCallback onSignIn;

  @override
  State<PendingRegistrationWatcher> createState() =>
      _PendingRegistrationWatcherState();
}

class _PendingRegistrationWatcherState extends State<PendingRegistrationWatcher>
    with WidgetsBindingObserver {
  late final AuthCubit _auth = context.read<AuthCubit>();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _auth.registrationClaimNotice.addListener(_onNotice);
  }

  @override
  void dispose() {
    _auth.registrationClaimNotice.removeListener(_onNotice);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    unawaited(_checkOnResume());
  }

  Future<void> _checkOnResume() async {
    if (_auth.isLoggedIn) return;
    final outcome = await _auth.completePendingRegistration();
    if (!mounted) return;
    if (outcome == RegistrationClaimOutcome.approved) widget.onApproved();
  }

  void _onNotice() {
    final outcome = _auth.registrationClaimNotice.value;
    if (outcome == null) return;
    // يُصفَّر بعد الإطار: المستمعون الآخرون (شاشة الانتظار) يقرؤونه أولاً.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_auth.registrationClaimNotice.value == outcome) {
        _auth.registrationClaimNotice.value = null;
      }
    });
    if (!mounted || ScaffoldMessenger.maybeOf(context) == null) return;
    final strings = context.strings;
    final message = switch (outcome) {
      RegistrationClaimOutcome.rejected => strings('registrationRejectedNotice'),
      RegistrationClaimOutcome.unavailable => strings('autoLoginUnavailable'),
      _ => null,
    };
    if (message == null) return;
    showOtakuSnack(
      context,
      message: message,
      tone: OtakuSnackTone.error,
      action: outcome == RegistrationClaimOutcome.unavailable
          ? SnackBarAction(label: strings('login'), onPressed: widget.onSignIn)
          : null,
    );
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
