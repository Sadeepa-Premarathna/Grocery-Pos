import dayjs from 'dayjs'
import { v4 as uuidv4 } from 'uuid'
import { getDatabase } from '../../db/database'
import { productRepo, type DBProduct } from '../../db/repositories/productRepo'
import { inventoryRepo } from '../../db/repositories/inventoryRepo'
import { expenseRepo } from '../../db/repositories/expenseRepo'
import { syncProductPriceFromActiveBatch } from '../../db/repositories/stockBatchHelper'
import { generateCategoryItemCode } from '../../../src/lib/skuGenerator'
import { getAutoMatchedProductImage } from '../../../src/lib/imageHelper'
import { type AIToolContext, MANAGERS, normalize, round2 } from './aiToolHelpers'

/**
 * Pending AI actions (Phase 3).
 *
 * A write tool never changes data. It validates the request and stores a
 * pending action, which the chat shows as a review card. Only when the user
 * presses Confirm does `confirm()` run: it re-checks everything against the
 * current database, applies the change through the normal repositories, and
 * writes an audit row to ai_action_log.
 */

export type AIActionKind = 'create_products' | 'stock_in' | 'stock_adjust' | 'update_products' | 'record_expense'
export type AIActionStatus = 'pending' | 'applied' | 'cancelled' | 'failed' | 'superseded' | 'expired' | 'undone'

/** What the renderer shows. Generic so one card component renders every kind. */
export interface AIActionPreview {
  id: string
  kind: AIActionKind
  status: AIActionStatus
  title: string
  columns: string[]
  rows: string[][]
  summary: { label: string; value: string }[]
  warnings: string[]
  resultMessage?: string
  /** True once applied, if it can still be undone from the card / history. */
  undoable?: boolean
  createdAt: string
}

export interface NewProductDraft {
  name: string
  price: number
  costPrice: number | null
  categoryId: string
  categoryName: string
  unit: string
  barcode: string | null
  openingStock: number
  minStock: number
  trackInventory: boolean
}

export interface StockInDraft {
  supplier: { id: string; name: string } | null
  invoiceNo: string | null
  paymentMethod: 'CASH' | 'CREDIT' | 'BANK'
  recordExpense: boolean
  items: {
    productId: string
    productName: string
    unit: string
    quantity: number
    costPerUnit: number
    sellingPrice: number
    stockBefore: number
  }[]
}

export type AdjustMode = 'OUT' | 'DAMAGE' | 'RETURN' | 'SET_COUNT'

export interface StockAdjustDraft {
  items: {
    productId: string
    productName: string
    unit: string
    mode: AdjustMode
    quantity: number
    reason: string
    stockBefore: number
    stockAfter: number
  }[]
}

/** Editable product fields. null = leave unchanged. */
export interface ProductFields {
  name: string
  price: number
  costPrice: number | null
  categoryId: string | null
  unit: string
  barcode: string | null
  minStock: number
}

export interface ProductUpdateDraft {
  productId: string
  productName: string
  categoryNames: { before: string | null; after: string | null }
  before: ProductFields
  /** Only the fields that change. */
  changes: Partial<ProductFields>
}

export interface ExpenseDraft {
  category: string
  description: string
  amount: number
  date: string
  paymentMethod: 'CASH' | 'BANK' | 'CARD'
  supplier: { id: string; name: string } | null
}

type Payload =
  | { kind: 'create_products'; data: NewProductDraft[] }
  | { kind: 'stock_in'; data: StockInDraft }
  | { kind: 'stock_adjust'; data: StockAdjustDraft }
  | { kind: 'update_products'; data: ProductUpdateDraft[] }
  | { kind: 'record_expense'; data: ExpenseDraft }

interface PendingAction {
  id: string
  sessionId: string
  ctx: AIToolContext
  payload: Payload
  preview: AIActionPreview
  createdAt: number
}

const PENDING_TTL_MS = 30 * 60 * 1000
const actions = new Map<string, PendingAction>()
/** Notes for the model about actions resolved since its last turn, per session. */
const notes = new Map<string, string[]>()

const money = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : `Rs ${Number(n).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const qty = (n: number) => String(round2(n))

export class ActionValidationError extends Error {}

// ---------------------------------------------------------------------------
// Previews
// ---------------------------------------------------------------------------

function previewCreateProducts(items: NewProductDraft[], warnings: string[]): Omit<AIActionPreview, 'id' | 'status' | 'createdAt'> {
  return {
    kind: 'create_products',
    title: items.length === 1 ? 'Add new item' : `Add ${items.length} new items`,
    columns: ['Item', 'Category', 'Unit', 'Price', 'Cost', 'Profit', 'Opening stock'],
    rows: items.map((i) => [
      i.name + (i.barcode ? `\n${i.barcode}` : ''),
      i.categoryName,
      i.unit,
      money(i.price),
      money(i.costPrice),
      i.costPrice ? `${money(i.price - i.costPrice)} (${round2(((i.price - i.costPrice) / i.price) * 100)}%)` : '—',
      i.trackInventory ? `${qty(i.openingStock)} (alert ≤ ${qty(i.minStock)})` : 'Not tracked'
    ]),
    summary: [
      { label: 'Item code', value: 'Auto-generated on save (barcode used if given)' },
      ...(items.some((i) => i.openingStock > 0)
        ? [{ label: 'Opening stock value', value: money(items.reduce((t, i) => t + i.openingStock * (i.costPrice || 0), 0)) }]
        : [])
    ],
    warnings
  }
}

function previewStockIn(d: StockInDraft, warnings: string[]): Omit<AIActionPreview, 'id' | 'status' | 'createdAt'> {
  const total = d.items.reduce((t, i) => t + i.quantity * i.costPerUnit, 0)
  return {
    kind: 'stock_in',
    title: d.items.length === 1 ? 'Stock in (GRN)' : `Stock in: ${d.items.length} items (GRN)`,
    columns: ['Item', 'Qty in', 'Stock', 'Cost', 'Selling', 'Line total'],
    rows: d.items.map((i) => [
      i.productName,
      `+${qty(i.quantity)} ${i.unit}`,
      `${qty(i.stockBefore)} → ${qty(i.stockBefore + i.quantity)}`,
      money(i.costPerUnit),
      money(i.sellingPrice),
      money(i.quantity * i.costPerUnit)
    ]),
    summary: [
      { label: 'Total cost', value: money(total) },
      { label: 'Supplier', value: d.supplier?.name || 'Direct purchase' },
      { label: 'Invoice', value: d.invoiceNo || 'Auto (GRN-date-time)' },
      { label: 'Payment', value: { CASH: 'Cash (paid)', CREDIT: 'Credit (pay later)', BANK: 'Bank / cheque' }[d.paymentMethod] },
      { label: 'Record as expense', value: d.recordExpense ? 'Yes' : 'No' }
    ],
    warnings
  }
}

const MODE_LABEL: Record<AdjustMode, string> = { OUT: 'Stock out', DAMAGE: 'Damaged / expired', RETURN: 'Customer return', SET_COUNT: 'Set to counted qty' }

function previewStockAdjust(d: StockAdjustDraft, warnings: string[]): Omit<AIActionPreview, 'id' | 'status' | 'createdAt'> {
  return {
    kind: 'stock_adjust',
    title: d.items.length === 1 ? 'Stock adjustment' : `Stock adjustment: ${d.items.length} items`,
    columns: ['Item', 'Type', 'Qty', 'Stock', 'Reason'],
    rows: d.items.map((i) => [
      i.productName,
      MODE_LABEL[i.mode],
      i.mode === 'SET_COUNT' ? `= ${qty(i.quantity)}` : `${i.mode === 'RETURN' ? '+' : '−'}${qty(i.quantity)} ${i.unit}`,
      `${qty(i.stockBefore)} → ${qty(i.stockAfter)}`,
      i.reason
    ]),
    summary: [],
    warnings
  }
}

const FIELD_LABEL: Record<keyof ProductFields, string> = {
  name: 'Name', price: 'Selling price', costPrice: 'Cost price', categoryId: 'Category', unit: 'Unit', barcode: 'Barcode', minStock: 'Low-stock alert'
}

function fieldText(d: ProductUpdateDraft, key: keyof ProductFields, which: 'before' | 'after'): string {
  const v = which === 'before' ? d.before[key] : (d.changes[key] as any)
  if (key === 'price' || key === 'costPrice') return money(v as number | null)
  if (key === 'categoryId') return (which === 'before' ? d.categoryNames.before : d.categoryNames.after) || '—'
  return v === null || v === undefined || v === '' ? '—' : String(v)
}

function previewUpdateProducts(items: ProductUpdateDraft[], warnings: string[]): Omit<AIActionPreview, 'id' | 'status' | 'createdAt'> {
  const rows: string[][] = []
  for (const d of items) {
    for (const key of Object.keys(d.changes) as (keyof ProductFields)[]) {
      rows.push([d.productName, FIELD_LABEL[key], fieldText(d, key, 'before'), fieldText(d, key, 'after')])
    }
  }
  return {
    kind: 'update_products',
    title: items.length === 1 ? `Update ${items[0].productName}` : `Update ${items.length} items`,
    columns: ['Item', 'Field', 'Now', 'New'],
    rows,
    summary: [],
    warnings
  }
}

function previewExpense(d: ExpenseDraft, warnings: string[]): Omit<AIActionPreview, 'id' | 'status' | 'createdAt'> {
  return {
    kind: 'record_expense',
    title: 'Record expense',
    columns: ['Date', 'Category', 'Description', 'Amount'],
    rows: [[d.date, d.category, d.description, money(d.amount)]],
    summary: [
      { label: 'Payment', value: { CASH: 'Cash', BANK: 'Bank / cheque', CARD: 'Card' }[d.paymentMethod] },
      ...(d.supplier ? [{ label: 'Supplier', value: d.supplier.name }] : [])
    ],
    warnings
  }
}

// ---------------------------------------------------------------------------
// Shared validation (used at proposal time AND again at confirm time)
// ---------------------------------------------------------------------------

/** Products that would collide with a new item, by barcode/item code or same name. */
export function findNewProductConflicts(draft: NewProductDraft, existing: DBProduct[]): string | null {
  const name = normalize(draft.name)
  if (draft.barcode) {
    const code = draft.barcode.toLowerCase()
    const hit = existing.find((p) => (p.barcode || '').toLowerCase() === code || (p.item_code || '').toLowerCase() === code)
    // productRepo.upsert would silently UPDATE that product, so this must be blocked.
    if (hit) return `Barcode/code ${draft.barcode} already belongs to "${hit.name}" (stock ${round2(hit.current_stock)}).`
  }
  const same = existing.find((p) => normalize(p.name || '') === name)
  if (same) return `"${same.name}" already exists (stock ${round2(same.current_stock)}, price ${money(Number(same.price))}).`
  return null
}

function getStock(products: DBProduct[], id: string) {
  const p = products.find((x) => x.id === id)
  return p ? Number(p.current_stock) || 0 : null
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export const aiActions = {
  /** Store a proposal. Returns it plus any older proposals it replaced (for UI updates). */
  propose(sessionId: string, ctx: AIToolContext, payload: Payload, warnings: string[]): { preview: AIActionPreview; superseded: AIActionPreview[] } {
    // Only one open proposal per session: a new one replaces older ones (corrections via chat).
    const superseded: AIActionPreview[] = []
    for (const a of actions.values()) {
      if (a.sessionId === sessionId && a.preview.status === 'pending') {
        a.preview = { ...a.preview, status: 'superseded', resultMessage: 'Replaced by a newer proposal.' }
        superseded.push(a.preview)
      }
    }

    const base =
      payload.kind === 'create_products'
        ? previewCreateProducts(payload.data, warnings)
        : payload.kind === 'stock_in'
        ? previewStockIn(payload.data, warnings)
        : payload.kind === 'stock_adjust'
        ? previewStockAdjust(payload.data, warnings)
        : payload.kind === 'update_products'
        ? previewUpdateProducts(payload.data, warnings)
        : previewExpense(payload.data, warnings)

    const id = `act-${uuidv4()}`
    const preview: AIActionPreview = { ...base, id, status: 'pending', createdAt: new Date().toISOString() }
    actions.set(id, { id, sessionId, ctx, payload, preview, createdAt: Date.now() })
    return { preview, superseded }
  },

  get(actionId: string) {
    return actions.get(actionId)
  },

  drainNotes(sessionId: string): string[] {
    const n = notes.get(sessionId) || []
    notes.delete(sessionId)
    return n
  },

  forgetSession(sessionId: string) {
    for (const [id, a] of actions) if (a.sessionId === sessionId) actions.delete(id)
    notes.delete(sessionId)
  },

  cancel(actionId: string, userId?: string): AIActionPreview {
    const a = actions.get(actionId)
    if (!a) throw new ActionValidationError('This proposal no longer exists. Ask Nexi again.')
    if (a.preview.status !== 'pending') return a.preview
    if (a.ctx.userId && userId && a.ctx.userId !== userId) throw new ActionValidationError('Only the user who asked for this change can cancel it.')
    a.preview = { ...a.preview, status: 'cancelled', resultMessage: 'Cancelled. Nothing was changed.' }
    addNote(a.sessionId, `Action ${a.id} (${a.preview.title}) was CANCELLED by the user. Nothing was changed.`)
    void writeLog(a, 'cancelled', null, null)
    return a.preview
  },

  async confirm(actionId: string, userId?: string): Promise<AIActionPreview> {
    const a = actions.get(actionId)
    if (!a) throw new ActionValidationError('This proposal no longer exists. Ask Nexi again.')
    if (a.preview.status !== 'pending') return a.preview // already handled: never apply twice
    if (a.ctx.userId && userId && a.ctx.userId !== userId) throw new ActionValidationError('Only the user who asked for this change can confirm it.')
    if (!MANAGERS.includes(a.ctx.role)) throw new ActionValidationError('Your role cannot make this change.')

    if (Date.now() - a.createdAt > PENDING_TTL_MS) {
      a.preview = { ...a.preview, status: 'expired', resultMessage: 'Expired (older than 30 minutes). Ask Nexi again so the figures are fresh.' }
      addNote(a.sessionId, `Action ${a.id} EXPIRED before confirmation. Nothing was changed.`)
      return a.preview
    }

    // Lock immediately so a double click cannot apply twice.
    a.preview = { ...a.preview, status: 'applied', resultMessage: 'Saving…' }
    try {
      const result = await execute(a)
      a.preview = { ...a.preview, status: 'applied', resultMessage: result.message, undoable: !!result.undo }
      addNote(a.sessionId, `Action ${a.id} (${a.preview.title}) was CONFIRMED and APPLIED. ${result.note}`)
      void writeLog(a, 'applied', result, null)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error('[AI Actions] Apply failed:', err)
      a.preview = { ...a.preview, status: 'failed', resultMessage: `Not saved: ${msg}` }
      addNote(a.sessionId, `Action ${a.id} FAILED when applied: ${msg}`)
      void writeLog(a, 'failed', null, msg)
    }
    return a.preview
  }
}

function addNote(sessionId: string, note: string) {
  const list = notes.get(sessionId) || []
  list.push(note)
  notes.set(sessionId, list)
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

/** Everything needed to reverse an applied action later (stored in ai_action_log.undo_data). */
type UndoData =
  | { kind: 'create_products'; productIds: { id: string; name: string }[] }
  | { kind: 'stock_in'; invoice: string; expenseId: string | null; items: { productId: string; productName: string; quantity: number; movementId: string; batchId: string | null; stockAfter: number; priceBefore?: number; costBefore?: number }[] }
  | { kind: 'stock_adjust'; items: { productId: string; productName: string; movementId: string; stockBefore: number; stockAfter: number }[] }
  | { kind: 'update_products'; items: { productId: string; productName: string; before: Partial<ProductFields>; after: Partial<ProductFields> }[] }
  | { kind: 'record_expense'; expenseId: string; description: string }

interface ExecResult { message: string; note: string; details: unknown; undo: UndoData | null }

async function currentStock(productId: string): Promise<number> {
  const db = await getDatabase()
  const r = db.queryOne<{ quantity: number }>('SELECT quantity FROM inventory WHERE product_id = ?', [productId])
  return Number(r?.quantity) || 0
}

/** Full product row + its low-stock level, for edits that must keep every other field as it is. */
async function loadProductRow(productId: string) {
  const db = await getDatabase()
  const row = db.queryOne<any>('SELECT * FROM products WHERE id = ? AND (is_active = 1 OR is_active IS NULL)', [productId])
  if (!row) return null
  const inv = db.queryOne<{ min_quantity: number }>('SELECT min_quantity FROM inventory WHERE product_id = ?', [productId])
  return { row, minStock: inv?.min_quantity != null ? Number(inv.min_quantity) : 5 }
}

export function productFieldsOf(row: any, minStock: number): ProductFields {
  return {
    name: row.name,
    price: Number(row.price) || 0,
    costPrice: row.cost_price != null ? Number(row.cost_price) : null,
    categoryId: row.category_id || null,
    unit: row.unit || 'pcs',
    barcode: row.barcode || null,
    minStock
  }
}

/**
 * Edit a product through productRepo.upsert while keeping every field we are
 * not changing (discounts, price variants, image, stock). Stock is never
 * passed, so upsert leaves the quantity alone.
 */
async function applyProductEdit(productId: string, changes: Partial<ProductFields>, shopId?: string) {
  const loaded = await loadProductRow(productId)
  if (!loaded) throw new Error('Product no longer exists.')
  const { row, minStock } = loaded
  const next = { ...productFieldsOf(row, minStock), ...changes }
  if (changes.barcode !== undefined && next.barcode) {
    const db = await getDatabase()
    const clash = db.queryOne<any>(
      `SELECT name FROM products WHERE id != ? AND (is_active = 1 OR is_active IS NULL)
         AND (LOWER(TRIM(COALESCE(barcode,''))) = LOWER(?) OR LOWER(TRIM(COALESCE(item_code,''))) = LOWER(?))`,
      [productId, next.barcode, next.barcode]
    )
    // upsert would silently take the barcode away from that other product.
    if (clash) throw new Error(`Barcode ${next.barcode} already belongs to "${clash.name}".`)
  }
  await productRepo.upsert({
    id: row.id,
    category_id: next.categoryId,
    item_code: row.item_code,
    name: next.name,
    description: row.description,
    price: next.price,
    cost_price: next.costPrice,
    barcode: next.barcode,
    image_path: row.image_path,
    unit: next.unit,
    track_inventory: row.track_inventory,
    is_active: 1,
    shop_id: row.shop_id || shopId,
    discount_type: row.discount_type,
    discount_value: row.discount_value,
    discount_min_qty: row.discount_min_qty,
    discount_label: row.discount_label,
    discount_tiers: row.discount_tiers,
    price_variants: row.price_variants,
    min_quantity: next.minStock
  })
}

async function newestBatchId(productId: string): Promise<string | null> {
  const db = await getDatabase()
  const b = db.queryOne<{ id: string }>('SELECT id FROM stock_batches WHERE product_id = ? ORDER BY received_at DESC, rowid DESC LIMIT 1', [productId])
  return b?.id || null
}

async function execute(a: PendingAction): Promise<ExecResult> {
  const shopId = a.ctx.shopId
  const doneBy = a.ctx.userName || a.ctx.role
  const products = await productRepo.getByShopId(shopId)

  if (a.payload.kind === 'create_products') {
    const created: { id: string; name: string; code: string }[] = []
    // Codes generated so far in this batch, so sequential items get unique numbers.
    const known: any[] = products.map((p) => ({ ...p }))
    for (const d of a.payload.data) {
      const conflict = findNewProductConflicts(d, known as DBProduct[])
      if (conflict) {
        throw new Error(
          `${conflict}${created.length ? ` Already added before this: ${created.map((c) => c.name).join(', ')}.` : ' Nothing was added.'}`
        )
      }
      const code = d.barcode || generateCategoryItemCode({ id: d.categoryId, name: d.categoryName }, known as any)
      const id = uuidv4()
      await productRepo.upsert({
        id,
        category_id: d.categoryId,
        name: d.name,
        description: '',
        price: d.price,
        cost_price: d.costPrice,
        barcode: code,
        item_code: code,
        unit: d.unit,
        track_inventory: d.trackInventory ? 1 : 0,
        is_active: 1,
        image_path: getAutoMatchedProductImage(d.name, d.categoryName) || null,
        initialStock: d.trackInventory ? d.openingStock : 0,
        min_quantity: d.minStock,
        shop_id: shopId,
        shopId
      })
      created.push({ id, name: d.name, code })
      known.push({ id, name: d.name, category_id: d.categoryId, barcode: code, item_code: code, current_stock: d.openingStock })
    }
    return {
      message: `Added ${created.length} item${created.length > 1 ? 's' : ''}: ${created.map((c) => `${c.name} (${c.code})`).join(', ')}`,
      note: `Created products: ${created.map((c) => `${c.name} [id ${c.id}, code ${c.code}]`).join('; ')}.`,
      details: created,
      undo: { kind: 'create_products', productIds: created.map((c) => ({ id: c.id, name: c.name })) }
    }
  }

  if (a.payload.kind === 'stock_in') {
    const d = a.payload.data
    for (const i of d.items) {
      if (getStock(products, i.productId) === null) throw new Error(`"${i.productName}" no longer exists. Nothing was added.`)
    }
    const invoice = d.invoiceNo || `GRN-${dayjs().format('YYYYMMDD-HHmm')}`
    const supplierName = d.supplier?.name || 'Direct Purchase'
    const done: string[] = []
    const undoItems: Extract<UndoData, { kind: 'stock_in' }>['items'] = []
    let total = 0
    for (const i of d.items) {
      const lineTotal = Math.round(i.quantity * i.costPerUnit * 100) / 100
      const pre = (await getDatabase()).queryOne<{ price: number; cost_price: number }>('SELECT price, cost_price FROM products WHERE id = ?', [i.productId])
      try {
        // Same call shape as SupplierGRNModal: one FIFO batch per line, one consolidated expense below.
        const res = await inventoryRepo.recordMovement({
          shopId,
          productId: i.productId,
          type: 'IN',
          quantity: i.quantity,
          costPerUnit: i.costPerUnit,
          sellingPrice: i.sellingPrice,
          totalCost: lineTotal,
          supplierId: d.supplier?.id,
          supplierName,
          invoiceNo: invoice,
          paymentMethod: d.paymentMethod,
          recordExpense: false,
          doneBy,
          note: `Nexi AI stock in [Inv: ${invoice}]`
        })
        undoItems.push({
          productId: i.productId,
          productName: i.productName,
          quantity: i.quantity,
          movementId: res.movementId,
          batchId: await newestBatchId(i.productId),
          stockAfter: await currentStock(i.productId),
          priceBefore: pre ? Number(pre.price) || 0 : undefined,
          costBefore: pre ? Number(pre.cost_price) || 0 : undefined
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        throw new Error(`Failed at "${i.productName}": ${msg}.${done.length ? ` Already added: ${done.join(', ')}.` : ''}`)
      }
      total += lineTotal
      done.push(`${i.productName} +${qty(i.quantity)}`)
    }
    let expenseNote = 'No expense recorded.'
    let expenseId: string | null = null
    if (d.recordExpense && total > 0 && d.paymentMethod !== 'CREDIT') {
      const exp = await expenseRepo.create({
        shopId,
        category: 'Stock Purchase',
        description: `Stock Purchase: ${supplierName} [Inv: ${invoice}] · ${d.items.length} item${d.items.length > 1 ? 's' : ''} (via Nexi)`,
        amount: round2(total),
        expenseDate: dayjs().format('YYYY-MM-DD'),
        supplierId: d.supplier?.id,
        supplierName,
        invoiceNo: invoice,
        paymentMethod: d.paymentMethod,
        addedBy: doneBy
      })
      expenseId = exp?.id || null
      expenseNote = `Expense of ${money(total)} recorded.`
    }
    return {
      message: `Stock added (${invoice}): ${done.join(', ')}. Total ${money(total)}. ${expenseNote}`,
      note: `Stock IN saved under invoice ${invoice}: ${done.join(', ')}; total cost ${money(total)}; payment ${d.paymentMethod}. ${expenseNote}`,
      details: { invoice, total },
      undo: { kind: 'stock_in', invoice, expenseId, items: undoItems }
    }
  }

  if (a.payload.kind === 'stock_adjust') {
    const d = a.payload.data
    const done: string[] = []
    const undoItems: Extract<UndoData, { kind: 'stock_adjust' }>['items'] = []
    for (const i of d.items) {
      const now = getStock(products, i.productId)
      if (now === null) throw new Error(`"${i.productName}" no longer exists.${done.length ? ` Already adjusted: ${done.join(', ')}.` : ' Nothing was changed.'}`)
      if ((i.mode === 'OUT' || i.mode === 'DAMAGE') && i.quantity > now + 1e-9) {
        throw new Error(`"${i.productName}" now has only ${qty(now)} in stock, cannot remove ${qty(i.quantity)}.${done.length ? ` Already adjusted: ${done.join(', ')}.` : ' Nothing was changed.'}`)
      }
      const res = await inventoryRepo.recordMovement({
        shopId,
        productId: i.productId,
        type: i.mode === 'SET_COUNT' ? 'ADJUST' : i.mode,
        quantity: i.quantity, // for ADJUST this is the new absolute stock count
        note: `${i.reason} (via Nexi AI)`,
        doneBy
      })
      undoItems.push({ productId: i.productId, productName: i.productName, movementId: res.movementId, stockBefore: now, stockAfter: await currentStock(i.productId) })
      done.push(`${i.productName}: ${MODE_LABEL[i.mode]} ${i.mode === 'SET_COUNT' ? '=' : ''}${qty(i.quantity)}`)
    }
    return {
      message: `Stock updated: ${done.join(', ')}`,
      note: `Stock adjusted: ${done.join('; ')}.`,
      details: done,
      undo: { kind: 'stock_adjust', items: undoItems }
    }
  }

  if (a.payload.kind === 'update_products') {
    const done: string[] = []
    const undoItems: Extract<UndoData, { kind: 'update_products' }>['items'] = []
    for (const d of a.payload.data) {
      const loaded = await loadProductRow(d.productId)
      if (!loaded) throw new Error(`"${d.productName}" no longer exists.${done.length ? ` Already updated: ${done.join(', ')}.` : ' Nothing was changed.'}`)
      const now = productFieldsOf(loaded.row, loaded.minStock)
      // Someone else changed it after the card was made: do not overwrite blindly.
      for (const key of Object.keys(d.changes) as (keyof ProductFields)[]) {
        if (String(now[key] ?? '') !== String(d.before[key] ?? '')) {
          throw new Error(`"${d.productName}" ${FIELD_LABEL[key].toLowerCase()} was changed elsewhere since this card was made. Ask Nexi again.${done.length ? ` Already updated: ${done.join(', ')}.` : ''}`)
        }
      }
      await applyProductEdit(d.productId, d.changes, shopId)
      const before: Partial<ProductFields> = {}
      for (const key of Object.keys(d.changes) as (keyof ProductFields)[]) (before as any)[key] = d.before[key]
      undoItems.push({ productId: d.productId, productName: d.productName, before, after: d.changes })
      done.push(`${d.productName} (${Object.keys(d.changes).map((k) => FIELD_LABEL[k as keyof ProductFields].toLowerCase()).join(', ')})`)
    }
    return {
      message: `Updated: ${done.join(', ')}`,
      note: `Products updated: ${done.join('; ')}.`,
      details: done,
      undo: { kind: 'update_products', items: undoItems }
    }
  }

  // record_expense
  const d = a.payload.data
  const exp = await expenseRepo.create({
    shopId,
    category: d.category,
    description: d.description,
    amount: d.amount,
    expenseDate: d.date,
    supplierId: d.supplier?.id,
    supplierName: d.supplier?.name,
    paymentMethod: d.paymentMethod,
    addedBy: doneBy
  })
  return {
    message: `Expense recorded: ${d.category}, ${money(d.amount)} on ${d.date}.`,
    note: `Expense saved: ${d.category} "${d.description}" ${money(d.amount)} dated ${d.date}.`,
    details: { id: exp?.id },
    undo: exp?.id ? { kind: 'record_expense', expenseId: exp.id, description: d.description } : null
  }
}

async function writeLog(a: PendingAction, status: AIActionStatus, result: ExecResult | null, error: string | null) {
  try {
    const db = await getDatabase()
    db.run(
      `INSERT OR REPLACE INTO ai_action_log
        (id, session_id, kind, status, title, payload, result, error, shop_id, user_id, user_name, user_role, proposed_at, resolved_at, undo_data)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'), ?)`,
      [
        a.id, a.sessionId, a.payload.kind, status, a.preview.title,
        JSON.stringify(a.payload.data), result ? JSON.stringify({ message: result.message, details: result.details }) : null, error,
        a.ctx.shopId || null, a.ctx.userId || null, a.ctx.userName || null, a.ctx.role,
        new Date(a.createdAt).toISOString(),
        result?.undo ? JSON.stringify(result.undo) : null
      ]
    )
    db.save()
  } catch (e) {
    console.error('[AI Actions] Could not write audit log:', e)
  }
}

// ---------------------------------------------------------------------------
// Undo
// ---------------------------------------------------------------------------

const UNDO_WINDOW_DAYS = 7

/** Has anything touched this product's stock after the given movement? */
async function movementsAfter(productId: string, movementId: string): Promise<number> {
  const db = await getDatabase()
  const r = db.queryOne<{ c: number }>(
    `SELECT count(*) as c FROM stock_movements
     WHERE product_id = ? AND rowid > COALESCE((SELECT rowid FROM stock_movements WHERE id = ?), 9e18)`,
    [productId, movementId]
  )
  return Number(r?.c) || 0
}

/**
 * Checks whether an applied action can still be reversed safely, without
 * changing anything. Returns the reason it cannot, or null if it can.
 */
async function undoBlocker(u: UndoData): Promise<string | null> {
  const db = await getDatabase()
  if (u.kind === 'create_products') {
    for (const p of u.productIds) {
      if (db.queryOne('SELECT id FROM order_items WHERE product_id = ? LIMIT 1', [p.id])) return `"${p.name}" has already been sold.`
      if (db.queryOne('SELECT id FROM stock_movements WHERE product_id = ? LIMIT 1', [p.id])) return `"${p.name}" has stock movements since it was added.`
    }
    return null
  }
  if (u.kind === 'stock_in') {
    for (const i of u.items) {
      if (!db.queryOne('SELECT id FROM stock_movements WHERE id = ?', [i.movementId])) return `The stock-in record for "${i.productName}" no longer exists.`
      if ((await movementsAfter(i.productId, i.movementId)) > 0) return `"${i.productName}" was sold or adjusted after this stock-in.`
      if (Math.abs((await currentStock(i.productId)) - i.stockAfter) > 1e-6) return `"${i.productName}" stock has changed since.`
      if (i.batchId) {
        const b = db.queryOne<{ remaining_qty: number; initial_qty: number }>('SELECT remaining_qty, initial_qty FROM stock_batches WHERE id = ?', [i.batchId])
        if (!b || Math.abs(Number(b.remaining_qty) - i.quantity) > 1e-6) return `The new stock batch of "${i.productName}" has been used.`
      }
    }
    return null
  }
  if (u.kind === 'stock_adjust') {
    for (const i of u.items) {
      if ((await movementsAfter(i.productId, i.movementId)) > 0) return `"${i.productName}" stock moved again after this adjustment.`
      if (Math.abs((await currentStock(i.productId)) - i.stockAfter) > 1e-6) return `"${i.productName}" stock has changed since.`
    }
    return null
  }
  if (u.kind === 'update_products') {
    for (const i of u.items) {
      const loaded = await loadProductRow(i.productId)
      if (!loaded) return `"${i.productName}" no longer exists.`
      const now = productFieldsOf(loaded.row, loaded.minStock)
      for (const key of Object.keys(i.after) as (keyof ProductFields)[]) {
        if (key === 'price' || key === 'costPrice') {
          // Price/cost can also move when an older FIFO batch runs out; compare loosely.
          if (Math.abs(Number(now[key] ?? 0) - Number(i.after[key] ?? 0)) > 0.001) return `"${i.productName}" ${FIELD_LABEL[key].toLowerCase()} has changed again since.`
        } else if (String(now[key] ?? '') !== String(i.after[key] ?? '')) {
          return `"${i.productName}" ${FIELD_LABEL[key].toLowerCase()} has changed again since.`
        }
      }
    }
    return null
  }
  if (!db.queryOne('SELECT id FROM expenses WHERE id = ?', [u.expenseId])) return 'That expense was already deleted.'
  return null
}

async function performUndo(u: UndoData, doneBy: string): Promise<string> {
  const db = await getDatabase()
  if (u.kind === 'create_products') {
    for (const p of u.productIds) await productRepo.delete(p.id)
    return `Removed ${u.productIds.map((p) => p.name).join(', ')}.`
  }
  if (u.kind === 'stock_in') {
    for (const i of [...u.items].reverse()) {
      // recordMovement OUT takes stock from the OLDEST batch (FIFO). For an undo we must
      // take it from the batch this stock-in created, so restore the others afterwards.
      const snapshot = db.query<{ id: string; remaining_qty: number }>(
        'SELECT id, remaining_qty FROM stock_batches WHERE product_id = ? AND remaining_qty > 0', [i.productId]
      )
      await inventoryRepo.recordMovement({
        productId: i.productId,
        type: 'OUT',
        quantity: i.quantity,
        note: `Undo of Nexi stock in [Inv: ${u.invoice}]`,
        doneBy
      })
      for (const b of snapshot) {
        const remaining = b.id === i.batchId ? 0 : Number(b.remaining_qty)
        db.run(`UPDATE stock_batches SET remaining_qty = ?, sync_status = 'pending' WHERE id = ?`, [remaining, b.id])
      }
      const synced = syncProductPriceFromActiveBatch(db, i.productId)
      // No older batch left to take the price from: put back the price/cost from before the stock-in.
      if (!synced && i.priceBefore !== undefined && i.priceBefore > 0) {
        const hasActive = db.queryOne('SELECT id FROM stock_batches WHERE product_id = ? AND remaining_qty > 0.000001 LIMIT 1', [i.productId])
        if (!hasActive) {
          db.run(`UPDATE products SET price = ?, cost_price = ?, sync_status = 'pending', updated_at = datetime('now') WHERE id = ?`, [i.priceBefore, i.costBefore ?? 0, i.productId])
        }
      }
    }
    if (u.expenseId) await expenseRepo.delete(u.expenseId)
    db.save()
    return `Reversed stock-in ${u.invoice}: ${u.items.map((i) => `${i.productName} −${qty(i.quantity)}`).join(', ')}${u.expenseId ? '; its expense was deleted' : ''}.`
  }
  if (u.kind === 'stock_adjust') {
    for (const i of [...u.items].reverse()) {
      await inventoryRepo.recordMovement({ productId: i.productId, type: 'ADJUST', quantity: i.stockBefore, note: 'Undo of Nexi stock adjustment', doneBy })
    }
    return `Stock restored: ${u.items.map((i) => `${i.productName} ${qty(i.stockAfter)} → ${qty(i.stockBefore)}`).join(', ')}.`
  }
  if (u.kind === 'update_products') {
    for (const i of u.items) await applyProductEdit(i.productId, i.before)
    return `Restored previous values for ${u.items.map((i) => i.productName).join(', ')}.`
  }
  await expenseRepo.delete(u.expenseId)
  return `Deleted expense "${u.description}".`
}

export interface AIActionLogRow {
  id: string
  kind: AIActionKind
  status: AIActionStatus
  title: string
  userName: string | null
  userRole: string | null
  resolvedAt: string
  message: string | null
  error: string | null
  undoable: boolean
  undoBlockedReason: string | null
  undoneAt: string | null
  undoneBy: string | null
  undoMessage: string | null
}

export const aiActionHistory = {
  async list(limit = 100): Promise<AIActionLogRow[]> {
    const db = await getDatabase()
    const rows = db.query<any>('SELECT * FROM ai_action_log ORDER BY resolved_at DESC LIMIT ?', [Math.min(Math.max(limit, 1), 500)])
    const out: AIActionLogRow[] = []
    for (const r of rows) {
      let undoable = false
      let blocked: string | null = null
      if (r.status === 'applied' && r.undo_data) {
        const age = dayjs().diff(dayjs(r.resolved_at), 'day', true)
        if (age > UNDO_WINDOW_DAYS) blocked = `Older than ${UNDO_WINDOW_DAYS} days.`
        else {
          try { blocked = await undoBlocker(JSON.parse(r.undo_data)) } catch { blocked = 'Undo data is unreadable.' }
        }
        undoable = !blocked
      }
      let message: string | null = null
      try { message = r.result ? JSON.parse(r.result).message || null : null } catch { message = null }
      out.push({
        id: r.id, kind: r.kind, status: r.status, title: r.title, userName: r.user_name, userRole: r.user_role,
        resolvedAt: r.resolved_at, message, error: r.error, undoable, undoBlockedReason: blocked,
        undoneAt: r.undone_at || null, undoneBy: r.undone_by || null, undoMessage: r.undo_message || null
      })
    }
    return out
  },

  /** Reverse an applied action. Any manager / admin / owner may undo. */
  async undo(actionId: string, user: { userId?: string; userName?: string; role?: string }): Promise<{ ok: boolean; message: string }> {
    if (!MANAGERS.includes(user.role as any)) return { ok: false, message: 'Only managers, admins and owners can undo changes.' }
    const db = await getDatabase()
    const r = db.queryOne<any>('SELECT * FROM ai_action_log WHERE id = ?', [actionId])
    if (!r) return { ok: false, message: 'No record of this change.' }
    if (r.status !== 'applied') return { ok: false, message: r.status === 'undone' ? 'Already undone.' : 'Only saved changes can be undone.' }
    if (!r.undo_data) return { ok: false, message: 'This change cannot be undone automatically.' }
    if (dayjs().diff(dayjs(r.resolved_at), 'day', true) > UNDO_WINDOW_DAYS) return { ok: false, message: `Older than ${UNDO_WINDOW_DAYS} days; change it manually.` }

    // Mark first so a double click cannot undo twice.
    db.run(`UPDATE ai_action_log SET status = 'undone' WHERE id = ? AND status = 'applied'`, [actionId])
    const u: UndoData = JSON.parse(r.undo_data)
    try {
      const blocker = await undoBlocker(u)
      if (blocker) throw new ActionValidationError(`Cannot undo: ${blocker} Change it manually instead.`)
      const message = await performUndo(u, user.userName || user.role || 'Manager')
      db.run(
        `UPDATE ai_action_log SET undone_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), undone_by = ?, undo_message = ? WHERE id = ?`,
        [user.userName || null, message, actionId]
      )
      db.save()
      const a = actions.get(actionId)
      if (a) {
        a.preview = { ...a.preview, status: 'undone', undoable: false, resultMessage: `Undone: ${message}` }
        addNote(a.sessionId, `Action ${actionId} (${a.preview.title}) was UNDONE by ${user.userName || 'a manager'}: ${message}`)
      }
      return { ok: true, message }
    } catch (err) {
      db.run(`UPDATE ai_action_log SET status = 'applied' WHERE id = ?`, [actionId])
      db.save()
      return { ok: false, message: err instanceof Error ? err.message : String(err) }
    }
  },

  /** Card preview for an action still in memory (after undo). */
  preview(actionId: string): AIActionPreview | null {
    return actions.get(actionId)?.preview || null
  }
}
