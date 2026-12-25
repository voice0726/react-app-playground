import { Alert, Button, Modal } from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { useEffect, useRef, useState } from 'react'

import { useCreateInvoice } from '@/features/invoices/api/mutations'
import { InvoiceForm } from '@/features/invoices/components/InvoiceForm'
import type { InvoiceFormValues } from '@/features/invoices/schemas/invoice.schema'
import type { Invoice } from '@/features/invoices/types'
import { useOrganization } from '@/lib/organization'

type InvoiceCreateModalProps = {
  label: string
  draftOnly?: boolean
  getInitialValues?: () => InvoiceFormValues
  onCreated?: (invoice: Invoice) => void
}

export function InvoiceCreateModal({ label, draftOnly = false, getInitialValues, onCreated }: InvoiceCreateModalProps) {
  const { canEdit } = useOrganization()
  const [opened, { close, open }] = useDisclosure()
  const [initialValues, setInitialValues] = useState<InvoiceFormValues>()
  const [formKey, setFormKey] = useState(0)
  const [createError, setCreateError] = useState(false)
  const [pending, setPending] = useState(false)
  const createFormGeneration = useRef(0)
  const createInvoice = useCreateInvoice()

  // 画面を離れた後に届いた保存結果で onCreated を呼ばない
  useEffect(() => () => {
    createFormGeneration.current += 1
  }, [])

  const handleCreate = async (values: InvoiceFormValues) => {
    const generation = createFormGeneration.current
    setCreateError(false)
    setPending(true)
    try {
      const invoice = await createInvoice.mutateAsync(values)
      if (createFormGeneration.current === generation) {
        close()
        onCreated?.(invoice)
      }
    } catch {
      if (createFormGeneration.current === generation) {
        setCreateError(true)
      }
    } finally {
      if (createFormGeneration.current === generation) {
        setPending(false)
      }
    }
  }

  const handleOpen = () => {
    createFormGeneration.current += 1
    setInitialValues(getInitialValues?.())
    // 閉じるアニメーション中に開き直すと、フォームが前の入力のまま残るため
    setFormKey((key) => key + 1)
    setCreateError(false)
    setPending(false)
    open()
  }

  const handleClose = () => {
    createFormGeneration.current += 1
    close()
    setPending(false)
  }

  return (
    <>
      <Button disabled={!canEdit} onClick={handleOpen}>
        {label}
      </Button>
      <Modal opened={canEdit && opened} onClose={handleClose} title={label}>
        {createError ? (
          <Alert color="red" variant="light" mb="md">
            請求書を作成できませんでした。もう一度お試しください。
          </Alert>
        ) : null}
        <InvoiceForm
          key={formKey}
          initialValues={initialValues}
          isSubmitting={pending}
          onSubmit={handleCreate}
          showStatus={!draftOnly}
        />
      </Modal>
    </>
  )
}
