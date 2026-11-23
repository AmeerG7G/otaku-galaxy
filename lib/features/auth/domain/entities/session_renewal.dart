/// ردّ `POST /auth/session/renew` — جلسة الزبون المنزلقة (٩٠ يوماً).
///
/// [renewed] `false` حين يرى الخادم التوكن حديثاً بما يكفي (أقلّ من ١٢ ساعة)،
/// فلا توكن جديد. انظر `backend/src/domain/session.ts`.
class SessionRenewal {
  const SessionRenewal({required this.renewed, this.token});

  factory SessionRenewal.fromJson(Map<String, dynamic> json) => SessionRenewal(
    renewed: json['renewed'] == true,
    token: json['token'] is String ? json['token'] as String : null,
  );

  final bool renewed;
  final String? token;
}
