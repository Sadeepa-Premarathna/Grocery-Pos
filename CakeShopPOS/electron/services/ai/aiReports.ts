import fs from 'fs'
import os from 'os'
import path from 'path'
import dayjs from 'dayjs'
import ExcelJS from 'exceljs'
import { BrowserWindow } from 'electron'
import { orderRepo } from '../../db/repositories/orderRepo'
import { productRepo } from '../../db/repositories/productRepo'
import { inventoryRepo } from '../../db/repositories/inventoryRepo'
import { expenseRepo } from '../../db/repositories/expenseRepo'
import { cakeOrderRepo } from '../../db/repositories/cakeOrderRepo'
import { getDatabase } from '../../db/database'
import { type AITool, type AIToolContext, MANAGERS, ToolInputError, optString, round2, normalize, nullable, dateField } from './aiToolHelpers'
import { computeSupplierBalances, computeCreditCustomers, dateRange } from './aiToolsBusiness'
import { reorderSuggestions, deadStock, dataIssues, boughtTogether, ISSUE_LABEL } from './aiInsights'

/**
 * Downloadable reports (PDF / Excel).
 *
 * Every figure is calculated here from the same repositories the app's screens
 * use; the model only chooses which report and which filters. The finished
 * report is kept in memory and the chat shows a card with download buttons.
 */

// ---------------------------------------------------------------------------
// Report document
// ---------------------------------------------------------------------------

export type ColType = 'text' | 'money' | 'qty' | 'int' | 'pct' | 'datetime'

export interface ReportColumn {
  key: string
  label: string
  type: ColType
  /** Add this column up in the totals row. */
  total?: boolean
}

export interface ReportTable {
  title: string
  columns: ReportColumn[]
  rows: Record<string, string | number | null>[]
}

export interface ReportDoc {
  id: string
  type: ReportType
  title: string
  period: string
  shopName: string
  generatedAt: string
  generatedBy: string
  summary: { label: string; value: number | string; type: ColType }[]
  tables: ReportTable[]
  notes: string[]
}

/** What the chat card shows. */
export interface AIReportCard {
  id: string
  type: ReportType
  title: string
  period: string
  generatedAt: string
  summary: { label: string; value: string }[]
  preview: { title: string; columns: string[]; rows: string[][]; totalRows: number } | null
  tables: { title: string; rows: number }[]
}

const REPORT_TYPES = [
  'sales_summary',
  'item_sales',
  'stock_valuation',
  'low_stock',
  'stock_movements',
  'expenses',
  'supplier_balances',
  'credit_customers',
  'cake_orders',
  'reorder_suggestions',
  'dead_stock',
  'data_issues',
  'bought_together'
] as const
export type ReportType = (typeof REPORT_TYPES)[number]

const MANAGER_REPORTS: ReportType[] = ['sales_summary', 'item_sales', 'stock_valuation', 'stock_movements', 'expenses', 'supplier_balances', 'reorder_suggestions', 'dead_stock', 'data_issues', 'bought_together']
export const REPORT_TYPE_LIST = REPORT_TYPES
export const isManagerReport = (t: ReportType) => MANAGER_REPORTS.includes(t)

/** Sales reports a cashier may make, with cost / profit / expense figures taken out. */
const CASHIER_SALES_REPORTS: ReportType[] = ['sales_summary', 'item_sales']
const CASHIER_REPORTS: ReportType[] = [...CASHIER_SALES_REPORTS, 'low_stock', 'credit_customers', 'cake_orders']
const SENSITIVE = /cost|cogs|profit|margin|expense|damage/i

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))

export function fmt(v: unknown, type: ColType): string {
  if (v === null || v === undefined || v === '') return '-'
  if (type === 'text') return String(v)
  if (type === 'datetime') {
    const d = dayjs(String(v))
    if (!d.isValid()) return String(v)
    return String(v).length <= 10 ? d.format('YYYY-MM-DD') : d.format('YYYY-MM-DD HH:mm')
  }
  const n = Number(v)
  if (!Number.isFinite(n)) return String(v)
  if (type === 'money') return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (type === 'pct') return `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`
  if (type === 'int') return Math.round(n).toLocaleString('en-US')
  return n.toLocaleString('en-US', { maximumFractionDigits: 3 })
}

const periodText = (start: string, end: string) => (start === end ? dayjs(start).format('D MMM YYYY') : `${dayjs(start).format('D MMM YYYY')} – ${dayjs(end).format('D MMM YYYY')}`)

function totalsOf(t: ReportTable): Record<string, number> | null {
  const cols = t.columns.filter((c) => c.total)
  if (!cols.length || !t.rows.length) return null
  const out: Record<string, number> = {}
  for (const c of cols) out[c.key] = round2(t.rows.reduce((s, r) => s + (Number(r[c.key]) || 0), 0))
  return out
}

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

interface BuildInput {
  start: string
  end: string
  category: string | null
  productId: string | null
  types: string[] | null
  status: string | null
  onlyWithBalance: boolean
  days?: number
  leadDays?: number
  coverDays?: number
}

type Built = Omit<ReportDoc, 'id' | 'type' | 'shopName' | 'generatedAt' | 'generatedBy'>

async function analytics(ctx: AIToolContext, start: string, end: string): Promise<any> {
  return orderRepo.getAnalytics({ shopId: ctx.shopId, period: 'custom', startDate: start, endDate: end, dateStr: end })
}

type Builder = (ctx: AIToolContext, i: BuildInput) => Promise<Built>

/** Cashier view of a sales report: no cost, profit, margin, expense or other cashiers' figures. */
function salesOnlyView(b: Built): Built {
  return {
    ...b,
    title: b.title.replace(/\s*&\s*Profit/i, '') + ' (sales only)',
    summary: b.summary.filter((s) => !SENSITIVE.test(s.label)),
    tables: b.tables
      .filter((t) => !SENSITIVE.test(t.title) && !/^cashiers$/i.test(t.title))
      .map((t) => {
        const columns = t.columns.filter((c) => !SENSITIVE.test(c.key) && !SENSITIVE.test(c.label))
        const keys = new Set(columns.map((c) => c.key))
        return { ...t, columns, rows: t.rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => keys.has(k)))) }
      }),
    notes: [...b.notes.filter((n) => !SENSITIVE.test(n)), 'Cost and profit figures are only shown to managers and owners.']
  }
}
type InsightReport = 'reorder_suggestions' | 'dead_stock' | 'data_issues' | 'bought_together'

const insightBuilders: Record<InsightReport, Builder> = {
  async reorder_suggestions(ctx, i) {
    const r = await reorderSuggestions(ctx, { leadDays: i.leadDays, coverDays: i.coverDays })
    return {
      title: 'Reorder Suggestions',
      period: `As of ${dayjs().format('D MMM YYYY')} · demand from the last ${r.settings.windowDays} days · delivery ${r.settings.leadDays} day(s) + ${r.settings.coverDays} day(s) cover`,
      summary: [
        { label: 'Items to order', value: r.totalItems, type: 'int' },
        { label: 'Out of stock now', value: r.rows.filter((x) => x.stock <= 0).length, type: 'int' },
        { label: 'Estimated cost (Rs)', value: r.estTotalCost, type: 'money' },
        { label: 'Forecast accuracy last week', value: r.backtest.accuracyPercent ?? 'Not enough data', type: r.backtest.accuracyPercent === null ? 'text' : 'pct' }
      ],
      tables: [
        {
          title: 'Order list (most urgent first)',
          columns: [
            { key: 'name', label: 'Item', type: 'text' },
            { key: 'unit', label: 'Unit', type: 'text' },
            { key: 'stock', label: 'Stock', type: 'qty' },
            { key: 'avgDaily', label: 'Sells / day', type: 'qty' },
            { key: 'daysLeft', label: 'Days left', type: 'qty' },
            { key: 'suggestedQty', label: 'Order qty', type: 'qty' },
            { key: 'lastCost', label: 'Last cost', type: 'money' },
            { key: 'estCost', label: 'Est. cost', type: 'money', total: true },
            { key: 'lastSupplier', label: 'Last supplier', type: 'text' },
            { key: 'confidence', label: 'Confidence', type: 'text' }
          ],
          rows: r.rows.map(({ productId: _p, reason: _r, minStock: _m, ...x }) => x)
        }
      ],
      notes: [
        'Order qty = enough for the delivery days plus the cover days at the recent daily rate, and at least the minimum stock level.',
        'Confidence: high = sold on 10+ of the last 28 days, medium = 4-9 days, low = fewer (check these by hand).',
        r.backtest.note
      ]
    }
  },

  async dead_stock(ctx, i) {
    const r = await deadStock(ctx, { days: i.days })
    return {
      title: 'Items Not Selling',
      period: `No sale in the last ${r.settings.days} days · as of ${dayjs().format('D MMM YYYY')}`,
      summary: [
        { label: 'Items', value: r.totalItems, type: 'int' },
        { label: 'Never sold', value: r.neverSold, type: 'int' },
        { label: 'Money tied up, at cost (Rs)', value: r.valueAtCost, type: 'money' }
      ],
      tables: [
        {
          title: 'Items (most money tied up first)',
          columns: [
            { key: 'name', label: 'Item', type: 'text' },
            { key: 'category', label: 'Category', type: 'text' },
            { key: 'stock', label: 'Stock', type: 'qty' },
            { key: 'cost', label: 'Cost', type: 'money' },
            { key: 'valueAtCost', label: 'Value @ cost', type: 'money', total: true },
            { key: 'lastSold', label: 'Last sold', type: 'datetime' },
            { key: 'daysSinceSale', label: 'Days', type: 'int' },
            { key: 'lastStockIn', label: 'Last stock in', type: 'datetime' }
          ],
          rows: r.rows.map(({ productId: _p, unit: _u, ...x }) => x)
        }
      ],
      notes: [
        r.skippedNewItems ? `${r.skippedNewItems} item(s) added or restocked in this period were left out (too new to judge).` : '',
        'Ideas: discount or bundle these items, move them to a better shelf, or stop re-ordering them.'
      ].filter(Boolean)
    }
  },

  async data_issues(ctx) {
    const r = await dataIssues(ctx)
    return {
      title: 'Price & Data Problems',
      period: `As of ${dayjs().format('D MMM YYYY, HH:mm')}`,
      summary: (Object.keys(r.counts) as (keyof typeof ISSUE_LABEL)[]).filter((k) => r.counts[k] > 0).map((k) => ({ label: ISSUE_LABEL[k], value: r.counts[k], type: 'int' as ColType })),
      tables: [
        {
          title: 'Problems (most serious first)',
          columns: [
            { key: 'severity', label: 'Level', type: 'text' },
            { key: 'problem', label: 'Problem', type: 'text' },
            { key: 'item', label: 'Item / bill', type: 'text' },
            { key: 'detail', label: 'Detail', type: 'text' }
          ],
          rows: r.rows.map((x) => ({ severity: x.severity, problem: ISSUE_LABEL[x.kind], item: x.item, detail: x.detail }))
        }
      ],
      notes: ['Fix prices and costs from the Products screen, or ask Nexi to change them (you confirm each change).']
    }
  },

  async bought_together(ctx, i) {
    const r = await boughtTogether(ctx, { days: i.days })
    return {
      title: 'Items Bought Together',
      period: `Last ${r.settings.days} days (${dayjs(r.settings.from).format('D MMM YYYY')} – ${dayjs().format('D MMM YYYY')})`,
      summary: [
        { label: 'Bills analysed', value: r.billsAnalysed, type: 'int' },
        { label: 'Bills with 2+ items', value: r.billsWithTwoOrMore, type: 'int' },
        { label: 'Strong pairs found', value: r.totalPairs, type: 'int' }
      ],
      tables: [
        {
          title: 'Pairs (most common first)',
          columns: [
            { key: 'itemA', label: 'Customers who buy', type: 'text' },
            { key: 'itemB', label: 'Also buy', type: 'text' },
            { key: 'bills', label: 'Bills together', type: 'int' },
            { key: 'aAlsoB', label: '% of first item bills', type: 'pct' },
            { key: 'lift', label: 'Lift', type: 'qty' }
          ],
          rows: r.rows.map(({ bAlsoA: _b, ...x }) => x)
        }
      ],
      notes: [
        'Lift = how many times more often the two are bought together than by chance (2 = twice as often).',
        'Use strong pairs for shelf placement and combo offers.',
        r.note || ''
      ].filter(Boolean)
    }
  }
}

const builders: Record<ReportType, Builder> = {
  ...insightBuilders,
  async sales_summary(ctx, i) {
    const a = await analytics(ctx, i.start, i.end)
    const s = a.summary || {}
    const om = a.ownerMetrics || {}
    const notes: string[] = []
    if (Number(s.lines_without_cost) > 0) {
      notes.push(`${s.lines_without_cost} sale line(s) worth Rs ${fmt(s.revenue_without_cost, 'money')} had no cost price recorded, so gross profit for those items is not exact.`)
    }
    return {
      title: 'Sales & Profit Report',
      period: periodText(i.start, i.end),
      summary: [
        { label: 'Bills', value: s.total_orders || 0, type: 'int' },
        { label: 'Revenue (Rs)', value: round2(s.total_revenue), type: 'money' },
        { label: 'Discounts (Rs)', value: round2(s.total_discount), type: 'money' },
        { label: 'Average bill (Rs)', value: round2(s.avg_order_value), type: 'money' },
        { label: 'Items sold', value: round2(s.total_items_sold), type: 'qty' },
        { label: 'Cost of goods (Rs)', value: round2(s.total_cost), type: 'money' },
        { label: 'Gross profit (Rs)', value: round2(s.estimated_profit), type: 'money' },
        { label: 'Gross margin', value: num(s.profit_margin_pct) ?? 0, type: 'pct' },
        { label: 'Expenses (Rs)', value: round2(om.totalExpenses), type: 'money' },
        { label: 'Net profit (Rs)', value: round2(om.netProfit), type: 'money' },
        { label: 'Revenue vs previous period', value: num(s.revenue_growth_pct) ?? 0, type: 'pct' },
        { label: 'Damage loss at cost (Rs)', value: round2(om.damageLoss?.cost), type: 'money' }
      ],
      tables: [
        {
          title: i.start === i.end ? 'Sales by hour' : 'Sales by day',
          columns: [
            { key: 'label', label: i.start === i.end ? 'Hour' : 'Day', type: 'text' },
            { key: 'orders', label: 'Bills', type: 'int', total: true },
            { key: 'revenue', label: 'Revenue (Rs)', type: 'money', total: true }
          ],
          rows: (a.timeline || []).map((t: any) => ({ label: t.label, orders: Number(t.orders) || 0, revenue: round2(t.revenue) }))
        },
        {
          title: 'Payment methods',
          columns: [
            { key: 'method', label: 'Method', type: 'text' },
            { key: 'count', label: 'Payments', type: 'int', total: true },
            { key: 'amount', label: 'Amount (Rs)', type: 'money', total: true },
            { key: 'percent', label: 'Share', type: 'pct' }
          ],
          rows: (a.paymentBreakdown || []).map((p: any) => ({ method: p.method, count: Number(p.count) || 0, amount: round2(p.total_amount), percent: num(p.percent) }))
        },
        {
          title: 'Sales by category',
          columns: [
            { key: 'name', label: 'Category', type: 'text' },
            { key: 'qty', label: 'Qty', type: 'qty', total: true },
            { key: 'revenue', label: 'Revenue (Rs)', type: 'money', total: true }
          ],
          rows: (a.categoryBreakdown || []).map((c: any) => ({ name: c.category_name || 'Uncategorised', qty: round2(c.total_qty), revenue: round2(c.total_revenue) }))
        },
        {
          title: 'Top 10 items',
          columns: [
            { key: 'name', label: 'Item', type: 'text' },
            { key: 'qty', label: 'Qty', type: 'qty' },
            { key: 'revenue', label: 'Revenue (Rs)', type: 'money' }
          ],
          rows: (a.topProducts || []).slice(0, 10).map((p: any) => ({ name: p.product_name, qty: round2(p.total_qty), revenue: round2(p.total_revenue) }))
        },
        {
          title: 'Expenses by category',
          columns: [
            { key: 'category', label: 'Category', type: 'text' },
            { key: 'count', label: 'Entries', type: 'int', total: true },
            { key: 'amount', label: 'Amount (Rs)', type: 'money', total: true }
          ],
          rows: (om.expenseCategories || []).map((e: any) => ({ category: e.category, count: Number(e.count) || 0, amount: round2(e.total_amount) }))
        },
        {
          title: 'Cashiers',
          columns: [
            { key: 'name', label: 'Cashier', type: 'text' },
            { key: 'orders', label: 'Bills', type: 'int', total: true },
            { key: 'revenue', label: 'Revenue (Rs)', type: 'money', total: true },
            { key: 'avg', label: 'Avg bill (Rs)', type: 'money' }
          ],
          rows: (om.cashierPerformance || []).map((c: any) => ({ name: c.cashier_name || '-', orders: Number(c.orders_count) || 0, revenue: round2(c.total_revenue), avg: round2(c.avg_ticket) }))
        }
      ].filter((t) => t.rows.length > 0) as ReportTable[],
      notes
    }
  },

  async item_sales(ctx, i) {
    const a = await analytics(ctx, i.start, i.end)
    let items: any[] = a.itemBreakdown || []
    if (i.category) items = items.filter((x) => normalize(x.category_name || '').includes(normalize(i.category!)))
    items = [...items].sort((x, y) => (Number(y.total_revenue) || 0) - (Number(x.total_revenue) || 0))
    const rows = items.map((x) => {
      const revenue = round2(x.total_revenue)
      const gp = round2(x.gross_profit)
      return {
        code: x.item_code || '',
        name: x.product_name,
        category: x.category_name || '',
        qty: round2(x.total_qty),
        revenue,
        discount: round2(x.total_discount),
        avg_price: round2(x.avg_unit_price),
        avg_cost: round2(x.avg_cost_price),
        cogs: round2(x.total_cogs),
        profit: gp,
        margin: revenue ? round2((gp / revenue) * 100) : null
      }
    })
    const revenue = round2(rows.reduce((t, r) => t + r.revenue, 0))
    const profit = round2(rows.reduce((t, r) => t + r.profit, 0))
    return {
      title: 'Item-wise Sales Report',
      period: periodText(i.start, i.end) + (i.category ? ` · Category: ${i.category}` : ''),
      summary: [
        { label: 'Items sold', value: rows.length, type: 'int' },
        { label: 'Quantity', value: round2(rows.reduce((t, r) => t + r.qty, 0)), type: 'qty' },
        { label: 'Revenue (Rs)', value: revenue, type: 'money' },
        { label: 'Gross profit (Rs)', value: profit, type: 'money' },
        { label: 'Gross margin', value: revenue ? round2((profit / revenue) * 100) : 0, type: 'pct' }
      ],
      tables: [
        {
          title: 'Items (highest revenue first)',
          columns: [
            { key: 'code', label: 'Code', type: 'text' },
            { key: 'name', label: 'Item', type: 'text' },
            { key: 'category', label: 'Category', type: 'text' },
            { key: 'qty', label: 'Qty', type: 'qty', total: true },
            { key: 'revenue', label: 'Revenue', type: 'money', total: true },
            { key: 'discount', label: 'Discount', type: 'money', total: true },
            { key: 'avg_price', label: 'Avg price', type: 'money' },
            { key: 'avg_cost', label: 'Avg cost', type: 'money' },
            { key: 'cogs', label: 'Cost of goods', type: 'money', total: true },
            { key: 'profit', label: 'Gross profit', type: 'money', total: true },
            { key: 'margin', label: 'Margin', type: 'pct' }
          ],
          rows
        }
      ],
      notes: ['Amounts in Rs.']
    }
  },

  async stock_valuation(ctx, i) {
    let products = await productRepo.getByShopId(ctx.shopId)
    if (i.category) products = products.filter((p) => normalize(p.category_name || '').includes(normalize(i.category!)))
    const db = await getDatabase()
    const mins = new Map(db.query<{ product_id: string; min_quantity: number }>('SELECT product_id, min_quantity FROM inventory').map((r) => [r.product_id, Number(r.min_quantity)]))
    const rows = products.map((p) => {
      const stock = round2(p.current_stock)
      const cost = round2(p.cost_price)
      const price = round2(p.price)
      const counted = Math.max(stock, 0)
      return {
        code: p.item_code || p.barcode || '',
        name: p.name,
        category: p.category_name || '',
        unit: p.unit || '',
        stock,
        cost: cost || null,
        price,
        margin: cost && price ? round2(((price - cost) / price) * 100) : null,
        value_cost: round2(counted * cost),
        value_price: round2(counted * price),
        status: !p.track_inventory ? 'Not tracked' : stock <= 0 ? 'Out of stock' : stock <= (mins.get(p.id) ?? 5) ? 'Low' : 'OK'
      }
    })
    rows.sort((a, b) => b.value_cost - a.value_cost || a.name.localeCompare(b.name))
    const atCost = round2(rows.reduce((t, r) => t + r.value_cost, 0))
    const atPrice = round2(rows.reduce((t, r) => t + r.value_price, 0))
    // Margin only where a cost is known, otherwise items without cost count as 100% profit.
    const margin = round2(rows.filter((r) => r.cost).reduce((t, r) => t + (r.value_price - r.value_cost), 0))
    const notes = ['Values use the current cost and selling price of each product × stock on hand (negative stock counted as 0), the same as the Reports screen.']
    const noCost = rows.filter((r) => !r.cost && r.stock > 0).length
    if (noCost) {
      const noCostValue = round2(rows.filter((r) => !r.cost && r.stock > 0).reduce((t, r) => t + r.value_price, 0))
      notes.push(`${noCost} item(s) with stock have no cost price (Rs ${fmt(noCostValue, 'money')} at selling price). Their value at cost is 0 and they are left out of the potential margin. Add cost prices for a true figure.`)
    }
    return {
      title: 'Stock Valuation & Price List',
      period: `As of ${dayjs().format('D MMM YYYY, HH:mm')}` + (i.category ? ` · Category: ${i.category}` : ''),
      summary: [
        { label: 'Products', value: rows.length, type: 'int' },
        { label: 'Stock value at cost (Rs)', value: atCost, type: 'money' },
        { label: 'Stock value at selling price (Rs)', value: atPrice, type: 'money' },
        { label: 'Potential margin, items with cost (Rs)', value: margin, type: 'money' },
        { label: 'Low stock items', value: rows.filter((r) => r.status === 'Low').length, type: 'int' },
        { label: 'Out of stock items', value: rows.filter((r) => r.status === 'Out of stock').length, type: 'int' }
      ],
      tables: [
        {
          title: 'Products',
          columns: [
            { key: 'code', label: 'Code', type: 'text' },
            { key: 'name', label: 'Item', type: 'text' },
            { key: 'category', label: 'Category', type: 'text' },
            { key: 'unit', label: 'Unit', type: 'text' },
            { key: 'stock', label: 'Stock', type: 'qty' },
            { key: 'cost', label: 'Cost', type: 'money' },
            { key: 'price', label: 'Price', type: 'money' },
            { key: 'margin', label: 'Margin', type: 'pct' },
            { key: 'value_cost', label: 'Value @ cost', type: 'money', total: true },
            { key: 'value_price', label: 'Value @ price', type: 'money', total: true },
            { key: 'status', label: 'Status', type: 'text' }
          ],
          rows
        }
      ],
      notes
    }
  },

  async low_stock(ctx) {
    const rows = ((await inventoryRepo.getLowStock(ctx.shopId)) as any[]).map((r) => ({
      name: r.product_name,
      unit: r.unit || '',
      stock: round2(r.current_stock),
      min: round2(r.min_quantity),
      need: round2(Math.max(Number(r.min_quantity) - Number(r.current_stock), 0)),
      status: Number(r.current_stock) <= 0 ? 'Out of stock' : 'Low'
    }))
    return {
      title: 'Low Stock / Reorder List',
      period: `As of ${dayjs().format('D MMM YYYY, HH:mm')}`,
      summary: [
        { label: 'Items to reorder', value: rows.length, type: 'int' },
        { label: 'Out of stock', value: rows.filter((r) => r.status === 'Out of stock').length, type: 'int' }
      ],
      tables: [
        {
          title: 'Items at or below minimum stock',
          columns: [
            { key: 'name', label: 'Item', type: 'text' },
            { key: 'unit', label: 'Unit', type: 'text' },
            { key: 'stock', label: 'Stock', type: 'qty' },
            { key: 'min', label: 'Min level', type: 'qty' },
            { key: 'need', label: 'To reach min', type: 'qty' },
            { key: 'status', label: 'Status', type: 'text' }
          ],
          rows
        }
      ],
      notes: []
    }
  },

  async stock_movements(ctx, i) {
    const r = await inventoryRepo.getMovements({ shopId: ctx.shopId, productId: i.productId || undefined, types: i.types || undefined, from: i.start, to: i.end, limit: 5000 })
    const notes: string[] = []
    const events = r.totalsByType.reduce((t, x) => t + Number(x.events || 0), 0)
    if (events > r.movements.length) notes.push(`Showing the latest ${r.movements.length} of ${events} movements. Use a shorter date range for the full list.`)
    const productName = i.productId ? r.movements[0]?.productName || 'selected item' : null
    return {
      title: 'Stock Movement Report',
      period: periodText(i.start, i.end) + (productName ? ` · ${productName}` : '') + (i.types?.length ? ` · ${i.types.join(', ')}` : ''),
      summary: r.totalsByType.map((t) => ({ label: `${t.type} qty`, value: round2(t.totalQty), type: 'qty' as ColType })),
      tables: [
        {
          title: 'Totals by type',
          columns: [
            { key: 'type', label: 'Type', type: 'text' },
            { key: 'events', label: 'Entries', type: 'int', total: true },
            { key: 'qty', label: 'Quantity', type: 'qty' },
            { key: 'cost', label: 'Total cost (Rs)', type: 'money', total: true }
          ],
          rows: r.totalsByType.map((t) => ({ type: t.type, events: Number(t.events) || 0, qty: round2(t.totalQty), cost: round2(t.totalCost) }))
        },
        {
          title: 'Movements (newest first)',
          columns: [
            { key: 'time', label: 'Date / time', type: 'datetime' },
            { key: 'product', label: 'Item', type: 'text' },
            { key: 'type', label: 'Type', type: 'text' },
            { key: 'qty', label: 'Qty', type: 'qty' },
            { key: 'before', label: 'Before', type: 'qty' },
            { key: 'after', label: 'After', type: 'qty' },
            { key: 'cpu', label: 'Cost/unit', type: 'money' },
            { key: 'total', label: 'Total cost', type: 'money' },
            { key: 'supplier', label: 'Supplier', type: 'text' },
            { key: 'invoice', label: 'Invoice', type: 'text' },
            { key: 'by', label: 'By', type: 'text' },
            { key: 'note', label: 'Note', type: 'text' }
          ],
          rows: r.movements.map((m) => ({
            time: m.createdAt,
            product: m.productName,
            type: m.type,
            qty: round2(m.quantity),
            before: m.quantityBefore != null ? round2(m.quantityBefore) : null,
            after: m.quantityAfter != null ? round2(m.quantityAfter) : null,
            cpu: m.costPerUnit != null ? round2(m.costPerUnit) : null,
            total: m.totalCost != null ? round2(m.totalCost) : null,
            supplier: m.supplier || '',
            invoice: m.invoiceNo || '',
            by: m.doneBy || '',
            note: m.note || ''
          }))
        }
      ],
      notes
    }
  },

  async expenses(ctx, i) {
    const params = { shopId: ctx.shopId, from: i.start, to: i.end, category: i.category || undefined }
    const [summary, rows] = await Promise.all([expenseRepo.getSummary(params as any), expenseRepo.getAll(params as any)])
    return {
      title: 'Expense Report',
      period: periodText(i.start, i.end) + (i.category ? ` · ${i.category}` : ''),
      summary: [
        { label: 'Total (Rs)', value: round2(summary?.totalAmount), type: 'money' },
        { label: 'Entries', value: summary?.count || 0, type: 'int' },
        { label: 'Largest (Rs)', value: round2(summary?.maxAmount), type: 'money' }
      ],
      tables: [
        {
          title: 'By category',
          columns: [
            { key: 'category', label: 'Category', type: 'text' },
            { key: 'count', label: 'Entries', type: 'int', total: true },
            { key: 'total', label: 'Amount (Rs)', type: 'money', total: true }
          ],
          rows: (summary?.categoryBreakdown || []).map((c: any) => ({ category: c.category, count: Number(c.count) || 0, total: round2(c.total) }))
        },
        {
          title: 'All expenses',
          columns: [
            { key: 'date', label: 'Date', type: 'datetime' },
            { key: 'category', label: 'Category', type: 'text' },
            { key: 'description', label: 'Description', type: 'text' },
            { key: 'supplier', label: 'Supplier', type: 'text' },
            { key: 'payment', label: 'Payment', type: 'text' },
            { key: 'amount', label: 'Amount (Rs)', type: 'money', total: true },
            { key: 'by', label: 'Added by', type: 'text' }
          ],
          rows: (rows as any[]).map((e) => ({
            date: e.expenseDate,
            category: e.category,
            description: e.description || '',
            supplier: e.supplierName || '',
            payment: e.paymentMethod || '',
            amount: round2(e.amount),
            by: e.addedBy || ''
          }))
        }
      ],
      notes: []
    }
  },

  async supplier_balances(ctx, i) {
    let rows = await computeSupplierBalances(ctx)
    if (i.onlyWithBalance) rows = rows.filter((r) => r.balance_due > 0)
    return {
      title: 'Supplier Balances',
      period: `As of ${dayjs().format('D MMM YYYY, HH:mm')}` + (i.onlyWithBalance ? ' · Only suppliers with a balance' : ''),
      summary: [
        { label: 'Suppliers', value: rows.length, type: 'int' },
        { label: 'Total purchases (Rs)', value: round2(rows.reduce((t, r) => t + r.total_purchases, 0)), type: 'money' },
        { label: 'Total paid (Rs)', value: round2(rows.reduce((t, r) => t + r.total_paid, 0)), type: 'money' },
        { label: 'Owed to suppliers (Rs)', value: round2(rows.reduce((t, r) => t + r.balance_due, 0)), type: 'money' }
      ],
      tables: [
        {
          title: 'Suppliers (highest balance first)',
          columns: [
            { key: 'name', label: 'Supplier', type: 'text' },
            { key: 'phone', label: 'Phone', type: 'text' },
            { key: 'total_purchases', label: 'Purchases', type: 'money', total: true },
            { key: 'cash_purchases', label: 'Cash', type: 'money', total: true },
            { key: 'credit_purchases', label: 'Credit', type: 'money', total: true },
            { key: 'payments_made', label: 'Payments', type: 'money', total: true },
            { key: 'balance_due', label: 'Balance due', type: 'money', total: true },
            { key: 'bills', label: 'Bills', type: 'int' },
            { key: 'last_bill', label: 'Last bill', type: 'datetime' },
            { key: 'last_payment', label: 'Last payment', type: 'datetime' }
          ],
          rows: rows.map(({ id: _id, ...r }) => r)
        }
      ],
      notes: ['Amounts in Rs. Balance = total purchases − (cash purchases + payments), the same as the Suppliers screen.']
    }
  },

  async credit_customers(ctx, i) {
    let rows = await computeCreditCustomers(ctx)
    if (i.onlyWithBalance) rows = rows.filter((r) => r.balance_due > 0)
    return {
      title: 'Credit Customers',
      period: `As of ${dayjs().format('D MMM YYYY, HH:mm')}` + (i.onlyWithBalance ? ' · Only customers who owe' : ''),
      summary: [
        { label: 'Customers', value: rows.length, type: 'int' },
        { label: 'Credit given (Rs)', value: round2(rows.reduce((t, r) => t + r.total_credit, 0)), type: 'money' },
        { label: 'Repaid (Rs)', value: round2(rows.reduce((t, r) => t + r.total_repaid, 0)), type: 'money' },
        { label: 'To collect (Rs)', value: round2(rows.reduce((t, r) => t + r.balance_due, 0)), type: 'money' }
      ],
      tables: [
        {
          title: 'Customers (highest balance first)',
          columns: [
            { key: 'name', label: 'Customer', type: 'text' },
            { key: 'phone', label: 'Phone', type: 'text' },
            { key: 'credit_limit', label: 'Credit limit', type: 'money' },
            { key: 'total_credit', label: 'Credit given', type: 'money', total: true },
            { key: 'total_repaid', label: 'Repaid', type: 'money', total: true },
            { key: 'balance_due', label: 'Balance due', type: 'money', total: true },
            { key: 'credit_bills', label: 'Bills', type: 'int' },
            { key: 'last_credit_bill', label: 'Last credit bill', type: 'datetime' }
          ],
          rows: rows.map(({ id: _id, ...r }) => r)
        }
      ],
      notes: ['Amounts in Rs.']
    }
  },

  async cake_orders(ctx, i) {
    const orders = await cakeOrderRepo.getAll({ shopId: ctx.shopId, status: i.status || undefined, startDate: i.start, endDate: i.end } as any)
    const rows = (orders as any[]).map((o) => ({
      order_no: o.order_no,
      pickup: `${o.pickup_date}${o.pickup_time ? ' ' + o.pickup_time : ''}`,
      customer: o.customer_name,
      phone: o.customer_phone || '',
      cake: [o.cake_name, o.flavor].filter(Boolean).join(' · '),
      weight: num(o.weight_kg),
      total: round2(o.total_amount),
      advance: round2(o.advance_amount),
      balance: round2(o.balance_amount),
      status: o.status
    }))
    return {
      title: 'Cake Orders',
      period: 'Pickup ' + periodText(i.start, i.end) + (i.status ? ` · ${i.status}` : ''),
      summary: [
        { label: 'Orders', value: rows.length, type: 'int' },
        { label: 'Total (Rs)', value: round2(rows.reduce((t, r) => t + r.total, 0)), type: 'money' },
        { label: 'Advance received (Rs)', value: round2(rows.reduce((t, r) => t + r.advance, 0)), type: 'money' },
        { label: 'Balance to collect (Rs)', value: round2(rows.filter((r) => r.status !== 'cancelled').reduce((t, r) => t + r.balance, 0)), type: 'money' }
      ],
      tables: [
        {
          title: 'Orders by pickup date',
          columns: [
            { key: 'order_no', label: 'Order', type: 'text' },
            { key: 'pickup', label: 'Pickup', type: 'text' },
            { key: 'customer', label: 'Customer', type: 'text' },
            { key: 'phone', label: 'Phone', type: 'text' },
            { key: 'cake', label: 'Cake', type: 'text' },
            { key: 'weight', label: 'kg', type: 'qty' },
            { key: 'total', label: 'Total', type: 'money', total: true },
            { key: 'advance', label: 'Advance', type: 'money', total: true },
            { key: 'balance', label: 'Balance', type: 'money', total: true },
            { key: 'status', label: 'Status', type: 'text' }
          ],
          rows: rows.sort((a, b) => a.pickup.localeCompare(b.pickup))
        }
      ],
      notes: ['Amounts in Rs. "Balance to collect" leaves out cancelled orders.']
    }
  }
}


// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

const MAX_REPORTS = 40
const reports = new Map<string, ReportDoc>()

function remember(doc: ReportDoc) {
  reports.set(doc.id, doc)
  while (reports.size > MAX_REPORTS) reports.delete(reports.keys().next().value as string)
}

export function reportCard(doc: ReportDoc): AIReportCard {
  const main = doc.tables.find((t) => t.rows.length > 0) || doc.tables[0]
  const cols = main ? main.columns.filter((c) => c.key !== 'code' && c.key !== 'phone').slice(0, 4) : []
  return {
    id: doc.id,
    type: doc.type,
    title: doc.title,
    period: doc.period,
    generatedAt: doc.generatedAt,
    summary: doc.summary.slice(0, 6).map((s) => ({ label: s.label, value: fmt(s.value, s.type) })),
    preview: main
      ? { title: main.title, columns: cols.map((c) => c.label), rows: main.rows.slice(0, 5).map((r) => cols.map((c) => fmt(r[c.key], c.type))), totalRows: main.rows.length }
      : null,
    tables: doc.tables.map((t) => ({ title: t.title, rows: t.rows.length }))
  }
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const isNum = (t: ColType) => t !== 'text' && t !== 'datetime'

export function reportHtml(doc: ReportDoc): string {
  const tables = doc.tables
    .map((t) => {
      const totals = totalsOf(t)
      const head = t.columns.map((c) => `<th class="${isNum(c.type) ? 'n' : ''}">${esc(c.label)}</th>`).join('')
      const body = t.rows.length
        ? t.rows.map((r) => `<tr>${t.columns.map((c) => `<td class="${isNum(c.type) ? 'n' : ''}">${esc(fmt(r[c.key], c.type))}</td>`).join('')}</tr>`).join('')
        : `<tr><td colspan="${t.columns.length}" class="empty">No data for this period</td></tr>`
      const foot = totals
        ? `<tfoot><tr>${t.columns.map((c, idx) => `<td class="${isNum(c.type) ? 'n' : ''}">${c.key in totals ? esc(fmt(totals[c.key], c.type)) : idx === 0 ? 'Total' : ''}</td>`).join('')}</tr></tfoot>`
        : ''
      return `<section><h2>${esc(t.title)} <span>${t.rows.length} row${t.rows.length === 1 ? '' : 's'}</span></h2><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot}</table></section>`
    })
    .join('')
  const summary = doc.summary.length
    ? `<div class="kpis">${doc.summary.map((s) => `<div class="kpi"><div class="l">${esc(s.label)}</div><div class="v">${esc(fmt(s.value, s.type))}</div></div>`).join('')}</div>`
    : ''
  const notes = doc.notes.length ? `<div class="notes">${doc.notes.map((n) => `<div>• ${esc(n)}</div>`).join('')}</div>` : ''
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(doc.title)}</title><style>
  * { box-sizing: border-box; }
  body { font-family: 'Segoe UI', 'Noto Sans Sinhala', 'Nirmala UI', 'Iskoola Pota', Arial, sans-serif; color: #0f172a; margin: 0; font-size: 10.5px; }
  header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2.5px solid #6d28d9; padding-bottom: 10px; margin-bottom: 14px; }
  .shop { font-size: 11px; color: #64748b; font-weight: 600; letter-spacing: .3px; text-transform: uppercase; }
  h1 { margin: 2px 0 0; font-size: 20px; }
  .period { font-size: 11.5px; color: #334155; margin-top: 3px; }
  .meta { text-align: right; font-size: 9.5px; color: #64748b; line-height: 1.5; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 7px; margin-bottom: 14px; }
  .kpi { border: 1px solid #e2e8f0; border-radius: 6px; padding: 7px 9px; background: #faf9ff; }
  .kpi .l { font-size: 9px; color: #64748b; }
  .kpi .v { font-size: 13.5px; font-weight: 700; margin-top: 2px; }
  section { margin-bottom: 14px; }
  h2 { font-size: 12.5px; margin: 0 0 5px; color: #4c1d95; }
  h2 span { font-size: 9px; color: #94a3b8; font-weight: 500; margin-left: 4px; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  tfoot { display: table-row-group; }
  tr { page-break-inside: avoid; }
  th { background: #f1f5f9; text-align: left; font-size: 9.5px; padding: 5px 6px; border-bottom: 1.5px solid #cbd5e1; white-space: nowrap; }
  td { padding: 4px 6px; border-bottom: 1px solid #eef2f7; vertical-align: top; }
  tbody tr:nth-child(even) td { background: #fbfcfe; }
  .n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  tfoot td { font-weight: 700; border-top: 1.5px solid #94a3b8; background: #f8fafc; }
  .empty { text-align: center; color: #94a3b8; padding: 12px; }
  .notes { font-size: 9.5px; color: #475569; border-top: 1px dashed #cbd5e1; padding-top: 6px; margin-top: 6px; line-height: 1.5; }
</style></head><body>
<header>
  <div><div class="shop">${esc(doc.shopName)}</div><h1>${esc(doc.title)}</h1><div class="period">${esc(doc.period)}</div></div>
  <div class="meta">Generated ${esc(dayjs(doc.generatedAt).format('D MMM YYYY, HH:mm'))}<br/>by ${esc(doc.generatedBy)} · Nexi AI · Nexzt POS</div>
</header>
${summary}${tables}${notes}
</body></html>`
}

export async function writeReportPdf(doc: ReportDoc, filePath: string): Promise<void> {
  const html = reportHtml(doc)
  const wide = doc.tables.some((t) => t.columns.length > 7)
  const tmp = path.join(os.tmpdir(), `nexi-report-${doc.id}.html`)
  fs.writeFileSync(tmp, html, 'utf8')
  const win = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true } })
  try {
    await win.loadFile(tmp)
    const pdf = await win.webContents.printToPDF({
      pageSize: 'A4',
      landscape: wide,
      printBackground: true,
      margins: { top: 0.45, bottom: 0.55, left: 0.4, right: 0.4 },
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: `<div style="font-size:8px;width:100%;padding:0 28px;color:#94a3b8;display:flex;justify-content:space-between;font-family:Segoe UI,Arial"><span>${esc(doc.shopName)} · ${esc(doc.title)} · ${esc(doc.period)}</span><span>Page <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`
    })
    fs.writeFileSync(filePath, pdf)
  } finally {
    if (!win.isDestroyed()) win.destroy()
    fs.promises.unlink(tmp).catch(() => {})
  }
}

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

const NUM_FMT: Record<ColType, string | undefined> = {
  text: undefined,
  datetime: undefined,
  money: '#,##0.00',
  qty: '#,##0.###',
  int: '#,##0',
  pct: '0.0"%"'
}

function sheetName(title: string, used: Set<string>): string {
  const base = title.replace(/[\[\]:*?/\\]/g, ' ').trim().slice(0, 28) || 'Sheet'
  let name = base
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 26)} ${n}`
  used.add(name.toLowerCase())
  return name
}

function cellValue(v: unknown, type: ColType): string | number | null {
  if (v === null || v === undefined || v === '') return null
  if (type === 'text') return String(v)
  if (type === 'datetime') return fmt(v, 'datetime')
  const n = Number(v)
  return Number.isFinite(n) ? n : String(v)
}

export async function writeReportXlsx(doc: ReportDoc, filePath: string): Promise<void> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Nexzt POS · Nexi AI'
  wb.created = new Date(doc.generatedAt)
  const used = new Set<string>()
  const purple = 'FF6D28D9'

  // Summary sheet
  const ws = wb.addWorksheet(sheetName('Summary', used))
  ws.getColumn(1).width = 36
  ws.getColumn(2).width = 22
  ws.addRow([doc.shopName]).font = { bold: true, size: 11, color: { argb: 'FF64748B' } }
  ws.addRow([doc.title]).font = { bold: true, size: 16 }
  ws.addRow([doc.period]).font = { size: 11 }
  ws.addRow([`Generated ${dayjs(doc.generatedAt).format('D MMM YYYY, HH:mm')} by ${doc.generatedBy} (Nexi AI)`]).font = { size: 9, color: { argb: 'FF94A3B8' } }
  ws.addRow([])
  for (const s of doc.summary) {
    const row = ws.addRow([s.label, cellValue(s.value, s.type)])
    row.getCell(1).font = { color: { argb: 'FF475569' } }
    row.getCell(2).font = { bold: true }
    row.getCell(2).alignment = { horizontal: 'right' }
    const f = NUM_FMT[s.type]
    if (f) row.getCell(2).numFmt = f
  }
  if (doc.notes.length) {
    ws.addRow([])
    for (const n of doc.notes) ws.addRow([n]).font = { italic: true, size: 9, color: { argb: 'FF64748B' } }
  }
  if (doc.tables.length) {
    ws.addRow([])
    ws.addRow(['Sheets in this file']).font = { bold: true }
    for (const t of doc.tables) ws.addRow([t.title, `${t.rows.length} rows`])
  }

  // One sheet per table
  for (const t of doc.tables) {
    const sh = wb.addWorksheet(sheetName(t.title, used))
    sh.addRow([`${doc.title} — ${t.title}`]).font = { bold: true, size: 13 }
    sh.addRow([doc.period]).font = { size: 10, color: { argb: 'FF64748B' } }
    sh.addRow([])
    const header = sh.addRow(t.columns.map((c) => c.label))
    header.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: purple } }
      cell.alignment = { vertical: 'middle' }
    })
    t.columns.forEach((c, idx) => {
      if (isNum(c.type)) header.getCell(idx + 1).alignment = { horizontal: 'right', vertical: 'middle' }
    })
    for (const r of t.rows) sh.addRow(t.columns.map((c) => cellValue(r[c.key], c.type)))
    const totals = totalsOf(t)
    if (totals) {
      const tr = sh.addRow(t.columns.map((c, idx) => (c.key in totals ? totals[c.key] : idx === 0 ? 'Total' : null)))
      tr.font = { bold: true }
      tr.eachCell((cell) => { cell.border = { top: { style: 'thin', color: { argb: 'FF94A3B8' } } } })
    }
    t.columns.forEach((c, idx) => {
      const col = sh.getColumn(idx + 1)
      const f = NUM_FMT[c.type]
      if (f) col.numFmt = f
      const longest = Math.max(c.label.length, ...t.rows.slice(0, 500).map((r) => fmt(r[c.key], c.type).length))
      col.width = Math.min(Math.max(longest + 2, 8), 48)
    })
    sh.views = [{ state: 'frozen', ySplit: 4 }]
    if (t.rows.length) sh.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + t.rows.length, column: t.columns.length } }
  }

  await wb.xlsx.writeFile(filePath)
}

export function reportFileName(doc: ReportDoc, ext: 'pdf' | 'xlsx'): string {
  const base = `${doc.title} ${doc.period}`.replace(/[^\w\- ]+/g, ' ').replace(/\s+/g, '_').replace(/_+/g, '_').slice(0, 90)
  return `${base}.${ext}`
}

export const aiReports = {
  get: (id: string) => reports.get(id) || null,
  card: (id: string) => {
    const d = reports.get(id)
    return d ? reportCard(d) : null
  }
}

// ---------------------------------------------------------------------------
// Build (shared by the AI tool and the offline Reports tab)
// ---------------------------------------------------------------------------

const MOVEMENT_TYPES = ['IN', 'OUT', 'SALE', 'ADJUST', 'RETURN', 'DAMAGE']
const CAKE_STATUSES = ['pending', 'baking', 'ready', 'completed', 'cancelled']

const optNumber = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v))

/** Validate the request, calculate the report and keep it for download. */
export async function buildReport(input: Record<string, unknown>, ctx: AIToolContext): Promise<ReportDoc> {
  const type = String(input.report_type || '') as ReportType
  if (!REPORT_TYPES.includes(type)) throw new ToolInputError(`report_type must be one of: ${REPORT_TYPES.join(', ')}`)
  const manager = MANAGERS.includes(ctx.role)
  const salesOnly = !manager && CASHIER_SALES_REPORTS.includes(type)
  if (MANAGER_REPORTS.includes(type) && !manager && !salesOnly) {
    throw new ToolInputError(
      `The ${type} report shows cost / profit figures and is only for managers, admins and owners. ` +
        `For this user you CAN make: ${CASHIER_REPORTS.join(', ')} (sales reports without cost and profit). Offer one of those instead of refusing.`
    )
  }
  const { start, end } = dateRange(input)
  let types: string[] | null = null
  if (Array.isArray(input.movement_types) && input.movement_types.length) {
    types = input.movement_types.map((t) => String(t).toUpperCase())
    const bad = types.filter((t) => !MOVEMENT_TYPES.includes(t))
    if (bad.length) throw new ToolInputError(`Unknown movement types: ${bad.join(', ')}`)
  }
  const status = optString(input, 'status')
  if (status && !CAKE_STATUSES.includes(status)) throw new ToolInputError(`status must be one of: ${CAKE_STATUSES.join(', ')}`)

  const built = await builders[type](ctx, {
    start,
    end,
    category: optString(input, 'category') || null,
    productId: optString(input, 'product_id') || null,
    types,
    status: status || null,
    onlyWithBalance: input.only_with_balance === true,
    days: optNumber(input.days),
    leadDays: optNumber(input.lead_days),
    coverDays: optNumber(input.cover_days)
  })
  const doc: ReportDoc = {
    ...(salesOnly ? salesOnlyView(built) : built),
    id: `rpt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    type,
    shopName: ctx.shopName || 'Nexzt POS',
    generatedAt: new Date().toISOString(),
    generatedBy: ctx.userName || ctx.role
  }
  remember(doc)
  return doc
}

// ---------------------------------------------------------------------------
// Tool
// ---------------------------------------------------------------------------

export const createReport: AITool = {
  name: 'create_report',
  access: 'read',
  description:
    'Build a downloadable report (PDF and Excel) and show it in the chat as a card with download buttons. ' +
    'All figures are calculated by the system. Use when the user asks for a report, a list to print / download / share, or Excel / PDF. ' +
    'Types: sales_summary (sales, profit, payments, categories, daily totals, expenses, cashiers), item_sales (every item sold with qty, revenue, cost, profit), ' +
    'stock_valuation (all products with stock, cost, price, margin, stock value), low_stock (reorder list), stock_movements (stock in / out / sales / damage history), ' +
    'expenses, supplier_balances, credit_customers, cake_orders (by pickup date), ' +
    'and the offline models: reorder_suggestions (what to order now), dead_stock (items not selling), data_issues (price below cost, missing cost, negative stock, big discounts...), bought_together (item pairs). ' +
    'Cashiers can make sales_summary and item_sales too: the system removes cost, profit and expense figures for them, so just call the tool. ' +
    'Ask for the period if it is not clear. Dates are ignored for stock_valuation, low_stock, supplier_balances, credit_customers and the four model reports (they show the current position).',
  input_schema: {
    type: 'object',
    properties: {
      report_type: { type: 'string', enum: [...REPORT_TYPES] },
      start_date: dateField('First day (inclusive). Null = today.'),
      end_date: dateField('Last day (inclusive). Null = same as start_date.'),
      category: nullable('string', 'item_sales / stock_valuation: only this product category. expenses: exact expense category. Null = all.'),
      product_id: nullable('string', 'stock_movements: only this product (id from search_products). Null = all.'),
      movement_types: { type: ['array', 'null'], items: { type: 'string', enum: MOVEMENT_TYPES }, description: 'stock_movements: only these types. Null = all.' },
      status: { type: ['string', 'null'], enum: [...CAKE_STATUSES, null], description: 'cake_orders: only this status. Null = all.' },
      only_with_balance: nullable('boolean', 'supplier_balances / credit_customers: true = only those with money due.'),
      days: nullable('integer', 'dead_stock: days without a sale (default 30). bought_together: days of history (default 90).'),
      lead_days: nullable('integer', 'reorder_suggestions: delivery days (default 3).'),
      cover_days: nullable('integer', 'reorder_suggestions: days of stock to keep (default 7).')
    },
    required: ['report_type'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const doc = await buildReport(input, ctx)
    const card = reportCard(doc)
    ctx.emitReport?.(card)

    const main = doc.tables.find((t) => t.rows.length > 0)
    return {
      report_id: doc.id,
      title: doc.title,
      period: doc.period,
      summary: Object.fromEntries(doc.summary.map((s) => [s.label, s.value])),
      tables: doc.tables.map((t) => ({ title: t.title, rows: t.rows.length, totals: totalsOf(t) })),
      first_rows: main ? { table: main.title, rows: main.rows.slice(0, 10) } : null,
      notes: doc.notes,
      instructions:
        'The report card with "PDF" and "Excel" download buttons is now shown in the chat. In 2-4 short lines give the key figures from summary ' +
        '(and any note), then tell the user to press PDF or Excel to save it. Do not repeat the whole table.'
    }
  }
}

export const reportTools: AITool[] = [createReport]
