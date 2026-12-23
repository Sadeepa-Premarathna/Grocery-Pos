import { getDatabase } from '../database'
import { v4 as uuidv4 } from 'uuid'
import { getActiveBatchesMap, ensureInitialBatchIfNeeded, syncActiveBatchesOnProductEdit, type StockBatchRow } from './stockBatchHelper'

const KATUGASTOTA_ID = 'b0000000-0000-0000-0000-000000000001'

function formatProductName(raw?: string | null): string {
  const cleaned = String(raw || '').trim().replace(/\s+/g, ' ')
  if (!cleaned) return ''
  return cleaned
    .split(' ')
    .map((word) =>
      word
        .split('-')
        .map((part) => {
          if (!part || /^\d/.test(part)) return part
          return part.charAt(0).toUpperCase() + part.slice(1)
        })
        .join('-')
    )
    .join(' ')
}

export interface DBProduct {
  id: string
  category_id?: string
  item_code?: string
  name: string
  description?: string
  price: number
  cost_price?: number
  barcode?: string
  image_path?: string
  unit: string
  track_inventory: number
  is_active: number
  shop_id?: string
  discount_type?: string
  discount_value?: number
  discount_min_qty?: number
  discount_label?: string
  discount_tiers?: string | any[]
  discountTiers?: string | any[]
  created_at: string
  updated_at: string
  category_name?: string
  category_color?: string
  current_stock?: number
  stock_batches?: StockBatchRow[]
}

export const productRepo = {
  /**
   * Get all active products for a specific shop/branch (including active FIFO stock_batches).
   */
  getByShopId: async (shopId?: string): Promise<DBProduct[]> => {
    const db = await getDatabase()
    const rows: DBProduct[] = !shopId
      ? db.query<DBProduct>(
          `
          SELECT 
            p.*,
            c.name as category_name,
            c.color as category_color,
            COALESCE(i.quantity, 0) as current_stock
          FROM products p
          LEFT JOIN categories c ON p.category_id = c.id
          LEFT JOIN inventory i ON p.id = i.product_id AND (i.shop_id = p.shop_id OR i.shop_id IS NULL)
          WHERE p.is_active = 1
          ORDER BY c.sort_order ASC, p.name ASC
        `
        )
      : db.query<DBProduct>(
          `
          SELECT 
            p.*,
            c.name as category_name,
            c.color as category_color,
            COALESCE(i.quantity, 0) as current_stock
          FROM products p
          LEFT JOIN categories c ON p.category_id = c.id
          LEFT JOIN inventory i ON p.id = i.product_id AND (i.shop_id = ? OR i.shop_id IS NULL)
          WHERE (p.is_active = 1 OR p.is_active IS NULL)
            AND (p.shop_id = ? OR p.shop_id IS NULL)
          ORDER BY c.sort_order ASC, p.name ASC
        `,
          [shopId, shopId]
        )

    const batchesMap = getActiveBatchesMap(db, rows.map((r) => r.id))
    for (const r of rows) {
      r.stock_batches = batchesMap.get(r.id) || []
    }
    return rows
  },

  /**
   * Look up product by barcode or item_code for a specific shop/branch (normalized, case-insensitive, UPC/EAN leading-zero aware).
   */
  getByBarcode: async (shopId: string, barcode: string): Promise<DBProduct | undefined> => {
    const db = await getDatabase()
    const clean = String(barcode || '').replace(/[\r\n\t\x00-\x1F\x7F]/g, '').trim()
    if (!clean) return undefined

    const altVariant =
      /^\d+$/.test(clean) && clean.length === 13 && clean.startsWith('0')
        ? clean.slice(1)
        : /^\d+$/.test(clean) && clean.length === 12
        ? '0' + clean
        : clean

    const prod = !shopId
      ? db.queryOne<DBProduct>(
          `
          SELECT 
            p.*,
            c.name as category_name,
            c.color as category_color,
            COALESCE(i.quantity, 0) as current_stock
          FROM products p
          LEFT JOIN categories c ON p.category_id = c.id
          LEFT JOIN inventory i ON p.id = i.product_id
          WHERE (p.is_active = 1 OR p.is_active IS NULL)
            AND (
              LOWER(TRIM(COALESCE(p.barcode, ''))) IN (LOWER(?), LOWER(?))
              OR LOWER(TRIM(COALESCE(p.item_code, ''))) IN (LOWER(?), LOWER(?))
            )
          LIMIT 1
        `,
          [clean, altVariant, clean, altVariant]
        )
      : db.queryOne<DBProduct>(
          `
          SELECT 
            p.*,
            c.name as category_name,
            c.color as category_color,
            COALESCE(i.quantity, 0) as current_stock
          FROM products p
          LEFT JOIN categories c ON p.category_id = c.id
          LEFT JOIN inventory i ON p.id = i.product_id AND (i.shop_id = ? OR i.shop_id IS NULL)
          WHERE (p.is_active = 1 OR p.is_active IS NULL)
            AND (p.shop_id = ? OR p.shop_id IS NULL)
            AND (
              LOWER(TRIM(COALESCE(p.barcode, ''))) IN (LOWER(?), LOWER(?))
              OR LOWER(TRIM(COALESCE(p.item_code, ''))) IN (LOWER(?), LOWER(?))
            )
          LIMIT 1
        `,
          [shopId, shopId, clean, altVariant, clean, altVariant]
        )

    if (prod) {
      const batchesMap = getActiveBatchesMap(db, [prod.id])
      prod.stock_batches = batchesMap.get(prod.id) || []
    }
    return prod
  },

  /**
   * Insert or update a product. Always stores shop_id for branch isolation.
   */
  upsert: async (product: any): Promise<void> => {
    const db = await getDatabase()
    const productId = product.id || uuidv4()
    const categoryId = product.category_id || product.categoryId || null
    const sanitize = (v: any) => String(v || '').replace(/[\r\n\t\x00-\x1F\x7F]/g, '').trim()
    const cleanBarcodeVal = sanitize(product.barcode)
    const cleanBarcode = cleanBarcodeVal || null
    const rawItemCode = sanitize(product.item_code || product.itemCode)
    const itemCode = rawItemCode || cleanBarcode || ('ITM-' + Date.now().toString().slice(-6))
    const shopId = product.shop_id || product.shopId || KATUGASTOTA_ID
    const discountType = product.discount_type || product.discountType || 'NONE'
    const discountValue = Number(product.discount_value ?? product.discountValue ?? 0)
    const discountMinQty = Number(product.discount_min_qty ?? product.discountMinQty ?? 1)
    const discountLabel = String(product.discount_label || product.discountLabel || '')
    const rawTiers = product.discount_tiers ?? product.discountTiers
    const discountTiers = Array.isArray(rawTiers)
      ? JSON.stringify(rawTiers)
      : (typeof rawTiers === 'string' && rawTiers.trim() ? rawTiers.trim() : '[]')
    const rawVariants = product.price_variants ?? product.priceVariants
    const hasExplicitVariants = rawVariants !== undefined

    // If an existing product has this id OR this item_code OR this barcode in this shop, reuse existing id to update it safely
    const existing = db.queryOne<any>(
      `SELECT id, price, cost_price, price_variants FROM products 
       WHERE id = ? 
          OR (LOWER(TRIM(COALESCE(item_code, ''))) = LOWER(?) AND item_code != '' AND (shop_id = ? OR shop_id IS NULL))
          OR (? IS NOT NULL AND ? != '' AND LOWER(TRIM(COALESCE(barcode, ''))) = LOWER(?) AND (shop_id = ? OR shop_id IS NULL))
       ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END
       LIMIT 1;`,
      [productId, itemCode, shopId, cleanBarcode, cleanBarcode, cleanBarcode, shopId, productId]
    )
    const priceVariants = hasExplicitVariants
      ? (Array.isArray(rawVariants)
          ? JSON.stringify(rawVariants)
          : (typeof rawVariants === 'string' && rawVariants.trim() ? rawVariants.trim() : '[]'))
      : (existing?.price_variants || '[]')
    const targetId = existing?.id || productId
    const previousPrice = Number(existing?.price) || 0
    const previousCostPrice = existing?.cost_price !== undefined && existing?.cost_price !== null ? Number(existing.cost_price) : null

    // ── BARCODE CONFLICT GUARD ────────────────────────────────────────────────
    // If another (different) product in the same shop already has this barcode,
    // clear that product's barcode first so the UNIQUE index never fires during
    // the upcoming INSERT … ON CONFLICT(id) DO UPDATE SET barcode = ?.
    // This happens when an admin re-assigns a barcode from one product to another.
    if (cleanBarcode) {
      try {
        db.run(
          `UPDATE products
           SET    barcode      = NULL,
                  sync_status  = 'pending',
                  updated_at   = datetime('now')
           WHERE  barcode  = ?
             AND  (shop_id = ? OR shop_id IS NULL)
             AND  id      != ?;`,
          [cleanBarcode, shopId, targetId]
        )
      } catch (_) { /* non-critical – carry on */ }
    }

    db.run(
      `
      INSERT INTO products (
        id, category_id, item_code, name, description, price, cost_price,
        barcode, image_path, unit, track_inventory, is_active, shop_id,
        discount_type, discount_value, discount_min_qty, discount_label, discount_tiers, price_variants,
        updated_at, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), 'pending')
      ON CONFLICT(id) DO UPDATE SET
        category_id = excluded.category_id,
        item_code = excluded.item_code,
        name = excluded.name,
        description = excluded.description,
        price = excluded.price,
        cost_price = excluded.cost_price,
        barcode = excluded.barcode,
        image_path = CASE 
          WHEN excluded.image_path IS NOT NULL AND excluded.image_path != '' THEN excluded.image_path 
          ELSE products.image_path 
        END,
        unit = excluded.unit,
        track_inventory = excluded.track_inventory,
        is_active = excluded.is_active,
        shop_id = excluded.shop_id,
        discount_type = excluded.discount_type,
        discount_value = excluded.discount_value,
        discount_min_qty = excluded.discount_min_qty,
        discount_label = excluded.discount_label,
        discount_tiers = excluded.discount_tiers,
        price_variants = excluded.price_variants,
        sync_status = 'pending',
        updated_at = datetime('now')
    `,
      [
        targetId,
        categoryId,
        itemCode,
        formatProductName(product.name),
        product.description || null,
        Number(product.price) || 0,
        product.cost_price ? Number(product.cost_price) : (product.costPrice ? Number(product.costPrice) : null),
        cleanBarcode,
        product.image_path || product.imagePath || null,
        product.unit || 'pcs',
        product.track_inventory ? 1 : 0,
        product.is_active !== undefined ? (product.is_active ? 1 : 0) : 1,
        shopId,
        discountType,
        discountValue,
        discountMinQty,
        discountLabel,
        discountTiers,
        priceVariants
      ]
    )

    // Synchronize active stock batches when an existing product's price/cost is edited
    const nextSellPrice = Number(product.price) || 0
    const nextCostPrice = product.cost_price !== undefined && product.cost_price !== null
      ? Number(product.cost_price)
      : (product.costPrice !== undefined && product.costPrice !== null ? Number(product.costPrice) : null)
    if (existing && nextSellPrice > 0) {
      syncActiveBatchesOnProductEdit(db, targetId, previousPrice, nextSellPrice, previousCostPrice, nextCostPrice)
    }

    // Ensure inventory record exists if initialStock or current_stock is provided
    const initialQty = Number(product.initialStock ?? product.initial_stock ?? product.current_stock ?? product.currentStock ?? 0)
    if (initialQty > 0 || product.track_inventory) {
      db.run(
        `
        INSERT INTO inventory (id, product_id, shop_id, quantity, min_quantity, sync_status, updated_at)
        VALUES (?, ?, ?, ?, ?, 'pending', datetime('now'))
        ON CONFLICT(product_id) DO UPDATE SET
          quantity = CASE WHEN excluded.quantity > 0 AND inventory.quantity = 0 THEN excluded.quantity ELSE inventory.quantity END,
          min_quantity = excluded.min_quantity,
          shop_id = excluded.shop_id,
          sync_status = 'pending',
          updated_at = datetime('now');
      `,
        ['inv-' + targetId, targetId, shopId, initialQty, Number(product.min_quantity || 5)]
      )

      if (initialQty > 0) {
        const sellPrice = Number(product.price) || 0
        const costPriceVal = Number(product.cost_price ?? product.costPrice ?? 0) || 0
        ensureInitialBatchIfNeeded(db, targetId, shopId, initialQty, sellPrice, costPriceVal)
      }
    }

    // Enqueue in sync_queue for automatic cloud sync
    db.run(
      `
      INSERT INTO sync_queue (table_name, operation, record_id, payload, status, created_at)
      VALUES ('products', 'UPSERT', ?, ?, 'pending', datetime('now'))
    `,
      [targetId, JSON.stringify({ ...product, id: targetId, category_id: categoryId, item_code: itemCode, barcode: cleanBarcode, shop_id: shopId, discount_type: discountType, discount_value: discountValue, discount_min_qty: discountMinQty, discount_label: discountLabel, discount_tiers: discountTiers, price_variants: priceVariants })]
    )

    db.save()
  },

  /**
   * Delete or soft-delete a product.
   * If product has sales history (order_items), soft-deletes (is_active = 0) to maintain accounting integrity.
   * If product has no sales history, deletes cleanly from inventory and products tables.
   */
  delete: async (id: string): Promise<{ success: boolean; softDeleted: boolean }> => {
    const db = await getDatabase()
    const product = db.queryOne<any>('SELECT * FROM products WHERE id = ?;', [id])
    if (!product) {
      return { success: true, softDeleted: false }
    }

    // Check if any order items reference this product
    const hasOrders = db.queryOne<any>('SELECT id FROM order_items WHERE product_id = ? LIMIT 1;', [id])

    let softDeleted = false
    if (hasOrders) {
      // Soft-delete to preserve sales history and accounting reports
      db.run(
        `UPDATE products 
         SET is_active = 0, 
             barcode = NULL, 
             sync_status = 'pending', 
             updated_at = datetime('now') 
         WHERE id = ?;`,
        [id]
      )
      softDeleted = true
      console.log(`[ProductRepo] Soft-deleted product "${product.name}" (${id}) to protect order history.`)
    } else {
      // Clean hard delete
      try {
        db.run('DELETE FROM inventory WHERE product_id = ?;', [id])
      } catch (_) {}
      try {
        db.run('DELETE FROM stock_batches WHERE product_id = ?;', [id])
      } catch (_) {}
      try {
        db.run('DELETE FROM stock_movements WHERE product_id = ?;', [id])
      } catch (_) {}
      db.run('DELETE FROM products WHERE id = ?;', [id])
      softDeleted = false
      console.log(`[ProductRepo] Permanently deleted product "${product.name}" (${id}) and related inventory.`)
    }

    // Enqueue delete operation into sync_queue for cloud sync
    db.run(
      `INSERT INTO sync_queue (table_name, operation, record_id, payload, status, created_at)
       VALUES ('products', 'DELETE', ?, ?, 'pending', datetime('now'));`,
      [id, JSON.stringify({ id, is_active: false, hardDelete: !softDeleted, shop_id: product.shop_id })]
    )

    db.save()
    return { success: true, softDeleted }
  }
}

