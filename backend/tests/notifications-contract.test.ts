import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PREF_FOR_TYPE } from '../src/jobs/pushOutboxJob.js';
import { NOTIFICATION_TYPES } from '../src/types/index.js';

/**
 * عقد الإشعارات عبر الطبقات (STEP 95) — يكمّل CD-7 (القاعدة == الخادم == اللوحة)
 * بتطبيق فلاتر، وبالحقول الجديدة: الصفحات، الشارة، جاهزية الدفع.
 *
 * يقرأ مصادر العميلين نصّاً: لا يشغّلهما، بل يمنع أن يُضاف حقلٌ أو نوعٌ في
 * الخادم ولا يقرؤه أحد — وهو بالضبط ما أسقط جرس الإشعارات (`restockScheduled`).
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (relative: string) => readFile(path.join(root, relative), 'utf8');

describe('notifications contract — backend ⇄ Flutter ⇄ dashboard', () => {
  it('Flutter knows every notification type the backend can write', async () => {
    const entity = await read('lib/features/notifications/domain/entities/app_notification.dart');
    const enumBody = /enum NotificationType \{([\s\S]*?)\n\}/.exec(entity)?.[1] ?? '';
    for (const type of NOTIFICATION_TYPES) {
      expect(enumBody, type).toMatch(new RegExp(`^\\s*${type},`, 'm'));
    }
    // والمجهول لا يرمي: لا `byName` على نوع الإشعار.
    expect(entity).not.toContain('NotificationType.values.byName');
  });

  it('Flutter reads the list envelope fields the backend sends', async () => {
    const repo = await read('lib/features/notifications/data/repositories/api_notification_repository.dart');
    for (const field of ["'items'", "'unread'", "'nextCursor'", "'before'", "'limit'"]) {
      expect(repo, field).toContain(field);
    }
    const entity = await read('lib/features/notifications/domain/entities/app_notification.dart');
    for (const field of ['id', 'type', 'title', 'body', 'createdAt', 'read', 'orderId', 'reviewId', 'productId']) {
      expect(entity, field).toContain(`json['${field}']`);
    }
  });

  it('push routing data keys the outbox writes are the ones the Flutter tap router reads', async () => {
    const router = await read('lib/features/notifications/push/push_tap_router.dart');
    for (const key of ['orderId', 'productId', 'notificationId']) {
      expect(router, key).toContain(`'${key}'`);
    }
    const migration = await read('backend/src/database/migrations/070_push_outbox_and_admin_devices.sql');
    for (const key of ['orderId', 'productId', 'notificationId']) {
      expect(migration, key).toContain(`'${key}'`);
    }
  });

  it('the Android channel the server targets is the one the app creates and the manifest declares', async () => {
    const push = await read('backend/src/services/push/index.ts');
    const channel = /ANDROID_CHANNEL_ID = '([^']+)'/.exec(push)?.[1];
    expect(channel).toBeTruthy();
    expect(await read('lib/features/notifications/push/firebase_push.dart')).toContain(`kPushChannelId = '${channel}'`);
    expect(await read('android/app/src/main/AndroidManifest.xml')).toContain(`android:value="${channel}"`);
  });

  it('the dashboard types carry the push-readiness fields the backend returns', async () => {
    const types = await read('admin/src/types/notifications.ts');
    for (const field of ['configured', 'delivers', 'withDevice', 'eligible']) {
      expect(types, field).toContain(field);
    }
    const status = await read('admin/src/api/adminAccountsApi.ts');
    for (const field of ['projectId', 'delivers', 'reason']) {
      expect(status, field).toContain(field);
    }
  });

  it('every preference key a type maps to exists in the Flutter preferences screen', async () => {
    const prefs = await read('lib/core/l10n/app_strings.dart');
    const label = { orders: 'prefOrders', reviews: 'prefReviews', stock: 'prefStock', offers: 'prefOffers', points: 'prefPoints', birthday: 'prefBirthday' } as const;
    for (const key of new Set(Object.values(PREF_FOR_TYPE))) {
      expect(prefs, key).toContain(`'${label[key as keyof typeof label]}'`);
    }
  });
});
