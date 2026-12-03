import { useOrganization } from '@/lib/organization'
import { dashboardKeys } from '@/types/queryKeys'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import type { DealFormValues } from '@/features/deals/schemas/deal.schema'
import type { Deal } from '@/features/deals/types'

import { dealKeys } from './queries'
import { fetchOrganizationJson } from '@/lib/apiClient'
import { refetchAfterWrite } from '@/lib/refetchAfterWrite'

type UpdateDealInput = {
  id: string
  values: DealFormValues
}

function useRefetchDeals() {
  const queryClient = useQueryClient()
  return async () => {
    await queryClient.invalidateQueries({ queryKey: dashboardKeys.all })
    await refetchAfterWrite(queryClient, dealKeys.all)
  }
}

// mutationKey は、保存中に一覧が末尾ページへ移らないよう route が useIsMutating で見る。
// 失敗として届いてもサーバーでは保存済みのことがあるので、成否によらず取り直す
export function useCreateDeal() {
  const { organization } = useOrganization()
  const refetchDeals = useRefetchDeals()

  return useMutation({
    mutationKey: dealKeys.all,
    mutationFn: (values: DealFormValues) =>
      fetchOrganizationJson<Deal>(organization.id, '/api/deals', {
        method: 'POST',
        body: JSON.stringify(values),
      }),
    onSettled: refetchDeals,
  })
}

export function useUpdateDeal() {
  const { organization } = useOrganization()
  const refetchDeals = useRefetchDeals()

  return useMutation({
    mutationKey: dealKeys.all,
    mutationFn: ({ id, values }: UpdateDealInput) =>
      fetchOrganizationJson<Deal>(organization.id, `/api/deals/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(values),
      }),
    onSettled: refetchDeals,
  })
}
