import { create } from 'zustand'
import { Product } from '../types/product'
import { OrderItem, DiscountType, PaymentMethod } from '../types/order'

export interface CartItem extends OrderItem {
  barcode?: string
  image_path?: string
  unit: string
  current_stock?: number
  track_inventory?: boolean
  discount_type?: string
  discount_value?: number
  discount_min_qty?: number
  discount_label?: string
  promo_label?: string
}

export function computeItemDiscount(
  discountType: string | undefined,
  discountValue: number | undefined,
  discountMinQty: number | undefined,
  discountLabel: string | undefined,
  quantity: number,
  unitPrice: number
): { discount: number; promoLabel?: string } {
  if (!discountType || discountType === 'NONE' || !discountValue || discountValue <= 0) {
    return { discount: 0 }
  }

  const minQty = Math.max(1, discountMinQty || 1)
  const isQtyTier = discountType === 'QTY_PERCENT' || discountType === 'QTY_FLAT'

  if (isQtyTier && quantity < minQty) {
    const diff = Math.round((minQty - quantity) * 1000) / 1000
    return {
      discount: 0,
      promoLabel: `Add ${diff} ${discountType === 'QTY_PERCENT' ? 'more for' : 'more to get'} promo discount`
    }
  }

  let totalDiscount = 0
  let label = discountLabel ? discountLabel.trim() : ''

  if (discountType === 'PERCENT' || discountType === 'QTY_PERCENT') {
    const pct = Math.min(100, Math.max(0, discountValue))
    totalDiscount = Math.round(quantity * unitPrice * (pct / 100) * 100) / 100
    if (!label) {
      label = isQtyTier ? `${pct}% OFF (Min ${minQty})` : `${pct}% OFF`
    }
  } else if (discountType === 'FLAT' || discountType === 'QTY_FLAT') {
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

  // Actions
  addItem: (product: Product, quantity?: number, replaceQty?: boolean, customSubtotal?: number) => void
  removeItem: (productId: string) => void
  updateQuantity: (productId: string, quantity: number) => void
  setItemQuantity: (productId: string, quantity: number) => void
  setItemDiscount: (productId: string, discountAmount: number) => void
  setOrderDiscount: (type: DiscountType, value: number) => void
  setCustomerNote: (note: string) => void
  setPaymentMethod: (method: PaymentMethod) => void
  setCashTendered: (amount: number) => void
  clearCart: () => void

  // Computed Selectors
  getSubtotal: () => number
  getDiscountAmount: () => number
  getTaxAmount: () => number
  getTotalAmount: () => number
  getChangeAmount: () => number
  getItemCount: () => number
}

export const useCartStore = create<CartState>((set, get) => ({
  items: [],
  discountType: 'fixed',
  discountValue: 0,
  taxRate: 0,
  customerNote: '',
  paymentMethod: 'CASH',
  cashTendered: 0,

  addItem: (product, quantity = 1, replaceQty = false, customSubtotal?: number) => {
    let qty = Math.round(quantity * 1000) / 1000
    if (qty <= 0) return

    // If stock is tracked, enforce max available stock
    if (product.track_inventory && product.current_stock !== undefined) {
      if (product.current_stock <= 0) {
        return // out of stock, cannot add
      }
      if (qty > product.current_stock) {
        qty = product.current_stock
      }
    }

    set((state) => {
      const existingIndex = state.items.findIndex((i) => i.product_id === product.id)
      if (existingIndex > -1) {
        const updated = [...state.items]
        const existing = updated[existingIndex]
        let newQty = replaceQty ? qty : Math.round((existing.quantity + qty) * 1000) / 1000

        // If stock is tracked, clamp to max available stock
        if (product.track_inventory && product.current_stock !== undefined) {
          if (newQty > product.current_stock) {
            newQty = product.current_stock
          }
        }

        const disc = computeItemDiscount(
          existing.discount_type,
          existing.discount_value,
          existing.discount_min_qty,
          existing.discount_label,
          newQty,
          existing.unit_price
        )

        const calculatedSubtotal = customSubtotal !== undefined
          ? Math.max(0, Math.round(customSubtotal * 100) / 100)
          : Math.max(0, Math.round((newQty * existing.unit_price - disc.discount) * 100) / 100)

        existing.quantity = newQty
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

        const disc = computeItemDiscount(discType, discVal, discMin, discLbl, qty, product.price)

        const calculatedSubtotal = customSubtotal !== undefined
          ? Math.max(0, Math.round(customSubtotal * 100) / 100)
          : Math.max(0, Math.round((qty * product.price - disc.discount) * 100) / 100)

        const newItem: CartItem = {
          shop_id: product.shop_id || 'default',
          product_id: product.id,
          product_name: product.name,
          unit_price: product.price,
          cost_price: product.cost_price,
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
          discount_label: discLbl
        }
        return { items: [...state.items, newItem] }
      }
    })
  },

  removeItem: (productId) => {
    set((state) => ({
      items: state.items.filter((i) => i.product_id !== productId)
    }))
  },

  setItemQuantity: (productId, quantity) => {
    let qty = Math.round(quantity * 1000) / 1000
    if (qty <= 0) {
      get().removeItem(productId)
      return
    }
    set((state) => ({
      items: state.items.map((item) => {
        if (item.product_id === productId) {
          if (item.track_inventory && item.current_stock !== undefined && qty > item.current_stock) {
            qty = item.current_stock
          }
          const disc = computeItemDiscount(
            item.discount_type,
            item.discount_value,
            item.discount_min_qty,
            item.discount_label,
            qty,
            item.unit_price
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

  updateQuantity: (productId, quantity) => {
    let qty = Math.round(quantity * 1000) / 1000
    if (qty <= 0) {
      get().removeItem(productId)
      return
    }
    set((state) => ({
      items: state.items.map((item) => {
        if (item.product_id === productId) {
          if (item.track_inventory && item.current_stock !== undefined && qty > item.current_stock) {
            qty = item.current_stock
          }
          const disc = computeItemDiscount(
            item.discount_type,
            item.discount_value,
            item.discount_min_qty,
            item.discount_label,
            qty,
            item.unit_price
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

  setItemDiscount: (productId, discountAmount) => {
    set((state) => ({
      items: state.items.map((item) =>
        item.product_id === productId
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

  clearCart: () =>
    set({
      items: [],
      discountType: 'fixed',
      discountValue: 0,
      customerNote: '',
      cashTendered: 0
    }),

  getSubtotal: () => {
    return Math.round(
      get().items.reduce((sum, item) => sum + (item.quantity * item.unit_price), 0) * 100
    ) / 100
  },

  getDiscountAmount: () => {
    const { discountType, discountValue, items } = get()
    const itemDiscounts = items.reduce((sum, item) => sum + (item.discount || 0), 0)
    const grossSubtotal = get().getSubtotal()

    let orderDiscount = 0
    if (discountType === 'percent') {
      orderDiscount = (grossSubtotal * discountValue) / 100
    } else {
      orderDiscount = discountValue
    }

    return Math.round((itemDiscounts + orderDiscount) * 100) / 100
  },

  getTaxAmount: () => {
    const { taxRate } = get()
    if (taxRate <= 0) return 0
    const taxableAmount = Math.max(0, get().getSubtotal() - get().getDiscountAmount())
    return (taxableAmount * taxRate) / 100
  },

  getTotalAmount: () => {
    const subtotal = get().getSubtotal()
    const discount = get().getDiscountAmount()
    const tax = get().getTaxAmount()
    return Math.max(0, Math.round((subtotal - discount + tax) * 100) / 100)
  },

  getChangeAmount: () => {
    const { cashTendered } = get()
    const total = get().getTotalAmount()
    return Math.max(0, cashTendered - total)
  },

  getItemCount: () => {
    return get().items.reduce((sum, item) => sum + item.quantity, 0)
  }
}))
