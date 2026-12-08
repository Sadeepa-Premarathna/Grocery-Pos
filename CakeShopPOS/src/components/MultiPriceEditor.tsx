import React from 'react'
import { Plus, Trash2, Tags } from 'lucide-react'
import { Input, InputNumber } from 'antd'
import type { ProductPriceVariant } from '../lib/priceVariantsHelper'

interface MultiPriceEditorProps {
  variants: ProductPriceVariant[]
  onChange: (next: ProductPriceVariant[]) => void
  compact?: boolean
  baseSellingPrice?: number
}

/**
 * Reusable inline editor allowing multiple selling prices (with optional label & cost)
 * to be configured on a single item across Product, Inventory, Quick-Add, and GRN screens.
 */
export const MultiPriceEditor: React.FC<MultiPriceEditorProps> = ({
  variants,
  onChange,
  compact = false,
  baseSellingPrice
}) => {
  const list = Array.isArray(variants) ? variants : []

  const handleAddRow = () => {
    const suggestedPrice =
      list.length > 0
        ? Number(list[list.length - 1].price) || 0
        : Number(baseSellingPrice) > 0
        ? Number(baseSellingPrice)
        : 0
    onChange([...list, { label: `Price #${list.length + 2}`, price: suggestedPrice }])
  }

  const handleUpdate = (idx: number, patch: Partial<ProductPriceVariant>) => {
    const next = list.map((row, i) => (i === idx ? { ...row, ...patch } : row))
    onChange(next)
  }

  const handleRemove = (idx: number) => {
    onChange(list.filter((_, i) => i !== idx))
  }

  return (
    <div
      style={{
        marginTop: compact ? 8 : 10,
        marginBottom: compact ? 8 : 12,
        padding: list.length > 0 ? '10px 12px' : '8px 12px',
        borderRadius: 10,
        background: list.length > 0 ? '#f0fdf4' : '#f8fafc',
        border: list.length > 0 ? '1.5px solid #86efac' : '1px dashed #cbd5e1'
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: list.length > 0 ? 8 : 0
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Tags size={14} color={list.length > 0 ? '#15803d' : '#64748b'} />
          <span
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: list.length > 0 ? '#14532d' : '#475569'
            }}
          >
            Additional Prices for this Item
          </span>
          {list.length > 0 && (
            <span
              style={{
                fontSize: 10.5,
                fontWeight: 800,
                background: '#dcfce7',
                color: '#15803d',
                border: '1px solid #86efac',
                padding: '1px 7px',
                borderRadius: 99
              }}
            >
              +{list.length} {list.length === 1 ? 'price' : 'prices'}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={handleAddRow}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            padding: '4px 10px',
            borderRadius: 7,
            border: '1px solid #86efac',
            background: '#ffffff',
            color: '#15803d',
            fontSize: 11.5,
            fontWeight: 700,
            cursor: 'pointer'
          }}
        >
          <Plus size={13} />
          <span>Add Price</span>
        </button>
      </div>

      {list.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {list.map((v, idx) => (
            <div
              key={idx}
              style={{
                display: 'grid',
                gridTemplateColumns: compact ? '1fr 1fr auto' : '1.15fr 1fr 0.9fr auto',
                gap: 6,
                alignItems: 'center',
                background: '#ffffff',
                padding: '6px 8px',
                borderRadius: 8,
                border: '1px solid #dcfce7'
              }}
            >
              <Input
                size="middle"
                placeholder={`Label (e.g. Price #${idx + 2})`}
                value={v.label || ''}
                onChange={(e) => handleUpdate(idx, { label: e.target.value })}
                style={{ borderRadius: 6, fontSize: 12, fontWeight: 600 }}
              />

              <InputNumber
                size="middle"
                min={0.01}
                step={10}
                placeholder="Selling Rs."
                value={v.price > 0 ? v.price : undefined}
                onChange={(val) => handleUpdate(idx, { price: Number(val) || 0 })}
                addonBefore="Rs."
                style={{ width: '100%', fontWeight: 800 }}
              />

              {!compact && (
                <InputNumber
                  size="middle"
                  min={0}
                  step={10}
                  placeholder="Cost (Opt)"
                  value={v.costPrice !== undefined ? v.costPrice : undefined}
                  onChange={(val) =>
                    handleUpdate(idx, {
                      costPrice: val !== null && val !== undefined ? Number(val) : undefined
                    })
                  }
                  style={{ width: '100%' }}
                />
              )}

              <button
                type="button"
                onClick={() => handleRemove(idx)}
                title="Remove this price"
                style={{
                  border: 'none',
                  background: '#fef2f2',
                  color: '#ef4444',
                  width: 30,
                  height: 30,
                  borderRadius: 6,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <div style={{ fontSize: 10.5, color: '#15803d', fontWeight: 600 }}>
            Cashier will be prompted to select the exact price first when billing this item.
          </div>
        </div>
      )}
    </div>
  )
}
