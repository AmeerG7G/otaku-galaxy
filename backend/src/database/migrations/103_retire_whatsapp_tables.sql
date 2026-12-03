-- 103_retire_whatsapp_tables.sql
-- سحب ميزة التحقق التلقائي عبر واتساب (قرار المالك 2026-11-20) من المخطّط.
--
-- منقولةٌ من `096_retire_whatsapp_tables.sql` على `chore/remove-whatsapp` (خطّ
-- dev) إلى خطّ الإصدار غير الواتساب، برقمٍ جديد: 096 هنا هو
-- `096_product_variant_price.sql`، وهوية الهجرة اسمُ ملفّها.
-- و102 محجوزٌ لـ`102_discount_campaigns.sql` على `feat/discount-campaigns`.
--
-- خطّ الإصدار لا يحمل 093–095، فالجداول الثلاثة لا توجد إلا في قاعدةٍ طبّقتها
-- يوم نُشرت الميزة على Staging (b387d88). لذلك:
--   • قاعدةٌ بلا الجداول (Production، أو قاعدةٌ جديدة): لا شيء يُفعل.
--   • قاعدةٌ فيها الجداول (Staging): تُسقط **فارغةً فقط**.
--
-- [CRITICAL] لا حذف بيانات بصمت: إن وُجد أي صفّ في أيٍّ منها ترفض الهجرة كلها
-- (وتُلغى المعاملة)، فيقرّر المالك مصير تلك الصفوف صراحةً قبل إعادة النشر.
-- صفوف `schema_migrations` لـ093–095 تبقى سجلاً تاريخياً — المشغّل يتجاهل
-- الأسماء التي لا ملف لها.

DO $$
DECLARE
  remaining BIGINT := 0;
  t TEXT;
  n BIGINT;
BEGIN
  FOREACH t IN ARRAY ARRAY['whatsapp_outbox', 'whatsapp_webhook_events', 'whatsapp_signup_sessions'] LOOP
    IF to_regclass(t) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM %I', t) INTO n;
      remaining := remaining + n;
    END IF;
  END LOOP;
  IF remaining > 0 THEN
    RAISE EXCEPTION
      '103: % row(s) remain in WhatsApp tables — refusing to drop. Decide their fate explicitly first.',
      remaining;
  END IF;
END
$$;

-- الترتيب: الصادر ثم الأحداث ثم الجلسات (الصادر قد يشير إلى الجلسات).
DROP TABLE IF EXISTS whatsapp_outbox;
DROP TABLE IF EXISTS whatsapp_webhook_events;
DROP TABLE IF EXISTS whatsapp_signup_sessions;
