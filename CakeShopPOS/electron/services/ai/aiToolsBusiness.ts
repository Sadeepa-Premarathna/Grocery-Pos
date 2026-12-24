import dayjs from 'dayjs'
import { orderRepo } from '../../db/repositories/orderRepo'
import { inventoryRepo } from '../../db/repositories/inventoryRepo'
import { expenseRepo } from '../../db/repositories/expenseRepo'
import { suppliersRepo } from '../../db/repositories/suppliersRepo'
import { customersRepo } from '../../db/repositories/customersRepo'
import { cakeOrderRepo } from '../../db/repositories/cakeOrderRepo'
import {
  type AITool, type AIToolContext, MANAGERS, ToolInputError,
  optString, optInt, optEnum, optDate, round2, normalize, nullable, dateField
} from './aiToolHelpers'

/**
 * Sales, stock-movement, expense, supplier, customer and cake-order tools.
 * Figures come from the same repository functions the Reports / Suppliers /
 * Credit pages use, so the AI's numbers match what those screens show.
 */

const today = () => dayjs().format('YYYY-MM-DD')

/** Resolve start/end (defaults: today). Rejects reversed or >400-day ranges. */
export function dateRange(input: Record<string, unknown>) {
  const start = optDate(input, 'start_date') || optDate(input, 'end_date') || today()
  const end = optDate(input, 'end_date') || start
  if (end < start) throw new ToolInputError('end_date is before start_date')
  if (dayjs(end).diff(dayjs(start), 'day') > 400) throw new ToolInputError('Date range too long (max 400 days)')
  return { start, end }
}

const rangeProps = {
  start_date: dateField('First day of the period (inclusive). Null = today.'),
  end_date: dateField('Last day of the period (inclusive). Null = same as start_date.')
}

async function analytics(ctx: AIToolContext, start: string, end: string) {
  return orderRepo.getAnalytics({ shopId: ctx.shopId, period: 'custom', startDate: start, endDate: end, dateStr: end })
}

// ---------------------------------------------------------------------------
// Sales
// ---------------------------------------------------------------------------

const getSalesReport: AITool = {
  name: 'get_sales_report',
  access: 'read',
  roles: MANAGERS,
  description:
    'Business report for a date range: revenue, orders, discounts, cost of goods, gross profit, expenses, net profit, ' +
    'growth vs the previous period of equal length, payment methods, top 10 products, categories, cashier performance, ' +
    'peak hour, daily/hourly timeline, inventory value and damage losses. Use for any sales / profit / "how is business" question.',
  input_schema: {
    type: 'object',
    properties: rangeProps,
    required: ['start_date', 'end_date'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const { start, end } = dateRange(input)
    const a: any = await analytics(ctx, start, end)
    const s = a.summary || {}
    const om = a.ownerMetrics || {}
    return {
      period: { start, end },
      summary: {
        orders: s.total_orders,
        revenue: round2(s.total_revenue),
        discounts: round2(s.total_discount),
        average_bill: round2(s.avg_order_value),
        items_sold: round2(s.total_items_sold),
        cost_of_goods: round2(s.total_cost),
        gross_profit: round2(s.estimated_profit),
        gross_margin_percent: s.profit_margin_pct,
        revenue_without_cost_price: round2(s.revenue_without_cost),
        sale_lines_without_cost_price: s.lines_without_cost,
        previous_period_revenue: round2(s.prev_revenue),
        previous_period_orders: s.prev_orders,
        revenue_growth_percent: s.revenue_growth_pct,
        orders_growth_percent: s.orders_growth_pct
      },
      expenses_and_net: {
        total_expenses: round2(om.totalExpenses),
        net_profit: round2(om.netProfit),
        net_margin_percent: om.netProfitMargin,
        expense_categories: (om.expenseCategories || []).map((e: any) => ({ category: e.category, amount: round2(e.total_amount), count: e.count }))
      },
      payment_methods: (a.paymentBreakdown || []).map((p: any) => ({ method: p.method, amount: round2(p.total_amount), count: p.count, percent: p.percent })),
      top_products: (a.topProducts || []).slice(0, 10).map((p: any) => ({ name: p.product_name, qty: round2(p.total_qty), revenue: round2(p.total_revenue) })),
      categories: (a.categoryBreakdown || []).map((c: any) => ({ name: c.category_name, qty: round2(c.total_qty), revenue: round2(c.total_revenue) })),
      cashiers: (om.cashierPerformance || []).map((c: any) => ({ name: c.cashier_name, orders: c.orders_count, revenue: round2(c.total_revenue), avg_bill: round2(c.avg_ticket) })),
      peak: a.peakSlot || null,
      timeline: (a.timeline || []).map((t: any) => ({ label: t.label, revenue: round2(t.revenue), orders: t.orders })),
      inventory_value: om.inventoryValuation
        ? {
            products: om.inventoryValuation.totalProducts,
            stock_at_cost: round2(om.inventoryValuation.totalCostValue),
            stock_at_selling_price: round2(om.inventoryValuation.totalRetailValue),
            potential_margin: round2(om.inventoryValuation.potentialMarginValue),
            low_stock_count: om.inventoryValuation.lowStockCount,
            out_of_stock_count: om.inventoryValuation.outOfStockCount
          }
        : null,
      damage_loss: om.damageLoss ? { cost: round2(om.damageLoss.cost), qty: round2(om.damageLoss.quantity), events: om.damageLoss.events } : null,
      cash_drawer: om.cashDrawer
        ? {
            opening_float: round2(om.cashDrawer.openingFloat),
            cash_sales: round2(om.cashDrawer.cashSales),
            cash_expenses: round2(om.cashDrawer.cashExpenses),
            estimated_cash_in_drawer: round2(om.cashDrawer.netCashEstimated)
          }
        : null
    }
  }
}

const getItemSales: AITool = {
  name: 'get_item_sales',
  access: 'read',
  roles: MANAGERS,
  description:
    'Per-item sales performance for a date range: quantity sold, revenue, discounts, average selling and cost price, ' +
    'cost of goods and gross profit per product. Filter by product name / code, sort by revenue, quantity or profit. ' +
    'Use for "how many X did we sell", "best / worst sellers", "most profitable items".',
  input_schema: {
    type: 'object',
    properties: {
      ...rangeProps,
      product_query: nullable('string', 'Only items whose name or code contains this text. Null = all items.'),
      sort_by: { type: ['string', 'null'], enum: ['revenue', 'quantity', 'profit', 'least_quantity', null], description: 'Default revenue.' },
      limit: nullable('integer', 'Max items, 1-100. Default 20.')
    },
    required: ['start_date', 'end_date', 'product_query', 'sort_by', 'limit'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const { start, end } = dateRange(input)
    const q = optString(input, 'product_query')
    const sortBy = optEnum(input, 'sort_by', ['revenue', 'quantity', 'profit', 'least_quantity'] as const, 'revenue')
    const limit = optInt(input, 'limit', 1, 100, 20)
    const a: any = await analytics(ctx, start, end)
    let items: any[] = a.itemBreakdown || []
    if (q) {
      const n = normalize(q)
      items = items.filter((i) => normalize(`${i.product_name || ''} ${i.item_code || ''}`).includes(n))
    }
    const key = { revenue: 'total_revenue', quantity: 'total_qty', profit: 'gross_profit', least_quantity: 'total_qty' }[sortBy]
    items = [...items].sort((x, y) => (sortBy === 'least_quantity' ? 1 : -1) * ((Number(x[key]) || 0) - (Number(y[key]) || 0)))
    return {
      period: { start, end },
      matching_items: items.length,
      items: items.slice(0, limit).map((i) => ({
        product_id: i.product_id,
        name: i.product_name,
        item_code: i.item_code || null,
        category: i.category_name || null,
        qty_sold: round2(i.total_qty),
        revenue: round2(i.total_revenue),
        discount: round2(i.total_discount),
        avg_selling_price: round2(i.avg_unit_price),
        avg_cost_price: round2(i.avg_cost_price),
        cost_of_goods: round2(i.total_cogs),
        gross_profit: round2(i.gross_profit)
      }))
    }
  }
}

const getDailySummary: AITool = {
  name: 'get_daily_sales_summary',
  access: 'read',
  description: 'Quick sales total for ONE day: number of bills, revenue, discounts, average bill and payment method totals. Available to all staff.',
  input_schema: {
    type: 'object',
    properties: { date: dateField('The day. Null = today.') },
    required: ['date'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const date = optDate(input, 'date') || today()
    const r: any = await orderRepo.getDailySummary(ctx.shopId, date)
    const s = r.summary || {}
    return {
      date,
      bills: s.total_orders || 0,
      revenue: round2(s.total_revenue),
      discounts: round2(s.total_discount),
      average_bill: round2(s.avg_order_value),
      payment_methods: (r.paymentBreakdown || []).map((p: any) => ({ method: p.method, amount: round2(p.total_amount) }))
    }
  }
}

const getOrders: AITool = {
  name: 'get_orders',
  access: 'read',
  description: 'List bills (orders) for one day, newest first, with their items and payments. Can look up one bill by its order number.',
  input_schema: {
    type: 'object',
    properties: {
      date: dateField('The day. Null = today.'),
      order_no: nullable('string', 'Find a specific bill by order number (partial match).'),
      limit: nullable('integer', 'Max bills, 1-50. Default 15.')
    },
    required: ['date', 'order_no', 'limit'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const date = optDate(input, 'date') || today()
    const orderNo = optString(input, 'order_no')
    const limit = optInt(input, 'limit', 1, 50, 15)
    let orders: any[] = await orderRepo.getByShop(ctx.shopId, orderNo ? 1000 : limit, date)
    if (orderNo) orders = orders.filter((o) => String(o.orderNo || '').toLowerCase().includes(orderNo.toLowerCase()))
    return {
      date,
      bills_found: orders.length,
      bills: orders.slice(0, limit).map((o) => ({
        order_no: o.orderNo,
        time: o.createdAt,
        cashier: o.cashierName || null,
        status: o.status,
        subtotal: round2(o.subtotal),
        discount: round2(o.discountAmount),
        total: round2(o.totalAmount),
        items: (o.items || []).map((i: any) => ({ name: i.productName, qty: round2(i.quantity), unit_price: round2(i.unitPrice), line_total: round2(i.subtotal) })),
        payments: (o.payments || []).map((p: any) => ({ method: p.method, amount: round2(p.amount) }))
      }))
    }
  }
}

// ---------------------------------------------------------------------------
// Stock movements
// ---------------------------------------------------------------------------

const MOVEMENT_TYPES = ['IN', 'OUT', 'SALE', 'ADJUST', 'RETURN', 'DAMAGE'] as const

const getStockMovements: AITool = {
  name: 'get_stock_movements',
  access: 'read',
  description:
    'Stock history: how much stock came IN (purchases / GRN), went out as SALE, OUT, DAMAGE, RETURN or was ADJUSTed, ' +
    'for one product or all products, in a date range. Returns totals per type plus the latest movements with supplier, ' +
    'invoice, cost and before/after quantities. Use product_id from search_products.',
  input_schema: {
    type: 'object',
    properties: {
      product_id: nullable('string', 'Only this product. Null = all products.'),
      types: {
        type: ['array', 'null'],
        items: { type: 'string', enum: [...MOVEMENT_TYPES] },
        description: 'Only these movement types. Null = all types.'
      },
      ...rangeProps,
      limit: nullable('integer', 'Max movement rows, 1-100. Default 30.')
    },
    required: ['product_id', 'types', 'start_date', 'end_date', 'limit'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const productId = optString(input, 'product_id')
    const rawTypes = input.types
    let types: string[] | undefined
    if (Array.isArray(rawTypes) && rawTypes.length) {
      types = rawTypes.map(String)
      const bad = types.filter((t) => !MOVEMENT_TYPES.includes(t as any))
      if (bad.length) throw new ToolInputError(`Unknown movement types: ${bad.join(', ')}`)
    }
    // Movements default to the last 30 days when no range is given.
    const hasRange = input.start_date != null || input.end_date != null
    const { start, end } = hasRange ? dateRange(input) : { start: dayjs().subtract(29, 'day').format('YYYY-MM-DD'), end: today() }
    const limit = optInt(input, 'limit', 1, 100, 30)
    const r = await inventoryRepo.getMovements({ shopId: ctx.shopId, productId, types, from: start, to: end, limit })
    return {
      period: { start, end },
      totals_by_type: r.totalsByType.map((t) => ({ type: t.type, events: t.events, total_qty: round2(t.totalQty), total_cost: round2(t.totalCost) })),
      latest_movements: r.movements.map((m) => ({
        time: m.createdAt,
        product: m.productName,
        type: m.type,
        qty: round2(m.quantity),
        stock_before: round2(m.quantityBefore),
        stock_after: round2(m.quantityAfter),
        cost_per_unit: m.costPerUnit != null ? round2(m.costPerUnit) : null,
        total_cost: m.totalCost != null ? round2(m.totalCost) : null,
        supplier: m.supplier,
        invoice_no: m.invoiceNo,
        payment: m.paymentMethod,
        note: m.note,
        done_by: m.doneBy
      }))
    }
  }
}

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------

const getExpenses: AITool = {
  name: 'get_expenses',
  access: 'read',
  description: 'Shop expenses in a date range: total, count, breakdown by category, and the latest expense entries. Optional category or text filter.',
  input_schema: {
    type: 'object',
    properties: {
      ...rangeProps,
      category: nullable('string', 'Exact expense category name. Null = all.'),
      search: nullable('string', 'Text to search in description, supplier or invoice.'),
      limit: nullable('integer', 'Max entries, 1-100. Default 20.')
    },
    required: ['start_date', 'end_date', 'category', 'search', 'limit'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const { start, end } = dateRange(input)
    const category = optString(input, 'category')
    const search = optString(input, 'search')
    const limit = optInt(input, 'limit', 1, 100, 20)
    const params = { shopId: ctx.shopId, from: start, to: end, category, search }
    const [summary, rows] = await Promise.all([expenseRepo.getSummary(params), expenseRepo.getAll(params)])
    return {
      period: { start, end },
      total: round2(summary?.totalAmount),
      count: summary?.count || 0,
      largest: round2(summary?.maxAmount),
      by_category: (summary?.categoryBreakdown || []).map((c: any) => ({ category: c.category, total: round2(c.total), count: c.count })),
      entries: rows.slice(0, limit).map((e: any) => ({
        date: e.expenseDate,
        category: e.category,
        description: e.description,
        amount: round2(e.amount),
        payment: e.paymentMethod,
        supplier: e.supplierName,
        added_by: e.addedBy
      }))
    }
  }
}

// ---------------------------------------------------------------------------
// Suppliers (same balance rules as SuppliersPage)
// ---------------------------------------------------------------------------

const getSupplierBalances: AITool = {
  name: 'get_supplier_balances',
  access: 'read',
  description:
    'Suppliers with their account totals: total purchases, cash vs credit purchases, total paid, balance due (what the shop still owes), ' +
    'bill count, last bill and last payment dates. Optional name filter. Balances use the same rules as the Suppliers screen.',
  input_schema: {
    type: 'object',
    properties: {
      name_query: nullable('string', 'Only suppliers whose name contains this text.'),
      only_with_balance: nullable('boolean', 'True = only suppliers the shop still owes money to.')
    },
    required: ['name_query', 'only_with_balance'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const q = optString(input, 'name_query')
    const onlyDue = input.only_with_balance === true
    let rows = await computeSupplierBalances(ctx)
    if (q) rows = rows.filter((r) => normalize(r.name).includes(normalize(q)))
    if (onlyDue) rows = rows.filter((r) => r.balance_due > 0)
    return {
      suppliers: rows.length,
      total_owed_to_suppliers: round2(rows.reduce((t, r) => t + r.balance_due, 0)),
      list: rows.slice(0, 50)
    }
  }
}

/** Every supplier with purchase / payment totals, highest balance first. */
export async function computeSupplierBalances(ctx: AIToolContext) {
    const [suppliers, purchases, payments] = await Promise.all([
      suppliersRepo.getAll(),
      inventoryRepo.getStockPurchases({ shopId: ctx.shopId }),
      suppliersRepo.getPayments({ shopId: ctx.shopId })
    ])

    type Stat = { totalPurchases: number; cash: number; credit: number; direct: number; bills: Set<string>; lastBill?: string; lastPay?: string }
    const stats = new Map<string, Stat>()
    const get = (id: string) => {
      let s = stats.get(id)
      if (!s) stats.set(id, (s = { totalPurchases: 0, cash: 0, credit: 0, direct: 0, bills: new Set() }))
      return s
    }

    for (const p of purchases as any[]) {
      let supId = p.supplierId
      if (!supId) supId = suppliers.find((s: any) => s.name.toLowerCase() === String(p.supplierName || '').toLowerCase())?.id
      if (!supId) continue
      const s = get(supId)
      const cost = Number(p.totalCost) || Number(p.quantity) * Number(p.costPerUnit) || 0
      s.totalPurchases += cost
      if (String(p.paymentMethod || 'CASH').toUpperCase() === 'CREDIT') s.credit += cost
      else s.cash += cost
      s.bills.add(p.invoiceNo && String(p.invoiceNo).trim() ? String(p.invoiceNo).trim() : `BILL-${dayjs(p.createdAt).format('YYYYMMDD-HHmm')}`)
      if (!s.lastBill || dayjs(p.createdAt).isAfter(dayjs(s.lastBill))) s.lastBill = p.createdAt
    }
    for (const pay of payments as any[]) {
      if (!pay.supplierId) continue
      const s = get(pay.supplierId)
      s.direct += Number(pay.amount) || 0
      if (!s.lastPay || dayjs(pay.paymentDate).isAfter(dayjs(s.lastPay))) s.lastPay = pay.paymentDate
    }

    const rows = suppliers.map((sup: any) => {
      const s = stats.get(sup.id) || { totalPurchases: 0, cash: 0, credit: 0, direct: 0, bills: new Set<string>() }
      const totalPurchases = round2(s.totalPurchases)
      const totalPaid = round2(s.cash + s.direct)
      const diff = totalPurchases - totalPaid
      return {
        id: sup.id,
        name: sup.name,
        phone: sup.phone || null,
        total_purchases: totalPurchases,
        cash_purchases: round2(s.cash),
        credit_purchases: round2(s.credit),
        payments_made: round2(s.direct),
        total_paid: totalPaid,
        balance_due: diff > 0.01 ? round2(diff) : 0,
        bills: s.bills.size,
        last_bill: (s as Stat).lastBill || null,
        last_payment: (s as Stat).lastPay || null
      }
    })
    rows.sort((a, b) => b.balance_due - a.balance_due)
    return rows
}

// ---------------------------------------------------------------------------
// Credit customers (same balance rules as CreditCustomersPage)
// ---------------------------------------------------------------------------

const getCreditCustomers: AITool = {
  name: 'get_credit_customers',
  access: 'read',
  description:
    'Credit (debt) customers with total credit given, total repaid and balance due (what they still owe the shop), plus credit limit and bill count. ' +
    'Optional name / phone filter. Same rules as the Credit Customers screen.',
  input_schema: {
    type: 'object',
    properties: {
      query: nullable('string', 'Only customers whose name or phone contains this text.'),
      only_with_balance: nullable('boolean', 'True = only customers who still owe money.')
    },
    required: ['query', 'only_with_balance'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const q = optString(input, 'query')
    const onlyDue = input.only_with_balance === true
    let rows = await computeCreditCustomers(ctx)
    if (q) {
      const n = normalize(q)
      rows = rows.filter((r) => normalize(`${r.name} ${r.phone || ''}`).includes(n))
    }
    if (onlyDue) rows = rows.filter((r) => r.balance_due > 0)
    return {
      customers: rows.length,
      total_to_collect: round2(rows.reduce((t, r) => t + r.balance_due, 0)),
      list: rows.slice(0, 50)
    }
  }
}

/** Every credit customer with credit given / repaid, highest balance first. */
export async function computeCreditCustomers(ctx: AIToolContext) {
    const [customers, orders, payments] = await Promise.all([
      customersRepo.getAll(ctx.shopId),
      customersRepo.getCreditOrders({ shopId: ctx.shopId }),
      customersRepo.getPayments({ shopId: ctx.shopId })
    ])
    const stats = new Map<string, { credit: number; paid: number; bills: number; lastBill?: string }>()
    const get = (id: string) => {
      let s = stats.get(id)
      if (!s) stats.set(id, (s = { credit: 0, paid: 0, bills: 0 }))
      return s
    }
    for (const o of orders as any[]) {
      let custId = o.customerId
      if (!custId && o.customerName) custId = customers.find((c: any) => c.name.toLowerCase() === String(o.customerName).toLowerCase())?.id
      if (!custId) continue
      const s = get(custId)
      s.credit += Number(o.creditAmount) || Number(o.totalAmount) || 0
      s.bills += 1
      if (!s.lastBill || dayjs(o.createdAt).isAfter(dayjs(s.lastBill))) s.lastBill = o.createdAt
    }
    for (const p of payments as any[]) {
      if (p.customerId) get(p.customerId).paid += Number(p.amount) || 0
    }
    const rows = customers.map((c: any) => {
      const s = stats.get(c.id) || { credit: 0, paid: 0, bills: 0 }
      const credit = round2(s.credit)
      const paid = round2(s.paid)
      const diff = credit - paid
      return {
        id: c.id,
        name: c.name,
        phone: c.phone || null,
        credit_limit: round2(c.creditLimit),
        total_credit: credit,
        total_repaid: paid,
        balance_due: diff > 0.01 ? round2(diff) : 0,
        credit_bills: s.bills,
        last_credit_bill: (s as any).lastBill || null
      }
    })
    rows.sort((a, b) => b.balance_due - a.balance_due)
    return rows
}

// ---------------------------------------------------------------------------
// Cake orders
// ---------------------------------------------------------------------------

const getCakeOrders: AITool = {
  name: 'get_cake_orders',
  access: 'read',
  description:
    'Custom cake orders: customer, cake, weight, pickup date/time, total, advance, balance, payment and order status. ' +
    'Filter by status and pickup date range. Also returns overall counts.',
  input_schema: {
    type: 'object',
    properties: {
      status: { type: ['string', 'null'], enum: ['pending', 'baking', 'ready', 'completed', 'cancelled', null], description: 'Null = all statuses.' },
      start_date: dateField('Pickup date from. Null = no lower limit.'),
      end_date: dateField('Pickup date to. Null = no upper limit.'),
      search: nullable('string', 'Customer name, phone, cake name or order number.'),
      limit: nullable('integer', 'Max orders, 1-50. Default 20.')
    },
    required: ['status', 'start_date', 'end_date', 'search', 'limit'],
    additionalProperties: false
  },
  run: async (input, ctx) => {
    const status = optString(input, 'status')
    const startDate = optDate(input, 'start_date')
    const endDate = optDate(input, 'end_date')
    const search = optString(input, 'search')
    const limit = optInt(input, 'limit', 1, 50, 20)
    const [orders, summary] = await Promise.all([
      cakeOrderRepo.getAll({ shopId: ctx.shopId, status, startDate, endDate, search }),
      cakeOrderRepo.getSummary(ctx.shopId)
    ])
    return {
      overall: summary,
      matching_orders: orders.length,
      orders: orders.slice(0, limit).map((o) => ({
        order_no: o.order_no,
        customer: o.customer_name,
        phone: o.customer_phone,
        cake: o.cake_name,
        flavor: o.flavor || null,
        weight_kg: o.weight_kg,
        wording: o.wording || null,
        pickup: `${o.pickup_date}${o.pickup_time ? ' ' + o.pickup_time : ''}`,
        total: round2(o.total_amount),
        advance: round2(o.advance_amount),
        balance: round2(o.balance_amount),
        payment_status: o.payment_status,
        status: o.status
      }))
    }
  }
}

export const businessTools: AITool[] = [
  getSalesReport,
  getItemSales,
  getDailySummary,
  getOrders,
  getStockMovements,
  getExpenses,
  getSupplierBalances,
  getCreditCustomers,
  getCakeOrders
]
