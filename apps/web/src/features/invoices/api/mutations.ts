import { useOrganization } from '@/lib/organization'
import { dashboardKeys } from '@/types/queryKeys'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import type { InvoiceFormValues } from '@/features/invoices/schemas/invoice.schema'
import type { Invoice, InvoiceStatus } from '@/features/invoices/types'

import { invoiceKeys } from './queries'
import { fetchOrganizationJson } from '@/lib/apiClient'
import { refetchAfterWrite } from '@/lib/refetchAfterWrite'

type UpdateInvoiceInput = {
  id: string
  values: InvoiceFormValues
}

type AdvanceInvoiceStatusInput = {
  id: string
  nextStatus: InvoiceStatus
}

export type BulkInvoiceStatusInput = {
  ids: string[]
  from: 'draft' | 'sent'
  to: 'sent' | 'paid'
}

function useRefetchInvoices() {
  const queryClient = useQueryClient()
  return async () => {
    await queryClient.invalidateQueries({ queryKey: dashboardKeys.all })
    await refetchAfterWrite(queryClient, invoiceKeys.all)
  }
}

// mutationKey は、保存中に一覧が末尾ページへ移らないよう route が useIsMutating で見る。
// 失敗として届いてもサーバーでは保存済みのことがあるので、成否によらず取り直す
export function useCreateInvoice() {
  const { organization } = useOrganization()
  const refetchInvoices = useRefetchInvoices()

  return useMutation({
    mutationKey: invoiceKeys.all,
    mutationFn: (values: InvoiceFormValues) =>
      fetchOrganizationJson<Invoice>(organization.id, '/api/invoices', {
        method: 'POST',
        body: JSON.stringify(values),
      }),
    onSettled: refetchInvoices,
  })
}

export function useUpdateInvoice() {
  const { organization } = useOrganization()
  const refetchInvoices = useRefetchInvoices()

  return useMutation({
    mutationKey: invoiceKeys.all,
    mutationFn: ({ id, values }: UpdateInvoiceInput) =>
      fetchOrganizationJson<Invoice>(organization.id, `/api/invoices/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(values),
      }),
    onSettled: refetchInvoices,
  })
}

export function useAdvanceInvoiceStatus() {
  const { organization } = useOrganization()
  const refetchInvoices = useRefetchInvoices()

  return useMutation({
    mutationKey: invoiceKeys.all,
    mutationFn: ({ id, nextStatus }: AdvanceInvoiceStatusInput) =>
      fetchOrganizationJson<Invoice>(organization.id, `/api/invoices/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      }),
    onSettled: refetchInvoices,
  })
}

export function useBulkInvoiceStatus() {
  const { organization } = useOrganization()
  const refetchInvoices = useRefetchInvoices()

  return useMutation({
    mutationKey: invoiceKeys.all,
    mutationFn: (input: BulkInvoiceStatusInput) =>
      fetchOrganizationJson<{ items: Invoice[] }>(organization.id, '/api/invoices/bulk-status', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSettled: refetchInvoices,
  })
}
