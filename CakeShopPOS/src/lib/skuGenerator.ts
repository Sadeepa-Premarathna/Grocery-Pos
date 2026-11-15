import { Product, Category } from '../types/product'

/**
 * Returns a clean 2-3 letter uppercase prefix for a category name
 * e.g. "Signature Cakes" -> "CK"
 * e.g. "Pastries & Savories" -> "PS"
 * e.g. "Desserts & Cupcakes" -> "DS"
 * e.g. "Beverages & Coffee" -> "BV"
 */
export const getCategoryPrefix = (categoryName?: string): string => {
  if (!categoryName) return 'ITM'
  const clean = categoryName.trim().toLowerCase()

  if (clean.includes('rice') || clean.includes('grain') || clean.includes('pulse')) return 'RCE'
  if (clean.includes('spice') || clean.includes('oil') || clean.includes('cook')) return 'SPC'
  if (clean.includes('dairy') || clean.includes('egg') || clean.includes('milk')) return 'DRY'
  if (clean.includes('veg') || clean.includes('fruit') || clean.includes('produce')) return 'PRD'
  if (clean.includes('frozen') || clean.includes('meat') || clean.includes('fish') || clean.includes('ice')) return 'FRZ'
  if (clean.includes('personal') || clean.includes('health') || clean.includes('care')) return 'PER'
  if (clean.includes('household') || clean.includes('clean')) return 'HHD'
  if (clean.includes('stationery') || clean.includes('general')) return 'GEN'
  if (clean.includes('snack') || clean.includes('biscuit') || clean.includes('cookie')) return 'SNK'
  if (clean.includes('sweet') || clean.includes('chocolate') || clean.includes('dessert')) return 'SWT'
  if (clean.includes('beverage') || clean.includes('coffee') || clean.includes('tea') || clean.includes('drink') || clean.includes('juice')) return 'BEV'
  if (clean.includes('bakery') || clean.includes('bread') || clean.includes('bun') || clean.includes('cake')) return 'BAK'
  if (clean.includes('ingredient') || clean.includes('raw') || clean.includes('material')) return 'RM'

  // If multi-word category (e.g. "Hot Kitchen" -> "HK")
  const words = categoryName.trim().split(/[\s&/_-]+/).filter(Boolean)
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase()
  }

  // Fallback to first 3 letters
  return categoryName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() || 'ITM'
}

/**
 * Auto-generates a unique SKU / Barcode based on the selected category and existing items.
 * Example:
 * - Category "Rice, Grains & Pulses" -> "RCE-001", "RCE-002"...
 * - Category "Beverages & Drinks" -> "BEV-001", "BEV-002"...
 */
export const generateCategoryItemCode = (
  category?: (Category | { id?: string; name?: string; code_prefix?: string }) | null,
  existingProducts: Product[] = []
): string => {
  const prefix = (category as any)?.code_prefix || getCategoryPrefix(category?.name)
  
  // Count how many products belong to this category or have this prefix
  const categoryProducts = existingProducts.filter(
    (p) => (category?.id && p.category_id === category.id) || (p.barcode && p.barcode.startsWith(prefix))
  )

  let nextSeq = categoryProducts.length + 1
  let generatedCode = `${prefix}-${nextSeq.toString().padStart(3, '0')}`

  // Ensure collision-proof code against all existing barcodes in system
  const allExistingCodes = new Set(existingProducts.map((p) => p.barcode?.trim().toUpperCase()).filter(Boolean))
  while (allExistingCodes.has(generatedCode.toUpperCase())) {
    nextSeq++
    generatedCode = `${prefix}-${nextSeq.toString().padStart(3, '0')}`
  }

  return generatedCode
}
