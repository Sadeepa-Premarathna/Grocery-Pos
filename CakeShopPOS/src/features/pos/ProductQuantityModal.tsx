import React, { useState, useEffect, useRef, useMemo } from 'react'
import { X, Plus, Minus, Scale, AlertTriangle, Check, ShoppingBag, Banknote } from 'lucide-react'
import { message } from 'antd'
import { Product } from '../../types/product'
import { formatCurrency } from '../../lib/formatters'
import { getProductImageSrc } from '../../lib/imageHelper'
import { computeItemDiscount } from '../../store/cartStore'
import { parseDiscountTiers, formatTierPill } from '../../lib/discountHelper'
import { isMeasurableUnit, isSmallSubUnit, getMeasureLabels } from '../../lib/units'
import { useBarcodeScanner, playScanBeep } from '../../hooks/useBarcodeScanner'
import { barcodesMatch, sanitizeBarcode } from '../../lib/barcodeHelper'

interface ProductQuantityModalProps {
  isOpen: boolean
  product: Product | null
  currentCartQuantity?: number
  onClose: () => void
  onConfirm: (product: Product, quantity: number, customSubtotal?: number) => void
  onScanDifferentBarcode?: (barcode: string) => void
  /** Shown when the item has several prices: lets the cashier go back and pick another price */
  onChangePrice?: () => void
}

export const ProductQuantityModal: React.FC<ProductQuantityModalProps> = ({
  isOpen,
  product,
  currentCartQuantity = 0,
  onClose,
  onConfirm,
  onScanDifferentBarcode,
  onChangePrice
}) => {
  if (!isOpen || !product) return null

  const openedAtRef = useRef<number>(Date.now())
  useEffect(() => {
    openedAtRef.current = Date.now()
  }, [isOpen, product.id])

  const isWeightBased = isMeasurableUnit(product.unit)
  const isBaseUnitGram = isSmallSubUnit(product.unit)
  const measureLabels = getMeasureLabels(product.unit)

  // FIFO Stock Batches with distinct prices (oldest first)
  const activeBatches = useMemo(
    () => (product.stock_batches || []).filter((b) => Number(b.remaining_qty) > 0.0001),
    [product.stock_batches]
  )
  const distinctBatchPrices = useMemo(() => {
    const prices = new Set(activeBatches.map((b) => Number(b.selling_price) || 0).filter((p) => p > 0))
    return prices.size
  }, [activeBatches])
  // A price chosen in the price picker (main / extra price) is locked: batch prices must not override it
  const isFixedPriceOption = Boolean((product as any).fixed_price_option)
  const selectedPriceLabel: string | undefined = (product as any).price_option_label
  const hasMultiplePriceBatches = !isFixedPriceOption && distinctBatchPrices > 1
  const preferredBatchId: string | undefined = (product as any).preferred_batch_id
  const initialBatchId = activeBatches.some((b) => b.id === preferredBatchId) ? preferredBatchId : activeBatches[0]?.id
  const [selectedBatchId, setSelectedBatchId] = useState<string | undefined>(initialBatchId)

  useEffect(() => {
    setSelectedBatchId(initialBatchId)
  }, [product.id, isOpen, activeBatches.length, initialBatchId])

  const selectedBatch = useMemo(
    () => activeBatches.find((b) => b.id === selectedBatchId) || activeBatches[0],
    [activeBatches, selectedBatchId]
  )
  // Use batch price only when distinct multi-price FIFO batches exist; otherwise always trust product.price
  const effectiveUnitPrice =
    hasMultiplePriceBatches && selectedBatch && Number(selectedBatch.selling_price) > 0
      ? Number(selectedBatch.selling_price)
      : product.price
  const [hasModalImgError, setHasModalImgError] = useState(false)
  const activeModalImagePath = product.image_path || (product as any).imagePath
  const modalImgSrc = getProductImageSrc(activeModalImagePath, product.name, product.category_name)

  // Mode for weight-based items: 'weight' (Kg & g) or 'price' (Direct Rs. amount)
  const [entryMode, setEntryMode] = useState<'weight' | 'price'>('weight')

  // Dual Kg and Grams inputs for weight-based products
  const [kgInput, setKgInput] = useState<string>('0')
  const [gInput, setGInput] = useState<string>('500')
  // Direct price input in Rupees
  const [priceInput, setPriceInput] = useState<string>('')
  // Single input for count-based products (pcs, box, etc.)
  const [countInput, setCountInput] = useState<string>('1')

  // Active warning banner when cashier tries to exceed stock
  const [stockWarning, setStockWarning] = useState<string | null>(null)
  const warningTimeoutRef = useRef<any>(null)

  const triggerStockWarning = (msg: string) => {
    setStockWarning(msg)
    message.warning({ content: msg, key: 'pos-stock-limit', duration: 3 })
    if (warningTimeoutRef.current) clearTimeout(warningTimeoutRef.current)
    warningTimeoutRef.current = setTimeout(() => {
      setStockWarning(null)
    }, 4500)
  }

  const kgInputRef = useRef<HTMLInputElement>(null)
  const gInputRef = useRef<HTMLInputElement>(null)
  const priceInputRef = useRef<HTMLInputElement>(null)
  const countInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (isOpen && product) {
      setHasModalImgError(false)
      setEntryMode('weight')
      setStockWarning(null)
      const isWeight = isMeasurableUnit(product.unit)
      const isBaseGram = isSmallSubUnit(product.unit)
      const stock = product.current_stock ?? 0
      const isTracked = Boolean(product.track_inventory)

      if (isWeight) {
        let initialGrams = 500
        if (currentCartQuantity > 0) {
          initialGrams = isBaseGram ? Math.round(currentCartQuantity) : Math.round(currentCartQuantity * 1000)
        }
        if (isTracked && stock > 0) {
          const maxG = isBaseGram ? Math.round(stock) : Math.round(stock * 1000)
          if (initialGrams > maxG) {
            initialGrams = maxG
          }
        }
        const k = Math.floor(initialGrams / 1000)
        const g = Math.round(initialGrams % 1000)
        setKgInput(String(k))
        setGInput(String(g))

        // Precompute initial price
        const initialQty = isBaseGram ? initialGrams : initialGrams / 1000
        const initPrice = Math.round(initialQty * effectiveUnitPrice * 100) / 100
        setPriceInput(initPrice > 0 ? (Number.isInteger(initPrice) ? String(initPrice) : initPrice.toFixed(2)) : '')

        setTimeout(() => {
          if (kgInputRef.current) {
            kgInputRef.current.focus()
            kgInputRef.current.select()
          }
        }, 60)
      } else {
        let initial = currentCartQuantity > 0 ? currentCartQuantity : 1
        if (isTracked && stock > 0 && initial > stock) {
          initial = Math.floor(stock)
        }
        setCountInput(String(initial))

        setTimeout(() => {
          if (countInputRef.current) {
            countInputRef.current.focus()
            countInputRef.current.select()
          }
        }, 60)
      }
    }
  }, [isOpen, product?.id, currentCartQuantity, product?.unit, product?.track_inventory, product?.current_stock])

  const handleSwitchMode = (mode: 'weight' | 'price') => {
    setEntryMode(mode)
    if (mode === 'price') {
      setTimeout(() => {
        if (priceInputRef.current) {
          priceInputRef.current.focus()
          priceInputRef.current.select()
        }
      }, 50)
    } else {
      setTimeout(() => {
        if (kgInputRef.current) {
          kgInputRef.current.focus()
          kgInputRef.current.select()
        }
      }, 50)
    }
  }

  // Total weight in grams (combining kg and g)
  const totalGrams = useMemo(() => {
    if (!isWeightBased) return 0
    const k = parseFloat(kgInput) || 0
    const g = parseFloat(gInput) || 0
    return Math.max(0, Math.round(k * 1000 + g))
  }, [isWeightBased, kgInput, gInput])

  // Normalized quantity according to product's base unit ('kg' or 'g' or 'pcs')
  const normalizedQty = useMemo(() => {
    if (isWeightBased) {
      if (entryMode === 'price') {
        const p = parseFloat(priceInput) || 0
        if (!product || effectiveUnitPrice <= 0 || p <= 0) return 0
        if (isBaseUnitGram) {
          return Math.max(1, Math.round(p / effectiveUnitPrice))
        } else {
          return Math.max(0.001, Math.round((p / effectiveUnitPrice) * 1000) / 1000)
        }
      }
      // Weight mode
      if (totalGrams <= 0) return 0
      if (isBaseUnitGram) {
        return totalGrams // stored in grams
      } else {
        return Math.round((totalGrams / 1000) * 1000) / 1000 // stored in kg (e.g. 1.25)
      }
    }
    const raw = parseFloat(countInput) || 0
    return Math.max(1, Math.round(raw))
  }, [isWeightBased, entryMode, priceInput, isBaseUnitGram, totalGrams, countInput, product, effectiveUnitPrice])

  // FIFO split calculation when requested qty exceeds selected batch and multiple price batches exist
  const fifoSplitCalc = useMemo(() => {
    if (!hasMultiplePriceBatches || (isWeightBased && entryMode === 'price') || normalizedQty <= 0) {
      return null
    }
    const ordered = selectedBatch
      ? [selectedBatch, ...activeBatches.filter((b) => b.id !== selectedBatch.id)]
      : activeBatches
    let rem = normalizedQty
    const parts: Array<{ qty: number; price: number }> = []
    let total = 0
    for (const b of ordered) {
      if (rem <= 0.0001) break
      const take = Math.min(Number(b.remaining_qty) || 0, rem)
      if (take > 0.0001) {
        const bPrice = Number(b.selling_price) || effectiveUnitPrice
        parts.push({ qty: Math.round(take * 1000) / 1000, price: bPrice })
        total += take * bPrice
        rem = Math.round((rem - take) * 1000) / 1000
      }
    }
    if (rem > 0.0001) {
      const lastPrice = Number(ordered[ordered.length - 1]?.selling_price) || effectiveUnitPrice
      parts.push({ qty: rem, price: lastPrice })
      total += rem * lastPrice
    }
    const distinctUsed = new Set(parts.map((p) => p.price)).size
    if (distinctUsed <= 1) return null
    return {
      parts,
      total: Math.round(total * 100) / 100
    }
  }, [hasMultiplePriceBatches, isWeightBased, entryMode, normalizedQty, selectedBatch, activeBatches, effectiveUnitPrice])

  const displaySubtotal = useMemo(() => {
    if (!product) return 0
    if (isWeightBased && entryMode === 'price') {
      const p = parseFloat(priceInput) || 0
      return Math.round(p * 100) / 100
    }
    if (normalizedQty <= 0) return 0
    if (fifoSplitCalc) return fifoSplitCalc.total
    return Math.round(effectiveUnitPrice * normalizedQty * 100) / 100
  }, [product, isWeightBased, entryMode, priceInput, normalizedQty, fifoSplitCalc, effectiveUnitPrice])

  const productDiscountTiers = useMemo(
    () => parseDiscountTiers(product?.discount_tiers ?? (product as any)?.discountTiers),
    [product]
  )

  const modalDiscountPreview = useMemo(() => {
    if (!product || (isWeightBased && entryMode === 'price') || normalizedQty <= 0) {
      return { discount: 0 as number, promoLabel: undefined as string | undefined }
    }
    return computeItemDiscount(
      product.discount_type || (product as any).discountType,
      product.discount_value ?? (product as any).discountValue,
      product.discount_min_qty ?? (product as any).discountMinQty,
      product.discount_label || (product as any).discountLabel,
      normalizedQty,
      effectiveUnitPrice,
      productDiscountTiers
    )
  }, [product, isWeightBased, entryMode, normalizedQty, productDiscountTiers, effectiveUnitPrice])

  const netDisplaySubtotal = Math.max(0, Math.round((displaySubtotal - modalDiscountPreview.discount) * 100) / 100)

  const weightBreakdownText = useMemo(() => {
    if (!isWeightBased) {
      return `${normalizedQty} ${product.unit || 'pcs'} × ${formatCurrency(effectiveUnitPrice)}`
    }
    const k = Math.floor(totalGrams / 1000)
    const g = Math.round(totalGrams % 1000)
    
    let weightLabel = ''
    if (k > 0 && g > 0) {
      weightLabel = `${k} ${measureLabels.majorShort} ${g} ${measureLabels.minorShort} (${(totalGrams / 1000).toFixed(3)} ${measureLabels.majorShort})`
    } else if (k > 0) {
      weightLabel = `${k} ${measureLabels.majorShort} (${(totalGrams / 1000).toFixed(2)} ${measureLabels.majorShort})`
    } else {
      weightLabel = `${g} ${measureLabels.minorShort} (${(totalGrams / 1000).toFixed(3)} ${measureLabels.majorShort})`
    }

    const unitPriceLabel = isBaseUnitGram
      ? `${formatCurrency(effectiveUnitPrice)} / ${measureLabels.minorShort}`
      : `${formatCurrency(effectiveUnitPrice)} / ${measureLabels.majorShort}`

    if (entryMode === 'price') {
      return `Target: ${formatCurrency(displaySubtotal)} (${weightLabel} @ ${unitPriceLabel})`
    }

    return `${weightLabel} × ${unitPriceLabel}`
  }, [isWeightBased, totalGrams, normalizedQty, product, isBaseUnitGram, entryMode, displaySubtotal, effectiveUnitPrice])

  const isStockTracked = Boolean(product.track_inventory)
  const availableStock = product.current_stock ?? 0
  const isExceedingStock = isStockTracked && normalizedQty > availableStock
  const isOutOfStock = isStockTracked && availableStock <= 0

  const maxAvailableGrams = useMemo(() => {
    if (!isStockTracked) return Infinity
    return isBaseUnitGram ? Math.round(availableStock) : Math.round(availableStock * 1000)
  }, [isStockTracked, isBaseUnitGram, availableStock])

  const maxAllowedPrice = useMemo(() => {
    if (!isStockTracked || !effectiveUnitPrice || availableStock <= 0) return Infinity
    const maxQty = isBaseUnitGram ? maxAvailableGrams : maxAvailableGrams / 1000
    return Math.round(maxQty * effectiveUnitPrice * 100) / 100
  }, [isStockTracked, effectiveUnitPrice, isBaseUnitGram, maxAvailableGrams, availableStock])

  // Stepper for weight: increase/decrease by grams (e.g. +/- 250g)
  const handleStepWeight = (deltaGrams: number) => {
    let nextTotal = Math.max(50, Math.round(totalGrams + deltaGrams))
    if (isStockTracked && nextTotal > maxAvailableGrams) {
      triggerStockWarning(`Only ${availableStock} ${product.unit || 'kg'} available in store!`)
      nextTotal = maxAvailableGrams
    } else {
      setStockWarning(null)
    }
    const nextKg = Math.floor(nextTotal / 1000)
    const nextG = Math.round(nextTotal % 1000)
    setKgInput(String(nextKg))
    setGInput(String(nextG))
    const qty = isBaseUnitGram ? nextTotal : nextTotal / 1000
    const p = Math.round(qty * (effectiveUnitPrice || 0) * 100) / 100
    setPriceInput(p > 0 ? (Number.isInteger(p) ? String(p) : p.toFixed(2)) : '')
  }

  // Stepper for price: increase/decrease by Rs. 50
  const handleStepPrice = (deltaPrice: number) => {
    const currentPrice = parseFloat(priceInput) || 0
    let nextPrice = Math.max(10, Math.round(currentPrice + deltaPrice))
    if (isStockTracked && maxAllowedPrice < Infinity && nextPrice > maxAllowedPrice) {
      triggerStockWarning(`Maximum allowed amount for available stock (${availableStock} ${product.unit}) is Rs. ${maxAllowedPrice}!`)
      nextPrice = maxAllowedPrice
    } else {
      setStockWarning(null)
    }
    setPriceInput(Number.isInteger(nextPrice) ? String(nextPrice) : nextPrice.toFixed(2))
    if (product && effectiveUnitPrice > 0) {
      const grams = isBaseUnitGram
        ? Math.round(nextPrice / effectiveUnitPrice)
        : Math.round((nextPrice / effectiveUnitPrice) * 1000)
      setKgInput(String(Math.floor(grams / 1000)))
      setGInput(String(Math.round(grams % 1000)))
    }
  }

  // Set preset for price
  const handleSetPricePreset = (val: number) => {
    let finalVal = val
    if (isStockTracked && maxAllowedPrice < Infinity && val > maxAllowedPrice) {
      triggerStockWarning(`Maximum allowed amount for available stock (${availableStock} ${product.unit}) is Rs. ${maxAllowedPrice}!`)
      finalVal = maxAllowedPrice
    } else {
      setStockWarning(null)
    }
    setPriceInput(Number.isInteger(finalVal) ? String(finalVal) : finalVal.toFixed(2))
    if (product && effectiveUnitPrice > 0) {
      const grams = isBaseUnitGram
        ? Math.round(finalVal / effectiveUnitPrice)
        : Math.round((finalVal / effectiveUnitPrice) * 1000)
      setKgInput(String(Math.floor(grams / 1000)))
      setGInput(String(Math.round(grams % 1000)))
    }
  }

  // Stepper for piece items
  const handleStepCount = (delta: number) => {
    const current = parseFloat(countInput) || 0
    let next = Math.max(1, Math.round(current + delta))
    if (isStockTracked && next > availableStock) {
      triggerStockWarning(`Only ${availableStock} ${product.unit || 'pcs'} available in store!`)
      next = Math.max(1, Math.floor(availableStock))
    } else {
      setStockWarning(null)
    }
    setCountInput(String(next))
    countInputRef.current?.focus()
  }

  // Helper to apply weight values clamped to available stock
  const handleSetWeightPreset = (k: number, g: number) => {
    let grams = k * 1000 + g
    if (isStockTracked && grams > maxAvailableGrams) {
      triggerStockWarning(`Only ${availableStock} ${product.unit || 'kg'} available in store!`)
      grams = maxAvailableGrams
    } else {
      setStockWarning(null)
    }
    const finalKg = Math.floor(grams / 1000)
    const finalG = Math.round(grams % 1000)
    setKgInput(String(finalKg))
    setGInput(String(finalG))
    const qty = isBaseUnitGram ? grams : grams / 1000
    const p = Math.round(qty * (effectiveUnitPrice || 0) * 100) / 100
    setPriceInput(p > 0 ? (Number.isInteger(p) ? String(p) : p.toFixed(2)) : '')
  }

  const handleKgChange = (val: string) => {
    const clean = val.replace(/[^\d]/g, '')
    const k = parseFloat(clean) || 0
    const currentG = parseFloat(gInput) || 0
    const proposedGrams = k * 1000 + currentG

    if (isStockTracked && proposedGrams > maxAvailableGrams) {
      triggerStockWarning(`Only ${availableStock} ${product.unit || 'kg'} available in store!`)
      const maxKg = Math.floor(maxAvailableGrams / 1000)
      const remG = Math.round(maxAvailableGrams % 1000)
      setKgInput(String(maxKg))
      setGInput(String(remG))
      const qty = isBaseUnitGram ? maxAvailableGrams : maxAvailableGrams / 1000
      const p = Math.round(qty * (effectiveUnitPrice || 0) * 100) / 100
      setPriceInput(p > 0 ? (Number.isInteger(p) ? String(p) : p.toFixed(2)) : '')
      return
    }

    setKgInput(clean)
    setStockWarning(null)
    const grams = k * 1000 + currentG
    const qty = isBaseUnitGram ? grams : grams / 1000
    const p = Math.round(qty * (effectiveUnitPrice || 0) * 100) / 100
    setPriceInput(p > 0 ? (Number.isInteger(p) ? String(p) : p.toFixed(2)) : '')
  }

  const handleGChange = (val: string) => {
    const clean = val.replace(/[^\d]/g, '')
    const g = parseFloat(clean) || 0
    const currentK = parseFloat(kgInput) || 0
    const proposedGrams = currentK * 1000 + g

    if (isStockTracked && proposedGrams > maxAvailableGrams) {
      triggerStockWarning(`Only ${availableStock} ${product.unit || 'kg'} available in store!`)
      const maxKg = Math.floor(maxAvailableGrams / 1000)
      const remG = Math.round(maxAvailableGrams % 1000)
      setKgInput(String(maxKg))
      setGInput(String(remG))
      const qty = isBaseUnitGram ? maxAvailableGrams : maxAvailableGrams / 1000
      const p = Math.round(qty * (effectiveUnitPrice || 0) * 100) / 100
      setPriceInput(p > 0 ? (Number.isInteger(p) ? String(p) : p.toFixed(2)) : '')
      return
    }

    setGInput(clean)
    setStockWarning(null)
    const grams = currentK * 1000 + g
    const qty = isBaseUnitGram ? grams : grams / 1000
    const p = Math.round(qty * (effectiveUnitPrice || 0) * 100) / 100
    setPriceInput(p > 0 ? (Number.isInteger(p) ? String(p) : p.toFixed(2)) : '')
  }

  const handlePriceChange = (val: string) => {
    const clean = val.replace(/[^\d.]/g, '')
    const p = parseFloat(clean) || 0

    if (isStockTracked && maxAllowedPrice < Infinity && p > maxAllowedPrice) {
      triggerStockWarning(`Maximum allowed amount for available stock (${availableStock} ${product.unit}) is Rs. ${maxAllowedPrice}!`)
      setPriceInput(Number.isInteger(maxAllowedPrice) ? String(maxAllowedPrice) : maxAllowedPrice.toFixed(2))
      const maxKg = Math.floor(maxAvailableGrams / 1000)
      const remG = Math.round(maxAvailableGrams % 1000)
      setKgInput(String(maxKg))
      setGInput(String(remG))
      return
    }

    setPriceInput(clean)
    setStockWarning(null)
    if (product && effectiveUnitPrice > 0 && p > 0) {
      const grams = isBaseUnitGram
        ? Math.round(p / effectiveUnitPrice)
        : Math.round((p / effectiveUnitPrice) * 1000)
      const k = Math.floor(grams / 1000)
      const g = Math.round(grams % 1000)
      setKgInput(String(k))
      setGInput(String(g))
    } else {
      setKgInput('0')
      setGInput('0')
    }
  }

  const handleCountChange = (val: string) => {
    const clean = val.replace(/[^\d]/g, '')
    const num = parseFloat(clean) || 0
    if (isStockTracked && num > availableStock) {
      triggerStockWarning(`Only ${availableStock} ${product.unit || 'pcs'} available in store!`)
      setCountInput(String(Math.max(0, Math.floor(availableStock))))
      return
    }
    setCountInput(clean)
    setStockWarning(null)
  }

  // On blur of grams, if cashier typed 1000 or more, roll it over to kg cleanly
  const handleGBlur = () => {
    const gNum = parseFloat(gInput) || 0
    if (gNum >= 1000) {
      const extraKg = Math.floor(gNum / 1000)
      const remG = Math.round(gNum % 1000)
      const currentKg = parseFloat(kgInput) || 0
      setKgInput(String(currentKg + extraKg))
      setGInput(String(remG))
    }
  }

  const handleConfirm = () => {
    if (isExceedingStock) {
      triggerStockWarning(`Only ${availableStock} ${product.unit || 'pcs'} available in store!`)
      return
    }
    if (normalizedQty > 0) {
      const customSubtotal = (isWeightBased && entryMode === 'price')
        ? Math.round((parseFloat(priceInput) || 0) * 100) / 100
        : (fifoSplitCalc ? fifoSplitCalc.total : undefined)

      const productWithBatch: Product = isFixedPriceOption
        ? product // locked price; stock is deducted FIFO from the oldest batches
        : selectedBatch
        ? {
            ...product,
            price: effectiveUnitPrice,
            cost_price: selectedBatch.cost_price ?? product.cost_price,
            selected_batch_id: selectedBatch.id
          } as any
        : product

      onConfirm(productWithBatch, normalizedQty, customSubtotal)
      onClose()
    }
  }

  // Intercept hardware barcode scans while this Quantity Modal is open so barcode digits
  // never get dumped into the quantity input box!
  // - Scanning the SAME product increments quantity by +1 cleanly.
  // - Scanning a DIFFERENT product confirms the current item and opens the newly scanned item.
  useBarcodeScanner(
    (rawCode) => {
      const cleanCode = sanitizeBarcode(rawCode)
      if (!cleanCode) return

      const isSameProduct =
        barcodesMatch(product.barcode, cleanCode) ||
        barcodesMatch(product.item_code, cleanCode)

      if (isSameProduct) {
        playScanBeep('success')
        if (!isWeightBased) {
          handleStepCount(1)
        }
        return
      }

      // Different barcode scanned: confirm current product first, then hand off to POS scanner
      if (!isExceedingStock && normalizedQty > 0) {
        handleConfirm()
      } else {
        onClose()
      }
      if (onScanDifferentBarcode) {
        setTimeout(() => {
          onScanDifferentBarcode(cleanCode)
        }, 40)
      }
    },
    { captureInInputs: true, minLength: 4, enabled: isOpen }
  )

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.defaultPrevented) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
        onClose()
      } else if (e.key === 'Enter') {
        // Ignore stray Enter within 120ms of opening (e.g., trailing Enter from hardware barcode scanner)
        if (Date.now() - openedAtRef.current < 120) {
          e.preventDefault()
          e.stopPropagation()
          e.stopImmediatePropagation()
          return
        }
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
        if (!isExceedingStock && normalizedQty > 0) {
          handleConfirm()
        }
      } else if (e.key === 'F2' || (e.altKey && (e.key === 'w' || e.key === 'W' || e.key === 'p' || e.key === 'P'))) {
        e.preventDefault()
        if (isWeightBased) {
          handleSwitchMode(entryMode === 'weight' ? 'price' : 'weight')
        }
      } else if (e.key === 'ArrowUp' || e.key === '+') {
        e.preventDefault()
        if (isWeightBased) {
          if (entryMode === 'price') {
            handleStepPrice(50)
          } else {
            handleStepWeight(250)
          }
        } else {
          handleStepCount(1)
        }
      } else if (e.key === 'ArrowDown' || e.key === '-') {
        e.preventDefault()
        if (isWeightBased) {
          if (entryMode === 'price') {
            handleStepPrice(-50)
          } else {
            handleStepWeight(-250)
          }
        } else {
          handleStepCount(-1)
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [totalGrams, countInput, priceInput, entryMode, product, normalizedQty, isWeightBased, isExceedingStock, selectedBatch, fifoSplitCalc, effectiveUnitPrice])

  const weightPresets = measureLabels.kind === 'volume'
    ? [
        { label: '100 ml', kg: 0, g: 100, grams: 100 },
        { label: '250 ml', kg: 0, g: 250, grams: 250 },
        { label: '500 ml', kg: 0, g: 500, grams: 500 },
        { label: '750 ml', kg: 0, g: 750, grams: 750 },
        { label: '1.0 l', kg: 1, g: 0, grams: 1000 },
        { label: '1.5 l', kg: 1, g: 500, grams: 1500 },
        { label: '2.0 l', kg: 2, g: 0, grams: 2000 },
        { label: '2.5 l', kg: 2, g: 500, grams: 2500 },
        { label: '3.0 l', kg: 3, g: 0, grams: 3000 },
        { label: '5.0 l', kg: 5, g: 0, grams: 5000 }
      ]
    : [
        { label: '250 g', kg: 0, g: 250, grams: 250 },
        { label: '500 g', kg: 0, g: 500, grams: 500 },
        { label: '750 g', kg: 0, g: 750, grams: 750 },
        { label: '1.0 kg', kg: 1, g: 0, grams: 1000 },
        { label: '1.25 kg', kg: 1, g: 250, grams: 1250 },
        { label: '1.5 kg', kg: 1, g: 500, grams: 1500 },
        { label: '2.0 kg', kg: 2, g: 0, grams: 2000 },
        { label: '2.5 kg', kg: 2, g: 500, grams: 2500 },
        { label: '3.0 kg', kg: 3, g: 0, grams: 3000 },
        { label: '5.0 kg', kg: 5, g: 0, grams: 5000 }
      ]

  const countPresets = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15]

  return (
    <div className="qty-modal-overlay" onClick={onClose}>
      <div className="qty-modal-container" onClick={(e) => e.stopPropagation()}>
        {/* Left Column: Product Information & Live Price Summary */}
        <div className="qty-modal-sidebar">
          {/* Product Header Card */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <div
                style={{
                  width: 68,
                  height: 68,
                  borderRadius: 18,
                  overflow: 'hidden',
                  background: '#f0fdf4',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  border: '1.5px solid #bbf7d0'
                }}
              >
                {!hasModalImgError && modalImgSrc ? (
                  <img
                    src={modalImgSrc}
                    alt={product.name}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    onError={(e) => {
                      const clean = activeModalImagePath?.replace(/^\/+/, '') || ''
                      if (e.currentTarget.src.startsWith('app-images:///')) {
                        const cached = typeof window !== 'undefined' ? localStorage.getItem(`pos_img_${clean}`) : null
                        if (cached) {
                          e.currentTarget.src = cached
                        } else {
                          e.currentTarget.src = `/images/${clean}`
                        }
                      } else {
                        setHasModalImgError(true)
                      }
                    }}
                  />
                ) : (
                  <ShoppingBag size={34} color="#16a34a" />
                )}
              </div>

              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    fontSize: 17.5,
                    fontWeight: 800,
                    color: '#0f172a',
                    lineHeight: 1.3,
                    wordBreak: 'break-word',
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden'
                  }}
                  title={product.name}
                >
                  {product.name}
                </div>
                <div
                  style={{
                    fontSize: 13.5,
                    color: '#64748b',
                    fontWeight: 600,
                    marginTop: 4
                  }}
                >
                  {formatCurrency(effectiveUnitPrice)} / {product.unit || 'pcs'}
                </div>
                {selectedPriceLabel && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 800,
                        color: '#1d4ed8',
                        background: '#eff6ff',
                        border: '1px solid #bfdbfe',
                        padding: '2px 8px',
                        borderRadius: 99
                      }}
                    >
                      {selectedPriceLabel}
                    </span>
                    {onChangePrice && (
                      <button
                        type="button"
                        onClick={onChangePrice}
                        style={{
                          fontSize: 11,
                          fontWeight: 800,
                          color: '#475569',
                          background: '#ffffff',
                          border: '1px solid #cbd5e1',
                          padding: '2px 8px',
                          borderRadius: 99,
                          cursor: 'pointer',
                          fontFamily: 'inherit'
                        }}
                        title="Pick a different price for this item"
                      >
                        Change price
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Inventory / Unit Badge */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span
                style={{
                  background: '#f1f5f9',
                  color: '#334155',
                  padding: '5px 12px',
                  borderRadius: 20,
                  fontSize: 12,
                  fontWeight: 700,
                  border: '1px solid #e2e8f0'
                }}
              >
                Unit: {product.unit || 'pcs'}
              </span>
              {isStockTracked ? (
                <span
                  style={{
                    background: isOutOfStock
                      ? '#fef2f2'
                      : availableStock <= 5
                      ? '#fffbeb'
                      : '#f0fdf4',
                    color: isOutOfStock
                      ? '#b91c1c'
                      : availableStock <= 5
                      ? '#b45309'
                      : '#15803d',
                    padding: '5px 12px',
                    borderRadius: 20,
                    fontSize: 12,
                    fontWeight: 800,
                    border: '1px solid #e2e8f0',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6
                  }}
                >
                  <span>Store:</span>
                  <span style={{ fontWeight: 900 }}>
                    {availableStock} {product.unit || 'pcs'}
                  </span>
                  {isOutOfStock && <span style={{ color: '#ef4444' }}>(Out of stock)</span>}
                </span>
              ) : (
                <span
                  style={{
                    background: '#f1f5f9',
                    color: '#64748b',
                    padding: '5px 12px',
                    borderRadius: 20,
                    fontSize: 11.5,
                    fontWeight: 700
                  }}
                >
                  Unmetered Stock
                </span>
              )}
            </div>
          </div>

          {/* Subtotal Display Card */}
          <div
            style={{
              background: 'linear-gradient(145deg, #f0fdf4 0%, #ffffff 100%)',
              border: '1.5px solid #86efac',
              borderRadius: 20,
              padding: '18px 16px',
              textAlign: 'center',
              boxShadow: '0 4px 14px rgba(22, 163, 74, 0.12)'
            }}
          >
            <div
              style={{
                fontSize: 11.5,
                fontWeight: 800,
                color: '#166534',
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                marginBottom: 6
              }}
            >
              Estimated Amount
            </div>
            <div
              style={{
                fontSize: 32,
                fontWeight: 900,
                color: '#15803d',
                letterSpacing: '-0.02em',
                lineHeight: 1.15
              }}
            >
              {formatCurrency(netDisplaySubtotal)}
            </div>
            {modalDiscountPreview.discount > 0 && (
              <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: '#64748b', textDecoration: 'line-through', fontWeight: 700 }}>
                  {formatCurrency(displaySubtotal)}
                </span>
                <span style={{ fontSize: 11, fontWeight: 800, color: '#15803d', background: '#dcfce7', padding: '1px 7px', borderRadius: 99, border: '1px solid #86efac' }}>
                  -{formatCurrency(modalDiscountPreview.discount)}
                </span>
              </div>
            )}
            {modalDiscountPreview.promoLabel && (
              <div style={{ marginTop: 4, fontSize: 11, fontWeight: 700, color: modalDiscountPreview.discount > 0 ? '#1d4ed8' : '#b45309' }}>
                {modalDiscountPreview.promoLabel}
              </div>
            )}
            <div
              style={{
                fontSize: 12,
                color: '#475569',
                fontWeight: 600,
                marginTop: 8,
                paddingTop: 8,
                borderTop: '1px dashed #bbf7d0',
                wordBreak: 'break-word'
              }}
            >
              {weightBreakdownText}
            </div>
          </div>

          {/* Keyboard Shortcuts Hint */}
          <div
            style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: 14,
              padding: '10px 12px',
              fontSize: 11,
              color: '#64748b',
              display: 'flex',
              flexDirection: 'column',
              gap: 4
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Confirm & Add:</span>
              <kbd style={{ background: '#ffffff', color: '#334155', border: '1px solid #cbd5e1', padding: '1px 5px', borderRadius: 4, fontWeight: 700 }}>Enter</kbd>
            </div>
            {isWeightBased && (
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Switch Mode:</span>
                <kbd style={{ background: '#ffffff', color: '#334155', border: '1px solid #cbd5e1', padding: '1px 5px', borderRadius: 4, fontWeight: 700 }}>F2</kbd>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Step (+ / -):</span>
              <kbd style={{ background: '#ffffff', color: '#334155', border: '1px solid #cbd5e1', padding: '1px 5px', borderRadius: 4, fontWeight: 700 }}>↑ / ↓</kbd>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Cancel:</span>
              <kbd style={{ background: '#ffffff', color: '#334155', border: '1px solid #cbd5e1', padding: '1px 5px', borderRadius: 4, fontWeight: 700 }}>Esc</kbd>
            </div>
          </div>
        </div>

        {/* Right Column: Keypad, Inputs & Actions */}
        <div className="qty-modal-content">
          {/* Top Row: Mode Switcher & Close button */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
            {isWeightBased ? (
              <div
                style={{
                  display: 'flex',
                  background: '#f1f5f9',
                  padding: 4,
                  borderRadius: 15,
                  flex: 1,
                  maxWidth: 420,
                  border: '1.5px solid #e2e8f0'
                }}
              >
                <button
                  type="button"
                  onClick={() => handleSwitchMode('weight')}
                  className={`qty-mode-tab ${entryMode === 'weight' ? 'active' : 'inactive'}`}
                >
                  <Scale size={18} strokeWidth={2.5} />
                  <span>{measureLabels.modeLabel}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchMode('price')}
                  className={`qty-mode-tab ${entryMode === 'price' ? 'active' : 'inactive'}`}
                >
                  <Banknote size={18} strokeWidth={2.5} />
                  <span>By Price (Rs.)</span>
                </button>
              </div>
            ) : (
              <div style={{ fontSize: 17.5, fontWeight: 800, color: '#1e293b' }}>
                Enter Item Quantity ({product.unit || 'pcs'})
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              style={{
                width: 38,
                height: 38,
                borderRadius: 12,
                border: '1px solid #e2e8f0',
                background: '#f8fafc',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#64748b',
                transition: 'all 0.15s ease'
              }}
              title="Close (Esc)"
            >
              <X size={20} />
            </button>
          </div>

          {/* Active Stock Typing Warning Alert */}
          {hasMultiplePriceBatches && (
            <div
              style={{
                background: '#f0f9ff',
                border: '1.5px solid #7dd3fc',
                borderRadius: 12,
                padding: '8px 12px',
                display: 'flex',
                flexDirection: 'column',
                gap: 6
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 800, color: '#0369a1', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                Stock Price Batches (Old Stock Sells First)
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {activeBatches.map((b, idx) => {
                  const isSel = selectedBatch?.id === b.id
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setSelectedBatchId(b.id)}
                      style={{
                        padding: '5px 10px',
                        borderRadius: 8,
                        border: isSel ? '2px solid #0284c7' : '1px solid #bae6fd',
                        background: isSel ? '#0284c7' : '#ffffff',
                        color: isSel ? '#ffffff' : '#0c4a6e',
                        fontSize: 11.5,
                        fontWeight: 800,
                        cursor: 'pointer'
                      }}
                    >
                      {idx === 0 ? 'Old Stock' : `New Batch #${idx + 1}`}: {formatCurrency(b.selling_price)} ({b.remaining_qty} {product.unit || 'pcs'})
                    </button>
                  )
                })}
              </div>
              {fifoSplitCalc && (
                <div style={{ fontSize: 11.5, fontWeight: 700, color: '#0369a1' }}>
                  FIFO Split: {fifoSplitCalc.parts.map((p) => `${p.qty} × ${formatCurrency(p.price)}`).join(' + ')} = {formatCurrency(fifoSplitCalc.total)}
                </div>
              )}
            </div>
          )}

          {stockWarning && (
            <div
              style={{
                background: '#fef2f2',
                border: '2px solid #ef4444',
                borderRadius: 14,
                padding: '9px 14px',
                color: '#b91c1c',
                fontSize: 13,
                fontWeight: 800,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                animation: 'shake 0.35s ease',
                boxShadow: '0 4px 14px rgba(239, 68, 68, 0.15)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={18} color="#dc2626" style={{ flexShrink: 0 }} />
                <span>{stockWarning}</span>
              </div>
              <span
                style={{
                  fontSize: 11,
                  background: '#dc2626',
                  color: '#ffffff',
                  padding: '3px 8px',
                  borderRadius: 6,
                  fontWeight: 800,
                  whiteSpace: 'nowrap'
                }}
              >
                Cannot exceed stock
              </span>
            </div>
          )}

          {/* Stepper & Input Row */}
          {isWeightBased ? (
            entryMode === 'weight' ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  background: '#f8fafc',
                  border: '2px solid #e2e8f0',
                  borderRadius: 20,
                  padding: '10px 16px'
                }}
              >
                <button
                  type="button"
                  onClick={() => handleStepWeight(-250)}
                  className="qty-stepper-btn"
                  title={`Decrease 250${measureLabels.minorShort} (-)`}
                >
                  <Minus size={22} strokeWidth={3} />
                </button>

                {/* Major Unit Input (kg or l) */}
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <div style={{ fontSize: 11.5, fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
                    {measureLabels.majorFull}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, width: '100%', justifyContent: 'center' }}>
                    <input
                      ref={kgInputRef}
                      type="text"
                      inputMode="numeric"
                      value={kgInput}
                      onChange={(e) => handleKgChange(e.target.value)}
                      placeholder="0"
                      style={{
                        width: '85px',
                        textAlign: 'center',
                        fontSize: 30,
                        fontWeight: 900,
                        color: '#0f172a',
                        border: 'none',
                        background: 'transparent',
                        outline: 'none',
                        fontFamily: 'inherit'
                      }}
                    />
                    <span style={{ fontSize: 16, fontWeight: 800, color: '#94a3b8' }}>{measureLabels.majorShort}</span>
                  </div>
                </div>

                <div style={{ width: 1.5, height: 46, background: '#cbd5e1' }} />

                {/* Minor Unit Input (g or ml) */}
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <div style={{ fontSize: 11.5, fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
                    {measureLabels.minorFull}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, width: '100%', justifyContent: 'center' }}>
                    <input
                      ref={gInputRef}
                      type="text"
                      inputMode="numeric"
                      value={gInput}
                      onChange={(e) => handleGChange(e.target.value)}
                      onBlur={handleGBlur}
                      placeholder="0"
                      style={{
                        width: '105px',
                        textAlign: 'center',
                        fontSize: 30,
                        fontWeight: 900,
                        color: '#0f172a',
                        border: 'none',
                        background: 'transparent',
                        outline: 'none',
                        fontFamily: 'inherit'
                      }}
                    />
                    <span style={{ fontSize: 16, fontWeight: 800, color: '#94a3b8' }}>{measureLabels.minorShort}</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleStepWeight(250)}
                  className="qty-stepper-btn primary"
                  title={`Increase 250${measureLabels.minorShort} (+)`}
                >
                  <Plus size={22} strokeWidth={3} />
                </button>
              </div>
            ) : (
              /* Price Entry Mode */
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  background: '#f0fdf4',
                  border: '2px solid #86efac',
                  borderRadius: 20,
                  padding: '10px 16px'
                }}
              >
                <button
                  type="button"
                  onClick={() => handleStepPrice(-50)}
                  className="qty-stepper-btn"
                  title="Decrease Rs. 50 (-)"
                >
                  <Minus size={22} strokeWidth={3} />
                </button>

                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <div style={{ fontSize: 11.5, fontWeight: 800, color: '#16a34a', textTransform: 'uppercase' }}>
                    Desired Customer Bill Amount
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%' }}>
                    <span style={{ fontSize: 22, fontWeight: 900, color: '#16a34a' }}>Rs.</span>
                    <input
                      ref={priceInputRef}
                      type="text"
                      inputMode="decimal"
                      value={priceInput}
                      onChange={(e) => handlePriceChange(e.target.value)}
                      placeholder="0.00"
                      style={{
                        width: '210px',
                        textAlign: 'center',
                        fontSize: 32,
                        fontWeight: 900,
                        color: '#15803d',
                        border: 'none',
                        background: 'transparent',
                        outline: 'none',
                        fontFamily: 'inherit'
                      }}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleStepPrice(50)}
                  className="qty-stepper-btn primary"
                  title="Increase Rs. 50 (+)"
                >
                  <Plus size={22} strokeWidth={3} />
                </button>
              </div>
            )
          ) : (
            /* Count / Pcs Entry */
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                background: '#f8fafc',
                border: '2px solid #e2e8f0',
                borderRadius: 18,
                padding: '8px 14px'
              }}
            >
              <button
                type="button"
                onClick={() => handleStepCount(-1)}
                className="qty-stepper-btn"
                title="Decrease 1 (-)"
              >
                <Minus size={20} strokeWidth={3} />
              </button>

              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
                  Quantity ({product.unit || 'pcs'})
                </div>
                <input
                  ref={countInputRef}
                  type="text"
                  inputMode="numeric"
                  value={countInput}
                  onChange={(e) => handleCountChange(e.target.value)}
                  placeholder="1"
                  style={{
                    width: '100%',
                    textAlign: 'center',
                    fontSize: 28,
                    fontWeight: 900,
                    color: '#0f172a',
                    border: 'none',
                    background: 'transparent',
                    outline: 'none',
                    fontFamily: 'inherit'
                  }}
                />
              </div>

              <button
                type="button"
                onClick={() => handleStepCount(1)}
                className="qty-stepper-btn primary"
                title="Increase 1 (+)"
              >
                <Plus size={20} strokeWidth={3} />
              </button>
            </div>
          )}

          {/* Quick Preset Buttons Grid */}
          <div>
            <div
              style={{
                fontSize: 11.5,
                fontWeight: 800,
                color: '#64748b',
                textTransform: 'uppercase',
                marginBottom: 6,
                letterSpacing: '0.04em'
              }}
            >
              {isWeightBased
                ? entryMode === 'weight'
                  ? measureLabels.presetHeading
                  : 'Quick Cash Amounts'
                : 'Quick Quantities'}
            </div>

            {isWeightBased ? (
              entryMode === 'weight' ? (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(5, 1fr)',
                    gap: 6
                  }}
                >
                  {weightPresets.map((preset) => {
                    const isSelected = totalGrams === preset.grams
                    const isOverStock = isStockTracked && preset.grams > maxAvailableGrams
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => handleSetWeightPreset(preset.kg, preset.g)}
                        className={`qty-preset-btn ${isSelected ? 'active' : ''}`}
                        style={isOverStock ? { opacity: 0.45 } : undefined}
                        title={isOverStock ? `Only ${availableStock} ${product.unit || 'kg'} available in store` : undefined}
                      >
                        {preset.label}
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(4, 1fr)',
                    gap: 6
                  }}
                >
                  {[200, 300, 500, 750, 1000, 1500, 2000, 2500].map((presetVal) => {
                    const isSelected = parseFloat(priceInput) === presetVal
                    const isOverStock = isStockTracked && maxAllowedPrice < Infinity && presetVal > maxAllowedPrice
                    return (
                      <button
                        key={presetVal}
                        type="button"
                        onClick={() => handleSetPricePreset(presetVal)}
                        className={`qty-preset-btn ${isSelected ? 'active' : ''}`}
                        style={isOverStock ? { opacity: 0.45 } : undefined}
                        title={isOverStock ? `Maximum amount for available stock is Rs. ${maxAllowedPrice}` : undefined}
                      >
                        Rs. {presetVal}
                      </button>
                    )
                  })}
                </div>
              )
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(5, 1fr)',
                  gap: 6
                }}
              >
                {countPresets.map((num) => {
                  const isSelected = parseFloat(countInput) === num
                  const isOverStock = isStockTracked && num > availableStock
                  return (
                    <button
                      key={num}
                      type="button"
                      onClick={() => {
                        handleCountChange(String(num))
                        countInputRef.current?.focus()
                      }}
                      className={`qty-preset-btn ${isSelected ? 'active' : ''}`}
                      style={isOverStock ? { opacity: 0.45 } : undefined}
                      title={isOverStock ? `Only ${availableStock} ${product.unit || 'pcs'} available in store` : undefined}
                    >
                      {num} {product.unit || ''}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* Quick Increment & Tier Offer Chips */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {isWeightBased ? (
              entryMode === 'weight' ? (
                <>
                  <button type="button" onClick={() => handleStepWeight(100)} className="qty-chip-btn">+100 {measureLabels.minorShort}</button>
                  <button type="button" onClick={() => handleStepWeight(250)} className="qty-chip-btn">+250 {measureLabels.minorShort}</button>
                  <button type="button" onClick={() => handleStepWeight(500)} className="qty-chip-btn">+500 {measureLabels.minorShort}</button>
                  <button type="button" onClick={() => handleStepWeight(1000)} className="qty-chip-btn">+1 {measureLabels.majorShort}</button>
                  <button
                    type="button"
                    onClick={() => {
                      setKgInput('0')
                      setGInput('0')
                      setPriceInput('')
                    }}
                    className="qty-chip-btn"
                    style={{ color: '#ef4444' }}
                  >
                    Clear
                  </button>
                </>
              ) : (
                <>
                  <button type="button" onClick={() => handleStepPrice(50)} className="qty-chip-btn">+Rs. 50</button>
                  <button type="button" onClick={() => handleStepPrice(100)} className="qty-chip-btn">+Rs. 100</button>
                  <button type="button" onClick={() => handleStepPrice(200)} className="qty-chip-btn">+Rs. 200</button>
                  <button type="button" onClick={() => handleStepPrice(500)} className="qty-chip-btn">+Rs. 500</button>
                  <button
                    type="button"
                    onClick={() => {
                      setPriceInput('')
                      setKgInput('0')
                      setGInput('0')
                    }}
                    className="qty-chip-btn"
                    style={{ color: '#ef4444' }}
                  >
                    Clear
                  </button>
                </>
              )
            ) : (
              <>
                {productDiscountTiers.length > 0 &&
                  productDiscountTiers.map((tier) => (
                    <button
                      key={`tier-${tier.minQty}`}
                      type="button"
                      onClick={() => {
                        if (isStockTracked && tier.minQty > availableStock) {
                          triggerStockWarning(`Only ${availableStock} ${product.unit || 'pcs'} available!`)
                          return
                        }
                        setCountInput(String(tier.minQty))
                      }}
                      className="qty-chip-btn"
                      style={{
                        background: normalizedQty >= tier.minQty ? '#dbeafe' : '#eff6ff',
                        borderColor: '#93c5fd',
                        color: '#1e40af',
                        fontWeight: 800
                      }}
                    >
                      {formatTierPill(tier, effectiveUnitPrice)}
                    </button>
                  ))}
                <button type="button" onClick={() => handleStepCount(1)} className="qty-chip-btn">+1</button>
                <button type="button" onClick={() => handleStepCount(2)} className="qty-chip-btn">+2</button>
                <button type="button" onClick={() => handleStepCount(5)} className="qty-chip-btn">+5</button>
                <button type="button" onClick={() => handleStepCount(10)} className="qty-chip-btn">+10</button>
                <button
                  type="button"
                  onClick={() => setCountInput('1')}
                  className="qty-chip-btn"
                  style={{ color: '#ef4444' }}
                >
                  Reset
                </button>
              </>
            )}
          </div>

          {/* Exceeding Stock Warning Ribbon */}
          {isExceedingStock && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                background: '#fef2f2',
                border: '1.5px solid #fecaca',
                borderRadius: 14,
                padding: '10px 14px',
                color: '#b91c1c',
                fontSize: 12.5,
                fontWeight: 700
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={18} color="#dc2626" />
                <span>
                  Only <strong>{availableStock} {product.unit || 'pcs'}</strong> available in store! (Cannot enter {normalizedQty} {product.unit || 'pcs'})
                </span>
              </div>
              {availableStock > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (isWeightBased) {
                      const totalG = isBaseUnitGram ? Math.round(availableStock) : Math.round(availableStock * 1000)
                      handleSetWeightPreset(Math.floor(totalG / 1000), Math.round(totalG % 1000))
                    } else {
                      setCountInput(String(Math.floor(availableStock)))
                    }
                  }}
                  style={{
                    padding: '5px 10px',
                    borderRadius: 8,
                    border: '1px solid #dc2626',
                    background: '#ffffff',
                    color: '#dc2626',
                    fontWeight: 800,
                    fontSize: 11.5,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                >
                  Set to max available ({availableStock})
                </button>
              )}
            </div>
          )}

          {/* Action Buttons Footer */}
          <div
            style={{
              display: 'flex',
              gap: 12,
              paddingTop: 10,
              borderTop: '1px solid #f1f5f9',
              marginTop: 'auto'
            }}
          >
            <button
              type="button"
              onClick={onClose}
              style={{
                flex: 1,
                padding: '14px 20px',
                borderRadius: 14,
                border: '1.5px solid #cbd5e1',
                background: '#ffffff',
                color: '#475569',
                fontSize: 15,
                fontWeight: 700,
                cursor: 'pointer',
                fontFamily: 'inherit',
                transition: 'all 0.15s ease'
              }}
            >
              Cancel (Esc)
            </button>

            <button
              type="button"
              onClick={handleConfirm}
              disabled={normalizedQty <= 0 || isExceedingStock}
              style={{
                flex: 2,
                padding: '14px 24px',
                borderRadius: 14,
                border: 'none',
                background: (normalizedQty <= 0 || isExceedingStock)
                  ? '#94a3b8'
                  : 'linear-gradient(135deg, #16a34a 0%, #15803d 100%)',
                color: '#ffffff',
                fontSize: 16,
                fontWeight: 800,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                cursor: (normalizedQty <= 0 || isExceedingStock) ? 'not-allowed' : 'pointer',
                boxShadow: (normalizedQty <= 0 || isExceedingStock) ? 'none' : '0 4px 14px rgba(22, 163, 74, 0.35)',
                fontFamily: 'inherit',
                transition: 'all 0.15s ease'
              }}
            >
              <Check size={20} strokeWidth={3} />
              <span>
                {isExceedingStock
                  ? `Stock Exceeded (Max: ${availableStock})`
                  : currentCartQuantity > 0
                  ? 'Update Item (Enter)'
                  : 'Add to Cart (Enter)'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
