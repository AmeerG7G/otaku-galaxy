// إعداد Firebase لكل بيئة (STEP 95): لا إصدار بإشعاراتٍ معطّلة بصمت، ولا خلط بيئات.
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/features/notifications/push/firebase_push.dart';
import 'package:otaku_galaxy/features/notifications/push/firebase_push_config.dart';
import 'package:otaku_galaxy/features/notifications/push/push_tap_router.dart';

const _complete = FirebasePushConfig(
  apiKey: 'k',
  appId: '1:1:android:x',
  projectId: 'p',
  messagingSenderId: '1',
  env: 'staging',
);

void main() {
  test('a config is only valid for the environment it was made for', () {
    expect(_complete.isConfiguredFor('staging'), isTrue);
    expect(_complete.isConfiguredFor('prod'), isFalse);
    const noEnv = FirebasePushConfig(
      apiKey: 'k',
      appId: 'a',
      projectId: 'p',
      messagingSenderId: '1',
    );
    expect(noEnv.isConfigured, isTrue);
    expect(noEnv.isConfiguredFor('prod'), isFalse);
  });

  test('push init refuses a config built for another environment', () async {
    final ready = await initPushNotifications(
      tapRouter: PushTapRouter((_) async => null),
      config: _complete,
      expectedEnv: 'prod',
    );
    expect(ready, isFalse);
    expect(pushNotificationsReady, isFalse);
  });

  test('Gradle refuses staging/prod release builds without a matching Firebase config', () {
    final gradle = File('android/app/build.gradle.kts').readAsStringSync();
    expect(gradle, contains('"prod" to "preProdReleaseBuild"'));
    expect(gradle, contains('"staging" to "preStagingReleaseBuild"'));
    for (final key in [
      'FIREBASE_API_KEY',
      'FIREBASE_APP_ID',
      'FIREBASE_PROJECT_ID',
      'FIREBASE_MESSAGING_SENDER_ID',
    ]) {
      expect(gradle, contains('"$key"'));
    }
    expect(gradle, contains('defines["FIREBASE_ENV"]'));
  });

  test('templates exist per environment, carry their env, and real files stay out of Git', () {
    for (final env in ['staging', 'prod']) {
      final template = jsonDecode(
        File('firebase/$env.json.example').readAsStringSync(),
      ) as Map<String, dynamic>;
      expect(template['FIREBASE_ENV'], env);
      expect(template.keys, containsAll(['FIREBASE_PROJECT_ID', 'FIREBASE_APP_ID']));
    }
    final ignore = File('.gitignore').readAsStringSync();
    expect(ignore, contains('firebase/*.json'));
    expect(ignore, contains('!firebase/*.json.example'));
  });
}
