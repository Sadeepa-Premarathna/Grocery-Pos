export type ProductDiscountTierRuleType = 'TOTAL_PRICE' | 'FIXED_PRICE' | 'FLAT' | 'PERCENT'

export interface ProductDiscountTier {
  minQty: number
  type: ProductDiscountTierRuleType
  value: number
}

/** Parse and normalize a list or JSON string of quantity discount tiers. */
export function parseDiscountTiers(raw: unknown): ProductDiscountTier[] {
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

  const byQty = new Map<number, ProductDiscountTier>()
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const obj = entry as Record<string, unknown>
    const minQty = Number(obj.minQty ?? obj.min_qty ?? 0)
    const rawType = String(obj.type ?? 'TOTAL_PRICE').toUpperCase()
    const type: ProductDiscountTierRuleType =
      rawType === 'TOTAL_PRICE' ||
      rawType === 'FIXED_PRICE' ||
      rawType === 'FLAT' ||
      rawType === 'PERCENT'
        ? (rawType as ProductDiscountTierRuleType)
        : 'TOTAL_PRICE'
    let value = Number(obj.value ?? 0)
    if (!Number.isFinite(minQty) || minQty <= 0 || !Number.isFinite(value) || value < 0) {
      continue
    }
    if (type === 'PERCENT') {
      value = Math.min(100, value)
    }
    byQty.set(minQty, { minQty, type, value })
  }

  return Array.from(byQty.values()).sort((a, b) => a.minQty - b.minQty)
}

export function serializeDiscountTiers(tiers?: ProductDiscountTier[] | string | null): string {
  return JSON.stringify(parseDiscountTiers(tiers))
}

export function tiersEqual(
  a?: ProductDiscountTier[] | string | null,
  b?: ProductDiscountTier[] | string | null
): boolean {
  const listA = parseDiscountTiers(a)
  const listB = parseDiscountTiers(b)
  if (listA.length !== listB.length) return false
  return listA.every(
    (t, i) => t.minQty === listB[i].minQty && t.type === listB[i].type && t.value === listB[i].value
  )
}

/** Calculate discounted effective unit price for a tier given the base unit price. */
export function computeTierUnitPrice(tier: ProductDiscountTier, baseUnitPrice: number): number {
  const base = Math.max(0, Number(baseUnitPrice) || 0)
  if (tier.type === 'TOTAL_PRICE') {
    const qty = Math.max(1, Number(tier.minQty) || 1)
    const perUnit = Math.max(0, Number(tier.value) || 0) / qty
    const capped = base > 0 ? Math.min(base, perUnit) : perUnit
    return Math.round(capped * 100) / 100
  }
  if (tier.type === 'FIXED_PRICE') {
    const val = Math.max(0, Number(tier.value) || 0)
    return Math.round((base > 0 ? Math.min(base, val) : val) * 100) / 100
  }
  if (tier.type === 'FLAT') {
    return Math.round(Math.max(0, base - tier.value) * 100) / 100
  }
  const pct = Math.min(100, Math.max(0, tier.value))
  return Math.round(Math.max(0, base * (1 - pct / 100)) * 100) / 100
}

/**
 * Calculate total discounted line amount using proportional Tier Rate math.
 * Example: 2 for Rs. 150 -> qty 2 = 150, qty 3 = 225; 4 for Rs. 200 -> qty 4 = 200, qty 5 = 250.
 */
export function computeTierSubtotal(
  tier: ProductDiscountTier,
  quantity: number,
  baseUnitPrice: number
): number {
  const qty = Math.max(0, Number(quantity) || 0)
  const base = Math.max(0, Number(baseUnitPrice) || 0)
  const gross = Math.round(qty * base * 100) / 100

  if (tier.type === 'TOTAL_PRICE') {
    const tierQty = Math.max(1, Number(tier.minQty) || 1)
    const exactTotal = (qty / tierQty) * Math.max(0, Number(tier.value) || 0)
    const rounded = Math.round(exactTotal * 100) / 100
    return base > 0 ? Math.min(gross, Math.max(0, rounded)) : Math.max(0, rounded)
  }

  return Math.min(gross, Math.max(0, Math.round(qty * computeTierUnitPrice(tier, base) * 100) / 100))
}

/** Format a single tier pill label, e.g. "2+ -> Rs. 150 (Rs. 75/u)" or "4+ -> Rs. 200 (Rs. 50/u)". */
export function formatTierPill(tier: ProductDiscountTier, baseUnitPrice?: number): string {
  const qtyLabel = `${tier.minQty}+`
  if (tier.type === 'TOTAL_PRICE') {
    const perUnit = Math.round((tier.value / Math.max(1, tier.minQty)) * 100) / 100
    return `${tier.minQty} = Rs. ${tier.value.toLocaleString()} (Rs. ${perUnit.toLocaleString()}/u)`
  }
  if (tier.type === 'FIXED_PRICE') {
    return `${qtyLabel} -> Rs. ${tier.value.toLocaleString()}/u`
  }
  if (tier.type === 'PERCENT') {
    if (baseUnitPrice && baseUnitPrice > 0) {
      const unit = computeTierUnitPrice(tier, baseUnitPrice)
      return `${qtyLabel} -> -${tier.value}% (Rs. ${unit.toLocaleString()}/u)`
    }
    return `${qtyLabel} -> -${tier.value}%`
  }
  if (baseUnitPrice && baseUnitPrice > 0) {
    const unit = computeTierUnitPrice(tier, baseUnitPrice)
    return `${qtyLabel} -> -Rs. ${tier.value.toLocaleString()} (Rs. ${unit.toLocaleString()}/u)`
  }
  return `${qtyLabel} -> -Rs. ${tier.value.toLocaleString()}`
}

/** Format compact summary text for tables and stock-in badges. */
export function formatDiscountSummaryText(params: {
  discountType?: string | null
  discountValue?: number | null
  discountMinQty?: number | null
  discountLabel?: string | null
  discountTiers?: ProductDiscountTier[] | string | null
  baseUnitPrice?: number
}): string {
  const type = String(params.discountType || 'NONE').toUpperCase()
  const value = Number(params.discountValue || 0)
  const minQty = Number(params.discountMinQty || 1)
  const tiers = parseDiscountTiers(params.discountTiers)

  if (type === 'QTY_TIERS' && tiers.length > 0) {
    return tiers
      .map((t) => {
        if (t.type === 'TOTAL_PRICE') return `${t.minQty}=Rs.${t.value}`
        if (t.type === 'FIXED_PRICE') return `${t.minQty}+ Rs.${t.value}/u`
        if (t.type === 'PERCENT') return `${t.minQty}+ -${t.value}%`
        return `${t.minQty}+ -Rs.${t.value}`
      })
      .join(' | ')
  }

  if (type === 'NONE' || value <= 0) return ''
  if (type === 'PERCENT') return `${value}% OFF`
  if (type === 'FLAT') return `-Rs. ${value}`
  if (type === 'QTY_PERCENT') return `${minQty}+ (-${value}%)`
  if (type === 'QTY_FLAT') return `${minQty}+ (-Rs. ${value})`
  return params.discountLabel || ''
}
