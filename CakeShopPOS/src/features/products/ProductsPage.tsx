import React, { useState, useEffect, useMemo, useRef } from 'react'
import {
  Plus,
  ShoppingBag,
  Edit3,
  Package2,
  AlertTriangle,
  CheckCircle2,
  Barcode,
  Trash2,
  Layers,
  Sparkles,
  Scan,
  Percent
} from 'lucide-react'
import { Modal, Form, Input, InputNumber, Select, Switch, message, Popconfirm } from 'antd'
import { Product, Category, normalizeProduct, normalizeCategory } from '../../types/product'
import { productsApi } from '../../api/productsApi'
import { categoriesApi } from '../../api/categoriesApi'
import { useAppStore } from '../../store/appStore'
import { formatCurrency, formatProductName } from '../../lib/formatters'
import { PRODUCT_UNITS, isMeasurableUnit, isSmallSubUnit, getMeasureLabels } from '../../lib/units'
import { generateCategoryItemCode } from '../../lib/skuGenerator'
import { getAutoMatchedProductImage, getProductImageSrc } from '../../lib/imageHelper'
import { RefreshButton } from '../../components/RefreshButton'
import { ProductCardItem } from './ProductCardItem'
import { ProductImagePicker } from './ProductImagePicker'
import { InventoryFilters } from '../inventory/InventoryFilters'
import { ItemDiscountModal } from '../inventory/ItemDiscountModal'
import { useBarcodeScanner, playScanBeep } from '../../hooks/useBarcodeScanner'
import { sanitizeBarcode, findProductByBarcode } from '../../lib/barcodeHelper'
import {
  type ProductDiscountTier,
  parseDiscountTiers,
  formatTierPill,
  formatDiscountSummaryText
} from '../../lib/discountHelper'
import {
  type ProductPriceVariant,
  parsePriceVariants,
  getSelectablePricesForProduct
} from '../../lib/priceVariantsHelper'
import { MultiPriceEditor } from '../../components/MultiPriceEditor'

export const ProductsPage: React.FC = () => {
  const currentShop = useAppStore((state) => state.currentShop)
  const currentUser = useAppStore((state) => state.currentUser)
  const isCashier = (currentUser?.role || 'cashier') === 'cashier'
  const [products, setProducts] = useState<Product[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState<string>('all')
  const [stockFilter, setStockFilter] = useState<'all' | 'in_stock' | 'low_stock' | 'out_of_stock'>('all')
  const [sortBy, setSortBy] = useState<'name_asc' | 'name_desc' | 'price_asc' | 'price_desc' | 'stock_asc' | 'stock_desc'>('name_asc')
  const [viewMode] = useState<'cards' | 'table'>('table')
  const [currentPage, setCurrentPage] = useState<number>(1)
  const [pageSize, setPageSize] = useState<number>(30)

  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingProduct, setEditingProduct] = useState<Product | null>(null)
  const [prodStockWeightMode, setProdStockWeightMode] = useState<'kg' | 'g'>('kg')
  const [isLoading, setIsLoading] = useState(false)

  // Live margin preview in Modal
  const [modalSellingPrice, setModalSellingPrice] = useState<number>(0)
  const [modalCostPrice, setModalCostPrice] = useState<number>(0)
  const [modalDiscountType, setModalDiscountType] = useState<string>('NONE')
  const [modalDiscountTiers, setModalDiscountTiers] = useState<ProductDiscountTier[]>([])
  const [modalPriceVariants, setModalPriceVariants] = useState<ProductPriceVariant[]>([])
  const [isModalTierBuilderOpen, setIsModalTierBuilderOpen] = useState<boolean>(false)
  const [quickDiscountProduct, setQuickDiscountProduct] = useState<Product | null>(null)
  const [barcodeScannedHighlight, setBarcodeScannedHighlight] = useState<boolean>(false)
  const hasScannedBarcodeRef = useRef<boolean>(false)
  const nameInputRef = useRef<any>(null)
  const barcodeInputRef = useRef<any>(null)

  const [form] = Form.useForm()

  const loadData = async () => {
    if (!currentShop) return
    setIsLoading(true)
    try {
      const [rawProds, rawCats] = await Promise.all([
        productsApi.getAll(true, currentShop.id).catch(() => []),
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
      setCategories(cats)
    } catch (err) {
      console.error('Failed to load products:', err)
      message.error('Failed to load product catalog from server')
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [currentShop?.id])

  // Reload when Nexi (AI assistant) saves a change. No deps: always uses the latest loadData.
  useEffect(() => {
    const onNexiChange = () => { loadData() }
    window.addEventListener('nexi:data-changed', onNexiChange)
    return () => window.removeEventListener('nexi:data-changed', onNexiChange)
  })

  const handleOpenModal = (product?: Product, scannedBarcode?: string) => {
    if (isCashier) {
      message.warning('Only Owner or Manager can add or edit products.')
      return
    }
    setBarcodeScannedHighlight(Boolean(scannedBarcode))
    hasScannedBarcodeRef.current = Boolean(scannedBarcode)

    if (product) {
      setEditingProduct(product)
      setModalSellingPrice(product.price || 0)
      setModalCostPrice(product.cost_price || 0)
      const pDiscType = product.discount_type || (product as any).discountType || 'NONE'
      const pDiscTiers = parseDiscountTiers(product.discount_tiers ?? (product as any).discountTiers)
      setModalDiscountType(pDiscType === 'NONE' && pDiscTiers.length > 0 ? 'QTY_TIERS' : pDiscType)
      setModalDiscountTiers(pDiscTiers)
      setModalPriceVariants(parsePriceVariants(product.price_variants ?? (product as any).priceVariants))
      setProdStockWeightMode(product.unit?.toLowerCase() === 'g' ? 'g' : 'kg')

      form.setFieldsValue({
        name: product.name,
        category_id: product.category_id,
        barcode: scannedBarcode || product.barcode,
        price: product.price,
        cost_price: product.cost_price || 0,
        unit: product.unit || 'pcs',
        track_inventory: Boolean(product.track_inventory),
        discount_type: pDiscType,
        discount_value: product.discount_value !== undefined ? Number(product.discount_value) : ((product as any).discountValue !== undefined ? Number((product as any).discountValue) : 0),
        discount_min_qty: product.discount_min_qty !== undefined ? Number(product.discount_min_qty) : ((product as any).discountMinQty !== undefined ? Number((product as any).discountMinQty) : 1),
        discount_label: product.discount_label || (product as any).discountLabel || '',
        description: product.description || '',
        image_path: product.image_path || (product as any).imagePath || undefined
      })
    } else {
      setEditingProduct(null)
      setModalSellingPrice(0)
      setModalCostPrice(0)
      setModalDiscountType('NONE')
      setModalDiscountTiers([])
      setModalPriceVariants([])
      setProdStockWeightMode('kg')
      form.resetFields()

      const initialCat = categories[0]
      const autoCode = scannedBarcode || generateCategoryItemCode(initialCat, products)

      form.setFieldsValue({
        category_id: initialCat?.id || undefined,
        barcode: autoCode,
        track_inventory: false,
        unit: 'pcs',
        price: 0,
        cost_price: 0,
        discount_type: 'NONE',
        discount_value: 0,
        discount_min_qty: 1,
        discount_label: '',
        initial_stock: 10,
        initial_stock_kg: 1,
        initial_stock_g: 0,
        image_path: undefined
      })
    }
    setIsModalOpen(true)
    setTimeout(() => {
      nameInputRef.current?.focus?.()
    }, 100)
  }

  const applyScannedOrTypedBarcode = async (rawBarcode: string) => {
    const scannedCode = sanitizeBarcode(rawBarcode)
    if (!scannedCode) return

    let existing = findProductByBarcode(products, scannedCode)
    if (!existing && currentShop?.id) {
      try {
        const dbMatch = await productsApi.getByBarcode(scannedCode, currentShop.id)
        if (dbMatch && dbMatch.id) {
          existing = normalizeProduct(dbMatch, currentShop.id)
        }
      } catch {
        // Fallback miss handled as new barcode
      }
    }

    playScanBeep('success')
    hasScannedBarcodeRef.current = true
    setBarcodeScannedHighlight(true)

    if (existing) {
      setEditingProduct(existing)
      setModalSellingPrice(existing.price || 0)
      setModalCostPrice(existing.cost_price || 0)
      const pDiscType = existing.discount_type || (existing as any).discountType || 'NONE'
      const pDiscTiers = parseDiscountTiers(existing.discount_tiers ?? (existing as any).discountTiers)
      setModalDiscountType(pDiscType === 'NONE' && pDiscTiers.length > 0 ? 'QTY_TIERS' : pDiscType)
      setModalDiscountTiers(pDiscTiers)
      setModalPriceVariants(parsePriceVariants(existing.price_variants ?? (existing as any).priceVariants))
      setProdStockWeightMode(existing.unit?.toLowerCase() === 'g' ? 'g' : 'kg')

      form.setFieldsValue({
        name: existing.name,
        category_id: existing.category_id,
        barcode: existing.barcode || existing.item_code || scannedCode,
        price: existing.price,
        cost_price: existing.cost_price || 0,
        unit: existing.unit || 'pcs',
        track_inventory: Boolean(existing.track_inventory),
        discount_type: pDiscType,
        discount_value:
          existing.discount_value !== undefined
            ? Number(existing.discount_value)
            : (existing as any).discountValue !== undefined
            ? Number((existing as any).discountValue)
            : 0,
        discount_min_qty:
          existing.discount_min_qty !== undefined
            ? Number(existing.discount_min_qty)
            : (existing as any).discountMinQty !== undefined
            ? Number((existing as any).discountMinQty)
            : 1,
        discount_label: existing.discount_label || (existing as any).discountLabel || '',
        description: existing.description || '',
        image_path: existing.image_path || (existing as any).imagePath || undefined
      })

      message.success({
        content: `✓ Existing product "${existing.name}" found — details auto-filled!`,
        key: 'product-barcode-scan',
        duration: 3
      })
      return
    }

    const curName = String(form.getFieldValue('name') || '')
    const cleanedName = curName.endsWith(scannedCode)
      ? curName.slice(0, curName.length - scannedCode.length).trim()
      : curName

    form.setFieldsValue({
      barcode: scannedCode,
      ...(cleanedName !== curName ? { name: cleanedName } : {})
    })
    message.success({
      content: `✓ Barcode Scanned: ${scannedCode}`,
      key: 'product-barcode-scan',
      duration: 2.5
    })
    setTimeout(() => {
      const updatedName = form.getFieldValue('name')
      if (!updatedName || !String(updatedName).trim()) {
        nameInputRef.current?.focus?.()
      }
    }, 60)
  }

  // Listen for hardware barcode scanner on Products Page (both when Modal is open or closed)
  useBarcodeScanner(
    async (rawBarcode) => {
      const scannedCode = sanitizeBarcode(rawBarcode)
      if (!scannedCode) return

      if (isCashier) {
        setSearchQuery(scannedCode)
        return
      }

      if (isModalOpen) {
        await applyScannedOrTypedBarcode(scannedCode)
        return
      }

      // Modal is closed: check if barcode already exists in catalog (and live DB)
      let existing = findProductByBarcode(products, scannedCode)
      if (!existing && currentShop?.id) {
        try {
          const dbMatch = await productsApi.getByBarcode(scannedCode, currentShop.id)
          if (dbMatch && dbMatch.id) {
            existing = normalizeProduct(dbMatch, currentShop.id)
          }
        } catch {}
      }

      playScanBeep('success')
      if (existing) {
        message.info({
          content: `Barcode "${scannedCode}" already exists for "${existing.name}". Opened for editing.`,
          key: 'product-barcode-scan',
          duration: 3
        })
        handleOpenModal(existing)
      } else {
        message.success({
          content: `✓ Barcode "${scannedCode}" scanned! Enter product name and price.`,
          key: 'product-barcode-scan',
          duration: 3
        })
        handleOpenModal(undefined, scannedCode)
      }
    },
    { captureInInputs: true, minLength: 3 }
  )

  const handleCategoryChangeInForm = (categoryId: string) => {
    const selectedCat = categories.find((c) => c.id === categoryId)
    if (!editingProduct && !hasScannedBarcodeRef.current) {
      const autoCode = generateCategoryItemCode(selectedCat, products)
      form.setFieldsValue({ barcode: autoCode })
    }
  }

  const handleGenerateBarcode = () => {
    if (hasScannedBarcodeRef.current || (editingProduct && editingProduct.barcode)) {
      message.warning('Scanned or existing product barcode is locked and will not be changed.')
      return
    }
    const curCatId = form.getFieldValue('category_id') || categories[0]?.id
    const selectedCat = categories.find((c) => c.id === curCatId)
    const code = generateCategoryItemCode(selectedCat, products)
    hasScannedBarcodeRef.current = false
    setBarcodeScannedHighlight(false)
    form.setFieldsValue({ barcode: code })
    message.success(`Generated code: ${code}`)
  }

  const handleSaveProduct = async (values: any) => {
    if (!currentShop || isCashier) return
    try {
      const selCat = categories.find((c) => c.id === values.category_id)
      const formattedName = formatProductName(values.name)
      const itemCode = values.barcode ? values.barcode.trim() : generateCategoryItemCode(selCat, products)

      const isWeight = isMeasurableUnit(values.unit)
      const isBaseGram = isSmallSubUnit(values.unit)
      let finalInitialStock = Number(values.initial_stock) || 0
      if (isWeight) {
        if (values.initial_stock_kg !== undefined || values.initial_stock_g !== undefined) {
          const kg = Number(values.initial_stock_kg) || 0
          const g = Number(values.initial_stock_g) || 0
          finalInitialStock = isBaseGram ? (kg * 1000 + g) : (kg + g / 1000)
        } else if (isBaseGram) {
          finalInitialStock = prodStockWeightMode === 'kg' ? finalInitialStock * 1000 : finalInitialStock
        } else {
          finalInitialStock = prodStockWeightMode === 'g' ? Math.round((finalInitialStock / 1000) * 1000) / 1000 : finalInitialStock
        }
      }

      // Automatically match image if none was explicitly picked or keep existing
      const finalImagePath = values.image_path || (editingProduct ? (editingProduct.image_path || (editingProduct as any).imagePath) : undefined) || getAutoMatchedProductImage(values.name, selCat?.name)

      const discountType = values.discount_type || 'NONE'
      const discountTiers = discountType === 'QTY_TIERS' ? modalDiscountTiers : []
      const discountValue =
        discountType === 'QTY_TIERS' && discountTiers.length > 0
          ? discountTiers[0].value
          : (Number(values.discount_value) || 0)
      const discountMinQty =
        discountType === 'QTY_TIERS' && discountTiers.length > 0
          ? discountTiers[0].minQty
          : (Number(values.discount_min_qty) || 1)
      const discountLabel = values.discount_label ? values.discount_label.trim() : ''

      const cleanPriceVariants = parsePriceVariants(modalPriceVariants)

      if (editingProduct) {
        await productsApi.update(editingProduct.id, {
          shopId: currentShop.id,
          shop_id: currentShop.id,
          categoryId: values.category_id || undefined,
          name: formattedName,
          description: values.description || '',
          price: Number(values.price) || 0,
          costPrice: Number(values.cost_price) || 0,
          barcode: itemCode,
          unit: values.unit || 'pcs',
          trackInventory: Boolean(values.track_inventory),
          imagePath: finalImagePath,
          isActive: true,
          discountType,
          discountValue,
          discountMinQty,
          discountLabel,
          discountTiers,
          priceVariants: cleanPriceVariants
        })
        message.success('Product details updated successfully via Backend API!')
      } else {
        await productsApi.create({
          categoryId: values.category_id,
          name: formattedName,
          description: values.description || '',
          price: Number(values.price) || 0,
          costPrice: Number(values.cost_price) || 0,
          barcode: itemCode,
          unit: values.unit || 'pcs',
          trackInventory: Boolean(values.track_inventory),
          initialStock: finalInitialStock,
          imagePath: finalImagePath,
          minStockAlert: 5,
          shopId: currentShop.id,
          shop_id: currentShop.id,
          discountType,
          discountValue,
          discountMinQty,
          discountLabel,
          discountTiers,
          priceVariants: cleanPriceVariants
        })
        message.success(`Product "${values.name}" (Code: ${itemCode}) created via Backend API!`)
      }

      setIsModalOpen(false)
      await loadData()
      window.dispatchEvent(new CustomEvent('pos:products-updated'))
    } catch (err: any) {
      console.error('Failed to save product:', err)
      message.error(err.message || 'Failed to save product')
    }
  }

  const handleDeleteProduct = async (product: Product) => {
    if (isCashier) return
    if (!currentShop) return
    try {
      await productsApi.delete(product.id)
      message.success(`Product "${product.name}" removed successfully`)
      await loadData()
    } catch (err: any) {
      console.error('Failed to remove product:', err)
      message.error(err.message || 'Failed to remove product')
    }
  }

  // Summary Metrics
  const totalCount = products.length
  const inStockCount = products.filter(p => !p.track_inventory || (p.current_stock ?? 0) > 5).length
  const lowStockCount = products.filter(p => p.track_inventory && (p.current_stock ?? 0) <= 5 && (p.current_stock ?? 0) > 0).length
  const outOfStockCount = products.filter(p => p.track_inventory && (p.current_stock ?? 0) <= 0).length

  // Filtering & Sorting
  const filteredProducts = useMemo(() => {
    return products
      .filter((p) => {
        // Exclude inactive / deleted products
        if (p.is_active === false || (p.is_active as any) === 0 || (p as any).isActive === false) return false

        // Search query
        const matchSearch =
          searchQuery === '' ||
          p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          (p.barcode && p.barcode.toLowerCase().includes(searchQuery.toLowerCase())) ||
          (p.category_name && p.category_name.toLowerCase().includes(searchQuery.toLowerCase()))

        // Category filter
        const matchCat = selectedCategory === 'all' || p.category_id === selectedCategory

        // Stock status filter
        let matchStock = true
        if (stockFilter === 'in_stock') {
          matchStock = !p.track_inventory || (p.current_stock ?? 0) > 5
        } else if (stockFilter === 'low_stock') {
          matchStock = Boolean(p.track_inventory && (p.current_stock ?? 0) <= 5 && (p.current_stock ?? 0) > 0)
        } else if (stockFilter === 'out_of_stock') {
          matchStock = Boolean(p.track_inventory && (p.current_stock ?? 0) <= 0)
        }

        return matchSearch && matchCat && matchStock
      })
      .sort((a, b) => {
        if (sortBy === 'name_asc') return a.name.localeCompare(b.name)
        if (sortBy === 'name_desc') return b.name.localeCompare(a.name)
        if (sortBy === 'price_asc') return a.price - b.price
        if (sortBy === 'price_desc') return b.price - a.price
        if (sortBy === 'stock_asc') return (a.current_stock ?? 0) - (b.current_stock ?? 0)
        if (sortBy === 'stock_desc') return (b.current_stock ?? 0) - (a.current_stock ?? 0)
        return 0
      })
  }, [products, searchQuery, selectedCategory, stockFilter, sortBy])

  useEffect(() => {
    setCurrentPage(1)
  }, [searchQuery, selectedCategory, stockFilter, sortBy, pageSize])

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / pageSize))
  const paginatedProducts = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filteredProducts.slice(start, start + pageSize)
  }, [filteredProducts, currentPage, pageSize])

  // Category counts for pills
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    products.forEach(p => {
      const catId = p.category_id || 'uncategorized'
      counts[catId] = (counts[catId] || 0) + 1
    })
    return counts
  }, [products])

  // Margin calculation for modal
  const profitAmt = modalSellingPrice - modalCostPrice
  const marginPct = modalSellingPrice > 0 ? ((profitAmt / modalSellingPrice) * 100).toFixed(1) : '0.0'

  return (
    <div className="page-container" style={{ padding: '18px 24px', gap: 16 }}>
      {/* ── Page Header ── */}
      <div className="page-header" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
        <div style={{ minWidth: 260, flex: '1 1 auto' }}>
          <div className="page-title" style={{ fontSize: 20 }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 12,
                background: 'linear-gradient(135deg, #dcfce7 0%, #bbf7d0 100%)',
                color: '#15803d',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 2px 6px rgba(22, 163, 74, 0.12)',
                border: '1px solid #86efac'
              }}
            >
              <ShoppingBag size={20} />
            </div>
            <span>Product Catalog & Pricing</span>
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: 'var(--primary-dark)',
                background: 'var(--primary-bg)',
                border: '1px solid var(--primary-muted)',
                padding: '2px 8px',
                borderRadius: 99,
                marginLeft: 4
              }}
            >
              {products.length} Products
            </span>
          </div>
          <div className="page-subtitle" style={{ marginTop: 4 }}>
            Manage products, prices, barcodes, units, and profit margins · <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>{currentShop?.name || 'Main Branch'}</span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0, flexWrap: 'nowrap' }}>
          {!isCashier && (
            <div
              style={{
                height: 38,
                padding: '0 14px',
                borderRadius: 10,
                background: '#f0fdf4',
                border: '1.5px solid #86efac',
                color: '#15803d',
                fontSize: 12,
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7
              }}
              title="Scan any product barcode with your scanner to automatically open Add / Edit Product"
            >
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#16a34a' }} />
              <Scan size={14} />
              <span>Scan Barcode to Add / Edit</span>
            </div>
          )}

          <RefreshButton onClick={loadData} isLoading={isLoading} />

          {!isCashier ? (
            <button
              onClick={() => handleOpenModal()}
              style={{
                height: 38,
                padding: '0 18px',
                borderRadius: 10,
                fontSize: 13,
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                border: 'none',
                background: 'linear-gradient(135deg, #16a34a 0%, #15803d 100%)',
                color: '#ffffff',
                cursor: 'pointer',
                boxShadow: '0 2px 8px rgba(22, 163, 74, 0.3)',
                transition: 'all 0.15s ease',
                whiteSpace: 'nowrap',
                flexShrink: 0
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.opacity = '0.92'
                e.currentTarget.style.transform = 'translateY(-1px)'
                e.currentTarget.style.boxShadow = '0 4px 12px rgba(22, 163, 74, 0.4)'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.opacity = '1'
                e.currentTarget.style.transform = 'none'
                e.currentTarget.style.boxShadow = '0 2px 8px rgba(22, 163, 74, 0.3)'
              }}
            >
              <Plus size={16} strokeWidth={2.5} style={{ flexShrink: 0 }} />
              <span style={{ whiteSpace: 'nowrap' }}>Add New Product</span>
            </button>
          ) : (
            <span
              style={{
                height: 36,
                padding: '0 12px',
                borderRadius: 10,
                background: '#f1f5f9',
                border: '1px solid #cbd5e1',
                color: '#475569',
                fontSize: 12,
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center'
              }}
            >
              View Only
            </span>
          )}
        </div>
      </div>

      {/* ── KPI Strip ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 14, flexShrink: 0 }}>
        {/* Total Products */}
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: 14,
            padding: '14px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            boxShadow: '0 1px 3px rgba(0,0,0,0.03)'
          }}
        >
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Total Products
            </div>
            <div style={{ fontSize: 24, fontWeight: 900, color: '#0f172a', marginTop: 2 }}>
              {totalCount}
            </div>
            <div style={{ fontSize: 11, color: '#64748b', fontWeight: 600, marginTop: 1 }}>
              Catalog items
            </div>
          </div>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#0f172a'
            }}
          >
            <Package2 size={22} />
          </div>
        </div>

        {/* In Stock */}
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: 14,
            padding: '14px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            boxShadow: '0 1px 3px rgba(0,0,0,0.03)'
          }}
        >
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#166534', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              In Good Stock
            </div>
            <div style={{ fontSize: 24, fontWeight: 900, color: '#15803d', marginTop: 2 }}>
              {inStockCount}
            </div>
            <div style={{ fontSize: 11, color: '#16a34a', fontWeight: 600, marginTop: 1 }}>
              Ready for sales
            </div>
          </div>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              background: '#f0fdf4',
              border: '1px solid #bbf7d0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#16a34a'
            }}
          >
            <CheckCircle2 size={22} />
          </div>
        </div>

        {/* Low Stock Alerts */}
        <div
          style={{
            background: '#ffffff',
            border: lowStockCount > 0 ? '1px solid #fecaca' : '1px solid #e2e8f0',
            borderRadius: 14,
            padding: '14px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            boxShadow: '0 1px 3px rgba(0,0,0,0.03)'
          }}
        >
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#b91c1c', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Low Stock Warning
            </div>
            <div style={{ fontSize: 24, fontWeight: 900, color: '#dc2626', marginTop: 2 }}>
              {lowStockCount}
            </div>
            <div style={{ fontSize: 11, color: '#ef4444', fontWeight: 600, marginTop: 1 }}>
              ≤ 5 items remaining
            </div>
          </div>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              background: '#fef2f2',
              border: '1px solid #fecaca',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#dc2626'
            }}
          >
            <AlertTriangle size={22} />
          </div>
        </div>

        {/* Categories */}
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: 14,
            padding: '14px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            boxShadow: '0 1px 3px rgba(0,0,0,0.03)'
          }}
        >
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#6b21a8', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Categories
            </div>
            <div style={{ fontSize: 24, fontWeight: 900, color: '#7e22ce', marginTop: 2 }}>
              {categories.length}
            </div>
            <div style={{ fontSize: 11, color: '#9333ea', fontWeight: 600, marginTop: 1 }}>
              Menu groups
            </div>
          </div>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              background: '#faf5ff',
              border: '1px solid #e9d5ff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#9333ea'
            }}
          >
            <Layers size={22} />
          </div>
        </div>
      </div>

      {/* ── Search & Filter Bar ── */}
      <InventoryFilters
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        searchPlaceholder="Search product name, code, barcode, category..."
        stockFilter={stockFilter}
        setStockFilter={setStockFilter}
        sortBy={sortBy}
        setSortBy={setSortBy}
        selectedCategory={selectedCategory}
        setSelectedCategory={setSelectedCategory}
        categories={categories}
        categoryCounts={categoryCounts}
        trackedCount={products.length}
        inStockCount={inStockCount}
        lowStockCount={lowStockCount}
        outOfStockCount={outOfStockCount}
      />

      {/* ── Main Catalog View (Cards Grid or Table) ── */}
      {viewMode === 'cards' ? (
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            paddingRight: 2
          }}
        >
          {filteredProducts.length === 0 ? (
            <div
              style={{
                height: '100%',
                minHeight: 320,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                background: '#ffffff',
                borderRadius: 14,
                border: '1px solid var(--border)',
                padding: 40,
                boxShadow: '0 1px 3px rgba(0,0,0,0.02)'
              }}
            >
              <div
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 16,
                  background: '#f1f5f9',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 12px',
                  color: '#94a3b8'
                }}
              >
                <Package2 size={28} />
              </div>
              <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
                No Products Found
              </div>
              <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4, maxWidth: 360, margin: '4px auto 16px', textAlign: 'center' }}>
                {searchQuery
                  ? `No items matching "${searchQuery}". Try searching with a different term.`
                  : 'No products found matching the current filters. Click "Add New Product" to create one.'}
              </div>
              {searchQuery && (
                <button
                  onClick={() => {
                    setSearchQuery('')
                    setSelectedCategory('all')
                    setStockFilter('all')
                  }}
                  style={{
                    padding: '7px 16px',
                    borderRadius: 8,
                    border: '1px solid var(--border)',
                    background: '#ffffff',
                    color: 'var(--primary)',
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: 'pointer'
                  }}
                >
                  Clear All Filters
                </button>
              )}
            </div>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                gap: 16,
                paddingBottom: 24
              }}
            >
              {paginatedProducts.map((product) => (
                <ProductCardItem
                  key={product.id}
                  product={product}
                  onEdit={handleOpenModal}
                  onDelete={handleDeleteProduct}
                  readOnly={isCashier}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        /* ── Products Table ── */
        <div
          className="data-table"
          style={{
            boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
            borderRadius: 14,
            border: '1px solid var(--border)',
            background: '#ffffff'
          }}
        >
          <div style={{ overflowX: 'auto', flex: 1, display: 'flex', flexDirection: 'column' }}>
            <div className="table-wrap" style={{ flex: 1, overflowY: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                <thead style={{ position: 'sticky', top: 0, zIndex: 10, boxShadow: '0 1px 2px rgba(0,0,0,0.05)' }}>
                  <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                    <th style={{ padding: '13px 18px', width: '32%', fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Product Name
                    </th>
                    <th style={{ padding: '13px 16px', width: '18%', fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Category
                    </th>
                    <th style={{ padding: '13px 16px', width: '16%', fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Item Code / Barcode
                    </th>
                    <th style={{ padding: '13px 16px', width: '14%', fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Selling Price
                    </th>
                    <th style={{ padding: '13px 16px', width: '10%', fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Cost Price
                    </th>
                    {!isCashier && (
                      <th style={{ padding: '13px 18px', textAlign: 'right', width: '10%', fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                        Quick Action
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {paginatedProducts.map((product) => {
                    const isTracked = Boolean(product.track_inventory)
                    const catColor = product.category_color || '#16a34a'

                    return (
                      <tr
                        key={product.id}
                        style={{
                          borderBottom: '1px solid #f1f5f9',
                          transition: 'background 0.12s ease'
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.background = '#f8fafc')}
                        onMouseLeave={(e) => (e.currentTarget.style.background = '#ffffff')}
                      >
                        {/* Product Name + Icon */}
                        <td style={{ padding: '12px 18px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                            <div
                              style={{
                                width: 40,
                                height: 40,
                                borderRadius: 10,
                                background: `${catColor}15`,
                                border: `1px solid ${catColor}30`,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: catColor,
                                fontWeight: 800,
                                fontSize: 14,
                                flexShrink: 0,
                                overflow: 'hidden',
                                position: 'relative'
                              }}
                            >
                              <img
                                src={getProductImageSrc(product.image_path || (product as any).imagePath, product.name, product.category_name) || undefined}
                                alt={product.name}
                                loading="lazy"
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                onError={(e) => {
                                  const imgPath = product.image_path || (product as any).imagePath
                                  const clean = imgPath?.replace(/^\/+/, '') || ''
                                  const cached = typeof window !== 'undefined' ? localStorage.getItem(`pos_img_${clean}`) : null
                                  if (cached && e.currentTarget.src !== cached) {
                                    e.currentTarget.src = cached
                                  } else {
                                    e.currentTarget.style.display = 'none'
                                  }
                                }}
                              />
                              <ShoppingBag size={18} style={{ position: 'absolute', zIndex: 0, opacity: 0.7 }} />
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div
                                style={{
                                  color: '#0f172a',
                                  fontWeight: 700,
                                  fontSize: 14,
                                  lineHeight: 1.3
                                }}
                              >
                                {product.name}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 3 }}>
                                <span style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>
                                  Unit: <strong style={{ color: '#0f172a' }}>{product.unit}</strong>
                                </span>
                                {!isTracked && (
                                  <span style={{ fontSize: 10, background: '#f1f5f9', color: '#64748b', padding: '1px 6px', borderRadius: 4, fontWeight: 700 }}>
                                    Service Item
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* Category */}
                        <td style={{ padding: '12px 16px' }}>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6,
                              padding: '3px 10px',
                              borderRadius: 99,
                              background: `${catColor}12`,
                              border: `1px solid ${catColor}30`,
                              color: catColor,
                              fontSize: 12,
                              fontWeight: 700
                            }}
                          >
                            <span style={{ width: 6, height: 6, borderRadius: '50%', background: catColor }} />
                            {product.category_name || 'General'}
                          </span>
                        </td>

                        {/* Barcode / SKU */}
                        <td style={{ padding: '12px 16px' }}>
                          {product.barcode ? (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, padding: '2px 8px' }}>
                              <Barcode size={13} style={{ color: '#64748b' }} />
                              <span
                                style={{
                                  fontFamily: 'ui-monospace, monospace',
                                  color: '#334155',
                                  fontWeight: 600,
                                  fontSize: 12
                                }}
                              >
                                {product.barcode}
                              </span>
                            </div>
                          ) : (
                            <span style={{ color: '#cbd5e1', fontSize: 12 }}>—</span>
                          )}
                        </td>

                        {/* Selling Price */}
                        <td style={{ padding: '12px 16px' }}>
                          <div style={{ fontWeight: 800, color: '#0f172a', fontSize: 14 }}>
                            {formatCurrency(product.price)}
                          </div>
                          {(() => {
                            const extraOpts = getSelectablePricesForProduct(product).filter(
                              (opt) => Math.abs(opt.price - product.price) >= 0.01
                            )
                            if (extraOpts.length === 0) return null
                            return (
                              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 3 }}>
                                {extraOpts.slice(0, 3).map((opt) => (
                                  <span
                                    key={opt.key}
                                    style={{
                                      fontSize: 10,
                                      fontWeight: 700,
                                      color: '#1d4ed8',
                                      background: '#eff6ff',
                                      border: '1px solid #bfdbfe',
                                      padding: '1px 6px',
                                      borderRadius: 4
                                    }}
                                  >
                                    {formatCurrency(opt.price)}
                                  </span>
                                ))}
                                {extraOpts.length > 3 && (
                                  <span style={{ fontSize: 10, color: '#64748b', fontWeight: 700 }}>
                                    +{extraOpts.length - 3} more
                                  </span>
                                )}
                              </div>
                            )
                          })()}
                          {product.discount_type && product.discount_type !== 'NONE' ? (
                            <div style={{ marginTop: 3 }}>
                              <button
                                type="button"
                                disabled={isCashier}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  if (!isCashier) setQuickDiscountProduct(product)
                                }}
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: 800,
                                  color: '#15803d',
                                  background: '#dcfce7',
                                  border: '1px solid #86efac',
                                  padding: '2px 7px',
                                  borderRadius: 5,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                  cursor: isCashier ? 'default' : 'pointer',
                                  transition: 'all 0.15s ease'
                                }}
                                title={isCashier ? 'Active discount' : 'Click to view or edit discount tabs'}
                              >
                                <Percent size={10} />
                                <span>
                                  {formatDiscountSummaryText({
                                    discountType: product.discount_type,
                                    discountValue: product.discount_value,
                                    discountMinQty: product.discount_min_qty,
                                    discountLabel: product.discount_label,
                                    discountTiers: product.discount_tiers ?? (product as any).discountTiers
                                  }) || 'Discount Active'}
                                </span>
                              </button>
                            </div>
                          ) : !isCashier ? (
                            <div style={{ marginTop: 3 }}>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setQuickDiscountProduct(product)
                                }}
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  color: '#64748b',
                                  background: '#f8fafc',
                                  border: '1px dashed #cbd5e1',
                                  padding: '1px 6px',
                                  borderRadius: 4,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 3,
                                  cursor: 'pointer',
                                  transition: 'all 0.15s ease'
                                }}
                                title="Click to add discount"
                              >
                                <Percent size={9} />
                                <span>Add Discount</span>
                              </button>
                            </div>
                          ) : null}
                        </td>

                        {/* Cost Price & Margin */}
                        <td style={{ padding: '12px 16px' }}>
                          {product.cost_price ? (
                            <div>
                              <span style={{ color: '#475569', fontWeight: 600, fontSize: 13 }}>
                                {formatCurrency(product.cost_price)}
                              </span>
                              {product.price > 0 && product.cost_price && (
                                <div style={{ marginTop: 2 }}>
                                  <span
                                    style={{
                                      fontSize: 10.5,
                                      fontWeight: 800,
                                      color: (product.price - product.cost_price) >= 0 ? '#15803d' : '#b91c1c',
                                      background: (product.price - product.cost_price) >= 0 ? '#f0fdf4' : '#fef2f2',
                                      border: (product.price - product.cost_price) >= 0 ? '1px solid #bbf7d0' : '1px solid #fecaca',
                                      padding: '1px 5px',
                                      borderRadius: 4
                                    }}
                                  >
                                    +{Math.round(((product.price - product.cost_price) / product.price) * 100)}% margin
                                  </span>
                                </div>
                              )}
                            </div>
                          ) : (
                            <span style={{ color: '#cbd5e1', fontSize: 12 }}>—</span>
                          )}
                        </td>



                        {/* Quick Action */}
                        {!isCashier && (
                        <td style={{ padding: '12px 18px', textAlign: 'right' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6 }}>
                            <button
                              onClick={() => handleOpenModal(product)}
                              title="Edit Product Details"
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: 8,
                                border: '1px solid #bbf7d0',
                                background: '#f0fdf4',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#15803d',
                                transition: 'all 0.15s ease'
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.background = '#dcfce7'
                                e.currentTarget.style.transform = 'translateY(-1px)'
                                e.currentTarget.style.boxShadow = '0 2px 6px rgba(21, 128, 61, 0.2)'
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.background = '#f0fdf4'
                                e.currentTarget.style.transform = 'none'
                                e.currentTarget.style.boxShadow = 'none'
                              }}
                            >
                              <Edit3 size={15} />
                            </button>

                            <Popconfirm
                              title="Remove Product"
                              description={`Are you sure you want to remove "${product.name}" from the active catalog?`}
                              onConfirm={() => handleDeleteProduct(product)}
                              okText="Yes, Remove"
                              cancelText="Cancel"
                              okButtonProps={{ danger: true, style: { fontWeight: 700 } }}
                            >
                              <button
                                title="Delete Product"
                                style={{
                                  width: 32,
                                  height: 32,
                                  borderRadius: 8,
                                  border: '1px solid #fecaca',
                                  background: '#fef2f2',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  color: '#dc2626',
                                  transition: 'all 0.15s ease'
                                }}
                                onMouseEnter={(e) => {
                                  e.currentTarget.style.background = '#fee2e2'
                                  e.currentTarget.style.transform = 'translateY(-1px)'
                                  e.currentTarget.style.boxShadow = '0 2px 6px rgba(220, 38, 38, 0.2)'
                                }}
                                onMouseLeave={(e) => {
                                  e.currentTarget.style.background = '#fef2f2'
                                  e.currentTarget.style.transform = 'none'
                                  e.currentTarget.style.boxShadow = 'none'
                                }}
                              >
                                <Trash2 size={15} />
                              </button>
                            </Popconfirm>
                          </div>
                        </td>
                        )}
                      </tr>
                    )
                  })}

                  {filteredProducts.length === 0 && (
                    <tr>
                      <td colSpan={7} style={{ padding: '60px 20px', textAlign: 'center' }}>
                        <div
                          style={{
                            width: 56,
                            height: 56,
                            borderRadius: 16,
                            background: '#f1f5f9',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            margin: '0 auto 12px',
                            color: '#94a3b8'
                          }}
                        >
                          <Package2 size={28} />
                        </div>
                        <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
                          No Products Found
                        </div>
                        <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4, maxWidth: 360, margin: '4px auto 16px' }}>
                          {searchQuery
                            ? `No items matching "${searchQuery}". Try searching with a different term.`
                            : 'No products in this category yet. Click "Add New Product" to create one.'}
                        </div>
                        {searchQuery && (
                          <button
                            onClick={() => {
                              setSearchQuery('')
                              setSelectedCategory('all')
                              setStockFilter('all')
                            }}
                            style={{
                              padding: '7px 16px',
                              borderRadius: 8,
                              border: '1px solid var(--border)',
                              background: '#ffffff',
                              color: 'var(--primary)',
                              fontWeight: 700,
                              fontSize: 12,
                              cursor: 'pointer'
                            }}
                          >
                            Clear All Filters
                          </button>
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {filteredProducts.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '10px 18px',
                  borderTop: '1px solid #e2e8f0',
                  background: '#f8fafc',
                  fontSize: 12.5,
                  color: '#475569',
                  flexWrap: 'wrap',
                  gap: 10
                }}
              >
                <div style={{ fontWeight: 600 }}>
                  Showing{' '}
                  <strong>{(currentPage - 1) * pageSize + 1}</strong>–
                  <strong>{Math.min(currentPage * pageSize, filteredProducts.length)}</strong> of{' '}
                  <strong>{filteredProducts.length}</strong> products
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Select
                    size="small"
                    value={pageSize}
                    onChange={(v) => setPageSize(v)}
                    style={{ width: 98 }}
                    options={[
                      { value: 30, label: '30 / page' },
                      { value: 50, label: '50 / page' },
                      { value: 100, label: '100 / page' }
                    ]}
                  />
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    style={{
                      padding: '4px 10px',
                      borderRadius: 6,
                      border: '1px solid #cbd5e1',
                      background: currentPage <= 1 ? '#f1f5f9' : '#ffffff',
                      color: currentPage <= 1 ? '#94a3b8' : '#0f172a',
                      fontWeight: 700,
                      cursor: currentPage <= 1 ? 'not-allowed' : 'pointer'
                    }}
                  >
                    Prev
                  </button>
                  <span style={{ fontWeight: 700, minWidth: 64, textAlign: 'center' }}>
                    {currentPage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    style={{
                      padding: '4px 10px',
                      borderRadius: 6,
                      border: '1px solid #cbd5e1',
                      background: currentPage >= totalPages ? '#f1f5f9' : '#ffffff',
                      color: currentPage >= totalPages ? '#94a3b8' : '#0f172a',
                      fontWeight: 700,
                      cursor: currentPage >= totalPages ? 'not-allowed' : 'pointer'
                    }}
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Add / Edit Product Modal ── */}
      <Modal
        open={isModalOpen}
        onCancel={() => setIsModalOpen(false)}
        onOk={() => form.submit()}
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 4 }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 8,
                background: '#f1f5f9',
                color: '#334155',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: '1px solid #e2e8f0'
              }}
            >
              {editingProduct ? <Edit3 size={16} /> : <Plus size={16} />}
            </div>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
                {editingProduct ? 'Edit Product' : 'Add New Product'}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {editingProduct ? `SKU: ${editingProduct.barcode || editingProduct.name}` : 'Enter product details for POS catalog'}
              </div>
            </div>
          </div>
        }
        okText={editingProduct ? 'Save Changes' : 'Create Product'}
        okButtonProps={{
          style: {
            background: 'var(--primary)',
            borderColor: 'var(--primary)',
            fontWeight: 600,
            height: 38,
            borderRadius: 8
          }
        }}
        cancelButtonProps={{
          style: {
            height: 38,
            borderRadius: 8,
            fontWeight: 500
          }
        }}
        centered
        width={560}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={handleSaveProduct}
          style={{ paddingTop: 8 }}
          onValuesChange={(_, allValues) => {
            if (allValues.price !== undefined) setModalSellingPrice(Number(allValues.price) || 0)
            if (allValues.cost_price !== undefined) setModalCostPrice(Number(allValues.cost_price) || 0)
          }}
        >
          {/* Product Name */}
          <Form.Item
            name="name"
            label={<span style={{ fontWeight: 600, fontSize: 12.5, color: '#334155' }}>Product Name</span>}
            rules={[
              { required: true, message: 'Please enter product name' },
              { whitespace: true, message: 'Product name cannot be blank spaces' },
              { min: 2, message: 'Product name must be at least 2 characters' },
              { max: 100, message: 'Product name cannot exceed 100 characters' }
            ]}
            style={{ marginBottom: 12 }}
          >
            <Input
              ref={nameInputRef}
              placeholder="e.g. Munchee Super Cream Cracker 190g"
              size="large"
              style={{ borderRadius: 8 }}
            />
          </Form.Item>

          {/* Category & Unit */}
          <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: 12, marginBottom: 12 }}>
            <Form.Item
              name="category_id"
              label={<span style={{ fontWeight: 600, fontSize: 12.5, color: '#334155' }}>Category</span>}
              rules={[{ required: true, message: 'Please select a category' }]}
              style={{ marginBottom: 0 }}
            >
              <Select
                placeholder="Select category"
                size="large"
                style={{ borderRadius: 8 }}
                onChange={handleCategoryChangeInForm}
                options={categories.map((c) => ({
                  value: c.id,
                  label: (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: c.color || '#6366f1',
                          display: 'inline-block'
                        }}
                      />
                      <span style={{ fontWeight: 600 }}>{c.name}</span>
                      {(c.code_prefix || c.codePrefix) && (
                        <span style={{ fontSize: 11, color: '#94a3b8', marginLeft: 'auto', fontFamily: 'monospace' }}>
                          ({c.code_prefix || c.codePrefix})
                        </span>
                      )}
                    </div>
                  )
                }))}
              />
            </Form.Item>

            <Form.Item
              name="unit"
              label={<span style={{ fontWeight: 600, fontSize: 12.5, color: '#334155' }}>Unit</span>}
              initialValue="pcs"
              rules={[{ required: true, message: 'Please select a unit' }]}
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

          {/* Pricing Row */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
            <Form.Item
              name="price"
              label={
                <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600, fontSize: 12.5, color: '#334155' }}>Selling Price (Rs.)</span>
                  {modalSellingPrice > 0 && profitAmt !== 0 && (
                    <span style={{ fontSize: 11, fontWeight: 600, color: '#64748b' }}>
                      Margin: {marginPct}%
                    </span>
                  )}
                </div>
              }
              rules={[
                { required: true, message: 'Please enter selling price' },
                {
                  validator: (_, val) => {
                    if (val === undefined || val === null || val === '') {
                      return Promise.reject(new Error('Selling price is required'))
                    }
                    if (Number(val) <= 0) {
                      return Promise.reject(new Error('Selling price must be greater than 0'))
                    }
                    if (Number(val) > 10000000) {
                      return Promise.reject(new Error('Selling price exceeds maximum limit'))
                    }
                    return Promise.resolve()
                  }
                }
              ]}
              style={{ marginBottom: 0 }}
            >
              <InputNumber
                min={0.01}
                step={10}
                placeholder="e.g. 3800"
                size="large"
                style={{ width: '100%', borderRadius: 8, fontWeight: 600 }}
              />
            </Form.Item>

            <Form.Item
              name="cost_price"
              label={<span style={{ fontWeight: 600, fontSize: 12.5, color: '#334155' }}>Cost Price (Rs. - Optional)</span>}
              rules={[
                {
                  validator: (_, val) => {
                    if (val !== undefined && val !== null && val !== '') {
                      if (Number(val) < 0) {
                        return Promise.reject(new Error('Cost price cannot be negative'))
                      }
                      if (Number(val) > 10000000) {
                        return Promise.reject(new Error('Cost price exceeds maximum limit'))
                      }
                    }
                    return Promise.resolve()
                  }
                }
              ]}
              style={{ marginBottom: 0 }}
            >
              <InputNumber
                min={0}
                step={10}
                placeholder="e.g. 2200"
                size="large"
                style={{ width: '100%', borderRadius: 8 }}
              />
            </Form.Item>
          </div>

          <MultiPriceEditor
            variants={modalPriceVariants}
            onChange={setModalPriceVariants}
            baseSellingPrice={modalSellingPrice}
          />

          {/* Barcode & Auto Code */}
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginBottom: 14 }}>
            <Form.Item
              name="barcode"
              label={
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontWeight: 600, fontSize: 12.5, color: '#334155' }}>Barcode / Item Code</span>
                  {barcodeScannedHighlight && (
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 800,
                        color: '#15803d',
                        background: '#dcfce7',
                        border: '1px solid #86efac',
                        padding: '1px 7px',
                        borderRadius: 99
                      }}
                    >
                      ✓ Scanned via Barcode Reader
                    </span>
                  )}
                </div>
              }
              rules={[
                {
                  validator: (_, val) => {
                    if (val && typeof val === 'string' && val.trim().length > 0) {
                      if (val.trim().length < 2) {
                        return Promise.reject(new Error('Barcode must be at least 2 characters'))
                      }
                      if (val.trim().length > 50) {
                        return Promise.reject(new Error('Barcode cannot exceed 50 characters'))
                      }
                      if (!/^[a-zA-Z0-9_\-\.\/]+$/.test(val.trim())) {
                        return Promise.reject(new Error('Barcode can only contain letters, numbers, hyphens, or dots'))
                      }
                    }
                    return Promise.resolve()
                  }
                }
              ]}
              style={{ flex: 1, marginBottom: 0 }}
            >
              <Input
                ref={barcodeInputRef}
                data-barcode-input="true"
                placeholder="Scan barcode with scanner or type e.g. 47910..."
                size="large"
                readOnly={barcodeScannedHighlight || Boolean(editingProduct && editingProduct.barcode)}
                style={{
                  borderRadius: 10,
                  fontFamily: 'monospace',
                  fontWeight: 700,
                  background: (barcodeScannedHighlight || Boolean(editingProduct && editingProduct.barcode)) ? '#f0fdf4' : undefined,
                  borderColor: (barcodeScannedHighlight || Boolean(editingProduct && editingProduct.barcode)) ? '#4ade80' : undefined
                }}
                onChange={() => {
                  hasScannedBarcodeRef.current = true
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    e.stopPropagation()
                    const codeVal = (e.currentTarget.value || form.getFieldValue('barcode') || '').trim()
                    if (codeVal) {
                      applyScannedOrTypedBarcode(codeVal)
                    } else {
                      playScanBeep('success')
                      hasScannedBarcodeRef.current = true
                      setBarcodeScannedHighlight(true)
                      message.success('Barcode captured!')
                      nameInputRef.current?.focus?.()
                    }
                  }
                }}
                onBlur={(e) => {
                  const val = (e.currentTarget.value || '').trim()
                  if (val) {
                    const lower = val.toLowerCase()
                    const match = products.find(
                      (p) =>
                        p.is_active !== false &&
                        (p.is_active as any) !== 0 &&
                        (p as any).isActive !== false &&
                        ((p.barcode && p.barcode.trim().toLowerCase() === lower) ||
                          (p.item_code && p.item_code.trim().toLowerCase() === lower))
                    )
                    if (match && (!editingProduct || editingProduct.id !== match.id)) {
                      applyScannedOrTypedBarcode(val)
                    }
                  }
                }}
                allowClear={!barcodeScannedHighlight && !(editingProduct && editingProduct.barcode)}
              />
            </Form.Item>

            <button
              type="button"
              onClick={() => {
                barcodeInputRef.current?.focus?.()
                barcodeInputRef.current?.select?.()
                message.info('Ready! Scan the product barcode now...')
              }}
              title="Focus field to scan product barcode"
              style={{
                height: 40,
                padding: '0 13px',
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
            >
              <Scan size={14} />
              <span>Scan</span>
            </button>

            <button
              type="button"
              onClick={handleGenerateBarcode}
              title="Generate Category Code"
              style={{
                height: 40,
                padding: '0 14px',
                borderRadius: 10,
                border: '1.5px solid #e2e8f0',
                background: '#f8fafc',
                color: '#334155',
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
                e.currentTarget.style.background = '#f1f5f9'
                e.currentTarget.style.borderColor = '#cbd5e1'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = '#f8fafc'
                e.currentTarget.style.borderColor = '#e2e8f0'
              }}
            >
              <Sparkles size={13} style={{ color: '#db2777' }} />
              <span>Auto Code</span>
            </button>
          </div>

          {/* Product Image Selection & Custom Upload */}
          <Form.Item
            noStyle
            shouldUpdate={(prev, cur) =>
              prev.name !== cur.name ||
              prev.category_id !== cur.category_id ||
              prev.image_path !== cur.image_path
            }
          >
            {({ getFieldValue, setFieldsValue }) => {
              const currentName = getFieldValue('name') || ''
              const currentCatId = getFieldValue('category_id')
              const selectedCat = categories.find((c) => c.id === currentCatId)
              const currentImagePath = getFieldValue('image_path')

              return (
                <>
                  <ProductImagePicker
                    value={currentImagePath}
                    onChange={(newPath) => {
                      form.setFieldsValue({ image_path: newPath })
                      setFieldsValue({ image_path: newPath })
                    }}
                    productName={currentName}
                    categoryName={selectedCat?.name}
                  />
                  <Form.Item name="image_path" noStyle>
                    <Input type="hidden" />
                  </Form.Item>
                </>
              )
            }}
          </Form.Item>

          {/* Inventory Tracking Toggle */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '12px 14px',
              borderRadius: 8,
              background: '#f8fafc',
              border: '1px solid #e2e8f0'
            }}
          >
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                Track Inventory
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                Enable stock deduction upon sale and low-stock alerts
              </div>
            </div>
            <Form.Item name="track_inventory" valuePropName="checked" noStyle>
              <Switch />
            </Form.Item>
          </div>

          {/* Initial stock if inventory tracked */}
          {!editingProduct && (
            <Form.Item
              noStyle
              shouldUpdate={(prev, cur) => prev.track_inventory !== cur.track_inventory || prev.unit !== cur.unit || prev.initial_stock !== cur.initial_stock}
            >
              {({ getFieldValue }) => {
                if (!getFieldValue('track_inventory')) return null
                const curUnit = getFieldValue('unit') || 'pcs'
                const isWeight = isMeasurableUnit(curUnit)
                const mLabels = getMeasureLabels(curUnit)
                const isSmallBase = isSmallSubUnit(curUnit)

                return (
                  <div style={{ marginTop: 12, padding: '12px 14px', borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                    {isWeight ? (
                      <div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 8 }}>
                          <Form.Item
                            name="initial_stock_kg"
                            label={<span style={{ fontWeight: 600, fontSize: 12, color: '#334155' }}>{mLabels.kind === 'volume' ? 'Initial Volume (l)' : 'Initial Weight (kg)'}</span>}
                            initialValue={1}
                            rules={[
                              {
                                validator: (_, val) => {
                                  if (val !== undefined && val !== null && val !== '') {
                                    if (Number(val) < 0) return Promise.reject(new Error(`${mLabels.majorShort} cannot be negative`))
                                    if (Number(val) > 10000) return Promise.reject(new Error(`${mLabels.majorShort} too large`))
                                  }
                                  return Promise.resolve()
                                }
                              }
                            ]}
                            style={{ marginBottom: 0 }}
                          >
                            <InputNumber
                              min={0}
                              step={1}
                              placeholder="0"
                              addonAfter={mLabels.majorShort}
                              style={{ width: '100%', borderRadius: 8 }}
                              onChange={(val) => {
                                const k = Number(val) || 0
                                const g = Number(form.getFieldValue('initial_stock_g')) || 0
                                form.setFieldsValue({ initial_stock: isSmallBase ? (k * 1000 + g) : (k + g / 1000) })
                              }}
                            />
                          </Form.Item>

                          <Form.Item
                            name="initial_stock_g"
                            label={<span style={{ fontWeight: 600, fontSize: 12, color: '#334155' }}>{mLabels.minorFull}</span>}
                            initialValue={0}
                            rules={[
                              {
                                validator: (_, val) => {
                                  if (val !== undefined && val !== null && val !== '') {
                                    if (Number(val) < 0) return Promise.reject(new Error(`${mLabels.minorShort} cannot be negative`))
                                    if (Number(val) >= 1000) return Promise.reject(new Error(`${mLabels.minorShort} must be < 1000`))
                                  }
                                  return Promise.resolve()
                                }
                              }
                            ]}
                            style={{ marginBottom: 0 }}
                          >
                            <InputNumber
                              min={0}
                              max={999}
                              step={50}
                              placeholder="0"
                              addonAfter={mLabels.minorShort}
                              style={{ width: '100%', borderRadius: 8 }}
                              onChange={(val) => {
                                const g = Number(val) || 0
                                const k = Number(form.getFieldValue('initial_stock_kg')) || 0
                                form.setFieldsValue({ initial_stock: isSmallBase ? (k * 1000 + g) : (k + g / 1000) })
                              }}
                            />
                          </Form.Item>
                        </div>

                        <Form.Item name="initial_stock" hidden initialValue={isSmallBase ? 1000 : 1}>
                          <Input />
                        </Form.Item>
                      </div>
                    ) : (
                      <>
                        <Form.Item
                          name="initial_stock"
                          label={<span style={{ fontWeight: 600, fontSize: 12, color: '#334155' }}>Initial Stock on Hand ({curUnit})</span>}
                          initialValue={10}
                          rules={[
                            { required: true, message: 'Please enter initial stock quantity' },
                            {
                              validator: (_, val) => {
                                if (val === undefined || val === null || val === '') {
                                  return Promise.reject(new Error('Initial stock quantity is required'))
                                }
                                if (Number(val) < 0) {
                                  return Promise.reject(new Error('Initial stock cannot be negative'))
                                }
                                if (Number(val) > 1000000) {
                                  return Promise.reject(new Error('Initial stock quantity is too large'))
                                }
                                return Promise.resolve()
                              }
                            }
                          ]}
                          style={{ marginBottom: 0 }}
                        >
                          <InputNumber
                            min={0}
                            step={1}
                            style={{ width: '100%', borderRadius: 8, fontWeight: 600 }}
                          />
                        </Form.Item>
                      </>
                    )}
                  </div>
                )
              }}
            </Form.Item>
          )}

          {/* Discount & Promotion Configuration */}
          <div
            style={{
              marginTop: 14,
              padding: '14px 16px',
              borderRadius: 10,
              background: '#f8fafc',
              border: '1px solid #e2e8f0'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Percent size={15} color="#16a34a" />
                <span style={{ fontSize: 13, fontWeight: 700, color: '#1e293b' }}>
                  Discount &amp; Promotion Settings
                </span>
              </div>
              <span style={{ fontSize: 11, color: '#64748b' }}>
                Auto-applies in POS Cart
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Form.Item
                name="discount_type"
                label={<span style={{ fontWeight: 600, fontSize: 12, color: '#475569' }}>Discount Rule</span>}
                initialValue="NONE"
                style={{ marginBottom: 0 }}
              >
                <Select
                  size="large"
                  style={{ width: '100%', borderRadius: 8 }}
                  value={modalDiscountType}
                  onChange={(val) => {
                    setModalDiscountType(val)
                    if (val === 'QTY_TIERS' && modalDiscountTiers.length === 0) {
                      setIsModalTierBuilderOpen(true)
                    }
                  }}
                  options={[
                    { value: 'NONE', label: 'None (No Discount)' },
                    { value: 'QTY_TIERS', label: 'Multi-Level Qty Pricing (2+, 4+, ...)' },
                    { value: 'PERCENT', label: 'Flat % Discount (Unconditional)' },
                    { value: 'FLAT', label: 'Flat Rs. Off / Item (Unconditional)' },
                    { value: 'QTY_PERCENT', label: 'Single Qty Tier: % Off (e.g. 3+ Items)' },
                    { value: 'QTY_FLAT', label: 'Single Qty Tier: Rs. Off (e.g. 3+ Items)' }
                  ]}
                />
              </Form.Item>

              {modalDiscountType === 'QTY_TIERS' ? (
                <div style={{ background: '#eff6ff', border: '1px solid #93c5fd', borderRadius: 10, padding: '10px 12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#1e40af' }}>
                      Multi-Level Qty Tiers ({modalDiscountTiers.length} levels)
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsModalTierBuilderOpen(true)}
                      style={{
                        padding: '4px 10px',
                        borderRadius: 6,
                        border: '1px solid #2563eb',
                        background: '#2563eb',
                        color: '#ffffff',
                        fontSize: 11.5,
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      Configure 2+, 4+ Levels
                    </button>
                  </div>
                  {modalDiscountTiers.length > 0 ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {modalDiscountTiers.map((t, i) => (
                        <span key={i} style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: '#dbeafe', color: '#1e40af', border: '1px solid #93c5fd' }}>
                          {formatTierPill(t, modalSellingPrice)}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div style={{ fontSize: 11, color: '#64748b' }}>
                      Click &quot;Configure 2+, 4+ Levels&quot; to set quantity-based unit prices.
                    </div>
                  )}
                </div>
              ) : modalDiscountType !== 'NONE' && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: (modalDiscountType === 'QTY_PERCENT' || modalDiscountType === 'QTY_FLAT') ? '1fr 1fr' : '1fr', gap: 10 }}>
                    <Form.Item
                      name="discount_value"
                      label={
                        <span style={{ fontWeight: 600, fontSize: 12, color: '#475569' }}>
                          {modalDiscountType.includes('PERCENT') ? 'Discount Percentage (%)' : 'Amount Off Per Item (Rs.)'}
                        </span>
                      }
                      rules={[{ required: true, message: 'Please enter discount value' }]}
                      style={{ marginBottom: 0 }}
                    >
                      <InputNumber
                        min={0.01}
                        max={modalDiscountType.includes('PERCENT') ? 100 : 100000}
                        size="large"
                        style={{ width: '100%', borderRadius: 8 }}
                        placeholder={modalDiscountType.includes('PERCENT') ? 'e.g. 10' : 'e.g. 25'}
                      />
                    </Form.Item>

                    {(modalDiscountType === 'QTY_PERCENT' || modalDiscountType === 'QTY_FLAT') && (
                      <Form.Item
                        name="discount_min_qty"
                        label={<span style={{ fontWeight: 600, fontSize: 12, color: '#475569' }}>Minimum Quantity Threshold</span>}
                        rules={[{ required: true, message: 'Enter minimum quantity' }]}
                        initialValue={2}
                        style={{ marginBottom: 0 }}
                      >
                        <InputNumber
                          min={1}
                          size="large"
                          style={{ width: '100%', borderRadius: 8 }}
                          placeholder="e.g. 3"
                        />
                      </Form.Item>
                    )}
                  </div>

                  <Form.Item
                    name="discount_label"
                    label={<span style={{ fontWeight: 600, fontSize: 12, color: '#475569' }}>Promo Badge Label (Optional)</span>}
                    style={{ marginBottom: 0 }}
                  >
                    <Input
                      size="large"
                      style={{ borderRadius: 8 }}
                      placeholder="e.g. Special Offer or Buy 3+ Save 10%"
                    />
                  </Form.Item>
                </>
              )}
            </div>
          </div>
        </Form>
      </Modal>

      <ItemDiscountModal
        open={isModalTierBuilderOpen}
        onClose={() => setIsModalTierBuilderOpen(false)}
        productName={String(form.getFieldValue('name') || '').trim() || 'Product'}
        sellingPrice={modalSellingPrice}
        costPrice={modalCostPrice}
        unit={String(form.getFieldValue('unit') || 'pcs')}
        barcode={form.getFieldValue('barcode')}
        defaultTab="tier"
        initialConfig={{
          discountType: modalDiscountType as any,
          discountValue: Number(form.getFieldValue('discount_value') || 0),
          discountMinQty: Number(form.getFieldValue('discount_min_qty') || 1),
          discountLabel: String(form.getFieldValue('discount_label') || ''),
          discountTiers: modalDiscountTiers
        }}
        onApply={(cfg) => {
          setModalDiscountType(cfg.discountType)
          setModalDiscountTiers(cfg.discountTiers || [])
          form.setFieldsValue({
            discount_type: cfg.discountType,
            discount_value: cfg.discountValue,
            discount_min_qty: cfg.discountMinQty,
            discount_label: cfg.discountLabel
          })
        }}
      />

      {/* Dedicated Tabbed Item Discount Modal */}
      {quickDiscountProduct && (
        <ItemDiscountModal
          open={!!quickDiscountProduct}
          onClose={() => setQuickDiscountProduct(null)}
          productName={quickDiscountProduct.name}
          sellingPrice={quickDiscountProduct.price}
          costPrice={quickDiscountProduct.cost_price}
          unit={quickDiscountProduct.unit}
          barcode={quickDiscountProduct.barcode}
          defaultTab={
            (quickDiscountProduct.discount_type || (quickDiscountProduct as any).discountType || 'NONE') === 'NONE'
              ? 'tier'
              : undefined
          }
          initialConfig={{
            discountType: (quickDiscountProduct.discount_type || (quickDiscountProduct as any).discountType || 'NONE') as any,
            discountValue: quickDiscountProduct.discount_value !== undefined ? Number(quickDiscountProduct.discount_value) : ((quickDiscountProduct as any).discountValue !== undefined ? Number((quickDiscountProduct as any).discountValue) : 0),
            discountMinQty: quickDiscountProduct.discount_min_qty !== undefined ? Number(quickDiscountProduct.discount_min_qty) : ((quickDiscountProduct as any).discountMinQty !== undefined ? Number((quickDiscountProduct as any).discountMinQty) : 1),
            discountLabel: quickDiscountProduct.discount_label || (quickDiscountProduct as any).discountLabel || '',
            discountTiers: parseDiscountTiers(quickDiscountProduct.discount_tiers ?? (quickDiscountProduct as any).discountTiers)
          }}
          onApply={async (cfg) => {
            try {
              await productsApi.update(quickDiscountProduct.id, {
                shopId: currentShop?.id,
                shop_id: currentShop?.id,
                categoryId: quickDiscountProduct.category_id,
                name: quickDiscountProduct.name,
                description: quickDiscountProduct.description,
                price: quickDiscountProduct.price,
                costPrice: quickDiscountProduct.cost_price,
                barcode: quickDiscountProduct.barcode,
                unit: quickDiscountProduct.unit || 'pcs',
                trackInventory: Boolean(quickDiscountProduct.track_inventory),
                isActive: quickDiscountProduct.is_active !== false,
                imagePath: quickDiscountProduct.image_path,
                discount_type: cfg.discountType,
                discountType: cfg.discountType,
                discount_value: cfg.discountValue,
                discountValue: cfg.discountValue,
                discount_min_qty: cfg.discountMinQty,
                discountMinQty: cfg.discountMinQty,
                discount_label: cfg.discountLabel,
                discountLabel: cfg.discountLabel,
                discountTiers: cfg.discountTiers || [],
                discount_tiers: cfg.discountTiers || []
              } as any)
              if (cfg.discountType !== 'NONE') {
                message.success(`Discount updated for ${quickDiscountProduct.name}`)
              } else {
                message.info(`Discount removed for ${quickDiscountProduct.name}`)
              }
              await loadData()
            } catch (err: any) {
              message.error(`Failed to update discount: ${err.message || 'Error'}`)
            }
            setQuickDiscountProduct(null)
          }}
        />
      )}
    </div>
  )
}
