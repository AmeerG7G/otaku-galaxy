import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

import '../config/app_config.dart';
import '../errors/app_exception.dart';
import 'media_url.dart';

/// مخطّط أنواع الإشعارات الذي تقرؤه هذه النسخة (`X-Notification-Schema`).
/// يُرفع مع كل نوعٍ جديد يعرضه التطبيق، ويرفعه الخادم معه
/// (`backend/src/domain/notificationSchema.ts`).
const String notificationSchema = '2';

/// عميل الـ API المركزي على [Dio].
///
/// يقرأ التوكن تلقائياً عبر [tokenProvider] ويضيفه لرؤوس الطلبات،
/// وعند رفض الجلسة (401، أو 403 لحساب موقوف) ينظّف الجلسة عبر
/// [onUnauthorized] ثم يرمي [AppException].
/// جميع الإجابات تمر عبر المغلف الموحّد `{ success, data, message }`.
class ApiClient {
  ApiClient({
    AppConfig? config,
    this.tokenProvider,
    this.onUnauthorized,
    this.appVersionProvider,
    this.languageProvider,
    Dio? dio,
  }) : _dio =
           dio ??
           Dio(
             BaseOptions(
               baseUrl:
                   config?.effectiveApiBaseUrl ??
                   AppConfig.development.effectiveApiBaseUrl,
               connectTimeout: const Duration(seconds: 15),
               receiveTimeout: const Duration(seconds: 15),
               sendTimeout: const Duration(seconds: 15),
               headers: {
                 'Content-Type': 'application/json',
                 'Accept': 'application/json',
               },
             ),
           ) {
    // أصل الوسائط يتبع العنوان الفعلي لهذا العميل دائماً — انظر
    // [configureMediaOriginFromBaseUrl]. بدون هذا السطر يمكن أن ينجح الـAPI
    // وتفشل الصور وحدها حين يُضبط العنوان من خارج حقن الاعتماديات.
    configureMediaOriginFromBaseUrl(_dio.options.baseUrl);

    _dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) {
          final token = tokenProvider?.call();
          if (token != null && token.isNotEmpty) {
            options.headers['Authorization'] = 'Bearer $token';
          }
          // نسخة التطبيق المثبَّتة — يقرؤها الخادم ليرفض العمليات المحميّة
          // القادمة من نسخة دون الحدّ الأدنى المدعوم. الحاجز في Flutter
          // يُتجاوَز بتعديل التطبيق؛ هذا الرأس هو ما يجعل الفرض خادميّاً.
          // فارغةً تُحذف تماماً: الخادم يمرّر الرأس الغائب عمداً.
          final appVersion = appVersionProvider?.call();
          if (appVersion != null && appVersion.isNotEmpty) {
            options.headers['X-App-Version'] = appVersion;
          }
          // [STEP 96] أنواع الإشعارات التي تقرؤها هذه النسخة (المخطّط ٢). بلا
          // هذا الرأس يُخفي الخادم كل نوعٍ لا يعرفه تطبيق 1.0.1 وما قبله —
          // وهذه النسخة تعرفها كلها، و`unknown` يحمي مما يأتي بعدها.
          options.headers['X-Notification-Schema'] = notificationSchema;
          // لغة الواجهة — بها يحسم الخادم أسماء الأقسام والمنتجات والخيارات
          // ورسائل الخطأ للزائر (الرئيسية والأقسام والتفاصيل تُقرأ بلا
          // مصادقة). للمسجَّل يسبقها عمود `preferred_language` الذي يزامنه
          // `AuthCubit`. بلا هذه الترويسة كان الخادم يرى كل طلب عربياً.
          final language = languageProvider?.call();
          if (language != null && language.isNotEmpty) {
            options.headers['Accept-Language'] = language;
          }
          // «قريباً — السعر يُعلن لاحقاً» (084): الكتالوج يُخفي المنتج بلا سعر
          // عن كل عميلٍ لا يطلبه، لأن النسخ المثبَّتة الأقدم تقرأ السعر الغائب
          // صفراً. هذه النسخة تعرضه بلا سعر ولا زرّ إضافة (`priceAnnounced`)،
          // فتطلبه كما يفعل المتجر على الويب — فيرى الزبون في التطبيق ما يراه
          // هناك (2026-10-26).
          options.headers['X-OG-Unpriced'] = '1';
          _log(
            '▶ [$platformLabel] base=${_dio.options.baseUrl} '
            '${options.method} ${options.uri}',
          );
          handler.next(options);
        },
        onError: (error, handler) {
          final response = error.response;
          _log(
            '✖ [$platformLabel] DioException '
            'type=${error.type.name} '
            'error=${error.error} '
            'message="${error.message ?? 'no message'}" '
            'url=${error.requestOptions.uri} '
            'method=${error.requestOptions.method} '
            'status=${response?.statusCode} '
            'response=${response?.data}',
          );
          if (!_skipsSessionEnd(error.requestOptions) &&
              _endsSession(response?.statusCode, response?.data)) {
            _endSession(error.requestOptions, response?.statusCode, response?.data);
          }
          _signalIfUpdateRequired(response?.statusCode, response?.data);
          handler.next(error);
        },
      ),
    );
  }


  /// رموز 401 التي تعني فعلاً أن التوكن مرفوض — وهي وحدها ما يُنهي الجلسة.
  ///
  /// `UNAUTHORIZED` هو رمز وسيط المصادقة (توكن غائب/منتهٍ/حساب محذوف)،
  /// و`SESSION_REVOKED` هو إبطال النسخة بعد تغيير كلمة المرور أو الإيقاف.
  static const _sessionEndingCodes = {'UNAUTHORIZED', 'SESSION_REVOKED'};

  /// هل تعني هذه الاستجابة أن الجلسة انتهت فعلاً؟
  ///
  /// 401 = رفض التوكن (منتهٍ، أو أُبطل بعد تغيير كلمة المرور) — **بشرط** أن
  /// يكون رمز الخطأ رمزَ توكن (أو غائباً: ردٌّ ليس من الـAPI أصلاً). كان كل
  /// 401 يُنهي الجلسة، فأي 401 «تجاري» من خدمةٍ ما (كلمة حالية خاطئة عند
  /// تغيير كلمة المرور) يُخرج صاحبَ جلسةٍ صالحة. الخادم صار يردّ 400 على
  /// ذلك، وهذا الشرط يحمي من أي رمزٍ مشابه يظهر لاحقاً.
  /// 403 مع `ACCOUNT_SUSPENDED` = الحساب أُوقف بعد إصدار التوكن؛ بدون هذه
  /// الحالة يبقى المستخدم «مسجّلاً» شكلاً بينما يُرفض كل طلب، فيرى أخطاءً
  /// متكررة بلا تفسير. أما 403 الأخرى (نقص صلاحية، رقم غير مفعَّل) فليست
  /// نهايةَ جلسة ولا يجوز أن تُخرجه.
  ///
  /// [CRITICAL] (2026-11-20) 401 **بلا رمزٍ معروف** لا يُنهي الجلسة بعد اليوم.
  /// ردٌّ ليس من الـAPI أصلاً (صفحة HTML من وسيط، جسمٌ تالف، 401 من خدمةٍ
  /// خارجية) كان يُخرج صاحب جلسةٍ صالحة. نهاية الجلسة قرارٌ يقوله الخادم
  /// برمزه، لا تخمينٌ من الحالة وحدها.
  static bool endsSession(int? status, dynamic data) {
    final code = data is Map<String, dynamic> ? codeOf(data) : null;
    if (status == 401) return code != null && _sessionEndingCodes.contains(code);
    if (status != 403) return false;
    return code == 'ACCOUNT_SUSPENDED';
  }

  bool _endsSession(int? status, dynamic data) => endsSession(status, data);

  /// يُنهي الجلسة ويسجّل — في التطوير — أيَّ طلبٍ تسبّب في ذلك، حتى يُقرأ
  /// «خرجتُ فجأة» من السجل لا من التخمين.
  ///
  /// [CRITICAL] يمرّر **التوكن الذي رُفض** (من ترويسة الطلب نفسه)، لا «الجلسة
  /// الحالية». ردٌّ متأخّر لطلبٍ أُرسل بتوكنٍ قديم — قبل دخولٍ جديد أو تغيير
  /// كلمة مرور — يصل بعد حفظ التوكن الجديد؛ المستمع يقارن ولا يمسح الجديد.
  void _endSession(RequestOptions? request, int? status, dynamic data) {
    _log(
      '⛔ [$platformLabel] session ended by '
      '${request?.method} ${request?.uri} status=$status '
      'code=${data is Map<String, dynamic> ? _codeFrom(data) : null}',
    );
    onUnauthorized?.call(bearerTokenOf(request));
  }

  /// التوكن الذي أُرسل مع [request] — `null` لطلبٍ بلا جلسة.
  static String? bearerTokenOf(RequestOptions? request) {
    final header = request?.headers['Authorization'];
    if (header is! String || !header.startsWith('Bearer ')) return null;
    final token = header.substring(7);
    return token.isEmpty ? null : token;
  }

  /// الخادم رفض الطلب لأن النسخة المثبَّتة دون الحدّ الأدنى المدعوم.
  ///
  /// [CRITICAL] كان هذا الردّ (426 `APP_UPDATE_REQUIRED`) يصل رسالةَ خطأٍ عادية
  /// لكل طلب، ولا يعرف حاجز التحديث به إلا عند الاستئناف التالي — فمن رُفع
  /// الحدّ وتطبيقه مفتوح يرى أخطاءً متتالية بلا تفسير. الآن يُبلَّغ
  /// [onUpdateRequired] فيعيد الحاجز فحصه من الخادم فوراً؛ الحكم يبقى له.
  void _signalIfUpdateRequired(int? status, dynamic data) {
    if (status != 426) return;
    final code = data is Map<String, dynamic> ? _codeFrom(data) : null;
    if (code == 'APP_UPDATE_REQUIRED') onUpdateRequired?.call();
  }

  /// وصف منصة التشغيل الحالية للتشخيص (ويب / أندرويد / آيفون / سطح مكتب).
  String get platformLabel {
    if (kIsWeb) return 'web';
    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        return 'android';
      case TargetPlatform.iOS:
        return 'ios';
      case TargetPlatform.linux:
        return 'linux';
      case TargetPlatform.macOS:
        return 'macos';
      case TargetPlatform.windows:
        return 'windows';
      case TargetPlatform.fuchsia:
        return 'fuchsia';
    }
  }

  /// عنوان قاعدة الـ API الفعلي داخل Dio — للطباعة في سجلات التشخيص.
  String get probeBaseUrl => _dio.options.baseUrl;

  /// سجل تطويري يظهر العنوان الكامل والخطأ الحقيقي قبل أي تعميم.
  void _log(String message) {
    if (kDebugMode) debugPrint(message);
  }

  final Dio _dio;

  /// مزوّد التوكن الحالي (يُقرأ عند كل طلب).
  String? Function()? tokenProvider;

  /// استدعاء عند رفض الخادم للجلسة — يتلقّى التوكن الذي رُفض (أو `null`).
  void Function(String? rejectedToken)? onUnauthorized;

  /// استدعاء حين يرفض الخادم طلباً لأن النسخة دون الحدّ (426) — يربطه
  /// `AppVersionRepository` بحاجز التحديث.
  void Function()? onUpdateRequired;

  /// النسخة المثبَّتة المعلَنة للخادم (تُقرأ عند كل طلب، متزامنةً).
  String? Function()? appVersionProvider;

  /// رمز لغة الواجهة (`ar` / `ckb`) لترويسة `Accept-Language` — يُقرأ عند
  /// كل طلب لأن اللغة تتبدّل بعد بناء العميل.
  String? Function()? languageProvider;

  /// ربط الجلسة بعد بناء العميل (لتجنب الاعتماد الدائري في DI).
  void attachAuth({
    String? Function()? tokenProvider,
    void Function(String? rejectedToken)? onUnauthorized,
  }) {
    this.tokenProvider = tokenProvider ?? this.tokenProvider;
    this.onUnauthorized = onUnauthorized ?? this.onUnauthorized;
  }

  /// GET — يعيد حقل `data` من المغلف الموحّد.
  ///
  /// `headers` ترويساتٌ إضافية لهذا الطلب وحده — إشارة القياس (`X-OG-Track`)
  /// مثلاً، ولا شيء من ترويسات الجلسة.
  Future<dynamic> get(
    String path, {
    Map<String, dynamic>? query,
    Map<String, String>? headers,
  }) => _request(
    () => _dio.get<dynamic>(
      path,
      queryParameters: query,
      options: headers == null ? null : Options(headers: headers),
    ),
  );

  /// POST — يعيد حقل `data` من المغلف الموحّد. [headers] لطلبٍ بعينه
  /// (`Idempotency-Key` لإنشاء الطلب) فوق ترويسات العميل الثابتة.
  Future<dynamic> post(
    String path, {
    Object? body,
    Map<String, String>? headers,
  }) =>
      _request(
        () => _dio.post<dynamic>(
          path,
          data: body,
          options: headers == null ? null : Options(headers: headers),
        ),
      );

  /// علامة طلبٍ لا يُنهي ردُّه الجلسة عبر [onUnauthorized] — انظر [postEndingSession].
  static const _skipSessionEndKey = 'og.skipSessionEnd';

  static bool _skipsSessionEnd(RequestOptions? request) =>
      request?.extra[_skipSessionEndKey] == true;

  /// POST لطلبٍ **يُنهي الجلسة بنفسه** — الخروج (`/auth/logout`، STEP 94).
  ///
  /// [CRITICAL] ردّه — أياً كان — لا يمرّ إلى [onUnauthorized]: الخروج يمسح الجلسة
  /// المحلية بعده في كل الأحوال، و401 منه (توكنٌ مشوَّه) كان سيطلق مسحاً ثانياً
  /// متزامناً مع الأول. الخطأ يُرمى كما هو، والمستدعي يتجاهله.
  Future<dynamic> postEndingSession(String path) => _request(
    () => _dio.post<dynamic>(
      path,
      options: Options(extra: {_skipSessionEndKey: true}),
    ),
  );

  /// PUT — يعيد حقل `data` من المغلف الموحّد.
  Future<dynamic> put(String path, {Object? body}) =>
      _request(() => _dio.put<dynamic>(path, data: body));

  /// PATCH — يعيد حقل `data` من المغلف الموحّد.
  Future<dynamic> patch(String path, {Object? body}) =>
      _request(() => _dio.patch<dynamic>(path, data: body));

  /// مهلة إرسال الرفع واستقباله — لا مهلة طلبات JSON.
  ///
  /// [CRITICAL] `sendTimeout` في Dio على المنصّات الأصلية يحدّ **الجسم كلّه**
  /// (`addStream(...).timeout`)، و١٥ ثانية كانت تقطع رفعاً سليماً لصورة
  /// ٦٠٠ كيلوبايت على خطٍّ دون ٣٢٠ كيلوبت/ث — لا يظهر على `localhost` أبداً.
  /// الصور مصغَّرة قبل الرفع (≤ ١٦٠٠ بكسل)، فدقيقةٌ تكفي خطّاً ضعيفاً جداً.
  static const uploadTimeout = Duration(seconds: 60);

  /// يرفع صورةً واحدة كـ multipart ويعيد **مرجعها المخزَّن** (`/uploads/...`).
  ///
  /// الغرض (`purpose`) يحدّد وجهة التخزين على الخادم؛ العميل مسموح له
  /// برفع صور التقييمات والصورة الشخصية فقط.
  ///
  /// [CRITICAL] من **البايتات** لا من مسار ملف: `MultipartFile.fromFile`
  /// يحتاج `dart:io` فيرمي `UnsupportedError` على الويب دائماً. والنوع
  /// المعلَن من **توقيع البايتات** لا من امتداد الاسم: `image_picker` على
  /// أندرويد يعيد ترميز الصورة ويُبقي امتداد الأصل (`scaled_….heic`)، فكان
  /// Dio يعلن `image/heic` لبايتاتٍ هي JPEG. الاسم المرسَل محايد (`image.jpg`)
  /// — اسم ملف الزبون لا يغادر جهازه.
  ///
  /// ردٌّ ناجح بلا مرجع صالح يرمي [AppException] (`errUnexpectedResponse`)
  /// ولا يعيد قيمة فارغة: الصورة الشخصية كانت تُمسح حين يمرّ `null` إلى الحفظ.
  Future<String> uploadImage(
    String path, {
    required Uint8List bytes,
    required String purpose,
  }) async {
    final type = _sniffImage(bytes);
    final data = await _request(() {
      final form = FormData.fromMap({
        'file': MultipartFile.fromBytes(
          bytes,
          filename: 'image${type?.extension ?? ''}',
          contentType: type == null ? null : DioMediaType.parse(type.mime),
        ),
        'purpose': purpose,
      });
      return _dio.post<dynamic>(
        path,
        data: form,
        options: Options(
          sendTimeout: uploadTimeout,
          receiveTimeout: uploadTimeout,
        ),
      );
    });
    final url = data is Map<String, dynamic> ? data['url'] : null;
    if (url is String &&
        (url.startsWith('/uploads/') ||
            url.startsWith('https://') ||
            url.startsWith('http://'))) {
      return url;
    }
    throw const AppException(
      'unexpected_response',
      messageKey: 'errUnexpectedResponse',
    );
  }

  /// النوع الحقيقي من التوقيع الثنائي — مرآة `sniffImageMime` في الخادم.
  /// غير المعروف يُرسَل بلا نوعٍ مُدَّعى، والحكم للخادم.
  static ({String mime, String extension})? _sniffImage(Uint8List b) {
    if (b.length >= 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff) {
      return (mime: 'image/jpeg', extension: '.jpg');
    }
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (b.length >= 8 && List.generate(8, (i) => b[i] == png[i]).every((ok) => ok)) {
      return (mime: 'image/png', extension: '.png');
    }
    if (b.length >= 12 &&
        String.fromCharCodes(b.sublist(0, 4)) == 'RIFF' &&
        String.fromCharCodes(b.sublist(8, 12)) == 'WEBP') {
      return (mime: 'image/webp', extension: '.webp');
    }
    return null;
  }

  /// DELETE — يعيد حقل `data` من المغلف الموحّد.
  Future<dynamic> delete(String path) =>
      _request(() => _dio.delete<dynamic>(path));

  /// فحص اتصال مباشر بـ /health (بدون أي تعديل على معالجة الأخطاء).
  Future<HealthProbe> probeHealth() async {
    final base = _dio.options.baseUrl;
    final origin = base.endsWith('/api')
        ? base.substring(0, base.length - 4)
        : base;
    final url = '$origin/health';
    _log('▶ [$platformLabel] base=${_dio.options.baseUrl} GET $url (probe)');
    try {
      final response = await _dio.get<dynamic>(
        url,
        options: Options(
          headers: {'Accept': 'application/json'},
          extra: {'skipEnvelope': true},
        ),
      );
      return HealthProbe(
        url: url,
        reachable: true,
        statusCode: response.statusCode,
        rawBody: response.data?.toString(),
      );
    } on DioException catch (e) {
      return HealthProbe(
        url: url,
        reachable: false,
        dioType: e.type.name,
        dioError: e.error?.toString(),
        dioMessage: e.message,
        statusCode: e.response?.statusCode,
      );
    } catch (e) {
      return HealthProbe(url: url, reachable: false, rawError: '$e');
    }
  }

  Future<dynamic> _request(Future<Response<dynamic>> Function() send) async {
    try {
      final response = await send();
      return _unwrap(response.statusCode ?? 0, response.data, response.requestOptions);
    } on DioException catch (e) {
      // المعترِض أنهى الجلسة أصلاً لهذا الخطأ؛ `forceLogout` يتجاهل التكرار.
      throw _toAppException(e);
    }
  }

  /// فكّ المغلف الموحّد: نجاح = `data`، فشل = [AppException] برسالة الخادم.
  dynamic _unwrap(int statusCode, dynamic data, [RequestOptions? request]) {
    if (!_skipsSessionEnd(request) && _endsSession(statusCode, data)) {
      _endSession(request, statusCode, data);
    }
    _signalIfUpdateRequired(statusCode, data);
    if (data is! Map<String, dynamic>) {
      throw AppException(
        'unexpected_response',
        messageKey: 'errUnexpectedResponse',
        statusCode: statusCode,
      );
    }
    if (data['success'] == true) {
      return data['data'];
    }
    final serverMessage = _serverMessage(data);
    throw AppException(
      serverMessage ?? 'http_$statusCode',
      messageKey: serverMessage == null ? _fallbackKeyFor(statusCode) : null,
      statusCode: statusCode,
      code: _codeFrom(data),
    );
  }

  /// رمز الخطأ من مغلف الخادم: `{ error: { code } }`.
  String? _codeFrom(Map<String, dynamic> data) => codeOf(data);

  static String? codeOf(Map<String, dynamic> data) {
    final error = data['error'];
    if (error is Map<String, dynamic>) {
      final code = error['code'];
      if (code is String && code.trim().isNotEmpty) return code;
    }
    return null;
  }

  /// رسالة الخادم إن وُجدت — وهي مصرَّفةٌ بلغة صاحبها أصلاً.
  String? _serverMessage(Map<String, dynamic> data) {
    final message = data['message'];
    if (message is String && message.trim().isNotEmpty) return message;
    return null;
  }

  /// مفتاح النصّ الاحتياطي حين لا يرسل الخادم رسالة.
  String _fallbackKeyFor(int statusCode) => switch (statusCode) {
        400 => 'errBadRequest',
        401 => 'errSessionExpired',
        403 => 'errForbidden',
        404 => 'errNotFound',
        409 => 'errConflict',
        429 => 'errTooManyRequests',
        _ => 'errServerUnreachable',
      };

  AppException _toAppException(DioException error) {
    final response = error.response;
    if (response != null) {
      final data = response.data;
      final status = response.statusCode ?? 500;
      if (data is Map<String, dynamic>) {
        final serverMessage = _serverMessage(data);
        return AppException(
          serverMessage ?? 'http_$status',
          messageKey: serverMessage == null ? _fallbackKeyFor(status) : null,
          statusCode: status,
          code: _codeFrom(data),
        );
      }
      return AppException(
        'http_$status',
        messageKey: 'errServerStatus',
        statusCode: status,
      );
    }
    switch (error.type) {
      case DioExceptionType.connectionTimeout:
      case DioExceptionType.sendTimeout:
      case DioExceptionType.receiveTimeout:
        return AppException(
          error.message ?? 'timeout',
          messageKey: 'errTimeout',
        );
      case DioExceptionType.connectionError:
        return AppException(
          error.message ?? 'connection error',
          messageKey: 'errConnection',
        );
      default:
        return AppException(
          error.message ?? 'unexpected',
          messageKey: error.message == null ? 'unexpectedError' : null,
        );
    }
  }
}

/// نتيجة فحص الاتصال بـ /health — تعرض الخطأ الخام دون ترجمة/إخفاء.
class HealthProbe {
  const HealthProbe({
    required this.url,
    required this.reachable,
    this.statusCode,
    this.rawBody,
    this.dioType,
    this.dioError,
    this.dioMessage,
    this.rawError,
  });

  final String url;
  final bool reachable;
  final int? statusCode;
  final String? rawBody;
  final String? dioType;
  final String? dioError;
  final String? dioMessage;
  final String? rawError;

  @override
  String toString() {
    if (reachable) {
      return 'REACHABLE: $url -> HTTP ${statusCode ?? '?'} $rawBody';
    }
    return 'UNREACHABLE: $url -> '
        'DioException[${dioType ?? '?'}] '
        'error=${dioError ?? '?'} '
        'message=${dioMessage ?? '?'} '
        'status=${statusCode ?? '?'} '
        'raw=${rawError ?? '?'}';
  }
}
