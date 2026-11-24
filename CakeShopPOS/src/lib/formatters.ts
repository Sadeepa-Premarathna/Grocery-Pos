import dayjs from 'dayjs'

/**
 * Formats a numeric value into Sri Lankan Rupees (LKR / Rs.)
 * Example: 3800 -> "Rs. 3,800.00"
 */
export const formatCurrency = (amount: number | undefined | null): string => {
  if (amount === undefined || amount === null || isNaN(amount)) {
    return 'Rs. 0.00'
  }
  return `Rs. ${amount.toLocaleString('en-LK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`
}

/**
 * Formats a date string into readable POS receipt date/time
 * Example: "2026-08-17T17:45:00" -> "17 Aug 2026, 05:45 PM"
 */
export const formatDateTime = (dateStr?: string | Date): string => {
  if (!dateStr) return ''
  return dayjs(dateStr).format('DD MMM YYYY, hh:mm A')
}

/**
 * Formats a date string for daily report headings
 * Example: "2026-08-17" -> "Monday, 17 August 2026"
 */
export const formatDateLong = (dateStr?: string | Date): string => {
  if (!dateStr) return ''
  return dayjs(dateStr).format('dddd, DD MMMM YYYY')
}

/**
 * Generates a collision-proof Multi-Terminal Order Number
 * Format: {BRANCH_CODE}-{TERMINAL_ID}-{YYYYMMDD}-{SEQ:0000}
 * Example: "B1-T1-20260817-0001"
 */
export const generateOrderNumber = (
  branchCode: string,
  terminalId: string,
  seq: number,
  customDate?: Date
): string => {
  const datePart = dayjs(customDate || new Date()).format('YYYYMMDD')
  const seqPart = seq.toString().padStart(4, '0')
  return `${branchCode}-${terminalId}-${datePart}-${seqPart}`
}

/**
 * Formats stock quantities cleanly without float precision bugs
 * Example: 196.80900000000003, 'kg' -> "196.81 kg"
 * Example: 12, 'pcs' -> "12 pcs"
 */
export const formatStockQty = (qty: number | undefined | null, unit: string = 'pcs'): string => {
  if (qty === undefined || qty === null || isNaN(qty)) return `0 ${unit}`
  const num = Number(qty)
  if (unit === 'pcs' || Number.isInteger(num)) {
    return `${Math.round(num)} ${unit}`
  }
  // For kg or float quantities, round to 2 decimals
  const rounded = parseFloat(num.toFixed(2))
  return `${rounded} ${unit}`
}

/**
 * Formats order/cart item quantity nicely, showing grams or kg intuitively
 * Examples:
 * 0.25, 'kg' -> "250g"
 * 0.5, 'kg' -> "500g"
 * 1.5, 'kg' -> "1.5 kg"
 * 250, 'g' -> "250g"
 * 2, 'pcs' -> "2 pcs"
 */
export const formatQuantityWithUnit = (qty: number, unit?: string): string => {
  const u = unit?.toLowerCase() || 'pcs'
  if (u === 'kg') {
    if (qty < 1 && qty > 0) {
      return `${Math.round(qty * 1000)}g`
    }
    const wholeKg = Math.floor(qty)
    const remG = Math.round((qty - wholeKg) * 1000)
    if (remG > 0 && wholeKg > 0) {
      return `${wholeKg}kg ${remG}g`
    }
    if (wholeKg > 0) {
      return `${wholeKg} kg`
    }
    return `${qty} kg`
  }
  if (u === 'g') {
    if (qty >= 1000) {
      const wholeKg = Math.floor(qty / 1000)
      const remG = Math.round(qty % 1000)
      if (remG > 0) {
        return `${wholeKg}kg ${remG}g`
      }
      return `${wholeKg} kg`
    }
    return `${Math.round(qty)}g`
  }
  if (u === 'l') {
    if (qty < 1 && qty > 0) {
      return `${Math.round(qty * 1000)}ml`
    }
    const wholeL = Math.floor(qty)
    const remMl = Math.round((qty - wholeL) * 1000)
    if (remMl > 0 && wholeL > 0) {
      return `${wholeL}l ${remMl}ml`
    }
    if (wholeL > 0) {
      return `${wholeL} l`
    }
    return `${qty} l`
  }
  if (u === 'ml') {
    if (qty >= 1000) {
      const wholeL = Math.floor(qty / 1000)
      const remMl = Math.round(qty % 1000)
      if (remMl > 0) {
        return `${wholeL}l ${remMl}ml`
      }
      return `${wholeL} l`
    }
    return `${Math.round(qty)}ml`
  }
  return `${qty} ${unit || 'pcs'}`
}

/**
 * Professionally capitalizes product names (Title Case) while keeping numeric unit suffixes
 * like 5kg, 400g, 250ml, 1.5l clean and leaving non-Latin (e.g. Sinhala) characters intact.
 * Examples:
 *   "keeri samba rice 5kg" -> "Keeri Samba Rice 5kg"
 *   "coca-cola 1.5l"       -> "Coca-Cola 1.5l"
 *   "anchor milk 400g"     -> "Anchor Milk 400g"
 */
export const formatProductName = (raw?: string | null): string => {
  const cleaned = String(raw || '').trim().replace(/\s+/g, ' ')
  if (!cleaned) return ''
  return cleaned
    .split(' ')
    .map((word) =>
      word
        .split('-')
        .map((part) => {
          if (!part) return part
          // Leave numeric-leading tokens like 5kg, 400g, 1.5l, 250ml untouched
          if (/^\d/.test(part)) return part
          return part.charAt(0).toUpperCase() + part.slice(1)
        })
        .join('-')
    )
    .join(' ')
}
