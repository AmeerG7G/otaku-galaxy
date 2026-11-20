import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../scripts/migrate.js';
import { config } from '../src/config/index.js';
import { db } from '../src/database/pool.js';

/**
 * 096 — سحب جداول واتساب (093–095) بلا حذف بيانات بصمت.
 *
 * [CRITICAL] الهجرة تُسقط الجداول الثلاثة **فارغةً فقط**. قاعدةٌ فيها صفٌّ واحد
 * (Staging بعد تجربة حيّة مثلاً) ترفضها الهجرة كلها، فلا يُمحى شيء ولا يُسجَّل
 * 096 مطبَّقاً — ويقرّر المالك مصير تلك الصفوف صراحةً.
 */
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA = 'retire_whatsapp_check';
const DOWN = path.resolve(ROOT, '../scripts/rollback/096_retire_whatsapp_tables.down.sql');

function scopedUrl() {
  const url = new URL(config.testDatabaseUrl);
  url.searchParams.set('options', `-c search_path=${SCHEMA},public`);
  return url.toString();
}

async function tableExists(name: string): Promise<boolean> {
  const { rows } = await db.query<{ present: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2
     ) AS present`,
    [SCHEMA, name],
  );
  return rows[0]!.present;
}

async function withScopedClient<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: scopedUrl() });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

describe('096 — سحب جداول واتساب', () => {
  afterAll(async () => {
    await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  });

  it('[CRITICAL] السلسلة كاملةً لا تترك أي جدول واتساب', async () => {
    await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await db.query(`CREATE SCHEMA ${SCHEMA}`);
    const applied = await runMigrations(scopedUrl());
    expect(applied).toContain('093_whatsapp_signup_sessions.sql');
    expect(applied).toContain('096_retire_whatsapp_tables.sql');
    for (const table of ['whatsapp_signup_sessions', 'whatsapp_webhook_events', 'whatsapp_outbox']) {
      expect(await tableExists(table)).toBe(false);
    }
  }, 120_000);

  it('[CRITICAL] صفٌّ واحد باقٍ يرفض الهجرة كلها — لا إسقاط ولا تسجيل', async () => {
    // حالة Staging: 093–095 مطبَّقة، و096 لم تُطبَّق بعد.
    const down = await readFile(DOWN, 'utf8');
    await withScopedClient(async (client) => {
      await client.query(down);
      await client.query(
        `INSERT INTO whatsapp_webhook_events (provider, event_id, event_type) VALUES ('meta', 'evt-1', 'message')`,
      );
    });

    await expect(runMigrations(scopedUrl())).rejects.toThrow(/096/);
    expect(await tableExists('whatsapp_webhook_events')).toBe(true);
    const { rows } = await db.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ${SCHEMA}.schema_migrations WHERE name = '096_retire_whatsapp_tables.sql'`,
    );
    expect(rows[0]!.n).toBe('0');

    // بعد قرارٍ صريح بإفراغها، تمرّ الهجرة.
    await db.query(`DELETE FROM ${SCHEMA}.whatsapp_webhook_events`);
    expect(await runMigrations(scopedUrl())).toEqual(['096_retire_whatsapp_tables.sql']);
    expect(await tableExists('whatsapp_webhook_events')).toBe(false);
  }, 120_000);
});
