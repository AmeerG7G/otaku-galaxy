# إشعارات الإدارة — تطبيق أندرويد (`com.otakugalaxy.admin`)

تطبيق صغير يُثبَّت يدوياً (APK، **ليس من Google Play**) على هاتف المسؤول، فتصله
إشعارات اللوحة نفسها التي تصل متصفّح الحاسوب: طلب جديد، طلب حساب، طلب توفّر،
جدولة منتج. وُجد لأن Web Push في Chrome على هاتف Xiaomi يفشل (`getToken`).

- الدخول برقم الهاتف وكلمة المرور نفسيهما للوحة (`POST /api/auth/login`، حساب مسؤول فقط).
- مفتاح «إشعارات هذا الهاتف»: تسجيل/إلغاء الجهاز (`POST /api/admin/devices` بـ
  `platform: "android"`، و`/api/admin/devices/unregister`).
- الخروج: يلغي تسجيل الجهاز **أولاً** ثم يُبطل الجلسة (`/api/auth/logout`).
- الجلسة ٧ أيام (كاللوحة، لم تتغيّر). الجهاز مربوط بالجلسة على الخادم: بعد
  انتهائها يتوقّف الإرسال، والتطبيق يعرض «انتهت جلسة الدخول» ويذكّر بإشعار محلي
  عند الانتهاء. الدخول من جديد يعيد التفعيل تلقائياً للمسؤول نفسه.
- النقر على الإشعار يفتح `https://admin.otakugalaxystore.com` (على مسار الحدث، مثل
  `/orders/<id>`) في المتصفّح.
- أنواع الإشعارات تُضبط من لوحة التحكم، وتصل فقط للأقسام التي يملك المسؤول صلاحيتها.

الواجهة عربية من اليمين لليسار. لا Google Play، ولا `google-services.json`، ولا ملحق
Gradle لـ Firebase: القيم تُمرَّر وقت البناء بـ `--dart-define-from-file` (نمط التطبيق الرئيسي).

---

## ١) ما يحضّره المالك من Firebase

في **Firebase Console → مشروع `otaku-galaxy-prod`** (المشروع نفسه الذي يرسل منه
الخادم — شرط: رمز جهاز من مشروع آخر يرفضه الخادم):

1. **Project settings → General → Your apps → Add app → Android**
   - Android package name: **`com.otakugalaxy.admin`** (حرفياً)
   - App nickname: `Otaku Galaxy Admin Android` (اختياري)
   - Debug signing certificate SHA-1: غير مطلوب لـ FCM (اتركه فارغاً)
   - **Register app**، ثم نزّل `google-services.json` الخاص بهذا التطبيق. **لا تضعه في
     المستودع.**
2. من ذلك الملف نأخذ أربع قيم فقط (القسم `client` الذي فيه
   `"package_name": "com.otakugalaxy.admin"`):

   | المفتاح في `config/prod.json` | مكانه في `google-services.json` |
   |---|---|
   | `FIREBASE_PROJECT_ID` | `project_info.project_id` (= `otaku-galaxy-prod`) |
   | `FIREBASE_MESSAGING_SENDER_ID` | `project_info.project_number` |
   | `FIREBASE_APP_ID` | `client[].client_info.mobilesdk_app_id` (يبدأ بـ `1:…:android:…`) |
   | `FIREBASE_API_KEY` | `client[].api_key[0].current_key` |

3. **Google Cloud Console → APIs & Services → Credentials** للمشروع نفسه: افتح المفتاح
   الذي ظهر في `current_key` («Android key (auto created by Firebase)» عادةً):
   - إن كانت **Application restrictions = Android apps**: أضف
     `com.otakugalaxy.admin` مع بصمة SHA-1 **لمفتاح توقيع هذا التطبيق** (القسم ٢ أدناه)،
     وإلا يفشل الحصول على الرمز.
   - **API restrictions** إن وُجدت يجب أن تشمل *Firebase Installations API* و
     *Firebase Cloud Messaging API* (أو *FCM Registration API*).
4. لا شيء على الخادم: `FCM_*` في `.env.prod` (حساب خدمة `otaku-galaxy-prod`) يرسل لأي
   تطبيق مسجَّل في المشروع.

ثم أنشئ الملف (خارج Git — `.gitignore` يتجاهل `config/*.json`):

```bash
cp config/prod.json.example config/prod.json
chmod 600 config/prod.json
```

وعبّئ القيم الأربع. `API_BASE_URL` و`ADMIN_WEB_URL` معبّأتان للإنتاج.

---

## ٢) مفتاح التوقيع (مرة واحدة — المالك يُنشئه)

مفتاح **خاص بهذا التطبيق** — ليس مفتاح رفع Google Play (`upload`) للتطبيق الرئيسي.
كل تحديث لاحق للـ APK يجب أن يُوقَّع بالمفتاح نفسه، وإلا يرفض الهاتف التحديث (يلزم حذف
التطبيق وتثبيته من جديد). احفظ نسخة منه ومن كلمتَي المرور في KeePassXC.

```bash
keytool -genkeypair -v -keystore ~/og-keys/og-admin-notifier.jks -alias admin -keyalg RSA -keysize 4096 -validity 10000
```

```bash
keytool -list -v -keystore ~/og-keys/og-admin-notifier.jks -alias admin
```

(الأمر الثاني يعرض SHA-1 المطلوبة في الخطوة ١-٣ إن كان المفتاح مقيَّداً.)

ثم `admin_notifier/android/key.properties` (خارج Git):

```properties
storeFile=/home/ameer/og-keys/og-admin-notifier.jks
keyAlias=admin
```

كلمتا المرور من البيئة فقط، لا في ملف: `OG_ADMIN_STORE_PASSWORD` و`OG_ADMIN_KEY_PASSWORD`.

بناء الإصدار **يفشل عمداً** إن نقص المفتاح أو قيم Firebase أو كان `FIREBASE_ENV` غير
`prod` — لا APK موقَّع بمفتاح التصحيح ولا APK بلا إشعارات بصمت.

---

## ٣) البناء

من مجلّد `admin_notifier/` (بلغة نظام إنجليزية: لغة `ar_IQ` كسرت أسماء ملفات dex سابقاً):

```bash
cd admin_notifier && flutter pub get
```

نسخة تصحيح (للتجربة، بلا Firebase تعمل للدخول فقط):

```bash
LC_ALL=en_US.UTF-8 flutter build apk --debug --dart-define-from-file=config/prod.json
```

نسخة الإصدار (للتثبيت الفعلي):

```bash
read -rs OG_ADMIN_STORE_PASSWORD && read -rs OG_ADMIN_KEY_PASSWORD && export OG_ADMIN_STORE_PASSWORD OG_ADMIN_KEY_PASSWORD && LC_ALL=en_US.UTF-8 flutter build apk --release --dart-define-from-file=config/prod.json
```

الناتج: `build/app/outputs/flutter-apk/app-release.apk`. (لوحة المفاتيح على US قبل
كتابة كلمة مرور مخفية.)

الاختبارات:

```bash
flutter analyze && flutter test
```

رفع الإصدار: زِد `version:` في `pubspec.yaml` (مثل `1.0.1+2`) قبل كل APK جديد.

---

## ٤) التثبيت على الهاتف (Xiaomi)

1. انقل `app-release.apk` إلى الهاتف (USB أو Drive)، افتحه، واسمح بـ «تثبيت تطبيقات غير
   معروفة» لمدير الملفات عند السؤال.
2. افتح التطبيق، سجّل الدخول، فعّل «إشعارات هذا الهاتف»، ووافق على إذن الإشعارات.
3. إعدادات Xiaomi (MIUI/HyperOS) — بدونها قد يكتم النظام الإشعارات والتطبيق مغلق:
   - الإعدادات → التطبيقات → «إشعارات الإدارة» → **Autostart: تشغيل**.
   - توفير البطارية: **No restrictions / بلا قيود**.
   - الإشعارات: مسموحة، وقناة «إشعارات الإدارة» مفعّلة (منبثقة/على شاشة القفل).
   - لا تستعمل «إيقاف إجباري» (Force stop): أندرويد لا يوصل إشعارات FCM لتطبيق موقوف
     إجبارياً حتى يُفتح مرة.
4. التجربة: اطلب من حساب اختبار طلباً جديداً (أو أي حدث إداري) والتطبيق مغلق تماماً،
   تأكّد من ظهور الإشعار والنقر يفتح اللوحة. لوحة التحكم → إعدادات الإشعارات تعرض عدد
   الأجهزة المسجّلة.

كل ٧ أيام: يصل إشعار «انتهت جلسة إشعارات الإدارة» — افتح التطبيق وسجّل الدخول.

---

## ٥) تغيير الخادم المطلوب — وإصداره (dev → staging → prod)

**ما تغيّر في `backend/`:** جهاز مسؤول بمنصّة `android` يأخذ الآن **إشعاراً** (`notification`)
على قناة `otaku_admin` يعرضه أندرويد والتطبيق مغلق، ومتصفّح اللوحة (`web`) يبقى على رسالة
البيانات لعامل الخدمة كما كان. الملفات: `src/jobs/pushOutboxJob.ts` (رسالة لكل شكل، ودمج
النتائج)، `src/repositories/pushOutboxRepo.ts` (`adminDevices` مع المنصّة)،
`src/services/push/index.ts` (`androidChannelId`، `tag`)، والاختبار
`tests/admin-push-android.test.ts`. **لا هجرة، لا تغيير في اللوحة، لا تغيير في مدة الجلسة
ولا في أي قاعدة عمل.** الضمانات باقية: ربط الجهاز بالجلسة (٠٨٢)، التفضيلات، إعادة
المحاولة لكل جهاز (`accepted_token_hashes`، STEP 97)، تعطيل الرموز الميتة.

**قبل نشر الخادم لا تستعمل التطبيق:** الخادم الحالي يرسل لكل أجهزة المسؤول رسالة بيانات،
وهذه لا تظهر على أندرويد والتطبيق مغلق.

**الفرع مقطوع من `prod` (1cbbbe0) لا من `dev`:** `origin/dev` متأخّر عن `prod` بـ ٦٣
commit (كل STEP 95–99، ومنها `accepted_token_hashes` الذي يبني عليه هذا التغيير)، و`dev`
فيه ٨ commits واتساب ليست على `prod`. الخطوات (كلٌّ بموافقة المالك الصريحة):

1. **مزامنة `dev`:** PR يدمج `staging` (= شجرة `prod`) في `dev` كما في
   `chore/backmerge-staging*` السابقة، وCI أخضر.
2. **PR `feat/admin-notifier-app` → `dev`**؛ CI أخضر (الخلفية + Flutter الرئيسي؛ هذا التطبيق
   مجلّد مستقل لا يدخله CI بعد).
3. **`dev` → `staging`** بفرع إصدار (`release/staging-…`) يحمل هذا التغيير وحده إن بقي
   واتساب خارج الإصدار (كما في `release/prod-non-whatsapp`)، CI أخضر، دمج، ثم نشر **API
   فقط** على staging (لا هجرة، لا لوحة). التحقّق على staging: الاختبارات الآلية + أن Web
   Push للوحة والزبائن لم يتغيّر. لا مشروع Firebase لـ staging، فالتجربة على هاتف حقيقي لا
   تكون إلا على الإنتاج.
4. **`staging` → `prod`** بـ PR، ثم نشر API الإنتاج فقط (صورة جديدة؛ الرجوع = الصورة
   السابقة `prod-1cbbbe0`). لا تغيير في `.env.prod`.
5. بعد النشر: ثبّت الـ APK على هاتف واحد، وجرّب الحدث والتطبيق مغلق (القسم ٤).

---

## بنية المجلّد

```
admin_notifier/
  config/prod.json.example   قالب القيم (prod.json الحقيقي خارج Git)
  lib/main.dart              الواجهة (دخول، حالة، انتهاء الجلسة)
  lib/src/api.dart           عميل الـAPI (مسارات اللوحة نفسها)
  lib/src/controller.dart    الجلسة وتفعيل الإشعارات والخروج
  lib/src/push.dart          FCM + الإشعارات المحلية + فتح اللوحة
  lib/src/session_store.dart التخزين المشفّر (flutter_secure_storage)
  test/controller_test.dart
```
