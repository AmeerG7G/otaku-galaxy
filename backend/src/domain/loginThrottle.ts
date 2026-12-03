/**
 * حدّ محاولات الدخول لكل رقم — قواعده الثابتة (097).
 *
 * المحاولات الخمس الأولى حرّة. كل محاولةٍ بعدها تفرض انتظاراً قبل التالية:
 * ٣٠ ثانية، ثم ٦٠، ١٢٠، ٢٤٠، ٤٨٠، ثم ١٥ دقيقة سقفاً ثابتاً. أي أن من يملك
 * آلاف العناوين لا يتجاوز نحو ١٠٠ تخمينٍ في اليوم لرقمٍ واحد، بينما الزبون
 * الذي أخطأ مرات قليلة لا يشعر بشيء.
 *
 * [SECURITY] لا قفل دائم: السقف ١٥ دقيقة، فمهاجمٌ يعرف رقم زبون يستطيع أن
 * يؤخّر دخوله ١٥ دقيقة على الأكثر في كل مرة لا أن يغلق حسابه. والعدّاد يُنسى
 * بعد ٢٤ ساعة بلا محاولة، ويُمحى عند أول دخولٍ ناجح.
 */
export const LOGIN_FREE_ATTEMPTS = 5;
export const LOGIN_BACKOFF_BASE_SECONDS = 30;
export const LOGIN_BACKOFF_MAX_SECONDS = 15 * 60;
export const LOGIN_THROTTLE_FORGET_AFTER_HOURS = 24;

/**
 * الانتظار الذي تفرضه المحاولة رقم [attempt] (١ = الأولى) قبل المحاولة التالية.
 * صفرٌ للمحاولات الحرّة.
 */
export function backoffSecondsAfter(attempt: number): number {
  if (attempt <= LOGIN_FREE_ATTEMPTS) return 0;
  const step = attempt - LOGIN_FREE_ATTEMPTS - 1;
  // 2^step يتضخّم بسرعة؛ السقف يُطبَّق قبل أن يتجاوز الرقمُ حدود الدقّة.
  if (step >= 10) return LOGIN_BACKOFF_MAX_SECONDS;
  return Math.min(LOGIN_BACKOFF_BASE_SECONDS * 2 ** step, LOGIN_BACKOFF_MAX_SECONDS);
}
