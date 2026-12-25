import { useOrganization } from '@/lib/organization'
import { Alert, Anchor, Button, Card, Group, Loader, Modal, Stack, Text, Title } from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { format } from 'date-fns'
import { useRef, useState } from 'react'

import { useUpdateDeal } from '@/features/deals/api/mutations'
import { useDealWithCustomer } from '@/features/deals/api/queries'
import { DealForm } from '@/features/deals/components/DealForm'
import { DealStatusBadge } from '@/features/deals/components/DealStatusBadge'
import type { DealFormValues } from '@/features/deals/schemas/deal.schema'
import { InvoiceCreateModal } from '@/features/invoices/components/InvoiceCreateModal'

const currencyFormatter = new Intl.NumberFormat('ja-JP', {
  style: 'currency',
  currency: 'JPY',
  maximumFractionDigits: 0,
})

export const Route = createFileRoute('/_authenticated/deals/$dealId')({
  // 履歴メニューで別の案件の詳細へ直接移ると、開いたフォームが前の案件の値のまま残るため
  remountDeps: ({ params }) => params.dealId,
  component: DealDetailRoute,
})

function DealDetailRoute() {
  const { canEdit } = useOrganization()
  const { dealId } = Route.useParams()
  const navigate = useNavigate()
  const [opened, { close: closeModal, open: openModal }] = useDisclosure()
  const [submitError, setSubmitError] = useState<string | null>(null)
  const modalSession = useRef(0)
  const { customerQuery, dealQuery } = useDealWithCustomer(dealId)
  const updateDeal = useUpdateDeal()
  const deal = dealQuery.data
  const customer = customerQuery.data

  const handleUpdate = async (values: DealFormValues) => {
    const session = modalSession.current
    try {
      await updateDeal.mutateAsync({ id: dealId, values })
      if (session === modalSession.current) close()
    } catch {
      if (session === modalSession.current) setSubmitError('案件を保存できませんでした。もう一度お試しください。')
    }
  }

  const open = () => {
    modalSession.current += 1
    setSubmitError(null)
    openModal()
  }
  const close = () => {
    modalSession.current += 1
    closeModal()
    setSubmitError(null)
  }

  if (dealQuery.isLoading) {
    return <Loader />
  }

  if (dealQuery.isError || deal === undefined) {
    return (
      <Alert color="red" variant="light">
        案件を読み込めませんでした。
      </Alert>
    )
  }

  return (
    <Stack gap="lg">
      <Group justify="space-between">
        <Stack gap={4}>
          <Anchor component={Link} to="/deals">
            案件一覧に戻る
          </Anchor>
          <Title order={2}>{deal.title}</Title>
        </Stack>
        <Group>
          {deal.status === 'won' ? (
            <InvoiceCreateModal
              label="請求書の下書きを作成"
              draftOnly
              getInitialValues={() => ({
                number: '',
                customerId: deal.customerId,
                amount: deal.amount,
                issueDate: format(new Date(), 'yyyy-MM-dd'),
                dueDate: '',
                status: 'draft',
              })}
              onCreated={(invoice) => {
                void navigate({ to: '/invoices/$invoiceId', params: { invoiceId: invoice.id } })
              }}
            />
          ) : null}
          <Button disabled={!canEdit} onClick={open}>編集</Button>
        </Group>
      </Group>

      <Card withBorder radius="sm" padding="lg">
        <Stack>
          <Group justify="space-between">
            <Text fw={600}>金額</Text>
            <Text>{currencyFormatter.format(deal.amount)}</Text>
          </Group>
          <Group justify="space-between">
            <Text fw={600}>ステータス</Text>
            <DealStatusBadge status={deal.status} />
          </Group>
          <Group justify="space-between">
            <Text fw={600}>作成日</Text>
            <Text>{format(new Date(deal.createdAt), 'yyyy/MM/dd')}</Text>
          </Group>
        </Stack>
      </Card>

      <Card withBorder radius="sm" padding="lg">
        <Stack>
          <Title order={3} size="h4">
            顧客
          </Title>
          {customerQuery.isLoading ? <Loader size="sm" /> : null}
          {customerQuery.isError ? (
            <Alert color="red" variant="light">
              顧客を読み込めませんでした。
            </Alert>
          ) : null}
          {customer !== undefined ? (
            <>
              <Group justify="space-between">
                <Text fw={600}>名前</Text>
                <Text>{customer.name}</Text>
              </Group>
              <Group justify="space-between">
                <Text fw={600}>メールアドレス</Text>
                <Text>{customer.email}</Text>
              </Group>
              <Group justify="space-between">
                <Text fw={600}>電話番号</Text>
                <Text>{customer.phone}</Text>
              </Group>
            </>
          ) : null}
        </Stack>
      </Card>

      <Modal opened={canEdit && opened} onClose={close} title="案件を編集">
        <DealForm
          initialValues={{
            title: deal.title,
            customerId: deal.customerId,
            amount: deal.amount,
            status: deal.status,
          }}
          isSubmitting={updateDeal.isPending}
          onSubmit={handleUpdate}
          submitError={submitError}
        />
      </Modal>
    </Stack>
  )
}
