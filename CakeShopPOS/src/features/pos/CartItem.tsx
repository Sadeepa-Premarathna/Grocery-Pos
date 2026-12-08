import React from 'react'
import { Plus, Minus, Trash2, ShoppingBag, Tag, Sparkles } from 'lucide-react'
import { CartItem as CartItemType, getLineKey } from '../../store/cartStore'
import { formatCurrency } from '../../lib/formatters'

import { getProductImageSrc } from '../../lib/imageHelper'

interface CartItemProps {
  item: CartItemType
  onUpdateQuantity: (lineKey: string, quantity: number) => void
  onRemoveItem: (lineKey: string) => void
  onEditItem?: (item: CartItemType) => void
}

export const CartItem: React.FC<CartItemProps> = ({ item, onUpdateQuantity, onRemoveItem, onEditItem }) => {
  const unitLower = item.unit?.toLowerCase() || 'pcs'
  const isKg = unitLower === 'kg'
  const isGram = unitLower === 'g'
  const isLitre = unitLower === 'l'
  const isMl = unitLower === 'ml'
  const isMajorMeasure = isKg || isLitre
  const isMinorMeasure = isGram || isMl
  const isWeight = isMajorMeasure || isMinorMeasure
  const majorLabel = isLitre || isMl ? 'l' : 'kg'
  const minorLabel = isLitre || isMl ? 'ml' : 'g'

  const stepDelta = isMinorMeasure ? 50 : isMajorMeasure ? (item.quantity <= 0.5 ? 0.05 : 0.25) : 1
  const [hasImgError, setHasImgError] = React.useState(false)

  const activeImagePath = item.image_path || (item as any).imagePath
  const imgSrc = getProductImageSrc(activeImagePath, item.product_name)

  // Formatted display string for quantity (e.g., 250g, 500ml, 1.5kg, 1l 500ml, 3)
  const displayQty = React.useMemo(() => {
    if (isMajorMeasure) {
      if (item.quantity < 1 && item.quantity > 0) {
        return `${Math.round(item.quantity * 1000)}${minorLabel}`
      }
      const whole = Math.floor(item.quantity)
      const rem = Math.round((item.quantity - whole) * 1000)
      if (rem > 0 && whole > 0) {
        return `${whole}${majorLabel} ${rem}${minorLabel}`
      }
      if (whole > 0) {
        return `${whole}${majorLabel}`
      }
      return `${item.quantity}${majorLabel}`
    }
    if (isMinorMeasure) {
      if (item.quantity >= 1000) {
        const whole = Math.floor(item.quantity / 1000)
        const rem = Math.round(item.quantity % 1000)
        if (rem > 0) {
          return `${whole}${majorLabel} ${rem}${minorLabel}`
        }
        return `${whole}${majorLabel}`
      }
      return `${Math.round(item.quantity)}${minorLabel}`
    }
    return `${item.quantity}`
  }, [item.quantity, isMajorMeasure, isMinorMeasure, majorLabel, minorLabel])

  const isTracked = Boolean(item.track_inventory)
  const availableStock = item.current_stock !== undefined ? item.current_stock : Infinity
  const isAtMaxStock = isTracked && item.quantity >= availableStock
  const isExceedingStock = isTracked && item.quantity > availableStock

  return (
    <div
      className="cart-item"
      style={isExceedingStock ? { border: '1.5px solid #fca5a5', background: '#fef2f2' } : undefined}
    >
      {/* High Quality Mini Image Thumbnail */}
      <div
        className="cart-item-thumb"
        onClick={() => onEditItem?.(item)}
      >
        {imgSrc && !hasImgError ? (
          <img
            src={imgSrc}
            alt={item.product_name}
            onError={(e) => {
              const clean = activeImagePath?.replace(/^\/+/, '') || ''
              if (e.currentTarget.src.startsWith('app-images:///')) {
                const cached = typeof window !== 'undefined' ? localStorage.getItem(`pos_img_${clean}`) : null
                if (cached) {
                  e.currentTarget.src = cached
                } else {
                  e.currentTarget.src = `/images/${clean}`
                }
              } else {
                setHasImgError(true)
              }
            }}
          />
        ) : (
          <ShoppingBag size={22} color="#16a34a" style={{ opacity: 0.7 }} />
        )}
      </div>

      {/* Main Body Details */}
      <div className="cart-item-body">
        {/* Top: Name & Remove Button */}
        <div className="cart-item-header">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span
              className="cart-item-name"
              title={item.product_name}
              onClick={() => onEditItem?.(item)}
            >
              {item.product_name}
            </span>
            {item.price_label && (
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 800,
                  color: '#1d4ed8',
                  background: '#eff6ff',
                  border: '1px solid #bfdbfe',
                  borderRadius: 4,
                  padding: '1px 6px',
                  width: 'fit-content'
                }}
                title="Selected price for this item"
              >
                {item.price_label} · {formatCurrency(item.unit_price)}
              </span>
            )}
            {isTracked && (
              <span
                style={{
                  fontSize: 10.5,
                  fontWeight: 700,
                  color: isExceedingStock ? '#dc2626' : availableStock <= 5 ? '#d97706' : '#16a34a'
                }}
              >
                {isExceedingStock
                  ? `Only ${availableStock} ${item.unit || 'pcs'} available in store!`
                  : `Store: ${availableStock} ${item.unit || 'pcs'}`}
              </span>
            )}
            {item.discount > 0 ? (
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 800,
                  color: '#15803d',
                  background: '#dcfce7',
                  border: '1px solid #86efac',
                  borderRadius: 4,
                  padding: '1px 6px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  width: 'fit-content',
                  marginTop: 1
                }}
              >
                <Tag size={10} />
                <span>{item.promo_label || 'Promo'} (-{formatCurrency(item.discount)})</span>
              </span>
            ) : item.promo_label ? (
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  color: '#b45309',
                  background: '#fef3c7',
                  border: '1px solid #fde68a',
                  borderRadius: 4,
                  padding: '1px 6px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  width: 'fit-content',
                  marginTop: 1
                }}
              >
                <Sparkles size={10} />
                <span>{item.promo_label}</span>
              </span>
            ) : null}
          </div>
          <button
            type="button"
            className="cart-item-remove"
            title="Remove item"
            onClick={(e) => {
              e.stopPropagation()
              onRemoveItem(getLineKey(item))
            }}
          >
            <Trash2 size={14} />
          </button>
        </div>

        {/* Bottom: Unit Price, Stepper & Line Subtotal */}
        <div className="cart-item-footer">
          <div
            className="cart-item-unit-price"
            onClick={() => onEditItem?.(item)}
            title="Click to adjust quantity / weight"
          >
            {formatCurrency(item.unit_price)}
            <span className="cart-item-unit-tag"> / {item.unit || 'pcs'}</span>
          </div>

          <div className="cart-item-controls">
            {/* Quantity Stepper */}
            <div className="qty-stepper">
              <button
                type="button"
                className="qty-btn"
                title={`Decrease by ${isWeight ? (isMinorMeasure ? `50${minorLabel}` : `${stepDelta}${majorLabel}`) : '1'}`}
                onClick={(e) => {
                  e.stopPropagation()
                  const nextQty = Math.max(0, Math.round((item.quantity - stepDelta) * 1000) / 1000)
                  onUpdateQuantity(getLineKey(item), nextQty)
                }}
              >
                <Minus size={12} />
              </button>
              <span
                className="qty-num"
                style={{
                  cursor: onEditItem ? 'pointer' : 'default',
                  minWidth: 32,
                  color: isExceedingStock ? '#dc2626' : undefined,
                  fontWeight: isExceedingStock ? 900 : undefined
                }}
                onClick={(e) => {
                  e.stopPropagation()
                  onEditItem?.(item)
                }}
                title="Click to enter exact weight / count (in grams or kg)"
              >
                {displayQty}
              </span>
              <button
                type="button"
                className="qty-btn"
                disabled={isAtMaxStock}
                style={isAtMaxStock ? { opacity: 0.35, cursor: 'not-allowed' } : undefined}
                title={
                  isAtMaxStock
                    ? `Cannot increase: Store has only ${availableStock} ${item.unit || 'pcs'}`
                    : `Increase by ${isWeight ? (isMinorMeasure ? `50${minorLabel}` : `${stepDelta}${majorLabel}`) : '1'}`
                }
                onClick={(e) => {
                  e.stopPropagation()
                  if (isAtMaxStock) return
                  const nextQty = Math.min(
                    availableStock,
                    Math.round((item.quantity + stepDelta) * 1000) / 1000
                  )
                  onUpdateQuantity(getLineKey(item), nextQty)
                }}
              >
                <Plus size={12} />
              </button>
            </div>

            {/* Subtotal */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 1 }}>
              <span className="cart-item-subtotal">{formatCurrency(item.subtotal)}</span>
              {item.discount > 0 && (
                <span style={{ fontSize: 10, color: '#94a3b8', textDecoration: 'line-through', fontWeight: 600 }}>
                  {formatCurrency(item.quantity * item.unit_price)}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

