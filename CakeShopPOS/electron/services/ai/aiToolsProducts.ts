import { productRepo, type DBProduct } from '../../db/repositories/productRepo'
import { inventoryRepo } from '../../db/repositories/inventoryRepo'
import { categoryRepo } from '../../db/repositories/categoryRepo'
import { type AITool, ToolInputError, optString, optInt, round2, normalize } from './aiToolHelpers'

/** Product, stock and category tools. */

/** Compact product shape sent to the model (keeps tokens low, numbers exact). */
function productSummary(p: DBProduct) {
  const price = round2(p.price)
  const cost = round2(p.cost_price)
  return {
    id: p.id,
    item_code: p.item_code || null,
    barcode: p.barcode || null,
    name: p.name,
    category: p.category_name || null,
    unit: p.unit,
    selling_price: price,
    cost_price: cost || null,
    profit_per_unit: cost ? round2(price - cost) : null,
    margin_percent: cost && price ? round2(((price - cost) / price) * 100) : null,
    track_inventory: !!p.track_inventory,
    current_stock: round2(p.current_stock)
  }
}

/** Simple relevance score: exact code/barcode > name starts with > all words present. */
function matchScore(p: DBProduct, q: string): number {
  const query = normalize(q)
  const name = normalize(p.name || '')
  const code = normalize(p.item_code || '')
  const barcode = normalize(p.barcode || '')
  const category = normalize(p.category_name || '')

  if (query === code || query === barcode) return 100
  if (name === query) return 90
  if (name.startsWith(query)) return 70
  if (name.includes(query)) return 60
  const words = query.split(' ').filter(Boolean)
  const haystack = `${name} ${code} ${barcode} ${category}`
  const hits = words.filter((w) => haystack.includes(w)).length
  if (hits === words.length && words.length > 0) return 50
  if (hits > 0) return 10 + Math.round((hits / words.length) * 30)
  return 0
}

const searchProducts: AITool = {
  name: 'search_products',
  access: 'read',
  description:
    'Search the shop\'s products by name, item code, barcode or category. ' +
    'Use this first whenever the user mentions an item, to find its exact id. ' +
    'Returns price, cost price, profit margin and current stock for each match. ' +
    'Leave query null to list products (optionally only one category).',
  input_schema: {
    type: 'object',
    properties: {
      query: { type: ['string', 'null'], description: 'Words from the product name, an item code, or a barcode. Null lists all.' },
      category: { type: ['string', 'null'], description: 'Only products whose category name contains this text.' },
      limit: { type: ['integer', 'null'], description: 'Max results, 1-50. Default 15.' }
    },
    required: ['query', 'category', 'limit'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const query = optString(input, 'query')
    const category = optString(input, 'category')
    const limit = optInt(input, 'limit', 1, 50, 15)

    let products = await productRepo.getByShopId(ctx.shopId)
    if (category) {
      const c = normalize(category)
      products = products.filter((p) => normalize(p.category_name || '').includes(c))
    }

    let ranked: DBProduct[]
    if (query) {
      ranked = products
        .map((p) => ({ p, s: matchScore(p, query) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s)
        .map((x) => x.p)
    } else {
      ranked = products
    }

    return {
      total_matches: ranked.length,
      showing: Math.min(limit, ranked.length),
      products: ranked.slice(0, limit).map(productSummary)
    }
  }
}

const getProductDetails: AITool = {
  name: 'get_product_details',
  access: 'read',
  description:
    'Get full details of ONE product: prices, cost, profit margin, current stock, ' +
    'and its active stock batches (FIFO lots with their own cost/selling price and remaining qty). ' +
    'Give product_id (from search_products) or a barcode / item code.',
  input_schema: {
    type: 'object',
    properties: {
      product_id: { type: ['string', 'null'], description: 'Product id from search_products.' },
      barcode_or_code: { type: ['string', 'null'], description: 'Barcode or item code, if no id.' }
    },
    required: ['product_id', 'barcode_or_code'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const productId = optString(input, 'product_id')
    const code = optString(input, 'barcode_or_code')
    if (!productId && !code) throw new ToolInputError('Give product_id or barcode_or_code')

    let product: DBProduct | undefined
    if (productId) {
      const all = await productRepo.getByShopId(ctx.shopId)
      product = all.find((p) => p.id === productId)
    } else if (code) {
      product = await productRepo.getByBarcode(ctx.shopId || '', code)
    }
    if (!product) return { found: false, message: 'No active product matches that id or code.' }

    const lowStock = await inventoryRepo.getLowStock(ctx.shopId)
    const lowRow = (lowStock as any[]).find((r) => r.product_id === product!.id)

    return {
      found: true,
      product: {
        ...productSummary(product),
        description: product.description || null,
        is_low_stock: !!lowRow,
        min_stock_level: lowRow ? Number(lowRow.min_quantity) : null,
        discount:
          product.discount_type && product.discount_type !== 'none'
            ? {
                type: product.discount_type,
                value: product.discount_value ?? null,
                min_qty: product.discount_min_qty ?? null,
                label: product.discount_label || null
              }
            : null,
        updated_at: product.updated_at
      },
      active_batches: (product.stock_batches || []).map((b) => ({
        received_at: b.received_at,
        remaining_qty: round2(b.remaining_qty),
        initial_qty: round2(b.initial_qty),
        cost_price: round2(b.cost_price),
        selling_price: round2(b.selling_price),
        supplier: b.supplier_name || null,
        invoice_no: b.invoice_no || null
      }))
    }
  }
}

const getLowStockItems: AITool = {
  name: 'get_low_stock_items',
  access: 'read',
  description:
    'List products whose current stock is at or below their minimum stock level (items that need reordering). ' +
    'Sorted from lowest stock.',
  input_schema: {
    type: 'object',
    properties: {
      limit: { type: ['integer', 'null'], description: 'Max results, 1-100. Default 30.' }
    },
    required: ['limit'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const limit = optInt(input, 'limit', 1, 100, 30)
    const rows = (await inventoryRepo.getLowStock(ctx.shopId)) as any[]
    return {
      total_low_stock: rows.length,
      items: rows.slice(0, limit).map((r) => ({
        product_id: r.product_id,
        name: r.product_name,
        unit: r.unit,
        current_stock: round2(r.current_stock),
        min_stock_level: round2(r.min_quantity),
        out_of_stock: Number(r.current_stock) <= 0
      }))
    }
  }
}

const listCategories: AITool = {
  name: 'list_categories',
  access: 'read',
  description: 'List all product categories with how many active products each has.',
  input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  run: async (_input, ctx) => {
    const [cats, products] = await Promise.all([categoryRepo.getByShopId(ctx.shopId), productRepo.getByShopId(ctx.shopId)])
    const counts = new Map<string, number>()
    for (const p of products) if (p.category_id) counts.set(p.category_id, (counts.get(p.category_id) || 0) + 1)
    return {
      categories: cats.map((c) => ({ id: c.id, name: c.name, product_count: counts.get(c.id) || 0 })),
      products_without_category: products.filter((p) => !p.category_id).length
    }
  }
}

export const productTools: AITool[] = [searchProducts, getProductDetails, getLowStockItems, listCategories]
