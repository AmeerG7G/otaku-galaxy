import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, App, Button, Drawer, Flex, Space, Switch, Typography } from 'antd'
import {
  fetchAdminNotificationPrefs,
  fetchPushStatus,
  setAdminNotificationPref,
} from '../api/adminAccountsApi'
import { ADMIN_PUSH_EVENT_LABELS, type AdminPushEvent } from '../types/adminPermissions'
import {
  disableWebPush,
  enableWebPush,
  webPushConfigured,
  webPushEnabledFor,
  webPushSupported,
} from '../push/webPush'
import { useAuthStore } from '../stores/authStore'

const REASONS: Record<string, string> = {
  not_configured: 'إشعارات الويب غير مُعدّة في هذه النسخة من اللوحة.',
  unsupported:
    'هذا المتصفّح لا يدعم الإشعارات. على iPhone: أضف اللوحة إلى الشاشة الرئيسية (مشاركة ← إضافة إلى الشاشة الرئيسية) ثم افتحها من هناك.',
  denied: 'رُفض إذن الإشعارات. فعّله من إعدادات المتصفّح لهذا الموقع ثم أعد المحاولة.',
  failed: 'تعذّر تفعيل الإشعارات على هذا الجهاز.',
}

/**
 * إشعارات هذا الجهاز — لكل مسؤول، بلا صلاحية قسم (STEP 64 §14).
 *
 * التنبيهات تصل من يملك قسم الحدث فقط (الطلبات، طلبات الحساب، طلبات التوفر)
 * — الخادم يقرّر، وهذه التفضيلات تُطفئ ما لا يريده المسؤول منها.
 *
 * [2026-12-05] لقطة المالك: كانت اللوحة تعرض للمسؤول أسماء متغيّرات البناء
 * (`VITE_FIREBASE_*`، `FCM_PROJECT_ID`) — تعليمات مطوّر لا يملك المسؤول تنفيذها
 * (خطوات الإعداد في deploy/README §١٧) — وتُبقي مفاتيح الأقسام تبدو مفعّلة قابلة
 * للنقر والإشعارات لا تعمل أصلاً. التفضيلات لا تحكم إلا الإشعار الفوري
 * (`pushOutboxRepo`)، فمعطّلةٌ ما دام غير مُعدّ، وقيمها المحفوظة تُعرض كما هي.
 */
export default function AdminPushDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = App.useApp()
  const queryClient = useQueryClient()
  const userId = useAuthStore((state) => state.user?.id ?? null)
  // «مفعّلة» = رمزٌ لهذا المسؤول **والمتصفّح ما يزال يملك الإذن** — لا رمزٌ محفوظ وحده.
  const [enabledHere, setEnabledHere] = useState(() => webPushEnabledFor(userId))
  const [problem, setProblem] = useState<string | null>(null)

  const status = useQuery({ queryKey: ['admin-push-status'], queryFn: fetchPushStatus, enabled: open })
  const prefs = useQuery({ queryKey: ['admin-push-prefs'], queryFn: fetchAdminNotificationPrefs, enabled: open })

  const toggleDevice = useMutation({
    mutationFn: async (on: boolean) => {
      if (!on) {
        await disableWebPush()
        return { ok: true as const }
      }
      if (!userId) return { ok: false as const, reason: 'failed' as const }
      return enableWebPush(userId)
    },
    onSuccess: (result, on) => {
      if (result.ok) {
        setProblem(null)
        setEnabledHere(on)
        message.success(on ? 'فُعّلت الإشعارات على هذا الجهاز' : 'أُوقفت الإشعارات على هذا الجهاز')
      } else {
        setProblem(REASONS[result.reason] ?? REASONS.failed!)
      }
      void queryClient.invalidateQueries({ queryKey: ['admin-push-status'] })
    },
    onError: (error: Error) => setProblem(error.message),
  })

  const setPref = useMutation({
    mutationFn: ({ key, enabled }: { key: AdminPushEvent; enabled: boolean }) => setAdminNotificationPref(key, enabled),
    onSuccess: (data) => queryClient.setQueryData(['admin-push-prefs'], data),
    onError: (error: Error) => {
      message.error(error.message)
    },
  })

  const serverReady = status.data?.configured ?? false
  const dashboardReady = webPushConfigured()
  /** لا إشعار فوري ممكن: اللوحة بلا إعداد، أو الخادم أجاب بأنه غير مُعدّ. */
  const pushUnavailable = !dashboardReady || (status.data !== undefined && !serverReady)
  return (
    <Drawer title="إشعارات هذا الجهاز" open={open} onClose={onClose} placement="left" width={360} destroyOnHidden>
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        {pushUnavailable ? (
          <Alert
            type="warning"
            showIcon
            message="الإشعارات غير مُعدّة بعد"
            description={
              <span data-testid="admin-push-unavailable">
                {!dashboardReady
                  ? 'الإشعارات الفورية غير مُفعّلة في هذه النسخة من اللوحة.'
                  : 'خادم الإشعارات الفورية غير مُعدّ في هذه البيئة.'}{' '}
                لا يصل أيّ تنبيه إلى أجهزتك حتى يُكمِل مسؤول النظام الإعداد، وتفضيلاتك أدناه محفوظة كما هي.
              </span>
            }
          />
        ) : null}

        <Flex justify="space-between" align="center" gap={12}>
          <Typography.Text strong>التنبيهات على هذا الجهاز</Typography.Text>
          <Switch
            checked={enabledHere}
            loading={toggleDevice.isPending}
            disabled={!dashboardReady || (!enabledHere && !webPushSupported())}
            onChange={(on) => toggleDevice.mutate(on)}
          />
        </Flex>
        {problem && <Alert type="error" showIcon message={problem} />}

        <div>
          <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
            ما يصلك (من أقسامك فقط)
          </Typography.Text>
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            {(Object.keys(ADMIN_PUSH_EVENT_LABELS) as AdminPushEvent[]).map((key) => (
              <Flex key={key} justify="space-between" align="center" gap={12}>
                <Typography.Text>{ADMIN_PUSH_EVENT_LABELS[key]}</Typography.Text>
                <Switch
                  size="small"
                  aria-label={ADMIN_PUSH_EVENT_LABELS[key]}
                  disabled={pushUnavailable}
                  checked={prefs.data?.prefs[key] ?? true}
                  loading={setPref.isPending && setPref.variables?.key === key}
                  onChange={(enabled) => setPref.mutate({ key, enabled })}
                />
              </Flex>
            ))}
          </Space>
        </div>
        {status.data && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            أجهزتك المسجّلة: {status.data.devices}
          </Typography.Text>
        )}
        <Button block onClick={onClose}>
          إغلاق
        </Button>
      </Space>
    </Drawer>
  )
}
