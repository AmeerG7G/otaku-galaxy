-- 102_discount_campaigns.sql
-- «العروض والخصومات»: حملات خصمٍ بمبلغٍ ثابت (2026-12-02).
--
-- ═══════════════ القرار (المالك، 2026-12-02) ═══════════════
--
-- • الخصم مبلغٌ ثابت بالدينار يُطرح من سعر **كل** منتجٍ مشمول على حدة
--   (١٠٠٠ من ١٠٠٠٠ ← ٩٠٠٠، ومن ٢٠٠٠٠ ← ١٩٠٠٠). لا يُوزَّع على الحملة.
-- • لا تراكم: المنتج ينال خصم حملةٍ واحدة على الأكثر.
-- • المنتج الذي عليه «سعرٌ سابق» يدوي (`previous_price`، 016) لا يناله خصم
--   حملة — عرضُه اليدوي باقٍ كما هو. وكذلك منتجٌ له سعر قطعتين (`pair_price`،
--   085). المنتجُ الذي سعره ≤ مبلغ الحملة لا يناله خصمها (لا منتج مجاني ولا
--   سالب)، والحملة تبقى صالحة لغيره.
-- • تداخل الحملات: الأكبر مبلغاً يفوز؛ التعادل ← الأسبق بدءاً ثم الأسبق
--   إنشاءً ثم المعرّف. ترتيبٌ حتمي واحد هنا في `product_campaign_offer`.
--
-- ═══════════════ الحالة المخزَّنة ≠ الأهلية ═══════════════
--
-- `state` ما قرّره المسؤول: draft / published / paused / ended. الأهلية تُحسب
-- **ساعة القراءة** من الحالة والوقت (`starts_at <= now < ends_at`) — فلا مهمة
-- مجدولة تُفعِّل أو تُنهي، ولا يتأخّر بدءٌ أو انتهاء لأن مهمةً تأخّرت. الحالات
-- المعروضة «مجدولة/نشطة/منتهية» مشتقّة من `published` والوقت.
--
-- ═══════════════ النطاق ═══════════════
--
-- `discount_campaign_targets`: صفٌّ لكل قسم أو قسم فرعي أو منتجٍ مشمول، أو
-- منتجٍ مستثنى (`exclude`). الاستثناء يغلب كل شمول. المنتج الواحد إما مشمول
-- فردياً أو مستثنى في الحملة الواحدة لا الاثنان (فهرسٌ فريد).
--
-- ═══════════════ لقطة الطلب ═══════════════
--
-- `order_items.price` كان وما زال **ما دفعه الزبون للقطعة** ساعة الطلب. يُضاف:
--   campaign_id / campaign_name — الحملة التي خفّضت السعر (بلا FK: حذف حملةٍ
--     أو تعديلها لا يمسّ تاريخاً)،
--   campaign_discount — مبلغ خصمها للقطعة.
-- والسعر قبل الحملة = `list_price` (زناد 077: `COALESCE(previous_price, price)`
-- من صفّ المنتج، ومنتج الحملة بلا سعرٍ سابق بحكم القرار) — والقيد أدناه يربط
-- الثلاثة: `list_price = price + campaign_discount`، فلقطةٌ غير متّسقة تُسقط
-- إنشاء الطلب كله. الطلبات القديمة كلها NULL — لم تكن لها حملة ولا يُختلق.

CREATE TABLE discount_campaigns (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  -- دنانير صحيحة موجبة؛ السقف يمنع رقماً عبثياً لا معنى له.
  amount      NUMERIC(12, 2) NOT NULL
                CHECK (amount > 0 AND amount = trunc(amount) AND amount <= 100000000),
  starts_at   TIMESTAMPTZ NOT NULL,
  -- NULL = بلا انتهاء: تبقى حتى تُوقَف أو تُنهى يدوياً.
  ends_at     TIMESTAMPTZ,
  state       TEXT NOT NULL DEFAULT 'draft'
                CHECK (state IN ('draft', 'published', 'paused', 'ended')),
  ended_at    TIMESTAMPTZ,
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT discount_campaigns_window CHECK (ends_at IS NULL OR ends_at > starts_at),
  CONSTRAINT discount_campaigns_ended_at CHECK ((state = 'ended') = (ended_at IS NOT NULL))
);

CREATE TRIGGER trg_discount_campaigns_updated_at
  BEFORE UPDATE ON discount_campaigns FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- الحملات المنشورة قليلة؛ الفهرس الجزئي يجعل فحص كل منتجٍ مسحاً لها وحدها.
CREATE INDEX idx_discount_campaigns_published
  ON discount_campaigns (starts_at, ends_at) WHERE state = 'published';

CREATE TABLE discount_campaign_targets (
  id             BIGSERIAL PRIMARY KEY,
  campaign_id    UUID NOT NULL REFERENCES discount_campaigns(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('category', 'subcategory', 'product', 'exclude')),
  category_id    UUID REFERENCES categories(id) ON DELETE CASCADE,
  subcategory_id UUID REFERENCES subcategories(id) ON DELETE CASCADE,
  product_id     UUID REFERENCES products(id) ON DELETE CASCADE,
  CONSTRAINT discount_campaign_targets_shape CHECK (
    (kind = 'category' AND category_id IS NOT NULL AND subcategory_id IS NULL AND product_id IS NULL)
    OR (kind = 'subcategory' AND subcategory_id IS NOT NULL AND category_id IS NULL AND product_id IS NULL)
    OR (kind IN ('product', 'exclude') AND product_id IS NOT NULL AND category_id IS NULL AND subcategory_id IS NULL)
  )
);

CREATE UNIQUE INDEX uq_discount_campaign_targets_category
  ON discount_campaign_targets (campaign_id, category_id) WHERE category_id IS NOT NULL;
CREATE UNIQUE INDEX uq_discount_campaign_targets_subcategory
  ON discount_campaign_targets (campaign_id, subcategory_id) WHERE subcategory_id IS NOT NULL;
-- منتجٌ مشمول **أو** مستثنى في الحملة الواحدة — لا غموض في نطاقها.
CREATE UNIQUE INDEX uq_discount_campaign_targets_product
  ON discount_campaign_targets (campaign_id, product_id) WHERE product_id IS NOT NULL;
CREATE INDEX idx_discount_campaign_targets_category
  ON discount_campaign_targets (category_id) WHERE category_id IS NOT NULL;
CREATE INDEX idx_discount_campaign_targets_subcategory
  ON discount_campaign_targets (subcategory_id) WHERE subcategory_id IS NOT NULL;
CREATE INDEX idx_discount_campaign_targets_product
  ON discount_campaign_targets (product_id) WHERE product_id IS NOT NULL;

-- سجلّ تغييرات الحملة: كل إنشاء وتعديل ونشر وإيقاف واستئناف وإنهاء، بلقطة
-- الحملة بعد الفعل. يكمّل سجلّ النشاط العام (`admin_audit`) بما تغيّر بعينه.
CREATE TABLE discount_campaign_events (
  id           BIGSERIAL PRIMARY KEY,
  campaign_id  UUID NOT NULL REFERENCES discount_campaigns(id) ON DELETE CASCADE,
  action       TEXT NOT NULL
                 CHECK (action IN ('created', 'updated', 'published', 'paused', 'resumed', 'ended')),
  actor_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  snapshot     JSONB NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_discount_campaign_events_campaign
  ON discount_campaign_events (campaign_id, created_at DESC, id DESC);

-- ═══ المحلِّل الوحيد: أيّ حملةٍ تخفّض هذا المنتج الآن؟ ═══
--
-- [CRITICAL] كل قراءةٍ لسعر الزبون (الكتالوج، العربة، المعاينة، إنشاء الطلب)
-- تمرّ من هنا، فلا يمكن أن تتباعد شاشتان. صفرُ صفوف = لا خصم حملة.
-- الحدّان: تبدأ عند `starts_at` تماماً، وتنتهي عند `ends_at` تماماً.
CREATE FUNCTION product_campaign_offer(
  p_product_id     UUID,
  p_category_id    UUID,
  p_subcategory_id UUID,
  p_price          NUMERIC,
  p_previous_price NUMERIC,
  p_pair_price     NUMERIC,
  p_at             TIMESTAMPTZ
) RETURNS TABLE (campaign_id UUID, amount NUMERIC, ends_at TIMESTAMPTZ)
LANGUAGE sql STABLE AS $$
  SELECT c.id, c.amount, c.ends_at
    FROM discount_campaigns c
   WHERE p_price IS NOT NULL
     AND p_previous_price IS NULL
     AND p_pair_price IS NULL
     AND c.state = 'published'
     AND c.starts_at <= p_at
     AND (c.ends_at IS NULL OR c.ends_at > p_at)
     AND c.amount < p_price
     AND EXISTS (
       SELECT 1 FROM discount_campaign_targets t
        WHERE t.campaign_id = c.id
          AND ((t.kind = 'product' AND t.product_id = p_product_id)
            OR (t.kind = 'category' AND t.category_id = p_category_id)
            OR (t.kind = 'subcategory' AND t.subcategory_id = p_subcategory_id)))
     AND NOT EXISTS (
       SELECT 1 FROM discount_campaign_targets x
        WHERE x.campaign_id = c.id AND x.kind = 'exclude' AND x.product_id = p_product_id)
   ORDER BY c.amount DESC, c.starts_at ASC, c.created_at ASC, c.id ASC
   LIMIT 1
$$;

ALTER TABLE order_items
  ADD COLUMN campaign_id       UUID,
  ADD COLUMN campaign_name     TEXT,
  ADD COLUMN campaign_discount NUMERIC(12, 2);

ALTER TABLE order_items
  ADD CONSTRAINT order_items_campaign_snapshot CHECK (
    (campaign_id IS NULL AND campaign_name IS NULL AND campaign_discount IS NULL)
    OR (campaign_id IS NOT NULL AND campaign_name IS NOT NULL
        AND campaign_discount > 0
        AND list_price IS NOT NULL AND list_price = price + campaign_discount)
  );

-- اللقطة لا تتغيّر بعد الإنشاء — كلقطة القسم والسعر المعلَن (077).
CREATE FUNCTION guard_order_item_campaign_snapshot() RETURNS TRIGGER AS $$
BEGIN
  IF (NEW.campaign_id, NEW.campaign_name, NEW.campaign_discount, NEW.price)
     IS DISTINCT FROM (OLD.campaign_id, OLD.campaign_name, OLD.campaign_discount, OLD.price) THEN
    RAISE EXCEPTION 'order item campaign snapshot is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_order_items_campaign_snapshot
  BEFORE UPDATE OF campaign_id, campaign_name, campaign_discount, price ON order_items
  FOR EACH ROW EXECUTE FUNCTION guard_order_item_campaign_snapshot();
