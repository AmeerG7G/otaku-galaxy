import type pg from 'pg';
import { config } from '../config/index.js';
import { withTransaction } from '../database/pool.js';
import { productRepo, publiclyVisible } from '../repositories/catalogRepo.js';
import { adminEvents } from '../services/adminEvents.js';
import { restockService } from '../services/restockService.js';

/**
 * جدولة ظهور المنتج وطرحه للبيع (100، STEP 90).
 *
 * ما **لا** تفعله هذه المهمة: لا تُظهر منتجاً ولا تفتح بيعه. الظهور والبيع
 * يُحسمان وقت كل استعلام من `publish_at`/`available_for_sale_at` بساعة القاعدة
 * (`publiclyVisible`/`saleOpen`)، فيقعان في لحظتهما بالضبط ولو كان الخادم
 * متوقفاً — لا انتقال يتأخّر ولا يضيع.
 *
 * ما تفعله: تسجّل كل انتقالٍ حلّ موعده مرةً واحدة في `product_schedule_events`،
 * وعند حلول موعد البيع:
 *   • اكتملت الشروط ⇒ `done` ويُبلَّغ من ينتظر المنتج («أخبرني عند توفره»).
 *   • نقص شرط (سعر، مخزون، تصميم فعّال) ⇒ `blocked` بأسبابه، وتنبيهٌ لهاتف
 *     المسؤول، وتنبيهٌ دائم في اللوحة حتى يُحسم. المنتج يبقى ظاهراً ولا يُشترى
 *     (العربة والطلب يفحصان الشروط نفسها بأنفسهما).
 *   • عطلٌ أثناء المعالجة ⇒ `failed` بنصّه، ويُعاد في الدورات التالية حتى
 *     `MAX_ATTEMPTS`، ويظهر للمسؤول.
 *
 * التكرار والتزامن:
 *   • المفتاح الفريد (منتج، نوع، موعد) هو الحارس: نسختان من الخادم أو دورتان أو
 *     «افتح البيع الآن» مع الدورة لا تُنتج انتقالاً ثانياً.
 *   • قفلٌ استشاري للدورة كلها (`pg_try_advisory_xact_lock`) — نسخةٌ واحدة تعمل،
 *     والأخرى تتخطّى دورتها بلا انتظار.
 *   • صفّ المنتج `FOR UPDATE SKIP LOCKED`: حفظٌ جارٍ في اللوحة لا يُنتظر ولا
 *     يُتداخل معه؛ المنتج يُعالَج في الدورة التالية (أو في حفظ اللوحة نفسه).
 *   • كل منتجٍ في نقطة حفظ (`SAVEPOINT`): عطلُ واحدٍ لا يُسقط الدفعة.
 *   • الاسترجاع بعد إعادة التشغيل: المرشَّح «حلّ موعده ولا صفّ له» — حالةٌ في
 *     القاعدة لا في ذاكرة العملية، فما فات أثناء التوقّف يُعالَج في أول دورة.
 */

/** مفتاح القفل الاستشاري لدورة الجدولة — ثابتٌ لا يشاركه غيرها. */
const SCHEDULE_LOCK_KEY = 0x0975c4ed;
/** محاولات المعالجة قبل أن يبقى العطل للمسؤول وحده. */
export const MAX_ATTEMPTS = 10;

export interface ScheduleRunResult {
  published: number;
  saleOpened: number;
  blocked: number;
  failed: number;
  resolved: number;
  /** الدورة لم تعمل لأن نسخةً أخرى تمسك القفل. */
  skipped?: boolean;
}

const emptyResult = (): ScheduleRunResult => ({ published: 0, saleOpened: 0, blocked: 0, failed: 0, resolved: 0 });

type Candidate = { product_id: string; kind: 'publish' | 'sale'; scheduled_for: Date };

async function upsertEvent(
  tx: pg.PoolClient,
  event: Candidate & { status: 'done' | 'blocked' | 'failed'; reasons?: string[]; error?: string | null },
): Promise<boolean> {
  // صفٌّ جديد، أو إعادة محاولةٍ لعطلٍ سابق — لا يُكتب فوق `done`/`blocked`.
  const { rowCount } = await tx.query(
    `INSERT INTO product_schedule_events (product_id, kind, scheduled_for, status, reasons, error)
     VALUES ($1, $2, $3, $4, $5::text[], $6)
     ON CONFLICT (product_id, kind, scheduled_for) DO UPDATE
       SET status = EXCLUDED.status, reasons = EXCLUDED.reasons, error = EXCLUDED.error,
           attempts = product_schedule_events.attempts + 1, processed_at = now()
     WHERE product_schedule_events.status = 'failed'`,
    [event.product_id, event.kind, event.scheduled_for, event.status, event.reasons ?? [], event.error ?? null],
  );
  return (rowCount ?? 0) > 0;
}

/** يبلّغ من ينتظر المنتج — يتحقّق كلٌّ منهما من قابلية البيع بنفسه ويستهلك اشتراكاته. */
async function notifyWaiting(tx: pg.PoolClient, productId: string, name: string) {
  const { rows } = await tx.query<{ stock: number }>('SELECT stock FROM products WHERE id = $1', [productId]);
  if (Number(rows[0]?.stock ?? 0) > 0) await restockService.stockReturned(tx, productId, { ar: name }, 'sale_opened');
  await restockService.variantsReturned(tx, productId, { ar: name }, 'sale_opened');
}

async function processCandidate(tx: pg.PoolClient, candidate: Candidate, result: ScheduleRunResult) {
  // صفّ المنتج: حفظٌ جارٍ في اللوحة يمسكه ⇒ الدورة التالية.
  const { rows: locked } = await tx.query(
    'SELECT id FROM products WHERE id = $1 FOR UPDATE SKIP LOCKED',
    [candidate.product_id],
  );
  if (locked.length === 0) return;
  const product = await productRepo.findById(tx, candidate.product_id);
  if (!product) return;
  // ما زال مستحقاً بعد القفل؟ (أُخفي أو أُعيدت جدولته بين الاختيار والقفل)
  const instant = candidate.kind === 'publish' ? product.publishAt : product.availableForSaleAt;
  if (!product.isPublished || instant === null || Date.parse(instant) !== candidate.scheduled_for.getTime()) return;

  if (candidate.kind === 'publish') {
    if (await upsertEvent(tx, { ...candidate, status: 'done' })) result.published += 1;
    return;
  }
  if (!product.isOnSale) return;
  if (product.saleBlockers.length === 0) {
    if (await upsertEvent(tx, { ...candidate, status: 'done' })) {
      result.saleOpened += 1;
      await notifyWaiting(tx, product.id, product.nameAr);
    }
    return;
  }
  if (await upsertEvent(tx, { ...candidate, status: 'blocked', reasons: product.saleBlockers })) {
    result.blocked += 1;
    await adminEvents.productScheduleBlocked(tx, { id: product.id, name: product.nameAr }, product.saleBlockers);
  }
}

/**
 * تنبيهات «تعذّر فتح البيع» القائمة: تُحسم متى اكتملت الشروط (ويُبلَّغ المنتظرون)،
 * أو أُخفي المنتج، أو أُعيدت جدولة بيعه — فالتنبيه عن موعدٍ لم يعد قائماً.
 * والعطل (`failed`) يُحسم متى لم يعد موعده قائماً.
 */
async function resolveOpenAlerts(tx: pg.PoolClient, productId: string | null, result: ScheduleRunResult) {
  const { rows } = await tx.query<{ id: string; product_id: string; kind: string; scheduled_for: Date; status: string }>(
    `SELECT e.id, e.product_id, e.kind, e.scheduled_for, e.status
       FROM product_schedule_events e
       JOIN products p ON p.id = e.product_id
      WHERE e.resolved_at IS NULL AND e.status <> 'done'
        AND ($1::uuid IS NULL OR e.product_id = $1::uuid)
      ORDER BY e.id
      FOR UPDATE OF e, p SKIP LOCKED`,
    [productId],
  );
  for (const event of rows) {
    const product = await productRepo.findById(tx, event.product_id);
    if (!product) continue;
    const instant = event.kind === 'publish' ? product.publishAt : product.availableForSaleAt;
    const stillScheduled =
      product.isPublished && instant !== null && Date.parse(instant) === new Date(event.scheduled_for).getTime();
    const cleared = event.status === 'blocked' && stillScheduled && product.isOnSale && product.saleBlockers.length === 0;
    if (stillScheduled && !cleared) continue;
    await tx.query('UPDATE product_schedule_events SET resolved_at = now() WHERE id = $1', [event.id]);
    result.resolved += 1;
    if (cleared) await notifyWaiting(tx, product.id, product.nameAr);
  }
}

/**
 * يعالج المستحقّ داخل معاملةٍ قائمة — `productId` يحصره في منتجٍ واحد (حفظ
 * اللوحة وإجراءاتها)، و`null` للدورة كلها.
 */
export async function processProductSchedules(
  tx: pg.PoolClient,
  { productId = null, limit = config.productSchedule.batchSize }: { productId?: string | null; limit?: number } = {},
): Promise<ScheduleRunResult> {
  const result = emptyResult();
  const { rows: candidates } = await tx.query<Candidate>(
    `SELECT d.product_id, d.kind, d.scheduled_for FROM (
       SELECT p.id AS product_id, 'publish' AS kind, p.publish_at AS scheduled_for
         FROM products p
        WHERE p.publish_at IS NOT NULL AND ${publiclyVisible('p')}
       UNION ALL
       SELECT p.id, 'sale', p.available_for_sale_at
         FROM products p
        WHERE p.available_for_sale_at IS NOT NULL AND p.available_for_sale_at <= now()
          AND ${publiclyVisible('p')}
     ) d
     WHERE ($1::uuid IS NULL OR d.product_id = $1::uuid)
       AND NOT EXISTS (
         SELECT 1 FROM product_schedule_events e
          WHERE e.product_id = d.product_id AND e.kind = d.kind AND e.scheduled_for = d.scheduled_for
            AND (e.status <> 'failed' OR e.attempts >= $3))
     ORDER BY d.scheduled_for, d.kind DESC
     LIMIT $2`,
    [productId, Math.max(1, Math.trunc(limit)), MAX_ATTEMPTS],
  );
  for (const candidate of candidates) {
    await tx.query('SAVEPOINT product_schedule');
    try {
      await processCandidate(tx, candidate, result);
      await tx.query('RELEASE SAVEPOINT product_schedule');
    } catch (error) {
      await tx.query('ROLLBACK TO SAVEPOINT product_schedule');
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[product-schedule] ${candidate.kind} ${candidate.product_id} failed:`, error);
      await upsertEvent(tx, { ...candidate, status: 'failed', error: message.slice(0, 500) });
      result.failed += 1;
    }
  }
  await resolveOpenAlerts(tx, productId, result);
  return result;
}

/** دورةٌ كاملة في معاملتها — نسخةٌ واحدة تعمل (القفل الاستشاري)، والأخرى تتخطّى. */
export async function runProductScheduleCycle(limit = config.productSchedule.batchSize): Promise<ScheduleRunResult> {
  return withTransaction(async (tx) => {
    const { rows } = await tx.query<{ ok: boolean }>('SELECT pg_try_advisory_xact_lock($1) AS ok', [SCHEDULE_LOCK_KEY]);
    if (!rows[0]?.ok) return { ...emptyResult(), skipped: true };
    return processProductSchedules(tx, { limit });
  });
}

/**
 * يشغّل الدورة فوراً عند الإقلاع (ما فات أثناء التوقّف) ثم كل `intervalMs`.
 * يُستدعى من `server.ts` وحده — لا من `createApp()`.
 */
export function startProductScheduleScheduler(intervalMs = config.productSchedule.intervalMs): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await runProductScheduleCycle();
      if (r.published + r.saleOpened + r.blocked + r.failed + r.resolved > 0) {
        console.log(
          `[product-schedule] published=${r.published} saleOpened=${r.saleOpened} blocked=${r.blocked} failed=${r.failed} resolved=${r.resolved}`,
        );
      }
    } catch (error) {
      // دورةٌ فاشلة لا تُسقط الخادم؛ المستحقّ باقٍ في القاعدة للدورة التالية.
      console.error('[product-schedule] cycle failed:', error);
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
