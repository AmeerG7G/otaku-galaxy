import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../../domain/entities/registration_claim.dart';

/// تذكرة الدخول التلقائي المعلَّقة — في التخزين الآمن نفسه الذي يحمل التوكن.
///
/// [SECURITY] السرّ في التخزين الآمن وحده، ويُمسح عند الاستبدال أو الرفض أو
/// بطلان التذكرة أو أي دخولٍ يدوي. لا كلمة مرور هنا بأي صورة.
abstract interface class PendingRegistrationStore {
  Future<RegistrationClaim?> read();
  Future<void> write(RegistrationClaim claim);
  Future<void> clear();
}

class SecurePendingRegistrationStore implements PendingRegistrationStore {
  const SecurePendingRegistrationStore();

  static const _key = 'pending_registration_claim';
  static const _storage = FlutterSecureStorage();

  @override
  Future<RegistrationClaim?> read() async {
    try {
      final raw = await _storage.read(key: _key);
      if (raw == null) return null;
      return RegistrationClaim.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      // قيمةٌ تالفة لا تعلق التطبيق: تُمسح، والدخول اليدوي يبقى متاحاً.
      await clear();
      return null;
    }
  }

  @override
  Future<void> write(RegistrationClaim claim) =>
      _storage.write(key: _key, value: jsonEncode(claim.toJson()));

  @override
  Future<void> clear() async {
    try {
      await _storage.delete(key: _key);
    } catch (_) {}
  }
}

/// للاختبارات — ذاكرةٌ بلا منصّة.
class MemoryPendingRegistrationStore implements PendingRegistrationStore {
  MemoryPendingRegistrationStore([this.value]);

  RegistrationClaim? value;

  @override
  Future<RegistrationClaim?> read() async => value;

  @override
  Future<void> write(RegistrationClaim claim) async => value = claim;

  @override
  Future<void> clear() async => value = null;
}
