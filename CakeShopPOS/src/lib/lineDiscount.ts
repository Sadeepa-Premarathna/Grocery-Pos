/**
 * Works out how a bill line was discounted so the receipt can show
 * the original price (struck through) next to the discounted price.
 *
 * Only a real item discount (the line's `discount` field) counts. A typed/rounded
 * custom total for weighed items is the agreed price, not a discount, and is shown normally.
 * Original line total = net subtotal + discount, which is exactly what the bill's Subtotal adds up.
 */
export interface LineDiscountInfo {
  hasDiscount: boolean
  grossTotal: number
  discountAmount: number
  discountedUnitPrice: number
}

const round2 = (n: number) => Math.round(n * 100) / 100

export const getLineDiscountInfo = (
  quantity: number | string,
  unitPrice: number | string,
  subtotal: number | string,
  discount?: number | string | null
): LineDiscountInfo => {
  const qty = Number(quantity) || 0
  const price = Number(unitPrice) || 0
  const net = Number(subtotal) || 0
  const itemDiscount = round2(Number(discount) || 0)
  const hasDiscount = qty > 0 && price > 0 && itemDiscount > 0.009
  return {
    hasDiscount,
    grossTotal: hasDiscount ? round2(net + itemDiscount) : round2(net),
    discountAmount: hasDiscount ? itemDiscount : 0,
    discountedUnitPrice: hasDiscount ? round2(net / qty) : price
  }
}

/**
 * Splits the bill's total discount into the part given on individual items
 * and the part given on the whole bill.
 */
export const splitBillDiscount = (
  items: Array<{ quantity?: any; numericQuantity?: any; unit_price?: any; unitPrice?: any; subtotal?: any; discount?: any }>,
  totalDiscount: number | string
): { itemDiscounts: number; billDiscount: number } => {
  const total = Number(totalDiscount) || 0
  const itemDiscounts = round2(
    items.reduce((sum, i) => {
      const qty = i.numericQuantity ?? (parseFloat(String(i.quantity)) || 0)
      const d = getLineDiscountInfo(qty, i.unit_price ?? i.unitPrice, i.subtotal, i.discount)
      return sum + d.discountAmount
    }, 0)
  )
  const cappedItem = Math.min(itemDiscounts, total)
  const billDiscount = round2(Math.max(0, total - cappedItem))
  // If the stored total discount doesn't cover the lines (older bills), show everything as one bill discount
  return itemDiscounts > total + 0.01 ? { itemDiscounts: 0, billDiscount: total } : { itemDiscounts: cappedItem, billDiscount }
}
