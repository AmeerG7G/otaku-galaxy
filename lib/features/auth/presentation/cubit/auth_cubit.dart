import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../../core/errors/app_exception.dart';
import '../../../settings/presentation/cubit/locale_cubit.dart';

import '../../data/datasources/auth_local_storage.dart';
import '../../data/datasources/pending_registration_store.dart';
import '../../data/repositories/registration_claim_api.dart';
import '../../domain/entities/account_request.dart';
import '../../domain/entities/registration_claim.dart';
import '../../domain/entities/session_renewal.dart';
import '../../domain/entities/user.dart';
import '../../domain/usecases/change_password_usecase.dart';
import '../../domain/usecases/get_me_usecase.dart';
import '../../domain/usecases/login_usecase.dart';
import '../../domain/usecases/forgot_password_usecase.dart';
import '../../domain/usecases/register_usecase.dart';
import '../../domain/usecases/update_profile_usecase.dart';
import 'auth_state.dart';

/// يدير جلسة المستخدم: تسجيل الدخول، إنشاء الحساب، تسجيل الخروج،
/// واستعادة الجلسة عبر `/auth/me`.
///
/// مسجّل كـ singleton في get_it لأن بيانات الجلسة مشتركة بين عدة شاشات.
class AuthCubit extends Cubit<AuthState> {
  AuthCubit({
    required this.localStorage,
    required this.loginUsecase,
    required this.registerUsecase,
    required this.forgotPasswordUsecase,
    required this.getMeUsecase,
    required this.updateProfileUsecase,
    required this.changePasswordUsecase,
    this.languageOf,
    this.onSessionRenewed,
    this.beforeLogout,
    this.beforeLogoutTimeout = const Duration(seconds: 5),
    this.endServerSession,
    this.endServerSessionTimeout = const Duration(seconds: 5),
    this.renewSession,
    this.renewAfter = const Duration(days: 1),
    DateTime Function()? clock,
    this.pendingRegistrationStore,
    this.registrationClaimApi,
    this.startupClaimTimeout = const Duration(seconds: 8),
    DateTime Function()? now,
  }) : _clock = clock ?? DateTime.now,
       _now = now ?? DateTime.now,
       super(const AuthInitializing());

  final AuthLocalStorage localStorage;
  final LoginUsecase loginUsecase;
  final RegisterUsecase registerUsecase;
  final ForgotPasswordUsecase forgotPasswordUsecase;
  final GetMeUsecase getMeUsecase;
  final UpdateProfileUsecase updateProfileUsecase;
  final ChangePasswordUsecase changePasswordUsecase;

  /// لغة الواجهة الحالية — يقرؤها المكعّب عند كل جلسة ليدفعها إلى الخادم.
  ///
  /// دالّةٌ لا قيمة: اللغة تتغيّر بعد بناء المكعّب. و`null` في الاختبارات
  /// التي لا تعنيها اللغة — فلا مزامنة ولا طلب.
  final AppLanguage Function()? languageOf;

  /// يُستدعى حين يجدّد الخادم الجلسة لحسابٍ مسجَّل أصلاً (تغيير كلمة المرور).
  ///
  /// [CRITICAL] تجديد التوكن يُبطل أجهزة الحساب على الخادم (`token_version`)،
  /// والحالة لا يتغيّر نوعها (`AuthAuthenticated` → `AuthAuthenticated`) فلا
  /// يعيد مستمعُ الدخول في التطبيق تسجيلَ الجهاز. بدون هذا يتوقّف الإشعار
  /// الفوري على هذا الهاتف بعد أن يغيّر صاحبه كلمته. لا يُنتظر ولا يُفشِل.
  final Future<void> Function()? onSessionRenewed;

  /// يُستدعى عند الخروج الذي يطلبه المستخدم ([logout]) **قبل** مسح التوكن.
  ///
  /// [CRITICAL] إلغاء تسجيل جهاز الإشعارات (`POST /devices/unregister`) مسارٌ
  /// محميّ بالمصادقة. كان يُستدعى من مستمع `AuthUnauthenticated` — أي بعد مسح
  /// التوكن — فيخرج بلا ترويسة، ويرتدّ بـ401 يُبتلع، ويبقى الهاتف يستقبل
  /// إشعارات طلبات من خرج. لا يُفشل الخروج، ومهلته [beforeLogoutTimeout]:
  /// خادمٌ بطيء لا يحبس المستخدم (الطلب خرج بترويسته ويكمل في الخلفية).
  final Future<void> Function()? beforeLogout;

  final Duration beforeLogoutTimeout;

  /// `POST /auth/logout` — يُبطل جلسة **هذا الجهاز** على الخادم (STEP 94)، فلا يبقى
  /// التوكن صالحاً بعد الخروج لمن نسخه. أجهزة الحساب الأخرى لا تُمسّ.
  ///
  /// [CRITICAL] أفضلُ جهد: يُستدعى بعد [beforeLogout] (إلغاء تسجيل الجهاز يحتاج
  /// الجلسة حيّة) وقبل المسح المحلي، بمهلة [endServerSessionTimeout]. بلا شبكة،
  /// أو بمهلةٍ تنقضي، أو بأي ردٍّ خاطئ — يمضي الخروج المحلي كاملاً.
  final Future<void> Function()? endServerSession;

  final Duration endServerSessionTimeout;

  /// `POST /auth/session/renew` — جلسة الزبون المنزلقة (٩٠ يوماً بلا نشاط).
  ///
  /// تُستدعى من [renewIfDue] وحدها، و[renewIfDue] تُستدعى من حدثَي نشاطٍ
  /// حقيقيّين: استعادة الجلسة عند فتح التطبيق، وعودته إلى الواجهة. لا مؤقّت
  /// ولا إعادة محاولة يمدّ الجلسة: من لا يفتح التطبيق ٩٠ يوماً يدخل من جديد.
  final Future<SessionRenewal> Function()? renewSession;

  /// عمر التوكن الذي يُطلب عنده التجديد — مرةً في اليوم على الأكثر.
  final Duration renewAfter;

  final DateTime Function() _clock;
  Future<void>? _renewing;

  /// تذكرة الدخول التلقائي بعد موافقة الإدارة (انظر [completePendingRegistration]).
  /// `null` في الاختبارات التي لا تعنيها — فلا تذكرة تُحفظ ولا طلب يخرج.
  final PendingRegistrationStore? pendingRegistrationStore;
  final RegistrationClaimApi? registrationClaimApi;

  /// أقصى ما تنتظره شاشة البداية للدخول التلقائي قبل أن تمضي كزائر. المحاولة
  /// نفسها لا تُلغى: إن نجحت بعد المهلة صدرت الجلسة وانتقل التطبيق إليها.
  final Duration startupClaimTimeout;

  final DateTime Function() _now;

  /// نتيجةٌ نهائية للدخول التلقائي تحتاج أن تُقال للمستخدم (رُفض، تعذّر) —
  /// يقرؤها `PendingRegistrationWatcher` ويعرضها ثم يصفّرها.
  final ValueNotifier<RegistrationClaimOutcome?> registrationClaimNotice =
      ValueNotifier<RegistrationClaimOutcome?>(null);

  String? _recoveryPhone;

  /// رقم التسجيل بصيغته المحلية (`07…`) بعد أن تعذّر الدخول التلقائي — يملأ
  /// حقل الدخول اليدوي فلا يعيد الزبون كتابته. يُمسح عند أي دخول.
  String? get recoveryPhone => _recoveryPhone;

  Future<RegistrationClaimOutcome>? _claimInFlight;

  User? _user;
  bool _sessionLoaded = false;

  /// المستخدم الحالي إن وُجدت جلسة.
  User? get user => _user;

  /// هل توجد جلسة محفوظة؟
  bool get isLoggedIn => localStorage.isLoggedIn;

  /// استعادة الجلسة عند بدء التشغيل: قراءة التوكن المحفوظ ثم التحقق منه
  /// لدى الخادم عبر `/auth/me`.
  ///
  /// [CRITICAL]: الجلسة تُمسح فقط حين يرفضها الخادم صراحةً (401). أي فشل
  /// آخر — انقطاع شبكة، مهلة، خادم متوقف — يُبقي التوكن ويستعيد المستخدم
  /// من النسخة المحفوظة، وإلا كان انقطاعٌ لحظي واحد عند الإقلاع يُخرج
  /// المستخدم نهائياً ويحذف توكنه الصالح.
  Future<void> loadSession() async {
    if (_sessionLoaded) return;
    _sessionLoaded = true;

    if (!localStorage.isLoggedIn) {
      // تسجيلٌ ينتظر الموافقة: إن وافقت الإدارة منذ آخر فتح، يدخل الزبون الآن
      // بلا رقمٍ ولا كلمة مرور ويصل الرئيسية مسجَّلاً.
      final outcome = await completePendingRegistration().timeout(
        startupClaimTimeout,
        onTimeout: () => RegistrationClaimOutcome.unreachable,
      );
      if (outcome == RegistrationClaimOutcome.approved && isLoggedIn) return;
      if (state is! AuthAuthenticated) emit(const AuthUnauthenticated());
      return;
    }

    final restoring = localStorage.token;
    try {
      final user = await getMeUsecase.call();
      _user = user;
      await localStorage.updateUser(jsonEncode(user.toJson()));
      emit(AuthAuthenticated(user: user));
      await _syncPreferredLanguage();
      // فتح التطبيق نشاطٌ حقيقي — تمديد الجلسة إن حان (لا يُنتظر ولا يُفشل).
      unawaited(renewIfDue());
    } on AppException catch (e) {
      // [CRITICAL] رمزٌ يقول إن الجلسة انتهت، وللتوكن نفسه الذي أُرسل — لا 401
      // بلا رمز من وسيطٍ ما، ولا ردٌّ لتوكنٍ استُبدل أثناء الطلب.
      if (e.endsSession) {
        await sessionRejected(restoring);
        if (!localStorage.isLoggedIn) return;
      }
      _restoreCachedUser();
    } catch (_) {
      // خطأ غير متوقع (تحليل/تسلسل) — نُبقي الجلسة ولا نعاقب المستخدم.
      _restoreCachedUser();
    }
  }

  /// يستعيد آخر مستخدم محفوظ محلياً حين يتعذّر الوصول للخادم.
  ///
  /// التوكن يبقى، فأول طلب ناجح لاحقاً يعمل طبيعياً؛ وإن كان التوكن منتهياً
  /// فعلاً سيردّ الخادم 401 وتُمسح الجلسة عبر [forceLogout].
  void _restoreCachedUser() {
    final cached = localStorage.getUserJson();
    if (cached == null || cached.isEmpty) {
      // لا نسخة محفوظة: نُبقي التوكن لكن نعرض حالة غير مسجّل حتى ينجح طلب.
      emit(const AuthUnauthenticated());
      return;
    }
    try {
      _user = User.fromJson(jsonDecode(cached) as Map<String, dynamic>);
      emit(AuthAuthenticated(user: _user!));
    } catch (_) {
      emit(const AuthUnauthenticated());
    }
  }

  /// تسجيل الدخول برقم الهاتف وكلمة المرور.
  Future<void> login(String phone, String password) async {
    final session = await loginUsecase.call(phone, password);
    await _saveSession(session.token, session.user);
  }

  /// إنشاء حساب — يعيد إيصال طلبٍ معلَّق، لا جلسة.
  ///
  /// ═══ القرار ═══ لا رمز SMS. الحساب يُفعَّل من اللوحة بعد تحقّق واتساب.
  /// لا شيء هنا يحفظ جلسة: يحفظ **تذكرة** الدخول التلقائي إن أصدرها الخادم،
  /// فيدخل الزبون بعد الموافقة بلا رقمٍ ولا كلمة مرور
  /// ([completePendingRegistration]). كلمة المرور لا تُحفظ.
  Future<AccountRequestReceipt> register({
    required String username,
    required String phone,
    required String password,
    required String gender,
  }) async {
    final receipt = await registerUsecase.call(
      username: username,
      phone: phone,
      password: password,
      gender: gender,
    );
    final claim = receipt.claim;
    final store = pendingRegistrationStore;
    // بلا تذكرة (استئنافٌ بكلمةٍ لا تطابق، أو خادمٌ أقدم) تبقى أي تذكرةٍ سابقة
    // كما هي: صاحبها على هذا الجهاز ما زال ينتظر الموافقة نفسها.
    if (claim != null && store != null) {
      try {
        await store.write(claim);
      } catch (error) {
        // تعذّر التخزين الآمن لا يُفشل التسجيل: الطلب أُرسل، والدخول اليدوي
        // بعد الموافقة يبقى متاحاً.
        if (kDebugMode) debugPrint('[auth] pending claim not stored: $error');
      }
    }
    return receipt;
  }

  /// هل على هذا الجهاز تسجيلٌ ينتظر الموافقة ويمكن أن يدخل تلقائياً؟
  Future<bool> hasPendingRegistration() async =>
      (await pendingRegistrationStore?.read()) != null;

  /// الدخول التلقائي بعد موافقة الإدارة — عند الإقلاع والعودة إلى التطبيق
  /// وزرّ «التحقق من الموافقة».
  ///
  /// [SECURITY] الخادم وحده يحكم: لا إشعار ولا حالة محلية تُعدّ موافقة؛ التذكرة
  /// تُرسل والخادم يعيد جلسةً أو «معلَّق» أو رفضاً. محاولةٌ واحدة في الطيران —
  /// استدعاءان متزامنان (إقلاعٌ وعودة) يتقاسمان النتيجة نفسها.
  Future<RegistrationClaimOutcome> completePendingRegistration() =>
      _claimInFlight ??= _completePendingRegistration().whenComplete(
        () => _claimInFlight = null,
      );

  Future<RegistrationClaimOutcome> _completePendingRegistration() async {
    final store = pendingRegistrationStore;
    final api = registrationClaimApi;
    if (store == null || api == null || isLoggedIn) {
      return RegistrationClaimOutcome.none;
    }
    final claim = await store.read();
    if (claim == null) return RegistrationClaimOutcome.none;
    if (claim.isExpiredAt(_now())) {
      return _dropClaim(claim, RegistrationClaimOutcome.unavailable);
    }

    try {
      final session = await api.exchange(claim);
      if (session == null) return RegistrationClaimOutcome.pending;
      // دخل يدوياً أثناء الطلب: جلسته هي القائمة، ولا تُدهس.
      if (isLoggedIn) return RegistrationClaimOutcome.none;
      await _saveSession(session.token, session.user);
      return RegistrationClaimOutcome.approved;
    } on AppException catch (e) {
      switch (e.code) {
        case 'ACCOUNT_REQUEST_REJECTED':
          return _dropClaim(claim, RegistrationClaimOutcome.rejected);
        case 'REGISTRATION_CLAIM_INVALID':
        case 'ACCOUNT_SUSPENDED':
          return _dropClaim(claim, RegistrationClaimOutcome.unavailable);
      }
      // ردٌّ صريحٌ بأن التذكرة نفسها مرفوضة (حتى بلا رمز معروف).
      if (const {400, 404, 410, 422}.contains(e.statusCode)) {
        return _dropClaim(claim, RegistrationClaimOutcome.unavailable);
      }
      // شبكة، مهلة، ‏5xx، ‏429: التذكرة باقية وتُعاد المحاولة عند العودة.
      return RegistrationClaimOutcome.unreachable;
    } catch (error) {
      if (kDebugMode) debugPrint('[auth] pending claim failed: $error');
      return RegistrationClaimOutcome.unreachable;
    }
  }

  Future<RegistrationClaimOutcome> _dropClaim(
    RegistrationClaim claim,
    RegistrationClaimOutcome outcome,
  ) async {
    await pendingRegistrationStore?.clear();
    _recoveryPhone = _localPhone(claim.phone);
    registrationClaimNotice.value = outcome;
    return outcome;
  }

  static String _localPhone(String phone) =>
      phone.startsWith('+964') ? '0${phone.substring(4)}' : phone;

  /// نسيت كلمة المرور — يعيد إيصال طلبٍ معلَّق تحسمه الإدارة.
  Future<AccountRequestReceipt> forgotPassword({
    required String phone,
    required String username,
    required String gender,
    required String levelKey,
  }) => forgotPasswordUsecase.call(
    phone: phone,
    username: username,
    gender: gender,
    levelKey: levelKey,
  );

  /// تحديث الملف الشخصي (الاسم أو الصورة) عبر `PATCH /auth/me` ثم مزامنة
  /// الحالة المحلية حتى تنعكس التعديلات على بقية الشاشات فوراً.
  Future<void> updateProfile({
    String? username,
    String? avatar,
    bool clearAvatar = false,
    String? gender,
    String? preferredLanguage,
  }) async {
    if (_user == null) return;
    final updated = await updateProfileUsecase.call(
      username: username,
      avatarUrl: avatar,
      clearAvatar: clearAvatar,
      gender: gender,
      preferredLanguage: preferredLanguage,
    );
    _user = updated;
    await localStorage.updateUser(jsonEncode(updated.toJson()));
    emit(AuthAuthenticated(user: updated));
  }

  /// تغيير كلمة المرور من الإعدادات — مستخدم مسجّل دخوله بالفعل، بلا رمز تحقق.
  ///
  /// [CRITICAL] الجلسة العائدة تُحفظ فوراً: الخادم أبطل التوكن القديم برفع
  /// `token_version`، فلو بقي في التخزين لرُفض الطلبُ التالي (أيّاً كان —
  /// تبديل لغة، فتح السلة) بـ`SESSION_REVOKED` وخرج المستخدم بلا سبب ظاهر.
  Future<void> changePassword({
    required String currentPassword,
    required String newPassword,
  }) async {
    final session = await changePasswordUsecase.call(
      currentPassword: currentPassword,
      newPassword: newPassword,
    );
    await _saveSession(session.token, session.user);
    final renewed = onSessionRenewed;
    if (renewed != null) unawaited(renewed().catchError((Object _) {}));
  }

  /// الخادم رفض الجلسة (401 برمز توكن، أو 403 حسابٌ موقوف) للطلب الذي حمل
  /// [rejectedToken].
  ///
  /// [CRITICAL] (2026-11-20) تُمسح الجلسة **فقط** إن كان التوكن المرفوض هو
  /// المحفوظ الآن. طلبٌ بطيء أُرسل بتوكنٍ قديم ثم دخل المستخدم من جديد (أو غيّر
  /// كلمة مروره فحُفظ توكنٌ جديد) كان ردُّه المتأخّر يمسح الجلسة الجديدة —
  /// خروجٌ «من لا شيء» بعد دخولٍ ناجح. طلبٌ بلا توكن لا جلسة له تُمسح.
  Future<void> sessionRejected(String? rejectedToken) async {
    if (rejectedToken == null) return;
    if (localStorage.token != rejectedToken) {
      if (kDebugMode) debugPrint('[auth] ignored a rejection for a token that is no longer current');
      return;
    }
    await forceLogout();
  }

  /// تجديد الجلسة إن بلغ عمر التوكن [renewAfter] — من حدث نشاطٍ حقيقي فقط.
  ///
  /// لا يُخرج المستخدم أبداً بنفسه: فشل الشبكة يُبقي التوكن كما هو (يُجرَّب في
  /// النشاط التالي)، ورفضُ الخادم (منتهٍ أو مُبطل) يمرّ عبر معترِض العميل إلى
  /// [sessionRejected] بالتوكن الذي أُرسل. والتوكن الجديد لا يُحفظ إن تغيّر
  /// المحفوظ أثناء الطلب (دخولٌ آخر أو خروج) — الأحدث يفوز.
  Future<void> renewIfDue() {
    final running = _renewing;
    if (running != null) return running;
    final next = _renewIfDue().whenComplete(() => _renewing = null);
    _renewing = next;
    return next;
  }

  Future<void> _renewIfDue() async {
    final renew = renewSession;
    final token = localStorage.token;
    if (renew == null || token == null || token.isEmpty) return;
    final issuedAt = _issuedAt(token);
    if (issuedAt == null || _clock().difference(issuedAt) < renewAfter) return;
    try {
      final result = await renew();
      final fresh = result.token;
      if (!result.renewed || fresh == null || fresh.isEmpty) return;
      if (localStorage.token != token) return;
      await localStorage.replaceToken(fresh);
    } catch (error) {
      if (kDebugMode) debugPrint('[auth] session renewal skipped: $error');
    }
  }

  /// `iat` من حمولة التوكن — قراءةٌ محلية لتقرير «هل حان التجديد؟» فقط. لا
  /// تحقّق من التوقيع هنا: الحكم للخادم دائماً.
  static DateTime? _issuedAt(String token) {
    final parts = token.split('.');
    if (parts.length != 3) return null;
    try {
      final payload = jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))));
      final iat = payload is Map<String, dynamic> ? payload['iat'] : null;
      return iat is num ? DateTime.fromMillisecondsSinceEpoch(iat.toInt() * 1000) : null;
    } catch (_) {
      return null;
    }
  }

  /// مسح الجلسة بشكل إجباري — الخروج الذي يطلبه المستخدم ([logout]) أو رفضٌ
  /// تحقّق أنه للتوكن الحالي ([sessionRejected]).
  Future<void> forceLogout() async {
    if (!isLoggedIn && _user == null) return;
    await localStorage.logout();
    _user = null;
    emit(const AuthUnauthenticated());
  }

  /// تسجيل الخروج ومسح الجلسة — بعد إلغاء ما يحتاج التوكن ([beforeLogout]) ثم
  /// إبطال جلسة هذا الجهاز على الخادم ([endServerSession]).
  ///
  /// الترتيب مقصود: إلغاء تسجيل الجهاز قبل الإبطال (بعده يرتدّ بـ401)، والإبطال
  /// قبل المسح (التوكن يُقرأ من التخزين). كلاهما لا يُفشل الخروج.
  ///
  /// [forceLogout] (‏401) لا يستدعيه: التوكن ميّتٌ أصلاً، وما يبطله الخادم
  /// (`token_version`) يبطل أجهزة الحساب معه.
  Future<void> logout() async {
    final hook = beforeLogout;
    if (hook != null && isLoggedIn) {
      try {
        await hook().timeout(beforeLogoutTimeout);
      } catch (_) {
        // مهلةٌ أو عطل: الخروج يمضي — انظر [beforeLogout].
      }
    }
    final endOnServer = endServerSession;
    if (endOnServer != null && isLoggedIn) {
      try {
        await endOnServer().timeout(endServerSessionTimeout);
      } catch (error) {
        // بلا شبكة، مهلة، ردٌّ خاطئ: الخروج المحلي يمضي. التوكن يبقى صالحاً على
        // الخادم حتى انتهائه — كما كان الخروج قبل STEP 94.
        if (kDebugMode) debugPrint('[auth] server logout skipped: $error');
      }
    }
    await forceLogout();
  }

  Future<void> _saveSession(String token, User user) async {
    await localStorage.saveSession(token, jsonEncode(user.toJson()));
    // أي دخولٍ (يدويٍّ أو تلقائي) يُنهي التذكرة المعلَّقة: الجلسة صارت قائمة.
    _recoveryPhone = null;
    try {
      await pendingRegistrationStore?.clear();
    } catch (_) {}
    _user = user;
    emit(AuthAuthenticated(user: user));
    await _syncPreferredLanguage();
  }

  /// يدفع لغة الواجهة إلى الخادم إن خالفت ما يحفظه عن هذا الحساب.
  ///
  /// [CRITICAL] الخادم يحسم لغة كل ردٍّ مصادَق بعمود `preferred_language`
  /// **قبل** ترويسة `Accept-Language`. كان التطبيق لا يرسل الاثنين، فبقي
  /// العمود على `ar` لكل حساب، وبقيت الأقسام والمنتجات ورسائل الخطأ عربيةً
  /// في واجهةٍ كردية لمستخدمٍ مسجَّل. تُستدعى عند كل جلسةٍ يؤكّدها الخادم
  /// (دخول، تسجيل، استعادة) وعند تبديل اللغة من الإعدادات.
  ///
  /// تفشل بصمت: مزامنةُ تفضيلٍ لا يجوز أن تُفشل دخولاً أو تبديلَ لغة.
  /// الفرق يُعاد دفعه في الجلسة التالية.
  Future<void> syncPreferredLanguage() => _syncPreferredLanguage();

  Future<void> _syncPreferredLanguage() async {
    final user = _user;
    final language = languageOf?.call();
    if (user == null || language == null) return;
    if (user.preferredLanguage == language.code) return;
    try {
      await updateProfile(preferredLanguage: language.code);
    } catch (error) {
      // انظر أعلاه — صامتٌ للمستخدم، لا للمطوّر: السبب يُطبع في التطوير حتى
      // لا يضيع خلف «تبديل اللغة أخرجني» بلا أثر.
      if (kDebugMode) debugPrint('[auth] preferred-language sync failed: $error');
    }
  }

  @override
  Future<void> close() {
    registrationClaimNotice.dispose();
    return super.close();
  }
}
