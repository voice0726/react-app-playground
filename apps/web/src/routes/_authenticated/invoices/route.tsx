import { format } from 'date-fns'
import { Alert, Button, Group, Card, SimpleGrid, Stack, Text, Title } from '@mantine/core'
import { useIsMutating } from '@tanstack/react-query'
import { Navigate, Outlet, createFileRoute, useRouterState } from '@tanstack/react-router'
import { invoiceKeys, useInvoicePage, useInvoiceSummary } from '@/features/invoices/api/queries'
import { InvoiceCreateModal } from '@/features/invoices/components/InvoiceCreateModal'
import { InvoiceTable } from '@/features/invoices/components/InvoiceTable'
import { invoiceSearchSchema } from '@/features/invoices/schemas/search'
import { failedToRefresh, outOfRangeLastPage, pageToShow, toListRequest, toPageParam } from '@/lib/pagination'

export const Route = createFileRoute('/_authenticated/invoices')({
  validateSearch: invoiceSearchSchema,
  component: InvoicesRoute,
})

function InvoicesRoute() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const search = Route.useSearch()
  const request = toListRequest(search)
  // 再描画時に日付変更を queryKey へ反映する。
  // eslint-disable-next-line react/purity
  const today = format(new Date(), 'yyyy-MM-dd')
  const invoicesQuery = useInvoicePage(request, today)
  const summary = useInvoiceSummary(today)
  const isSaving = useIsMutating({ mutationKey: invoiceKeys.all }) > 0

  if (pathname !== '/invoices') {
    return <Outlet />
  }

  const lastPage = outOfRangeLastPage(request.page, invoicesQuery, isSaving)
  if (lastPage !== undefined) {
    return <Navigate to="/invoices" search={{ ...search, page: toPageParam(lastPage) }} replace />
  }
  const page = pageToShow(request, invoicesQuery)

  return (
    <Stack gap="lg">
      <Group justify="space-between">
        <Title order={2}>請求書</Title>
        <InvoiceCreateModal label="新規請求書" />
      </Group>

      {summary.isError ? <Alert color="red">請求の集計を取得できませんでした。<Button onClick={() => { void summary.refetch() }}>再読み込み</Button></Alert> : null}
      {summary.data ? <SimpleGrid cols={{ base: 1, sm: 3 }}>
        <Card withBorder><Text>送付待ち</Text><Text fw={600}>{summary.data.draftCount} 件</Text></Card>
        <Card withBorder><Text>未入金（送付済み）</Text><Text fw={600}>¥{summary.data.outstandingAmount.toLocaleString('ja-JP')}</Text></Card>
        <Card withBorder><Text>支払期限超過</Text><Text fw={600}>{summary.data.overdueCount} 件 · ¥{summary.data.overdueAmount.toLocaleString('ja-JP')}</Text></Card>
      </SimpleGrid> : null}

      {failedToRefresh(invoicesQuery) ? (
        <Alert color="red" variant="light">
          請求書の一覧を更新できませんでした。前回読み込んだ内容を表示しています。
        </Alert>
      ) : null}
      <InvoiceTable
        page={page}
        isLoading={invoicesQuery.isLoading}
        isUpdating={invoicesQuery.isPlaceholderData}
        isError={invoicesQuery.isError}
      />
    </Stack>
  )
}
