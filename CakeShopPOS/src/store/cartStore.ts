import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { Product } from '../types/product'
import { OrderItem, DiscountType, PaymentMethod } from '../types/order'
import { type ProductDiscountTier, parseDiscountTiers, computeTierUnitPrice, computeTierSubtotal } from '../lib/discountHelper'

export interface CartItem extends OrderItem {
  barcode?: string
  image_path?: string
  batch_id?: string
  /** Identifies this cart line; differs from product_id when the item is billed at an extra price */
  line_key?: string
  /** Name of the selected price (e.g. "Wholesale") when the item has multiple prices */
  price_label?: string
  unit: string
  current_stock?: number
  track_inventory?: boolean
  discount_type?: string
  discount_value?: number
  discount_min_qty?: number
  discount_label?: string
  discount_tiers?: ProductDiscountTier[]
  promo_label?: string
}

export const getLineKey = (item: Pick<CartItem, 'line_key' | 'product_id'>): string =>
  item.line_key || item.product_id

/** Maximum number of bills (customers) that can be open at the same time. */
export const MAX_OPEN_BILLS = 10

/** A bill kept aside while the cashier serves another customer. */
export interface BillSnapshot {
  id: string
  number: number
  items: CartItem[]
  discountType: DiscountType
  discountValue: number
  customerNote: string
  paymentMethod: PaymentMethod
  cashTendered: number
  createdAt: string
}

const newBillId = () => `bill_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`

const createEmptyBill = (number: number): BillSnapshot => ({
  id: newBillId(),
  number,
  items: [],
  discountType: 'fixed',
  discountValue: 0,
  customerNote: '',
  paymentMethod: 'CASH',
  cashTendered: 0,
  createdAt: new Date().toISOString()
})

/** Smallest bill number (1..MAX) not used by another open bill. */
const nextFreeBillNumber = (bills: BillSnapshot[]): number => {
  const used = new Set(bills.map((b) => b.number))
  for (let n = 1; n <= MAX_OPEN_BILLS; n++) if (!used.has(n)) return n
  return bills.length + 1
}

/** Pure totals calculation shared by the active cart getters and the bill tabs. */
export const calcBillTotals = (
  items: CartItem[],
  discountType: DiscountType,
  discountValue: number,
  taxRate = 0
): { subtotal: number; discount: number; tax: number; total: number; itemCount: number } => {
  const subtotal =
    Math.round(items.reduce((sum, item) => sum + ((item.subtotal || 0) + (item.discount || 0)), 0) * 100) / 100
  const itemDiscounts = items.reduce((sum, item) => sum + (item.discount || 0), 0)
  const netAfterItemDiscounts = Math.max(0, subtotal - itemDiscounts)
  let orderDiscount = 0
  if (discountType === 'percent') {
    const clampedPercent = Math.min(100, Math.max(0, Number(discountValue) || 0))
    orderDiscount = (netAfterItemDiscounts * clampedPercent) / 100
  } else {
    orderDiscount = Math.max(0, Number(discountValue) || 0)
  }
  const discount = Math.min(subtotal, Math.round((itemDiscounts + orderDiscount) * 100) / 100)
  const tax = taxRate > 0 ? (Math.max(0, subtotal - discount) * taxRate) / 100 : 0
  const total = Math.max(0, Math.round((subtotal - discount + tax) * 100) / 100)
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0)
  return { subtotal, discount, tax, total, itemCount }
}

/** Quantity of the same product already held by other cart lines (billed at other prices). */
const qtyInOtherLines = (items: CartItem[], productId: string, lineKey: string): number =>
  items
    .filter((i) => i.product_id === productId && getLineKey(i) !== lineKey)
    .reduce((sum, i) => sum + (Number(i.quantity) || 0), 0)

/** Quantity of a product reserved by the OTHER open bills (so two bills can't oversell stock). */
const qtyInOtherBills = (bills: BillSnapshot[], activeBillId: string, productId: string): number =>
  bills
    .filter((b) => b.id !== activeBillId)
    .reduce(
      (sum, b) =>
        sum +
        b.items.filter((i) => i.product_id === productId).reduce((s, i) => s + (Number(i.quantity) || 0), 0),
      0
    )

/** Stock already taken by other lines of this bill + every other open bill. */
const qtyReservedElsewhere = (
  state: { items: CartItem[]; bills: BillSnapshot[]; activeBillId: string },
  productId: string,
  lineKey: string
): number => qtyInOtherLines(state.items, productId, lineKey) + qtyInOtherBills(state.bills, state.activeBillId, productId)

export interface ComputedDiscountResult {
  discount: number
  promoLabel?: string
  effectiveUnitPrice?: number
  activeTier?: ProductDiscountTier
  nextTier?: ProductDiscountTier
}

export function computeItemDiscount(
  discountType: string | undefined,
  discountValue: number | undefined,
  discountMinQty: number | undefined,
  discountLabel: string | undefined,
  quantity: number,
  unitPrice: number,
  discountTiers?: ProductDiscountTier[] | string | null
): ComputedDiscountResult {
  const parsedTiers = parseDiscountTiers(discountTiers)
  const normType = String(discountType || 'NONE').toUpperCase()

  if (parsedTiers.length > 0 && (normType === 'QTY_TIERS' || normType === 'NONE')) {
    const activeTier = [...parsedTiers].reverse().find((t) => quantity >= t.minQty)
    const nextTier = parsedTiers.find((t) => t.minQty > quantity)

    if (!activeTier) {
      const firstTier = parsedTiers[0]
      const diff = Math.round((firstTier.minQty - quantity) * 1000) / 1000
      if (firstTier.type === 'TOTAL_PRICE') {
        return {
          discount: 0,
          promoLabel: `Add ${diff} more -> ${firstTier.minQty} for Rs. ${firstTier.value.toLocaleString()}`,
          nextTier: firstTier
        }
      }
      const targetPrice = computeTierUnitPrice(firstTier, unitPrice)
      return {
        discount: 0,
        promoLabel: `Add ${diff} more for Rs. ${targetPrice.toLocaleString()} each (${firstTier.minQty}+)`,
        nextTier: firstTier
      }
    }

    const grossTotal = Math.round(quantity * unitPrice * 100) / 100
    const tieredTotal = computeTierSubtotal(activeTier, quantity, unitPrice)
    const totalDiscount = Math.max(0, Math.round((grossTotal - tieredTotal) * 100) / 100)
    const effectiveUnit = computeTierUnitPrice(activeTier, unitPrice)
    const tierDesc =
      activeTier.type === 'TOTAL_PRICE'
        ? `${activeTier.minQty}+ -> Rs. ${effectiveUnit.toLocaleString()}/u (${activeTier.minQty} for Rs. ${activeTier.value.toLocaleString()})`
        : activeTier.type === 'FIXED_PRICE'
          ? `${activeTier.minQty}+ -> Rs. ${effectiveUnit.toLocaleString()}/u`
          : activeTier.type === 'PERCENT'
            ? `${activeTier.minQty}+ -> ${activeTier.value}% OFF`
            : `${activeTier.minQty}+ -> Rs. ${activeTier.value} OFF/u`

    return {
      discount: totalDiscount,
      promoLabel: tierDesc,
      effectiveUnitPrice: effectiveUnit,
      activeTier,
      nextTier
    }
  }

  if (!normType || normType === 'NONE' || !discountValue || discountValue <= 0) {
    return { discount: 0 }
  }

  const minQty = Math.max(1, discountMinQty || 1)
  const isQtyTier = normType === 'QTY_PERCENT' || normType === 'QTY_FLAT'

  if (isQtyTier && quantity < minQty) {
    const diff = Math.round((minQty - quantity) * 1000) / 1000
    return {
      discount: 0,
      promoLabel: `Add ${diff} ${normType === 'QTY_PERCENT' ? 'more for' : 'more to get'} promo discount`
    }
  }

  let totalDiscount = 0
  let label = discountLabel ? discountLabel.trim() : ''

  if (normType === 'PERCENT' || normType === 'QTY_PERCENT') {
    const pct = Math.min(100, Math.max(0, discountValue))
    totalDiscount = Math.round(quantity * unitPrice * (pct / 100) * 100) / 100
    if (!label) {
      label = isQtyTier ? `${pct}% OFF (Min ${minQty})` : `${pct}% OFF`
    }
  } else if (normType === 'FLAT' || normType === 'QTY_FLAT') {
    const perItem = Math.min(unitPrice, discountValue)
    totalDiscount = Math.round(quantity * perItem * 100) / 100
    if (!label) {
      label = isQtyTier ? `Rs. ${discountValue} OFF/item (Min ${minQty})` : `Rs. ${discountValue} OFF/item`
    }
  }

  return {
    discount: totalDiscount,
    promoLabel: label
  }
}

interface CartState {
  items: CartItem[]
  discountType: DiscountType
  discountValue: number // percentage (0-100) or fixed amount
  taxRate: number // percentage e.g. 0%
  customerNote: string
  paymentMethod: PaymentMethod
  cashTendered: number

  // Multi-bill (several customers at once). The ACTIVE bill lives in the fields above;
  // `bills` holds every open bill (the active one's entry is refreshed whenever we switch).
  bills: BillSnapshot[]
  activeBillId: string
  previousBillId: string | null
  newBill: () => BillSnapshot | null
  switchBill: (billId: string) => void
  closeBill: (billId: string) => void
  /** Called after a sale is saved: closes the paid bill and returns to the bill that was waiting. */
  completeActiveBill: () => BillSnapshot | null
  getOpenBills: () => BillSnapshot[]
  getActiveBillNumber: () => number
  getQtyInOtherBills: (productId: string) => number

  // Actions
  addItem: (product: Product, quantity?: number, replaceQty?: boolean, customSubtotal?: number) => void
  removeItem: (lineKey: string) => void
  updateQuantity: (lineKey: string, quantity: number) => void
  setItemQuantity: (lineKey: string, quantity: number) => void
  setItemDiscount: (lineKey: string, discountAmount: number) => void
  setOrderDiscount: (type: DiscountType, value: number) => void
  setCustomerNote: (note: string) => void
  setPaymentMethod: (method: PaymentMethod) => void
  setCashTendered: (amount: number) => void
  syncCartProductPrices: (products: Product[]) => void
  clearCart: () => void

  // Computed Selectors
  getSubtotal: () => number
  getDiscountAmount: () => number
  getTaxAmount: () => number
  getTotalAmount: () => number
  getChangeAmount: () => number
  getItemCount: () => number
}

const initialBill = createEmptyBill(1)

/** Copy the live (active) cart fields into a snapshot. */
const snapshotActive = (state: CartState): BillSnapshot => {
  const existing = state.bills.find((b) => b.id === state.activeBillId)
  return {
    id: state.activeBillId,
    number: existing?.number ?? 1,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    items: state.items,
    discountType: state.discountType,
    discountValue: state.discountValue,
    customerNote: state.customerNote,
    paymentMethod: state.paymentMethod,
    cashTendered: state.cashTendered
  }
}

/** Live fields to load when a bill becomes active. */
const loadBill = (bill: BillSnapshot) => ({
  activeBillId: bill.id,
  items: bill.items,
  discountType: bill.discountType,
  discountValue: bill.discountValue,
  customerNote: bill.customerNote,
  paymentMethod: bill.paymentMethod,
  cashTendered: bill.cashTendered
})

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
  items: [],
  discountType: 'fixed',
  discountValue: 0,
  taxRate: 0,
  customerNote: '',
  paymentMethod: 'CASH',
  cashTendered: 0,

  bills: [initialBill],
  activeBillId: initialBill.id,
  previousBillId: null,

  getOpenBills: () => {
    const state = get()
    const active = snapshotActive(state)
    return [...state.bills.map((b) => (b.id === active.id ? active : b))].sort((a, b) => a.number - b.number)
  },

  getActiveBillNumber: () => {
    const state = get()
    return state.bills.find((b) => b.id === state.activeBillId)?.number ?? 1
  },

  getQtyInOtherBills: (productId) => {
    const state = get()
    return qtyInOtherBills(state.bills, state.activeBillId, productId)
  },

  newBill: () => {
    const state = get()
    if (state.bills.length >= MAX_OPEN_BILLS) return null
    const active = snapshotActive(state)
    const fresh = createEmptyBill(nextFreeBillNumber(state.bills))
    set({
      bills: [...state.bills.map((b) => (b.id === active.id ? active : b)), fresh],
      previousBillId: active.id,
      ...loadBill(fresh)
    })
    return fresh
  },

  switchBill: (billId) => {
    const state = get()
    if (billId === state.activeBillId) return
    const target = state.bills.find((b) => b.id === billId)
    if (!target) return
    const active = snapshotActive(state)
    set({
      bills: state.bills.map((b) => (b.id === active.id ? active : b)),
      previousBillId: active.id,
      ...loadBill(target)
    })
  },

  closeBill: (billId) => {
    const state = get()
    if (billId !== state.activeBillId) {
      set({
        bills: state.bills.filter((b) => b.id !== billId),
        previousBillId: state.previousBillId === billId ? null : state.previousBillId
      })
      return
    }
    // Closing the active bill: go back to the bill served before, else the lowest-numbered open bill
    const remaining = state.bills.filter((b) => b.id !== billId)
    if (remaining.length === 0) {
      const fresh = createEmptyBill(1)
      set({ bills: [fresh], previousBillId: null, ...loadBill(fresh) })
      return
    }
    const next =
      remaining.find((b) => b.id === state.previousBillId) ||
      [...remaining].sort((a, b) => a.number - b.number)[0]
    set({ bills: remaining, previousBillId: null, ...loadBill(next) })
  },

  completeActiveBill: () => {
    const state = get()
    const hadOthers = state.bills.length > 1
    get().closeBill(state.activeBillId)
    if (!hadOthers) return null
    const after = get()
    return after.bills.find((b) => b.id === after.activeBillId) || null
  },

  addItem: (product, quantity = 1, replaceQty = false, customSubtotal?: number) => {
    let qty = Math.round(quantity * 1000) / 1000
    if (qty <= 0) return

    const lineKey: string = (product as any).cart_line_key || product.id
    const priceLabel: string | undefined = (product as any).price_option_label

    // If stock is tracked, enforce max available stock (shared across all price lines of this product)
    const maxForLine =
      product.track_inventory && product.current_stock !== undefined
        ? Math.max(0, Math.round((product.current_stock - qtyReservedElsewhere(get(), product.id, lineKey)) * 1000) / 1000)
        : undefined
    if (maxForLine !== undefined) {
      if (maxForLine <= 0) {
        return // out of stock, cannot add
      }
      if (qty > maxForLine) {
        qty = maxForLine
      }
    }

    set((state) => {
      const existingIndex = state.items.findIndex((i) => getLineKey(i) === lineKey)
      if (existingIndex > -1) {
        const updated = [...state.items]
        const existing = { ...updated[existingIndex] }
        updated[existingIndex] = existing
        let newQty = replaceQty ? qty : Math.round((existing.quantity + qty) * 1000) / 1000

        // If stock is tracked, clamp to max available stock
        if (maxForLine !== undefined && newQty > maxForLine) {
          newQty = maxForLine
        }

        const prodTiers = parseDiscountTiers(product.discount_tiers ?? (product as any).discountTiers)
        const discType = product.discount_type || (product as any).discountType || existing.discount_type
        const discVal = product.discount_value ?? (product as any).discountValue ?? existing.discount_value
        const discMin = product.discount_min_qty ?? (product as any).discountMinQty ?? existing.discount_min_qty
        const discLbl = product.discount_label ?? (product as any).discountLabel ?? existing.discount_label
        const effectiveTiers = prodTiers.length > 0 || (discType === 'QTY_TIERS') ? prodTiers : existing.discount_tiers

        const incomingBatchId = (product as any).selected_batch_id
        const shouldRefreshPrice =
          product.price > 0 &&
          (replaceQty || !existing.batch_id || !incomingBatchId || incomingBatchId === existing.batch_id)
        const effectiveUnitPrice = shouldRefreshPrice ? product.price : existing.unit_price
        const disc = computeItemDiscount(
          discType,
          discVal,
          discMin,
          discLbl,
          newQty,
          effectiveUnitPrice,
          effectiveTiers
        )

        const calculatedSubtotal = customSubtotal !== undefined
          ? Math.max(0, Math.round(customSubtotal * 100) / 100)
          : Math.max(0, Math.round((newQty * effectiveUnitPrice - disc.discount) * 100) / 100)

        existing.quantity = newQty
        existing.unit_price = effectiveUnitPrice
        if (replaceQty && product.cost_price !== undefined) {
          existing.cost_price = product.cost_price
        }
        if ((product as any).selected_batch_id !== undefined) {
          existing.batch_id = (product as any).selected_batch_id
        }
        existing.line_key = lineKey
        if (priceLabel !== undefined) {
          existing.price_label = priceLabel
        }
        existing.discount_type = discType
        existing.discount_value = discVal
        existing.discount_min_qty = discMin
        existing.discount_label = discLbl
        existing.discount_tiers = effectiveTiers
        existing.discount = disc.discount
        existing.promo_label = disc.promoLabel
        existing.subtotal = calculatedSubtotal
        existing.current_stock = product.current_stock
        existing.track_inventory = Boolean(product.track_inventory)
        if (!existing.image_path && (product.image_path || (product as any).imagePath)) {
          existing.image_path = product.image_path || (product as any).imagePath
        }
        return { items: updated }
      } else {
        const discType = product.discount_type || (product as any).discountType || 'NONE'
        const discVal = Number(product.discount_value ?? (product as any).discountValue ?? 0)
        const discMin = Number(product.discount_min_qty ?? (product as any).discountMinQty ?? 1)
        const discLbl = String(product.discount_label || (product as any).discountLabel || '')
        const discTiers = parseDiscountTiers(product.discount_tiers ?? (product as any).discountTiers)

        const disc = computeItemDiscount(discType, discVal, discMin, discLbl, qty, product.price, discTiers)

        const calculatedSubtotal = customSubtotal !== undefined
          ? Math.max(0, Math.round(customSubtotal * 100) / 100)
          : Math.max(0, Math.round((qty * product.price - disc.discount) * 100) / 100)

        const newItem: CartItem = {
          shop_id: product.shop_id || 'default',
          product_id: product.id,
          product_name: product.name,
          unit_price: product.price,
          cost_price: product.cost_price,
          batch_id: (product as any).selected_batch_id,
          line_key: lineKey,
          price_label: priceLabel,
          quantity: qty,
          discount: disc.discount,
          promo_label: disc.promoLabel,
          subtotal: calculatedSubtotal,
          barcode: product.barcode,
          image_path: product.image_path || (product as any).imagePath,
          unit: product.unit || 'pcs',
          current_stock: product.current_stock,
          track_inventory: Boolean(product.track_inventory),
          discount_type: discType,
          discount_value: discVal,
          discount_min_qty: discMin,
          discount_label: discLbl,
          discount_tiers: discTiers
        }
        return { items: [...state.items, newItem] }
      }
    })
  },

  removeItem: (lineKey) => {
    set((state) => ({
      items: state.items.filter((i) => getLineKey(i) !== lineKey)
    }))
  },

  setItemQuantity: (lineKey, quantity) => {
    let qty = Math.round(quantity * 1000) / 1000
    if (qty <= 0) {
      get().removeItem(lineKey)
      return
    }
    set((state) => ({
      items: state.items.map((item) => {
        if (getLineKey(item) === lineKey) {
          if (item.track_inventory && item.current_stock !== undefined) {
            const maxForLine = Math.max(0, item.current_stock - qtyReservedElsewhere(state, item.product_id, lineKey))
            if (qty > maxForLine) qty = maxForLine
          }
          const disc = computeItemDiscount(
            item.discount_type,
            item.discount_value,
            item.discount_min_qty,
            item.discount_label,
            qty,
            item.unit_price,
            item.discount_tiers
          )
          return {
            ...item,
            quantity: qty,
            discount: disc.discount,
            promo_label: disc.promoLabel,
            subtotal: Math.max(0, Math.round((qty * item.unit_price - disc.discount) * 100) / 100)
          }
        }
        return item
      })
    }))
  },

  updateQuantity: (lineKey, quantity) => {
    let qty = Math.round(quantity * 1000) / 1000
    if (qty <= 0) {
      get().removeItem(lineKey)
      return
    }
    set((state) => ({
      items: state.items.map((item) => {
        if (getLineKey(item) === lineKey) {
          if (item.track_inventory && item.current_stock !== undefined) {
            const maxForLine = Math.max(0, item.current_stock - qtyReservedElsewhere(state, item.product_id, lineKey))
            if (qty > maxForLine) qty = maxForLine
          }
          const disc = computeItemDiscount(
            item.discount_type,
            item.discount_value,
            item.discount_min_qty,
            item.discount_label,
            qty,
            item.unit_price,
            item.discount_tiers
          )
          return {
            ...item,
            quantity: qty,
            discount: disc.discount,
            promo_label: disc.promoLabel,
            subtotal: Math.max(0, Math.round((qty * item.unit_price - disc.discount) * 100) / 100)
          }
        }
        return item
      })
    }))
  },

  setItemDiscount: (lineKey, discountAmount) => {
    set((state) => ({
      items: state.items.map((item) =>
        getLineKey(item) === lineKey
          ? {
              ...item,
              discount: Math.max(0, discountAmount),
              subtotal: Math.max(0, item.quantity * item.unit_price - discountAmount)
            }
          : item
      )
    }))
  },

  setOrderDiscount: (type, value) => {
    set({ discountType: type, discountValue: Math.max(0, value) })
  },

  setCustomerNote: (note) => set({ customerNote: note }),
  setPaymentMethod: (method) => set({ paymentMethod: method }),
  setCashTendered: (amount) => set({ cashTendered: amount }),

  syncCartProductPrices: (products) => {
    if (!products || products.length === 0) return
    const prodMap = new Map(products.map((p) => [p.id, p]))
    set((state) => {
      if (state.items.length === 0) return state
      let changed = false
      const nextItems = state.items.map((item) => {
        const latest = prodMap.get(item.product_id)
        if (!latest || !(latest.price > 0)) return item
        const batches = (latest.stock_batches || []).filter((b) => Number(b.remaining_qty) > 0.0001)
        const distinctPrices = new Set(batches.map((b) => Number(b.selling_price) || 0).filter((p) => p > 0))
        // If item uses a specific batch from a multi-price split, keep that batch's price if still active
        let nextUnitPrice = latest.price
        if (getLineKey(item) !== item.product_id) {
          // Billed at a separately chosen price (extra price / fixed option) — keep the cashier's choice
          nextUnitPrice = item.unit_price
        } else if (distinctPrices.size > 1 && item.batch_id) {
          const matchedBatch = batches.find((b) => b.id === item.batch_id)
          if (matchedBatch && Number(matchedBatch.selling_price) > 0) {
            nextUnitPrice = Number(matchedBatch.selling_price)
          }
        }
        const discType = latest.discount_type || (latest as any).discountType || 'NONE'
        const discVal = Number(latest.discount_value ?? (latest as any).discountValue ?? 0)
        const discMin = Number(latest.discount_min_qty ?? (latest as any).discountMinQty ?? 1)
        const discLbl = String(latest.discount_label || (latest as any).discountLabel || '')
        const discTiers = parseDiscountTiers(latest.discount_tiers ?? (latest as any).discountTiers)

        const disc = computeItemDiscount(discType, discVal, discMin, discLbl, item.quantity, nextUnitPrice, discTiers)
        const nextSubtotal = Math.max(0, Math.round((item.quantity * nextUnitPrice - disc.discount) * 100) / 100)

        if (
          Math.abs(item.unit_price - nextUnitPrice) > 0.001 ||
          Math.abs((item.discount || 0) - disc.discount) > 0.001 ||
          item.product_name !== latest.name
        ) {
          changed = true
          return {
            ...item,
            product_name: latest.name,
            unit_price: nextUnitPrice,
            cost_price: getLineKey(item) !== item.product_id ? item.cost_price : (latest.cost_price ?? item.cost_price),
            discount_type: discType,
            discount_value: discVal,
            discount_min_qty: discMin,
            discount_label: discLbl,
            discount_tiers: discTiers,
            discount: disc.discount,
            promo_label: disc.promoLabel,
            subtotal: nextSubtotal,
            current_stock: latest.current_stock,
            track_inventory: Boolean(latest.track_inventory)
          }
        }
        return item
      })
      return changed ? { items: nextItems } : state
    })
  },

  clearCart: () =>
    set({
      items: [],
      discountType: 'fixed',
      discountValue: 0,
      customerNote: '',
      cashTendered: 0
    }),

  getSubtotal: () => {
    const { items, discountType, discountValue, taxRate } = get()
    return calcBillTotals(items, discountType, discountValue, taxRate).subtotal
  },

  getDiscountAmount: () => {
    const { items, discountType, discountValue, taxRate } = get()
    return calcBillTotals(items, discountType, discountValue, taxRate).discount
  },

  getTaxAmount: () => {
    const { items, discountType, discountValue, taxRate } = get()
    return calcBillTotals(items, discountType, discountValue, taxRate).tax
  },

  getTotalAmount: () => {
    const { items, discountType, discountValue, taxRate } = get()
    return calcBillTotals(items, discountType, discountValue, taxRate).total
  },

  getChangeAmount: () => {
    const { cashTendered } = get()
    const total = get().getTotalAmount()
    return Math.max(0, cashTendered - total)
  },

  getItemCount: () => {
    return get().items.reduce((sum, item) => sum + item.quantity, 0)
  }
    }),
    {
      // Open bills survive an app restart / power cut
      name: 'nexzt-pos-open-bills',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        items: state.items,
        discountType: state.discountType,
        discountValue: state.discountValue,
        customerNote: state.customerNote,
        paymentMethod: state.paymentMethod,
        cashTendered: state.cashTendered,
        bills: state.bills,
        activeBillId: state.activeBillId,
        previousBillId: state.previousBillId
      }),
      // Repair anything inconsistent in saved data so the POS always starts with a valid bill
      merge: (persisted, current) => {
        const merged = { ...current, ...(persisted as Partial<CartState>) } as CartState
        if (!Array.isArray(merged.bills) || merged.bills.length === 0) {
          const fresh = createEmptyBill(1)
          fresh.items = Array.isArray(merged.items) ? merged.items : []
          merged.bills = [fresh]
          merged.activeBillId = fresh.id
        }
        if (!merged.bills.some((b) => b.id === merged.activeBillId)) {
          const first = [...merged.bills].sort((a, b) => a.number - b.number)[0]
          Object.assign(merged, loadBill(first))
        }
        if (!Array.isArray(merged.items)) merged.items = []
        merged.bills = merged.bills.slice(0, MAX_OPEN_BILLS)
        return merged
      }
    }
  )
)
