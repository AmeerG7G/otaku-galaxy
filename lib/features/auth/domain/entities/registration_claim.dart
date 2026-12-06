/// تذكرة الدخول التلقائي بعد موافقة الإدارة — يصدرها `POST /auth/register`.
///
/// ═══ ما هي ═══ معرّفٌ وسرٌّ عشوائي يستبدلهما التطبيق **مرةً واحدة** بجلسةٍ
/// عادية (`POST /auth/register/claim`) بعد أن توافق الإدارة على الطلب. ليست
/// جلسة ولا تفتح شيئاً قبل الموافقة: الخادم وحده يحكم.
///
/// [SECURITY] تُحفظ في التخزين الآمن وحده (كالتوكن)، وكلمة المرور لا تُحفظ
/// أبداً — التذكرة هي ما يحلّ محلّها. [phone] للعرض واستئناف الدخول اليدوي فقط.
class RegistrationClaim {
  const RegistrationClaim({
    required this.id,
    required this.secret,
    required this.phone,
    required this.expiresAt,
  });

  final String id;
  final String secret;

  /// الرقم الذي سُجِّل به — يملأ حقل الدخول اليدوي إن تعذّر الدخول التلقائي.
  final String phone;
  final DateTime? expiresAt;

  bool isExpiredAt(DateTime now) {
    final end = expiresAt;
    return end != null && !now.isBefore(end);
  }

  /// من ردّ التسجيل (`data.claim`) — `null` حين لا تذكرة (استئنافٌ بكلمةٍ أخرى،
  /// أو خادمٌ أقدم من الميزة).
  static RegistrationClaim? fromRegisterJson(Object? json, {required String phone}) {
    if (json is! Map<String, dynamic>) return null;
    final id = json['id']?.toString() ?? '';
    final secret = json['secret']?.toString() ?? '';
    if (id.isEmpty || secret.isEmpty) return null;
    return RegistrationClaim(
      id: id,
      secret: secret,
      phone: phone,
      expiresAt: DateTime.tryParse(json['expiresAt']?.toString() ?? ''),
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'secret': secret,
    'phone': phone,
    'expiresAt': expiresAt?.toIso8601String(),
  };

  static RegistrationClaim? fromJson(Map<String, dynamic> json) {
    final id = json['id'] as String? ?? '';
    final secret = json['secret'] as String? ?? '';
    if (id.isEmpty || secret.isEmpty) return null;
    return RegistrationClaim(
      id: id,
      secret: secret,
      phone: json['phone'] as String? ?? '',
      expiresAt: DateTime.tryParse(json['expiresAt'] as String? ?? ''),
    );
  }
}

/// نتيجة محاولة الدخول التلقائي.
enum RegistrationClaimOutcome {
  /// لا تذكرة محفوظة، أو جلسةٌ قائمة أصلاً — لا شيء يُفعل.
  none,

  /// الطلب ما زال معلَّقاً — التذكرة باقية.
  pending,

  /// وافقت الإدارة — الجلسة حُفظت.
  approved,

  /// رُفض الطلب — مُسحت التذكرة.
  rejected,

  /// التذكرة لم تعد صالحة (منتهية، مستهلكة، أُبطلت بإعادة تعيين أو إيقاف) —
  /// مُسحت، والدخول اليدوي برقم الهاتف وكلمة المرور هو الطريق. الحساب والطلب
  /// على الخادم لا يُمسّان.
  unavailable,

  /// تعذّر الوصول إلى الخادم — التذكرة باقية وتُعاد المحاولة لاحقاً.
  unreachable,
}
