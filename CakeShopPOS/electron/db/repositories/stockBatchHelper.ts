import { v4 as uuidv4 } from 'uuid'

export interface BatchDbLike {
  run: (sql: string, params?: any[]) => void
  query: <T = any>(sql: string, params?: any[]) => T[]
  queryOne: <T = any>(sql: string, params?: any[]) => T | undefined
}

export interface StockBatchRow {
  id: string
  shop_id: string
  product_id: string
  selling_price: number
  cost_price: number
  initial_qty: number
  remaining_qty: number
  supplier_id?: string | null
  supplier_name?: string | null
  invoice_no?: string | null
  received_at: string
  sync_status?: string
}

const EPS = 0.0001

/**
 * Ensures any pre-existing inventory (before stock_batches existed) is preserved
 * as the oldest FIFO batch at the product's previous price/cost before adding new stock.
 */
export function ensureInitialBatchIfNeeded(
  db: BatchDbLike,
  productId: string,
  shopId: string,
  existingQty: number,
  existingPrice: number,
  existingCost: number
): void {
  if (existingQty <= EPS) return
  try {
    const agg = db.queryOne<{ total_rem: number }>(
      `SELECT COALESCE(SUM(remaining_qty), 0) as total_rem FROM stock_batches WHERE product_id = ? AND remaining_qty > ?;`,
      [productId, EPS]
    )
    const trackedRem = Number(agg?.total_rem) || 0
    const untrackedOldQty = Math.round((existingQty - trackedRem) * 1000) / 1000
    if (untrackedOldQty > EPS) {
      db.run(
        `
        INSERT INTO stock_batches (
          id, shop_id, product_id, selling_price, cost_price,
          initial_qty, remaining_qty, supplier_name, received_at, sync_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Opening Stock', datetime('now', '-2 seconds'), 'pending');
        `,
        [
          uuidv4(),
          shopId,
          productId,
          Number(existingPrice) || 0,
          Number(existingCost) || 0,
          untrackedOldQty,
          untrackedOldQty
        ]
      )
    }
  } catch (err) {
    console.warn('[StockBatch] ensureInitialBatchIfNeeded notice:', err)
  }
}

/**
 * Records a newly received stock batch at its own selling_price & cost_price.
 */
export function addStockBatch(
  db: BatchDbLike,
  params: {
    shopId: string
    productId: string
    sellingPrice: number
    costPrice: number
    quantity: number
    supplierId?: string | null
    supplierName?: string | null
    invoiceNo?: string | null
  }
): string | null {
  if (!params.quantity || params.quantity <= EPS) return null
  try {
    const id = uuidv4()
    db.run(
      `
      INSERT INTO stock_batches (
        id, shop_id, product_id, selling_price, cost_price,
        initial_qty, remaining_qty, supplier_id, supplier_name, invoice_no,
        received_at, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), 'pending');
      `,
      [
        id,
        params.shopId,
        params.productId,
        Number(params.sellingPrice) || 0,
        Number(params.costPrice) || 0,
        Number(params.quantity) || 0,
        Number(params.quantity) || 0,
        params.supplierId || null,
        params.supplierName || null,
        params.invoiceNo || null
      ]
    )
    return id
  } catch (err) {
    console.warn('[StockBatch] addStockBatch notice:', err)
    return null
  }
}

/**
 * Deducts sold/damaged/out quantity from stock_batches in FIFO order (oldest first).
 * If preferredBatchId is provided (e.g., cashier chose a specific MRP batch), deducts from it first.
 * Returns weighted cost per unit across the deducted batches for accurate profit reporting.
 */
export function deductStockBatchesFifo(
  db: BatchDbLike,
  productId: string,
  quantity: number,
  preferredBatchId?: string | null
): { deductedQty: number; totalCost: number; weightedCostPerUnit: number } {
  let remainingToDeduct = Number(quantity) || 0
  if (remainingToDeduct <= EPS) {
    return { deductedQty: 0, totalCost: 0, weightedCostPerUnit: 0 }
  }

  let totalCost = 0
  let deductedQty = 0

  try {
    const activeBatches = db.query<StockBatchRow>(
      `
      SELECT * FROM stock_batches
      WHERE product_id = ? AND remaining_qty > ?
      ORDER BY received_at ASC, rowid ASC;
      `,
      [productId, EPS]
    )

    if (!activeBatches || activeBatches.length === 0) {
      return { deductedQty: 0, totalCost: 0, weightedCostPerUnit: 0 }
    }

    // If a specific batch was chosen by the cashier, prioritize it first, then FIFO for any overflow
    const ordered: StockBatchRow[] = preferredBatchId
      ? [
          ...activeBatches.filter((b) => b.id === preferredBatchId),
          ...activeBatches.filter((b) => b.id !== preferredBatchId)
        ]
      : activeBatches

    for (const batch of ordered) {
      if (remainingToDeduct <= EPS) break
      const avail = Number(batch.remaining_qty) || 0
      if (avail <= EPS) continue
      const take = Math.min(avail, remainingToDeduct)
      const nextRem = Math.max(0, Math.round((avail - take) * 1000) / 1000)

      db.run(
        `UPDATE stock_batches SET remaining_qty = ?, sync_status = 'pending' WHERE id = ?;`,
        [nextRem, batch.id]
      )

      totalCost += take * (Number(batch.cost_price) || 0)
      deductedQty += take
      remainingToDeduct = Math.round((remainingToDeduct - take) * 1000) / 1000
    }
  } catch (err) {
    console.warn('[StockBatch] deductStockBatchesFifo notice:', err)
  }

  const weightedCostPerUnit = deductedQty > EPS ? Math.round((totalCost / deductedQty) * 100) / 100 : 0
  return { deductedQty, totalCost: Math.round(totalCost * 100) / 100, weightedCostPerUnit }
}

/**
 * Reconciles stock_batches when a manual ADJUST sets inventory to a specific target quantity.
 */
export function reconcileBatchesForAdjust(
  db: BatchDbLike,
  productId: string,
  shopId: string,
  targetQty: number,
  fallbackPrice: number,
  fallbackCost: number
): void {
  try {
    const agg = db.queryOne<{ total_rem: number }>(
      `SELECT COALESCE(SUM(remaining_qty), 0) as total_rem FROM stock_batches WHERE product_id = ? AND remaining_qty > ?;`,
      [productId, EPS]
    )
    const currentRem = Number(agg?.total_rem) || 0
    if (targetQty <= EPS) {
      db.run(`UPDATE stock_batches SET remaining_qty = 0, sync_status = 'pending' WHERE product_id = ? AND remaining_qty > 0;`, [productId])
      return
    }
    const diff = Math.round((targetQty - currentRem) * 1000) / 1000
    if (diff < -EPS) {
      deductStockBatchesFifo(db, productId, Math.abs(diff))
    } else if (diff > EPS) {
      const latest = db.queryOne<StockBatchRow>(
        `SELECT * FROM stock_batches WHERE product_id = ? AND remaining_qty > ? ORDER BY received_at DESC, rowid DESC LIMIT 1;`,
        [productId, EPS]
      )
      if (latest) {
        db.run(
          `UPDATE stock_batches SET remaining_qty = remaining_qty + ?, initial_qty = initial_qty + ?, sync_status = 'pending' WHERE id = ?;`,
          [diff, diff, latest.id]
        )
      } else {
        addStockBatch(db, {
          shopId,
          productId,
          sellingPrice: fallbackPrice,
          costPrice: fallbackCost,
          quantity: diff
        })
      }
    }
  } catch (err) {
    console.warn('[StockBatch] reconcileBatchesForAdjust notice:', err)
  }
}

/**
 * Updates products.price and products.cost_price to match the oldest active FIFO batch.
 * When old stock finishes (remaining_qty = 0), this automatically transitions the product
 * to the next batch's selling price and cost price!
 */
export function syncProductPriceFromActiveBatch(db: BatchDbLike, productId: string): { price?: number; costPrice?: number } | null {
  try {
    const oldest = db.queryOne<StockBatchRow>(
      `
      SELECT selling_price, cost_price FROM stock_batches
      WHERE product_id = ? AND remaining_qty > ?
      ORDER BY received_at ASC, rowid ASC
      LIMIT 1;
      `,
      [productId, EPS]
    )
    if (!oldest || !(Number(oldest.selling_price) > 0)) return null

    const prod = db.queryOne<{ price: number; cost_price: number }>(
      `SELECT price, cost_price FROM products WHERE id = ?;`,
      [productId]
    )
    if (!prod) return null

    const nextPrice = Number(oldest.selling_price)
    const nextCost = Number(oldest.cost_price) || 0
    if (Math.abs((Number(prod.price) || 0) - nextPrice) > 0.001 || Math.abs((Number(prod.cost_price) || 0) - nextCost) > 0.001) {
      db.run(
        `UPDATE products SET price = ?, cost_price = ?, sync_status = 'pending', updated_at = datetime('now') WHERE id = ?;`,
        [nextPrice, nextCost, productId]
      )
    }
    return { price: nextPrice, costPrice: nextCost }
  } catch (err) {
    console.warn('[StockBatch] syncProductPriceFromActiveBatch notice:', err)
    return null
  }
}

/**
 * Synchronizes active stock_batches when a product's price or cost_price is edited directly
 * in the product catalog. Prevents stale FIFO batch prices from overriding updated catalog prices.
 */
export function syncActiveBatchesOnProductEdit(
  db: BatchDbLike,
  productId: string,
  oldPrice: number,
  newPrice: number,
  oldCostPrice?: number | null,
  newCostPrice?: number | null
): void {
  if (!(newPrice > 0)) return
  try {
    const activeBatches = db.query<StockBatchRow>(
      `SELECT id, selling_price, cost_price FROM stock_batches WHERE product_id = ? AND remaining_qty > ? ORDER BY received_at ASC, rowid ASC;`,
      [productId, EPS]
    )
    if (!activeBatches || activeBatches.length === 0) return

    const distinctPrices = new Set(activeBatches.map((b) => Math.round((Number(b.selling_price) || 0) * 100) / 100))
    const priceChanged = Math.abs((Number(oldPrice) || 0) - newPrice) > 0.001
    const hasNewCost = newCostPrice !== undefined && newCostPrice !== null && Number(newCostPrice) >= 0
    const costChanged = hasNewCost && Math.abs((Number(oldCostPrice) || 0) - Number(newCostPrice)) > 0.001

    // If all active batches share one price and it differs from newPrice, update all active batches
    if (distinctPrices.size <= 1) {
      const onlyBatchPrice = Number(activeBatches[0].selling_price) || 0
      const onlyBatchCost = Number(activeBatches[0].cost_price) || 0
      const batchPriceDiffers = Math.abs(onlyBatchPrice - newPrice) > 0.001
      const batchCostDiffers = hasNewCost && Math.abs(onlyBatchCost - Number(newCostPrice)) > 0.001

      if (batchPriceDiffers || batchCostDiffers) {
        if (hasNewCost && (costChanged || batchCostDiffers)) {
          db.run(
            `UPDATE stock_batches SET selling_price = ?, cost_price = ?, sync_status = 'pending' WHERE product_id = ? AND remaining_qty > ?;`,
            [newPrice, Number(newCostPrice), productId, EPS]
          )
        } else {
          db.run(
            `UPDATE stock_batches SET selling_price = ?, sync_status = 'pending' WHERE product_id = ? AND remaining_qty > ?;`,
            [newPrice, productId, EPS]
          )
        }
      }
      return
    }

    // Multiple distinct price batches exist: only update if user explicitly changed the catalog price/cost
    if (!priceChanged && !costChanged) return

    const matchingOld = activeBatches.filter((b) => Math.abs((Number(b.selling_price) || 0) - oldPrice) < 0.01)
    const targets = matchingOld.length > 0 ? matchingOld : [activeBatches[0]]
    for (const target of targets) {
      if (hasNewCost && costChanged) {
        db.run(
          `UPDATE stock_batches SET selling_price = ?, cost_price = ?, sync_status = 'pending' WHERE id = ?;`,
          [newPrice, Number(newCostPrice), target.id]
        )
      } else {
        db.run(
          `UPDATE stock_batches SET selling_price = ?, sync_status = 'pending' WHERE id = ?;`,
          [newPrice, target.id]
        )
      }
    }
  } catch (err) {
    console.warn('[StockBatch] syncActiveBatchesOnProductEdit notice:', err)
  }
}

/**
 * Fetches all active batches (remaining_qty > 0) for a list of product IDs in a single batched query.
 */
export function getActiveBatchesMap(db: BatchDbLike, productIds: string[]): Map<string, StockBatchRow[]> {
  const map = new Map<string, StockBatchRow[]>()
  if (!productIds || productIds.length === 0) return map
  try {
    const CHUNK = 400
    for (let i = 0; i < productIds.length; i += CHUNK) {
      const slice = productIds.slice(i, i + CHUNK)
      const ph = slice.map(() => '?').join(',')
      const rows = db.query<StockBatchRow>(
        `
        SELECT * FROM stock_batches
        WHERE product_id IN (${ph}) AND remaining_qty > ?
        ORDER BY received_at ASC, rowid ASC;
        `,
        [...slice, EPS]
      )
      for (const r of rows || []) {
        const list = map.get(r.product_id) || []
        list.push(r)
        map.set(r.product_id, list)
      }
    }
  } catch (_) {}
  return map
}
