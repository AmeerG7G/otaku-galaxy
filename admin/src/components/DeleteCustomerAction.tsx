import { useState } from 'react'
import { Alert, App, Button, Input, Modal, Space, Typography } from 'antd'
import { DeleteOutlined } from '@ant-design/icons'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { deleteCustomer } from '../api/customersApi'

/**
 * حذف حساب الزبون نهائياً — للمسؤول الأعلى وحده (قرار المالك 2026-12-14).
 *
 * القواعد نفسها كحذف الزبون لحسابه (STEP 78): يُمحى الاسم والرقم والنقاط
 * والتقييمات والمفضلة، وتبقى الطلبات كاملة باسم «حساب محذوف»، ويتحرّر الرقم
 * لتسجيلٍ جديد. الخادم يرفض ما دام للزبون طلبٌ قيد التنفيذ.
 *
 * الإثبات كلمة مرور **المسؤول** الآن — جلسة لوحةٍ مفتوحة وحدها لا تكفي.
 */
export default function DeleteCustomerAction({
  customerId,
  customerName,
}: {
  customerId: string
  customerName: string
}) {
  const { message } = App.useApp()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [reason, setReason] = useState('')

  const close = () => {
    setOpen(false)
    setPassword('')
    setReason('')
  }

  const remove = useMutation({
    mutationFn: () =>
      deleteCustomer(customerId, {
        password,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      }),
    onSuccess: (result) => {
      message.success(`حُذف حساب الزبون — المرجع ${result.reference}`)
      close()
      void queryClient.invalidateQueries({ queryKey: ['customers'] })
      queryClient.removeQueries({ queryKey: ['customer-detail', customerId] })
      navigate('/customers', { replace: true })
    },
    onError: (error: Error) => {
      // لا تُعاد قيمة `message.error` (thenable): React Query ينتظرها فيبقى الزرّ يُحمَّل.
      message.error(error.message)
    },
  })

  return (
    <>
      <Button danger icon={<DeleteOutlined />} onClick={() => setOpen(true)}>
        حذف الحساب
      </Button>
      <Modal
        open={open}
        title="حذف حساب الزبون نهائياً"
        okText="حذف نهائي"
        cancelText="إلغاء"
        onCancel={close}
        onOk={() => remove.mutate()}
        okButtonProps={{ danger: true, disabled: password.length === 0, loading: remove.isPending }}
        destroyOnHidden
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            type="error"
            showIcon
            message={`سيُحذف حساب «${customerName}» ولا يمكن التراجع`}
            description="يُمحى الاسم والرقم والنقاط والتقييمات والمفضلة والسلة، وتبقى طلباته المنتهية كاملة باسم «حساب محذوف». لا يُحذف حسابٌ له طلبٌ قيد التنفيذ."
          />
          <Typography.Text>اكتب كلمة مرورك أنت (المسؤول) للتأكيد:</Typography.Text>
          <Input.Password
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            aria-label="كلمة مرور المسؤول"
            maxLength={200}
          />
          <Input.TextArea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            rows={2}
            placeholder="السبب (اختياري — يُحفظ في سجلّ الحذف)"
            aria-label="السبب"
          />
        </Space>
      </Modal>
    </>
  )
}
