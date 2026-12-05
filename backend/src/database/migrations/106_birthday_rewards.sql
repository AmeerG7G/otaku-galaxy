-- 106_birthday_rewards.sql
-- إشعار عيد الميلاد وسجلّ مكافأته (STEP 96، 2026-12-04).
--
-- ═══════════════ الرقم ═══════════════
-- 105 = `105_banner_layout.sql` (على Production). لا 106 على أي فرعٍ آخر.
--
-- ═══════════════ ما لا يتغيّر ═══════════════
-- الخصم نفسه قائمٌ منذ ٠١٣ ولا يُمسّ هنا: ٥٪ ثابتة (`domain/birthday.ts`)، في
-- يوم الميلاد بتقويم المتجر وحده، مرةً في السنة، يحرسها
-- `birthday_discount_usage UNIQUE (user_id, used_year)`، وتُطبَّق آلياً عند
-- إنشاء الطلب. هذا الجدول **لا يمنح حقّاً جديداً ولا يشترطه**: الأهلية تبقى
-- `birthdayRepo.status` كما هي، فمن لم يُكتب له صفٌّ هنا (عملٌ متوقّف، حسابٌ
-- قديم) لا يخسر خصمه.
--
-- ═══════════════ ما يضيفه ═══════════════
-- `birthday_rewards`: صفٌّ واحد لكل زبونٍ وسنة حين يبلغ يومُ ميلاده (بتقويم
-- المتجر) وهو مستحقٌّ للخصم — هو «منح» المكافأة ومفتاحُ عدم تكرار إشعارها:
--   • القيد الفريد (user_id, reward_year) = لا منحَ ثانياً ولا إشعارَ ثانياً
--     مهما أعاد العمل المحاولة أو تعدّدت نسخ الخادم.
--   • الاستعمال يُقرأ من `birthday_discount_usage` بالسنة نفسها، والانتهاء
--     مشتقٌّ (انقضى `birthday_on` بلا استعمال) — لا حالةَ مخزّنة تنحرف عن الحقيقة.
--   • `discount_percent` لقطةٌ لما وُعد به في الإشعار (للتدقيق)، لا مصدرٌ للحساب.
--
-- نوع إشعار جديد `birthday` (تفضيل `birthday` الموجود منذ ٠٣٦). نسخ التطبيق
-- حتى 1.0.1 تتعطّل على أي نوعٍ لا تعرفه، فالخادم لا يعرضه إلا لعميلٍ يعلن
-- `X-Notification-Schema: 2` (`notificationsRepo`، STEP 96).

ALTER TABLE notifications DROP CONSTRAINT notifications_type_check;

ALTER TABLE notifications
  ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'orderAccepted', 'orderRejected', 'deliveryUpdate', 'receiptReminder',
    'reviewApproved', 'reviewRejected', 'backInStock', 'promotion',
    'rewardClaimed', 'restockScheduled', 'birthday'
  ));

CREATE TABLE IF NOT EXISTS birthday_rewards (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reward_year      INTEGER NOT NULL,
  -- يوم الميلاد بتقويم المتجر الذي مُنحت فيه — الصلاحية تنتهي بانتهائه.
  birthday_on      DATE NOT NULL,
  discount_percent INTEGER NOT NULL CHECK (discount_percent > 0 AND discount_percent <= 100),
  notification_id  UUID REFERENCES notifications(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT birthday_rewards_once_a_year UNIQUE (user_id, reward_year),
  CONSTRAINT birthday_rewards_year_matches CHECK (EXTRACT(YEAR FROM birthday_on)::int = reward_year)
);

CREATE INDEX IF NOT EXISTS idx_birthday_rewards_created
  ON birthday_rewards (created_at DESC, id DESC);
