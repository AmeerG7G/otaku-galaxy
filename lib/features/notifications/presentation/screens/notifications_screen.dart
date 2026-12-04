import 'package:auto_route/auto_route.dart';
import '../../../../core/l10n/app_strings.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../../core/design_system/design_system.dart';
import '../../../../core/errors/app_exception.dart';
import '../../../../core/router/app_router.dart';
import '../../domain/entities/app_notification.dart';
import '../cubit/notifications_cubit.dart';
import '../../../visuals/domain/visual_slot.dart';

/// مركز الإشعارات بتصميم Otaku Galaxy v2.
///
/// ترويسة مضغوطة بإجراء «تعليم الكل» نصّي، ثم مجموعات زمنية بعناوين
/// صغيرة متباعدة الأحرف، وصفوف عائمة تميّز غير المقروء بلمسة وردية.
@RoutePage()
class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  @override
  void initState() {
    super.initState();
    context.read<NotificationsCubit>().load();
  }

  /// يجمع الإشعارات في مجموعات زمنية كما في التصميم.
  /// يعلّم الإشعار كمقروء ثم يفتح وجهته إن أرسلها الخادم.
  ///
  /// الوجهة تأتي من `orderId`/`productId` في المغلف — لا نستنتجها من نصّ
  /// الإشعار ولا نخترع معرّفات.
  void _openNotification(AppNotification item) {
    context.read<NotificationsCubit>().markRead(item.id);

    final orderId = item.orderId;
    if (orderId != null && orderId.isNotEmpty) {
      context.router.push(OrderDetailRoute(orderId: orderId));
      return;
    }
    final productId = item.productId;
    if (productId != null && productId.isNotEmpty) {
      context.router.push(ProductDetailRoute(productId: productId));
      return;
    }
    // إشعار بلا وجهة (ترويج مثلاً) — يكفي تعليمه مقروءاً.
  }

  Map<String, List<AppNotification>> _group(List<AppNotification> items) {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final groups = <String, List<AppNotification>>{};

    for (final item in items) {
      final day = DateTime(
        item.createdAt.year,
        item.createdAt.month,
        item.createdAt.day,
      );
      // المصدر يعرّف ثلاث مجموعات فقط: اليوم، هذا الأسبوع، أقدم.
      final label = day == today
          ? context.strings('today')
          : day.isAfter(today.subtract(const Duration(days: 7)))
          ? context.strings('thisWeek')
          : context.strings('older');
      groups.putIfAbsent(label, () => []).add(item);
    }
    return groups;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      // عمودٌ موسَّط بعرض القراءة على اللوح — القائمة الممتدّة بعرض
      // ١٣٦٦ بكسل تصير صفوفاً فارغة الوسط. لا أثر له على الهاتف.
      body: ResponsiveContentFrame(
        maxWidth: kReadingMaxWidth,
        child: BlocConsumer<NotificationsCubit, NotificationsState>(
          // تحديثٌ فشل فوق قائمةٍ معروضة: تبقى القائمة، وتقول رسالةٌ قصيرة
          // لماذا لم تتجدّد — لا شاشة خطأ تمحو ما يراه الزبون.
          listenWhen: (previous, current) =>
              current.error != null &&
              !identical(previous.error, current.error) &&
              current.items.isNotEmpty,
          listener: (context, state) {
            ScaffoldMessenger.of(context)
              ..hideCurrentSnackBar()
              ..showSnackBar(
                SnackBar(
                  content: Text(notificationsErrorMessage(context, state.error!)),
                  behavior: SnackBarBehavior.floating,
                ),
              );
          },
          builder: (context, state) {
            return Column(
              children: [
                OtakuScreenHeader.compact(
                  title: context.strings('notifications'),
                  onBack: () => context.router.maybePop(),
                  trailing: state.hasUnread
                      ? AnimeTextButton(
                          label: context.strings('markAllRead'),
                          // حيث لا تتّسع التسمية بجوار العنوان حتى عند الحدّ
                          // (الكردية): الإجراء نفسه أيقونةً ([PRODUCT]
                          // 2026-10-05). القرار بالمساحة لا باللغة.
                          fallbackIcon: Icons.done_all_rounded,
                          onPressed: () =>
                              context.read<NotificationsCubit>().markAllRead(),
                        )
                      : null,
                ),
                Expanded(child: _buildBody(context, state)),
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _buildBody(BuildContext context, NotificationsState state) {
    if (state.loading && state.items.isEmpty) {
      return const OtakuListSkeleton(count: 5, height: 92);
    }
    if (state.error != null && state.items.isEmpty) {
      final offline = isConnectionError(state.error!);
      // [STEP 95] نصٌّ مترجَم دائماً — لا نصّ استثناءٍ خام (كان يظهر
      // «No enum value with that name…» إنجليزياً مقلوب الترقيم في سياقٍ RTL).
      return AnimeErrorState(
        title: offline ? context.strings('offlineTitle') : null,
        message: notificationsErrorMessage(context, state.error!),
        icon: offline ? Icons.wifi_off_rounded : null,
        onAction: () => context.read<NotificationsCubit>().load(),
      );
    }
    if (state.items.isEmpty) {
      return AnimeEmptyState(
        title: context.strings('noNotificationsTitle'),
        subtitle: context.strings('noNotificationsBody'),
        artworkSlot: VisualSlots.notificationsHeader,
        centered: true,
        artworkHeight: 180,
      );
    }

    // صفوفٌ مسطّحة (عنوان مجموعة / إشعار) ثم ذيلٌ للصفحة التالية — تُبنى
    // كسولاً، فبناءُ الذيل نفسه هو ما يطلب الصفحة التالية (يكفي قصرُ القائمة
    // عن ملء الشاشة أيضاً).
    final rows = <Object>[];
    for (final entry in _group(state.items).entries) {
      rows
        ..add(entry.key)
        ..addAll(entry.value);
    }
    final showFooter = state.hasMore || state.loadMoreError != null;
    return RefreshIndicator(
      onRefresh: () => context.read<NotificationsCubit>().load(),
      child: ListView.builder(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: context.scrollPadding(
          const EdgeInsets.fromLTRB(18, 6, 18, 26),
        ),
        itemCount: rows.length + (showFooter ? 1 : 0),
        itemBuilder: (context, index) {
          if (index == rows.length) return _LoadMoreFooter(state: state);
          final row = rows[index];
          if (row is String) {
            return Padding(
              padding: EdgeInsets.fromLTRB(0, index == 0 ? 6 : 16, 0, 11),
              child: Text(
                row,
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  fontSize: 11.5,
                  fontWeight: AppDimens.weightBold,
                  letterSpacing: 0.6,
                  color: Theme.of(context).colorScheme.onSurfaceVariant,
                ),
              ),
            );
          }
          final item = row as AppNotification;
          return Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: _NotificationRow(
              key: ValueKey(item.id),
              notification: item,
              onTap: () => _openNotification(item),
            ),
          );
        },
      ),
    );
  }
}

/// نصّ فشل تحميل الإشعارات للزبون — مترجَمٌ دائماً (STEP 95).
///
/// انقطاع الشبكة/المهلة ⇒ «تحقّق من اتصالك»؛ أيّ شيءٍ آخر ⇒ «تعذّر تحميل
/// الإشعارات». نصّ الاستثناء نفسه لا يُعرض أبداً.
String notificationsErrorMessage(BuildContext context, Object error) {
  if (isConnectionError(error)) return context.strings('offlineBody');
  return context.strings('notificationsLoadFailed');
}

/// فشلٌ في الطريق (لا اتصال، مهلة) لا في الخادم.
bool isConnectionError(Object error) =>
    error is AppException &&
    (error.messageKey == 'errConnection' || error.messageKey == 'errTimeout');

/// ذيل القائمة: يطلب الصفحة التالية حين يُبنى، أو يعرض «إعادة المحاولة».
class _LoadMoreFooter extends StatelessWidget {
  const _LoadMoreFooter({required this.state});

  final NotificationsState state;

  @override
  Widget build(BuildContext context) {
    final cubit = context.read<NotificationsCubit>();
    if (state.loadMoreError != null) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Column(
          children: [
            Text(
              notificationsErrorMessage(context, state.loadMoreError!),
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: Theme.of(context).colorScheme.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: 6),
            AnimeTextButton(
              label: context.strings('retry'),
              onPressed: cubit.loadMore,
            ),
          ],
        ),
      );
    }
    if (!state.loadingMore && state.hasMore) {
      WidgetsBinding.instance.addPostFrameCallback((_) => cubit.loadMore());
    }
    return const Padding(
      padding: EdgeInsets.symmetric(vertical: 16),
      child: Center(
        child: SizedBox.square(
          dimension: 22,
          child: CircularProgressIndicator(strokeWidth: 2.4),
        ),
      ),
    );
  }
}

/// صفّ إشعار — أيقونة مربّعة ملوّنة ونص متدرّج الأهمية.
class _NotificationRow extends StatelessWidget {
  const _NotificationRow({
    super.key,
    required this.notification,
    required this.onTap,
  });

  final AppNotification notification;
  final VoidCallback onTap;

  (IconData, Color) _visual(BuildContext context) {
    final colors = context.themeColors;
    return switch (notification.type) {
      NotificationType.orderAccepted => (
        Icons.check_circle_outline,
        colors.success,
      ),
      NotificationType.orderRejected => (Icons.cancel_outlined, colors.error),
      NotificationType.deliveryUpdate => (
        Icons.local_shipping_outlined,
        AppColors.accentCyan,
      ),
      NotificationType.receiptReminder => (Icons.help_outline, colors.warning),
      NotificationType.reviewApproved => (Icons.star_rounded, AppColors.accent),
      NotificationType.reviewRejected => (Icons.error_outline, colors.error),
      NotificationType.backInStock => (
        Icons.inventory_2_outlined,
        colors.success,
      ),
      NotificationType.promotion => (
        Icons.local_offer_outlined,
        AppColors.secondary,
      ),
      // المزيّة هدية أو خصم — أيقونة العطاء لا العلامة الترويجية.
      NotificationType.rewardClaimed => (Icons.redeem_outlined, colors.success),
      NotificationType.restockScheduled => (
        Icons.event_available_outlined,
        AppColors.accentCyan,
      ),
      // نوعٌ أحدث من هذه النسخة: يُعرض بنصّه كما أرسله الخادم وأيقونةٍ عامة.
      NotificationType.unknown => (
        Icons.notifications_none_rounded,
        colors.info,
      ),
    };
  }

  String _relativeTime(BuildContext context) {
    final diff = DateTime.now().difference(notification.createdAt);
    if (diff.inMinutes < 1) return context.strings('justNow');
    if (diff.inMinutes < 60) return context.strings.p('minutesAgo', {'count': '${diff.inMinutes}'});
    if (diff.inHours < 24) return context.strings.p('hoursAgo', {'count': '${diff.inHours}'});
    return context.strings.p('daysAgo', {'count': '${diff.inDays}'});
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final (icon, color) = _visual(context);
    final unread = !notification.read;

    return OtakuPanel(
      onTap: onTap,
      padding: const EdgeInsets.symmetric(horizontal: 15, vertical: 14),
      color: unread
          ? Color.alphaBlend(
              AppColors.secondary.withValues(alpha: 0.06),
              theme.colorScheme.surface,
            )
          : theme.colorScheme.surface,
      borderColor: unread
          ? AppColors.secondary.withValues(alpha: 0.24)
          : theme.colorScheme.outlineVariant,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              color: color.withValues(alpha: 0.16),
              borderRadius: BorderRadius.circular(13),
            ),
            child: Icon(icon, color: color, size: 18),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Text(
                        notification.title,
                        style: theme.textTheme.bodyMedium?.copyWith(
                          fontSize: 13.5,
                          height: 1.45,
                          fontWeight: AppDimens.weightBold,
                        ),
                      ),
                    ),
                    if (unread) ...[
                      const SizedBox(width: 8),
                      Container(
                        width: 7,
                        height: 7,
                        margin: const EdgeInsets.only(top: 6),
                        decoration: const BoxDecoration(
                          color: AppColors.secondary,
                          shape: BoxShape.circle,
                        ),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  notification.body,
                  style: theme.textTheme.bodySmall?.copyWith(
                    fontSize: 12,
                    height: 1.6,
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  _relativeTime(context),
                  style: theme.textTheme.labelSmall?.copyWith(
                    fontSize: 10.5,
                    color: theme.colorScheme.onSurfaceVariant,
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
