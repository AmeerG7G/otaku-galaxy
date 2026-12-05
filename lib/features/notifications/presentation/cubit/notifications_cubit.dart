import 'package:flutter_bloc/flutter_bloc.dart';

import '../../domain/entities/app_notification.dart';
import '../../domain/repositories/notification_repository.dart';

class NotificationsState {
  const NotificationsState({
    this.items = const [],
    this.loading = false,
    this.loadingMore = false,
    this.error,
    this.loadMoreError,
    this.serverUnread,
    this.nextCursor,
  });

  final List<AppNotification> items;
  final bool loading;

  /// صفحةٌ تالية قيد التحميل (التمرير إلى آخر القائمة).
  final bool loadingMore;

  /// فشل آخر تحميلٍ للصفحة الأولى — الاستثناء نفسه، والواجهة تترجمه إلى نصٍّ
  /// مفهوم ([NotificationsScreen]). لا يُعرض نصّه الخام للزبون أبداً.
  final Object? error;

  /// فشل تحميل الصفحة التالية — يبقى ما حُمِّل ويُعرض صفُّ «إعادة المحاولة».
  final Object? loadMoreError;

  /// غير المقروء في كل القائمة كما يحسبه الخادم (STEP 95).
  final int? serverUnread;

  /// مؤشّر الصفحة التالية، `null` = لا مزيد.
  final String? nextCursor;

  bool get hasMore => nextCursor != null;

  /// شارة الجرس: عدد الخادم إن عُرف — يشمل ما لم يُحمَّل من صفحات، ولا يصير
  /// صفراً حين يفشل التحميل — وإلا ما في القائمة المحمَّلة.
  int get unreadCount =>
      serverUnread ?? items.where((n) => !n.read).length;
  bool get hasUnread => unreadCount > 0;

  NotificationsState copyWith({
    List<AppNotification>? items,
    bool? loading,
    bool? loadingMore,
    Object? error = _keep,
    Object? loadMoreError = _keep,
    Object? serverUnread = _keep,
    Object? nextCursor = _keep,
  }) => NotificationsState(
    items: items ?? this.items,
    loading: loading ?? this.loading,
    loadingMore: loadingMore ?? this.loadingMore,
    error: identical(error, _keep) ? this.error : error,
    loadMoreError: identical(loadMoreError, _keep)
        ? this.loadMoreError
        : loadMoreError,
    serverUnread: identical(serverUnread, _keep)
        ? this.serverUnread
        : serverUnread as int?,
    nextCursor: identical(nextCursor, _keep)
        ? this.nextCursor
        : nextCursor as String?,
  );
}

const Object _keep = Object();

class NotificationsCubit extends Cubit<NotificationsState> {
  NotificationsCubit(this._repository) : super(const NotificationsState());

  final NotificationRepository _repository;

  /// يزداد مع كل تحميلٍ أوّل أو مسح: ردٌّ متأخّر لطلبٍ قديم (حساب سابق، أو
  /// تحديثٌ سبقه آخر) لا يكتب فوق الحالة الأحدث.
  int _generation = 0;

  /// الصفحة الأولى (فتح الشاشة، السحب للتحديث، الدخول، وصول إشعار).
  Future<void> load() async {
    final generation = ++_generation;
    emit(state.copyWith(loading: true, loadingMore: false, error: null));
    try {
      final page = await _repository.fetchPage();
      if (generation != _generation || isClosed) return;
      emit(
        NotificationsState(
          items: page.items,
          serverUnread: page.unread,
          nextCursor: page.nextCursor,
        ),
      );
    } catch (e) {
      if (generation != _generation || isClosed) return;
      // لا تحميل أبدي، وما كان معروضاً يبقى (والشارة تبقى على آخر عددٍ معروف).
      emit(state.copyWith(loading: false, error: e));
    }
  }

  /// الصفحة التالية — لا شيء إن لم يبقَ مزيد أو كان تحميلٌ جارياً.
  Future<void> loadMore() async {
    final cursor = state.nextCursor;
    if (cursor == null || state.loadingMore || state.loading) return;
    final generation = _generation;
    emit(state.copyWith(loadingMore: true, loadMoreError: null));
    try {
      final page = await _repository.fetchPage(before: cursor);
      if (generation != _generation || isClosed) return;
      final known = {for (final n in state.items) n.id};
      emit(
        state.copyWith(
          items: [
            ...state.items,
            ...page.items.where((n) => !known.contains(n.id)),
          ],
          loadingMore: false,
          nextCursor: page.nextCursor,
          serverUnread: page.unread ?? state.serverUnread,
        ),
      );
    } catch (e) {
      if (generation != _generation || isClosed) return;
      emit(state.copyWith(loadingMore: false, loadMoreError: e));
    }
  }

  /// تعليم الكل: فوريٌّ في الواجهة، والخادم يؤكّد. الفشل ⇒ إعادة القراءة.
  Future<void> markAllRead() async {
    emit(
      state.copyWith(
        items: [for (final n in state.items) n.read ? n : n.copyWith(read: true)],
        serverUnread: 0,
      ),
    );
    try {
      await _repository.markAllRead();
    } catch (_) {
      await load();
    }
  }

  /// تعليم إشعارٍ واحد: فوريّ، وعدد الخادم يصحّح الشارة. لا إعادة تحميلٍ
  /// للقائمة (كانت تُرجع الزبون إلى الصفحة الأولى بعد كل لمسة).
  Future<void> markRead(String id) async {
    final index = state.items.indexWhere((n) => n.id == id);
    final wasUnread = index >= 0 && !state.items[index].read;
    if (wasUnread) {
      final items = [...state.items];
      items[index] = items[index].copyWith(read: true);
      final unread = state.serverUnread;
      emit(
        state.copyWith(
          items: items,
          serverUnread: unread == null ? null : (unread > 0 ? unread - 1 : 0),
        ),
      );
    }
    try {
      final unread = await _repository.markRead(id);
      if (unread != null && !isClosed) {
        emit(state.copyWith(serverUnread: unread));
      }
    } catch (_) {
      // الخادم مصدر الحقيقة: التحميل التالي يصحّح الحالة.
    }
  }

  /// يُفرغ الإشعارات عند تبديل الحساب حتى لا تظهر إشعارات مستخدم لآخر.
  void clear() {
    _generation++;
    emit(const NotificationsState());
  }
}
