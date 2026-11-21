export interface ProductUnitOption {
  value: string
  label: string
  group: 'weight' | 'volume' | 'count'
}

/**
 * Standard measurement & packaging units used in Sri Lankan grocery stores / supermarkets.
 */
export const PRODUCT_UNITS: ProductUnitOption[] = [
  // Count & Packaged Units
  { value: 'pcs', label: 'pcs (Pieces)', group: 'count' },
  { value: 'pkt', label: 'pkt (Packet)', group: 'count' },
  { value: 'btl', label: 'btl (Bottle)', group: 'count' },
  { value: 'tin', label: 'tin (Tin / Can)', group: 'count' },
  { value: 'jar', label: 'jar (Jar)', group: 'count' },
  { value: 'box', label: 'box (Box / Pack)', group: 'count' },
  { value: 'bag', label: 'bag (Bag / Sack)', group: 'count' },
  { value: 'bunch', label: 'bunch (Bunch / Bundle)', group: 'count' },
  { value: 'doz', label: 'doz (Dozen - 12)', group: 'count' },
  { value: 'roll', label: 'roll (Roll)', group: 'count' },
  { value: 'tube', label: 'tube (Tube)', group: 'count' },
  { value: 'bar', label: 'bar (Bar)', group: 'count' },
  { value: 'card', label: 'card (Card / Strip)', group: 'count' },
  { value: 'cup', label: 'cup (Cup / Tub)', group: 'count' },
  { value: 'slice', label: 'slice (Portion)', group: 'count' },
  // Weight Units
  { value: 'kg', label: 'kg (Kilograms)', group: 'weight' },
  { value: 'g', label: 'g (Grams)', group: 'weight' },
  // Liquid / Volume Units
  { value: 'l', label: 'l (Litres)', group: 'volume' },
  { value: 'ml', label: 'ml (Millilitres)', group: 'volume' }
]

export function isWeightUnit(unit?: string | null): boolean {
  const u = (unit || '').toLowerCase()
  return u === 'kg' || u === 'g'
}

export function isVolumeUnit(unit?: string | null): boolean {
  const u = (unit || '').toLowerCase()
  return u === 'l' || u === 'ml'
}

/**
 * True for both weight (kg/g) and liquid volume (l/ml) units that support
 * dual major/minor entry (kg+g or l+ml) and "By Price (Rs.)" entry.
 */
export function isMeasurableUnit(unit?: string | null): boolean {
  return isWeightUnit(unit) || isVolumeUnit(unit)
}

export function isSmallSubUnit(unit?: string | null): boolean {
  const u = (unit || '').toLowerCase()
  return u === 'g' || u === 'ml'
}

export function getMeasureLabels(unit?: string | null): {
  kind: 'weight' | 'volume'
  majorShort: 'kg' | 'l'
  minorShort: 'g' | 'ml'
  majorFull: 'Kilograms (kg)' | 'Litres (l)'
  minorFull: 'Grams (g)' | 'Millilitres (ml)'
  modeLabel: 'By Weight (Kg & g)' | 'By Volume (L & ml)'
  shortModeLabel: 'By Weight' | 'By Volume'
  presetHeading: 'Standard Weight Presets' | 'Standard Volume Presets'
} {
  if (isVolumeUnit(unit)) {
    return {
      kind: 'volume',
      majorShort: 'l',
      minorShort: 'ml',
      majorFull: 'Litres (l)',
      minorFull: 'Millilitres (ml)',
      modeLabel: 'By Volume (L & ml)',
      shortModeLabel: 'By Volume',
      presetHeading: 'Standard Volume Presets'
    }
  }
  return {
    kind: 'weight',
    majorShort: 'kg',
    minorShort: 'g',
    majorFull: 'Kilograms (kg)',
    minorFull: 'Grams (g)',
    modeLabel: 'By Weight (Kg & g)',
    shortModeLabel: 'By Weight',
    presetHeading: 'Standard Weight Presets'
  }
}
