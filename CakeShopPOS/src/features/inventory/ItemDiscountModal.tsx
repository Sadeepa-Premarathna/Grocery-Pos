import React, { useState, useEffect, useMemo } from 'react'
import { Modal, Input, InputNumber } from 'antd'
import {
  Percent,
  Tag,
  Layers,
  CheckCircle2,
  XCircle
} from 'lucide-react'
import { formatCurrency } from '../../lib/formatters'
import { ProductDiscountType } from '../../types/product'

export interface ItemDiscountConfig {
  discountType: ProductDiscountType
  discountValue: number
  discountMinQty: number
  discountLabel: string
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
  onApply
}) => {
  // Tab state: 'simple' | 'tier' | 'none'
  const [activeTab, setActiveTab] = useState<'simple' | 'tier' | 'none'>('simple')

  // Simple discount fields
  const [simpleType, setSimpleType] = useState<'PERCENT' | 'FLAT'>('PERCENT')
  const [simpleValue, setSimpleValue] = useState<number>(10)

  // Quantity tier fields
  const [tierMinQty, setTierMinQty] = useState<number>(3)
  const [tierType, setTierType] = useState<'QTY_PERCENT' | 'QTY_FLAT'>('QTY_PERCENT')
  const [tierValue, setTierValue] = useState<number>(10)

  // Common label
  const [discountLabel, setDiscountLabel] = useState<string>('')

  // Sync state when modal opens
  useEffect(() => {
    if (!open) return

    const dt = initialConfig?.discountType || 'NONE'
    const val = initialConfig?.discountValue || 0
    const minQ = initialConfig?.discountMinQty || 2
    const lbl = initialConfig?.discountLabel || ''

    setDiscountLabel(lbl)

    if (dt === 'PERCENT') {
      setActiveTab('simple')
      setSimpleType('PERCENT')
      setSimpleValue(val > 0 ? val : 10)
    } else if (dt === 'FLAT') {
      setActiveTab('simple')
      setSimpleType('FLAT')
      setSimpleValue(val > 0 ? val : 20)
    } else if (dt === 'QTY_PERCENT') {
      setActiveTab('tier')
      setTierType('QTY_PERCENT')
      setTierMinQty(minQ >= 1 ? minQ : 3)
      setTierValue(val > 0 ? val : 10)
    } else if (dt === 'QTY_FLAT') {
      setActiveTab('tier')
      setTierType('QTY_FLAT')
      setTierMinQty(minQ >= 1 ? minQ : 3)
      setTierValue(val > 0 ? val : 20)
    } else {
      setActiveTab('none')
      setSimpleType('PERCENT')
      setSimpleValue(10)
      setTierType('QTY_PERCENT')
      setTierMinQty(3)
      setTierValue(10)
    }
  }, [open, initialConfig])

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

  // Calculation for Tier Discount
  const tierDiscountAmount = useMemo(() => {
    if (tierType === 'QTY_PERCENT') {
      return (sellingPrice * Math.min(100, Math.max(0, tierValue))) / 100
    }
    return Math.min(sellingPrice, Math.max(0, tierValue))
  }, [sellingPrice, tierType, tierValue])

  const tierDiscountedPrice = Math.max(0, sellingPrice - tierDiscountAmount)
  const tierBundleSubtotal = tierDiscountedPrice * tierMinQty
  const tierBundleSavings = tierDiscountAmount * tierMinQty

  const handleApply = () => {
    if (activeTab === 'none') {
      onApply({
        discountType: 'NONE',
        discountValue: 0,
        discountMinQty: 1,
        discountLabel: ''
      })
      onClose()
      return
    }

    if (activeTab === 'simple') {
      onApply({
        discountType: simpleType,
        discountValue: Math.max(0.01, simpleValue),
        discountMinQty: 1,
        discountLabel: discountLabel.trim()
      })
      onClose()
      return
    }

    if (activeTab === 'tier') {
      onApply({
        discountType: tierType,
        discountValue: Math.max(0.01, tierValue),
        discountMinQty: Math.max(1, tierMinQty),
        discountLabel: discountLabel.trim()
      })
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
      discountLabel: ''
    })
    onClose()
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={560}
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
            <div style={{ marginBottom: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>
                  Minimum Purchase Quantity required:
                </span>
                <div style={{ display: 'flex', gap: 4 }}>
                  {[2, 3, 5, 6, 10, 12].map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setTierMinQty(q)}
                      style={{
                        padding: '2px 8px',
                        borderRadius: 6,
                        border: '1px solid #cbd5e1',
                        background: tierMinQty === q ? '#2563eb' : '#f8fafc',
                        color: tierMinQty === q ? '#ffffff' : '#475569',
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      {q}+
                    </button>
                  ))}
                </div>
              </div>

              <InputNumber
                min={1}
                step={1}
                size="large"
                style={{ width: '100%', borderRadius: 10, fontSize: 15, fontWeight: 700 }}
                value={tierMinQty}
                onChange={(val) => setTierMinQty(Math.max(1, Number(val) || 1))}
                addonBefore="Buy at least"
                addonAfter={unit}
              />
            </div>

            {/* Discount Method */}
            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 6 }}>
                Tiered Discount Reward:
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setTierType('QTY_PERCENT')}
                  style={{
                    padding: '9px 12px',
                    borderRadius: 10,
                    border: `1.5px solid ${tierType === 'QTY_PERCENT' ? '#2563eb' : '#e2e8f0'}`,
                    background: tierType === 'QTY_PERCENT' ? '#eff6ff' : '#ffffff',
                    color: tierType === 'QTY_PERCENT' ? '#1d4ed8' : '#475569',
                    fontWeight: 700,
                    fontSize: 12.5,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6
                  }}
                >
                  <Percent size={14} />
                  <span>% Off Each Unit</span>
                </button>

                <button
                  type="button"
                  onClick={() => setTierType('QTY_FLAT')}
                  style={{
                    padding: '9px 12px',
                    borderRadius: 10,
                    border: `1.5px solid ${tierType === 'QTY_FLAT' ? '#2563eb' : '#e2e8f0'}`,
                    background: tierType === 'QTY_FLAT' ? '#eff6ff' : '#ffffff',
                    color: tierType === 'QTY_FLAT' ? '#1d4ed8' : '#475569',
                    fontWeight: 700,
                    fontSize: 12.5,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6
                  }}
                >
                  <span>Rs.</span>
                  <span>Rs. Off Each Unit</span>
                </button>
              </div>
            </div>

            {/* Tier Value */}
            <div style={{ marginBottom: 16 }}>
              <InputNumber
                min={0.01}
                max={tierType === 'QTY_PERCENT' ? 100 : sellingPrice || 100000}
                step={tierType === 'QTY_PERCENT' ? 1 : 10}
                size="large"
                style={{ width: '100%', borderRadius: 10, fontSize: 15, fontWeight: 700 }}
                value={tierValue}
                onChange={(val) => setTierValue(Number(val) || 0)}
                addonAfter={tierType === 'QTY_PERCENT' ? '% Off' : 'Rs. Off'}
                placeholder={tierType === 'QTY_PERCENT' ? 'e.g. 15' : 'e.g. 30'}
              />
            </div>

            {/* Live Calculation Preview Card for Tier */}
            <div
              style={{
                background: '#eff6ff',
                border: '1.5px solid #93c5fd',
                borderRadius: 12,
                padding: '12px 16px',
                marginBottom: 16
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <span style={{ fontSize: 11.5, fontWeight: 800, color: '#1e40af', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Tier Pricing Breakdown
                </span>
                <span style={{ fontSize: 11, color: '#2563eb', fontWeight: 700 }}>
                  Trigger: Buy {tierMinQty}+ {unit}
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <div style={{ fontSize: 11, color: '#64748b' }}>Under {tierMinQty} {unit}:</div>
                  <div style={{ fontSize: 14, fontWeight: 800, color: '#475569' }}>
                    {formatCurrency(sellingPrice)} <span style={{ fontSize: 11, fontWeight: 500 }}>each</span>
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: 11, color: '#1e40af', fontWeight: 700 }}>At {tierMinQty}+ {unit}:</div>
                  <div style={{ fontSize: 15, fontWeight: 900, color: '#1d4ed8' }}>
                    {formatCurrency(tierDiscountedPrice)} <span style={{ fontSize: 11, fontWeight: 500 }}>each</span>
                  </div>
                </div>
              </div>

              <div style={{ borderTop: '1px solid #bfdbfe', marginTop: 8, paddingTop: 8, fontSize: 11.5, color: '#1e40af' }}>
                Buying {tierMinQty} units totals <strong>{formatCurrency(tierBundleSubtotal)}</strong> (Customer saves <strong>{formatCurrency(tierBundleSavings)}</strong>)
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
              placeholder={activeTab === 'simple' ? 'e.g. Special Offer, Hot Deal' : `e.g. Buy ${tierMinQty}+ Save, Family Pack`}
              style={{ borderRadius: 8 }}
            />

            {/* Quick Badge Chips */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {[
                'Special Offer',
                'Super Saver',
                activeTab === 'tier' ? `Buy ${tierMinQty}+ Save` : 'Limited Offer',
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
