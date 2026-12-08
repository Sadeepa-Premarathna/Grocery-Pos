import React, { useState, useEffect, useRef, useMemo } from 'react'
import {
  Modal,
  Select,
  Input,
  InputNumber,
  DatePicker,
  Checkbox,
  message,
  Tag
} from 'antd'
import {
  Plus,
  Trash2,
  Scan,
  CheckCircle2,
  Package,
  PlusCircle,
  FileSpreadsheet,
  Percent
} from 'lucide-react'
import dayjs from 'dayjs'
import { formatCurrency, formatStockQty } from '../../lib/formatters'
import { inventoryApi } from '../../api/inventoryApi'
import { productsApi } from '../../api/productsApi'
import { expensesApi } from '../../api/expensesApi'
import { suppliersApi, SupplierDto } from '../../api/suppliersApi'
import { categoriesApi } from '../../api/categoriesApi'
import { useAppStore } from '../../store/appStore'
import { Product, Category, normalizeProduct, normalizeCategory } from '../../types/product'
import { useBarcodeScanner, playScanBeep } from '../../hooks/useBarcodeScanner'
import { sanitizeBarcode, findProductByBarcode } from '../../lib/barcodeHelper'
import { AddSupplierModal } from './AddSupplierModal'
import { ItemDiscountModal } from './ItemDiscountModal'
import { type ProductDiscountTier, parseDiscountTiers, tiersEqual, formatDiscountSummaryText } from '../../lib/discountHelper'
import { type ProductPriceVariant, parsePriceVariants } from '../../lib/priceVariantsHelper'
import { MultiPriceEditor } from '../../components/MultiPriceEditor'

export interface GRNItem {
  id: string // temporary unique row id
  productId: string
  productName: string
  barcode?: string
  categoryName?: string
  unit: string
  currentStock: number
  receivedQty: number
  costPrice: number
  sellingPrice: number
  originalCostPrice: number
  originalSellingPrice: number
  isWeight: boolean
  discountType: 'NONE' | 'PERCENT' | 'FLAT' | 'QTY_PERCENT' | 'QTY_FLAT' | 'QTY_TIERS'
  discountValue: number
  discountMinQty: number
  discountLabel: string
  discountTiers?: ProductDiscountTier[]
  originalDiscountType?: string
  originalDiscountValue?: number
  originalDiscountMinQty?: number
  originalDiscountLabel?: string
  originalDiscountTiers?: ProductDiscountTier[]
  priceVariants?: ProductPriceVariant[]
  originalPriceVariants?: ProductPriceVariant[]
}

interface SupplierGRNModalProps {
  open: boolean
  onClose: () => void
  suppliers?: SupplierDto[]
  products?: Product[]
  categories?: Category[]
  currentShop?: any
  currentUser?: any
  onSuccess: () => Promise<void> | void
  onSupplierAdded?: () => void
}

export const SupplierGRNModal: React.FC<SupplierGRNModalProps> = ({
  open,
  onClose,
  suppliers = [],
  products = [],
  categories = [],
  currentShop,
  currentUser,
  onSuccess,
  onSupplierAdded
}) => {
  const appShop = useAppStore((s) => s.currentShop)
  const appUser = useAppStore((s) => s.currentUser)
  const effectiveShop = currentShop || appShop
  const effectiveUser = currentUser || appUser

  const [internalProducts, setInternalProducts] = useState<Product[]>([])
  const [internalCategories, setInternalCategories] = useState<Category[]>([])
  const [internalSuppliers, setInternalSuppliers] = useState<SupplierDto[]>([])

  useEffect(() => {
    if (open) {
      const shopId = effectiveShop?.id || ''
      if (!products || products.length === 0) {
        productsApi
          .getAll(true, shopId)
          .then((res) => setInternalProducts((res || []).map((p) => normalizeProduct(p, shopId))))
          .catch(() => {})
      }
      if (!categories || categories.length === 0) {
        categoriesApi
          .getAll(shopId)
          .then((res) => setInternalCategories((res || []).map((c) => normalizeCategory(c, shopId))))
          .catch(() => {})
      }
      if (!suppliers || suppliers.length === 0) {
        suppliersApi.getAll().then((res) => setInternalSuppliers(res || [])).catch(() => {})
      }
    }
  }, [open, products, categories, suppliers, effectiveShop?.id])

  const activeProducts = (products && products.length > 0) ? products : internalProducts
  const activeCategories = (categories && categories.length > 0) ? categories : internalCategories
  const activeSuppliers = (suppliers && suppliers.length > 0) ? suppliers : internalSuppliers

  // ── Header / Bill Info State ───────────────────────────────────────────────
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | undefined>(undefined)
  const [invoiceNo, setInvoiceNo] = useState<string>('')
  const [invoiceDate, setInvoiceDate] = useState<dayjs.Dayjs>(dayjs())
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'CREDIT' | 'BANK'>('CASH')
  const [recordExpense, setRecordExpense] = useState<boolean>(true)

  // ── Items List State ───────────────────────────────────────────────────────
  const [billItems, setBillItems] = useState<GRNItem[]>([])
  const [searchSelectVal, setSearchSelectVal] = useState<string | undefined>(undefined)
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false)
  const [selectedDiscountItem, setSelectedDiscountItem] = useState<GRNItem | null>(null)
  const [selectedMultiPriceItem, setSelectedMultiPriceItem] = useState<GRNItem | null>(null)
  const [modalExtraPrices, setModalExtraPrices] = useState<ProductPriceVariant[]>([])

  // ── Modals / Sub-flows ─────────────────────────────────────────────────────
  const [isAddSupplierOpen, setIsAddSupplierOpen] = useState<boolean>(false)
  const [isQuickNewItemOpen, setIsQuickNewItemOpen] = useState<boolean>(false)
  const [newItemName, setNewItemName] = useState<string>('')
  const [newItemBarcode, setNewItemBarcode] = useState<string>('')
  const [newItemCategoryId, setNewItemCategoryId] = useState<string | undefined>(undefined)
  const [newItemUnit, setNewItemUnit] = useState<string>('pcs')
  const [newItemCostPrice, setNewItemCostPrice] = useState<number>(0)
  const [newItemSellingPrice, setNewItemSellingPrice] = useState<number>(0)
  const [newItemPriceVariants, setNewItemPriceVariants] = useState<ProductPriceVariant[]>([])
  const [newItemQty, setNewItemQty] = useState<number>(10)
  const [isCreatingNewProduct, setIsCreatingNewProduct] = useState<boolean>(false)

  const searchInputRef = useRef<any>(null)

  // Reset modal state whenever opened
  useEffect(() => {
    if (open) {
      setInvoiceNo('')
      setInvoiceDate(dayjs())
      setPaymentMethod('CASH')
      setRecordExpense(true)
      setBillItems([])
      setSearchSelectVal(undefined)
      if (activeSuppliers.length > 0 && !selectedSupplierId) {
        setSelectedSupplierId(activeSuppliers[0].id)
      }
    }
  }, [open, activeSuppliers])

  // Track selected supplier object
  const selectedSupplier = useMemo(() => {
    return activeSuppliers.find((s) => s.id === selectedSupplierId)
  }, [activeSuppliers, selectedSupplierId])

  // ── Helper to add a product to the bill ─────────────────────────────────────
  const addItemToBill = (product: Product, defaultQty: number = 1) => {
    setBillItems((prev) => {
      const existingIdx = prev.findIndex((item) => item.productId === product.id)
      if (existingIdx >= 0) {
        // Increment quantity if already added
        const updated = [...prev]
        const currentItem = updated[existingIdx]
        const nextQty = currentItem.receivedQty + defaultQty
        updated[existingIdx] = {
          ...currentItem,
          receivedQty: nextQty
        }
        return updated
      }

      // Add as new row
      const costP = Number(product.cost_price || (product as any).costPrice || 0)
      const sellP = Number(product.price || 0)
      const isWeight = product.unit?.toLowerCase() === 'kg' || product.unit?.toLowerCase() === 'g'
      const discType = ((product.discount_type || (product as any).discountType || 'NONE') as any)
      const discVal = Number(product.discount_value ?? (product as any).discountValue ?? 0)
      const discMin = Number(product.discount_min_qty ?? (product as any).discountMinQty ?? 1)
      const discLbl = String(product.discount_label || (product as any).discountLabel || '')
      const discTiers = parseDiscountTiers(product.discount_tiers ?? (product as any).discountTiers)
      const pVariants = parsePriceVariants(product.price_variants ?? (product as any).priceVariants)

      const newItem: GRNItem = {
        id: 'grn-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        productId: product.id,
        productName: product.name,
        barcode: product.barcode || product.item_code,
        categoryName: product.category_name,
        unit: product.unit || 'pcs',
        currentStock: Number(product.current_stock ?? 0),
        receivedQty: defaultQty,
        costPrice: costP,
        sellingPrice: sellP,
        originalCostPrice: costP,
        originalSellingPrice: sellP,
        isWeight,
        discountType: discType,
        discountValue: discVal,
        discountMinQty: discMin,
        discountLabel: discLbl,
        discountTiers: discTiers,
        originalDiscountType: discType,
        originalDiscountValue: discVal,
        originalDiscountMinQty: discMin,
        originalDiscountLabel: discLbl,
        originalDiscountTiers: discTiers,
        priceVariants: pVariants,
        originalPriceVariants: pVariants
      }
      return [newItem, ...prev]
    })
  }

  // ── Helper to auto-fill Quick New Item fields from existing barcode ─────────
  const autoFillQuickNewItemFromBarcode = (rawBarcode: string) => {
    const cleanCode = sanitizeBarcode(rawBarcode)
    if (!cleanCode) return
    setNewItemBarcode(cleanCode)

    const matched = findProductByBarcode(activeProducts || [], cleanCode)

    if (matched) {
      setNewItemName(matched.name)
      setNewItemCategoryId(matched.category_id || activeCategories[0]?.id)
      setNewItemUnit(matched.unit || 'pcs')
      setNewItemCostPrice(Number(matched.cost_price || (matched as any).costPrice || 0))
      setNewItemSellingPrice(Number(matched.price || 0))
      setNewItemPriceVariants(parsePriceVariants(matched.price_variants ?? (matched as any).priceVariants))
      message.success(`✓ Existing product "${matched.name}" details auto-filled!`)
    } else {
      setNewItemName((prev) =>
        prev.endsWith(cleanCode) ? prev.slice(0, prev.length - cleanCode.length).trim() : prev
      )
    }
  }

  // ── Barcode Scanning Handler ───────────────────────────────────────────────
  useBarcodeScanner(
    async (scannedCode) => {
      if (!open) return

      const cleanCode = sanitizeBarcode(scannedCode)
      if (!cleanCode) return

      if (isQuickNewItemOpen) {
        playScanBeep('success')
        autoFillQuickNewItemFromBarcode(cleanCode)
        return
      }

      let matched = findProductByBarcode(activeProducts || [], cleanCode)
      const grnShopId = effectiveShop?.id
      if (!matched && grnShopId) {
        try {
          const dbMatch = await productsApi.getByBarcode(cleanCode, grnShopId)
          if (dbMatch && dbMatch.id) {
            matched = normalizeProduct(dbMatch, grnShopId)
          }
        } catch {}
      }

      if (matched) {
        playScanBeep('success')
        addItemToBill(matched, 1)
        message.success(`✓ "${matched.name}" added to bill!`)
      } else {
        // Unknown barcode scanned - prompt to quick-register product!
        playScanBeep('error')
        setNewItemBarcode(cleanCode)
        setNewItemName('')
        setNewItemCategoryId(activeCategories[0]?.id)
        setNewItemUnit('pcs')
        setNewItemCostPrice(0)
        setNewItemSellingPrice(0)
        setNewItemPriceVariants([])
        setNewItemQty(10)
        setIsQuickNewItemOpen(true)
        message.info(`Barcode "${cleanCode}" not in catalog. Register new item.`)
      }
    },
    { captureInInputs: isQuickNewItemOpen, minLength: 3 }
  )

  // ── Update row field ───────────────────────────────────────────────────────
  const handleUpdateItem = (id: string, field: keyof GRNItem, val: any) => {
    setBillItems((prev) =>
      prev.map((item) => {
        if (item.id === id) {
          return { ...item, [field]: val }
        }
        return item
      })
    )
  }

  // ── Remove row ─────────────────────────────────────────────────────────────
  const handleRemoveItem = (id: string) => {
    setBillItems((prev) => prev.filter((item) => item.id !== id))
  }

  // ── Calculation Totals ─────────────────────────────────────────────────────
  const totals = useMemo(() => {
    let totalCost = 0
    let totalRetail = 0
    let totalUnits = 0

    for (const item of billItems) {
      const qty = Number(item.receivedQty) || 0
      const cost = Number(item.costPrice) || 0
      const sell = Number(item.sellingPrice) || 0

      totalCost += qty * cost
      totalRetail += qty * sell
      totalUnits += qty
    }

    const estimatedProfit = totalRetail - totalCost
    const marginPct = totalRetail > 0 ? Math.round((estimatedProfit / totalRetail) * 100) : 0

    return {
      totalItems: billItems.length,
      totalUnits: Math.round(totalUnits * 1000) / 1000,
      totalCost: Math.round(totalCost * 100) / 100,
      totalRetail: Math.round(totalRetail * 100) / 100,
      estimatedProfit: Math.round(estimatedProfit * 100) / 100,
      marginPct
    }
  }, [billItems])

  // ── Save Brand New Item on-the-fly ──────────────────────────────────────────
  const handleSaveQuickNewProduct = async () => {
    if (!newItemName.trim()) {
      message.error('Please enter product name')
      return
    }
    if (newItemSellingPrice <= 0) {
      message.error('Please enter selling price greater than 0')
      return
    }

    try {
      setIsCreatingNewProduct(true)
      const cleanBarcode = newItemBarcode.trim()
      const lower = cleanBarcode.toLowerCase()
      const existingMatch = cleanBarcode
        ? (activeProducts || []).find(
            (p) =>
              p.is_active !== false &&
              (p.is_active as any) !== 0 &&
              (p as any).isActive !== false &&
              ((p.barcode && p.barcode.trim().toLowerCase() === lower) ||
                (p.item_code && p.item_code.trim().toLowerCase() === lower))
          )
        : undefined

      const targetShopId = effectiveShop?.id

      if (existingMatch) {
        await productsApi.update(existingMatch.id, {
          shopId: targetShopId,
          shop_id: targetShopId,
          categoryId: newItemCategoryId || existingMatch.category_id || activeCategories[0]?.id,
          name: newItemName.trim(),
          price: newItemSellingPrice,
          costPrice: newItemCostPrice || 0,
          barcode: cleanBarcode || existingMatch.barcode,
          unit: newItemUnit || existingMatch.unit || 'pcs',
          trackInventory: true,
          isActive: true,
          priceVariants: parsePriceVariants(newItemPriceVariants)
        })

        playScanBeep('success')
        message.success(`Existing product "${newItemName.trim()}" updated and added to bill!`)

        addItemToBill(
          {
            ...existingMatch,
            name: newItemName.trim(),
            category_id: newItemCategoryId || existingMatch.category_id,
            price: newItemSellingPrice,
            cost_price: newItemCostPrice || 0,
            barcode: cleanBarcode || existingMatch.barcode,
            unit: newItemUnit || existingMatch.unit || 'pcs',
            price_variants: parsePriceVariants(newItemPriceVariants)
          },
          newItemQty || 10
        )
        setIsQuickNewItemOpen(false)
        return
      }

      const created = await productsApi.create({
        shopId: targetShopId,
        shop_id: targetShopId,
        categoryId: newItemCategoryId || activeCategories[0]?.id,
        name: newItemName.trim(),
        price: newItemSellingPrice,
        costPrice: newItemCostPrice || 0,
        barcode: cleanBarcode || undefined,
        unit: newItemUnit || 'pcs',
        trackInventory: true,
        initialStock: 0, // Stock will be added through this GRN bill
        priceVariants: parsePriceVariants(newItemPriceVariants)
      })

      playScanBeep('success')
      message.success(`Product "${created.name}" created and added to bill!`)

      // Add to current bill items list
      addItemToBill(created as any, newItemQty || 10)
      setIsQuickNewItemOpen(false)
    } catch (err: any) {
      console.error('Failed to create product:', err)
      message.error(err.message || 'Failed to create product')
    } finally {
      setIsCreatingNewProduct(false)
    }
  }

  // ── Submit Entire GRN Bill to Inventory & Expenses ──────────────────────────
  const handleConfirmGRN = async () => {
    if (!selectedSupplierId) {
      message.error('Please select a supplier')
      return
    }
    if (billItems.length === 0) {
      message.error('Please add at least 1 item to the bill')
      return
    }

    // Validate quantities
    const invalidQty = billItems.find((i) => !i.receivedQty || i.receivedQty <= 0)
    if (invalidQty) {
      message.error(`Received quantity for "${invalidQty.productName}" must be greater than 0`)
      return
    }

    setIsSubmitting(true)

    try {
      const supName = selectedSupplier?.name || 'Direct Supplier'
      const invString = invoiceNo.trim() || `GRN-${dayjs().format('YYYYMMDD-HHmm')}`
      const shopId = effectiveShop?.id || 'b0000000-0000-0000-0000-000000000001'
      const staffName = effectiveUser?.name || effectiveUser?.role || 'Staff'

      // 1. Loop through all items and record stock movement & update prices
      for (const item of billItems) {
        const itemLineTotal = Math.round(item.receivedQty * item.costPrice * 100) / 100

        // A. Record stock movement (creates FIFO batch at this stock's sellingPrice & costPrice)
        await inventoryApi.recordMovement(
          {
            productId: item.productId,
            type: 'IN',
            quantity: item.receivedQty,
            costPerUnit: item.costPrice,
            sellingPrice: item.sellingPrice > 0 ? item.sellingPrice : item.originalSellingPrice,
            totalCost: itemLineTotal,
            supplierId: selectedSupplierId,
            supplierName: supName,
            invoiceNo: invString,
            paymentMethod: paymentMethod,
            recordExpense: false, // We record 1 single consolidated expense below
            doneBy: staffName,
            note: `Supplier Bill [Inv: ${invString}]`
          },
          shopId
        )

        // B. Preserve old stock price when existing stock remains (FIFO switches to new price automatically once old stock finishes)
        const hasExistingStock = (Number(item.currentStock) || 0) > 0
        const costChanged = item.costPrice !== item.originalCostPrice
        const priceChanged = item.sellingPrice !== item.originalSellingPrice && item.sellingPrice > 0
        const discountChanged =
          item.discountType !== item.originalDiscountType ||
          item.discountValue !== item.originalDiscountValue ||
          item.discountMinQty !== item.originalDiscountMinQty ||
          item.discountLabel !== item.originalDiscountLabel ||
          !tiersEqual(item.discountTiers, item.originalDiscountTiers)

        const cleanItemVariants = parsePriceVariants(item.priceVariants)
        const variantsChanged = JSON.stringify(cleanItemVariants) !== JSON.stringify(parsePriceVariants(item.originalPriceVariants))

        if ((!hasExistingStock && (costChanged || priceChanged)) || discountChanged || variantsChanged) {
          try {
            await productsApi.update(item.productId, {
              shopId,
              shop_id: shopId,
              categoryId: undefined,
              name: item.productName,
              price: !hasExistingStock && priceChanged ? item.sellingPrice : item.originalSellingPrice,
              costPrice: !hasExistingStock && costChanged ? item.costPrice : item.originalCostPrice,
              unit: item.unit,
              trackInventory: true,
              isActive: true,
              discountType: item.discountType,
              discountValue: item.discountValue,
              discountMinQty: item.discountMinQty,
              discountLabel: item.discountLabel,
              discountTiers: item.discountTiers || [],
              priceVariants: cleanItemVariants
            })
          } catch (updateErr) {
            console.warn(`Catalog update note skipped for ${item.productName}:`, updateErr)
          }
        }
      }

      // 2. If recordExpense is enabled and payment is not Credit
      if (recordExpense && totals.totalCost > 0 && (paymentMethod || 'CASH').toUpperCase() !== 'CREDIT') {
        try {
          await expensesApi.create({
            shopId,
            shop_id: shopId,
            category: 'Stock Purchase',
            description: `Stock Purchase: ${supName} [Inv: ${invString}] · ${billItems.length} items`,
            amount: totals.totalCost,
            expenseDate: invoiceDate.format('YYYY-MM-DD'),
            supplierId: selectedSupplierId,
            supplierName: supName,
            invoiceNo: invString,
            paymentMethod: paymentMethod,
            addedBy: staffName
          })
        } catch (expErr) {
          console.warn('Consolidated expense recording skipped:', expErr)
        }
      }

      playScanBeep('success')
      message.success(
        `✓ Inward stock of ${billItems.length} items from "${supName}" completed successfully! (Total Cost: ${formatCurrency(totals.totalCost)})`
      )

      onClose()
      await onSuccess()
    } catch (err: any) {
      console.error('Failed to submit GRN bill:', err)
      message.error(err.message || 'Error occurred while receiving stock')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <>
      <Modal
        open={open}
        onCancel={onClose}
        maskClosable={false}
        width="min(1180px, 98vw)"
        style={{ top: 20, maxWidth: '98vw' }}
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, paddingBottom: 6 }}>
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                background: 'linear-gradient(135deg, #dcfce7 0%, #bbf7d0 100%)',
                color: '#15803d',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: '1.5px solid #86efac',
                flexShrink: 0
              }}
            >
              <FileSpreadsheet size={22} />
            </div>
            <div>
              <div style={{ fontSize: 17, fontWeight: 800, color: '#0f172a', letterSpacing: '-0.02em' }}>
                Supplier Delivery Bill &amp; Multi-Item Stock Inward (GRN)
              </div>
              <div style={{ fontSize: 12, color: '#64748b', fontWeight: 500, marginTop: 1 }}>
                Receive all delivery bill items directly into store inventory
              </div>
            </div>
          </div>
        }
        footer={
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
              flexWrap: 'wrap',
              paddingTop: 8,
              borderTop: '1px solid #e2e8f0'
            }}
          >
            {/* Quick Metrics */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: 11, color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>
                  Total Items
                </div>
                <div style={{ fontSize: 15, fontWeight: 800, color: '#0f172a' }}>
                  {totals.totalItems} Items ({totals.totalUnits} Units)
                </div>
              </div>

              <div style={{ height: 26, width: 1, background: '#e2e8f0' }} />

              <div>
                <div style={{ fontSize: 11, color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>
                  Retail Value / Profit
                </div>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: '#475569' }}>
                  {formatCurrency(totals.totalRetail)} ·{' '}
                  <span style={{ color: '#15803d', fontWeight: 800 }}>+{formatCurrency(totals.estimatedProfit)} ({totals.marginPct}%)</span>
                </div>
              </div>

              <div style={{ height: 26, width: 1, background: '#e2e8f0' }} />

              {/* Total Bill Cost Due */}
              <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', padding: '4px 12px', borderRadius: 8 }}>
                <div style={{ fontSize: 10.5, color: '#15803d', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Total Bill Cost
                </div>
                <div style={{ fontSize: 20, fontWeight: 900, color: '#15803d', fontVariantNumeric: 'tabular-nums' }}>
                  {formatCurrency(totals.totalCost)}
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                style={{
                  height: 40,
                  padding: '0 18px',
                  borderRadius: 10,
                  border: '1.5px solid #cbd5e1',
                  background: '#ffffff',
                  color: '#64748b',
                  fontWeight: 600,
                  fontSize: 13,
                  cursor: 'pointer',
                  transition: 'all 0.15s ease'
                }}
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleConfirmGRN}
                disabled={isSubmitting || billItems.length === 0}
                style={{
                  height: 40,
                  padding: '0 24px',
                  borderRadius: 10,
                  border: 'none',
                  background:
                    billItems.length === 0
                      ? '#cbd5e1'
                      : 'linear-gradient(135deg, #16a34a 0%, #15803d 100%)',
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: 13.5,
                  cursor: billItems.length === 0 ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  boxShadow: billItems.length === 0 ? 'none' : '0 4px 14px rgba(22, 163, 74, 0.35)',
                  transition: 'all 0.15s ease'
                }}
                onMouseEnter={(e) => {
                  if (billItems.length > 0) {
                    e.currentTarget.style.opacity = '0.92'
                    e.currentTarget.style.transform = 'translateY(-1px)'
                  }
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.opacity = '1'
                  e.currentTarget.style.transform = 'none'
                }}
              >
                <CheckCircle2 size={17} />
                <span>{isSubmitting ? 'Receiving Stock...' : 'Confirm & Receive All Stock'}</span>
              </button>
            </div>
          </div>
        }
        styles={{
          body: {
            maxHeight: 'calc(85vh - 120px)',
            overflowY: 'auto',
            padding: '16px 20px',
            background: '#f8fafc'
          }
        }}
        destroyOnClose
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* ── 1. Supplier & Bill Details Card ── */}
          <div
            style={{
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: 14,
              padding: '16px 20px',
              boxShadow: '0 1px 3px rgba(0,0,0,0.02)'
            }}
          >
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 14, alignItems: 'end' }}>
              {/* Supplier Selector */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', height: 20, marginBottom: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>
                    Supplier <span style={{ color: '#ef4444' }}>*</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsAddSupplierOpen(true)}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#16a34a',
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 3,
                      padding: 0,
                      whiteSpace: 'nowrap'
                    }}
                  >
                    <Plus size={13} />
                    <span>New Supplier</span>
                  </button>
                </div>

                <Select
                  placeholder="Select supplier..."
                  style={{ width: '100%', height: 40, borderRadius: 8 }}
                  value={selectedSupplierId}
                  onChange={(val) => setSelectedSupplierId(val)}
                  showSearch
                  optionFilterProp="label"
                  options={(activeSuppliers || []).map((s) => ({
                    value: s.id,
                    label: s.name + (s.phone ? ` (${s.phone})` : '')
                  }))}
                />
              </div>

              {/* Invoice / Bill No */}
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#334155', height: 20, lineHeight: '20px', marginBottom: 6 }}>
                  Invoice / Bill No
                </div>
                <Input
                  placeholder="e.g. INV-90428 or Slip #"
                  style={{ height: 40, borderRadius: 8, fontWeight: 600, fontFamily: 'monospace' }}
                  value={invoiceNo}
                  onChange={(e) => setInvoiceNo(e.target.value)}
                />
              </div>

              {/* Bill Date */}
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#334155', height: 20, lineHeight: '20px', marginBottom: 6 }}>
                  Invoice Date
                </div>
                <DatePicker
                  style={{ width: '100%', height: 40, borderRadius: 8 }}
                  value={invoiceDate}
                  onChange={(d) => setInvoiceDate(d || dayjs())}
                  format="YYYY-MM-DD"
                />
              </div>

              {/* Payment Method */}
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#334155', height: 20, lineHeight: '20px', marginBottom: 6 }}>
                  Payment Method
                </div>
                <Select
                  style={{ width: '100%', height: 40, borderRadius: 8 }}
                  value={paymentMethod}
                  onChange={(val) => {
                    setPaymentMethod(val)
                    if (val === 'CREDIT') setRecordExpense(false)
                    else if (val === 'CASH') setRecordExpense(true)
                  }}
                  options={[
                    { value: 'CASH', label: 'Cash (Paid)' },
                    { value: 'CREDIT', label: 'Credit (Pay Later)' },
                    { value: 'BANK', label: 'Bank Transfer / Cheque' }
                  ]}
                />
              </div>
            </div>

            {/* Expense Checkbox */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'flex-end',
                marginTop: 10,
                paddingTop: 10,
                borderTop: '1px dashed #e2e8f0'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Checkbox
                  checked={recordExpense}
                  onChange={(e) => setRecordExpense(e.target.checked)}
                >
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: '#334155' }}>
                    Record Petty Cash Expense from Register
                  </span>
                </Checkbox>
              </div>
            </div>
          </div>

          {/* ── 2. Add Items to Bill Bar (Scanner & Search) ── */}
          <div
            style={{
              background: '#ffffff',
              border: '1.5px solid #86efac',
              borderRadius: 14,
              padding: '12px 18px',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              flexWrap: 'wrap',
              boxShadow: '0 1px 3px rgba(22, 163, 74, 0.05)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#15803d', fontWeight: 800, fontSize: 13, flexShrink: 0 }}>
              <Scan size={18} />
              <span>Add Items to Bill:</span>
            </div>

            {/* Autocomplete Search Dropdown */}
            <div style={{ flex: '1 1 340px' }}>
              <Select
                ref={searchInputRef}
                showSearch
                size="large"
                placeholder="Scan barcode with scanner or search by product name/code..."
                value={searchSelectVal}
                style={{ width: '100%', borderRadius: 8 }}
                filterOption={(input, option) =>
                  (option?.label ?? '').toString().toLowerCase().includes(input.toLowerCase())
                }
                onChange={(productId) => {
                  const p = (activeProducts || []).find((prod) => prod.id === productId)
                  if (p) {
                    playScanBeep('success')
                    addItemToBill(p, 1)
                  }
                  setSearchSelectVal(undefined)
                }}
                options={(activeProducts || [])
                  .filter((p) => p.is_active !== false)
                  .map((p) => ({
                    value: p.id,
                    label: `${p.name} ${p.barcode ? `[Code: ${p.barcode}]` : ''} — Stock: ${formatStockQty(p.current_stock, p.unit)} · Cost: Rs. ${p.cost_price || (p as any).costPrice || 0}`
                  }))}
              />
            </div>

            {/* Quick Register New Product Button */}
            <button
              type="button"
              onClick={() => {
                setNewItemBarcode('')
                setNewItemName('')
                setNewItemCategoryId(activeCategories[0]?.id)
                setNewItemUnit('pcs')
                setNewItemCostPrice(0)
                setNewItemSellingPrice(0)
                setNewItemPriceVariants([])
                setNewItemQty(10)
                setIsQuickNewItemOpen(true)
              }}
              style={{
                height: 40,
                padding: '0 16px',
                borderRadius: 10,
                border: '1.5px solid #86efac',
                background: '#f0fdf4',
                color: '#15803d',
                fontSize: 12.5,
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                flexShrink: 0,
                transition: 'all 0.15s ease'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = '#dcfce7'
                e.currentTarget.style.borderColor = '#4ade80'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = '#f0fdf4'
                e.currentTarget.style.borderColor = '#86efac'
              }}
            >
              <PlusCircle size={15} />
              <span>Register New Item</span>
            </button>
          </div>

          {/* ── 3. Bill Items Table ── */}
          <div
            style={{
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: 14,
              overflow: 'hidden',
              boxShadow: '0 1px 3px rgba(0,0,0,0.02)'
            }}
          >
            {billItems.length === 0 ? (
              <div
                style={{
                  padding: '48px 24px',
                  textAlign: 'center',
                  color: '#94a3b8',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 12
                }}
              >
                <div
                  style={{
                    width: 56,
                    height: 56,
                    borderRadius: '50%',
                    background: '#f8fafc',
                    border: '1.5px dashed #cbd5e1',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#94a3b8'
                  }}
                >
                  <Package size={26} />
                </div>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: '#475569' }}>
                    No items added to this delivery bill yet
                  </div>
                  <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 3 }}>
                    Scan barcodes with your scanner or search items above to add products to this supplier bill
                  </div>
                </div>
              </div>
            ) : (
              <div style={{ overflowX: 'auto', width: '100%' }}>
                <table style={{ width: '100%', minWidth: 980, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', borderBottom: '1.5px solid #e2e8f0' }}>
                      <th style={{ padding: '11px 10px', width: 38, color: '#64748b', fontWeight: 700, textAlign: 'center', whiteSpace: 'nowrap' }}>#</th>
                      <th style={{ padding: '11px 12px', minWidth: 210, color: '#334155', fontWeight: 700, whiteSpace: 'nowrap' }}>Product Name &amp; Code</th>
                      <th style={{ padding: '11px 10px', width: 68, color: '#334155', fontWeight: 700, textAlign: 'center', whiteSpace: 'nowrap' }}>Unit</th>
                      <th style={{ padding: '11px 10px', width: 88, color: '#64748b', fontWeight: 700, textAlign: 'right', whiteSpace: 'nowrap' }}>On Hand</th>
                      <th style={{ padding: '11px 10px', width: 132, color: '#15803d', fontWeight: 800, textAlign: 'center', whiteSpace: 'nowrap' }}>Received Qty</th>
                      <th style={{ padding: '11px 10px', width: 124, color: '#0f172a', fontWeight: 700, textAlign: 'right', whiteSpace: 'nowrap' }}>Cost Price (Rs.)</th>
                      <th style={{ padding: '11px 10px', width: 128, color: '#0f172a', fontWeight: 700, textAlign: 'right', whiteSpace: 'nowrap' }}>Selling Price (Rs.)</th>
                      <th style={{ padding: '11px 10px', width: 152, color: '#334155', fontWeight: 700, textAlign: 'center', whiteSpace: 'nowrap' }}>Discount / Promo</th>
                      <th style={{ padding: '11px 12px', width: 124, color: '#15803d', fontWeight: 800, textAlign: 'right', whiteSpace: 'nowrap' }}>Line Total (Rs.)</th>
                      <th style={{ padding: '11px 8px', width: 42, textAlign: 'center' }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {billItems.map((item, idx) => {
                      const lineTotal = (item.receivedQty || 0) * (item.costPrice || 0)
                      const expectedStock = (item.currentStock || 0) + (item.receivedQty || 0)

                      return (
                        <tr
                          key={item.id}
                          style={{
                            borderBottom: '1px solid #f1f5f9',
                            transition: 'background 0.15s ease'
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.background = '#f8fafc')}
                          onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                        >
                          {/* Row # */}
                          <td style={{ padding: '14px 10px 20px', verticalAlign: 'middle', textAlign: 'center', color: '#94a3b8', fontWeight: 600 }}>
                            {idx + 1}
                          </td>

                          {/* Product Details */}
                          <td style={{ padding: '14px 12px 20px', verticalAlign: 'middle' }}>
                            <div style={{ fontWeight: 700, color: '#0f172a', fontSize: 13.5, lineHeight: 1.3 }}>
                              {item.productName}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                              {item.barcode && (
                                <span
                                  style={{
                                    fontSize: 10.5,
                                    fontFamily: 'monospace',
                                    fontWeight: 700,
                                    background: '#f1f5f9',
                                    border: '1px solid #cbd5e1',
                                    padding: '1px 6px',
                                    borderRadius: 4,
                                    color: '#475569',
                                    whiteSpace: 'nowrap',
                                    flexShrink: 0
                                  }}
                                >
                                  {item.barcode}
                                </span>
                              )}
                              {item.categoryName && (
                                <span style={{ fontSize: 11, color: '#64748b', whiteSpace: 'nowrap' }}>
                                  {item.categoryName}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Unit */}
                          <td style={{ padding: '14px 10px 20px', verticalAlign: 'middle', textAlign: 'center' }}>
                            <Tag color="default" style={{ fontWeight: 600, fontSize: 11, margin: 0 }}>
                              {item.unit}
                            </Tag>
                          </td>

                          {/* On-hand Stock */}
                          <td style={{ padding: '14px 10px 20px', verticalAlign: 'middle', textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <span style={{ fontSize: 12.5, color: '#64748b', fontWeight: 600 }}>
                              {formatStockQty(item.currentStock, item.unit)}
                            </span>
                          </td>

                          {/* Received Qty */}
                          <td style={{ padding: '14px 10px 20px', verticalAlign: 'middle', textAlign: 'center' }}>
                            <div style={{ position: 'relative', display: 'inline-flex', justifyContent: 'center' }}>
                              <InputNumber
                                min={0.001}
                                step={item.isWeight ? 0.5 : 1}
                                value={item.receivedQty}
                                onChange={(val) => handleUpdateItem(item.id, 'receivedQty', Number(val) || 0)}
                                style={{
                                  width: 104,
                                  height: 36,
                                  borderRadius: 8,
                                  fontWeight: 800,
                                  color: '#15803d',
                                  textAlign: 'center'
                                }}
                              />
                              <div
                                style={{
                                  position: 'absolute',
                                  top: '100%',
                                  left: 0,
                                  right: 0,
                                  marginTop: 2,
                                  fontSize: 10,
                                  color: '#16a34a',
                                  fontWeight: 700,
                                  whiteSpace: 'nowrap',
                                  textAlign: 'center'
                                }}
                              >
                                → New: {formatStockQty(expectedStock, item.unit)}
                              </div>
                            </div>
                          </td>

                          {/* Cost Price */}
                          <td style={{ padding: '14px 10px 20px', verticalAlign: 'middle', textAlign: 'right' }}>
                            <InputNumber
                              min={0}
                              step={10}
                              value={item.costPrice}
                              onChange={(val) => handleUpdateItem(item.id, 'costPrice', Number(val) || 0)}
                              style={{ width: 104, height: 36, borderRadius: 8, fontWeight: 700 }}
                            />
                          </td>

                          {/* Selling Price */}
                          <td style={{ padding: '14px 10px 20px', verticalAlign: 'middle', textAlign: 'right' }}>
                            <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3 }}>
                              <InputNumber
                                min={0.01}
                                step={10}
                                value={item.sellingPrice}
                                onChange={(val) => handleUpdateItem(item.id, 'sellingPrice', Number(val) || 0)}
                                style={{ width: 104, height: 36, borderRadius: 8, fontWeight: 700 }}
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  setModalExtraPrices(parsePriceVariants(item.priceVariants))
                                  setSelectedMultiPriceItem(item)
                                }}
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: 700,
                                  color: (item.priceVariants && item.priceVariants.length > 0) ? '#15803d' : '#2563eb',
                                  background: (item.priceVariants && item.priceVariants.length > 0) ? '#dcfce7' : '#eff6ff',
                                  border: `1px solid ${(item.priceVariants && item.priceVariants.length > 0) ? '#86efac' : '#bfdbfe'}`,
                                  borderRadius: 5,
                                  padding: '1px 6px',
                                  cursor: 'pointer',
                                  whiteSpace: 'nowrap'
                                }}
                              >
                                {item.priceVariants && item.priceVariants.length > 0
                                  ? `+${item.priceVariants.length} Extra Prices`
                                  : '+ Multi-Price'}
                              </button>
                            </div>
                          </td>

                          {/* Discount / Promo */}
                          <td style={{ padding: '14px 10px 20px', verticalAlign: 'middle', textAlign: 'center' }}>
                            <button
                              type="button"
                              onClick={() => setSelectedDiscountItem(item)}
                              style={{
                                height: 36,
                                background: item.discountType && item.discountType !== 'NONE' ? '#f0fdf4' : '#ffffff',
                                border: `1.5px solid ${item.discountType && item.discountType !== 'NONE' ? '#86efac' : '#cbd5e1'}`,
                                color: item.discountType && item.discountType !== 'NONE' ? '#15803d' : '#64748b',
                                borderRadius: 8,
                                padding: '0 12px',
                                fontSize: 12,
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 5,
                                whiteSpace: 'nowrap',
                                boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                                transition: 'all 0.15s ease'
                              }}
                              title="Click to open discount configuration tab"
                            >
                              <Percent size={12} style={{ flexShrink: 0 }} color={item.discountType && item.discountType !== 'NONE' ? '#16a34a' : '#64748b'} />
                              <span>
                                {formatDiscountSummaryText({
                                  discountType: item.discountType,
                                  discountValue: item.discountValue,
                                  discountMinQty: item.discountMinQty,
                                  discountLabel: item.discountLabel,
                                  discountTiers: item.discountTiers
                                }) || 'Add Discount'}
                              </span>
                            </button>
                          </td>

                          {/* Line Total */}
                          <td style={{ padding: '14px 12px 20px', verticalAlign: 'middle', textAlign: 'right', fontWeight: 800, color: '#15803d', fontSize: 13.5, whiteSpace: 'nowrap' }}>
                            {formatCurrency(lineTotal)}
                          </td>

                          {/* Remove button */}
                          <td style={{ padding: '14px 8px 20px', verticalAlign: 'middle', textAlign: 'center' }}>
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(item.id)}
                              title="Remove item"
                              style={{
                                background: 'none',
                                border: 'none',
                                color: '#94a3b8',
                                cursor: 'pointer',
                                padding: 4,
                                borderRadius: 6,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center'
                              }}
                              onMouseEnter={(e) => (e.currentTarget.style.color = '#ef4444')}
                              onMouseLeave={(e) => (e.currentTarget.style.color = '#94a3b8')}
                            >
                              <Trash2 size={16} />
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* ── Sub-Modal: Add New Supplier ── */}
      <AddSupplierModal
        open={isAddSupplierOpen}
        onClose={() => setIsAddSupplierOpen(false)}
        zIndex={1150}
        onSuccess={(newSupplier) => {
          setInternalSuppliers((prev) => [newSupplier, ...prev])
          setSelectedSupplierId(newSupplier.id)
          onSupplierAdded?.()
        }}
      />

      {/* ── Sub-Modal: Quick Register Brand New Product ── */}
      <Modal
        open={isQuickNewItemOpen}
        onCancel={() => setIsQuickNewItemOpen(false)}
        onOk={handleSaveQuickNewProduct}
        confirmLoading={isCreatingNewProduct}
        zIndex={1150}
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                background: '#f0fdf4',
                color: '#15803d',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: '1px solid #bbf7d0'
              }}
            >
              <Package size={18} />
            </div>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a' }}>
                Register New Item to Catalog
              </div>
              <div style={{ fontSize: 11.5, color: '#64748b' }}>
                Add new product to catalog and include in current delivery bill
              </div>
            </div>
          </div>
        }
        okText="Save & Add to Bill"
        okButtonProps={{
          style: {
            background: 'var(--primary)',
            borderColor: 'var(--primary)',
            fontWeight: 700,
            borderRadius: 8,
            height: 38
          }
        }}
        cancelButtonProps={{ style: { borderRadius: 8, height: 38 } }}
        width={480}
        centered
      >
        <div style={{ paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Barcode */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
              Barcode / Item Code
            </div>
            <Input
              data-barcode-input="true"
              value={newItemBarcode}
              onChange={(e) => {
                const val = e.target.value
                setNewItemBarcode(val)
                const clean = val.trim().toLowerCase()
                if (clean.length >= 6) {
                  const match = (activeProducts || []).find(
                    (p) =>
                      p.is_active !== false &&
                      (p.is_active as any) !== 0 &&
                      (p as any).isActive !== false &&
                      ((p.barcode && p.barcode.trim().toLowerCase() === clean) ||
                        (p.item_code && p.item_code.trim().toLowerCase() === clean))
                  )
                  if (match) {
                    autoFillQuickNewItemFromBarcode(val)
                  }
                }
              }}
              onBlur={(e) => {
                const clean = (e.currentTarget.value || '').trim().toLowerCase()
                if (clean) {
                  const match = (activeProducts || []).find(
                    (p) =>
                      p.is_active !== false &&
                      (p.is_active as any) !== 0 &&
                      (p as any).isActive !== false &&
                      ((p.barcode && p.barcode.trim().toLowerCase() === clean) ||
                        (p.item_code && p.item_code.trim().toLowerCase() === clean))
                  )
                  if (match) {
                    autoFillQuickNewItemFromBarcode(e.currentTarget.value)
                  }
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  e.stopPropagation()
                  const codeVal = (e.currentTarget.value || '').trim()
                  if (codeVal) {
                    playScanBeep('success')
                    autoFillQuickNewItemFromBarcode(codeVal)
                  }
                }
              }}
              placeholder="e.g. 479102930129..."
              style={{ borderRadius: 8, fontFamily: 'monospace', fontWeight: 700 }}
            />
          </div>

          {/* Product Name */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
              Product Name <span style={{ color: '#ef4444' }}>*</span>
            </div>
            <Input
              value={newItemName}
              onChange={(e) => setNewItemName(e.target.value)}
              placeholder="e.g. Munchee Lemon Puff 200g"
              size="large"
              style={{ borderRadius: 8 }}
            />
          </div>

          {/* Category & Unit */}
          <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: 10 }}>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
                Category
              </div>
              <Select
                value={newItemCategoryId}
                onChange={(val) => setNewItemCategoryId(val)}
                style={{ width: '100%', borderRadius: 8 }}
                options={(activeCategories || []).map((c) => ({ value: c.id, label: c.name }))}
              />
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
                Unit
              </div>
              <Select
                value={newItemUnit}
                onChange={(val) => setNewItemUnit(val)}
                style={{ width: '100%', borderRadius: 8 }}
                options={[
                  { value: 'pcs', label: 'pcs' },
                  { value: 'kg', label: 'kg' },
                  { value: 'g', label: 'g' },
                  { value: 'box', label: 'box' },
                  { value: 'slice', label: 'slice' }
                ]}
              />
            </div>
          </div>

          {/* Cost Price & Selling Price */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
                Cost / Buying Price (Rs.)
              </div>
              <InputNumber
                min={0}
                value={newItemCostPrice}
                onChange={(val) => setNewItemCostPrice(Number(val) || 0)}
                style={{ width: '100%', borderRadius: 8 }}
                placeholder="0.00"
              />
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
                Selling Price (Rs.) <span style={{ color: '#ef4444' }}>*</span>
              </div>
              <InputNumber
                min={1}
                value={newItemSellingPrice}
                onChange={(val) => setNewItemSellingPrice(Number(val) || 0)}
                style={{ width: '100%', borderRadius: 8, fontWeight: 700 }}
                placeholder="0.00"
              />
            </div>
          </div>

          <MultiPriceEditor
            variants={newItemPriceVariants}
            onChange={setNewItemPriceVariants}
            compact
            baseSellingPrice={newItemSellingPrice}
          />

          {/* Initial Received Qty on this bill */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#15803d', marginBottom: 4 }}>
              Received Quantity on this Bill
            </div>
            <InputNumber
              min={1}
              value={newItemQty}
              onChange={(val) => setNewItemQty(Number(val) || 1)}
              style={{ width: '100%', borderRadius: 8, fontWeight: 800 }}
            />
          </div>
        </div>
      </Modal>

      {/* Multi-Price Modal per GRN Item */}
      {selectedMultiPriceItem && (
        <Modal
          open={!!selectedMultiPriceItem}
          onCancel={() => setSelectedMultiPriceItem(null)}
          onOk={() => {
            handleUpdateItem(selectedMultiPriceItem.id, 'priceVariants', parsePriceVariants(modalExtraPrices))
            message.success(`Multi-prices updated for "${selectedMultiPriceItem.productName}"`)
            setSelectedMultiPriceItem(null)
          }}
          zIndex={1160}
          title={`Multiple Prices — ${selectedMultiPriceItem.productName}`}
          okText="Save Prices"
          width={560}
          centered
        >
          <div style={{ paddingTop: 8 }}>
            <div style={{ fontSize: 12.5, color: '#475569', marginBottom: 8 }}>
              Primary Price: <strong>{formatCurrency(selectedMultiPriceItem.sellingPrice)}</strong>
            </div>
            <MultiPriceEditor
              variants={modalExtraPrices}
              onChange={setModalExtraPrices}
              baseSellingPrice={selectedMultiPriceItem.sellingPrice}
            />
          </div>
        </Modal>
      )}

      {/* Dedicated Tabbed Item Discount Modal */}
      {selectedDiscountItem && (
        <ItemDiscountModal
          open={!!selectedDiscountItem}
          onClose={() => setSelectedDiscountItem(null)}
          productName={selectedDiscountItem.productName}
          sellingPrice={selectedDiscountItem.sellingPrice}
          costPrice={selectedDiscountItem.costPrice}
          unit={selectedDiscountItem.unit}
          barcode={selectedDiscountItem.barcode}
          initialConfig={{
            discountType: selectedDiscountItem.discountType,
            discountValue: selectedDiscountItem.discountValue,
            discountMinQty: selectedDiscountItem.discountMinQty,
            discountLabel: selectedDiscountItem.discountLabel,
            discountTiers: selectedDiscountItem.discountTiers || []
          }}
          onApply={(cfg) => {
            setBillItems((prev) =>
              prev.map((r) =>
                r.id === selectedDiscountItem.id
                  ? {
                      ...r,
                      discountType: cfg.discountType,
                      discountValue: cfg.discountValue,
                      discountMinQty: cfg.discountMinQty,
                      discountLabel: cfg.discountLabel,
                      discountTiers: cfg.discountTiers || []
                    }
                  : r
              )
            )
            if (cfg.discountType !== 'NONE') {
              message.success(`Discount configured for ${selectedDiscountItem.productName}`)
            } else {
              message.info(`Discount removed for ${selectedDiscountItem.productName}`)
            }
            setSelectedDiscountItem(null)
          }}
        />
      )}
    </>
  )
}

export default SupplierGRNModal
