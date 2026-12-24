import dayjs from 'dayjs'
import { getDatabase } from '../../db/database'
import { productRepo } from '../../db/repositories/productRepo'
import { type AITool, type AIToolContext, MANAGERS, ToolInputError, optInt, round2, normalize, nullable } from './aiToolHelpers'

/**
 * Offline insights ("POS data models").
 *
 * Small, explainable statistical models trained on the shop's own sales and
 * stock history each time they run. No internet or AI service is needed:
 *   - reorder:      demand per item (recent daily average) -> days of stock left -> suggested order qty
 *   - dead_stock:   items holding stock that have not sold for N days
 *   - data_issues:  prices below cost, sales below cost, missing cost, negative stock, duplicates, big discounts, damage
 *   - basket:       items often bought together (pair counts, confidence, lift)
 * Each result says how much history it used and how confident it is.
 */

const MAIN_SHOP = 'b0000000-0000-0000-0000-000000000001'

function shopSql(alias: string, shopId?: string): { sql: string; params: any[] } {
  if (!shopId || shopId === 'all') return { sql: '', params: [] }
  return { sql: ` AND (${alias}.shop_id = ? OR (${alias}.shop_id IS NULL AND ? = '${MAIN_SHOP}'))`, params: [shopId, shopId] }
}

const today = () => dayjs().format('YYYY-MM-DD')
const daysAgo = (n: number) => dayjs().subtract(n, 'day').format('YYYY-MM-DD')
const daysBetween = (a: string, b: string) => dayjs(b).diff(dayjs(a), 'day')

async function minQtyMap(): Promise<Map<string, number>> {
  const db = await getDatabase()
  return new Map(db.query<{ product_id: string; min_quantity: number }>('SELECT product_id, min_quantity FROM inventory').map((r) => [r.product_id, Number(r.min_quantity)]))
}

/** First and last sale day in the data, and how many days had sales. */
async function salesHistory(shopId?: string) {
  const db = await getDatabase()
  const s = shopSql('o', shopId)
  const r = db.queryOne<{ first: string | null; last: string | null; days: number; bills: number }>(
    `SELECT MIN(date(o.created_at,'localtime')) AS first, MAX(date(o.created_at,'localtime')) AS last,
            COUNT(DISTINCT date(o.created_at,'localtime')) AS days, COUNT(*) AS bills
     FROM orders o WHERE o.status != 'cancelled'${s.sql}`,
    s.params
  )
  return { first: r?.first || null, last: r?.last || null, salesDays: Number(r?.days || 0), bills: Number(r?.bills || 0) }
}

/** Qty sold per product between two local dates (inclusive). */
async function qtySold(shopId: string | undefined, from: string, to: string) {
  const db = await getDatabase()
  const s = shopSql('o', shopId)
  const rows = db.query<{ product_id: string; qty: number; days: number }>(
    `SELECT oi.product_id, SUM(oi.quantity) AS qty, COUNT(DISTINCT date(o.created_at,'localtime')) AS days
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.status != 'cancelled' AND date(o.created_at,'localtime') BETWEEN ? AND ?${s.sql}
     GROUP BY oi.product_id`,
    [from, to, ...s.params]
  )
  return new Map(rows.map((r) => [r.product_id, { qty: Number(r.qty) || 0, days: Number(r.days) || 0 }]))
}

// ---------------------------------------------------------------------------
// 1. Reorder suggestions
// ---------------------------------------------------------------------------

export interface ReorderRow {
  productId: string
  name: string
  unit: string
  stock: number
  minStock: number
  avgDaily: number
  daysLeft: number | null
  suggestedQty: number
  estCost: number | null
  lastSupplier: string | null
  lastCost: number | null
  confidence: 'high' | 'medium' | 'low'
  reason: string
}

export async function reorderSuggestions(ctx: AIToolContext, opts: { leadDays?: number; coverDays?: number } = {}) {
  const lead = Math.min(Math.max(Math.round(opts.leadDays ?? 3), 0), 30)
  const cover = Math.min(Math.max(Math.round(opts.coverDays ?? 7), 1), 60)
  const WINDOW = 28
  const from = daysAgo(WINDOW - 1)
  const db = await getDatabase()
  const s = shopSql('o', ctx.shopId)

  const [products, mins, window, history] = await Promise.all([productRepo.getByShopId(ctx.shopId), minQtyMap(), qtySold(ctx.shopId, from, today()), salesHistory(ctx.shopId)])
  const firstSale = new Map(
    db.query<{ product_id: string; first: string }>(
      `SELECT oi.product_id, MIN(date(o.created_at,'localtime')) AS first FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.status != 'cancelled'${s.sql} GROUP BY oi.product_id`,
      s.params
    ).map((r) => [r.product_id, r.first])
  )
  const ms = shopSql('sm', ctx.shopId)
  const lastIn = new Map(
    db.query<{ product_id: string; supplier: string | null; cost: number | null }>(
      `SELECT sm.product_id, COALESCE(sm.supplier_name, '') AS supplier, sm.cost_per_unit AS cost FROM stock_movements sm
       WHERE sm.type = 'IN'${ms.sql} AND sm.rowid IN (SELECT MAX(rowid) FROM stock_movements WHERE type = 'IN' GROUP BY product_id)`,
      ms.params
    ).map((r) => [r.product_id, { supplier: r.supplier || null, cost: r.cost != null ? Number(r.cost) : null }])
  )

  const rows: ReorderRow[] = []
  for (const p of products) {
    if (!p.track_inventory) continue
    const stock = round2(p.current_stock)
    const minStock = mins.get(p.id) ?? 5
    const w = window.get(p.id)
    // A product first sold inside the window is averaged over the days it existed (at least 7).
    const fs = firstSale.get(p.id)
    const start = fs && fs > from ? fs : from
    const effDays = Math.max(7, daysBetween(start, today()) + 1)
    const avg = w ? w.qty / Math.min(effDays, WINDOW) : 0
    const daysLeft = avg > 0 ? round2(Math.max(stock, 0) / avg) : null
    const target = Math.max(avg * (lead + cover), minStock)
    const lowByDemand = daysLeft !== null && daysLeft <= lead + cover
    const lowByMin = stock <= minStock
    if (!lowByDemand && !lowByMin) continue
    const need = target - Math.max(stock, 0)
    if (need <= 0) continue
    const suggested = Math.ceil(need)
    const li = lastIn.get(p.id)
    const unitCost = li?.cost ?? (Number(p.cost_price) || null)
    const days = w?.days || 0
    const confidence: ReorderRow['confidence'] = days >= 10 ? 'high' : days >= 4 ? 'medium' : 'low'
    rows.push({
      productId: p.id,
      name: p.name,
      unit: p.unit || '',
      stock,
      minStock,
      avgDaily: round2(avg),
      daysLeft,
      suggestedQty: suggested,
      estCost: unitCost ? round2(unitCost * suggested) : null,
      lastSupplier: li?.supplier || null,
      lastCost: unitCost ? round2(unitCost) : null,
      confidence,
      reason: stock <= 0 ? (avg > 0 ? 'Out of stock (still in demand)' : 'Out of stock') : lowByDemand ? `About ${daysLeft} day(s) of stock left at ${round2(avg)}/day` : `At or below minimum level (${minStock})`
    })
  }
  // Selling items first (fewest days left), then items below minimum that have not sold recently.
  const urgency = (r: ReorderRow) => (r.avgDaily > 0 ? r.daysLeft ?? 0 : r.stock <= 0 ? 10_000 : 20_000)
  rows.sort((a, b) => urgency(a) - urgency(b) || b.avgDaily - a.avgDaily)

  // Back-test: predict last week's sales from the 28 days before it, compare with what really sold.
  const testFrom = daysAgo(6)
  const trainTo = daysAgo(7)
  const trainFrom = daysAgo(7 + WINDOW - 1)
  const [train, actual] = await Promise.all([qtySold(ctx.shopId, trainFrom, trainTo), qtySold(ctx.shopId, testFrom, today())])
  let absErr = 0
  let totalActual = 0
  let tested = 0
  for (const [pid, t] of train) {
    if (t.days < 4) continue
    const pred = (t.qty / WINDOW) * 7
    const act = actual.get(pid)?.qty || 0
    absErr += Math.abs(pred - act)
    totalActual += act
    tested++
  }
  const backtest =
    tested >= 5 && totalActual > 0
      ? { itemsTested: tested, accuracyPercent: round2(Math.max(0, 100 - (absErr / totalActual) * 100)), note: 'Weekly demand forecast tested on last week (100% = perfect).' }
      : { itemsTested: tested, accuracyPercent: null, note: tested >= 5 && totalActual === 0 ? 'No sales in the last 7 days, so forecast accuracy cannot be tested right now.' : 'Not enough regular sales in the last 5 weeks to test forecast accuracy yet.' }

  return {
    settings: { windowDays: WINDOW, leadDays: lead, coverDays: cover, from, to: today() },
    history,
    backtest,
    totalItems: rows.length,
    estTotalCost: round2(rows.reduce((t, r) => t + (r.estCost || 0), 0)),
    rows
  }
}

// ---------------------------------------------------------------------------
// 2. Dead / slow stock
// ---------------------------------------------------------------------------

export interface DeadStockRow {
  productId: string
  name: string
  category: string
  unit: string
  stock: number
  cost: number | null
  valueAtCost: number
  lastSold: string | null
  daysSinceSale: number | null
  lastStockIn: string | null
}

export async function deadStock(ctx: AIToolContext, opts: { days?: number } = {}) {
  const days = Math.min(Math.max(Math.round(opts.days ?? 30), 7), 365)
  const cutoff = daysAgo(days)
  const db = await getDatabase()
  const s = shopSql('o', ctx.shopId)
  const lastSale = new Map(
    db.query<{ product_id: string; last: string }>(
      `SELECT oi.product_id, MAX(date(o.created_at,'localtime')) AS last FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.status != 'cancelled'${s.sql} GROUP BY oi.product_id`,
      s.params
    ).map((r) => [r.product_id, r.last])
  )
  const ms = shopSql('sm', ctx.shopId)
  const lastIn = new Map(
    db.query<{ product_id: string; last: string }>(
      `SELECT sm.product_id, MAX(date(sm.created_at,'localtime')) AS last FROM stock_movements sm WHERE sm.type = 'IN'${ms.sql} GROUP BY sm.product_id`,
      ms.params
    ).map((r) => [r.product_id, r.last])
  )
  const products = await productRepo.getByShopId(ctx.shopId)
  const rows: DeadStockRow[] = []
  let skippedNew = 0
  for (const p of products) {
    const stock = round2(p.current_stock)
    if (!p.track_inventory || stock <= 0) continue
    const ls = lastSale.get(p.id) || null
    if (ls && ls > cutoff) continue
    // Items added or restocked recently have not had the chance to sell yet.
    const created = p.created_at ? dayjs(p.created_at).format('YYYY-MM-DD') : null
    const li = lastIn.get(p.id) || null
    if (!ls && ((created && created > cutoff) || (li && li > cutoff))) {
      skippedNew++
      continue
    }
    const cost = Number(p.cost_price) || null
    rows.push({
      productId: p.id,
      name: p.name,
      category: p.category_name || '',
      unit: p.unit || '',
      stock,
      cost: cost ? round2(cost) : null,
      valueAtCost: round2(stock * (cost || 0)),
      lastSold: ls,
      daysSinceSale: ls ? daysBetween(ls, today()) : null,
      lastStockIn: li
    })
  }
  rows.sort((a, b) => b.valueAtCost - a.valueAtCost || b.stock - a.stock)
  return {
    settings: { days, cutoff },
    history: await salesHistory(ctx.shopId),
    totalItems: rows.length,
    neverSold: rows.filter((r) => !r.lastSold).length,
    valueAtCost: round2(rows.reduce((t, r) => t + r.valueAtCost, 0)),
    skippedNewItems: skippedNew,
    rows
  }
}

// ---------------------------------------------------------------------------
// 3. Data / money problems
// ---------------------------------------------------------------------------

export type IssueKind = 'price_below_cost' | 'no_profit' | 'sold_below_cost' | 'negative_stock' | 'missing_cost' | 'duplicate_name' | 'big_discount' | 'damage'

export interface IssueRow {
  kind: IssueKind
  severity: 'high' | 'medium' | 'info'
  item: string
  detail: string
  amount: number | null
}

export const ISSUE_LABEL: Record<IssueKind, string> = {
  price_below_cost: 'Selling price below cost',
  no_profit: 'Selling price equals cost',
  sold_below_cost: 'Sold below cost (last 30 days)',
  negative_stock: 'Negative stock',
  missing_cost: 'No cost price',
  duplicate_name: 'Duplicate product name',
  big_discount: 'Large bill discount (last 30 days)',
  damage: 'Damage / wastage (last 30 days)'
}

export async function dataIssues(ctx: AIToolContext) {
  const db = await getDatabase()
  const products = await productRepo.getByShopId(ctx.shopId)
  const rows: IssueRow[] = []
  const money = (n: number) => `Rs ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const from30 = daysAgo(29)

  for (const p of products) {
    const price = Number(p.price) || 0
    const cost = Number(p.cost_price) || 0
    const stock = Number(p.current_stock) || 0
    if (cost > 0 && price > 0 && price < cost) rows.push({ kind: 'price_below_cost', severity: 'high', item: p.name, detail: `Price ${money(price)} < cost ${money(cost)}: loses ${money(cost - price)} per ${p.unit || 'unit'}`, amount: round2(cost - price) })
    else if (cost > 0 && price > 0 && Math.abs(price - cost) < 0.005) rows.push({ kind: 'no_profit', severity: 'medium', item: p.name, detail: `Price and cost are both ${money(price)}`, amount: 0 })
    if (p.track_inventory && stock < 0) rows.push({ kind: 'negative_stock', severity: 'high', item: p.name, detail: `Stock is ${round2(stock)}; count it and correct with a stock adjustment`, amount: round2(stock) })
    if (!cost && stock > 0) rows.push({ kind: 'missing_cost', severity: 'medium', item: p.name, detail: `${round2(stock)} ${p.unit || ''} in stock without a cost price (worth ${money(stock * price)} at selling price)`, amount: round2(stock * price) })
  }

  // Duplicate names
  const byName = new Map<string, string[]>()
  for (const p of products) {
    const k = normalize(p.name || '')
    if (!k) continue
    byName.set(k, [...(byName.get(k) || []), p.item_code || p.barcode || p.id.slice(0, 8)])
  }
  for (const p of products) {
    const codes = byName.get(normalize(p.name || ''))
    if (codes && codes.length > 1) {
      rows.push({ kind: 'duplicate_name', severity: 'medium', item: p.name, detail: `${codes.length} products share this name (codes: ${codes.join(', ')})`, amount: null })
      byName.delete(normalize(p.name || ''))
    }
  }

  // Sold below the cost recorded on the bill line
  const s = shopSql('o', ctx.shopId)
  for (const r of db.query<{ name: string; lines: number; qty: number; loss: number }>(
    `SELECT MAX(oi.product_name) AS name, COUNT(*) AS lines, SUM(oi.quantity) AS qty,
            SUM((oi.cost_price - (oi.subtotal / NULLIF(oi.quantity, 0))) * oi.quantity) AS loss
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.status != 'cancelled' AND date(o.created_at,'localtime') >= ?${s.sql}
       AND oi.cost_price > 0 AND oi.quantity > 0 AND (oi.subtotal / oi.quantity) < oi.cost_price - 0.005
     GROUP BY oi.product_id ORDER BY loss DESC LIMIT 100`,
    [from30, ...s.params]
  )) {
    rows.push({ kind: 'sold_below_cost', severity: 'high', item: r.name, detail: `${round2(r.qty)} sold in ${r.lines} bill line(s) below cost; total loss ${money(Number(r.loss) || 0)}`, amount: round2(r.loss) })
  }

  // Large discounts on bills
  for (const r of db.query<{ order_no: string; cashier: string | null; subtotal: number; discount: number; day: string }>(
    `SELECT o.order_no, o.cashier_name AS cashier, o.subtotal, o.discount_amount AS discount, date(o.created_at,'localtime') AS day
     FROM orders o WHERE o.status != 'cancelled' AND date(o.created_at,'localtime') >= ?${s.sql}
       AND o.discount_amount >= 100 AND o.subtotal > 0 AND o.discount_amount >= 0.2 * o.subtotal
     ORDER BY o.discount_amount DESC LIMIT 100`,
    [from30, ...s.params]
  )) {
    rows.push({ kind: 'big_discount', severity: 'medium', item: `Bill ${r.order_no}`, detail: `${r.day}, ${r.cashier || 'unknown cashier'}: ${money(Number(r.discount))} off ${money(Number(r.subtotal))} (${round2((Number(r.discount) / Number(r.subtotal)) * 100)}%)`, amount: round2(r.discount) })
  }

  // Damage
  const ms = shopSql('sm', ctx.shopId)
  for (const r of db.query<{ name: string; qty: number; cost: number; events: number }>(
    `SELECT MAX(p.name) AS name, SUM(sm.quantity) AS qty, SUM(sm.quantity * COALESCE(sm.cost_per_unit, p.cost_price, 0)) AS cost, COUNT(*) AS events
     FROM stock_movements sm LEFT JOIN products p ON p.id = sm.product_id
     WHERE UPPER(sm.type) = 'DAMAGE' AND date(sm.created_at,'localtime') >= ?${ms.sql}
     GROUP BY sm.product_id ORDER BY cost DESC LIMIT 20`,
    [from30, ...ms.params]
  )) {
    rows.push({ kind: 'damage', severity: 'info', item: r.name || 'Unknown item', detail: `${round2(r.qty)} damaged in ${r.events} entr${r.events === 1 ? 'y' : 'ies'}, cost ${money(Number(r.cost) || 0)}`, amount: round2(r.cost) })
  }

  const order: Record<IssueRow['severity'], number> = { high: 0, medium: 1, info: 2 }
  rows.sort((a, b) => order[a.severity] - order[b.severity] || (Number(b.amount) || 0) - (Number(a.amount) || 0))
  const counts = {} as Record<IssueKind, number>
  for (const k of Object.keys(ISSUE_LABEL) as IssueKind[]) counts[k] = rows.filter((r) => r.kind === k).length
  return { totalIssues: rows.length, counts, rows }
}

// ---------------------------------------------------------------------------
// 4. Bought together
// ---------------------------------------------------------------------------

export interface BasketRow {
  itemA: string
  itemB: string
  bills: number
  aAlsoB: number
  bAlsoA: number
  lift: number
}

export async function boughtTogether(ctx: AIToolContext, opts: { days?: number; minBills?: number } = {}) {
  const days = Math.min(Math.max(Math.round(opts.days ?? 90), 7), 730)
  const from = daysAgo(days - 1)
  const db = await getDatabase()
  const s = shopSql('o', ctx.shopId)
  const lines = db.query<{ order_id: string; product_id: string; name: string }>(
    `SELECT oi.order_id, oi.product_id, MAX(oi.product_name) AS name FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.status != 'cancelled' AND date(o.created_at,'localtime') >= ?${s.sql} AND oi.product_id IS NOT NULL
     GROUP BY oi.order_id, oi.product_id`,
    [from, ...s.params]
  )
  const bills = new Map<string, string[]>()
  const names = new Map<string, string>()
  for (const l of lines) {
    bills.set(l.order_id, [...(bills.get(l.order_id) || []), l.product_id])
    names.set(l.product_id, l.name)
  }
  const N = bills.size
  const itemBills = new Map<string, number>()
  const pairs = new Map<string, number>()
  let multi = 0
  for (const items of bills.values()) {
    for (const i of items) itemBills.set(i, (itemBills.get(i) || 0) + 1)
    if (items.length < 2 || items.length > 40) continue
    multi++
    const sorted = [...items].sort()
    for (let a = 0; a < sorted.length; a++) for (let b = a + 1; b < sorted.length; b++) {
      const k = sorted[a] + '|' + sorted[b]
      pairs.set(k, (pairs.get(k) || 0) + 1)
    }
  }
  const minBills = Math.max(opts.minBills ?? 3, 2)
  const rows: BasketRow[] = []
  for (const [k, c] of pairs) {
    if (c < minBills) continue
    const [a, b] = k.split('|')
    const nA = itemBills.get(a) || 1
    const nB = itemBills.get(b) || 1
    const lift = (c * N) / (nA * nB)
    if (lift < 1.5) continue
    // Show the item that "leads" (sells less often) first: "people who buy A also buy B".
    const [x, y, nX, nY] = nA <= nB ? [a, b, nA, nB] : [b, a, nB, nA]
    rows.push({ itemA: names.get(x) || x, itemB: names.get(y) || y, bills: c, aAlsoB: round2((c / nX) * 100), bAlsoA: round2((c / nY) * 100), lift: round2(lift) })
  }
  rows.sort((a, b) => b.bills - a.bills || b.lift - a.lift)
  return {
    settings: { days, from, minBillsTogether: minBills },
    billsAnalysed: N,
    billsWithTwoOrMore: multi,
    totalPairs: rows.length,
    note: multi < 200 ? `Only ${multi} bills with 2+ items in this period, so treat these as early signs.` : null,
    rows: rows.slice(0, 100)
  }
}

// ---------------------------------------------------------------------------
// Tool for Nexi
// ---------------------------------------------------------------------------

export const getInsights: AITool = {
  name: 'get_insights',
  access: 'read',
  roles: MANAGERS,
  description:
    "Smart analysis models built on the shop's own sales and stock history (they run offline in the POS). kind: " +
    'reorder = what to order now: daily demand, days of stock left, suggested quantity, estimated cost, last supplier, plus a forecast accuracy back-test; ' +
    'dead_stock = items with stock that have not sold for N days and the money tied up in them; ' +
    'data_issues = money and data problems: price below cost, sales below cost, missing cost prices, negative stock, duplicate names, big bill discounts, damage; ' +
    'basket = items often bought together (for shelf placement and combo offers). ' +
    'To give the user a downloadable file of any of these, use create_report with the matching report type.',
  input_schema: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['reorder', 'dead_stock', 'data_issues', 'basket'] },
      days: nullable('integer', 'dead_stock: days without a sale (default 30). basket: days of history (default 90).'),
      lead_days: nullable('integer', 'reorder: days until a new order arrives (default 3).'),
      cover_days: nullable('integer', 'reorder: days of stock to keep after it arrives (default 7).'),
      limit: nullable('integer', 'Max rows to return, 1-100. Default 25.')
    },
    required: ['kind'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const limit = optInt(input, 'limit', 1, 100, 25)
    const num = (k: string) => (input[k] === null || input[k] === undefined ? undefined : Number(input[k]))
    switch (input.kind) {
      case 'reorder': {
        const r = await reorderSuggestions(ctx, { leadDays: num('lead_days'), coverDays: num('cover_days') })
        return { ...r, rows: r.rows.slice(0, limit), showing: Math.min(limit, r.rows.length) }
      }
      case 'dead_stock': {
        const r = await deadStock(ctx, { days: num('days') })
        return { ...r, rows: r.rows.slice(0, limit), showing: Math.min(limit, r.rows.length) }
      }
      case 'data_issues': {
        const r = await dataIssues(ctx)
        return { ...r, labels: ISSUE_LABEL, rows: r.rows.slice(0, limit), showing: Math.min(limit, r.rows.length) }
      }
      case 'basket': {
        const r = await boughtTogether(ctx, { days: num('days') })
        return { ...r, rows: r.rows.slice(0, limit), showing: Math.min(limit, r.rows.length) }
      }
      default:
        throw new ToolInputError('kind must be reorder, dead_stock, data_issues or basket')
    }
  }
}

export const insightTools: AITool[] = [getInsights]
