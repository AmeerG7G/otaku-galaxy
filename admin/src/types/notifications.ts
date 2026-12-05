/** أنواع الإشعارات — تطابق قيد `notifications.type` في القاعدة. */
export const NOTIFICATION_TYPES = [
  'orderAccepted',
  'orderRejected',
  'deliveryUpdate',
  'receiptReminder',
  'reviewApproved',
  'reviewRejected',
  'backInStock',
  'promotion',
  'rewardClaimed',
  'restockScheduled',
  'birthday',
] as const

export type NotificationType = (typeof NOTIFICATION_TYPES)[number]

/** تسميات عربية للعرض — لا تُستعمل في أي منطق. */
export const NOTIFICATION_TYPE_LABELS: Record<NotificationType, string> = {
  orderAccepted: 'قبول طلب',
  orderRejected: 'رفض طلب',
  deliveryUpdate: 'تحديث توصيل',
  // نوعٌ واحد لرسالتين: «تم استلام طلبك» وتذكير التقييم بعد يوم (كلاهما «الطلبات»).
  receiptReminder: 'استلام / تذكير تقييم',
  reviewApproved: 'اعتماد تقييم',
  reviewRejected: 'رفض تقييم',
  backInStock: 'عاد للمخزون',
  promotion: 'إعلان',
  rewardClaimed: 'ميزة مستوى',
  restockScheduled: 'موعد توفر',
  birthday: 'عيد الميلاد',
}

export interface AdminNotification {
  id: string
  type: NotificationType
  title: string
  body: string
  read: boolean
  readAt: string | null
  createdAt: string
  userId: string
  username: string
  phone: string
  orderId: string | null
  reviewId: string | null
  productId: string | null
}

export interface AdminNotificationList {
  items: AdminNotification[]
  page: number
  limit: number
  total: number
  hasMore: boolean
}

export interface NotificationTypeStat {
  type: NotificationType
  total: number
  unread: number
}

export interface NotificationStats {
  total: number
  unread: number
  recipients: number
  byType: NotificationTypeStat[]
}

// ── بثّ الإشعارات ──

/** شرائح الجمهور — تطابق `AUDIENCE_SEGMENTS` على الخادم. */
export const AUDIENCE_SEGMENTS = [
  'birthday_today',
  'birthday_upcoming',
  'birthday_missing',
  'birthday_recent',
  'has_orders',
  'no_orders',
] as const

export type AudienceSegment = (typeof AUDIENCE_SEGMENTS)[number]

export const AUDIENCE_SEGMENT_LABELS: Record<AudienceSegment, string> = {
  birthday_today: 'عيد ميلادهم اليوم',
  birthday_upcoming: 'عيد ميلادهم قريباً',
  birthday_recent: 'مرّ عيد ميلادهم مؤخّراً',
  birthday_missing: 'لم يسجّلوا تاريخ ميلادهم',
  has_orders: 'لهم طلب مكتمل',
  no_orders: 'لا طلب مكتمل لهم',
}

/** الشرائح التي تعتمد على نافذة زمنية بالأيام. */
export const WINDOWED_SEGMENTS: AudienceSegment[] = [
  'birthday_upcoming',
  'birthday_recent',
]

export type BroadcastAudience =
  | { audience: 'all' }
  | { audience: 'users'; userIds: string[] }
  | { audience: 'segment'; segment: AudienceSegment; windowDays?: number }

export type BroadcastPayload = BroadcastAudience & {
  title: string
  body: string
}

/**
 * نتيجة البثّ.
 *
 * [CRITICAL] `recipients` عدد السجلات المنشأة **داخل التطبيق**، و`push.queued`
 * عدد رسائل الدفع المنتظِرة في الصندوق الصادر — تُرسل **بعد** الردّ ولمن سمح
 * بها في تفضيلاته (STEP 64). `provider` اسم المزوّد أو `not_configured`. لا رقم
 * «وصل» هنا: الردّ لا ينتظر FCM.
 */
export interface BroadcastResult {
  recipients: number
  /**
   * [STEP 95] `configured`: مزوّد الدفع جاهز. `eligible`: المستلمون الذين لهم جهازٌ
   * حيّ وفعّلوا «العروض» — الحدّ الأعلى لما قد يرنّ، لا ما وصل. اختياريّان: خادمٌ
   * أقدم لا يرسلهما.
   */
  push: { provider: string; queued: number; configured?: boolean; eligible?: number }
  campaignId: string
  /** أُعيد طلبٌ بالمفتاح نفسه — لم يُنشأ شيءٌ جديد. */
  replayed: boolean
}

/**
 * معاينة الجمهور قبل الإرسال (STEP 95): داخل التطبيق يصل الجميع؛ الدفع يصل فقط
 * من له جهازٌ حيّ وفعّل «العروض»، وفقط إن كان المزوّد يرسل فعلاً (`delivers`).
 */
export interface AudiencePreview {
  recipients: number
  push?: {
    configured: boolean
    delivers: boolean
    provider: string
    withDevice: number
    eligible: number
    /** [STEP 99] وضع الاختبار: `eligible` يُحسب من حسابات الاختبار وحدها. */
    customerAudience?: 'all' | 'test_accounts'
    testAccounts?: number
  }
}

/**
 * حملة إشعارات (٠٧٤) — «مقبولة لدى FCM» = قبلتها FCM لجهازٍ واحد على الأقل، لا
 * «وصلت». لا أسماء مستلمين ولا أرقامهم.
 */
export interface Campaign {
  id: string
  kind: 'broadcast' | 'manual'
  title: string
  body: string
  audience: { type: string; segment: string | null; windowDays: number | null; userCount: number | null }
  recipients: number
  createdAt: string
  createdByName: string | null
  frozen: boolean
  push: {
    pending: number
    acceptedByFcm: number
    failed: number
    skippedNotConfigured: number
    skippedPreference: number
    skippedNoDevices: number
    devicesAcceptedByFcm: number
    devicesInvalid: number
  }
  readInApp: number
  openedFromPush: number
}

export interface CampaignList {
  items: Campaign[]
  total: number
  page: number
  limit: number
}

/** [STEP 96] منح مكافأة الميلاد وإشعارها واستعمالها — كما يحسبها الخادم. */
export type BirthdayRewardStatus = 'available' | 'redeemed' | 'expired'

export interface BirthdayReward {
  id: string
  userId: string
  username: string
  phone: string
  rewardYear: number
  birthdayOn: string
  discountPercent: number
  createdAt: string
  status: BirthdayRewardStatus
  notification: {
    id: string
    read: boolean
    push: { status: string; lastError: string | null } | null
  } | null
  redemption: { orderId: string; amount: number; usedAt: string } | null
}

export interface BirthdayRewardList {
  items: BirthdayReward[]
  total: number
  page: number
  limit: number
  summary: Record<BirthdayRewardStatus, number>
}

/** [STEP 97] مفاتيح تفضيلات الزبون — كما في التطبيق (`prefOrders`…). */
export type CustomerPrefKey = 'orders' | 'reviews' | 'stock' | 'offers' | 'points' | 'birthday'

export interface CustomerPushDevice {
  id: string
  platform: string
  reachable: boolean
  reason: 'inactive' | 'session_ended' | null
  lastSeenAt: string
  createdAt: string
}

export interface CustomerPushRow {
  id: string
  type: NotificationType | string | null
  title: string
  status: 'pending' | 'sent' | 'failed' | 'skipped' | string
  attempts: number
  lastError: string | null
  devicesAccepted: number | null
  createdAt: string
  sentAt: string | null
}

/** `GET /admin/customers/:id/push` — قراءة فقط، بلا رموز الأجهزة. */
export interface CustomerPushOverview {
  push: { configured: boolean; provider: string; delivers: boolean }
  prefs: Record<CustomerPrefKey, boolean>
  devices: CustomerPushDevice[]
  reachableDevices: number
  recent: CustomerPushRow[]
}
