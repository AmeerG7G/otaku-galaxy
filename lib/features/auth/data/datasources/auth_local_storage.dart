import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// تخزين الجلسة: التوكن في التخزين الآمن [FlutterSecureStorage]
/// وصورة المستخدم في ذاكرة التطبيق مع نسخة احتياطية آمنة.
class AuthLocalStorage {
  AuthLocalStorage();

  static const _tokenKey = 'auth_token';
  static const _userKey = 'auth_user';

  final FlutterSecureStorage _storage = const FlutterSecureStorage();

  String? _token;
  String? _userJson;

  /// قراءة الجلسة المحفوظة عند بدء التشغيل (تُستدعى مرة واحدة في DI).
  Future<void> load() async {
    // [CRITICAL] (2026-11-20) قراءةٌ تفشل (مخزن المفاتيح تالف، نسخةٌ مستعادة
    // من جهازٍ آخر لا يُفكّ تشفيرها) كانت ترمي من حقن الاعتماديات قبل
    // `runApp` — فلا يقلع التطبيق أصلاً. الآن: جلسةٌ غائبة، وسببٌ في السجلّ
    // (نوع الخطأ وحده، لا قيمة مخزّنة)، ومحاولةُ مسحٍ لما لا يُقرأ كي لا يتكرّر.
    // `resetOnError` (الافتراضي في الحزمة) يمحو المخزن بنفسه في أغلب الحالات؛
    // هذا ما يبقى حين ترمي القراءة رغم ذلك. ونسخ الاحتياط لا تحمل هذه الملفات
    // أصلاً (`android/app/src/main/res/xml/*_rules.xml`).
    try {
      _token = await _storage.read(key: _tokenKey);
      _userJson = await _storage.read(key: _userKey);
    } catch (error) {
      _token = null;
      _userJson = null;
      debugPrint('[auth-storage] session unreadable (${error.runtimeType}) — starting signed out');
      try {
        await _storage.delete(key: _tokenKey);
        await _storage.delete(key: _userKey);
      } catch (_) {
        // لا شيء آخر يُفعل: الجلسة غائبة، والدخول التالي يكتب من جديد.
      }
    }
  }

  /// يستبدل التوكن وحده بعد تجديد الجلسة — بيانات المستخدم كما هي.
  Future<void> replaceToken(String token) async {
    _token = token;
    await _storage.write(key: _tokenKey, value: token);
  }

  bool get isLoggedIn => _token != null && _token!.isNotEmpty;

  String? get token => _token;

  String? getUserJson() => _userJson;

  Future<void> saveSession(String token, String userJson) async {
    _token = token;
    _userJson = userJson;
    await _storage.write(key: _tokenKey, value: token);
    await _storage.write(key: _userKey, value: userJson);
  }

  Future<void> updateUser(String userJson) async {
    _userJson = userJson;
    await _storage.write(key: _userKey, value: userJson);
  }

  Future<void> logout() async {
    _token = null;
    _userJson = null;
    await _storage.delete(key: _tokenKey);
    await _storage.delete(key: _userKey);
  }
}
