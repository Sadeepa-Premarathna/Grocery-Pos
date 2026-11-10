import React, { useState, useEffect } from 'react'
import { Modal, Form, Input, InputNumber, Select, DatePicker, Checkbox, message, Button } from 'antd'
import { Banknote, User, CheckCircle2 } from 'lucide-react'
import { customersApi, CustomerDto } from '../../api/customersApi'
import { formatCurrency } from '../../lib/formatters'
import { useAppStore } from '../../store/appStore'
import dayjs from 'dayjs'

interface CollectCustomerPaymentModalProps {
  open: boolean
  onClose: () => void
  onSuccess: () => void
  customers?: CustomerDto[]
  preselectedCustomerId?: string
  customerBalances?: Record<string, { totalCredit: number; totalPaid: number; balanceDue: number }>
  zIndex?: number
}

export const CollectCustomerPaymentModal: React.FC<CollectCustomerPaymentModalProps> = ({
  open,
  onClose,
  onSuccess,
  customers = [],
  preselectedCustomerId,
  customerBalances = {},
  zIndex = 1000
}) => {
  const [form] = Form.useForm()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | undefined>(preselectedCustomerId)
  const [paymentMethod, setPaymentMethod] = useState<string>('CASH')
  const [internalCustomers, setInternalCustomers] = useState<CustomerDto[]>([])

  const currentUser = useAppStore((s) => s.currentUser)
  const currentShop = useAppStore((s) => s.currentShop)

  // Fetch customers if not provided or empty
  useEffect(() => {
    if (open && (!customers || customers.length === 0)) {
      customersApi.getAll(currentShop?.id).then((res) => {
        setInternalCustomers(res || [])
      }).catch(() => {})
    }
  }, [open, customers, currentShop?.id])

  const activeCustomers = (customers && customers.length > 0) ? customers : internalCustomers

  useEffect(() => {
    if (open) {
      const safeCustomers = activeCustomers || []
      const custId = preselectedCustomerId || (safeCustomers.length > 0 ? safeCustomers[0].id : undefined)
      setSelectedCustomerId(custId)
      form.setFieldsValue({
        customerId: custId,
        paymentDate: dayjs(),
        paymentMethod: 'CASH',
        amount: undefined,
        referenceNo: '',
        notes: '',
        recordCashDrawer: true
      })
      setPaymentMethod('CASH')
    }
  }, [open, preselectedCustomerId, activeCustomers, form])

  const selectedBalanceInfo = selectedCustomerId ? customerBalances[selectedCustomerId] : undefined
  const currentDue = selectedBalanceInfo ? Math.max(0, selectedBalanceInfo.balanceDue) : 0

  const handleCustomerChange = (val: string) => {
    setSelectedCustomerId(val)
    form.setFieldsValue({ customerId: val })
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

    const cust = (activeCustomers || []).find((c) => c.id === values.customerId)
    if (!cust) {
      message.error('Please select a customer')
      return
    }

    setIsSubmitting(true)
    try {
      const pDate = values.paymentDate ? values.paymentDate.format('YYYY-MM-DD') : dayjs().format('YYYY-MM-DD')
      const shopId = currentShop?.id || 'b0000000-0000-0000-0000-000000000001'
      const staffName = currentUser?.name || 'Cashier'

      await customersApi.recordPayment({
        customerId: cust.id,
        customerName: cust.name,
        amount: Number(values.amount),
        paymentMethod: values.paymentMethod || 'CASH',
        paymentDate: pDate,
        referenceNo: values.referenceNo?.trim() || undefined,
        notes: values.notes?.trim() || undefined,
        receivedBy: staffName,
        shopId: shopId,
        recordCashDrawer: values.recordCashDrawer === true
      })

      message.success(`✓ Collected ${formatCurrency(values.amount)} from "${cust.name}" successfully!`)
      form.resetFields()
      onSuccess()
      onClose()
    } catch (err: any) {
      console.error('Failed to record customer payment:', err)
      message.error(err.message || 'Failed to record customer payment')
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
      width={520}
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
              Collect Credit Payment
            </div>
            <div style={{ fontSize: 12, color: '#64748b', fontWeight: 500, marginTop: 1 }}>
              Record debt settlements and customer credit repayments
            </div>
          </div>
        </div>
      }
      okText="Confirm & Save Settlement"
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
          recordCashDrawer: true
        }}
        style={{ paddingTop: 10 }}
      >
        {/* Customer Selector */}
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '14px 16px', marginBottom: 14 }}>
          <Form.Item
            name="customerId"
            label={fieldLabel('Select Customer', true)}
            rules={[{ required: true, message: 'Please select a customer' }]}
            style={{ marginBottom: 8 }}
          >
            <Select
              size="large"
              placeholder="Search or select credit customer..."
              showSearch
              filterOption={(input, option) =>
                (option?.label as unknown as string || '').toLowerCase().includes(input.toLowerCase())
              }
              onChange={handleCustomerChange}
              options={(activeCustomers || []).map((c) => {
                const bal = customerBalances[c.id]?.balanceDue || 0
                return {
                  value: c.id,
                  label: `${c.name} ${c.phone ? `(${c.phone})` : ''} · (Due: ${formatCurrency(bal)})`
                }
              })}
              style={{ width: '100%' }}
            />
          </Form.Item>

          {/* Current Due Balance Banner */}
          {selectedCustomerId && (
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
                {currentDue > 0 ? 'Current Balance Due:' : 'All credit fully settled:'}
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
            rules={[{ required: true, message: 'Please enter amount' }]}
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
                onChange={(val) => setPaymentMethod(val)}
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
              label={fieldLabel('Receipt / Ref No')}
              style={{ marginBottom: 0 }}
            >
              <Input
                size="large"
                placeholder="e.g. REC-1029 / Slip"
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
              placeholder="e.g. Partial settlement, or Full settlement"
              style={{ borderRadius: 8 }}
            />
          </Form.Item>
        </div>
      </Form>
    </Modal>
  )
}

export default CollectCustomerPaymentModal
