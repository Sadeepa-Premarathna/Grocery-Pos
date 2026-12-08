import type { StockBatch } from '../types/product'

export interface ProductPriceVariant {
  label?: string
  price: number
  costPrice?: number
}

export interface SelectablePriceOption {
  key: string
  price: number
  costPrice?: number
  label: string
  source: 'primary' | 'variant' | 'batch'
  batchId?: string
  remainingQty?: number
}

/**
 * Parses a stored JSON string or array of extra product price variants.
 * Filters out invalid/non-positive entries and normalizes numeric fields.
 */
export function parsePriceVariants(raw: unknown): ProductPriceVariant[] {
  if (!raw) return []
  let list: unknown[] = []
  if (Array.isArray(raw)) {
    list = raw
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed || trimmed === '[]' || trimmed === 'null') return []
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) list = parsed
    } catch {
      return []
    }
  } else {
    return []
  }

  const out: ProductPriceVariant[] = []
  for (const entry of list) {
    if (entry === null || entry === undefined) continue
    if (typeof entry === 'number') {
      const p = Math.round(entry * 100) / 100
      if (p > 0) out.push({ price: p })
      continue
    }
    if (typeof entry === 'object') {
      const obj = entry as Record<string, unknown>
      const p = Math.round((Number(obj.price ?? obj.sellingPrice ?? obj.selling_price) || 0) * 100) / 100
      if (!(p > 0)) continue
      const cpRaw = obj.costPrice ?? obj.cost_price
      const cp = cpRaw !== undefined && cpRaw !== null && cpRaw !== '' ? Math.round((Number(cpRaw) || 0) * 100) / 100 : undefined
      const lbl = obj.label !== undefined && obj.label !== null ? String(obj.label).trim() : ''
      out.push({
        ...(lbl ? { label: lbl } : {}),
        price: p,
        ...(cp !== undefined && cp >= 0 ? { costPrice: cp } : {})
      })
    }
  }
  return out
}

/**
 * Serializes product price variants cleanly to a JSON string.
 */
export function serializePriceVariants(raw: unknown): string {
  return JSON.stringify(parsePriceVariants(raw))
}

/**
 * Combines a product's primary selling price, configured extra price_variants,
 * and distinct active FIFO stock batch prices into one ordered list of selectable prices.
 */
export function getSelectablePricesForProduct(
  product: {
    price?: number
    cost_price?: number
    costPrice?: number
    price_variants?: ProductPriceVariant[] | string | null
    priceVariants?: ProductPriceVariant[] | string | null
    stock_batches?: StockBatch[]
  } | null | undefined,
  activeBatchesOverride?: StockBatch[]
): SelectablePriceOption[] {
  if (!product) return []
  const options: SelectablePriceOption[] = []
  const primaryPrice = Math.round((Number(product.price) || 0) * 100) / 100
  const primaryCost = product.cost_price ?? product.costPrice
  const activeBatches = (activeBatchesOverride || product.stock_batches || []).filter(
    (b) => Number(b.remaining_qty) > 0.0001 && Number(b.selling_price) > 0
  )

  const distinctBatchPrices = new Set(activeBatches.map((b) => Math.round(Number(b.selling_price) * 100) / 100))

  // 1. Include active FIFO batches if there are multiple batch prices
  if (distinctBatchPrices.size > 1) {
    activeBatches.forEach((b, idx) => {
      const bPrice = Math.round(Number(b.selling_price) * 100) / 100
      options.push({
        key: `batch:${b.id}`,
        price: bPrice,
        costPrice: b.cost_price !== undefined ? Number(b.cost_price) : primaryCost,
        label: idx === 0 ? 'Old Stock' : `New Stock #${idx + 1}`,
        source: 'batch',
        batchId: b.id,
        remainingQty: Number(b.remaining_qty)
      })
    })
  } else if (primaryPrice > 0) {
    options.push({
      key: `primary:${primaryPrice}`,
      price: primaryPrice,
      costPrice: primaryCost !== undefined ? Number(primaryCost) : undefined,
      label: 'Standard Price',
      source: 'primary',
      ...(activeBatches[0] ? { batchId: activeBatches[0].id, remainingQty: Number(activeBatches[0].remaining_qty) } : {})
    })
  }

  // Ensure primary catalog price is present if batches didn't include it
  if (primaryPrice > 0 && !options.some((o) => Math.abs(o.price - primaryPrice) < 0.01)) {
    options.unshift({
      key: `primary:${primaryPrice}`,
      price: primaryPrice,
      costPrice: primaryCost !== undefined ? Number(primaryCost) : undefined,
      label: 'Standard Price',
      source: 'primary'
    })
  }

  // 2. Append any configured extra price_variants that have distinct prices (or distinct labels)
  const variants = parsePriceVariants(product.price_variants ?? product.priceVariants)
  variants.forEach((v, idx) => {
    const alreadyExists = options.some(
      (o) => Math.abs(o.price - v.price) < 0.01 && (!v.label || o.label.toLowerCase() === v.label.toLowerCase())
    )
    if (!alreadyExists) {
      options.push({
        key: `variant:${idx}:${v.price}`,
        price: v.price,
        costPrice: v.costPrice !== undefined ? v.costPrice : (primaryCost !== undefined ? Number(primaryCost) : undefined),
        label: v.label || `Price #${options.length + 1}`,
        source: 'variant'
      })
    }
  })

  return options
}

/**
 * Returns a copy of the product prepared for billing at the chosen price option.
 * - 'batch' options keep FIFO batch handling (the quantity modal pre-selects that batch).
 * - 'primary' / 'variant' options lock the unit price to the chosen value.
 * The `cart_line_key` lets the same product sit in the cart as separate lines per price.
 */
export function applyPriceOptionToProduct<T extends { id: string; price: number; cost_price?: number; stock_batches?: StockBatch[] }>(
  product: T,
  option: SelectablePriceOption
): T {
  const base: any = {
    ...product,
    price_option_key: option.key,
    price_option_label: option.label,
    price_option_source: option.source
  }

  if (option.source === 'batch') {
    return { ...base, preferred_batch_id: option.batchId, cart_line_key: product.id }
  }

  const activeBatches = (product.stock_batches || []).filter(
    (b) => Number(b.remaining_qty) > 0.0001 && Number(b.selling_price) > 0
  )
  const hasMultiBatchPrices =
    new Set(activeBatches.map((b) => Math.round(Number(b.selling_price) * 100) / 100)).size > 1

  // The standard price keeps the product's normal cart line, unless FIFO batch lines already use it.
  const isOwnLine = option.source === 'variant' || hasMultiBatchPrices
  return {
    ...base,
    price: option.price,
    cost_price: option.costPrice !== undefined ? option.costPrice : product.cost_price,
    fixed_price_option: true,
    cart_line_key: isOwnLine ? `${product.id}@${option.price.toFixed(2)}` : product.id
  }
}

/** Cart line identity for a product prepared by applyPriceOptionToProduct (defaults to product id). */
export function getCartLineKey(product: { id: string } & Record<string, any>): string {
  return product.cart_line_key || product.id
}

/**
 * Returns formatted summary metadata when a product has 2+ selectable prices.
 */
export function getProductPriceCountInfo(
  product: {
    price?: number
    price_variants?: ProductPriceVariant[] | string | null
    priceVariants?: ProductPriceVariant[] | string | null
    stock_batches?: StockBatch[]
  } | null | undefined
): { count: number; minPrice: number; maxPrice: number; hasMultiple: boolean } {
  const opts = getSelectablePricesForProduct(product)
  if (opts.length === 0) {
    const p = Number(product?.price) || 0
    return { count: p > 0 ? 1 : 0, minPrice: p, maxPrice: p, hasMultiple: false }
  }
  const prices = opts.map((o) => o.price)
  const minPrice = Math.min(...prices)
  const maxPrice = Math.max(...prices)
  return {
    count: opts.length,
    minPrice,
    maxPrice,
    hasMultiple: opts.length > 1
  }
}
