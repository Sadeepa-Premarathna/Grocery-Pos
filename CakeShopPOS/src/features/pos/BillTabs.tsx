import React from 'react'
import { Modal, Tooltip } from 'antd'
import { Plus, X, ReceiptText } from 'lucide-react'
import { useCartStore, calcBillTotals, MAX_OPEN_BILLS, BillSnapshot } from '../../store/cartStore'
import { formatCurrency } from '../../lib/formatters'

/**
 * Bill tabs: lets the cashier keep up to 10 customers' bills open at once and
 * jump between them (e.g. serve a 1-2 item customer while a big bill is being entered).
 */
export const BillTabs: React.FC = () => {
  // Subscribe to everything that changes the tabs' labels/totals
  const bills = useCartStore((s) => s.bills)
  const activeBillId = useCartStore((s) => s.activeBillId)
  const items = useCartStore((s) => s.items)
  const discountType = useCartStore((s) => s.discountType)
  const discountValue = useCartStore((s) => s.discountValue)
  const newBill = useCartStore((s) => s.newBill)
  const switchBill = useCartStore((s) => s.switchBill)
  const closeBill = useCartStore((s) => s.closeBill)

  const openBills: BillSnapshot[] = [...bills]
    .map((b) => (b.id === activeBillId ? { ...b, items, discountType, discountValue } : b))
    .sort((a, b) => a.number - b.number)

  const canAddBill = bills.length < MAX_OPEN_BILLS

  const handleClose = (bill: BillSnapshot) => {
    if (bill.items.length === 0) {
      closeBill(bill.id)
      return
    }
    const { total } = calcBillTotals(bill.items, bill.discountType, bill.discountValue)
    Modal.confirm({
      title: `Remove Bill ${bill.number}?`,
      content: `This bill has ${bill.items.length} item line(s) worth ${formatCurrency(total)}. It will be discarded and NOT saved as a sale.`,
      okText: 'Yes, remove bill',
      okButtonProps: { danger: true },
      cancelText: 'Keep bill',
      onOk: () => closeBill(bill.id)
    })
  }

  return (
    <div className="bill-tabs-bar">
      <div className="bill-tabs-label">
        <ReceiptText size={15} />
        <span>Open Bills</span>
        <span className="bill-tabs-count">
          {bills.length}/{MAX_OPEN_BILLS}
        </span>
      </div>

      <div className="bill-tabs-scroll">
        {openBills.map((bill, index) => {
          const isActive = bill.id === activeBillId
          const { total } = calcBillTotals(bill.items, bill.discountType, bill.discountValue)
          const lineCount = bill.items.length
          const shortcut = index < 9 ? `Ctrl+${index + 1}` : index === 9 ? 'Ctrl+0' : ''
          return (
            <Tooltip key={bill.id} title={`Bill ${bill.number}${shortcut ? ` · ${shortcut}` : ''}`} mouseEnterDelay={0.5}>
              <div
                role="tab"
                aria-selected={isActive}
                tabIndex={0}
                className={`bill-tab${isActive ? ' active' : ''}${lineCount === 0 ? ' empty' : ''}`}
                onClick={() => switchBill(bill.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    switchBill(bill.id)
                  }
                }}
              >
                <span className="bill-tab-number">{bill.number}</span>
                <span className="bill-tab-info">
                  <span className="bill-tab-title">Bill {bill.number}</span>
                  <span className="bill-tab-meta">
                    {lineCount === 0 ? 'Empty' : `${lineCount} item${lineCount === 1 ? '' : 's'} · ${formatCurrency(total)}`}
                  </span>
                </span>
                {(bills.length > 1 || lineCount > 0) && (
                  <button
                    type="button"
                    className="bill-tab-close"
                    title="Remove this bill"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleClose(bill)
                    }}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            </Tooltip>
          )
        })}
      </div>

      <Tooltip title={canAddBill ? 'Start a new bill for another customer (F8)' : `Maximum ${MAX_OPEN_BILLS} bills open`}>
        <button
          type="button"
          className="bill-tab-new"
          disabled={!canAddBill}
          onClick={() => newBill()}
        >
          <Plus size={15} />
          <span>New Bill</span>
          <kbd>F8</kbd>
        </button>
      </Tooltip>
    </div>
  )
}

export default BillTabs
