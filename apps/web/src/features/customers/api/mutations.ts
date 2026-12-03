import { useOrganization } from '@/lib/organization'
import { dashboardKeys } from '@/types/queryKeys'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import type { CustomerFormValues } from '@/features/customers/schemas/customer.schema'
import type { Customer } from '@/types/customer.types'

import { customerKeys } from './queries'
import { fetchOrganizationJson } from '@/lib/apiClient'
import { refetchAfterWrite } from '@/lib/refetchAfterWrite'

type UpdateCustomerInput = {
  id: string
  values: CustomerFormValues
}

function useRefetchCustomers() {
  const queryClient = useQueryClient()
  return async () => {
    await queryClient.invalidateQueries({ queryKey: dashboardKeys.all })
    await refetchAfterWrite(queryClient, customerKeys.all)
  }
}

// mutationKey は、保存中に一覧が末尾ページへ移らないよう route が useIsMutating で見る。
// 失敗として届いてもサーバーでは保存済みのことがあるので、成否によらず取り直す
export function useCreateCustomer() {
  const { organization } = useOrganization()
  const refetchCustomers = useRefetchCustomers()

  return useMutation({
    mutationKey: customerKeys.all,
    mutationFn: (values: CustomerFormValues) =>
      fetchOrganizationJson<Customer>(organization.id, '/api/customers', {
        method: 'POST',
        body: JSON.stringify(values),
      }),
    onSettled: refetchCustomers,
  })
}

export function useUpdateCustomer() {
  const { organization } = useOrganization()
  const refetchCustomers = useRefetchCustomers()

  return useMutation({
    mutationKey: customerKeys.all,
    mutationFn: ({ id, values }: UpdateCustomerInput) =>
      fetchOrganizationJson<Customer>(organization.id, `/api/customers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(values),
      }),
    onSettled: refetchCustomers,
  })
}

export function useDeleteCustomer() {
  const { organization } = useOrganization()
  const refetchCustomers = useRefetchCustomers()

  return useMutation({
    mutationKey: customerKeys.all,
    mutationFn: (id: string) =>
      fetchOrganizationJson<{ success: boolean }>(organization.id, `/api/customers/${id}`, {
        method: 'DELETE',
      }),
    onSettled: refetchCustomers,
  })
}
