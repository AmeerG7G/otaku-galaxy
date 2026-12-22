import java.util.Base64
import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// ── توقيع الإصدار (مفتاح خاص بهذا التطبيق، لا مفتاح رفع المتجر) ──
//
// `android/key.properties` خارج Git (storeFile, keyAlias)، وكلمتا المرور من البيئة
// فقط: OG_ADMIN_STORE_PASSWORD و OG_ADMIN_KEY_PASSWORD. بلا ذلك يفشل بناء
// الإصدار بدل أن يُوقَّع بمفتاح التصحيح بصمت (انظر README).
val signingFile = rootProject.file("key.properties")
val signing = Properties().apply { if (signingFile.isFile) signingFile.inputStream().use { load(it) } }
val storePasswordEnv: String? = System.getenv("OG_ADMIN_STORE_PASSWORD")
val keyPasswordEnv: String? = System.getenv("OG_ADMIN_KEY_PASSWORD")
val signingMissing: String? = when {
    !signingFile.isFile -> "android/key.properties غير موجود"
    signing.getProperty("storeFile").isNullOrBlank() -> "storeFile فارغ في key.properties"
    signing.getProperty("keyAlias").isNullOrBlank() -> "keyAlias فارغ في key.properties"
    !file(signing.getProperty("storeFile")).isFile -> "مخزن المفاتيح المذكور في key.properties غير موجود"
    storePasswordEnv.isNullOrEmpty() -> "OG_ADMIN_STORE_PASSWORD غير مضبوط"
    keyPasswordEnv.isNullOrEmpty() -> "OG_ADMIN_KEY_PASSWORD غير مضبوط"
    else -> null
}

android {
    namespace = "com.otakugalaxy.admin"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
        // flutter_local_notifications يشترطه.
        isCoreLibraryDesugaringEnabled = true
    }

    defaultConfig {
        // [CRITICAL] معرّف ثابت: تغييره يجعل الهاتف يرى تطبيقاً آخر، ويحتاج تسجيل
        // تطبيق أندرويد جديد في Firebase.
        applicationId = "com.otakugalaxy.admin"
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (signingMissing == null) {
            create("release") {
                storeFile = file(signing.getProperty("storeFile"))
                storePassword = storePasswordEnv
                keyAlias = signing.getProperty("keyAlias")
                keyPassword = keyPasswordEnv
            }
        }
    }

    buildTypes {
        release {
            if (signingMissing == null) signingConfig = signingConfigs.getByName("release")
        }
    }
}

// ── بوّابة الإصدار: لا APK إصدارٍ بلا توقيعه ولا بلا إعداد Firebase ──
fun dartDefinesOf(project: Project): Map<String, String> {
    val raw = project.findProperty("dart-defines") as String? ?: return emptyMap()
    return raw.split(",").filter { it.isNotBlank() }.mapNotNull { encoded ->
        val decoded = try {
            String(Base64.getDecoder().decode(encoded), Charsets.UTF_8)
        } catch (_: IllegalArgumentException) {
            return@mapNotNull null
        }
        val at = decoded.indexOf('=')
        if (at <= 0) null else decoded.substring(0, at) to decoded.substring(at + 1)
    }.toMap()
}

val firebaseDefineKeys = listOf(
    "FIREBASE_API_KEY",
    "FIREBASE_APP_ID",
    "FIREBASE_PROJECT_ID",
    "FIREBASE_MESSAGING_SENDER_ID",
)

tasks.matching { it.name == "preReleaseBuild" }.configureEach {
    doFirst {
        if (signingMissing != null) {
            throw GradleException("إصدار بلا مفتاح توقيع: $signingMissing (انظر admin_notifier/README.md)")
        }
        val defines = dartDefinesOf(project)
        val missing = firebaseDefineKeys.filter { defines[it].isNullOrBlank() }
        if (missing.isNotEmpty()) {
            throw GradleException(
                "إصدار بلا إعداد Firebase (${missing.joinToString()}) — ابنِ بـ " +
                    "--dart-define-from-file=config/prod.json",
            )
        }
        if (defines["FIREBASE_ENV"] != "prod") {
            throw GradleException("config/prod.json يجب أن يحمل FIREBASE_ENV=prod")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")
}
