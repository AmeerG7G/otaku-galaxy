-- 096_retire_whatsapp_tables.sql
-- سحب ميزة التحقق التلقائي عبر واتساب (قرار المالك 2026-11-20).
--
-- 093–095 أنشأت ثلاثة جداول تخصّ الميزة وحدها، ولا يشير إليها أي جدول آخر
-- (هي تشير إلى `users` و`account_requests`، لا العكس). الملفات التاريخية تبقى
-- كما هي: طُبِّقت على قاعدة Staging، وهوية الهجرة اسمُ ملفّها — حذفُها أو
-- تعديلُها يفسد السجل. هذه الهجرة تُكمل السحب في المخطّط:
--   • قاعدةٌ لم تطبّق 093–095 (Production): تُنشأ الجداول ثم تُسقط في النشر
--     نفسه — لا أثر باقٍ.
--   • قاعدةٌ طبّقتها (Staging): تُسقط الجداول **فارغةً فقط**.
--
-- [CRITICAL] لا حذف بيانات بصمت: إن وُجد أي صفّ في أحد الجداول الثلاثة ترفض
-- الهجرة كلها (وتُلغى المعاملة)، فيقرّر المالك مصير تلك الصفوف صراحةً قبل
-- إعادة النشر. الجداول فارغة متى بقي الوضع `off` — وهو الوضع الذي نُشر به.
--
-- العكس: `scripts/rollback/096_retire_whatsapp_tables.down.sql` يعيد إنشاءها
-- فارغة كما أنشأتها 093–095.

DO $$
DECLARE
  remaining BIGINT;
BEGIN
  SELECT (SELECT count(*) FROM whatsapp_outbox)
       + (SELECT count(*) FROM whatsapp_webhook_events)
       + (SELECT count(*) FROM whatsapp_signup_sessions)
    INTO remaining;
  IF remaining > 0 THEN
    RAISE EXCEPTION
      '096: % row(s) remain in WhatsApp tables — refusing to drop. Decide their fate explicitly first.',
      remaining;
  END IF;
END
$$;

DROP TABLE whatsapp_outbox;
DROP TABLE whatsapp_webhook_events;
DROP TABLE whatsapp_signup_sessions;
