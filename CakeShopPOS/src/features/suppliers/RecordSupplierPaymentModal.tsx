import React, { useState, useEffect } from 'react'
import { Modal, Form, Input, InputNumber, Select, DatePicker, Checkbox, message, Button } from 'antd'
import { DollarSign, Banknote, Calendar, FileText, CheckCircle2 } from 'lucide-react'
import { suppliersApi, SupplierDto } from '../../api/suppliersApi'
import { formatCurrency } from '../../lib/formatters'
import { useAppStore } from '../../store/appStore'
import dayjs from 'dayjs'

interface RecordSupplierPaymentModalProps {
  open: boolean
  onClose: () => void
  onSuccess: () => void
  suppliers?: SupplierDto[]
  preselectedSupplierId?: string
  supplierBalances?: Record<string, { totalPurchases: number; totalPaid: number; balanceDue: number }>
  zIndex?: number
}

export const RecordSupplierPaymentModal: React.FC<RecordSupplierPaymentModalProps> = ({
  open,
  onClose,
  onSuccess,
  suppliers = [],
  preselectedSupplierId,
  supplierBalances = {},
  zIndex = 1000
}) => {
  const [form] = Form.useForm()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | undefined>(preselectedSupplierId)
  const [paymentMethod, setPaymentMethod] = useState<string>('CASH')
  const [internalSuppliers, setInternalSuppliers] = useState<SupplierDto[]>([])

  const currentUser = useAppStore((s) => s.currentUser)
  const currentShop = useAppStore((s) => s.currentShop)

  useEffect(() => {
    if (open && (!suppliers || suppliers.length === 0)) {
      suppliersApi.getAll().then((res) => {
        setInternalSuppliers(res || [])
      }).catch(() => {})
    }
  }, [open, suppliers])

  const activeSuppliers = (suppliers && suppliers.length > 0) ? suppliers : internalSuppliers

  useEffect(() => {
    if (open) {
      const supList = activeSuppliers || []
      const supId = preselectedSupplierId || (supList.length > 0 ? supList[0].id : undefined)
      setSelectedSupplierId(supId)
      form.setFieldsValue({
        supplierId: supId,
        paymentDate: dayjs(),
        paymentMethod: 'CASH',
        amount: undefined,
        referenceNo: '',
        notes: '',
        recordExpense: true
      })
      setPaymentMethod('CASH')
    }
  }, [open, preselectedSupplierId, activeSuppliers, form])

  const selectedBalanceInfo = selectedSupplierId ? supplierBalances[selectedSupplierId] : undefined
  const currentDue = selectedBalanceInfo ? Math.max(0, selectedBalanceInfo.balanceDue) : 0

  const handleSupplierChange = (val: string) => {
    setSelectedSupplierId(val)
    form.setFieldsValue({ supplierId: val })
  }

  const handleSetFullDue = () => {
    if (currentDue > 0) {
      form.setFieldsValue({ amount: currentDue })
    }
  }

  const handleSubmit = async (values: any) => {
    if (!values.amount || Number(values.amount) <= 0) {
      message.error('Please enter a valid payment amount')
      return
    }

    const sup = (activeSuppliers || []).find((s) => s.id === values.supplierId)
    if (!sup) {
      message.error('Please select a supplier')
      return
    }

    setIsSubmitting(true)
    try {
      const pDate = values.paymentDate ? values.paymentDate.format('YYYY-MM-DD') : dayjs().format('YYYY-MM-DD')
      const shopId = currentShop?.id || 'b0000000-0000-0000-0000-000000000001'
      const staffName = currentUser?.name || 'Cashier'

      await suppliersApi.recordPayment({
        supplierId: sup.id,
        supplierName: sup.name,
        amount: Number(values.amount),
        paymentMethod: values.paymentMethod || 'CASH',
        paymentDate: pDate,
        referenceNo: values.referenceNo?.trim() || undefined,
        notes: values.notes?.trim() || undefined,
        paidBy: staffName,
        shopId: shopId,
        recordExpense: values.recordExpense === true
      })

      message.success(`✓ Payment of ${formatCurrency(values.amount)} to "${sup.name}" recorded successfully!`)
      form.resetFields()
      onSuccess()
      onClose()
    } catch (err: any) {
      console.error('Failed to record supplier payment:', err)
      message.error(err.message || 'Failed to record supplier payment')
    } finally {
      setIsSubmitting(false)
    }
  }

  const fieldLabel = (text: string, required?: boolean) => (
    <span style={{ fontWeight: 600, fontSize: 13, color: '#334155' }}>
      {text}
      {required && <span style={{ color: '#ef4444', marginLeft: 2 }}>*</span>}
    </span>
  )

  return (
    <Modal
      open={open}
      onCancel={onClose}
      maskClosable={false}
      onOk={() => form.submit()}
      confirmLoading={isSubmitting}
      zIndex={zIndex}
      width={540}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, paddingBottom: 6 }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 10,
              background: '#ecfdf5',
              border: '1.5px solid #a7f3d0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#059669',
              flexShrink: 0
            }}
          >
            <Banknote size={22} />
          </div>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: '#0f172a' }}>
              Record Supplier Payment
            </div>
            <div style={{ fontSize: 12, color: '#64748b', fontWeight: 500, marginTop: 1 }}>
              Enter payment vouchers, cash settlements, or bank cheques for suppliers
            </div>
          </div>
        </div>
      }
      okText="Confirm & Save Payment"
      okButtonProps={{
        style: {
          background: '#16a34a',
          borderColor: '#16a34a',
          fontWeight: 700,
          borderRadius: 8,
          height: 40,
          padding: '0 24px'
        }
      }}
      cancelButtonProps={{
        style: {
          borderRadius: 8,
          height: 40,
          fontWeight: 600
        }
      }}
    >
      <Form
        form={form}
        layout="vertical"
        onFinish={handleSubmit}
        initialValues={{
          paymentDate: dayjs(),
          paymentMethod: 'CASH',
          recordExpense: true
        }}
        style={{ paddingTop: 10 }}
      >
        {/* Supplier Selector */}
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '14px 16px', marginBottom: 14 }}>
          <Form.Item
            name="supplierId"
            label={fieldLabel('Select Supplier', true)}
            rules={[{ required: true, message: 'Please select a supplier' }]}
            style={{ marginBottom: 8 }}
          >
            <Select
              size="large"
              placeholder="Search or select supplier..."
              showSearch
              filterOption={(input, option) =>
                (option?.label as unknown as string || '').toLowerCase().includes(input.toLowerCase())
              }
              onChange={handleSupplierChange}
              options={(activeSuppliers || []).map((s) => {
                const bal = supplierBalances[s.id]?.balanceDue || 0
                return {
                  value: s.id,
                  label: `${s.name} ${bal > 0 ? `· (Due: ${formatCurrency(bal)})` : ''}`
                }
              })}
              style={{ width: '100%' }}
            />
          </Form.Item>

          {/* Current Due Balance Banner */}
          {selectedSupplierId && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '8px 12px',
                background: currentDue > 0 ? '#fef2f2' : '#f0fdf4',
                border: `1px solid ${currentDue > 0 ? '#fecaca' : '#bbf7d0'}`,
                borderRadius: 8,
                marginTop: 6
              }}
            >
              <div style={{ fontSize: 12, color: currentDue > 0 ? '#991b1b' : '#166534', fontWeight: 600 }}>
                {currentDue > 0 ? 'Current Balance Due to Supplier:' : 'All past bills fully settled:'}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 800, color: currentDue > 0 ? '#dc2626' : '#16a34a' }}>
                  {formatCurrency(currentDue)}
                </span>
                {currentDue > 0 && (
                  <Button
                    size="small"
                    type="link"
                    onClick={handleSetFullDue}
                    style={{ padding: '0 4px', fontSize: 11, fontWeight: 700, color: '#dc2626' }}
                  >
                    Pay Full Due
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Amount & Date */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 12, marginBottom: 14 }}>
          <Form.Item
            name="amount"
            label={fieldLabel('Payment Amount', true)}
            rules={[
              { required: true, message: 'Please enter amount' }
            ]}
            style={{ marginBottom: 0 }}
          >
            <InputNumber
              size="large"
              placeholder="0.00"
              min={1}
              step={100}
              precision={2}
              style={{ width: '100%', borderRadius: 8, fontWeight: 700, fontSize: 15 }}
              prefix={<span style={{ color: '#059669', fontWeight: 700, marginRight: 4 }}>Rs.</span>}
            />
          </Form.Item>

          <Form.Item
            name="paymentDate"
            label={fieldLabel('Payment Date', true)}
            rules={[{ required: true, message: 'Select date' }]}
            style={{ marginBottom: 0 }}
          >
            <DatePicker size="large" format="YYYY-MM-DD" style={{ width: '100%', borderRadius: 8 }} />
          </Form.Item>
        </div>

        {/* Payment Method & Reference */}
        <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '14px 16px', marginBottom: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
            <Form.Item
              name="paymentMethod"
              label={fieldLabel('Payment Method', true)}
              style={{ marginBottom: 0 }}
            >
              <Select
                size="large"
                onChange={(val) => {
                  setPaymentMethod(val)
                  if (val === 'CASH') form.setFieldsValue({ recordExpense: true })
                  else form.setFieldsValue({ recordExpense: false })
                }}
                options={[
                  { value: 'CASH', label: '💵 Cash' },
                  { value: 'BANK', label: '🏦 Bank Transfer' },
                  { value: 'CHEQUE', label: '📑 Cheque' },
                  { value: 'ONLINE', label: '💳 Online / Card' }
                ]}
              />
            </Form.Item>

            <Form.Item
              name="referenceNo"
              label={fieldLabel(paymentMethod === 'CHEQUE' ? 'Cheque No' : 'Slip / Ref No')}
              style={{ marginBottom: 0 }}
            >
              <Input
                size="large"
                placeholder={paymentMethod === 'CHEQUE' ? 'e.g. CHQ-88231' : 'e.g. SLIP-4491'}
                style={{ borderRadius: 8 }}
              />
            </Form.Item>
          </div>

          <Form.Item
            name="notes"
            label={fieldLabel('Notes / Remarks')}
            style={{ marginBottom: 0 }}
          >
            <Input
              size="large"
              placeholder="e.g. Settlement for Bill #INV-0042, or Advance payment"
              style={{ borderRadius: 8 }}
            />
          </Form.Item>
        </div>

        {/* Deduct from Cash Expense Checkbox */}
        <div style={{ padding: '4px 8px' }}>
          <Form.Item name="recordExpense" valuePropName="checked" style={{ marginBottom: 0 }}>
            <Checkbox>
              <span style={{ fontSize: 12.5, fontWeight: 600, color: '#334155' }}>
                Deduct from cash drawer expense ledger
              </span>
            </Checkbox>
          </Form.Item>
        </div>
      </Form>
    </Modal>
  )
}

export default RecordSupplierPaymentModal
