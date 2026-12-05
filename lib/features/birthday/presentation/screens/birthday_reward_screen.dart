import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';

import '../../../../core/design_system/design_system.dart';
import '../../../../core/di/injection_container.dart';
import '../../../../core/l10n/app_strings.dart';
import '../../../../core/router/app_router.dart';
import '../../data/birthday_storage.dart';
import '../birthday_prompt.dart';

/// هدية عيد الميلاد (STEP 96) — يفتحها إشعار الميلاد من الجرس أو من الهاتف.
///
/// لا قاعدة هنا: كل حالةٍ يحسمها الخادم (`GET /birthday`) — اليوم يومه بتقويم
/// المتجر، الخصم غير مستعمَل هذه السنة، الميزة مفتوحة بعد أول طلبٍ مستلَم. والخصم
/// نفسه يُطبَّق آلياً عند إنشاء الطلب (`orderDiscounts`)؛ الشاشة تشرح ولا تَعِد
/// بأكثر مما يُصرف.
@RoutePage()
class BirthdayRewardScreen extends StatefulWidget {
  const BirthdayRewardScreen({super.key});

  @override
  State<BirthdayRewardScreen> createState() => _BirthdayRewardScreenState();
}

class _BirthdayRewardScreenState extends State<BirthdayRewardScreen> {
  BirthdayStorage get _birthday => sl<BirthdayStorage>();
  bool _loading = true;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _failed = false;
    });
    final ok = await _birthday.fetch();
    if (!mounted) return;
    setState(() {
      _loading = false;
      _failed = !ok;
    });
  }

  Future<void> _addBirthday() async {
    final saved = await showBirthdayPrompt(context);
    if (saved && mounted) await _load();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: ResponsiveContentFrame(
        maxWidth: kReadingMaxWidth,
        child: Column(
          children: [
            OtakuScreenHeader.compact(
              title: context.strings('birthdayRewardTitle'),
              onBack: () => context.router.maybePop(),
            ),
            Expanded(
              child: ValueListenableBuilder<int>(
                valueListenable: _birthday.revision,
                builder: (context, _, _) => _body(context),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _body(BuildContext context) {
    if (_loading && !_birthday.isLoaded) {
      return const OtakuListSkeleton(count: 2, height: 120);
    }
    if (_failed && !_birthday.isLoaded) {
      return AnimeErrorState(
        message: context.strings('birthdayRewardLoadFailed'),
        onAction: _load,
      );
    }
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: context.scrollPadding(const EdgeInsets.fromLTRB(18, 8, 18, 26)),
        children: [_card(context)],
      ),
    );
  }

  Widget _card(BuildContext context) {
    final b = _birthday;
    final percent = {'percent': '${b.discountPercent}'};

    // ١) اليوم يومه والخصم متاح.
    if (b.isRewardAvailable) {
      return _RewardCard(
        key: const ValueKey('birthday-available'),
        emoji: '🎉',
        highlight: true,
        title: context.strings('happyBirthday'),
        lines: [
          context.strings.p('birthdayDiscountToday', percent),
          context.strings('birthdayRewardAuto'),
        ],
        actionLabel: context.strings('shopNow'),
        onAction: () => context.router.popUntilRoot(),
      );
    }
    // ٢) استُعمل هذه السنة.
    final usedOrder = b.usedOrderId;
    if (usedOrder != null) {
      return _RewardCard(
        key: const ValueKey('birthday-used'),
        emoji: '🎂',
        title: context.strings('birthdayDiscount'),
        lines: [context.strings('birthdayDiscountUsed')],
        actionLabel: context.strings('orderDetails'),
        onAction: () => context.router.push(OrderDetailRoute(orderId: usedOrder)),
      );
    }
    // ٣) الميزة مغلقة حتى أول طلبٍ مستلَم.
    if (!b.isUnlocked) {
      return _RewardCard(
        key: const ValueKey('birthday-locked'),
        emoji: '🎁',
        title: context.strings('birthdayDiscount'),
        lines: [
          context.strings.p('birthdayDiscountNote', percent),
          context.strings('birthdayRewardLocked'),
        ],
      );
    }
    // ٤) مفتوحة ولم يُسجَّل التاريخ.
    if (!b.hasBirthday) {
      return _RewardCard(
        key: const ValueKey('birthday-missing'),
        emoji: '🎁',
        title: context.strings('birthdayDiscount'),
        lines: [context.strings.p('birthdayPromptShort', percent)],
        actionLabel: context.strings('addBirthday'),
        onAction: _addBirthday,
      );
    }
    // ٥) التاريخ محفوظ وليس اليوم.
    return _RewardCard(
      key: const ValueKey('birthday-waiting'),
      emoji: '🎂',
      title: context.strings('birthdayDiscount'),
      lines: [
        context.strings.p('birthdaySavedOn', {'date': '${b.day}/${b.month}'}),
        context.strings.p('birthdayDiscountNote', percent),
      ],
    );
  }
}

class _RewardCard extends StatelessWidget {
  const _RewardCard({
    super.key,
    required this.emoji,
    required this.title,
    required this.lines,
    this.highlight = false,
    this.actionLabel,
    this.onAction,
  });

  final String emoji;
  final String title;
  final List<String> lines;
  final bool highlight;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final colors = context.themeColors;
    final theme = Theme.of(context);
    return Container(
      width: double.infinity,
      padding: EdgeInsets.all(AppDimens.space5),
      decoration: BoxDecoration(
        color: highlight ? colors.successPale : theme.colorScheme.surface,
        borderRadius: BorderRadius.circular(AppDimens.radiusMd),
        border: Border.all(
          color: highlight ? colors.success : theme.colorScheme.outlineVariant,
          width: highlight ? 1.5 : 1,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(emoji, style: const TextStyle(fontSize: 36)),
          SizedBox(height: AppDimens.space3),
          Text(
            title,
            style: theme.textTheme.titleMedium?.copyWith(
              fontWeight: AppDimens.weightBold,
            ),
          ),
          for (final line in lines) ...[
            SizedBox(height: AppDimens.space2),
            Text(
              line,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
                height: AppDimens.lineHeightRelaxed,
              ),
            ),
          ],
          if (actionLabel != null && onAction != null) ...[
            SizedBox(height: AppDimens.space5),
            AnimePrimaryButton(label: actionLabel!, onPressed: onAction),
          ],
        ],
      ),
    );
  }
}
