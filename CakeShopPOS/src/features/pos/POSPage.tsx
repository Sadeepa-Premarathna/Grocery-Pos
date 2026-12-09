import React, { useState, useEffect, useRef } from 'react'
import { Barcode, Plus } from 'lucide-react'
import { Modal, Form, Input, InputNumber, Select, Switch, message } from 'antd'
import { ProductGrid } from './ProductGrid'
import { Cart } from './Cart'
import { PaymentModal } from './PaymentModal'
import { ReceiptModal } from './ReceiptModal'
import { DiscountModal } from './DiscountModal'
import { ProductQuantityModal } from './ProductQuantityModal'
import { PricePickerModal } from './PricePickerModal'
import { KeyboardShortcutsModal } from './KeyboardShortcutsModal'
import { Product, Category, normalizeProduct, normalizeCategory } from '../../types/product'
import { productsApi } from '../../api/productsApi'
import { categoriesApi } from '../../api/categoriesApi'
import { useCartStore, CartItem as CartItemType, getLineKey, MAX_OPEN_BILLS } from '../../store/cartStore'
import { BillTabs } from './BillTabs'
import { useAppStore } from '../../store/appStore'
import { PRODUCT_UNITS, isMeasurableUnit } from '../../lib/units'
import { playScanBeep } from '../../hooks/useBarcodeScanner'
import { getAutoMatchedProductImage } from '../../lib/imageHelper'
import { formatCurrency } from '../../lib/formatters'
import { sanitizeBarcode, findProductByBarcode, barcodesMatch } from '../../lib/barcodeHelper'
import {
  type ProductPriceVariant,
  type SelectablePriceOption,
  parsePriceVariants,
  getSelectablePricesForProduct,
  applyPriceOptionToProduct
} from '../../lib/priceVariantsHelper'
import { MultiPriceEditor } from '../../components/MultiPriceEditor'

export const POSPage: React.FC = () => {
  const currentShop = useAppStore((state) => state.currentShop)
  const currentUser = useAppStore((state) => state.currentUser)
  const isCashier = (currentUser?.role || 'cashier') === 'cashier'
  const addItem = useCartStore((state) => state.addItem)
  const syncCartProductPrices = useCartStore((state) => state.syncCartProductPrices)
  const clearCart = useCartStore((state) => state.clearCart)
  const cartItems = useCartStore((state) => state.items)

  const [products, setProducts] = useState<Product[]>([])
  const productsRef = useRef<Product[]>([])
  productsRef.current = products
  const [categories, setCategories] = useState<Category[]>([])
  const [isLoading, setIsLoading] = useState(true)

  // Quantity / Weight modal state
  const [isQtyModalOpen, setIsQtyModalOpen] = useState(false)
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null)
  const [selectedInitialQty, setSelectedInitialQty] = useState<number>(0)

  // Price picker: shown first when an item has more than one selling price
  const [pricePicker, setPricePicker] = useState<{
    product: Product
    options: SelectablePriceOption[]
    incrementIfInCart: boolean
    initialKey?: string
  } | null>(null)
  // Remembers the last price picked per product so the picker highlights it next time
  const lastPickedPriceRef = useRef<Map<string, string>>(new Map())

  // Quick-Add Product Modal when an unknown barcode is scanned during billing
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false)
  const [quickAddSaving, setQuickAddSaving] = useState(false)
  const [quickAddPriceVariants, setQuickAddPriceVariants] = useState<ProductPriceVariant[]>([])
  const [quickAddForm] = Form.useForm()
  const quickNameInputRef = useRef<any>(null)

  // Last Scanned visual feedback state
  const [lastScannedInfo, setLastScannedInfo] = useState<{
    barcode: string
    name: string
    status: 'added' | 'not_found' | 'out_of_stock'
    time: number
  } | null>(null)

  const [isPaymentOpen, setIsPaymentOpen] = useState(false)
  const [isDiscountOpen, setIsDiscountOpen] = useState(false)
  const [isReceiptOpen, setIsReceiptOpen] = useState(false)
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false)
  const [completedOrder, setCompletedOrder] = useState<any | null>(null)

  // Fetch local products & categories on load or branch change
  const loadMenuData = async () => {
    if (!currentShop) return
    setIsLoading(true)
    try {
      const [rawProds, rawCats] = await Promise.all([
        productsApi.getAll(false, currentShop.id).catch(() => []),
        categoriesApi.getAll().catch(() => [])
      ])

      const cats = rawCats.map((c) => normalizeCategory(c, currentShop.id))
      const catMap = new Map(cats.map((c) => [c.id, c]))

      const prods = rawProds.map((p) => {
        const norm = normalizeProduct(p, currentShop.id)
        if (norm.category_id && catMap.has(norm.category_id)) {
          const cat = catMap.get(norm.category_id)!
          norm.category_name = cat.name
          norm.category_color = cat.color
        }
        return norm
      })

      setProducts(prods)
      productsRef.current = prods
      syncCartProductPrices(prods)
      setCategories(cats)
      return prods
    } catch (err) {
      console.error('Failed to load menu:', err)
      return []
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    loadMenuData()
    const handleProductsUpdated = () => {
      loadMenuData()
    }
    window.addEventListener('pos:products-updated', handleProductsUpdated)
    return () => window.removeEventListener('pos:products-updated', handleProductsUpdated)
  }, [currentShop?.id])

  // Open quantity/weight selection dialog when user clicks a product card
  const handleProductSelect = (product: Product) => {
    if (product.track_inventory && (product.current_stock ?? 0) <= 0) {
      playScanBeep('error')
      message.error(`"${product.name}" is out of stock in store!`)
      return
    }
    startBillingItem(product, false)
  }

  // Opens the quantity window for a product already prepared at a specific price (cart line)
  const openQtyModalForLine = (product: Product, incrementIfInCart: boolean) => {
    const lineKey = getLineKey(product as any)
    const liveItems = useCartStore.getState().items
    const existingLine = liveItems.find((i) => getLineKey(i) === lineKey)
    const otherBillsQty = useCartStore.getState().getQtyInOtherBills(product.id)
    const otherLinesQty =
      liveItems
        .filter((i) => i.product_id === product.id && getLineKey(i) !== lineKey)
        .reduce((sum, i) => sum + i.quantity, 0) + otherBillsQty

    // Stock still available for this line (other price lines of the same item already reserve some)
    const lineProduct: Product =
      product.track_inventory && otherLinesQty > 0
        ? { ...product, current_stock: Math.max(0, Math.round(((product.current_stock ?? 0) - otherLinesQty) * 1000) / 1000) }
        : product
    const available = lineProduct.current_stock ?? 0
    if (lineProduct.track_inventory && available <= 0) {
      playScanBeep('error')
      message.error(
        otherBillsQty > 0
          ? `No more stock left for "${product.name}" (already added to another open bill).`
          : `No more stock left for "${product.name}" (already in the bill at another price).`
      )
      return
    }

    let initialQty = existingLine ? existingLine.quantity : 0
    if (incrementIfInCart && !isMeasurableUnit(product.unit) && initialQty > 0) {
      initialQty = initialQty + 1
      if (lineProduct.track_inventory && available > 0 && initialQty > available) {
        initialQty = Math.floor(available)
      }
    }

    setSelectedProduct(lineProduct)
    setSelectedInitialQty(initialQty)
    setIsQtyModalOpen(true)
  }

  // Entry point for billing an item: ask for the price first when the item has several prices
  const startBillingItem = (product: Product, incrementIfInCart: boolean) => {
    const options = getSelectablePricesForProduct(product)
    if (options.length > 1) {
      const lastKey = lastPickedPriceRef.current.get(product.id)
      setPricePicker({
        product,
        options,
        incrementIfInCart,
        initialKey: options.some((o) => o.key === lastKey) ? lastKey : undefined
      })
      return
    }
    openQtyModalForLine(product, incrementIfInCart)
  }

  const handlePricePicked = (option: SelectablePriceOption) => {
    if (!pricePicker) return
    const { product, incrementIfInCart } = pricePicker
    lastPickedPriceRef.current.set(product.id, option.key)
    setPricePicker(null)
    openQtyModalForLine(applyPriceOptionToProduct(product, option), incrementIfInCart)
  }

  // Handle Barcode Scan in POS Billing (Quantity modal on match, live SQLite fallback before Quick-Add)
  const handleBarcodeScan = async (rawBarcode: string) => {
    const cleanCode = sanitizeBarcode(rawBarcode)
    if (!cleanCode) return

    // If Quick Add modal is already open, just update its barcode field
    if (isQuickAddOpen) {
      playScanBeep('success')
      quickAddForm.setFieldsValue({ barcode: cleanCode })
      message.success(`Barcode updated: ${cleanCode}`)
      return
    }

    let matched = findProductByBarcode(productsRef.current, cleanCode)

    // Fallback: verify live SQLite DB & reload catalog before declaring unknown/new product
    if (!matched && currentShop?.id) {
      try {
        const dbProd = await productsApi.getByBarcode(cleanCode, currentShop.id)
        if (dbProd && dbProd.id) {
          const normDbProd = normalizeProduct(dbProd, currentShop.id)
          setProducts((prev) => {
            const exists = prev.some((p) => p.id === normDbProd.id)
            const next = exists ? prev.map((p) => (p.id === normDbProd.id ? normDbProd : p)) : [normDbProd, ...prev]
            productsRef.current = next
            return next
          })
          matched = normDbProd
        }
      } catch {
        // Fallback miss handled below
      }

      if (!matched) {
        const freshProds = await loadMenuData()
        matched = findProductByBarcode(freshProds || [], cleanCode)
      }
    }

    if (!matched) {
      playScanBeep('error')
      if (isCashier) {
        setLastScannedInfo({
          barcode: cleanCode,
          name: 'Product not found',
          status: 'not_found',
          time: Date.now()
        })
        message.warning({
          content: `Barcode "${cleanCode}" not found. Contact Owner or Manager to add new products.`,
          key: 'barcode-scan-msg',
          duration: 3.5
        })
        return
      }
      setLastScannedInfo({
        barcode: cleanCode,
        name: 'Not in catalog (Click to Add)',
        status: 'not_found',
        time: Date.now()
      })
      message.warning({
        content: `Barcode "${cleanCode}" not found! Fill details to add product and bill.`,
        key: 'barcode-scan-msg',
        duration: 3.5
      })

      // Open Quick Add Product Modal with scanned barcode pre-filled
      quickAddForm.resetFields()
      setQuickAddPriceVariants([])
      quickAddForm.setFieldsValue({
        barcode: cleanCode,
        category_id: categories[0]?.id || undefined,
        unit: 'pcs',
        track_inventory: false,
        initial_stock: 20,
        bill_qty: 1
      })
      setIsQuickAddOpen(true)
      setTimeout(() => {
        quickNameInputRef.current?.focus?.()
      }, 100)
      return
    }

    const availableStock = matched.current_stock ?? 0

    if (matched.track_inventory && availableStock <= 0) {
      playScanBeep('error')
      setLastScannedInfo({
        barcode: cleanCode,
        name: matched.name,
        status: 'out_of_stock',
        time: Date.now()
      })
      message.error({
        content: `"${matched.name}" is out of stock in store!`,
        key: 'barcode-scan-msg',
        duration: 3
      })
      return
    }

    // Ask for the price first if the item has several prices, then open the Quantity / Weight window.
    // Count items scanned a 2nd time are pre-incremented (+1) so scanning twice adds 2 pcs cleanly.
    playScanBeep('success')
    startBillingItem(matched, true)
    setLastScannedInfo({
      barcode: cleanCode,
      name: `${matched.name} (${formatCurrency(matched.price)}/${matched.unit || 'pcs'})`,
      status: 'added',
      time: Date.now()
    })
  }

  // Save new product scanned on POS and immediately add it to the active bill
  const handleQuickAddScannedProduct = async (values: any) => {
    if (!currentShop || isCashier) return
    setQuickAddSaving(true)
    try {
      const selCat = categories.find((c) => c.id === values.category_id)
      const cleanBarcode = sanitizeBarcode(values.barcode)
      const unit = values.unit || 'pcs'
      const price = Number(values.price) || 0
      const costPrice = Number(values.cost_price) || 0
      const trackInventory = Boolean(values.track_inventory)
      const initialStock = trackInventory ? Math.max(1, Number(values.initial_stock) || 10) : 0
      const billQty = Math.max(1, Number(values.bill_qty) || 1)
      const autoImg = getAutoMatchedProductImage(values.name, selCat?.name)

      const created = await productsApi.create({
        categoryId: values.category_id,
        name: values.name.trim(),
        description: '',
        price,
        costPrice,
        barcode: cleanBarcode,
        itemCode: cleanBarcode,
        unit,
        trackInventory,
        initialStock,
        imagePath: autoImg,
        minStockAlert: 5,
        shopId: currentShop.id,
        shop_id: currentShop.id,
        priceVariants: parsePriceVariants(quickAddPriceVariants)
      })

      const updatedProds = await loadMenuData()
      const normalizedCreated =
        updatedProds?.find((p) => p.id === created.id || barcodesMatch(p.barcode, cleanBarcode) || barcodesMatch(p.item_code, cleanBarcode)) ||
        normalizeProduct(
          {
            ...created,
            id: created.id,
            name: values.name.trim(),
            price,
            cost_price: costPrice,
            barcode: cleanBarcode,
            item_code: cleanBarcode,
            unit,
            track_inventory: trackInventory,
            current_stock: initialStock,
            category_id: values.category_id,
            category_name: selCat?.name,
            category_color: selCat?.color,
            image_path: autoImg,
            price_variants: parsePriceVariants(quickAddPriceVariants)
          },
          currentShop.id
        )

      setProducts((prev) => {
        const next = prev.some((p) => p.id === normalizedCreated.id)
          ? prev.map((p) => (p.id === normalizedCreated.id ? normalizedCreated : p))
          : [normalizedCreated, ...prev]
        productsRef.current = next
        return next
      })
      window.dispatchEvent(new CustomEvent('pos:products-updated'))

      // Add directly to the active bill
      addItem(normalizedCreated, billQty, false)
      playScanBeep('success')
      setIsQuickAddOpen(false)
      setLastScannedInfo({
        barcode: cleanBarcode,
        name: `${normalizedCreated.name} (Qty: ${billQty} × ${formatCurrency(price)})`,
        status: 'added',
        time: Date.now()
      })
      message.success(
        `"${normalizedCreated.name}" (Barcode: ${cleanBarcode}) created and added to cart!`
      )
    } catch (err: any) {
      console.error('Quick add product failed:', err)
      message.error(err.message || 'Failed to create scanned product')
    } finally {
      setQuickAddSaving(false)
    }
  }

  // Open quantity/weight selection when user clicks a cart item to edit
  const handleEditCartItem = (item: CartItemType) => {
    const catalogProduct = products.find((p) => p.id === item.product_id)
    const lineKey = getLineKey(item)
    if (catalogProduct && (lineKey !== item.product_id || item.price_label)) {
      // Keep the price this line was billed at
      const isOwnLine = lineKey !== item.product_id
      const lineProduct: Product = isOwnLine
        ? ({
            ...catalogProduct,
            price: item.unit_price,
            cost_price: item.cost_price,
            fixed_price_option: true,
            cart_line_key: lineKey,
            price_option_label: item.price_label
          } as any)
        : ({
            ...catalogProduct,
            cart_line_key: lineKey,
            price_option_label: item.price_label,
            preferred_batch_id: item.batch_id
          } as any)
      openQtyModalForLine(lineProduct, false)
      return
    }
    const matchedProduct = catalogProduct || {
      id: item.product_id,
      shop_id: item.shop_id,
      name: item.product_name,
      price: item.unit_price,
      cost_price: item.cost_price,
      unit: item.unit || 'pcs',
      track_inventory: item.track_inventory ?? false,
      is_active: true,
      current_stock: item.current_stock,
      image_path: item.image_path,
      barcode: item.barcode
    }
    setSelectedProduct(matchedProduct)
    setSelectedInitialQty(item.quantity)
    setIsQtyModalOpen(true)
  }

  // On quantity/weight/price confirmed from modal
  const handleConfirmQuantity = (product: Product, quantity: number, customSubtotal?: number) => {
    // The modal may have seen stock reduced by other price lines; the cart store needs the real store stock
    const catalogProduct = productsRef.current.find((p) => p.id === product.id)
    const productForCart: Product =
      catalogProduct && product.track_inventory
        ? { ...product, current_stock: catalogProduct.current_stock }
        : product
    // Replace quantity in cart with the confirmed value and optional exact subtotal
    addItem(productForCart, quantity, true, customSubtotal)
    setLastScannedInfo({
      barcode: product.barcode || product.item_code || String(product.id),
      name: `${product.name} (Qty: ${quantity} ${product.unit || 'pcs'} × ${formatCurrency(product.price)})`,
      status: 'added',
      time: Date.now()
    })
  }

  // Global POS Keyboard Shortcuts (F1: Help, F2: Search, F3: Discount, F4: Pay, F9: Clear Cart)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't trigger global actions if sub-modals are open
      if (
        isQtyModalOpen ||
        pricePicker ||
        isPaymentOpen ||
        isDiscountOpen ||
        isReceiptOpen ||
        isShortcutsOpen ||
        isQuickAddOpen
      ) {
        return
      }

      const activeTag = (document.activeElement?.tagName || '').toLowerCase()
      const isInputActive = activeTag === 'input' || activeTag === 'textarea'

      // ── Multi-bill shortcuts ──
      // F8: start a new bill for another customer
      if (e.key === 'F8') {
        e.preventDefault()
        const created = useCartStore.getState().newBill()
        if (created) {
          message.success(`Bill ${created.number} started. Previous bill is kept safely.`, 1.5)
          window.dispatchEvent(new CustomEvent('pos:focus-search'))
        } else {
          message.warning(`Maximum ${MAX_OPEN_BILLS} bills can be open at once. Finish or remove a bill first.`)
        }
        return
      }
      // F7: cycle to the next open bill
      if (e.key === 'F7') {
        e.preventDefault()
        const store = useCartStore.getState()
        const open = store.getOpenBills()
        if (open.length > 1) {
          const idx = open.findIndex((b) => b.id === store.activeBillId)
          store.switchBill(open[(idx + 1) % open.length].id)
        }
        return
      }
      // Ctrl+1..9 / Ctrl+0: jump to bill tab by position
      if (e.ctrlKey && !e.altKey && !e.shiftKey && /^[0-9]$/.test(e.key)) {
        e.preventDefault()
        const position = e.key === '0' ? 9 : Number(e.key) - 1
        const open = useCartStore.getState().getOpenBills()
        if (open[position]) useCartStore.getState().switchBill(open[position].id)
        return
      }

      // F1 or Ctrl+H: Help & Shortcuts Guide
      if (e.key === 'F1' || (e.ctrlKey && (e.key === 'h' || e.key === 'H')) || (!isInputActive && e.key === '?')) {
        e.preventDefault()
        setIsShortcutsOpen(true)
      }
      // F2 or Ctrl+K: Focus Product Search
      else if (e.key === 'F2' || (e.ctrlKey && (e.key === 'k' || e.key === 'K'))) {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('pos:focus-search'))
      }
      // F3 or Ctrl+D or Alt+D: Discount
      else if (
        e.key === 'F3' ||
        (e.ctrlKey && (e.key === 'd' || e.key === 'D')) ||
        (e.altKey && (e.key === 'd' || e.key === 'D'))
      ) {
        e.preventDefault()
        if (cartItems.length > 0) {
          setIsDiscountOpen(true)
        } else {
          message.warning('Please add items to cart before applying discount.')
        }
      }
      // F4 or Alt+P or Alt+C or Ctrl+Enter: Pay & Checkout
      else if (
        e.key === 'F4' ||
        (e.altKey && (e.key === 'p' || e.key === 'P')) ||
        (e.altKey && (e.key === 'c' || e.key === 'C')) ||
        (e.ctrlKey && e.key === 'Enter')
      ) {
        e.preventDefault()
        if (cartItems.length > 0) {
          const stockViolations = cartItems.filter(
            (i) => i.track_inventory && i.current_stock !== undefined && i.quantity > i.current_stock
          )
          if (stockViolations.length > 0) {
            message.error('Cart quantity exceeds available store stock!')
            return
          }
          setIsPaymentOpen(true)
        } else {
          message.warning('Cart is empty. Please select or add items before checkout.')
        }
      }
      // F9 or Ctrl+Delete or Alt+X or Ctrl+Backspace: Clear Cart
      else if (
        e.key === 'F9' ||
        (e.ctrlKey && e.key === 'Delete') ||
        (e.altKey && (e.key === 'x' || e.key === 'X')) ||
        (e.ctrlKey && e.key === 'Backspace')
      ) {
        e.preventDefault()
        if (cartItems.length > 0) {
          clearCart()
          message.info('Cart cleared.')
        } else {
          message.info('Cart is already empty.')
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    isQtyModalOpen,
    pricePicker,
    isPaymentOpen,
    isDiscountOpen,
    isReceiptOpen,
    isShortcutsOpen,
    isQuickAddOpen,
    cartItems,
    clearCart
  ])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%', overflow: 'hidden' }}>
      {/* Open bills: serve several customers at once */}
      <BillTabs />

    <div style={{ display: 'flex', flex: 1, minHeight: 0, width: '100%', overflow: 'hidden' }}>
      {/* Left Product Catalog Grid */}
      <ProductGrid
        products={products}
        categories={categories}
        onAddToCart={handleProductSelect}
        onBarcodeScan={handleBarcodeScan}
        lastScannedInfo={lastScannedInfo}
        isLoading={isLoading}
        scannerEnabled={!isQtyModalOpen && !pricePicker && !isPaymentOpen && !isDiscountOpen && !isReceiptOpen && !isShortcutsOpen}
      />

      {/* Right Active Bill Cart Panel */}
      <Cart
        onOpenPaymentModal={() => setIsPaymentOpen(true)}
        onOpenDiscountModal={() => setIsDiscountOpen(true)}
        onEditItem={handleEditCartItem}
      />
    </div>

      {/* Interactive Weight & Quantity Dialog (mounted only while open so hooks & state always reset cleanly) */}
      {isQtyModalOpen && selectedProduct && (
        <ProductQuantityModal
          isOpen={isQtyModalOpen}
          product={selectedProduct}
          currentCartQuantity={selectedInitialQty}
          onClose={() => {
            setIsQtyModalOpen(false)
            setSelectedProduct(null)
            ;(document.activeElement as HTMLElement)?.blur?.()
          }}
          onConfirm={handleConfirmQuantity}
          onScanDifferentBarcode={(code) => handleBarcodeScan(code)}
          onChangePrice={
            (selectedProduct as any).price_option_label
              ? () => {
                  const base = productsRef.current.find((p) => p.id === selectedProduct.id)
                  setIsQtyModalOpen(false)
                  setSelectedProduct(null)
                  if (base) startBillingItem(base, false)
                }
              : undefined
          }
        />
      )}

      {/* Multi-price items: choose the exact price before entering quantity */}
      {pricePicker && (
        <PricePickerModal
          product={pricePicker.product}
          options={pricePicker.options}
          initialKey={pricePicker.initialKey}
          onSelect={handlePricePicked}
          onClose={() => {
            setPricePicker(null)
            ;(document.activeElement as HTMLElement)?.blur?.()
          }}
        />
      )}

      {/* Quick-Add Unknown Scanned Barcode Modal on POS Screen */}
      <Modal
        open={!isCashier && isQuickAddOpen}
        onCancel={() => setIsQuickAddOpen(false)}
        onOk={() => quickAddForm.submit()}
        confirmLoading={quickAddSaving}
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                background: '#f0fdf4',
                border: '1px solid #bbf7d0',
                color: '#16a34a',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <Barcode size={18} />
            </div>
            <div>
              <div style={{ fontSize: 15, fontWeight: 800, color: '#0f172a' }}>
                New Barcode Scanned — Quick Add & Bill
              </div>
              <div style={{ fontSize: 11.5, color: '#64748b', fontWeight: 500 }}>
                Add new product to catalog and directly add to current bill
              </div>
            </div>
          </div>
        }
        okText="Save Product & Add to Bill"
        okButtonProps={{
          icon: <Plus size={15} />,
          style: {
            background: '#16a34a',
            borderColor: '#16a34a',
            fontWeight: 700,
            height: 38,
            borderRadius: 8,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6
          }
        }}
        cancelButtonProps={{ style: { height: 38, borderRadius: 8 } }}
        centered
        width={500}
      >
        <Form
          form={quickAddForm}
          layout="vertical"
          onFinish={handleQuickAddScannedProduct}
          style={{ paddingTop: 8 }}
        >
          <Form.Item
            name="barcode"
            label={<span style={{ fontWeight: 600, fontSize: 12.5, color: '#334155' }}>Scanned Barcode / Item Code</span>}
            rules={[{ required: true, message: 'Barcode is required' }]}
            style={{ marginBottom: 12 }}
          >
            <Input
              data-barcode-input="true"
              size="large"
              style={{
                borderRadius: 8,
                fontFamily: 'ui-monospace, monospace',
                fontWeight: 700,
                background: '#f0fdf4',
                borderColor: '#86efac',
                color: '#15803d'
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  quickNameInputRef.current?.focus?.()
                }
              }}
            />
          </Form.Item>

          <Form.Item
            name="name"
            label={<span style={{ fontWeight: 600, fontSize: 12.5, color: '#334155' }}>Product Name</span>}
            rules={[{ required: true, message: 'Please enter product name' }]}
            style={{ marginBottom: 12 }}
          >
            <Input
              ref={quickNameInputRef}
              placeholder="e.g. Munchee Super Cream Cracker 190g"
              size="large"
              style={{ borderRadius: 8, fontWeight: 500 }}
            />
          </Form.Item>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
            <Form.Item
              name="price"
              label={<span style={{ fontWeight: 600, fontSize: 12.5, color: '#334155' }}>Selling Price (Rs.)</span>}
              rules={[{ required: true, message: 'Enter selling price' }]}
              style={{ marginBottom: 0 }}
            >
              <InputNumber
                min={1}
                step={10}
                placeholder="e.g. 250"
                size="large"
                style={{ width: '100%', borderRadius: 8, fontWeight: 600 }}
              />
            </Form.Item>

            <Form.Item
              name="cost_price"
              label={<span style={{ fontWeight: 600, fontSize: 12.5, color: '#64748b' }}>Cost Price (Rs. - Optional)</span>}
              style={{ marginBottom: 0 }}
            >
              <InputNumber
                min={0}
                step={10}
                placeholder="e.g. 200"
                size="large"
                style={{ width: '100%', borderRadius: 8 }}
              />
            </Form.Item>
          </div>

          <MultiPriceEditor
            variants={quickAddPriceVariants}
            onChange={setQuickAddPriceVariants}
            compact
            baseSellingPrice={Number(quickAddForm.getFieldValue('price')) || 0}
          />

          <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: 12, marginBottom: 12 }}>
            <Form.Item
              name="category_id"
              label={<span style={{ fontWeight: 600, fontSize: 12.5, color: '#334155' }}>Category</span>}
              rules={[{ required: true, message: 'Select category' }]}
              style={{ marginBottom: 0 }}
            >
              <Select
                size="large"
                style={{ borderRadius: 8 }}
                options={categories.map((c) => ({ value: c.id, label: c.name }))}
              />
            </Form.Item>

            <Form.Item
              name="unit"
              label={<span style={{ fontWeight: 600, fontSize: 12.5, color: '#334155' }}>Unit</span>}
              initialValue="pcs"
              style={{ marginBottom: 0 }}
            >
              <Select
                size="large"
                showSearch
                optionFilterProp="label"
                style={{ borderRadius: 8 }}
                options={PRODUCT_UNITS.map((u) => ({ value: u.value, label: u.label }))}
              />
            </Form.Item>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '10px 12px',
              borderRadius: 8,
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              marginBottom: 12
            }}
          >
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 600, color: '#334155' }}>
                Track Inventory
              </div>
              <div style={{ fontSize: 11, color: '#64748b' }}>
                Optional: Turn ON to deduct stock on each sale
              </div>
            </div>
            <Form.Item name="track_inventory" valuePropName="checked" initialValue={false} noStyle>
              <Switch />
            </Form.Item>
          </div>

          <Form.Item noStyle shouldUpdate={(prev, cur) => prev.track_inventory !== cur.track_inventory}>
            {({ getFieldValue }) => {
              const trackingOn = Boolean(getFieldValue('track_inventory'))
              return (
                <div style={{ display: 'grid', gridTemplateColumns: trackingOn ? '1fr 1fr' : '1fr', gap: 12, marginBottom: 8 }}>
                  {trackingOn && (
                    <Form.Item
                      name="initial_stock"
                      label={<span style={{ fontWeight: 600, fontSize: 12.5, color: '#334155' }}>Initial Store Stock</span>}
                      initialValue={20}
                      style={{ marginBottom: 0 }}
                    >
                      <InputNumber min={1} size="large" style={{ width: '100%', borderRadius: 8, fontWeight: 600 }} />
                    </Form.Item>
                  )}

                  <Form.Item
                    name="bill_qty"
                    label={<span style={{ fontWeight: 600, fontSize: 12.5, color: '#16a34a' }}>Add to Bill (Now)</span>}
                    initialValue={1}
                    style={{ marginBottom: 0 }}
                  >
                    <InputNumber min={1} size="large" style={{ width: '100%', borderRadius: 8, fontWeight: 700 }} />
                  </Form.Item>
                </div>
              )
            }}
          </Form.Item>
        </Form>
      </Modal>

      {/* Quick Discount Modal */}
      <DiscountModal
        isOpen={isDiscountOpen}
        onClose={() => setIsDiscountOpen(false)}
      />

      {/* Payment & Checkout Modal */}
      <PaymentModal
        isOpen={isPaymentOpen}
        onClose={() => setIsPaymentOpen(false)}
        onOrderCompleted={(order) => {
          setCompletedOrder(order)
          setIsReceiptOpen(true)
          loadMenuData() // Refresh stock count
        }}
      />

      {/* Thermal Receipt Preview Modal */}
      <ReceiptModal
        isOpen={isReceiptOpen}
        onClose={() => {
          setIsReceiptOpen(false)
          setCompletedOrder(null)
          ;(document.activeElement as HTMLElement)?.blur?.()
        }}
        orderData={completedOrder}
      />

      {/* Keyboard Shortcuts Help Modal */}
      <KeyboardShortcutsModal
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />
    </div>
  )
}
