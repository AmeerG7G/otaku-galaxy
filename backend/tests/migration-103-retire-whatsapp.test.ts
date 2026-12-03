import pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../scripts/migrate.js';
import { config } from '../src/config/index.js';
import { db } from '../src/database/pool.js';

/**
^ * 103 — سحب جداول واتساب من المخطّط بلا حذف بيانات بصمت.
 *
 * خطّ الإصدار لا يحمل 093–095، فالجداول لا توجد إلا في قاعدةٍ طبّقتها (Staging
 * يوم نُشرت الميزة). الحالات الثلاث:
 *  - السلسلة الجديدة (Production/قاعدة جديدة): 103 تُطبَّق بلا أثر.
 *  - Staging والجداول فارغة: تُسقط.
 *  - Staging وفيها صفّ: ترفض الهجرة كلها — لا إسقاط ولا تسجيل.
 *
 * الجداول تُبنى هنا بأسمائها ومفاتيحها الخارجية كما أنشأتها 093–095 على خطّ dev
 * (الصادر والأحداث يشيران إلى الجلسات، والجلسات إلى `users`) — نسخةٌ بنيوية
 * مختصرة الأعمدة تكفي لاختبار الإسقاط وترتيبه.
 */
const SCHEMA = 'retire_whatsapp_103';
const NAME = '103_retire_whatsapp_tables.sql';
const TABLES = ['whatsapp_signup_sessions', 'whatsapp_webhook_events', 'whatsapp_outbox'];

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

async function recorded(): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM ${SCHEMA}.schema_migrations WHERE name = $1`,
    [NAME],
  );
  return Number(rows[0]!.n);
}

/** قاعدة Staging كما هي: السلسلة مطبَّقة حتى قبل 103، ثم جداول 093–095. */
async function stagingLikeSchema() {
  await runMigrations(scopedUrl());
  await db.query(`DELETE FROM ${SCHEMA}.schema_migrations WHERE name = $1`, [NAME]);
  const client = new pg.Client({ connectionString: scopedUrl() });
  await client.connect();
  try {
    await client.query(`
      CREATE TABLE whatsapp_signup_sessions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        phone TEXT NOT NULL,
        user_id UUID REFERENCES public.users(id) ON DELETE SET NULL
      );
      CREATE TABLE whatsapp_webhook_events (
        provider TEXT NOT NULL,
        event_id TEXT NOT NULL,
        session_id UUID REFERENCES whatsapp_signup_sessions(id) ON DELETE SET NULL,
        PRIMARY KEY (provider, event_id)
      );
      CREATE TABLE whatsapp_outbox (
        id BIGSERIAL PRIMARY KEY,
        session_id UUID NOT NULL REFERENCES whatsapp_signup_sessions(id) ON DELETE CASCADE
      );
      INSERT INTO schema_migrations (name) VALUES
        ('093_whatsapp_signup_sessions.sql'),
        ('094_whatsapp_webhook_events.sql'),
        ('095_whatsapp_outbox.sql');
    `);
  } finally {
    await client.end();
  }
}

describe('103 — سحب جداول واتساب', () => {
  beforeEach(async () => {
    await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await db.query(`CREATE SCHEMA ${SCHEMA}`);
  });

  afterAll(async () => {
    await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  });

  it('[CRITICAL] السلسلة الجديدة: 103 تُطبَّق ولا جدول واتساب', async () => {
    const applied = await runMigrations(scopedUrl());
    expect(applied).toContain(NAME);
    expect(applied.some((name) => /^09[3-5]_/.test(name))).toBe(false);
    for (const table of TABLES) expect(await tableExists(table)).toBe(false);
  }, 120_000);

  it('[CRITICAL] Staging والجداول فارغة: تُسقط الثلاثة، وسجلّ 093–095 يبقى تاريخاً', async () => {
    await stagingLikeSchema();
    for (const table of TABLES) expect(await tableExists(table)).toBe(true);

    expect(await runMigrations(scopedUrl())).toEqual([NAME]);
    for (const table of TABLES) expect(await tableExists(table)).toBe(false);
    const { rows } = await db.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ${SCHEMA}.schema_migrations WHERE name LIKE '09%whatsapp%'`,
    );
    expect(rows[0]!.n).toBe('3');
  }, 120_000);

  it('[CRITICAL] صفٌّ واحد باقٍ يرفض الهجرة كلها — لا إسقاط ولا تسجيل', async () => {
    await stagingLikeSchema();
    await db.query(
      `INSERT INTO ${SCHEMA}.whatsapp_webhook_events (provider, event_id) VALUES ('meta', 'evt-1')`,
    );

    await expect(runMigrations(scopedUrl())).rejects.toThrow(/103/);
    for (const table of TABLES) expect(await tableExists(table)).toBe(true);
    expect(await recorded()).toBe(0);

    // بعد قرارٍ صريح بإفراغها، تمرّ الهجرة.
    await db.query(`DELETE FROM ${SCHEMA}.whatsapp_webhook_events`);
    expect(await runMigrations(scopedUrl())).toEqual([NAME]);
    for (const table of TABLES) expect(await tableExists(table)).toBe(false);
  }, 120_000);
});
