import type pg from 'pg';
import { NOTIFICATION_TYPES, type NotificationDto, type NotificationRow, type NotificationType } from '../types/index.js';

function shapeNotification(row: NotificationRow): NotificationDto {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    read: row.read_at !== null,
    createdAt: new Date(row.created_at).toISOString(),
    orderId: row.order_id,
    reviewId: row.review_id,
    productId: row.product_id,
  };
}

export const notificationRepo = {
  /**
   * إشعارات زبون، الأحدث أولاً، بترتيبٍ كاملٍ ثابت (`created_at`، ثم `id`).
   *
   * `before`: ما بعد هذا الإشعار في الترتيب نفسه. مؤشّرٌ لا يقابله إشعارٌ لهذا
   * الزبون ⇒ `null` (لا يكشف وجود إشعار غيره).
   *
   * `types`: ما يقدر العميل على قراءته (`domain/notificationSchema.ts`) — نوعٌ
   * لا يعرفه تطبيقٌ قديم يُسقط قائمته كلها، فلا يُرسَل إليه أصلاً.
   */
  async listMine(
    db: pg.Pool | pg.PoolClient,
    userId: string,
    limit = 100,
    before?: string,
    types: readonly NotificationType[] = NOTIFICATION_TYPES,
  ) {
    if (before) {
      const { rows } = await db.query<NotificationRow>(
        `WITH cursor AS (
           SELECT created_at, id FROM notifications WHERE id = $3 AND user_id = $1
         )
         SELECT n.* FROM notifications n, cursor c
          WHERE n.user_id = $1 AND (n.created_at, n.id) < (c.created_at, c.id)
            AND n.type = ANY($4::text[])
          ORDER BY n.created_at DESC, n.id DESC
          LIMIT $2`,
        [userId, limit, before, types],
      );
      if (rows.length === 0) {
        const { rowCount } = await db.query('SELECT 1 FROM notifications WHERE id = $1 AND user_id = $2', [
          before,
          userId,
        ]);
        if (!rowCount) return null;
      }
      return rows.map(shapeNotification);
    }
    const { rows } = await db.query<NotificationRow>(
      `SELECT * FROM notifications
       WHERE user_id = $1 AND type = ANY($3::text[])
       ORDER BY created_at DESC, id DESC
       LIMIT $2`,
      [userId, limit, types],
    );
    return rows.map(shapeNotification);
  },

  /** غير المقروء مما يقدر العميل على عرضه — شارةٌ لا تَعِد بما لا يظهر في قائمته. */
  async countUnread(
    db: pg.Pool | pg.PoolClient,
    userId: string,
    types: readonly NotificationType[] = NOTIFICATION_TYPES,
  ) {
    const { rows } = await db.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM notifications
        WHERE user_id = $1 AND read_at IS NULL AND type = ANY($2::text[])`,
      [userId, types],
    );
    return Number(rows[0]?.total ?? 0);
  },

  /** تعليم إشعار واحد كمقروء — مقيّد بمالكه. */
  async markRead(db: pg.Pool | pg.PoolClient, userId: string, id: string) {
    const { rowCount } = await db.query(
      `UPDATE notifications SET read_at = now()
       WHERE id = $1 AND user_id = $2 AND read_at IS NULL`,
      [id, userId],
    );
    return (rowCount ?? 0) > 0;
  },

  async markAllRead(db: pg.Pool | pg.PoolClient, userId: string) {
    const { rowCount } = await db.query(
      'UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL',
      [userId],
    );
    return rowCount ?? 0;
  },

  /**
   * الإشعارات كما تقرأها الإدارة — كل المستخدمين، مع ترشيح وترقيم.
   *
   * نفس الجدول ونفس الأنواع التي يستعملها التطبيق. المسار الإداري يقرأ فقط:
   * لا إنشاء ولا تعليم كمقروء نيابةً عن العميل — «مقروء» حالةٌ يملكها صاحب
   * الإشعار وحده، وتزويرها من اللوحة يفسد عدّاد غير المقروء لديه.
   */
  async listForAdmin(
    db: pg.Pool | pg.PoolClient,
    options: {
      page: number;
      limit: number;
      type?: NotificationType;
      userId?: string;
      read?: boolean;
    },
  ) {
    const conditions: string[] = [];
    const values: unknown[] = [];

    if (options.type) {
      values.push(options.type);
      conditions.push(`n.type = $${values.length}`);
    }
    if (options.userId) {
      values.push(options.userId);
      conditions.push(`n.user_id = $${values.length}`);
    }
    if (options.read === true) conditions.push('n.read_at IS NOT NULL');
    if (options.read === false) conditions.push('n.read_at IS NULL');

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countValues = [...values];
    values.push(options.limit, (options.page - 1) * options.limit);

    const [{ rows }, countRows] = await Promise.all([
      db.query<NotificationRow & { username: string; phone: string }>(
        `SELECT n.*, u.username, u.phone
           FROM notifications n
           JOIN users u ON u.id = n.user_id
           ${where}
          ORDER BY n.created_at DESC
          LIMIT $${values.length - 1} OFFSET $${values.length}`,
        values,
      ),
      db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM notifications n ${where}`,
        countValues,
      ),
    ]);

    const total = Number(countRows.rows[0]?.total ?? 0);
    return {
      items: rows.map((row) => ({
        ...shapeNotification(row),
        userId: row.user_id,
        // الاسم والهاتف فقط — نفس ما تعرضه إدارة الزبائن، بلا بيانات أخرى.
        username: row.username,
        phone: row.phone,
        readAt: row.read_at ? new Date(row.read_at).toISOString() : null,
      })),
      page: options.page,
      limit: options.limit,
      total,
      hasMore: options.page * options.limit < total,
    };
  },

  /** أرقام مجمَّعة: الإجمالي، غير المقروء، والتوزيع على الأنواع. */
  async statsForAdmin(db: pg.Pool | pg.PoolClient) {
    const [totals, byType] = await Promise.all([
      db.query<{ total: string; unread: string; recipients: string }>(
        `SELECT COUNT(*)::text                                   AS total,
                COUNT(*) FILTER (WHERE read_at IS NULL)::text     AS unread,
                COUNT(DISTINCT user_id)::text                     AS recipients
           FROM notifications`,
      ),
      db.query<{ type: NotificationType; total: string; unread: string }>(
        `SELECT type,
                COUNT(*)::text                               AS total,
                COUNT(*) FILTER (WHERE read_at IS NULL)::text AS unread
           FROM notifications
          GROUP BY type
          ORDER BY COUNT(*) DESC`,
      ),
    ]);
    const row = totals.rows[0];
    return {
      total: Number(row?.total ?? 0),
      unread: Number(row?.unread ?? 0),
      recipients: Number(row?.recipients ?? 0),
      byType: byType.rows.map((r) => ({
        type: r.type,
        total: Number(r.total),
        unread: Number(r.unread),
      })),
    };
  },

  /**
   * إنشاء إشعار واحد لكل مستهدَف في جملة واحدة.
   *
   * جملة واحدة لا حلقة: بثٌّ إلى ألف زبون بألف رحلة ذهاب وإياب إلى القاعدة
   * يستغرق دهراً ويترك الجدول نصف ممتلئ إن انقطع في المنتصف. `UNNEST`
   * يجعلها إدراجاً واحداً متذرّياً.
   *
   * [NOTE] هذا يُنشئ **سجلّ إشعار داخل التطبيق** فقط. لا علاقة له بتسليم
   * إشعار دفع (Push) — لا مزوّد مربوطاً بعد. العدد المُعاد هو عدد السجلات
   * المكتوبة، لا عدد الأجهزة التي وصلها شيء.
   */
  async createMany(
    db: pg.Pool | pg.PoolClient,
    input: {
      userIds: string[];
      type: NotificationType;
      title: string;
      body?: string;
      productId?: string | null;
      /** حملة البثّ (٠٧٤) — يحملها كل سجلٍّ ويصل بها الصندوق. */
      campaignId?: string | null;
    },
  ) {
    if (input.userIds.length === 0) return 0;
    const { rowCount } = await db.query(
      `INSERT INTO notifications (user_id, type, title, body, product_id, campaign_id)
       SELECT id, $2, $3, $4, $5, $6 FROM UNNEST($1::uuid[]) AS t(id)`,
      [input.userIds, input.type, input.title, input.body ?? '', input.productId ?? null, input.campaignId ?? null],
    );
    return rowCount ?? 0;
  },

  /** أول سجلٍّ لحملة — ردّ الإعادة لإشعارٍ يدوي بالمفتاح نفسه. */
  async findFirstByCampaign(db: pg.Pool | pg.PoolClient, campaignId: string) {
    const { rows } = await db.query<NotificationRow>(
      'SELECT * FROM notifications WHERE campaign_id = $1 ORDER BY created_at, id LIMIT 1',
      [campaignId],
    );
    return rows[0] ? shapeNotification(rows[0]) : null;
  },

  /** إنشاء إشعار — يُستدعى من خدمات الطلبات والتقييمات. */
  async create(
    db: pg.Pool | pg.PoolClient,
    input: {
      userId: string;
      type: NotificationType;
      title: string;
      body?: string;
      orderId?: string | null;
      reviewId?: string | null;
      productId?: string | null;
      campaignId?: string | null;
    },
  ) {
    const { rows } = await db.query<NotificationRow>(
      `INSERT INTO notifications (user_id, type, title, body, order_id, review_id, product_id, campaign_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        input.userId,
        input.type,
        input.title,
        input.body ?? '',
        input.orderId ?? null,
        input.reviewId ?? null,
        input.productId ?? null,
        input.campaignId ?? null,
      ],
    );
    return shapeNotification(rows[0]!);
  },
};
