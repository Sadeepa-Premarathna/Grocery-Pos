import React, { useState, useMemo, useRef, useEffect } from 'react'
import { Search, Sparkles, AlertCircle, Scan, X, Barcode, CheckCircle2 } from 'lucide-react'
import { Product, Category } from '../../types/product'
import { ProductCard } from './ProductCard'
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner'
import { sanitizeBarcode, barcodesMatch } from '../../lib/barcodeHelper'

interface ProductGridProps {
  products: Product[]
  categories: Category[]
  onAddToCart: (product: Product) => void
  onBarcodeScan?: (barcode: string) => void
  lastScannedInfo?: { barcode: string; name: string; status: 'added' | 'not_found' | 'out_of_stock'; time: number } | null
  isLoading?: boolean
  scannerEnabled?: boolean
}

export const ProductGrid: React.FC<ProductGridProps> = ({
  products,
  categories,
  onAddToCart,
  onBarcodeScan,
  lastScannedInfo,
  isLoading,
  scannerEnabled = true
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL')
  const [searchQuery, setSearchQuery] = useState<string>('')
  const [manualBarcode, setManualBarcode] = useState<string>('')
  const [focusedIndex, setFocusedIndex] = useState<number>(-1)
  const [visibleCount, setVisibleCount] = useState<number>(60)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const barcodeInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setVisibleCount(60)
  }, [searchQuery, selectedCategory])

  useEffect(() => {
    if (focusedIndex >= visibleCount) {
      setVisibleCount(focusedIndex + 30)
    }
  }, [focusedIndex, visibleCount])

  const handleTriggerScan = (rawCode: string) => {
    const clean = sanitizeBarcode(rawCode)
    if (!clean) return
    if (onBarcodeScan) {
      onBarcodeScan(clean)
    } else {
      const matched = products.find(
        (p) => barcodesMatch(p.barcode, clean) || barcodesMatch(p.item_code, clean)
      )
      if (matched) onAddToCart(matched)
    }
  }

  // Listen for hardware USB / Bluetooth barcode scanner even if search input is focused
  useBarcodeScanner(
    (barcode) => {
      setSearchQuery('')
      setManualBarcode('')
      handleTriggerScan(barcode)
    },
    { captureInInputs: true, minLength: 3, enabled: scannerEnabled }
  )

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const matchesCat = selectedCategory === 'ALL' || p.category_id === selectedCategory
      const q = searchQuery.toLowerCase().trim()
      const matchesSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q)) ||
        (p.item_code && p.item_code.toLowerCase().includes(q))
      return matchesCat && matchesSearch
    })
  }, [products, selectedCategory, searchQuery])

  // Reset focused item when search or category changes
  useEffect(() => {
    setFocusedIndex(-1)
  }, [searchQuery, selectedCategory])

  // Listen for global custom search focus event
  useEffect(() => {
    const handleFocusSearch = () => {
      searchInputRef.current?.focus()
      searchInputRef.current?.select()
    }
    window.addEventListener('pos:focus-search', handleFocusSearch)
    return () => window.removeEventListener('pos:focus-search', handleFocusSearch)
  }, [])

  // Keyboard shortcut listener (F2 / '/' to search, Arrow keys to navigate, Enter to select, Alt+1..9 for categories)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Never hijack keyboard events when any modal (Quantity, Payment, Receipt, Discount, Shortcuts) is open
      if (!scannerEnabled) {
        return
      }

      // Ignore if dedicated barcode input is active
      if (document.activeElement === barcodeInputRef.current) {
        return
      }

      // Don't hijack keys when another modal input is active
      const activeEl = document.activeElement as HTMLElement | null
      const isOtherInput =
        activeEl &&
        activeEl !== searchInputRef.current &&
        (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')
      if (isOtherInput) return

      // Focus search: F2, '/', Ctrl+F, or Ctrl+K
      if (
        e.key === 'F2' ||
        (e.ctrlKey && (e.key === 'f' || e.key === 'F' || e.key === 'k' || e.key === 'K')) ||
        (e.key === '/' && document.activeElement !== searchInputRef.current)
      ) {
        e.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
        return
      }

      // Alt+0 for All items, Alt+1..9 for categories
      if (e.altKey && !isNaN(Number(e.key))) {
        const num = Number(e.key)
        e.preventDefault()
        if (num === 0 || num === 1) {
          setSelectedCategory('ALL')
        } else if (categories[num - 2]) {
          setSelectedCategory(categories[num - 2].id)
        }
        return
      }

      // If Enter pressed while searching an exact barcode / item code, treat as direct barcode scan!
      if (e.key === 'Enter' && searchQuery.trim().length >= 2) {
        const q = searchQuery.trim().toLowerCase()
        const exactBarcodeMatch = products.find(
          (p) =>
            (p.barcode && p.barcode.trim().toLowerCase() === q) ||
            (p.item_code && p.item_code.trim().toLowerCase() === q)
        )
        if (exactBarcodeMatch) {
          e.preventDefault()
          const codeToScan = exactBarcodeMatch.barcode || exactBarcodeMatch.item_code || searchQuery.trim()
          setSearchQuery('')
          handleTriggerScan(codeToScan)
          return
        }
      }

      // Arrow navigation across products (Up/Down/Left/Right)
      if (filteredProducts.length > 0) {
        const isSearchFocused = document.activeElement === searchInputRef.current

        if (e.key === 'ArrowDown' || (!isSearchFocused && e.key === 'ArrowRight')) {
          e.preventDefault()
          setFocusedIndex((prev) => (prev + 1 < filteredProducts.length ? prev + 1 : 0))
        } else if (e.key === 'ArrowUp' || (!isSearchFocused && e.key === 'ArrowLeft')) {
          e.preventDefault()
          setFocusedIndex((prev) => (prev - 1 >= 0 ? prev - 1 : filteredProducts.length - 1))
        } else if (e.key === 'Enter') {
          // If searching or navigating, Enter opens the focused (or first) product
          const targetIndex = focusedIndex >= 0 ? focusedIndex : 0
          if (filteredProducts[targetIndex]) {
            e.preventDefault()
            onAddToCart(filteredProducts[targetIndex])
          }
        }
      }

      if (e.key === 'Escape' && document.activeElement === searchInputRef.current) {
        setSearchQuery('')
        searchInputRef.current?.blur()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [scannerEnabled, filteredProducts, focusedIndex, categories, onAddToCart, searchQuery, products])

  return (
    <div
      className="catalog-panel"
      style={{ display: 'flex', flexDirection: 'column', flex: 1, padding: '16px 20px', gap: 12, overflow: 'hidden' }}
    >
      {/* Top Station Search & Barcode Scan Bar */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        {/* Quick Search Input */}
        <div
          style={{
            flex: '1 1 240px',
            display: 'flex',
            alignItems: 'center',
            background: '#ffffff',
            border: '1.5px solid var(--border)',
            borderRadius: 14,
            padding: '0 14px',
            boxShadow: '0 2px 6px rgba(0,0,0,0.02)',
            transition: 'all 0.15s ease'
          }}
        >
          <Search size={16} style={{ color: '#94a3b8', marginRight: 10, flexShrink: 0 }} />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search item name, code, or barcode (Press '/' to focus)..."
            style={{
              width: '100%',
              padding: '11px 0',
              border: 'none',
              outline: 'none',
              background: 'transparent',
              fontSize: 13,
              fontWeight: 600,
              color: '#0f172a'
            }}
          />
          {searchQuery ? (
            <button
              onClick={() => setSearchQuery('')}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 4 }}
            >
              <X size={14} />
            </button>
          ) : (
            <span
              style={{
                fontSize: 10,
                fontWeight: 700,
                color: '#94a3b8',
                background: '#f1f5f9',
                padding: '2px 6px',
                borderRadius: 6,
                border: '1px solid #e2e8f0'
              }}
            >
              /
            </span>
          )}
        </div>

        {/* Dedicated Barcode Scan / Quick Barcode Entry Box */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            background: '#f0fdf4',
            border: '1.5px solid #86efac',
            borderRadius: 14,
            padding: '0 12px',
            minWidth: 235,
            boxShadow: '0 2px 6px rgba(22, 163, 74, 0.08)'
          }}
          title="Scan barcode with scanner or type barcode and press Enter to add directly to bill"
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: '#16a34a',
              marginRight: 8,
              boxShadow: '0 0 0 3px rgba(22, 163, 74, 0.2)',
              flexShrink: 0
            }}
          />
          <Barcode size={16} style={{ color: '#15803d', marginRight: 8, flexShrink: 0 }} />
          <input
            ref={barcodeInputRef}
            type="text"
            data-barcode-input="true"
            value={manualBarcode}
            onChange={(e) => setManualBarcode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                e.stopPropagation()
                if (manualBarcode.trim()) {
                  const code = manualBarcode.trim()
                  setManualBarcode('')
                  handleTriggerScan(code)
                }
              }
            }}
            placeholder="Scan / Type Barcode + Enter..."
            style={{
              width: '100%',
              padding: '11px 0',
              border: 'none',
              outline: 'none',
              background: 'transparent',
              fontSize: 12.5,
              fontFamily: 'ui-monospace, monospace',
              fontWeight: 700,
              color: '#14532d'
            }}
          />
          {manualBarcode ? (
            <button
              type="button"
              onClick={() => {
                const code = manualBarcode.trim()
                setManualBarcode('')
                handleTriggerScan(code)
              }}
              style={{
                background: '#16a34a',
                color: '#ffffff',
                border: 'none',
                borderRadius: 6,
                padding: '3px 8px',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
                marginLeft: 6
              }}
            >
              Add
            </button>
          ) : (
            <span
              style={{
                fontSize: 10,
                fontWeight: 800,
                color: '#15803d',
                background: '#dcfce7',
                padding: '2px 7px',
                borderRadius: 6,
                border: '1px solid #bbf7d0',
                whiteSpace: 'nowrap',
                marginLeft: 6,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4
              }}
            >
              <Scan size={11} />
              <span>READY</span>
            </span>
          )}
        </div>
      </div>

      {/* Live Last Scanned Barcode Feedback Banner */}
      {lastScannedInfo && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '7px 14px',
            borderRadius: 10,
            background:
              lastScannedInfo.status === 'added'
                ? '#f0fdf4'
                : lastScannedInfo.status === 'out_of_stock'
                ? '#fffbeb'
                : '#fef2f2',
            border: `1px solid ${
              lastScannedInfo.status === 'added'
                ? '#86efac'
                : lastScannedInfo.status === 'out_of_stock'
                ? '#fde68a'
                : '#fecaca'
            }`,
            fontSize: 12,
            fontWeight: 700,
            color:
              lastScannedInfo.status === 'added'
                ? '#15803d'
                : lastScannedInfo.status === 'out_of_stock'
                ? '#b45309'
                : '#b91c1c'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <CheckCircle2 size={14} />
            <span>
              Last Scanned:{' '}
              <code
                style={{
                  background: 'rgba(255,255,255,0.8)',
                  padding: '1px 6px',
                  borderRadius: 4,
                  fontWeight: 800
                }}
              >
                {lastScannedInfo.barcode}
              </code>{' '}
              — {lastScannedInfo.name}
            </span>
          </div>
          <span style={{ fontSize: 11, opacity: 0.8 }}>
            {lastScannedInfo.status === 'added'
              ? '✓ Added to Bill (+1)'
              : lastScannedInfo.status === 'out_of_stock'
              ? '⚠ Out of Stock'
              : 'New Barcode'}
          </span>
        </div>
      )}

      {/* Category Pills Bar */}
      <div className="category-tabs" style={{ margin: 0, paddingBottom: 2 }}>
        <button
          className={`cat-pill ${selectedCategory === 'ALL' ? 'active' : ''}`}
          onClick={() => setSelectedCategory('ALL')}
        >
          <Sparkles size={13} />
          <span>All Items</span>
          <span className="cat-count">{products.length}</span>
        </button>

        {categories.map((cat) => {
          const isSelected = selectedCategory === cat.id
          const count = products.filter((p) => p.category_id === cat.id).length
          return (
            <button
              key={cat.id}
              className={`cat-pill ${isSelected ? 'active' : ''}`}
              onClick={() => setSelectedCategory(cat.id)}
            >
              <span>{cat.name}</span>
              <span className="cat-count">{count}</span>
            </button>
          )
        })}
      </div>

      {/* Product Grid Deck */}
      {isLoading ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text-muted)',
            fontSize: 13,
            fontWeight: 600
          }}
        >
          Loading menu items...
        </div>
      ) : filteredProducts.length === 0 ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text-muted)',
            gap: 10
          }}
        >
          <AlertCircle size={44} style={{ opacity: 0.3 }} />
          <span style={{ fontSize: 15, fontWeight: 800, color: '#0f172a' }}>No products match your search</span>
          <span style={{ fontSize: 12, color: '#64748b' }}>Try clearing filters or scan a barcode to quick-add</span>
          {searchQuery && (
            <button
              onClick={() => {
                setSearchQuery('')
                setSelectedCategory('ALL')
              }}
              style={{
                marginTop: 4,
                padding: '8px 16px',
                borderRadius: 8,
                border: '1px solid #e2e8f0',
                background: '#ffffff',
                color: 'var(--primary)',
                fontWeight: 700,
                fontSize: 12,
                cursor: 'pointer'
              }}
            >
              Clear Search Filter
            </button>
          )}
        </div>
      ) : (
        <div
          className="product-grid"
          onScroll={(e) => {
            const el = e.currentTarget
            if (visibleCount < filteredProducts.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 260) {
              setVisibleCount((prev) => Math.min(filteredProducts.length, prev + 60))
            }
          }}
        >
          {filteredProducts.slice(0, visibleCount).map((product, idx) => (
            <ProductCard
              key={product.id}
              product={product}
              onAddToCart={onAddToCart}
              isFocused={focusedIndex === idx}
            />
          ))}
          {visibleCount < filteredProducts.length && (
            <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'center', padding: '12px 0' }}>
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => Math.min(filteredProducts.length, prev + 60))}
                style={{
                  padding: '8px 20px',
                  borderRadius: 10,
                  border: '1.5px solid #cbd5e1',
                  background: '#ffffff',
                  color: '#334155',
                  fontSize: 12.5,
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Load More ({filteredProducts.length - visibleCount} remaining)
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
