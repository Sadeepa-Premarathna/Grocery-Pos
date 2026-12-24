import dayjs from 'dayjs'
import { productRepo, type DBProduct } from '../../db/repositories/productRepo'
import { getDatabase } from '../../db/database'
import { categoryRepo } from '../../db/repositories/categoryRepo'
import { suppliersRepo } from '../../db/repositories/suppliersRepo'
import { PRODUCT_UNITS } from '../../../src/lib/units'
import {
  aiActions, findNewProductConflicts, productFieldsOf,
  type AdjustMode, type NewProductDraft, type StockInDraft, type StockAdjustDraft, type AIActionPreview,
  type ProductFields, type ProductUpdateDraft, type ExpenseDraft
} from './aiActions'
import { type AITool, type AIToolContext, MANAGERS, ToolInputError, normalize, round2, nullable } from './aiToolHelpers'

/**
 * Write tools. None of these change data: each validates the request against
 * the live database and creates a proposal card the user must Confirm.
 * Validation problems come back as tool errors so Nexi asks the user to fix them.
 */

const UNIT_VALUES = PRODUCT_UNITS.map((u) => u.value)
const MAX_ITEMS = 30

const money = (n: number) => `Rs ${n.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function num(v: unknown, label: string, opts: { min?: number; allowZero?: boolean } = {}): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new ToolInputError(`${label} must be a number`)
  if (!opts.allowZero && v <= 0) throw new ToolInputError(`${label} must be more than 0`)
  if (opts.min !== undefined && v < opts.min) throw new ToolInputError(`${label} must be at least ${opts.min}`)
  return round2(v)
}

function optNum(v: unknown, label: string, opts: { allowZero?: boolean } = {}): number | null {
  if (v === null || v === undefined) return null
  return num(v, label, opts)
}

function str(v: unknown, label: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new ToolInputError(`${label} is required`)
  return v.trim().replace(/\s+/g, ' ')
}

function optStr(v: unknown): string | null {
  if (v === null || v === undefined) return null
  if (typeof v !== 'string') throw new ToolInputError('expected text')
  const t = v.replace(/[\r\n\t\x00-\x1F\x7F]/g, '').trim()
  return t || null
}

function itemsArray(input: Record<string, unknown>): Record<string, unknown>[] {
  const items = input.items
  if (!Array.isArray(items) || items.length === 0) throw new ToolInputError('items must be a non-empty list')
  if (items.length > MAX_ITEMS) throw new ToolInputError(`At most ${MAX_ITEMS} items at once; split the list`)
  return items.map((i, idx) => {
    if (!i || typeof i !== 'object') throw new ToolInputError(`items[${idx}] must be an object`)
    return i as Record<string, unknown>
  })
}

function requireSession(ctx: AIToolContext) {
  if (!ctx.sessionId || !ctx.emitAction) throw new ToolInputError('Proposals can only be made inside a chat.')
  return { sessionId: ctx.sessionId, emit: ctx.emitAction }
}

/** Send the card to the chat and tell the model what happened. */
function finishProposal(ctx: AIToolContext, result: { preview: AIActionPreview; superseded: AIActionPreview[] }) {
  const { emit } = requireSession(ctx)
  for (const s of result.superseded) emit(s)
  emit(result.preview)
  return {
    status: 'awaiting_user_confirmation',
    action_id: result.preview.id,
    replaced_earlier_proposal: result.superseded.length > 0,
    warnings: result.preview.warnings,
    instructions:
      'A review card is now shown in the chat with Confirm and Cancel buttons. Nothing has been saved yet. ' +
      'In one or two short sentences tell the user to check the card and press Confirm, and mention any warnings. ' +
      'Do not say it is done. If the user asks for changes, call this tool again with the corrected values (it replaces this card).'
  }
}

function productById(products: DBProduct[], id: unknown, idx: number): DBProduct {
  if (typeof id !== 'string' || !id) throw new ToolInputError(`items[${idx}].product_id is required (get it from search_products)`)
  const p = products.find((x) => x.id === id)
  if (!p) throw new ToolInputError(`items[${idx}].product_id "${id}" is not an active product. Use search_products to get the right id.`)
  return p
}

// ---------------------------------------------------------------------------
// propose_new_products
// ---------------------------------------------------------------------------

const proposeNewProducts: AITool = {
  name: 'propose_new_products',
  access: 'write',
  roles: MANAGERS,
  description:
    'Propose adding one or more NEW products to the catalog. Shows the user a review card to Confirm; nothing is saved until they do. ' +
    'Before calling, you must have from the user (ask for what is missing, a few questions at a time): name, selling price, ' +
    'category (one of list_categories), unit, and ideally cost price, barcode and opening stock. Never invent prices or barcodes. ' +
    'You may suggest a category and unit from the name, but the user must agree. First check search_products so you do not add an existing item; ' +
    'if it exists, offer propose_stock_in instead.',
  input_schema: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        description: `1-${MAX_ITEMS} new products.`,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Product name, including size/brand, e.g. "Anchor Milk Powder 400g".' },
            selling_price: { type: 'number', description: 'Selling price per unit in Rs.' },
            cost_price: nullable('number', 'Buying (cost) price per unit in Rs. Null only if the user does not know it.'),
            category: { type: 'string', description: 'Exact category name from list_categories.' },
            unit: { type: 'string', enum: UNIT_VALUES, description: 'Selling unit.' },
            barcode: nullable('string', 'Barcode printed on the item, if the user gave one. Null = auto item code.'),
            opening_stock: nullable('number', 'Quantity in stock now. Null = 0.'),
            min_stock: nullable('number', 'Low-stock alert level. Null = 5.'),
            track_inventory: nullable('boolean', 'Track stock for this item. Null = true.')
          },
          required: ['name', 'selling_price', 'category', 'unit'],
          additionalProperties: false
        }
      }
    },
    required: ['items'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const { sessionId } = requireSession(ctx)
    const raw = itemsArray(input)
    const [products, categories] = await Promise.all([productRepo.getByShopId(ctx.shopId), categoryRepo.getByShopId(ctx.shopId)])
    const warnings: string[] = []
    const drafts: NewProductDraft[] = []
    const problems: string[] = []

    raw.forEach((r, idx) => {
      const name = str(r.name, `items[${idx}].name`)
      const price = num(r.selling_price, `selling price of "${name}"`)
      const costPrice = optNum(r.cost_price, `cost price of "${name}"`)
      const catName = str(r.category, `category of "${name}"`)
      const cat =
        categories.find((c) => normalize(c.name) === normalize(catName)) ||
        categories.find((c) => normalize(c.name).includes(normalize(catName)))
      if (!cat) {
        problems.push(`Category "${catName}" does not exist. Available: ${categories.map((c) => c.name).join(', ')}.`)
        return
      }
      const unit = str(r.unit, `unit of "${name}"`).toLowerCase()
      if (!UNIT_VALUES.includes(unit)) {
        problems.push(`Unit "${unit}" for "${name}" is not valid. Use one of: ${UNIT_VALUES.join(', ')}.`)
        return
      }
      const barcode = optStr(r.barcode)
      const openingStock = optNum(r.opening_stock, `opening stock of "${name}"`, { allowZero: true }) ?? 0
      if (openingStock < 0) throw new ToolInputError(`opening stock of "${name}" cannot be negative`)
      const minStock = optNum(r.min_stock, `min stock of "${name}"`, { allowZero: true }) ?? 5
      const trackInventory = r.track_inventory === false ? false : true

      const draft: NewProductDraft = { name, price, costPrice, categoryId: cat.id, categoryName: cat.name, unit, barcode, openingStock, minStock, trackInventory }

      const conflict = findNewProductConflicts(draft, products)
      if (conflict) {
        problems.push(`${conflict} Do not add it again; offer to add stock to the existing item instead.`)
        return
      }
      const dupInBatch = drafts.find((d) => normalize(d.name) === normalize(name) || (barcode && d.barcode === barcode))
      if (dupInBatch) {
        problems.push(`"${name}" appears twice in this list.`)
        return
      }

      // Soft warnings
      const words = normalize(name).split(' ').filter((w) => w.length > 2)
      const similar = products
        .filter((p) => words.length > 1 && words.every((w) => normalize(p.name || '').includes(w)))
        .slice(0, 3)
      if (similar.length) warnings.push(`"${name}" looks similar to existing: ${similar.map((p) => p.name).join(', ')}.`)
      if (costPrice === null) warnings.push(`No cost price for "${name}": profit cannot be calculated.`)
      else if (costPrice >= price) warnings.push(`"${name}": cost ${money(costPrice)} is not below selling price ${money(price)} (no profit).`)

      drafts.push(draft)
    })

    if (problems.length) throw new ToolInputError(`Cannot propose yet. Fix with the user:\n- ${problems.join('\n- ')}`)
    return finishProposal(ctx, aiActions.propose(sessionId, ctx, { kind: 'create_products', data: drafts }, warnings))
  }
}

// ---------------------------------------------------------------------------
// propose_stock_in
// ---------------------------------------------------------------------------

const proposeStockIn: AITool = {
  name: 'propose_stock_in',
  access: 'write',
  roles: MANAGERS,
  description:
    'Propose receiving stock (GRN / stock IN) for EXISTING products. Shows a review card to Confirm; nothing is saved until they do. ' +
    'Get product ids with search_products (if several match, ask which). Ask for quantity; confirm the cost price for this delivery ' +
    '(null = keep the current cost); ask about supplier, invoice number and payment (cash / credit / bank) if the user has not said. ' +
    'Credit purchases need a supplier from get_supplier_balances. One call can hold many items from the same delivery.',
  input_schema: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        description: `1-${MAX_ITEMS} lines.`,
        items: {
          type: 'object',
          properties: {
            product_id: { type: 'string', description: 'Product id from search_products.' },
            quantity: { type: 'number', description: 'Quantity received, in the product unit.' },
            cost_price: nullable('number', 'Cost per unit for this delivery in Rs. Null = current cost price.'),
            selling_price: nullable('number', 'Selling price for this new stock in Rs. Null = current selling price.')
          },
          required: ['product_id', 'quantity'],
          additionalProperties: false
        }
      },
      supplier_name: nullable('string', 'Supplier name (must exist). Null = direct purchase.'),
      invoice_no: nullable('string', 'Supplier invoice / bill number. Null = auto GRN number.'),
      payment_method: { type: ['string', 'null'], enum: ['CASH', 'CREDIT', 'BANK', null], description: 'Null = CASH.' },
      record_expense: nullable('boolean', 'Record the cost as a shop expense. Null = yes for cash/bank, no for credit.')
    },
    required: ['items'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const { sessionId } = requireSession(ctx)
    const raw = itemsArray(input)
    const products = await productRepo.getByShopId(ctx.shopId)
    const warnings: string[] = []

    const pm = input.payment_method ?? 'CASH'
    if (pm !== 'CASH' && pm !== 'CREDIT' && pm !== 'BANK') throw new ToolInputError('payment_method must be CASH, CREDIT or BANK')
    const paymentMethod = pm as StockInDraft['paymentMethod']

    let supplier: StockInDraft['supplier'] = null
    const supName = optStr(input.supplier_name)
    if (supName) {
      const all = await suppliersRepo.getAll()
      const hit =
        all.find((s: any) => normalize(s.name) === normalize(supName)) ||
        all.filter((s: any) => normalize(s.name).includes(normalize(supName)))
      if (Array.isArray(hit)) {
        if (hit.length !== 1) {
          throw new ToolInputError(
            hit.length === 0
              ? `Supplier "${supName}" not found. Existing suppliers: ${all.map((s: any) => s.name).join(', ') || 'none'}. Ask the user to pick one or add the supplier on the Suppliers screen first.`
              : `"${supName}" matches several suppliers: ${hit.map((s: any) => s.name).join(', ')}. Ask which one.`
          )
        }
        supplier = { id: hit[0].id, name: hit[0].name }
      } else {
        supplier = { id: hit.id, name: hit.name }
      }
    }
    if (paymentMethod === 'CREDIT' && !supplier) throw new ToolInputError('A credit purchase needs a supplier. Ask the user which supplier.')

    const recordExpense = typeof input.record_expense === 'boolean' ? input.record_expense : paymentMethod !== 'CREDIT'
    if (recordExpense && paymentMethod === 'CREDIT') warnings.push('Credit purchase will also be recorded as an expense now; usually it is recorded when paid.')

    const seen = new Set<string>()
    const items: StockInDraft['items'] = raw.map((r, idx) => {
      const p = productById(products, r.product_id, idx)
      if (seen.has(p.id)) throw new ToolInputError(`"${p.name}" is listed twice; combine the quantities.`)
      seen.add(p.id)
      const quantity = num(r.quantity, `quantity of "${p.name}"`)
      const currentCost = Number(p.cost_price) || 0
      const currentPrice = Number(p.price) || 0
      const costPerUnit = optNum(r.cost_price, `cost price of "${p.name}"`, { allowZero: true }) ?? round2(currentCost)
      const sellingPrice = optNum(r.selling_price, `selling price of "${p.name}"`) ?? round2(currentPrice)

      if (!costPerUnit) warnings.push(`"${p.name}" has no cost price: stock value and profit will be wrong. Ask for the cost.`)
      if (currentCost && costPerUnit && Math.abs(costPerUnit - currentCost) / currentCost > 0.15) {
        warnings.push(`"${p.name}" cost changes ${money(currentCost)} → ${money(costPerUnit)} (${costPerUnit > currentCost ? '+' : ''}${round2(((costPerUnit - currentCost) / currentCost) * 100)}%).`)
      }
      if (costPerUnit && sellingPrice <= costPerUnit) warnings.push(`"${p.name}": selling price ${money(sellingPrice)} is not above cost ${money(costPerUnit)}.`)
      if (sellingPrice !== round2(currentPrice)) {
        warnings.push(
          Number(p.current_stock) > 0
            ? `"${p.name}": new stock sells at ${money(sellingPrice)}; existing ${round2(p.current_stock)} keep ${money(currentPrice)} until sold (FIFO).`
            : `"${p.name}" selling price changes ${money(currentPrice)} → ${money(sellingPrice)}.`
        )
      }
      if (!p.track_inventory) warnings.push(`"${p.name}" was not stock-tracked; tracking will be turned on.`)

      return { productId: p.id, productName: p.name, unit: p.unit || 'pcs', quantity, costPerUnit, sellingPrice, stockBefore: Number(p.current_stock) || 0 }
    })

    const draft: StockInDraft = { supplier, invoiceNo: optStr(input.invoice_no), paymentMethod, recordExpense, items }
    return finishProposal(ctx, aiActions.propose(sessionId, ctx, { kind: 'stock_in', data: draft }, warnings))
  }
}

// ---------------------------------------------------------------------------
// propose_stock_adjustment
// ---------------------------------------------------------------------------

const proposeStockAdjustment: AITool = {
  name: 'propose_stock_adjustment',
  access: 'write',
  roles: MANAGERS,
  description:
    'Propose correcting stock for EXISTING products: OUT (remove), DAMAGE (damaged / expired / wasted), RETURN (customer returned, adds back), ' +
    'or SET_COUNT (set stock to a physically counted number). Shows a review card to Confirm. Always ask the user for the reason. ' +
    'Do not use this for new deliveries from suppliers: use propose_stock_in.',
  input_schema: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        description: `1-${MAX_ITEMS} lines.`,
        items: {
          type: 'object',
          properties: {
            product_id: { type: 'string', description: 'Product id from search_products.' },
            type: { type: 'string', enum: ['OUT', 'DAMAGE', 'RETURN', 'SET_COUNT'] },
            quantity: { type: 'number', description: 'For OUT / DAMAGE / RETURN: how many. For SET_COUNT: the new total stock.' },
            reason: { type: 'string', description: 'Why, in the user\'s words.' }
          },
          required: ['product_id', 'type', 'quantity', 'reason'],
          additionalProperties: false
        }
      }
    },
    required: ['items'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const { sessionId } = requireSession(ctx)
    const raw = itemsArray(input)
    const products = await productRepo.getByShopId(ctx.shopId)
    const warnings: string[] = []
    const seen = new Set<string>()

    const items: StockAdjustDraft['items'] = raw.map((r, idx) => {
      const p = productById(products, r.product_id, idx)
      if (seen.has(p.id)) throw new ToolInputError(`"${p.name}" is listed twice.`)
      seen.add(p.id)
      const mode = r.type as AdjustMode
      if (!['OUT', 'DAMAGE', 'RETURN', 'SET_COUNT'].includes(mode)) throw new ToolInputError(`type for "${p.name}" must be OUT, DAMAGE, RETURN or SET_COUNT`)
      const quantity = num(r.quantity, `quantity of "${p.name}"`, { allowZero: mode === 'SET_COUNT' })
      if (quantity < 0) throw new ToolInputError(`quantity of "${p.name}" cannot be negative`)
      const reason = str(r.reason, `reason for "${p.name}"`)
      const before = Number(p.current_stock) || 0

      let after = before
      if (mode === 'OUT' || mode === 'DAMAGE') {
        if (quantity > before + 1e-9) throw new ToolInputError(`"${p.name}" has only ${round2(before)} in stock; cannot remove ${quantity}. Ask the user to check.`)
        after = before - quantity
      } else if (mode === 'RETURN') {
        after = before + quantity
      } else {
        after = quantity
        const diff = round2(quantity - before)
        warnings.push(`"${p.name}": stock ${round2(before)} → ${quantity} (${diff >= 0 ? '+' : ''}${diff}).`)
      }
      if (mode === 'DAMAGE' && Number(p.cost_price)) {
        warnings.push(`"${p.name}": damage loss about ${money(quantity * Number(p.cost_price))} at cost.`)
      }
      return { productId: p.id, productName: p.name, unit: p.unit || 'pcs', mode, quantity, reason, stockBefore: before, stockAfter: round2(after) }
    })

    return finishProposal(ctx, aiActions.propose(sessionId, ctx, { kind: 'stock_adjust', data: { items } }, warnings))
  }
}

// ---------------------------------------------------------------------------
// propose_product_update
// ---------------------------------------------------------------------------

const proposeProductUpdate: AITool = {
  name: 'propose_product_update',
  access: 'write',
  roles: MANAGERS,
  description:
    'Propose changing details of EXISTING products: selling price, cost price, name, category, unit, barcode or low-stock alert level. ' +
    'Shows a review card with old and new values to Confirm. Get product ids with search_products and confirm the exact new values with the user. ' +
    'Only include fields that change (others null). For a price rise on many items, list each item with its own new price.',
  input_schema: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        description: `1-${MAX_ITEMS} products.`,
        items: {
          type: 'object',
          properties: {
            product_id: { type: 'string', description: 'Product id from search_products.' },
            selling_price: nullable('number', 'New selling price in Rs. Null = no change.'),
            cost_price: nullable('number', 'New cost price in Rs. Null = no change.'),
            name: nullable('string', 'New name. Null = no change.'),
            category: nullable('string', 'New category name from list_categories. Null = no change.'),
            unit: { type: ['string', 'null'], enum: [...UNIT_VALUES, null], description: 'New unit. Null = no change.' },
            barcode: nullable('string', 'New barcode. Null = no change.'),
            min_stock: nullable('number', 'New low-stock alert level. Null = no change.')
          },
          required: ['product_id'],
          additionalProperties: false
        }
      }
    },
    required: ['items'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const { sessionId } = requireSession(ctx)
    const raw = itemsArray(input)
    const [products, categories] = await Promise.all([productRepo.getByShopId(ctx.shopId), categoryRepo.getByShopId(ctx.shopId)])
    const db = await getDatabase()
    const catName = (id: string | null) => (id ? categories.find((c) => c.id === id)?.name || null : null)
    const warnings: string[] = []
    const seen = new Set<string>()

    const drafts: ProductUpdateDraft[] = raw.map((r, idx) => {
      const p = productById(products, r.product_id, idx)
      if (seen.has(p.id)) throw new ToolInputError(`"${p.name}" is listed twice.`)
      seen.add(p.id)
      const inv = db.queryOne<{ min_quantity: number }>('SELECT min_quantity FROM inventory WHERE product_id = ?', [p.id])
      const before = productFieldsOf(p, inv?.min_quantity != null ? Number(inv.min_quantity) : 5)
      const changes: Partial<ProductFields> = {}

      const price = optNum(r.selling_price, `selling price of "${p.name}"`)
      if (price !== null && price !== before.price) changes.price = price
      const cost = optNum(r.cost_price, `cost price of "${p.name}"`, { allowZero: true })
      if (cost !== null && cost !== before.costPrice) changes.costPrice = cost
      const name = optStr(r.name)
      if (name && name !== before.name) {
        const clash = products.find((x) => x.id !== p.id && normalize(x.name || '') === normalize(name))
        if (clash) throw new ToolInputError(`Another product is already called "${clash.name}".`)
        changes.name = name
      }
      const cat = optStr(r.category)
      if (cat) {
        const c = categories.find((x) => normalize(x.name) === normalize(cat)) || categories.find((x) => normalize(x.name).includes(normalize(cat)))
        if (!c) throw new ToolInputError(`Category "${cat}" does not exist. Available: ${categories.map((x) => x.name).join(', ')}.`)
        if (c.id !== before.categoryId) changes.categoryId = c.id
      }
      const unit = optStr(r.unit)
      if (unit) {
        if (!UNIT_VALUES.includes(unit.toLowerCase())) throw new ToolInputError(`Unit "${unit}" is not valid. Use one of: ${UNIT_VALUES.join(', ')}.`)
        if (unit.toLowerCase() !== before.unit) changes.unit = unit.toLowerCase()
      }
      const barcode = optStr(r.barcode)
      if (barcode && barcode !== before.barcode) {
        const clash = products.find((x) => x.id !== p.id && ((x.barcode || '').toLowerCase() === barcode.toLowerCase() || (x.item_code || '').toLowerCase() === barcode.toLowerCase()))
        if (clash) throw new ToolInputError(`Barcode ${barcode} already belongs to "${clash.name}".`)
        changes.barcode = barcode
      }
      const minStock = optNum(r.min_stock, `min stock of "${p.name}"`, { allowZero: true })
      if (minStock !== null && minStock !== before.minStock) changes.minStock = minStock

      if (Object.keys(changes).length === 0) throw new ToolInputError(`Nothing changes for "${p.name}" (values are already the same).`)

      const newPrice = changes.price ?? before.price
      const newCost = changes.costPrice !== undefined ? changes.costPrice : before.costPrice
      if (newCost && newPrice <= newCost) warnings.push(`"${p.name}": selling price ${money(newPrice)} is not above cost ${money(newCost)}.`)
      if (changes.price !== undefined && before.price && Math.abs(changes.price - before.price) / before.price > 0.3) {
        warnings.push(`"${p.name}" price changes by ${round2(((changes.price - before.price) / before.price) * 100)}%. Check it is right.`)
      }
      const batchPrices = new Set((p.stock_batches || []).filter((b) => Number(b.remaining_qty) > 0).map((b) => round2(b.selling_price)))
      if ((changes.price !== undefined || changes.costPrice !== undefined) && batchPrices.size > 1) {
        warnings.push(`"${p.name}" has stock batches at different prices (${[...batchPrices].map(money).join(', ')}); the change follows the same rules as editing on the Products screen.`)
      }

      return { productId: p.id, productName: p.name, categoryNames: { before: catName(before.categoryId), after: catName(changes.categoryId ?? before.categoryId) }, before, changes }
    })

    return finishProposal(ctx, aiActions.propose(sessionId, ctx, { kind: 'update_products', data: drafts }, warnings))
  }
}

// ---------------------------------------------------------------------------
// propose_expense
// ---------------------------------------------------------------------------

const EXPENSE_CATEGORIES = ['Stock Purchase', 'Ingredients', 'Utilities', 'Packaging', 'Staff Meals', 'Transport', 'Maintenance', 'Daily Labour', 'Shop Rent', 'Other']

const proposeExpense: AITool = {
  name: 'propose_expense',
  access: 'write',
  roles: MANAGERS,
  description:
    'Propose recording ONE shop expense (electricity bill, transport, labour, rent, packaging, ...). Shows a review card to Confirm. ' +
    'Ask for the amount and what it was for if not given. Do not use for stock bought from suppliers: propose_stock_in records that.',
  input_schema: {
    type: 'object',
    properties: {
      category: { type: 'string', enum: EXPENSE_CATEGORIES },
      description: { type: 'string', description: 'What the money was spent on.' },
      amount: { type: 'number', description: 'Amount in Rs.' },
      date: nullable('string', 'Date of the expense, YYYY-MM-DD. Null = today.'),
      payment_method: { type: ['string', 'null'], enum: ['CASH', 'BANK', 'CARD', null], description: 'Null = CASH.' },
      supplier_name: nullable('string', 'Supplier / payee if it is an existing supplier.')
    },
    required: ['category', 'description', 'amount'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const { sessionId } = requireSession(ctx)
    const category = str(input.category, 'category')
    if (!EXPENSE_CATEGORIES.includes(category)) throw new ToolInputError(`category must be one of: ${EXPENSE_CATEGORIES.join(', ')}`)
    const description = str(input.description, 'description')
    const amount = num(input.amount, 'amount')
    const dateRaw = optStr(input.date)
    let date = dayjs().format('YYYY-MM-DD')
    if (dateRaw) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateRaw) || dayjs(dateRaw).format('YYYY-MM-DD') !== dateRaw) throw new ToolInputError(`date must be a real date in YYYY-MM-DD format (got ${dateRaw})`)
      date = dateRaw
    }
    const pm = input.payment_method ?? 'CASH'
    if (pm !== 'CASH' && pm !== 'BANK' && pm !== 'CARD') throw new ToolInputError('payment_method must be CASH, BANK or CARD')

    let supplier: ExpenseDraft['supplier'] = null
    const supName = optStr(input.supplier_name)
    if (supName) {
      const all = await suppliersRepo.getAll()
      const hits = all.filter((s: any) => normalize(s.name) === normalize(supName))
      const loose = hits.length ? hits : all.filter((s: any) => normalize(s.name).includes(normalize(supName)))
      if (loose.length !== 1) throw new ToolInputError(loose.length ? `"${supName}" matches several suppliers: ${loose.map((s: any) => s.name).join(', ')}.` : `Supplier "${supName}" not found. Leave supplier empty or pick an existing one.`)
      supplier = { id: loose[0].id, name: loose[0].name }
    }

    const warnings: string[] = []
    if (date > dayjs().format('YYYY-MM-DD')) warnings.push(`Date ${date} is in the future.`)
    if (dayjs().diff(dayjs(date), 'day') > 31) warnings.push(`Date ${date} is more than a month ago.`)
    if (amount >= 100000) warnings.push(`Large amount: ${money(amount)}. Check it is right.`)
    if (category === 'Stock Purchase') warnings.push('Stock purchases are normally recorded with stock in (GRN), which also adds the stock.')

    const draft: ExpenseDraft = { category, description, amount, date, paymentMethod: pm as ExpenseDraft['paymentMethod'], supplier }
    return finishProposal(ctx, aiActions.propose(sessionId, ctx, { kind: 'record_expense', data: draft }, warnings))
  }
}

export const writeTools: AITool[] = [proposeNewProducts, proposeStockIn, proposeStockAdjustment, proposeProductUpdate, proposeExpense]
