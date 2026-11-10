import React, { useState, useEffect } from 'react'
import { Modal, Form, Input, InputNumber, message } from 'antd'
import { User, Phone, MapPin, CreditCard } from 'lucide-react'
import { customersApi, CustomerDto } from '../../api/customersApi'
import { useAppStore } from '../../store/appStore'

interface AddCustomerModalProps {
  open: boolean
  onClose: () => void
  onSuccess: (customer: CustomerDto) => void
  customer?: CustomerDto | null
  zIndex?: number
}

export const AddCustomerModal: React.FC<AddCustomerModalProps> = ({
  open,
  onClose,
  onSuccess,
  customer,
  zIndex = 1000
}) => {
  const [form] = Form.useForm()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const currentShop = useAppStore((s) => s.currentShop)

  useEffect(() => {
    if (open) {
      if (customer) {
        form.setFieldsValue({
          name: customer.name,
          phone: customer.phone || '',
          address: customer.address || '',
          email: customer.email || '',
          creditLimit: customer.creditLimit || undefined,
          notes: customer.notes || ''
        })
      } else {
        form.resetFields()
      }
    }
  }, [open, customer, form])

  const fieldLabel = (text: string, required?: boolean) => (
    <span style={{ fontWeight: 600, fontSize: 13, color: '#334155' }}>
      {text}
      {required && <span style={{ color: '#ef4444', marginLeft: 2 }}>*</span>}
    </span>
  )

  const handleSubmit = async (values: any) => {
    setIsSubmitting(true)
    try {
      const shopId = currentShop?.id || 'b0000000-0000-0000-0000-000000000001'
      if (customer && customer.id) {
        const updated = await customersApi.update(customer.id, {
          name: values.name.trim(),
          phone: values.phone?.trim() || undefined,
          address: values.address?.trim() || undefined,
          email: values.email?.trim() || undefined,
          creditLimit: values.creditLimit ? Number(values.creditLimit) : 0,
          notes: values.notes?.trim() || undefined,
          shopId
        })
        message.success(`Customer "${updated.name}" updated successfully!`)
        form.resetFields()
        onSuccess(updated)
        onClose()
      } else {
        const created = await customersApi.create({
          name: values.name.trim(),
          phone: values.phone?.trim() || undefined,
          address: values.address?.trim() || undefined,
          email: values.email?.trim() || undefined,
          creditLimit: values.creditLimit ? Number(values.creditLimit) : 0,
          notes: values.notes?.trim() || undefined,
          shopId
        })
        message.success(`Customer "${created.name}" registered successfully!`)
        form.resetFields()
        onSuccess(created)
        onClose()
      }
    } catch (err: any) {
      console.error('Failed to save customer:', err)
      message.error(err.message || 'Failed to save customer')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      maskClosable={false}
      onOk={() => form.submit()}
      confirmLoading={isSubmitting}
      zIndex={zIndex}
      width={500}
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
            <User size={20} />
          </div>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: '#0f172a' }}>
              {customer ? 'Edit Credit Customer' : 'Register Credit Customer'}
            </div>
            <div style={{ fontSize: 12, color: '#64748b', fontWeight: 500, marginTop: 1 }}>
              Save customer details for credit purchases and debt ledger
            </div>
          </div>
        </div>
      }
      okText={customer ? 'Update Customer' : 'Register Customer'}
      okButtonProps={{
        style: {
          background: '#16a34a',
          borderColor: '#16a34a',
          fontWeight: 700,
          borderRadius: 8,
          height: 38,
          padding: '0 20px'
        }
      }}
      cancelButtonProps={{
        style: {
          borderRadius: 8,
          height: 38,
          fontWeight: 600
        }
      }}
    >
      <Form form={form} layout="vertical" onFinish={handleSubmit} style={{ paddingTop: 10 }}>
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '16px 18px', marginBottom: 12 }}>
          <Form.Item
            name="name"
            label={fieldLabel('Customer Name', true)}
            rules={[
              { required: true, message: 'Please enter customer name' },
              { whitespace: true, message: 'Name cannot be empty' }
            ]}
            style={{ marginBottom: 12 }}
          >
            <Input
              size="large"
              placeholder="e.g. Sunil Shantha, Kamal Perera"
              prefix={<User size={15} color="#94a3b8" style={{ marginRight: 4 }} />}
              style={{ borderRadius: 8 }}
            />
          </Form.Item>

          <Form.Item
            name="phone"
            label={fieldLabel('Phone Number')}
            style={{ marginBottom: 0 }}
          >
            <Input
              size="large"
              placeholder="e.g. 077-1234567"
              prefix={<Phone size={15} color="#94a3b8" style={{ marginRight: 4 }} />}
              style={{ borderRadius: 8 }}
            />
          </Form.Item>
        </div>

        <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '14px 18px' }}>
          <Form.Item
            name="address"
            label={fieldLabel('Address / Location')}
            style={{ marginBottom: 12 }}
          >
            <Input
              size="large"
              placeholder="e.g. Katugastota, Gohagoda Road"
              prefix={<MapPin size={15} color="#94a3b8" style={{ marginRight: 4 }} />}
              style={{ borderRadius: 8 }}
            />
          </Form.Item>

          <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 12 }}>
            <Form.Item
              name="notes"
              label={fieldLabel('Notes / Remarks')}
              style={{ marginBottom: 0 }}
            >
              <Input
                size="large"
                placeholder="e.g. Regular wholesale / grocery customer"
                style={{ borderRadius: 8 }}
              />
            </Form.Item>

            <Form.Item
              name="creditLimit"
              label={fieldLabel('Credit Limit (Rs.)')}
              style={{ marginBottom: 0 }}
            >
              <InputNumber
                size="large"
                placeholder="Optional"
                min={0}
                step={500}
                style={{ width: '100%', borderRadius: 8 }}
              />
            </Form.Item>
          </div>
        </div>
      </Form>
    </Modal>
  )
}

export default AddCustomerModal
