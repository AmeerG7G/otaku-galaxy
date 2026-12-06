import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

/// خطأ من الخادم أو الشبكة — الرسالة عربية جاهزة للعرض.
class ApiException implements Exception {
  ApiException(this.message, {this.status = 0, this.code});

  final String message;
  final int status;
  final String? code;

  /// الجلسة انتهت أو أُبطلت (أو أُوقف الحساب): لا علاج إلا دخولٌ جديد.
  bool get endsSession =>
      status == 401 || (status == 403 && code == 'ACCOUNT_SUSPENDED');

  @override
  String toString() => message;
}

class LoginResult {
  const LoginResult({
    required this.token,
    required this.userId,
    required this.username,
    required this.role,
  });

  final String token;
  final String userId;
  final String username;
  final String role;
}

/// عميل الـAPI — المسارات نفسها التي تستخدمها لوحة التحكم (`admin/src/api`).
class AdminApi {
  AdminApi({required this.baseUrl, http.Client? client})
    : _client = client ?? http.Client();

  final String baseUrl;
  final http.Client _client;

  static const _timeout = Duration(seconds: 15);

  Uri _uri(String path) => Uri.parse(
    '${baseUrl.endsWith('/') ? baseUrl.substring(0, baseUrl.length - 1) : baseUrl}$path',
  );

  Future<Map<String, dynamic>> _post(
    String path, {
    Object? body,
    String? token,
    Duration timeout = _timeout,
  }) async {
    final http.Response response;
    try {
      response = await _client
          .post(
            _uri(path),
            headers: {
              'Content-Type': 'application/json',
              'Accept-Language': 'ar',
              if (token != null) 'Authorization': 'Bearer $token',
            },
            body: body == null ? null : jsonEncode(body),
          )
          .timeout(timeout);
    } on TimeoutException {
      throw ApiException('انتهت مهلة الاتصال بالخادم — أعد المحاولة');
    } catch (_) {
      throw ApiException(
        'تعذّر الاتصال بالخادم — تحقّق من الإنترنت ثم أعد المحاولة',
      );
    }
    return _decode(response);
  }

  Future<Map<String, dynamic>> _get(
    String path, {
    required String token,
  }) async {
    final http.Response response;
    try {
      response = await _client
          .get(
            _uri(path),
            headers: {
              'Accept-Language': 'ar',
              'Authorization': 'Bearer $token',
            },
          )
          .timeout(_timeout);
    } on TimeoutException {
      throw ApiException('انتهت مهلة الاتصال بالخادم — أعد المحاولة');
    } catch (_) {
      throw ApiException(
        'تعذّر الاتصال بالخادم — تحقّق من الإنترنت ثم أعد المحاولة',
      );
    }
    return _decode(response);
  }

  static Map<String, dynamic> _decode(http.Response response) {
    Map<String, dynamic>? envelope;
    try {
      final decoded = jsonDecode(utf8.decode(response.bodyBytes));
      if (decoded is Map<String, dynamic>) envelope = decoded;
    } catch (_) {
      envelope = null;
    }
    final ok = response.statusCode >= 200 && response.statusCode < 300;
    if (ok && envelope != null && envelope['success'] != false) {
      final data = envelope['data'];
      return data is Map<String, dynamic> ? data : <String, dynamic>{};
    }
    final error = envelope?['error'];
    final code = error is Map ? error['code'] as String? : null;
    final message =
        envelope?['message'] as String? ?? _fallback(response.statusCode);
    throw ApiException(message, status: response.statusCode, code: code);
  }

  static String _fallback(int status) {
    if (status == 401) return 'الجلسة منتهية — سجّل الدخول من جديد';
    if (status == 403) return 'لا تملك صلاحية لهذا الإجراء';
    if (status == 429) return 'محاولات كثيرة — انتظر قليلاً ثم أعد المحاولة';
    if (status >= 500) return 'حدث خطأ غير متوقّع في الخادم';
    return 'تعذّر إكمال الطلب';
  }

  /// `POST /auth/login` — كما صفحة دخول اللوحة.
  Future<LoginResult> login(String phone, String password) async {
    final data = await _post(
      '/auth/login',
      body: {'phone': phone, 'password': password},
    );
    final user = data['user'];
    final token = data['token'];
    if (token is! String || user is! Map) {
      throw ApiException('ردّ غير متوقّع من الخادم');
    }
    return LoginResult(
      token: token,
      userId: '${user['id']}',
      username: '${user['username'] ?? ''}',
      role: '${user['role']}',
    );
  }

  /// `GET /admin/push/status` — يتحقّق أن الجلسة حيّة ويعيد حالة الدفع على الخادم.
  Future<Map<String, dynamic>> pushStatus(String token) =>
      _get('/admin/push/status', token: token);

  /// `POST /admin/devices` — الجهاز يستقبل ما دامت هذه الجلسة (هجرة ٠٨٢).
  Future<void> registerDevice(String token, String fcmToken) => _post(
    '/admin/devices',
    token: token,
    body: {'token': fcmToken, 'platform': 'android'},
  );

  /// `POST /admin/devices/unregister`.
  Future<void> unregisterDevice(String token, String fcmToken) => _post(
    '/admin/devices/unregister',
    token: token,
    body: {'token': fcmToken},
    timeout: const Duration(seconds: 5),
  );

  /// `POST /auth/logout` (STEP 94) — يُبطل هذه الجلسة وحدها.
  Future<void> logout(String token) =>
      _post('/auth/logout', token: token, timeout: const Duration(seconds: 5));
}

/// تاريخ انتهاء الجلسة من `exp` في التوكن (بلا تحقّق توقيع — للعرض فقط؛ الخادم هو الحكم).
DateTime? jwtExpiry(String token) {
  final parts = token.split('.');
  if (parts.length != 3) return null;
  try {
    final payload = jsonDecode(
      utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))),
    );
    final exp = payload is Map ? payload['exp'] : null;
    if (exp is num) {
      return DateTime.fromMillisecondsSinceEpoch(
        exp.toInt() * 1000,
        isUtc: true,
      );
    }
  } catch (_) {
    return null;
  }
  return null;
}
