import { Product } from '../types/product'

/**
 * Strip hidden scanner control characters (CR/LF/Tab/ASCII control bytes) and trim whitespace.
 */
export function sanitizeBarcode(raw?: string | null): string {
  if (!raw) return ''
  return String(raw).replace(/[\r\n\t\x00-\x1F\x7F]/g, '').trim()
}

/**
 * Compare two barcodes/item codes with normalization and UPC-A (12-digit) vs EAN-13 (leading '0' + 12-digit) equivalence.
 */
export function barcodesMatch(a?: string | null, b?: string | null): boolean {
  const cleanA = sanitizeBarcode(a).toLowerCase()
  const cleanB = sanitizeBarcode(b).toLowerCase()
  if (!cleanA || !cleanB) return false
  if (cleanA === cleanB) return true

  // Handle pure-numeric UPC-A <-> EAN-13 leading zero difference
  if (/^\d+$/.test(cleanA) && /^\d+$/.test(cleanB)) {
    if (cleanA.length === 13 && cleanA.startsWith('0') && cleanA.slice(1) === cleanB) return true
    if (cleanB.length === 13 && cleanB.startsWith('0') && cleanB.slice(1) === cleanA) return true
  }
  return false
}

/**
 * Find an active product matching a scanned barcode or item_code.
 */
export function findProductByBarcode(products: Product[], rawCode: string): Product | undefined {
  const cleanCode = sanitizeBarcode(rawCode)
  if (!cleanCode) return undefined

  return products.find((p) => {
    const isActive = p.is_active !== false && (p.is_active as any) !== 0 && (p as any).isActive !== false
    if (!isActive) return false
    return barcodesMatch(p.barcode, cleanCode) || barcodesMatch(p.item_code || (p as any).itemCode, cleanCode)
  })
}
