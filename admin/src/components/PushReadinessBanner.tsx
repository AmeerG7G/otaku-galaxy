import { Alert } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { fetchPushStatus } from '../api/adminAccountsApi'
import { pushReadinessText } from '../utils/pushNotices'

export default function PushReadinessBanner() {
  const status = useQuery({ queryKey: ['admin-push-status'], queryFn: fetchPushStatus })
  if (!status.data) return null
  const text = pushReadinessText(status.data)
  return <Alert showIcon type={text.type} message={text.message} description={text.description} />
}
