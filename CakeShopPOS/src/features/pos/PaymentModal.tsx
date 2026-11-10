import React, { useState, useEffect, useRef } from 'react'
import { X, Banknote, CreditCard, Building2, CheckCircle2, UserCheck, UserPlus, User, AlertCircle } from 'lucide-react'
import { useCartStore } from '../../store/cartStore'
import { useAppStore } from '../../store/appStore'
import { formatCurrency, generateOrderNumber } from '../../lib/formatters'
import { PaymentMethod } from '../../types/order'
import { ordersApi, CreateSaleRequest } from '../../api/ordersApi'
import { customersApi, CustomerDto } from '../../api/customersApi'
import { AddCustomerModal } from '../credit/AddCustomerModal'
import { v4 as uuidv4 } from 'uuid'
import { message, Select, Button, Tag, InputNumber } from 'antd'

interface PaymentModalProps {
  isOpen: boolean
  onClose: () => void
  onOrderCompleted: (orderData: any) => void
}

export const PaymentModal: React.FC<PaymentModalProps> = ({ isOpen, onClose, onOrderCompleted }) => {
  const currentShop = useAppStore((s) => s.currentShop)
  const currentTerminalId = useAppStore((s) => s.currentTerminalId)
  const currentUser = useAppStore((s) => s.currentUser)

  const items = useCartStore((s) => s.items)
  const getSubtotal = useCartStore((s) => s.getSubtotal)
  const getDiscountAmount = useCartStore((s) => s.getDiscountAmount)
  const getTotalAmount = useCartStore((s) => s.getTotalAmount)
  const discountType = useCartStore((s) => s.discountType)
  const clearCart = useCartStore((s) => s.clearCart)

  const totalAmount = getTotalAmount()
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH')
  const [cashTendered, setCashTendered] = useState<string>(String(Math.ceil(totalAmount)))
  const [referenceNo, setReferenceNo] = useState('')
  const [isProcessing, setIsProcessing] = useState(false)

  // Credit Customers State
  const [customers, setCustomers] = useState<CustomerDto[]>([])
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | undefined>(undefined)
  const [isAddCustomerModalOpen, setIsAddCustomerModalOpen] = useState(false)
  const [customerDueBalances, setCustomerDueBalances] = useState<Record<string, number>>({})
  const [partialCashPaid, setPartialCashPaid] = useState<number>(0)

  const cashInputRef = useRef<HTMLInputElement>(null)

  const numCashTendered = parseFloat(cashTendered) || 0
  const changeDue = Math.max(0, numCashTendered - totalAmount)

  // Validation
  let isValid = false
  if (paymentMethod === 'CASH') {
    isValid = numCashTendered >= totalAmount
  } else if (paymentMethod === 'CREDIT') {
    isValid = !!selectedCustomerId && partialCashPaid >= 0 && partialCashPaid < totalAmount
  } else {
    isValid = true
  }

  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId)
  const currentCustomerDue = selectedCustomerId ? (customerDueBalances[selectedCustomerId] || 0) : 0
  const creditAmount = Math.max(0, totalAmount - (Number(partialCashPaid) || 0))
  const projectedCustomerDue = currentCustomerDue + creditAmount

  const quickPresets = [
    Math.ceil(totalAmount),
    Math.ceil(totalAmount / 500) * 500,
    Math.ceil(totalAmount / 1000) * 1000,
    5000
  ].filter((v, i, a) => a.indexOf(v) === i && v >= totalAmount).slice(0, 4)

  // Fetch customers and their balances when modal opens
  useEffect(() => {
    if (isOpen) {
      setCashTendered(String(Math.ceil(totalAmount)))
      setPaymentMethod('CASH')
      setReferenceNo('')
      setSelectedCustomerId(undefined)
      setPartialCashPaid(0)

      customersApi.getAll(currentShop?.id).then(async (list) => {
        setCustomers(list || [])
        // Fetch ledger balances
        try {
          const [payments, creditOrders] = await Promise.all([
            customersApi.getPayments({ shopId: currentShop?.id }),
            customersApi.getCreditOrders({ shopId: currentShop?.id })
          ])
          const balanceMap: Record<string, number> = {}
          creditOrders.forEach((o) => {
            if (o.customerId) {
              balanceMap[o.customerId] = (balanceMap[o.customerId] || 0) + (o.creditAmount || o.totalAmount)
            }
          })
          payments.forEach((p) => {
            if (p.customerId) {
              balanceMap[p.customerId] = Math.max(0, (balanceMap[p.customerId] || 0) - p.amount)
            }
          })
          setCustomerDueBalances(balanceMap)
        } catch (_) {}
      }).catch(() => {})

      setTimeout(() => {
        cashInputRef.current?.focus()
        cashInputRef.current?.select()
      }, 60)
    }
  }, [isOpen, totalAmount, currentShop?.id])

  // Keyboard Shortcuts (Enter / F10 to complete, Esc to cancel, F1/F2/F3/F4 for methods)
  useEffect(() => {
    if (!isOpen) return

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'Enter' || e.key === 'F10' || (e.ctrlKey && e.key === 'Enter') || (e.altKey && (e.key === 's' || e.key === 'S'))) {
        e.preventDefault()
        if (isValid && !isProcessing) {
          handleComplete()
        } else if (!isValid) {
          if (paymentMethod === 'CREDIT' && !selectedCustomerId) {
            message.warning('Please select a credit customer')
          } else {
            message.warning(`Please enter at least ${formatCurrency(totalAmount)} for Cash payment`)
            cashInputRef.current?.focus()
            cashInputRef.current?.select()
          }
        }
      } else if (e.key === 'F1' || (e.altKey && e.key === '1')) {
        e.preventDefault()
        setPaymentMethod('CASH')
        cashInputRef.current?.focus()
        cashInputRef.current?.select()
      } else if (e.key === 'F2' || (e.altKey && e.key === '2')) {
        e.preventDefault()
        setPaymentMethod('CARD')
      } else if (e.key === 'F3' || (e.altKey && e.key === '3')) {
        e.preventDefault()
        setPaymentMethod('TRANSFER')
      } else if (e.key === 'F4' || (e.altKey && e.key === '4')) {
        e.preventDefault()
        setPaymentMethod('CREDIT')
      } else if ((e.key === 'F5' || (e.altKey && e.key === '5')) && quickPresets[0] && paymentMethod === 'CASH') {
        e.preventDefault()
        setCashTendered(String(quickPresets[0]))
      } else if ((e.key === 'F6' || (e.altKey && e.key === '6')) && quickPresets[1] && paymentMethod === 'CASH') {
        e.preventDefault()
        setCashTendered(String(quickPresets[1]))
      } else if ((e.key === 'F7' || (e.altKey && e.key === '7')) && quickPresets[2] && paymentMethod === 'CASH') {
        e.preventDefault()
        setCashTendered(String(quickPresets[2]))
      } else if ((e.key === 'F8' || (e.altKey && e.key === '8')) && quickPresets[3] && paymentMethod === 'CASH') {
        e.preventDefault()
        setCashTendered(String(quickPresets[3]))
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, isValid, isProcessing, numCashTendered, totalAmount, paymentMethod, quickPresets, selectedCustomerId])

  const handleComplete = async () => {
    if (!currentShop || !isValid) return

    // Stock validation
    const stockErrors = items.filter(
      (item) => item.track_inventory && item.current_stock !== undefined && item.quantity > item.current_stock
    )
    if (stockErrors.length > 0) {
      const errorMsg = stockErrors
        .map((i) => `"${i.product_name}" store only has ${i.current_stock} ${i.unit || 'pcs'} available!`)
        .join(', ')
      message.error(`Cannot place order: ${errorMsg}`)
      return
    }

    setIsProcessing(true)

    const orderId = uuidv4()
    const idempotencyKey = uuidv4()
    const orderNoFallback = generateOrderNumber(
      currentShop.branch_code,
      currentTerminalId,
      Math.floor(Math.random() * 900) + 100
    )

    // Build Payments Array
    const paymentsList: any[] = []
    if (paymentMethod === 'CREDIT') {
      if (partialCashPaid > 0) {
        paymentsList.push({
          method: 'CASH',
          amount: partialCashPaid,
          cash_given: partialCashPaid,
          change_given: 0,
          reference_no: 'Part Cash'
        })
      }
      paymentsList.push({
        method: 'CREDIT',
        amount: creditAmount,
        reference_no: selectedCustomer?.name || 'Credit Sale'
      })
    } else {
      paymentsList.push({
        method: paymentMethod,
        amount: totalAmount,
        cash_given: paymentMethod === 'CASH' ? numCashTendered : undefined,
        change_given: paymentMethod === 'CASH' ? changeDue : undefined,
        reference_no: referenceNo || undefined
      })
    }

    const orderPayload = {
      id: orderId,
      shop_id: currentShop.id,
      order_no: orderNoFallback,
      cashier_id: currentUser?.id,
      cashier_name: currentUser?.name || 'Cashier 1',
      customer_id: paymentMethod === 'CREDIT' ? selectedCustomer?.id : undefined,
      customer_name: paymentMethod === 'CREDIT' ? selectedCustomer?.name : undefined,
      customer_phone: paymentMethod === 'CREDIT' ? selectedCustomer?.phone : undefined,
      is_credit: paymentMethod === 'CREDIT' ? 1 : 0,
      credit_amount: paymentMethod === 'CREDIT' ? creditAmount : 0,
      subtotal: getSubtotal(),
      discount_type: discountType,
      discount_amount: getDiscountAmount(),
      tax_amount: 0,
      total_amount: totalAmount,
      status: 'completed',
      created_at: new Date().toISOString(),
      local_id: orderId,
      items: items.map((i) => ({
        product_id: i.product_id,
        product_name: i.product_name,
        unit_price: i.unit_price,
        cost_price: i.cost_price,
        quantity: i.quantity,
        discount: i.discount,
        subtotal: i.subtotal
      })),
      payments: paymentsList
    }

    try {
      if (window.electronAPI?.dbQuery) {
        try {
          const nextOrderNo = await window.electronAPI.dbQuery('db:get-next-order-no', {
            shopId: currentShop.id,
            branchCode: currentShop.branch_code,
            terminalId: currentTerminalId || 'T1'
          })
          if (nextOrderNo) {
            orderPayload.order_no = nextOrderNo
          }

          const res = await window.electronAPI.dbQuery('db:create-order', orderPayload)
          if (res && res.orderNo) {
            orderPayload.order_no = res.orderNo
          }
          window.electronAPI.triggerSync?.()
        } catch (dbErr) {
          console.warn('Local electron db save error:', dbErr)
        }
      } else {
        const saleRequest: CreateSaleRequest = {
          idempotencyKey,
          localId: orderId,
          cashierId: currentUser?.id,
          terminalId: currentTerminalId || 'T1',
          items: items.map((i) => ({
            productId: i.product_id,
            quantity: i.quantity,
            discount: i.discount || 0
          })),
          discountType: discountType || undefined,
          discountAmount: getDiscountAmount(),
          taxAmount: 0,
          paymentMethod: paymentMethod === 'CREDIT' ? 'CREDIT' : paymentMethod,
          cashGiven: paymentMethod === 'CASH' ? numCashTendered : undefined,
          cardReferenceNo: referenceNo || undefined
        }
        await ordersApi.createSale(saleRequest, idempotencyKey)
      }
    } catch (err: any) {
      console.warn('Backend sale sync notice (saved locally):', err?.message)
    } finally {
      clearCart()
      onOrderCompleted(orderPayload)
      onClose()
      setIsProcessing(false)
    }
  }

  if (!isOpen) return null

  return (
    <div
      className="modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose()
        }
      }}
    >
      <div
        className="modal-box"
        style={{ maxWidth: 540 }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="modal-header">
          <div className="modal-title">
            <CheckCircle2 size={18} style={{ color: 'var(--primary)' }} />
            Payment & Checkout
          </div>
          <button className="modal-close" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="modal-body">
          {/* Total Banner */}
          <div className="total-banner">
            <div className="total-banner-label">Total Amount Due</div>
            <div className="total-banner-amount">{formatCurrency(totalAmount)}</div>
          </div>

          {/* Payment Methods */}
          <div>
            <div className="field-label" style={{ marginBottom: 8 }}>Select Payment Method</div>
            <div className="payment-methods" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
              {[
                { id: 'CASH', label: 'Cash (F1)', icon: <Banknote size={19} /> },
                { id: 'CARD', label: 'Card (F2)', icon: <CreditCard size={19} /> },
                { id: 'TRANSFER', label: 'Transfer (F3)', icon: <Building2 size={19} /> },
                { id: 'CREDIT', label: 'Credit (F4)', icon: <UserCheck size={19} /> }
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`payment-method-btn ${paymentMethod === m.id ? 'selected' : ''}`}
                  style={paymentMethod === m.id && m.id === 'CREDIT' ? { background: '#fef2f2', borderColor: '#ef4444', color: '#dc2626' } : {}}
                  onClick={() => {
                    setPaymentMethod(m.id as PaymentMethod)
                    if (m.id === 'CASH') {
                      setCashTendered(String(Math.ceil(totalAmount)))
                      cashInputRef.current?.focus()
                    }
                  }}
                >
                  <div className="payment-method-icon" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{m.icon}</div>
                  <div className="payment-method-label">{m.label}</div>
                </button>
              ))}
            </div>
          </div>

          {/* ───── Credit Customer Selector & Profile ───── */}
          {paymentMethod === 'CREDIT' && (
            <div
              style={{
                background: '#fff',
                border: '1.5px solid #fecaca',
                borderRadius: 14,
                padding: '16px',
                marginTop: 6
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: '#991b1b' }}>
                  Select Credit Customer *
                </span>
                <Button
                  size="small"
                  type="primary"
                  icon={<UserPlus size={13} />}
                  onClick={() => setIsAddCustomerModalOpen(true)}
                  style={{
                    background: '#16a34a',
                    borderColor: '#16a34a',
                    borderRadius: 6,
                    fontSize: 11.5,
                    fontWeight: 700
                  }}
                >
                  + New Customer
                </Button>
              </div>

              {/* Customer Dropdown */}
              <Select
                size="large"
                placeholder="Search customer by name or phone..."
                showSearch
                value={selectedCustomerId}
                onChange={(val) => setSelectedCustomerId(val)}
                filterOption={(input, option) =>
                  (option?.label as unknown as string || '').toLowerCase().includes(input.toLowerCase())
                }
                options={(customers || []).map((c) => {
                  const due = customerDueBalances[c.id] || 0
                  return {
                    value: c.id,
                    label: `${c.name} ${c.phone ? `(${c.phone})` : ''} · (Due: ${formatCurrency(due)})`
                  }
                })}
                style={{ width: '100%', marginBottom: 12 }}
              />

              {/* Customer Profile Card */}
              {selectedCustomer && (
                <div
                  style={{
                    background: '#fef2f2',
                    border: '1px solid #fca5a5',
                    borderRadius: 10,
                    padding: '12px 14px',
                    marginBottom: 12
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                    <div style={{ fontWeight: 800, fontSize: 14, color: '#991b1b' }}>
                      {selectedCustomer.name}
                    </div>
                    {selectedCustomer.phone && (
                      <span style={{ fontSize: 12, color: '#7f1d1d', fontWeight: 600 }}>
                        📞 {selectedCustomer.phone}
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, textAlign: 'center', marginTop: 8 }}>
                    <div style={{ background: '#ffffff', borderRadius: 8, padding: '6px 8px', border: '1px solid #fecaca' }}>
                      <div style={{ fontSize: 10.5, color: '#64748b', fontWeight: 600 }}>Previous Due</div>
                      <div style={{ fontSize: 13, fontWeight: 800, color: currentCustomerDue > 0 ? '#dc2626' : '#16a34a' }}>
                        {formatCurrency(currentCustomerDue)}
                      </div>
                    </div>
                    <div style={{ background: '#ffffff', borderRadius: 8, padding: '6px 8px', border: '1px solid #fecaca' }}>
                      <div style={{ fontSize: 10.5, color: '#64748b', fontWeight: 600 }}>This Bill Due</div>
                      <div style={{ fontSize: 13, fontWeight: 800, color: '#dc2626' }}>
                        {formatCurrency(creditAmount)}
                      </div>
                    </div>
                    <div style={{ background: '#fee2e2', borderRadius: 8, padding: '6px 8px', border: '1px solid #f87171' }}>
                      <div style={{ fontSize: 10.5, color: '#991b1b', fontWeight: 700 }}>New Total Due</div>
                      <div style={{ fontSize: 14, fontWeight: 900, color: '#b91c1c' }}>
                        {formatCurrency(projectedCustomerDue)}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Partial Payment Option */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 8 }}>
                <div>
                  <div style={{ fontSize: 11.5, fontWeight: 600, color: '#475569', marginBottom: 4 }}>
                    Cash Paid Now:
                  </div>
                  <InputNumber
                    size="middle"
                    min={0}
                    max={totalAmount - 1}
                    value={partialCashPaid}
                    onChange={(val) => setPartialCashPaid(Number(val) || 0)}
                    placeholder="0.00"
                    style={{ width: '100%', borderRadius: 8 }}
                    prefix={<span style={{ color: '#059669', fontWeight: 700, marginRight: 4 }}>Rs.</span>}
                  />
                </div>
                <div>
                  <div style={{ fontSize: 11.5, fontWeight: 600, color: '#dc2626', marginBottom: 4 }}>
                    Balance on Credit:
                  </div>
                  <div
                    style={{
                      height: 32,
                      display: 'flex',
                      alignItems: 'center',
                      padding: '0 12px',
                      background: '#fff1f2',
                      border: '1px solid #fecdd3',
                      borderRadius: 8,
                      fontWeight: 800,
                      color: '#be123c',
                      fontSize: 13.5
                    }}
                  >
                    {formatCurrency(creditAmount)}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Cash Calculator */}
          {paymentMethod === 'CASH' && (
            <div className="cash-section">
              <div>
                <div className="field-label">Cash Tendered (Rs.)</div>
                <input
                  ref={cashInputRef}
                  type="number"
                  className="cash-input"
                  value={cashTendered}
                  onChange={(e) => setCashTendered(e.target.value)}
                />
              </div>

              <div className="quick-cash">
                {quickPresets.map((p, idx) => (
                  <button
                    key={p}
                    type="button"
                    className="quick-cash-btn"
                    onClick={() => setCashTendered(String(p))}
                    title={`Shortcut: F${idx + 5}`}
                  >
                    Rs. {p.toLocaleString()} <span style={{ opacity: 0.5, fontSize: 10 }}>[F{idx + 5}]</span>
                  </button>
                ))}
              </div>

              <div className="change-row">
                <span className="change-label">Change Due:</span>
                <span className={`change-amount ${numCashTendered < totalAmount ? 'short' : 'ok'}`}>
                  {numCashTendered < totalAmount
                    ? `Short: ${formatCurrency(totalAmount - numCashTendered)}`
                    : formatCurrency(changeDue)}
                </span>
              </div>
            </div>
          )}

          {/* Ref No. for Card/Transfer */}
          {(paymentMethod === 'CARD' || paymentMethod === 'TRANSFER') && (
            <div>
              <div className="field-label">Reference / Auth Code (Optional)</div>
              <input
                type="text"
                className="form-input"
                value={referenceNo}
                onChange={(e) => setReferenceNo(e.target.value)}
                placeholder="e.g. Card Auth Code or Slip #"
                style={{ marginTop: 6 }}
              />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="modal-footer">
          <button
            className="pay-btn"
            disabled={!isValid || isProcessing}
            onClick={handleComplete}
            style={paymentMethod === 'CREDIT' ? { background: '#dc2626', borderColor: '#dc2626' } : {}}
          >
            <CheckCircle2 size={18} />
            {isProcessing ? 'Processing...' : paymentMethod === 'CREDIT' ? 'Confirm Credit Sale (F10)' : 'Complete & Print Receipt (F10)'}
          </button>
        </div>
      </div>

      {/* Quick Add Customer Sub-Modal */}
      <AddCustomerModal
        open={isAddCustomerModalOpen}
        onClose={() => setIsAddCustomerModalOpen(false)}
        onSuccess={(newCust) => {
          setCustomers((prev) => [newCust, ...prev])
          setSelectedCustomerId(newCust.id)
          message.success(`✓ "${newCust.name}" selected for this credit sale!`)
        }}
        zIndex={1300}
      />
    </div>
  )
}
