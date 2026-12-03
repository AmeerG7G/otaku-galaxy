import { client, get, post } from './client'
import type { ApiEnvelope } from '../types/api'
import type {
  CampaignAction,
  CampaignPayload,
  CampaignPreview,
  DiscountCampaignDetail,
  DiscountCampaignListItem,
} from '../types/discountCampaigns'

export async function listDiscountCampaigns(): Promise<DiscountCampaignListItem[]> {
  return (await get<{ items: DiscountCampaignListItem[] }>('/admin/discount-campaigns')).items
}

export function getDiscountCampaign(id: string): Promise<DiscountCampaignDetail> {
  return get<DiscountCampaignDetail>(`/admin/discount-campaigns/${id}`)
}

export async function createDiscountCampaign(
  payload: CampaignPayload & { publish: boolean },
): Promise<{ row: DiscountCampaignDetail; message: string }> {
  const response = await client.post<ApiEnvelope<DiscountCampaignDetail>>('/admin/discount-campaigns', payload)
  return { row: response.data.data!, message: response.data.message ?? '' }
}

export async function updateDiscountCampaign(
  id: string,
  payload: Partial<CampaignPayload>,
): Promise<{ row: DiscountCampaignDetail; message: string }> {
  const response = await client.patch<ApiEnvelope<DiscountCampaignDetail>>(`/admin/discount-campaigns/${id}`, payload)
  return { row: response.data.data!, message: response.data.message ?? '' }
}

/** فعلٌ واحد لكل مسار — `publish` / `pause` / `resume` / `end`. */
export async function transitionDiscountCampaign(
  id: string,
  action: CampaignAction,
): Promise<{ row: DiscountCampaignDetail; message: string }> {
  const response = await client.post<ApiEnvelope<DiscountCampaignDetail>>(`/admin/discount-campaigns/${id}/${action}`)
  return { row: response.data.data!, message: response.data.message ?? '' }
}

export function previewDiscountCampaign(
  payload: Omit<CampaignPayload, 'name'> & { campaignId: string | null },
): Promise<CampaignPreview> {
  return post<CampaignPreview>('/admin/discount-campaigns/preview', payload)
}
