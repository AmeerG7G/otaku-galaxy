import '../../../../core/constants/api_endpoints.dart';
import '../../../../core/network/api_client.dart';
import '../../domain/entities/auth_session.dart';
import '../../domain/entities/registration_claim.dart';
import '../../domain/entities/user.dart';

/// استبدال تذكرة التسجيل بجلسة — `POST /auth/register/claim`.
///
/// ‏202 `{status: 'pending'}` ← `null` (ما زال معلَّقاً).
/// ‏200 `{token, user}` ← [AuthSession] بعقد الدخول نفسه.
/// كل ما سواهما `AppException` كما يرميها [ApiClient] (‏403 مرفوض/موقوف،
/// ‏410 تذكرةٌ غير صالحة، شبكة…) — يفرزها `AuthCubit.completePendingRegistration`.
abstract interface class RegistrationClaimApi {
  Future<AuthSession?> exchange(RegistrationClaim claim);
}

class HttpRegistrationClaimApi implements RegistrationClaimApi {
  const HttpRegistrationClaimApi(this._api);

  final ApiClient _api;

  @override
  Future<AuthSession?> exchange(RegistrationClaim claim) async {
    final data =
        await _api.post(
              ApiEndpoints.registrationClaim,
              body: {'claimId': claim.id, 'secret': claim.secret},
            )
            as Map<String, dynamic>;
    final token = data['token'];
    if (token is! String || token.isEmpty) return null;
    return AuthSession(
      token: token,
      user: User.fromJson(data['user'] as Map<String, dynamic>),
    );
  }
}
