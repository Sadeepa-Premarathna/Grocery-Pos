import React, { useEffect, useRef, useState } from 'react'
import { X, Tags, Check } from 'lucide-react'
import { Product } from '../../types/product'
import { formatCurrency } from '../../lib/formatters'
import type { SelectablePriceOption } from '../../lib/priceVariantsHelper'

interface PricePickerModalProps {
  product: Product
  options: SelectablePriceOption[]
  /** Option key to highlight first (e.g. the price used last time for this item) */
  initialKey?: string
  onSelect: (option: SelectablePriceOption) => void
  onClose: () => void
}

/**
 * Shown before the quantity window when an item has more than one selling price,
 * so the cashier picks the exact price first. Keys: 1-9 pick directly, ↑/↓ move, Enter confirm, Esc cancel.
 */
export const PricePickerModal: React.FC<PricePickerModalProps> = ({
  product,
  options,
  initialKey,
  onSelect,
  onClose
}) => {
  const initialIdx = Math.max(0, options.findIndex((o) => o.key === initialKey))
  const [activeIdx, setActiveIdx] = useState<number>(initialIdx)
  const openedAtRef = useRef<number>(Date.now())
  const unit = product.unit || 'pcs'

  // Hardware barcode scanners "type" very fast; keys arriving within this gap are treated as a scan, not a pick
  const lastKeyAtRef = useRef<number>(0)
  const pendingPickRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const SCAN_GAP_MS = 60

  useEffect(() => () => {
    if (pendingPickRef.current) clearTimeout(pendingPickRef.current)
  }, [])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const stop = () => {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
      }
      const now = Date.now()
      const isBurst = now - lastKeyAtRef.current < SCAN_GAP_MS
      lastKeyAtRef.current = now
      if (isBurst && pendingPickRef.current) {
        clearTimeout(pendingPickRef.current)
        pendingPickRef.current = null
      }

      if (e.key === 'Escape') {
        stop()
        onClose()
      } else if (e.key === 'Enter') {
        stop()
        // Ignore the trailing Enter of a hardware barcode scan
        if (e.repeat || isBurst || now - openedAtRef.current < 150) return
        const opt = options[activeIdx]
        if (opt) onSelect(opt)
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight' || e.key === 'Tab') {
        stop()
        setActiveIdx((i) => (i + 1) % options.length)
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        stop()
        setActiveIdx((i) => (i - 1 + options.length) % options.length)
      } else if (/^[1-9]$/.test(e.key)) {
        stop()
        const idx = Number(e.key) - 1
        if (idx < options.length && !isBurst) {
          setActiveIdx(idx)
          // Wait briefly: if more keys follow quickly it was a barcode scan, so don't pick
          pendingPickRef.current = setTimeout(() => {
            pendingPickRef.current = null
            onSelect(options[idx])
          }, SCAN_GAP_MS + 10)
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [options, activeIdx, onSelect, onClose])

  const sourceTag = (opt: SelectablePriceOption) => {
    if (opt.source === 'batch') {
      return `Stock batch · ${opt.remainingQty ?? 0} ${unit} left`
    }
    if (opt.source === 'primary') return 'Main price'
    return 'Extra price'
  }

  return (
    <div className="qty-modal-overlay" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(520px, calc(100vw - 32px))',
          maxHeight: 'calc(100vh - 48px)',
          overflowY: 'auto',
          background: '#ffffff',
          borderRadius: 22,
          boxShadow: '0 24px 60px rgba(15, 23, 42, 0.28)',
          padding: 22,
          display: 'flex',
          flexDirection: 'column',
          gap: 14
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                background: '#eff6ff',
                border: '1px solid #bfdbfe',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              <Tags size={20} color="#1d4ed8" />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: '#1d4ed8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Select Price
              </div>
              <div
                style={{ fontSize: 17, fontWeight: 800, color: '#0f172a', lineHeight: 1.3, wordBreak: 'break-word' }}
                title={product.name}
              >
                {product.name}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Cancel (Esc)"
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              border: '1px solid #e2e8f0',
              background: '#f8fafc',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#64748b',
              flexShrink: 0
            }}
          >
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {options.map((opt, idx) => {
            const isActive = idx === activeIdx
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => onSelect(opt)}
                onMouseEnter={() => setActiveIdx(idx)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  width: '100%',
                  textAlign: 'left',
                  padding: '12px 14px',
                  borderRadius: 14,
                  border: isActive ? '2px solid #16a34a' : '1.5px solid #e2e8f0',
                  background: isActive ? '#f0fdf4' : '#ffffff',
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  transition: 'all 0.12s ease'
                }}
              >
                <kbd
                  style={{
                    minWidth: 28,
                    height: 28,
                    borderRadius: 8,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: isActive ? '#16a34a' : '#f1f5f9',
                    color: isActive ? '#ffffff' : '#334155',
                    border: '1px solid #cbd5e1',
                    fontWeight: 900,
                    fontSize: 13,
                    flexShrink: 0
                  }}
                >
                  {idx < 9 ? idx + 1 : '·'}
                </kbd>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14.5, fontWeight: 800, color: '#0f172a', wordBreak: 'break-word' }}>{opt.label}</div>
                  <div style={{ fontSize: 11.5, fontWeight: 600, color: '#64748b', marginTop: 2 }}>{sourceTag(opt)}</div>
                </div>
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <div style={{ fontSize: 19, fontWeight: 900, color: isActive ? '#15803d' : '#0f172a', fontFeatureSettings: "'tnum'" }}>
                    {formatCurrency(opt.price)}
                  </div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8' }}>/ {unit}</div>
                </div>
                {isActive && <Check size={18} color="#16a34a" strokeWidth={3} style={{ flexShrink: 0 }} />}
              </button>
            )
          })}
        </div>

        <div style={{ fontSize: 11.5, color: '#64748b', fontWeight: 600, textAlign: 'center' }}>
          Press <strong>1–{Math.min(9, options.length)}</strong> to pick · <strong>↑ / ↓</strong> then <strong>Enter</strong> · <strong>Esc</strong> to cancel
        </div>
      </div>
    </div>
  )
}
