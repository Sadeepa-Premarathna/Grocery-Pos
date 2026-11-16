import React, { useState, useEffect, useMemo } from 'react'
import { Modal, Input, InputNumber } from 'antd'
import {
  Percent,
  Tag,
  Layers,
  CheckCircle2,
  XCircle,
  Plus,
  Trash2,
  AlertTriangle
} from 'lucide-react'
import { formatCurrency } from '../../lib/formatters'
import { ProductDiscountType } from '../../types/product'
import {
  type ProductDiscountTier,
  type ProductDiscountTierRuleType,
  parseDiscountTiers,
  computeTierUnitPrice,
  computeTierSubtotal
} from '../../lib/discountHelper'

export interface ItemDiscountConfig {
  discountType: ProductDiscountType
  discountValue: number
  discountMinQty: number
  discountLabel: string
  discountTiers?: ProductDiscountTier[]
}

interface ItemDiscountModalProps {
  open: boolean
  onClose: () => void
  productName: string
  sellingPrice: number
  costPrice?: number
  unit?: string
  barcode?: string
  initialConfig?: ItemDiscountConfig
  defaultTab?: 'simple' | 'tier' | 'none'
  onApply: (config: ItemDiscountConfig) => void
}

export const ItemDiscountModal: React.FC<ItemDiscountModalProps> = ({
  open,
  onClose,
  productName,
  sellingPrice = 0,
  costPrice = 0,
  unit = 'pcs',
  barcode,
  initialConfig,
  defaultTab,
  onApply
}) => {
  // Tab state: 'simple' | 'tier' | 'none'
  const [activeTab, setActiveTab] = useState<'simple' | 'tier' | 'none'>('simple')

  // Simple discount fields
  const [simpleType, setSimpleType] = useState<'PERCENT' | 'FLAT'>('PERCENT')
  const [simpleValue, setSimpleValue] = useState<number>(10)

  // Multi-tier quantity discount rows
  const makeDefaultTier = (qty: number, factor: number): ProductDiscountTier => {
    if (sellingPrice > 0) {
      const suggestedTotal = Math.max(0, Math.round(sellingPrice * qty * factor))
      return { minQty: qty, type: 'TOTAL_PRICE', value: suggestedTotal }
    }
    return { minQty: qty, type: 'TOTAL_PRICE', value: 0 }
  }

  const [tierRows, setTierRows] = useState<ProductDiscountTier[]>([
    { minQty: 2, type: 'TOTAL_PRICE', value: 0 }
  ])

  // Common label
  const [discountLabel, setDiscountLabel] = useState<string>('')

  // Sync state when modal opens
  useEffect(() => {
    if (!open) return

    const dt = String(initialConfig?.discountType || 'NONE').toUpperCase()
    const val = Number(initialConfig?.discountValue || 0)
    const minQ = Number(initialConfig?.discountMinQty || 2)
    const lbl = initialConfig?.discountLabel || ''
    const existingTiers = parseDiscountTiers(initialConfig?.discountTiers)

    setDiscountLabel(lbl)

    if ((dt === 'QTY_TIERS' || existingTiers.length > 0) && existingTiers.length > 0) {
      setActiveTab('tier')
      setTierRows(existingTiers)
    } else if (dt === 'PERCENT') {
      setActiveTab('simple')
      setSimpleType('PERCENT')
      setSimpleValue(val > 0 ? val : 10)
      setTierRows([makeDefaultTier(2, 0.9), makeDefaultTier(4, 0.8)])
    } else if (dt === 'FLAT') {
      setActiveTab('simple')
      setSimpleType('FLAT')
      setSimpleValue(val > 0 ? val : 20)
      setTierRows([makeDefaultTier(2, 0.9), makeDefaultTier(4, 0.8)])
    } else if (dt === 'QTY_PERCENT') {
      setActiveTab('tier')
      setTierRows([{ minQty: minQ >= 1 ? minQ : 2, type: 'PERCENT', value: val > 0 ? val : 10 }])
    } else if (dt === 'QTY_FLAT') {
      setActiveTab('tier')
      setTierRows([{ minQty: minQ >= 1 ? minQ : 2, type: 'FLAT', value: val > 0 ? val : 20 }])
    } else {
      setActiveTab(defaultTab || 'none')
      setSimpleType('PERCENT')
      setSimpleValue(10)
      setTierRows([makeDefaultTier(2, 0.9), makeDefaultTier(4, 0.8)])
    }
  }, [open, initialConfig, sellingPrice, defaultTab])

  // Calculation for Simple Discount
  const simpleDiscountAmount = useMemo(() => {
    if (simpleType === 'PERCENT') {
      return (sellingPrice * Math.min(100, Math.max(0, simpleValue))) / 100
    }
    return Math.min(sellingPrice, Math.max(0, simpleValue))
  }, [sellingPrice, simpleType, simpleValue])

  const simpleDiscountedPrice = Math.max(0, sellingPrice - simpleDiscountAmount)
  const simpleProfit = Math.max(0, simpleDiscountedPrice - costPrice)
  const simpleMargin = simpleDiscountedPrice > 0 ? Math.round((simpleProfit / simpleDiscountedPrice) * 100) : 0

  // Sorted preview of configured tiers
  const sortedTierRows = useMemo(
    () => [...tierRows].filter((r) => r.minQty > 0).sort((a, b) => a.minQty - b.minQty),
    [tierRows]
  )

  const handleApply = () => {
    if (activeTab === 'none') {
      onApply({
        discountType: 'NONE',
        discountValue: 0,
        discountMinQty: 1,
        discountLabel: '',
        discountTiers: []
      })
      onClose()
      return
    }

    if (activeTab === 'simple') {
      onApply({
        discountType: simpleType,
        discountValue: Math.max(0.01, simpleValue),
        discountMinQty: 1,
        discountLabel: discountLabel.trim(),
        discountTiers: []
      })
      onClose()
      return
    }

    if (activeTab === 'tier') {
      const cleanTiers = parseDiscountTiers(tierRows)
      if (cleanTiers.length === 0) {
        onApply({
          discountType: 'NONE',
          discountValue: 0,
          discountMinQty: 1,
          discountLabel: '',
          discountTiers: []
        })
      } else {
        onApply({
          discountType: 'QTY_TIERS',
          discountValue: cleanTiers[0].value,
          discountMinQty: cleanTiers[0].minQty,
          discountLabel: discountLabel.trim(),
          discountTiers: cleanTiers
        })
      }
      onClose()
      return
    }
  }

  const handleClear = () => {
    setActiveTab('none')
    onApply({
      discountType: 'NONE',
      discountValue: 0,
      discountMinQty: 1,
      discountLabel: '',
      discountTiers: []
    })
    onClose()
  }

  const applyTierPreset = (q1: number, q2: number) => {
    if (sellingPrice > 0) {
      const t1 = Math.max(0, Math.round(sellingPrice * q1 * 0.9))
      const t2 = Math.max(0, Math.round(sellingPrice * q2 * 0.8))
      setTierRows([
        { minQty: q1, type: 'TOTAL_PRICE', value: t1 },
        { minQty: q2, type: 'TOTAL_PRICE', value: t2 }
      ])
    } else {
      setTierRows([
        { minQty: q1, type: 'TOTAL_PRICE', value: 0 },
        { minQty: q2, type: 'TOTAL_PRICE', value: 0 }
      ])
    }
  }

  const updateTierRow = (index: number, patch: Partial<ProductDiscountTier>) => {
    setTierRows((prev) =>
      prev.map((row, i) => (i === index ? { ...row, ...patch } : row))
    )
  }

  const handleAddTierRow = () => {
    const maxQty = tierRows.reduce((m, r) => Math.max(m, r.minQty || 0), 0)
    const nextQty = maxQty > 0 ? maxQty + (maxQty >= 5 ? 5 : 2) : 2
    const lastRow = tierRows[tierRows.length - 1]
    if (lastRow) {
      if (lastRow.type === 'TOTAL_PRICE') {
        const lastUnitRate = lastRow.value / Math.max(1, lastRow.minQty || 1)
        const nextTotal = Math.max(0, Math.round(lastUnitRate * nextQty * 0.85))
        setTierRows((prev) => [...prev, { minQty: nextQty, type: 'TOTAL_PRICE', value: nextTotal }])
        return
      }
      if (lastRow.type === 'FIXED_PRICE') {
        const nextPrice = Math.max(0, Math.round(lastRow.value * 0.92))
        setTierRows((prev) => [...prev, { minQty: nextQty, type: 'FIXED_PRICE', value: nextPrice }])
        return
      }
      if (lastRow.type === 'PERCENT') {
        setTierRows((prev) => [
          ...prev,
          { minQty: nextQty, type: 'PERCENT', value: Math.min(90, (lastRow.value || 5) + 5) }
        ])
        return
      }
      setTierRows((prev) => [
        ...prev,
        { minQty: nextQty, type: 'FLAT', value: (lastRow.value || 10) + 10 }
      ])
      return
    }
    setTierRows((prev) => [...prev, makeDefaultTier(nextQty, 0.85)])
  }

  const handleRemoveTierRow = (index: number) => {
    setTierRows((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)))
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={620}
      zIndex={1200}
      destroyOnClose
      centered
      styles={{
        content: {
          padding: 0,
          borderRadius: 18,
          overflow: 'hidden',
          boxShadow: '0 20px 40px -10px rgba(0, 0, 0, 0.22)'
        }
      }}
    >
      {/* Header */}
      <div
        style={{
          background: 'linear-gradient(135deg, #065f46 0%, #047857 50%, #059669 100%)',
          padding: '20px 24px',
          color: '#ffffff'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 10,
                background: 'rgba(255, 255, 255, 0.15)',
                backdropFilter: 'blur(4px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#ffffff'
              }}
            >
              <Tag size={20} />
            </div>
            <div>
              <div style={{ fontSize: 17, fontWeight: 800, letterSpacing: '-0.01em' }}>
                Configure Item Discount
              </div>
              <div style={{ fontSize: 12, opacity: 0.9, marginTop: 1 }}>
                Choose discount type and set price rules for POS sales
              </div>
            </div>
          </div>
        </div>

        {/* Product Brief Banner */}
        <div
          style={{
            marginTop: 14,
            padding: '10px 14px',
            borderRadius: 10,
            background: 'rgba(0, 0, 0, 0.2)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: '#ffffff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {productName || 'Unnamed Product'}
            </div>
            <div style={{ fontSize: 11, opacity: 0.85, marginTop: 1, display: 'flex', gap: 8 }}>
              {barcode && <span>Code: {barcode}</span>}
              <span>Unit: {unit}</span>
            </div>
          </div>

          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            <div style={{ fontSize: 11, opacity: 0.8 }}>Retail Price</div>
            <div style={{ fontSize: 16, fontWeight: 800, color: '#fef08a' }}>
              {formatCurrency(sellingPrice)}
            </div>
          </div>
        </div>
      </div>

      {/* Main Tabs Container */}
      <div style={{ padding: '20px 24px' }}>
        {/* Custom Tab Selector */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr 1fr',
            background: '#f1f5f9',
            padding: 4,
            borderRadius: 12,
            marginBottom: 20,
            gap: 4
          }}
        >
          {/* Tab 1: Simple Discount */}
          <button
            type="button"
            onClick={() => setActiveTab('simple')}
            style={{
              padding: '10px 8px',
              borderRadius: 9,
              border: 'none',
              background: activeTab === 'simple' ? '#ffffff' : 'transparent',
              color: activeTab === 'simple' ? '#0f172a' : '#64748b',
              fontWeight: activeTab === 'simple' ? 800 : 600,
              fontSize: 12.5,
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 3,
              boxShadow: activeTab === 'simple' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
              transition: 'all 0.15s ease'
            }}
          >
            <Percent size={16} color={activeTab === 'simple' ? '#059669' : '#64748b'} />
            <span>Simple Discount</span>
          </button>

          {/* Tab 2: Quantity Tier */}
          <button
            type="button"
            onClick={() => setActiveTab('tier')}
            style={{
              padding: '10px 8px',
              borderRadius: 9,
              border: 'none',
              background: activeTab === 'tier' ? '#ffffff' : 'transparent',
              color: activeTab === 'tier' ? '#0f172a' : '#64748b',
              fontWeight: activeTab === 'tier' ? 800 : 600,
              fontSize: 12.5,
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 3,
              boxShadow: activeTab === 'tier' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
              transition: 'all 0.15s ease'
            }}
          >
            <Layers size={16} color={activeTab === 'tier' ? '#2563eb' : '#64748b'} />
            <span>Quantity Tier</span>
          </button>

          {/* Tab 3: No Discount */}
          <button
            type="button"
            onClick={() => setActiveTab('none')}
            style={{
              padding: '10px 8px',
              borderRadius: 9,
              border: 'none',
              background: activeTab === 'none' ? '#ffffff' : 'transparent',
              color: activeTab === 'none' ? '#dc2626' : '#64748b',
              fontWeight: activeTab === 'none' ? 800 : 600,
              fontSize: 12.5,
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 3,
              boxShadow: activeTab === 'none' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
              transition: 'all 0.15s ease'
            }}
          >
            <XCircle size={16} color={activeTab === 'none' ? '#dc2626' : '#64748b'} />
            <span>No Discount</span>
          </button>
        </div>

        {/* ── TAB CONTENT 1: Simple Discount ── */}
        {activeTab === 'simple' && (
          <div>
            <div style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 6 }}>
                Discount Calculation Method:
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setSimpleType('PERCENT')}
                  style={{
                    padding: '10px 14px',
                    borderRadius: 10,
                    border: `1.5px solid ${simpleType === 'PERCENT' ? '#059669' : '#e2e8f0'}`,
                    background: simpleType === 'PERCENT' ? '#ecfdf5' : '#ffffff',
                    color: simpleType === 'PERCENT' ? '#065f46' : '#475569',
                    fontWeight: 700,
                    fontSize: 13,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6
                  }}
                >
                  <Percent size={15} />
                  <span>Percentage (% Off)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSimpleType('FLAT')}
                  style={{
                    padding: '10px 14px',
                    borderRadius: 10,
                    border: `1.5px solid ${simpleType === 'FLAT' ? '#059669' : '#e2e8f0'}`,
                    background: simpleType === 'FLAT' ? '#ecfdf5' : '#ffffff',
                    color: simpleType === 'FLAT' ? '#065f46' : '#475569',
                    fontWeight: 700,
                    fontSize: 13,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6
                  }}
                >
                  <span>Rs.</span>
                  <span>Flat Cash Off (Rs.)</span>
                </button>
              </div>
            </div>

            {/* Input Value */}
            <div style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>
                  {simpleType === 'PERCENT' ? 'Discount Percentage (%):' : 'Discount Amount Off Per Item (Rs.):'}
                </span>
                {simpleType === 'PERCENT' && (
                  <div style={{ display: 'flex', gap: 4 }}>
                    {[5, 10, 15, 20, 25].map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setSimpleValue(p)}
                        style={{
                          padding: '2px 8px',
                          borderRadius: 6,
                          border: '1px solid #cbd5e1',
                          background: simpleValue === p ? '#059669' : '#f8fafc',
                          color: simpleValue === p ? '#ffffff' : '#475569',
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: 'pointer'
                        }}
                      >
                        {p}%
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <InputNumber
                min={0.01}
                max={simpleType === 'PERCENT' ? 100 : sellingPrice || 100000}
                step={simpleType === 'PERCENT' ? 1 : 10}
                size="large"
                style={{ width: '100%', borderRadius: 10, fontSize: 15, fontWeight: 700 }}
                value={simpleValue}
                onChange={(val) => setSimpleValue(Number(val) || 0)}
                addonAfter={simpleType === 'PERCENT' ? '%' : 'Rs.'}
                placeholder={simpleType === 'PERCENT' ? 'e.g. 10' : 'e.g. 25'}
              />
            </div>

            {/* Live Calculation Preview Card */}
            <div
              style={{
                background: '#f0fdf4',
                border: '1.5px solid #86efac',
                borderRadius: 12,
                padding: '12px 16px',
                marginBottom: 16
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <span style={{ fontSize: 11.5, fontWeight: 800, color: '#166534', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Live Price Preview
                </span>
                <span style={{ fontSize: 11, color: '#15803d', fontWeight: 700 }}>
                  Customer Saves: {formatCurrency(simpleDiscountAmount)} / item
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
                <div>
                  <span style={{ fontSize: 13, color: '#64748b', textDecoration: 'line-through', marginRight: 8 }}>
                    {formatCurrency(sellingPrice)}
                  </span>
                  <span style={{ fontSize: 22, fontWeight: 900, color: '#15803d' }}>
                    {formatCurrency(simpleDiscountedPrice)}
                  </span>
                  <span style={{ fontSize: 12, color: '#15803d', fontWeight: 700, marginLeft: 4 }}>
                    / {unit}
                  </span>
                </div>

                {costPrice > 0 && (
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 11, color: '#64748b' }}>Estimated Margin</div>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: simpleMargin >= 10 ? '#15803d' : '#d97706' }}>
                      {simpleMargin}% profit (Rs. {simpleProfit.toFixed(2)})
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── TAB CONTENT 2: Quantity Tier Discount ── */}
        {activeTab === 'tier' && (
          <div>
            {/* Quick Multi-Tier Presets */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>
                Quantity Discount Levels (2+, 4+, ...)
              </span>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {[
                  { label: '2+ & 4+', q1: 2, q2: 4 },
                  { label: '3+ & 6+', q1: 3, q2: 6 },
                  { label: '5+ & 10+', q1: 5, q2: 10 }
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyTierPreset(preset.q1, preset.q2)}
                    style={{
                      padding: '3px 9px',
                      borderRadius: 99,
                      border: '1px solid #bfdbfe',
                      background: '#eff6ff',
                      color: '#1d4ed8',
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    Preset: {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Dynamic Tier Rows */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 265, overflowY: 'auto', paddingRight: 2, marginBottom: 10 }}>
              {tierRows.map((row, idx) => {
                const effUnit = computeTierUnitPrice(row, sellingPrice)
                const bundleTotal = computeTierSubtotal(row, row.minQty || 1, sellingPrice)
                const nextQtyExample = (row.minQty || 1) + 1
                const nextQtyTotal = computeTierSubtotal(row, nextQtyExample, sellingPrice)
                const unitSave = sellingPrice > 0 ? Math.max(0, Math.round((sellingPrice - effUnit) * 100) / 100) : 0
                const belowCost = costPrice > 0 && effUnit > 0 && effUnit < costPrice
                const notDiscounted =
                  sellingPrice > 0 &&
                  row.value > 0 &&
                  effUnit >= sellingPrice

                return (
                  <div
                    key={idx}
                    style={{
                      background: '#f8fafc',
                      border: '1.5px solid #e2e8f0',
                      borderRadius: 10,
                      padding: '10px 12px'
                    }}
                  >
                    <div style={{ display: 'grid', gridTemplateColumns: '86px 1fr 125px 30px', gap: 8, alignItems: 'center' }}>
                      <div>
                        <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', marginBottom: 3 }}>BUY QTY ({unit}+)</div>
                        <InputNumber
                          min={1}
                          step={1}
                          size="middle"
                          style={{ width: '100%', fontWeight: 700 }}
                          value={row.minQty}
                          onChange={(v) => updateTierRow(idx, { minQty: Math.max(1, Number(v) || 1) })}
                        />
                      </div>

                      <div>
                        <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', marginBottom: 3 }}>PRICE / DISCOUNT STYLE</div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
                          {(
                            [
                              { id: 'TOTAL_PRICE', label: 'Total Price' },
                              { id: 'FIXED_PRICE', label: 'Each Price' },
                              { id: 'FLAT', label: 'Rs. Off' },
                              { id: 'PERCENT', label: '% Off' }
                            ] as { id: ProductDiscountTierRuleType; label: string }[]
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                if (opt.id === row.type) return
                                const nextVal =
                                  opt.id === 'TOTAL_PRICE'
                                    ? sellingPrice > 0
                                      ? Math.max(0, Math.round(sellingPrice * (row.minQty || 2) * 0.85))
                                      : 0
                                    : opt.id === 'FIXED_PRICE'
                                      ? sellingPrice > 0
                                        ? Math.max(0, Math.round(sellingPrice * 0.9))
                                        : 0
                                      : 10
                                updateTierRow(idx, { type: opt.id, value: nextVal })
                              }}
                              style={{
                                padding: '5px 3px',
                                borderRadius: 6,
                                border: `1px solid ${row.type === opt.id ? '#2563eb' : '#cbd5e1'}`,
                                background: row.type === opt.id ? '#2563eb' : '#ffffff',
                                color: row.type === opt.id ? '#ffffff' : '#475569',
                                fontSize: 10.5,
                                fontWeight: 700,
                                cursor: 'pointer',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', marginBottom: 3 }}>
                          {row.type === 'TOTAL_PRICE'
                            ? `TOTAL FOR ${row.minQty}`
                            : row.type === 'FIXED_PRICE'
                              ? 'PRICE EACH'
                              : row.type === 'PERCENT'
                                ? 'PERCENT OFF'
                                : 'RS OFF EACH'}
                        </div>
                        <InputNumber
                          min={0}
                          max={row.type === 'PERCENT' ? 100 : 10000000}
                          step={row.type === 'PERCENT' ? 1 : 10}
                          size="middle"
                          style={{ width: '100%', fontWeight: 700 }}
                          value={row.value}
                          onChange={(v) => updateTierRow(idx, { value: Math.max(0, Number(v) || 0) })}
                          addonAfter={row.type === 'PERCENT' ? '%' : 'Rs'}
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemoveTierRow(idx)}
                        disabled={tierRows.length <= 1}
                        title={tierRows.length <= 1 ? 'Keep at least 1 tier' : 'Remove level'}
                        style={{
                          marginTop: 14,
                          width: 28,
                          height: 28,
                          borderRadius: 6,
                          border: '1px solid #fecaca',
                          background: tierRows.length <= 1 ? '#f1f5f9' : '#fef2f2',
                          color: tierRows.length <= 1 ? '#94a3b8' : '#dc2626',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: tierRows.length <= 1 ? 'not-allowed' : 'pointer'
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>

                    <div style={{ marginTop: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, flexWrap: 'wrap', gap: 6 }}>
                      <span style={{ color: '#1e40af', fontWeight: 700 }}>
                        {row.minQty}+ {unit}: <strong>{formatCurrency(effUnit)}/{unit}</strong>
                        {' '}({row.minQty} = <strong>{formatCurrency(bundleTotal)}</strong>, {nextQtyExample} = <strong>{formatCurrency(nextQtyTotal)}</strong>)
                      </span>
                      <span style={{ color: belowCost || notDiscounted ? '#dc2626' : '#059669', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        {(belowCost || notDiscounted) && <AlertTriangle size={12} />}
                        {belowCost
                          ? `Below Cost (${formatCurrency(costPrice)})`
                          : notDiscounted
                            ? `No discount (Regular ${row.minQty} = ${formatCurrency(sellingPrice * row.minQty)})`
                            : sellingPrice > 0 && unitSave > 0
                              ? `Save ${formatCurrency(unitSave)}/u`
                              : 'Enter bundle total'}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>

            <button
              type="button"
              onClick={handleAddTierRow}
              style={{
                width: '100%',
                padding: '8px 12px',
                borderRadius: 9,
                border: '1.5px dashed #93c5fd',
                background: '#f8fafc',
                color: '#1d4ed8',
                fontSize: 12.5,
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                marginBottom: 12
              }}
            >
              <Plus size={15} />
              <span>Add Another Quantity Level (e.g. 4+, 6+, 10+)</span>
            </button>

            {/* Live Price Ladder Preview */}
            <div
              style={{
                background: '#eff6ff',
                border: '1.5px solid #93c5fd',
                borderRadius: 12,
                padding: '10px 14px',
                marginBottom: 14
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 800, color: '#1e40af', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 6 }}>
                Automatic Tier Rate Preview (Each item in qty range gets lower rate)
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {sellingPrice > 0 && (
                  <div style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 8, padding: '5px 10px', fontSize: 11.5 }}>
                    <span style={{ color: '#64748b', fontWeight: 600 }}>1 {unit}: </span>
                    <strong style={{ color: '#0f172a' }}>{formatCurrency(sellingPrice)}</strong>
                  </div>
                )}
                {sortedTierRows.map((t, i) => {
                  const unitP = computeTierUnitPrice(t, sellingPrice)
                  return (
                    <div key={i} style={{ background: '#dbeafe', border: '1px solid #93c5fd', borderRadius: 8, padding: '5px 10px', fontSize: 11.5 }}>
                      <strong style={{ color: '#1e40af' }}>{t.minQty}+ {unit}: </strong>
                      <strong style={{ color: '#1d4ed8' }}>
                        {t.type === 'TOTAL_PRICE'
                          ? `${t.minQty} for ${formatCurrency(t.value)} (${formatCurrency(unitP)}/u)`
                          : sellingPrice > 0 || t.type === 'FIXED_PRICE'
                            ? `${formatCurrency(unitP)} each`
                            : t.type === 'PERCENT'
                              ? `-${t.value}%`
                              : `-Rs. ${t.value}/u`}
                      </strong>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* ── TAB CONTENT 3: No Discount ── */}
        {activeTab === 'none' && (
          <div
            style={{
              padding: '24px 16px',
              textAlign: 'center',
              background: '#f8fafc',
              border: '1.5px dashed #cbd5e1',
              borderRadius: 14,
              marginBottom: 16
            }}
          >
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: '50%',
                background: '#fee2e2',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 10px',
                color: '#dc2626'
              }}
            >
              <XCircle size={24} />
            </div>
            <div style={{ fontSize: 14, fontWeight: 800, color: '#0f172a' }}>
              Standard Retail Price (No Discount)
            </div>
            <div style={{ fontSize: 12, color: '#64748b', marginTop: 4, maxWidth: 360, margin: '4px auto 0' }}>
              This product will be sold at its regular retail price of <strong>{formatCurrency(sellingPrice)}</strong> with no promotional discount.
            </div>
          </div>
        )}

        {/* Optional Custom Promo Badge Label (available for Simple & Tier tabs) */}
        {activeTab !== 'none' && (
          <div style={{ marginBottom: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: '#475569' }}>
                Promo Badge Label (Optional):
              </span>
              <span style={{ fontSize: 10.5, color: '#94a3b8' }}>
                Shown on POS Cart &amp; Catalog
              </span>
            </div>

            <Input
              size="middle"
              value={discountLabel}
              onChange={(e) => setDiscountLabel(e.target.value)}
              placeholder={activeTab === 'simple' ? 'e.g. Special Offer, Hot Deal' : 'e.g. Wholesale Saver, Multi-Buy Offer'}
              style={{ borderRadius: 8 }}
            />

            {/* Quick Badge Chips */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {[
                'Special Offer',
                'Super Saver',
                activeTab === 'tier' && sortedTierRows[0] ? `Buy ${sortedTierRows[0].minQty}+ Save` : 'Limited Offer',
                'Weekend Sale'
              ].map((badge) => (
                <button
                  key={badge}
                  type="button"
                  onClick={() => setDiscountLabel(badge)}
                  style={{
                    padding: '2px 8px',
                    borderRadius: 6,
                    border: '1px solid #e2e8f0',
                    background: discountLabel === badge ? '#059669' : '#f8fafc',
                    color: discountLabel === badge ? '#ffffff' : '#64748b',
                    fontSize: 10.5,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  {badge}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Action Buttons */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 8, borderTop: '1px solid #f1f5f9' }}>
          <div>
            {initialConfig && initialConfig.discountType !== 'NONE' && (
              <button
                type="button"
                onClick={handleClear}
                style={{
                  padding: '8px 14px',
                  borderRadius: 8,
                  border: '1px solid #fecaca',
                  background: '#fef2f2',
                  color: '#dc2626',
                  fontSize: 12.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5
                }}
              >
                <XCircle size={14} />
                <span>Remove Discount</span>
              </button>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: '9px 18px',
                borderRadius: 9,
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                color: '#475569',
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              Cancel
            </button>

            <button
              type="button"
              onClick={handleApply}
              style={{
                padding: '9px 24px',
                borderRadius: 9,
                border: 'none',
                background: activeTab === 'none' ? '#0f172a' : 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
                color: '#ffffff',
                fontSize: 13,
                fontWeight: 800,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                boxShadow: '0 2px 6px rgba(5, 150, 105, 0.25)'
              }}
            >
              <CheckCircle2 size={16} />
              <span>{activeTab === 'none' ? 'Confirm (No Discount)' : 'Apply Discount'}</span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
