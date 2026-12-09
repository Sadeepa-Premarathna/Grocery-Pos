import React, { useState, useEffect, useMemo, useRef, useDeferredValue } from 'react'

type ItemSortKey = 'revenue' | 'qty' | 'profit' | 'margin' | 'name' | 'code' | 'category' | 'price' | 'cogs'

/** Lower-case, trim and collapse spaces so "  Big   ONION " matches "big onion". */
const normalizeSearchText = (value: unknown): string =>
  String(value ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()

/** Quantities like 1.8900000000000001 → "1.89"; whole numbers stay whole. */
const formatReportQty = (value: unknown): string => {
  const n = Number(value) || 0
  return Number.isInteger(n) ? n.toLocaleString() : (Math.round(n * 1000) / 1000).toLocaleString(undefined, { maximumFractionDigits: 3 })
}
import {
  BarChart3,
  Calendar,
  Banknote,
  TrendingUp,
  CreditCard,
  Building2,
  DollarSign,
  Receipt,
  ArrowUpRight,
  ArrowDownRight,
  Sparkles,
  Download,
  Printer,
  ChevronLeft,
  ChevronRight,
  Award,
  Layers,
  CalendarDays,
  CalendarRange,
  Clock,
  Crown,
  Package,
  Search,
  Filter,
  Wallet,
  Users,
  Monitor,
  AlertTriangle,
  TrendingDown,
  ShieldCheck,
  Coins,
  FileText
} from 'lucide-react'
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip
} from 'recharts'
import { useAppStore } from '../../store/appStore'
import { formatCurrency, formatDateTime } from '../../lib/formatters'
import dayjs from 'dayjs'
import { reportsApi } from '../../api/reportsApi'
import { RefreshButton } from '../../components/RefreshButton'
import { OpeningFloatModal } from '../../components/OpeningFloatModal'
import { AnalyticsDetailModal, DetailModalType } from './AnalyticsDetailModal'
import { ReportGeneratorModal } from './ReportGeneratorModal'
import { supabase } from '../../lib/supabase'
import { Dropdown, message } from 'antd'
import { downloadCsv, money, qty, pct, csvDate, csvTime, CsvRow } from '../../lib/csvExport'

export type PeriodType = 'daily' | 'weekly' | 'monthly' | 'custom'

export interface BranchMetric {
  shopId: string
  shopName: string
  branchCode: string
  address?: string
  phone?: string
  totalOrders: number
  totalRevenue: number
  avgTicket: number
  costOfGoods: number
  grossProfit: number
  grossProfitMargin: number
  totalExpenses: number
  netProfit: number
  netProfitMargin: number
  openingFloat?: number
  cashSales: number
  cashExpenses: number
  netCashInDrawer: number
  totalProducts: number
  inventoryCostValue: number
  inventoryRetailValue: number
  lowStockCount: number
}

interface AnalyticsState {
  period: PeriodType
  startDate: string
  endDate: string
  summary: {
    total_orders: number
    total_revenue: number
    total_subtotal: number
    total_discount: number
    total_tax: number
    avg_order_value: number
    net_revenue: number
    total_cost: number
    estimated_profit: number
    profit_margin_pct: number
    total_items_sold: number
    revenue_without_cost?: number
    lines_without_cost?: number
    revenue_growth_pct: number
    orders_growth_pct: number
    prev_revenue: number
    prev_orders: number
  }
  timeline: Array<{
    label: string
    date?: string
    hour?: string
    revenue: number
    orders: number
    discount: number
    avgTicket: number
  }>
  paymentBreakdown: Array<{
    method: string
    total_amount: number
    count: number
    percent: number
  }>
  topProducts: Array<{
    product_name: string
    total_qty: number
    total_revenue: number
  }>
  categoryBreakdown: Array<{
    category_name: string
    color: string
    total_qty: number
    total_revenue: number
  }>
  itemBreakdown?: Array<{
    product_id: string
    product_name: string
    item_code: string
    category_name: string
    avg_unit_price: number
    avg_cost_price: number
    total_qty: number
    total_discount: number
    total_revenue: number
    total_cogs: number
    gross_profit: number
    margin_pct: number
    revenue_share_pct: number
  }>
  ownerMetrics?: {
    grossProfit: number
    grossProfitMargin: number
    totalExpenses: number
    netProfit: number
    netProfitMargin: number
    expenseCategories: Array<{ category: string; total_amount: number; count: number }>
    cashierPerformance: Array<{ cashier_name: string; orders_count: number; total_revenue: number; total_discount: number; avg_ticket: number }>
    terminalPerformance: Array<{ terminal_id: string; orders_count: number; total_revenue: number }>
    inventoryValuation: {
      totalProducts: number
      totalCostValue: number
      totalRetailValue: number
      potentialMarginValue: number
      lowStockCount: number
      outOfStockCount: number
    }
    damageLoss: {
      cost: number
      quantity: number
      events: number
    }
    cashDrawer: {
      openingFloat?: number
      cashSales: number
      cashExpenses: number
      netCashEstimated: number
      sessions?: Array<{
        id: string
        session_date: string
        terminal_id: string
        cashier_name: string
        opening_float: number
        notes: string
        shop_id: string
        created_at: string
      }>
    }
    detailedExpenses?: Array<{
      id: string
      category: string
      description: string
      amount: number
      expense_date: string
      added_by: string
      payment_method: string
      notes: string
    }>
    lowStockList?: Array<{
      id: string
      product_name: string
      item_code: string
      category_name: string
      current_stock: number
      min_quantity: number
      cost_price: number
      price: number
      unit: string
    }>
    damageLossList?: Array<{
      id: string
      product_name: string
      quantity: number
      cost_per_unit: number
      total_cost: number
      note: string
      created_at: string
    }>
    branchBreakdown?: BranchMetric[]
  }
  branchBreakdown?: BranchMetric[]
  peakSlot: { label: string; revenue: number; orders: number } | null
  recentOrders: Array<{
    id: string
    order_no: string
    created_at: string
    total_amount: number
    discount_amount: number
    status: string
    items_count: number
    payment_method: string
    subtotal?: number
    tax_amount?: number
    cashier_name?: string
    terminal_id?: string
  }>
}

const PAYMENT_COLORS: Record<string, string> = {
  CASH: '#16a34a',
  CARD: '#0f172a',
  TRANSFER: '#334155',
  MIXED: '#d97706'
}

const PAYMENT_ICONS: Record<string, React.ReactNode> = {
  CASH: <Banknote size={15} color="#16a34a" />,
  CARD: <CreditCard size={15} color="#0f172a" />,
  TRANSFER: <Building2 size={15} color="#334155" />,
  MIXED: <Layers size={15} color="#d97706" />
}

const CATEGORY_PALETTE = ['#16a34a', '#0f172a', '#059669', '#334155', '#15803d', '#475569', '#d97706', '#64748b']

export const ReportsPage: React.FC = () => {
  const currentShop = useAppStore((state) => state.currentShop)
  const currentUser = useAppStore((state) => state.currentUser)
  const currentTerminalId = useAppStore((state) => state.currentTerminalId)
  const isOwnerOrAdmin = currentUser?.role === 'owner' || currentUser?.role === 'admin'
  const [viewMode, setViewMode] = useState<'store' | 'owner'>(() => (isOwnerOrAdmin ? 'owner' : 'store'))
  const SINGLE_SHOP_ID = 'b0000000-0000-0000-0000-000000000001'
  const [period, setPeriod] = useState<PeriodType>('daily')
  const [selectedDate, setSelectedDate] = useState<string>(dayjs().format('YYYY-MM-DD'))
  const [customStartDate, setCustomStartDate] = useState<string>(dayjs().subtract(7, 'day').format('YYYY-MM-DD'))
  const [customEndDate, setCustomEndDate] = useState<string>(dayjs().format('YYYY-MM-DD'))
  const [chartMode, setChartMode] = useState<'revenue' | 'orders' | 'both'>('revenue')
  const [tableTab, setTableTab] = useState<'items' | 'orders'>('items')
  const [itemSearch, setItemSearch] = useState('')
  const [itemCategoryFilter, setItemCategoryFilter] = useState('ALL')
  const [itemSortKey, setItemSortKey] = useState<ItemSortKey>('revenue')
  const [itemSortDir, setItemSortDir] = useState<'asc' | 'desc'>('desc')
  // Keeps typing smooth: the (large) item table filters on a deferred copy of the search text
  const deferredItemSearch = useDeferredValue(itemSearch)

  /** Click a sort pill/column: first click sorts (numbers high→low, text A→Z), clicking again reverses. */
  const handleItemSort = (key: ItemSortKey) => {
    if (key === itemSortKey) {
      setItemSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))
    } else {
      setItemSortKey(key)
      setItemSortDir(key === 'name' || key === 'category' || key === 'code' ? 'asc' : 'desc')
    }
  }
  const [loading, setLoading] = useState<boolean>(false)
  const [analytics, setAnalytics] = useState<AnalyticsState | null>(null)
  const [detailModal, setDetailModal] = useState<DetailModalType>(null)
  const [showReportGen, setShowReportGen] = useState<boolean>(false)
  const [showFloatModal, setShowFloatModal] = useState<boolean>(false)
  const [todayTerminalFloat, setTodayTerminalFloat] = useState<number>(0)
  const lastCloudSyncRef = useRef<number>(0)

  useEffect(() => {
    if (isOwnerOrAdmin) {
      setViewMode('owner')
    }
  }, [isOwnerOrAdmin])

  const loadTodayTerminalFloat = async () => {
    try {
      const api = (window as any).electronAPI
      if (!api?.getTodayCashSession) return
      const session = await api.getTodayCashSession({
        terminalId: currentTerminalId || 'T1',
        shopId: currentShop?.id
      })
      setTodayTerminalFloat(Number(session?.openingFloat) || 0)
    } catch {}
  }

  // Fetch real analytics data from Local Electron DB or Backend API
  const loadAnalytics = async (forceCloudSync = false) => {
    const shopId = SINGLE_SHOP_ID
    setLoading(true)
    try {
      // 1. First priority: Direct Local SQLite Query via Electron IPC (Offline-first & 100% Real-Time)
      if (window.electronAPI?.dbQuery) {
        const queryParams = {
          shopId,
          period,
          dateStr: selectedDate,
          startDate: period === 'custom' ? customStartDate : undefined,
          endDate: period === 'custom' ? customEndDate : undefined
        }
        const localReport = await window.electronAPI.dbQuery('db:get-analytics', queryParams)

        // Desktop mode: the local POS database is the single source of truth.
        setAnalytics(localReport || generateEmptyAnalytics(period, selectedDate, customStartDate, customEndDate))
        await loadTodayTerminalFloat()

        // Pull latest cloud cash_sessions / orders from Supabase so Owner sees cashier updates immediately
        const now = Date.now()
        if (
          (window as any).electronAPI?.triggerSync &&
          (forceCloudSync || now - lastCloudSyncRef.current > 10000)
        ) {
          lastCloudSyncRef.current = now
          ;(window as any).electronAPI
            .triggerSync()
            .then(async () => {
              const refreshedReport = await window.electronAPI!.dbQuery('db:get-analytics', queryParams)
              if (refreshedReport) {
                setAnalytics(refreshedReport)
              }
              await loadTodayTerminalFloat()
            })
            .catch(() => {})
        }
        return
      }

      // 2. Fallback to Backend REST API (if in Web Browser mode)
      let backendPeriod: 'daily' | 'weekly' | 'monthly' = 'daily'
      if (period === 'weekly') backendPeriod = 'weekly'
      if (period === 'monthly') backendPeriod = 'monthly'

      const backendReport = await reportsApi.getSalesReport(backendPeriod, selectedDate)

      if (backendReport) {
        const mappedTimeline = (backendReport.dailyBreakdown || []).map((db) => ({
          label: db.date,
          date: db.date,
          revenue: db.sales || 0,
          orders: db.orderCount || 0,
          discount: 0,
          avgTicket: db.orderCount > 0 ? Math.round(db.sales / db.orderCount) : 0
        }))

        const mappedTopProducts = (backendReport.topProducts || []).map((tp) => ({
          product_name: tp.productName,
          total_qty: tp.quantitySold,
          total_revenue: tp.revenue
        }))

        const mappedPayments = backendReport.paymentBreakdown ? [
          {
            method: 'CASH',
            total_amount: backendReport.paymentBreakdown.cashAmount || 0,
            count: backendReport.paymentBreakdown.cashCount || 0,
            percent: backendReport.paymentBreakdown.cashPercentage || 0
          },
          {
            method: 'CARD',
            total_amount: backendReport.paymentBreakdown.cardAmount || 0,
            count: backendReport.paymentBreakdown.cardCount || 0,
            percent: backendReport.paymentBreakdown.cardPercentage || 0
          }
        ].filter(p => p.count > 0 || p.total_amount > 0) : []

        const mappedCategories = (backendReport.categoryBreakdown || []).map((cb, idx) => ({
          category_name: cb.categoryName,
          color: ['#0f172a', '#334155', '#475569', '#64748b', '#0f766e', '#0d9488', '#059669', '#15803d'][idx % 8],
          total_qty: cb.quantitySold,
          total_revenue: cb.revenue
        }))

        const mappedRecentOrders = (backendReport.recentOrders || []).map((o: any) => ({
          id: o.id,
          order_no: o.orderNo,
          created_at: o.createdAt,
          total_amount: o.totalAmount,
          discount_amount: o.discountAmount || 0,
          status: o.status || 'completed',
          items_count: (o.items || []).reduce((sum: number, i: any) => sum + (Number(i.quantity) || 1), 0),
          payment_method: o.payments && o.payments.length > 0 ? o.payments[0].method : 'CASH'
        }))

        const totalSales = backendReport.totalSales || 0
        const totalCogs = backendReport.costOfGoodsSold || 0
        const grossProfit = totalSales - totalCogs
        const totalExpenses = backendReport.totalExpenses || 0
        const netProfit = grossProfit - totalExpenses
        const cashSales = backendReport.paymentBreakdown?.cashAmount || 0

        const rangeStart = backendReport.fromDate
          ? dayjs(backendReport.fromDate).format('YYYY-MM-DD')
          : period === 'weekly'
          ? dayjs(selectedDate).subtract(6, 'day').format('YYYY-MM-DD')
          : period === 'monthly'
          ? dayjs(selectedDate).startOf('month').format('YYYY-MM-DD')
          : period === 'custom'
          ? customStartDate
          : selectedDate
        const rangeEnd = backendReport.toDate
          ? dayjs(backendReport.toDate).format('YYYY-MM-DD')
          : period === 'monthly'
          ? dayjs(selectedDate).endOf('month').format('YYYY-MM-DD')
          : period === 'custom'
          ? customEndDate
          : selectedDate

        let cloudSessions: any[] = []
        let openingFloat = 0
        try {
          const q = supabase
            .from('cash_sessions')
            .select('id, session_date, terminal_id, cashier_name, opening_float, notes, shop_id, created_at')
            .eq('shop_id', shopId)
            .gte('session_date', rangeStart)
            .lte('session_date', rangeEnd)
            .order('session_date', { ascending: false })
          const { data: sessionData } = await q
          if (Array.isArray(sessionData)) {
            cloudSessions = sessionData
            openingFloat = sessionData.reduce((sum, s) => sum + (Number(s.opening_float) || 0), 0)
          }
        } catch {}

        setAnalytics({
          period,
          startDate: rangeStart,
          endDate: rangeEnd,
          summary: {
            total_orders: backendReport.orderCount || 0,
            total_revenue: totalSales,
            total_subtotal: totalSales + (backendReport.totalDiscount || 0),
            total_discount: backendReport.totalDiscount || 0,
            total_tax: backendReport.totalTax || 0,
            avg_order_value: backendReport.orderCount > 0 ? (totalSales / backendReport.orderCount) : 0,
            net_revenue: totalSales,
            total_cost: totalCogs,
            estimated_profit: grossProfit,
            profit_margin_pct: totalSales > 0 ? Number(((grossProfit / totalSales) * 100).toFixed(1)) : 0,
            total_items_sold: mappedTopProducts.reduce((sum, p) => sum + p.total_qty, 0),
            revenue_growth_pct: 0,
            orders_growth_pct: 0,
            prev_revenue: 0,
            prev_orders: 0
          },
          timeline: mappedTimeline.length > 0 ? mappedTimeline : generateEmptyTimeline(period, selectedDate, customStartDate, customEndDate),
          paymentBreakdown: mappedPayments,
          topProducts: mappedTopProducts,
          categoryBreakdown: mappedCategories,
          // Backend report has no per-item cost data, so only real sales figures are shown (no estimated COGS)
          itemBreakdown: mappedTopProducts.map((tp, idx) => ({
            product_id: `p-${idx}`,
            product_name: tp.product_name,
            item_code: '-',
            category_name: '-',
            avg_unit_price: tp.total_qty > 0 ? Math.round(tp.total_revenue / tp.total_qty) : 0,
            avg_cost_price: 0,
            total_qty: tp.total_qty,
            total_discount: 0,
            total_revenue: tp.total_revenue,
            total_cogs: 0,
            gross_profit: tp.total_revenue,
            margin_pct: 0,
            revenue_share_pct: totalSales > 0 ? Number(((tp.total_revenue / totalSales) * 100).toFixed(1)) : 0
          })),
          ownerMetrics: {
            grossProfit,
            grossProfitMargin: totalSales > 0 ? Number(((grossProfit / totalSales) * 100).toFixed(1)) : 0,
            totalExpenses,
            netProfit,
            netProfitMargin: totalSales > 0 ? Number(((netProfit / totalSales) * 100).toFixed(1)) : 0,
            expenseCategories: [],
            cashierPerformance: [],
            terminalPerformance: [],
            inventoryValuation: {
              totalProducts: 0,
              totalCostValue: 0,
              totalRetailValue: 0,
              potentialMarginValue: 0,
              lowStockCount: 0,
              outOfStockCount: 0
            },
            damageLoss: { cost: 0, quantity: 0, events: 0 },
            cashDrawer: {
              openingFloat,
              cashSales,
              cashExpenses: totalExpenses,
              netCashEstimated: openingFloat + cashSales - totalExpenses,
              sessions: cloudSessions
            }
          },
          peakSlot: backendReport.peakSlot ? {
            label: backendReport.peakSlot.timeSlot,
            orders: backendReport.peakSlot.orderCount,
            revenue: backendReport.peakSlot.revenue
          } : null,
          recentOrders: mappedRecentOrders
        })
      } else {
        setAnalytics(generateEmptyAnalytics(period, selectedDate, customStartDate, customEndDate))
      }
    } catch (err) {
      console.warn('Analytics load error:', err)
      setAnalytics(generateEmptyAnalytics(period, selectedDate, customStartDate, customEndDate))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadAnalytics(true)

    // Real-time listeners: reload when orders or cash drawer sessions change, or window regains focus
    const handleOrderEvent = () => {
      loadAnalytics(true)
    }
    window.addEventListener('pos:order-completed', handleOrderEvent)
    window.addEventListener('pos:cash-session-updated', handleOrderEvent)
    window.addEventListener('focus', handleOrderEvent)

    const intervalId = setInterval(() => {
      loadAnalytics(false)
    }, 15000)

    return () => {
      window.removeEventListener('pos:order-completed', handleOrderEvent)
      window.removeEventListener('pos:cash-session-updated', handleOrderEvent)
      window.removeEventListener('focus', handleOrderEvent)
      clearInterval(intervalId)
    }
  }, [currentShop?.id, period, selectedDate, customStartDate, customEndDate])

  const handleSaveReportsDrawerFloat = async (amount: number, notes: string, mode: 'set' | 'add' = 'add') => {
    const api = (window as any).electronAPI
    if (!api?.createCashSession) return
    const targetShopId = SINGLE_SHOP_ID
    await api.createCashSession({
      openingFloat: amount,
      shopId: targetShopId,
      cashierId: currentUser?.id,
      cashierName: currentUser?.name || 'Owner',
      terminalId: currentTerminalId || 'T1',
      notes: notes || undefined,
      mode
    })
    setShowFloatModal(false)
    message.success('Cash drawer float saved')
    window.dispatchEvent(new CustomEvent('pos:cash-session-updated'))
    window.dispatchEvent(new CustomEvent('pos:order-completed'))
    api.triggerSync?.().catch(() => {})
    await loadAnalytics(true)
  }

  // Date Navigation Handlers
  const handlePrevPeriod = () => {
    const current = dayjs(selectedDate)
    if (period === 'daily') {
      setSelectedDate(current.subtract(1, 'day').format('YYYY-MM-DD'))
    } else if (period === 'weekly') {
      setSelectedDate(current.subtract(7, 'day').format('YYYY-MM-DD'))
    } else if (period === 'monthly') {
      setSelectedDate(current.subtract(1, 'month').format('YYYY-MM-DD'))
    }
  }

  const handleNextPeriod = () => {
    const current = dayjs(selectedDate)
    const today = dayjs()
    if (current.isBefore(today, 'day') || (period === 'monthly' && current.isBefore(today, 'month'))) {
      if (period === 'daily') {
        setSelectedDate(current.add(1, 'day').format('YYYY-MM-DD'))
      } else if (period === 'weekly') {
        setSelectedDate(current.add(7, 'day').format('YYYY-MM-DD'))
      } else if (period === 'monthly') {
        setSelectedDate(current.add(1, 'month').format('YYYY-MM-DD'))
      }
    }
  }

  const handleSetToday = () => {
    setSelectedDate(dayjs().format('YYYY-MM-DD'))
  }

  // Display label for current selected period
  const periodDisplayLabel = useMemo(() => {
    const d = dayjs(selectedDate)
    if (period === 'daily') {
      return d.format('dddd, DD MMMM YYYY')
    } else if (period === 'weekly') {
      const start = d.subtract(6, 'day')
      return `${start.format('DD MMM YYYY')} – ${d.format('DD MMM YYYY')} (7 Days)`
    } else if (period === 'monthly') {
      return d.format('MMMM YYYY')
    } else {
      return `${dayjs(customStartDate).format('DD MMM')} – ${dayjs(customEndDate).format('DD MMM YYYY')}`
    }
  }, [period, selectedDate, customStartDate, customEndDate])

  // ─── Export Tabular CSVs (Clean, single table per file, uniform columns) ───

  // 1. Product-wise Sales & Profit Performance (12 uniform columns)
  const handleExportProductsCSV = () => {
    if (!analytics) return
    const items = analytics.itemBreakdown || []
    if (items.length === 0) {
      message.warning('No product sales data to export for this period.')
      return
    }

    const rangeLabel = analytics.startDate === analytics.endDate
      ? analytics.startDate
      : `${analytics.startDate}_to_${analytics.endDate}`

    const headers = [
      'Item Code',
      'Product Name',
      'Category',
      'Units Sold',
      'Avg Selling Price (LKR)',
      'Avg Cost Price (LKR)',
      'Total Discounts (LKR)',
      'Gross Revenue (LKR)',
      'Total COGS (LKR)',
      'Gross Profit (LKR)',
      'Gross Margin %',
      'Revenue Share %'
    ]

    let totalQty = 0
    let totalDiscount = 0
    let totalRevenue = 0
    let totalCogs = 0
    let totalProfit = 0

    const rows: CsvRow[] = [headers]

    for (const i of items) {
      const q = Number(i.total_qty) || 0
      const d = Number(i.total_discount) || 0
      const r = Number(i.total_revenue) || 0
      const c = Number(i.total_cogs) || 0
      const p = Number(i.gross_profit) || 0

      totalQty += q
      totalDiscount += d
      totalRevenue += r
      totalCogs += c
      totalProfit += p

      rows.push([
        i.item_code || '',
        i.product_name || '',
        i.category_name || '',
        qty(q),
        money(i.avg_unit_price),
        money(i.avg_cost_price),
        money(d),
        money(r),
        money(c),
        money(p),
        pct(i.margin_pct),
        pct(i.revenue_share_pct)
      ])
    }

    const overallMargin = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0

    rows.push([
      `TOTAL (${items.length} Products)`,
      '',
      '',
      qty(totalQty),
      '',
      '',
      money(totalDiscount),
      money(totalRevenue),
      money(totalCogs),
      money(totalProfit),
      pct(overallMargin),
      '100.0%'
    ])

    downloadCsv(`Product_Sales_Performance_${period}_${rangeLabel}.csv`, rows)
    message.success(`Product performance exported successfully (${items.length} products)`)
  }

  // 2. Completed Orders Ledger (12 uniform columns)
  const handleExportOrdersCSV = () => {
    if (!analytics) return
    const orders = analytics.recentOrders || []
    if (orders.length === 0) {
      message.warning('No completed orders to export for this period.')
      return
    }

    const rangeLabel = analytics.startDate === analytics.endDate
      ? analytics.startDate
      : `${analytics.startDate}_to_${analytics.endDate}`

    const headers = [
      'Order No',
      'Date',
      'Time',
      'Cashier',
      'Terminal',
      'Items Count',
      'Payment Method',
      'Subtotal (LKR)',
      'Discount (LKR)',
      'Tax (LKR)',
      'Total Amount (LKR)',
      'Status'
    ]

    let totalItems = 0
    let totalSubtotal = 0
    let totalDiscount = 0
    let totalTax = 0
    let totalAmount = 0

    const rows: CsvRow[] = [headers]

    for (const o of orders) {
      const itmCount = Number(o.items_count) || 0
      const sub = Number(o.subtotal ?? o.total_amount) || 0
      const disc = Number(o.discount_amount) || 0
      const tx = Number(o.tax_amount) || 0
      const tot = Number(o.total_amount) || 0

      totalItems += itmCount
      totalSubtotal += sub
      totalDiscount += disc
      totalTax += tx
      totalAmount += tot

      rows.push([
        o.order_no,
        csvDate(o.created_at),
        csvTime(o.created_at),
        o.cashier_name || 'Cashier',
        o.terminal_id || '',
        qty(itmCount),
        (o.payment_method || 'CASH').toUpperCase(),
        money(sub),
        money(disc),
        money(tx),
        money(tot),
        (o.status || 'completed').toUpperCase()
      ])
    }

    rows.push([
      `TOTAL (${orders.length} Orders)`,
      '',
      '',
      '',
      '',
      qty(totalItems),
      '',
      money(totalSubtotal),
      money(totalDiscount),
      money(totalTax),
      money(totalAmount),
      ''
    ])

    downloadCsv(`Completed_Orders_Ledger_${period}_${rangeLabel}.csv`, rows)
    message.success(`Orders ledger exported successfully (${orders.length} orders)`)
  }

  // 3. Sales Timeline Breakdown (6 uniform columns)
  const handleExportTimelineCSV = () => {
    if (!analytics) return
    const timeline = analytics.timeline || []
    if (timeline.length === 0) {
      message.warning('No timeline data to export for this period.')
      return
    }

    const rangeLabel = analytics.startDate === analytics.endDate
      ? analytics.startDate
      : `${analytics.startDate}_to_${analytics.endDate}`

    const headers = [
      period === 'daily' ? 'Hour Interval' : 'Date',
      'Completed Orders',
      'Gross Sales (LKR)',
      'Discounts (LKR)',
      'Net Revenue (LKR)',
      'Average Ticket (LKR)'
    ]

    let totalOrders = 0
    let totalGross = 0
    let totalDiscount = 0
    let totalRevenue = 0

    const rows: CsvRow[] = [headers]

    for (const t of timeline) {
      const ords = Number(t.orders) || 0
      const rev = Number(t.revenue) || 0
      const disc = Number(t.discount) || 0
      const gross = rev + disc

      totalOrders += ords
      totalGross += gross
      totalDiscount += disc
      totalRevenue += rev

      rows.push([
        period === 'daily' ? t.label : (t.date || t.label),
        qty(ords),
        money(gross),
        money(disc),
        money(rev),
        money(t.avgTicket)
      ])
    }

    const overallAov = totalOrders > 0 ? totalRevenue / totalOrders : 0

    rows.push([
      'TOTAL',
      qty(totalOrders),
      money(totalGross),
      money(totalDiscount),
      money(totalRevenue),
      money(overallAov)
    ])

    downloadCsv(`Sales_Timeline_${period}_${rangeLabel}.csv`, rows)
    message.success('Timeline breakdown exported successfully')
  }

  // 4. Executive Financial Summary (4 uniform columns)
  const handleExportSummaryCSV = () => {
    if (!analytics) return
    const s = analytics.summary
    const owner = analytics.ownerMetrics
    const rangeLabel = analytics.startDate === analytics.endDate
      ? analytics.startDate
      : `${analytics.startDate}_to_${analytics.endDate}`

    const headers = ['Financial Metric', 'Value', 'Unit', 'Notes']
    const rows: CsvRow[] = [
      headers,
      ['Completed Orders', qty(s.total_orders), 'Orders', 'Total paid transactions'],
      ['Items Sold', qty(s.total_items_sold), 'Units', 'Total quantity of units sold'],
      ['Gross Sales Subtotal', money(s.total_subtotal), 'LKR', 'Gross sales value before discounts'],
      ['Customer Discounts', money(s.total_discount), 'LKR', 'Promotions and order discounts'],
      ['Tax / VAT Collected', money(s.total_tax), 'LKR', 'Sales tax collected'],
      ['Net Sales Revenue', money(s.total_revenue), 'LKR', 'Gross Subtotal minus Discounts'],
      ['Cost of Goods Sold (COGS)', money(s.total_cost), 'LKR', 'Wholesale and purchase cost of goods sold'],
      ['Gross Profit', money(s.estimated_profit), 'LKR', 'Net Revenue minus COGS'],
      ['Gross Profit Margin', pct(s.profit_margin_pct), '%', 'Gross profit percentage'],
      ['Operating Expenses', money(owner?.totalExpenses), 'LKR', 'Total recorded operating expenses'],
      ['Net Operating Profit', money(owner?.netProfit ?? s.estimated_profit), 'LKR', 'Gross Profit minus Operating Expenses'],
      ['Net Profit Margin', pct(owner?.netProfitMargin ?? s.profit_margin_pct), '%', 'Bottom line net profit margin'],
      ['Average Order Value (AOV)', money(s.avg_order_value), 'LKR', 'Average sales revenue per order ticket'],
      ['Opening Float (Drawer Start)', money(owner?.cashDrawer?.openingFloat), 'LKR', 'Cash added to register at shift start'],
      ['Physical Cash Sales', money(owner?.cashDrawer?.cashSales), 'LKR', 'Cash tenders received at register'],
      ['Physical Cash Paid Out', money(owner?.cashDrawer?.cashExpenses), 'LKR', 'Petty cash expenses paid out of drawer'],
      ['Net Cash in Drawer', money(owner?.cashDrawer?.netCashEstimated), 'LKR', 'Opening float plus cash sales minus petty cash paid out']
    ]

    downloadCsv(`Financial_Executive_Summary_${period}_${rangeLabel}.csv`, rows)
    message.success('Financial summary exported successfully')
  }

  // Default export action (matches current active table tab)
  const handleExportCSV = () => {
    if (tableTab === 'items') {
      handleExportProductsCSV()
    } else {
      handleExportOrdersCSV()
    }
  }

  // Custom Chart Tooltip
  const CustomChartTooltip = ({ active, payload }: any) => {
    if (active && payload && payload.length) {
      const data = payload[0].payload
      return (
        <div style={{
          background: '#ffffff',
          color: '#0f172a',
          padding: '12px 16px',
          borderRadius: 10,
          boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.15)',
          border: '1px solid #e2e8f0',
          fontSize: 12,
          minWidth: 190
        }}>
          <div style={{ fontWeight: 700, color: '#64748b', marginBottom: 8, borderBottom: '1px solid #e2e8f0', paddingBottom: 6 }}>
            {data.label}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14, marginBottom: 5 }}>
            <span style={{ color: '#94a3b8' }}>Revenue</span>
            <span style={{ fontWeight: 800, color: '#15803d', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(data.revenue)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14, marginBottom: 5 }}>
            <span style={{ color: '#94a3b8' }}>Orders</span>
            <span style={{ fontWeight: 700, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{data.orders} bills</span>
          </div>
          {data.discount > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14, marginBottom: 5 }}>
              <span style={{ color: '#94a3b8' }}>Discounts</span>
              <span style={{ fontWeight: 600, color: '#dc2626', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(data.discount)}</span>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14, paddingTop: 4, borderTop: '1px solid #e2e8f0' }}>
            <span style={{ color: '#64748b' }}>Avg Ticket</span>
            <span style={{ fontWeight: 600, color: '#334155', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(data.avgTicket)}</span>
          </div>
        </div>
      )
    }
    return null
  }

  // Filtered & Sorted Items for Item-Wise Breakdown
  const filteredAndSortedItems = useMemo(() => {
    if (!analytics?.itemBreakdown) return []
    let list = [...analytics.itemBreakdown]

    // Search: every word must match the name, code or category (any order, case/spacing ignored)
    const words = normalizeSearchText(deferredItemSearch).split(' ').filter(Boolean)
    if (words.length > 0) {
      list = list.filter((i) => {
        const haystack = normalizeSearchText(`${i.product_name ?? ''} ${i.item_code ?? ''} ${i.category_name ?? ''}`)
        return words.every((w) => haystack.includes(w))
      })
    }

    if (itemCategoryFilter !== 'ALL') {
      list = list.filter((i) => i.category_name === itemCategoryFilter)
    }

    const num = (v: unknown) => {
      const n = Number(v)
      return Number.isFinite(n) ? n : 0
    }
    const text = (v: unknown) => String(v ?? '').trim()
    const hasCost = (i: (typeof list)[number]) => num(i.total_cogs) > 0
    const dir = itemSortDir === 'asc' ? 1 : -1

    list.sort((a, b) => {
      // Profit/margin of items without a cost price is unknown → always list them after the rest
      if ((itemSortKey === 'profit' || itemSortKey === 'margin' || itemSortKey === 'cogs') && hasCost(a) !== hasCost(b)) {
        return hasCost(a) ? -1 : 1
      }
      let cmp = 0
      switch (itemSortKey) {
        case 'name':
          cmp = text(a.product_name).localeCompare(text(b.product_name), undefined, { sensitivity: 'base', numeric: true })
          break
        case 'code':
          cmp = text(a.item_code).localeCompare(text(b.item_code), undefined, { sensitivity: 'base', numeric: true })
          break
        case 'category':
          cmp = text(a.category_name).localeCompare(text(b.category_name), undefined, { sensitivity: 'base' })
          break
        case 'price':
          cmp = num(a.avg_unit_price) - num(b.avg_unit_price)
          break
        case 'qty':
          cmp = num(a.total_qty) - num(b.total_qty)
          break
        case 'cogs':
          cmp = num(a.total_cogs) - num(b.total_cogs)
          break
        case 'profit':
          cmp = num(a.gross_profit) - num(b.gross_profit)
          break
        case 'margin':
          cmp = num(a.margin_pct) - num(b.margin_pct)
          break
        default:
          cmp = num(a.total_revenue) - num(b.total_revenue)
      }
      if (cmp !== 0) return cmp * dir
      // Stable tie-breaker so equal rows never jump around between refreshes
      return text(a.product_name).localeCompare(text(b.product_name), undefined, { sensitivity: 'base', numeric: true })
    })

    return list
  }, [analytics?.itemBreakdown, deferredItemSearch, itemCategoryFilter, itemSortKey, itemSortDir])

  // Highest-revenue item overall (for the TOP SELLER badge — independent of the current sort/search)
  const topSellerKey = useMemo(() => {
    const items = analytics?.itemBreakdown || []
    let best: (typeof items)[number] | null = null
    for (const i of items) if (!best || Number(i.total_revenue) > Number(best.total_revenue)) best = i
    return best ? `${best.product_id}|${best.product_name}` : ''
  }, [analytics?.itemBreakdown])

  // Largest quantity among the shown rows (scales the small units bar correctly in any sort order)
  const maxShownQty = useMemo(
    () => filteredAndSortedItems.reduce((m, i) => Math.max(m, Number(i.total_qty) || 0), 0) || 1,
    [filteredAndSortedItems]
  )

  // Unique categories for the filter dropdown
  const uniqueCategories = useMemo(() => {
    if (!analytics?.itemBreakdown) return []
    const set = new Set<string>()
    analytics.itemBreakdown.forEach((i) => {
      if (i.category_name) set.add(i.category_name)
    })
    return Array.from(set)
  }, [analytics?.itemBreakdown])

  // Item summary quick stats
  const itemSummary = useMemo(() => {
    const items = analytics?.itemBreakdown || []
    const totalQty = items.reduce((sum, i) => sum + (Number(i.total_qty) || 0), 0)
    const uniqueCount = items.length
    const topRevenueItem = [...items].sort((a, b) => b.total_revenue - a.total_revenue)[0] || null
    // Profit / margin leaders only among items that have a cost price (others' profit is unknown)
    const withCost = items.filter((i) => (Number(i.total_cogs) || 0) > 0)
    const topProfitItem = [...withCost].sort((a, b) => b.gross_profit - a.gross_profit)[0] || null
    const topMarginItem = [...withCost].filter((i) => i.total_qty >= 2).sort((a, b) => b.margin_pct - a.margin_pct)[0] || null

    return {
      totalQty,
      uniqueCount,
      topRevenueItem,
      topProfitItem,
      topMarginItem
    }
  }, [analytics?.itemBreakdown])

  const owner = useMemo(() => {
    return analytics?.ownerMetrics || {
      grossProfit: 0,
      grossProfitMargin: 0,
      totalExpenses: 0,
      netProfit: 0,
      netProfitMargin: 0,
      expenseCategories: [],
      cashierPerformance: [],
      terminalPerformance: [],
      inventoryValuation: {
        totalProducts: 0,
        totalCostValue: 0,
        totalRetailValue: 0,
        potentialMarginValue: 0,
        lowStockCount: 0,
        outOfStockCount: 0
      },
      damageLoss: {
        cost: 0,
        quantity: 0,
        events: 0
      },
      cashDrawer: {
        cashSales: 0,
        cashExpenses: 0,
        netCashEstimated: 0
      }
    }
  }, [analytics?.ownerMetrics])

  const isCurrentDayFuture = dayjs(selectedDate).isSame(dayjs(), 'day')

  return (
    <div className="page-container" style={{ overflowY: 'auto', padding: '18px 24px', gap: 16 }}>
      {/* Top View Mode Switcher: Store Sales & Item Analytics vs Owner's Executive Hub */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 12,
        background: '#ffffff',
        padding: '10px 16px',
        borderRadius: 14,
        border: '1px solid var(--border)',
        boxShadow: '0 1px 3px rgba(0,0,0,0.02)',
        flexShrink: 0
      }}>
        <div style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          background: '#f1f5f9',
          padding: 4,
          borderRadius: 10,
          border: '1px solid #e2e8f0'
        }}>
          <button
            onClick={() => setViewMode('store')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '7px 16px',
              borderRadius: 8,
              border: viewMode === 'store' ? '1px solid #e2e8f0' : '1px solid transparent',
              fontSize: 12.5,
              fontWeight: viewMode === 'store' ? 700 : 600,
              cursor: 'pointer',
              background: viewMode === 'store' ? '#ffffff' : 'transparent',
              color: viewMode === 'store' ? '#0f172a' : '#64748b',
              boxShadow: viewMode === 'store' ? '0 1px 3px rgba(0, 0, 0, 0.06)' : 'none',
              transition: 'all 0.18s ease'
            }}
          >
            <BarChart3 size={15} style={{ color: viewMode === 'store' ? '#0f172a' : '#94a3b8' }} />
            <span>Store Sales &amp; Item Analysis</span>
          </button>

          <button
            onClick={() => setViewMode('owner')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '7px 16px',
              borderRadius: 8,
              border: viewMode === 'owner' ? '1.5px solid #16a34a' : '1px solid transparent',
              fontSize: 12.5,
              fontWeight: viewMode === 'owner' ? 700 : 600,
              cursor: 'pointer',
              background: viewMode === 'owner' ? '#f0fdf4' : 'transparent',
              color: viewMode === 'owner' ? '#15803d' : '#64748b',
              boxShadow: viewMode === 'owner' ? '0 2px 6px rgba(22, 163, 74, 0.15)' : 'none',
              transition: 'all 0.18s ease'
            }}
          >
            <Crown size={15} style={{ color: viewMode === 'owner' ? '#16a34a' : '#94a3b8' }} />
            <span>Owner's Executive Hub</span>
            <span style={{
              background: viewMode === 'owner' ? '#dcfce7' : '#e2e8f0',
              color: viewMode === 'owner' ? '#15803d' : '#475569',
              fontSize: 9.5,
              fontWeight: 800,
              padding: '1px 6px',
              borderRadius: 4,
              letterSpacing: '0.04em'
            }}>
              P&amp;L
            </span>
          </button>
        </div>

        {/* Store Identity Badge */}
        <div style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          background: '#f0fdf4',
          padding: '6px 14px',
          borderRadius: 10,
          border: '1px solid #bbf7d0',
          fontSize: 12.5,
          fontWeight: 700,
          color: '#15803d'
        }}>
          <Building2 size={14} style={{ color: '#16a34a' }} />
          <span>Rajawaththa Super · Peradeniya</span>
        </div>

        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 11.5,
          fontWeight: 700,
          color: '#475569',
          background: '#f8fafc',
          padding: '5px 12px',
          borderRadius: 8,
          border: '1px solid #e2e8f0'
        }}>
          <ShieldCheck size={14} style={{ color: '#16a34a' }} />
          <span>{viewMode === 'store' ? 'Operational Level Analytics' : 'C-Suite Financial Intelligence'}</span>
        </div>
      </div>

      {/* ── Data quality warning: items sold without a cost price make profit look too high ── */}
      {analytics && (analytics.summary.revenue_without_cost || 0) > 0 && analytics.summary.total_revenue > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
            padding: '11px 16px',
            borderRadius: 12,
            background: '#fffbeb',
            border: '1px solid #fde68a',
            color: '#92400e',
            fontSize: 12.5,
            flexShrink: 0
          }}
        >
          <AlertTriangle size={18} color="#d97706" style={{ flexShrink: 0, marginTop: 1 }} />
          <div>
            <strong>Profit figures are not reliable for this period.</strong>{' '}
            {formatCurrency(analytics.summary.revenue_without_cost || 0)} of sales (
            {Math.round(((analytics.summary.revenue_without_cost || 0) / analytics.summary.total_revenue) * 100)}% of revenue,{' '}
            {analytics.summary.lines_without_cost || 0} item lines) were for products with <strong>no cost price</strong>, so their
            cost is counted as Rs. 0 and gross profit / margin look higher than reality. Add cost prices in Inventory (or record
            stock purchases with a cost) to fix this.
          </div>
        </div>
      )}

      {/* ── Page Header ── */}
      <div className="page-header" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 14, flexShrink: 0 }}>
        {/* Title & Store */}
        <div style={{ minWidth: 260, flex: '1 1 auto' }}>
          <div className="page-title" style={{ fontSize: 20 }}>
            <div style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              background: viewMode === 'store'
                ? 'linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%)'
                : 'linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: viewMode === 'store' ? '#15803d' : '#d97706',
              boxShadow: viewMode === 'store'
                ? '0 2px 6px rgba(21, 128, 61, 0.15)'
                : '0 2px 6px rgba(217, 119, 6, 0.15)',
              border: viewMode === 'store' ? '1px solid #bbf7d0' : '1px solid #fde68a'
            }}>
              {viewMode === 'store' ? <BarChart3 size={20} /> : <Crown size={20} />}
            </div>
            <span style={{ fontWeight: 800, color: '#0f172a', letterSpacing: '-0.02em' }}>
              {viewMode === 'store' ? 'Sales & Revenue Analytics' : "Owner's Executive Business Hub"}
            </span>
            <span style={{
              fontSize: 11,
              fontWeight: 700,
              color: viewMode === 'store' ? '#15803d' : '#b45309',
              background: viewMode === 'store' ? '#f0fdf4' : '#fef3c7',
              border: viewMode === 'store' ? '1px solid #bbf7d0' : '1px solid #fde68a',
              padding: '2px 8px',
              borderRadius: 99,
              marginLeft: 6
            }}>
              {periodDisplayLabel}
            </span>
          </div>
          <div className="page-subtitle" style={{ marginTop: 4 }}>
            {viewMode === 'store'
              ? 'Performance Insights, Item Breakdown, and Store Activity'
              : 'Profit & Loss, Operational Outflow, Cash Drawer & Staff Audit'} ·{' '}
            <span style={{
              color: '#15803d',
              fontWeight: 700,
              background: '#f0fdf4',
              padding: '2px 8px',
              borderRadius: 6,
              border: '1px solid #bbf7d0',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4
            }}>
              <Building2 size={11} />
              Rajawaththa Super · Peradeniya
            </span>
          </div>
        </div>

        {/* Period Selector Tabs (Daily, Weekly, Monthly, Custom) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flexShrink: 0 }}>
          <div style={{
            display: 'inline-flex',
            background: '#f1f5f9',
            padding: 3,
            borderRadius: 8,
            border: '1px solid #e2e8f0'
          }}>
            {[
              { key: 'daily', label: 'Daily', icon: <Clock size={13} /> },
              { key: 'weekly', label: 'Weekly', icon: <CalendarDays size={13} /> },
              { key: 'monthly', label: 'Monthly', icon: <Calendar size={13} /> },
              { key: 'custom', label: 'Custom', icon: <CalendarRange size={13} /> }
            ].map((tab) => (
              <button
                key={tab.key}
                onClick={() => setPeriod(tab.key as PeriodType)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '5px 12px',
                  borderRadius: 6,
                  border: period === tab.key ? '1px solid #e2e8f0' : '1px solid transparent',
                  fontSize: 12,
                  fontWeight: period === tab.key ? 700 : 500,
                  cursor: 'pointer',
                  background: period === tab.key ? '#ffffff' : 'transparent',
                  color: period === tab.key ? '#0f172a' : '#64748b',
                  boxShadow: period === tab.key ? '0 1px 2px rgba(0,0,0,0.05)' : 'none',
                  transition: 'all 0.15s ease'
                }}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          {/* Quick Date Navigator */}
          {period !== 'custom' ? (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              background: '#f8fafc',
              padding: '3px 6px',
              borderRadius: 8,
              border: '1px solid #e2e8f0'
            }}>
              <button
                onClick={handlePrevPeriod}
                title="Previous Period"
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 6,
                  border: '1px solid #e2e8f0',
                  background: '#ffffff',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#475569'
                }}
              >
                <ChevronLeft size={14} />
              </button>

              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '0 8px',
                fontSize: 12,
                fontWeight: 700,
                color: '#0f172a'
              }}>
                <Calendar size={13} style={{ color: '#475569' }} />
                <span>{periodDisplayLabel}</span>
              </div>

              <button
                onClick={handleNextPeriod}
                disabled={isCurrentDayFuture && period === 'daily'}
                title="Next Period"
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 6,
                  border: '1px solid #e2e8f0',
                  background: '#ffffff',
                  cursor: isCurrentDayFuture && period === 'daily' ? 'not-allowed' : 'pointer',
                  opacity: isCurrentDayFuture && period === 'daily' ? 0.4 : 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#475569'
                }}
              >
                <ChevronRight size={14} />
              </button>

              <button
                onClick={handleSetToday}
                style={{
                  padding: '3px 8px',
                  borderRadius: 6,
                  border: '1px solid #e2e8f0',
                  background: '#ffffff',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  color: '#0f172a',
                  marginLeft: 2
                }}
              >
                Today
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                style={{
                  padding: '5px 8px',
                  borderRadius: 6,
                  border: '1px solid #e2e8f0',
                  fontSize: 12,
                  fontWeight: 600,
                  background: '#ffffff',
                  color: '#0f172a'
                }}
              />
              <span style={{ fontSize: 12, color: '#94a3b8' }}>to</span>
              <input
                type="date"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                style={{
                  padding: '5px 8px',
                  borderRadius: 6,
                  border: '1px solid #e2e8f0',
                  fontSize: 12,
                  fontWeight: 600,
                  background: '#ffffff',
                  color: '#0f172a'
                }}
              />
            </div>
          )}

          {/* Action Buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <RefreshButton onClick={() => loadAnalytics(true)} isLoading={loading} label="" />

            <button
              onClick={() => setShowReportGen(true)}
              style={{
                height: 38,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '0 16px',
                borderRadius: 10,
                border: '1.5px solid #e2e8f0',
                background: '#ffffff',
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer',
                color: '#0f172a',
                boxShadow: '0 1px 3px rgba(15, 23, 42, 0.06)',
                transition: 'all 0.15s ease',
                whiteSpace: 'nowrap',
                flexShrink: 0
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.opacity = '0.92'
                e.currentTarget.style.transform = 'translateY(-1px)'
                e.currentTarget.style.boxShadow = '0 4px 12px rgba(15, 23, 42, 0.1)'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.opacity = '1'
                e.currentTarget.style.transform = 'none'
                e.currentTarget.style.boxShadow = '0 1px 3px rgba(15, 23, 42, 0.06)'
              }}
              title="Generate Official Business Report"
            >
              <FileText size={15} style={{ flexShrink: 0 }} />
              <span style={{ whiteSpace: 'nowrap' }}>Generate Report</span>
            </button>

            <Dropdown
              menu={{
                items: [
                  {
                    key: 'current',
                    label: tableTab === 'items'
                      ? 'Product Sales & Profit (Current View)'
                      : 'Completed Orders Ledger (Current View)',
                    onClick: handleExportCSV
                  },
                  {
                    type: 'divider'
                  },
                  {
                    key: 'products',
                    label: 'Product-wise Sales & Profit',
                    onClick: handleExportProductsCSV
                  },
                  {
                    key: 'orders',
                    label: 'Completed Orders Ledger',
                    onClick: handleExportOrdersCSV
                  },
                  {
                    key: 'timeline',
                    label: 'Sales Timeline Breakdown',
                    onClick: handleExportTimelineCSV
                  },
                  {
                    key: 'summary',
                    label: 'Financial Executive Summary',
                    onClick: handleExportSummaryCSV
                  }
                ]
              }}
              placement="bottomRight"
            >
              <button
                onClick={handleExportCSV}
                style={{
                  height: 38,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '0 14px',
                  borderRadius: 10,
                  border: '1.5px solid var(--border)',
                  background: '#ffffff',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  color: 'var(--text-secondary)',
                  transition: 'all 0.15s ease',
                  whiteSpace: 'nowrap',
                  flexShrink: 0
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.borderColor = 'var(--primary)'
                  e.currentTarget.style.color = 'var(--primary)'
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = 'var(--border)'
                  e.currentTarget.style.color = 'var(--text-secondary)'
                }}
                title="Export Clean Tabular CSV"
              >
                <Download size={14} style={{ color: 'inherit' }} />
                <span>CSV</span>
              </button>
            </Dropdown>

            <button
              onClick={() => window.print()}
              style={{
                height: 38,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '0 14px',
                borderRadius: 10,
                border: '1.5px solid var(--border)',
                background: '#ffffff',
                fontSize: 12.5,
                fontWeight: 600,
                cursor: 'pointer',
                color: 'var(--text-secondary)',
                transition: 'all 0.15s ease',
                whiteSpace: 'nowrap',
                flexShrink: 0
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = '#0f172a'
                e.currentTarget.style.color = '#0f172a'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = 'var(--border)'
                e.currentTarget.style.color = 'var(--text-secondary)'
              }}
            >
              <Printer size={14} style={{ color: 'inherit' }} />
              <span>Print</span>
            </button>
          </div>
        </div>
      </div>

      {/* ───── VIEW MODE 1: STORE SALES & ITEM-WISE PERFORMANCE ───── */}
      {viewMode === 'store' && (
        <>
          {/* Interactive Clickable KPI Cards Grid - Clean, Cohesive, Minimalist Styling */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
            gap: 14
          }}>
            {/* Card 1: Total Revenue */}
            <div
              onClick={() => setDetailModal('revenue')}
              role="button"
              tabIndex={0}
              style={{
                background: '#ffffff',
                padding: '18px 20px',
                borderRadius: 14,
                border: '1px solid #e2e8f0',
                boxShadow: '0 1px 3px rgba(0, 0, 0, 0.03)',
                cursor: 'pointer',
                transition: 'all 0.18s ease'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-2px)'
                e.currentTarget.style.boxShadow = '0 8px 20px -4px rgba(22, 101, 52, 0.12)'
                e.currentTarget.style.borderColor = '#bbf7d0'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'none'
                e.currentTarget.style.boxShadow = '0 1px 3px rgba(0, 0, 0, 0.03)'
                e.currentTarget.style.borderColor = '#e2e8f0'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#166534', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Total Revenue
                </span>
                <div style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  background: '#f0fdf4',
                  border: '1px solid #bbf7d0',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#16a34a'
                }}>
                  <DollarSign size={18} />
                </div>
              </div>
              <div style={{ fontSize: 24, fontWeight: 900, color: '#15803d', letterSpacing: '-0.03em', marginBottom: 8, fontVariantNumeric: 'tabular-nums' }}>
                {formatCurrency(analytics?.summary?.total_revenue || 0)}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                {analytics && analytics.summary.revenue_growth_pct >= 0 ? (
                  <span style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 2,
                    color: '#059669',
                    background: '#f0fdf4',
                    border: '1px solid #bbf7d0',
                    padding: '2px 7px',
                    borderRadius: 6,
                    fontWeight: 700
                  }}>
                    <ArrowUpRight size={12} /> +{analytics.summary.revenue_growth_pct}%
                  </span>
                ) : (
                  <span style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 2,
                    color: '#e11d48',
                    background: '#fff1f2',
                    border: '1px solid #fecdd3',
                    padding: '2px 7px',
                    borderRadius: 6,
                    fontWeight: 700
                  }}>
                    <ArrowDownRight size={12} /> {analytics?.summary.revenue_growth_pct}%
                  </span>
                )}
                <span style={{ color: '#16a34a', fontWeight: 600 }}>{analytics?.summary?.total_orders || 0} bills</span>
              </div>
            </div>

            {/* Card 2: Operating Expenses */}
            <div
              onClick={() => setDetailModal('expenses')}
              role="button"
              tabIndex={0}
              style={{
                background: '#ffffff',
                padding: '18px 20px',
                borderRadius: 14,
                border: '1px solid #e2e8f0',
                boxShadow: '0 1px 3px rgba(0, 0, 0, 0.03)',
                cursor: 'pointer',
                transition: 'all 0.18s ease'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-2px)'
                e.currentTarget.style.boxShadow = '0 8px 20px -4px rgba(220, 38, 38, 0.12)'
                e.currentTarget.style.borderColor = '#fecaca'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'none'
                e.currentTarget.style.boxShadow = '0 1px 3px rgba(0, 0, 0, 0.03)'
                e.currentTarget.style.borderColor = '#e2e8f0'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#991b1b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Operating Expenses
                </span>
                <div style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  background: '#fef2f2',
                  border: '1px solid #fecaca',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#dc2626'
                }}>
                  <TrendingDown size={18} />
                </div>
              </div>
              <div style={{ fontSize: 24, fontWeight: 900, color: '#dc2626', letterSpacing: '-0.03em', marginBottom: 8, fontVariantNumeric: 'tabular-nums' }}>
                {formatCurrency(analytics?.ownerMetrics?.totalExpenses || 0)}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                <span style={{
                  background: '#fef2f2',
                  border: '1px solid #fecaca',
                  color: '#b91c1c',
                  padding: '2px 7px',
                  borderRadius: 6,
                  fontWeight: 600
                }}>
                  {analytics?.ownerMetrics?.expenseCategories?.length || 0} categories
                </span>
                <span style={{ color: '#b91c1c', fontWeight: 600 }}>
                  Paid: {formatCurrency(analytics?.ownerMetrics?.cashDrawer?.cashExpenses || analytics?.ownerMetrics?.totalExpenses || 0)}
                </span>
              </div>
            </div>

            {/* Card 3: Net Profit */}
            <div
              onClick={() => setDetailModal('profit')}
              role="button"
              tabIndex={0}
              style={{
                background: '#ffffff',
                padding: '18px 20px',
                borderRadius: 14,
                border: '1px solid #e2e8f0',
                boxShadow: '0 1px 3px rgba(0, 0, 0, 0.03)',
                cursor: 'pointer',
                transition: 'all 0.18s ease'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-2px)'
                e.currentTarget.style.boxShadow = '0 8px 20px -4px rgba(5, 150, 105, 0.12)'
                e.currentTarget.style.borderColor = '#a7f3d0'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'none'
                e.currentTarget.style.boxShadow = '0 1px 3px rgba(0, 0, 0, 0.03)'
                e.currentTarget.style.borderColor = '#e2e8f0'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#065f46', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Net Profit (Bottom Line)
                </span>
                <div style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  background: '#ecfdf5',
                  border: '1px solid #a7f3d0',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#059669'
                }}>
                  <TrendingUp size={18} />
                </div>
              </div>
              <div style={{ fontSize: 24, fontWeight: 900, color: (analytics?.ownerMetrics?.netProfit || 0) >= 0 ? '#059669' : '#dc2626', letterSpacing: '-0.03em', marginBottom: 8, fontVariantNumeric: 'tabular-nums' }}>
                {formatCurrency(analytics?.ownerMetrics?.netProfit ?? analytics?.summary?.estimated_profit ?? 0)}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                <span style={{
                  background: (analytics?.ownerMetrics?.netProfitMargin || 0) >= 15 ? '#ecfdf5' : '#fff1f2',
                  border: `1px solid ${(analytics?.ownerMetrics?.netProfitMargin || 0) >= 15 ? '#a7f3d0' : '#fecdd3'}`,
                  color: (analytics?.ownerMetrics?.netProfitMargin || 0) >= 15 ? '#047857' : '#e11d48',
                  padding: '2px 7px',
                  borderRadius: 6,
                  fontWeight: 700
                }}>
                  {analytics?.ownerMetrics?.netProfitMargin ?? analytics?.summary?.profit_margin_pct ?? 0}% Net Margin
                </span>
                <span style={{ color: '#047857', fontWeight: 600 }}>
                  Take-home
                </span>
              </div>
            </div>

            {/* Card 4: Inventory Valuation */}
            <div
              onClick={() => setDetailModal('inventory')}
              role="button"
              tabIndex={0}
              style={{
                background: '#ffffff',
                padding: '18px 20px',
                borderRadius: 14,
                border: '1px solid #e2e8f0',
                boxShadow: '0 1px 3px rgba(0, 0, 0, 0.03)',
                cursor: 'pointer',
                transition: 'all 0.18s ease'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-2px)'
                e.currentTarget.style.boxShadow = '0 8px 20px -4px rgba(15, 23, 42, 0.08)'
                e.currentTarget.style.borderColor = '#cbd5e1'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'none'
                e.currentTarget.style.boxShadow = '0 1px 3px rgba(0, 0, 0, 0.03)'
                e.currentTarget.style.borderColor = '#e2e8f0'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Stock Value (At Cost)
                </span>
                <div style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#0f172a'
                }}>
                  <Package size={18} />
                </div>
              </div>
              <div style={{ fontSize: 24, fontWeight: 900, color: '#0f172a', letterSpacing: '-0.03em', marginBottom: 8, fontVariantNumeric: 'tabular-nums' }}>
                {formatCurrency(analytics?.ownerMetrics?.inventoryValuation?.totalCostValue || 0)}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                {(analytics?.ownerMetrics?.inventoryValuation?.lowStockCount || 0) > 0 ? (
                  <span style={{
                    background: '#fffbeb',
                    border: '1px solid #fde68a',
                    color: '#b45309',
                    padding: '2px 7px',
                    borderRadius: 6,
                    fontWeight: 700
                  }}>
                    {analytics?.ownerMetrics?.inventoryValuation?.lowStockCount} Low Stock
                  </span>
                ) : (
                  <span style={{
                    background: '#f0fdf4',
                    border: '1px solid #bbf7d0',
                    color: '#15803d',
                    padding: '2px 7px',
                    borderRadius: 6,
                    fontWeight: 700
                  }}>
                    Stock Healthy
                  </span>
                )}
                <span style={{ color: '#64748b', fontWeight: 600 }}>
                  Retail: {formatCurrency(analytics?.ownerMetrics?.inventoryValuation?.totalRetailValue || 0)}
                </span>
              </div>
            </div>

            {/* Card 5: Total Orders */}
            <div
              onClick={() => setDetailModal('orders')}
              role="button"
              tabIndex={0}
              style={{
                background: '#ffffff',
                padding: '18px 20px',
                borderRadius: 14,
                border: '1px solid #e2e8f0',
                boxShadow: '0 1px 3px rgba(0, 0, 0, 0.03)',
                cursor: 'pointer',
                transition: 'all 0.18s ease'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-2px)'
                e.currentTarget.style.boxShadow = '0 8px 20px -4px rgba(15, 23, 42, 0.08)'
                e.currentTarget.style.borderColor = '#cbd5e1'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'none'
                e.currentTarget.style.boxShadow = '0 1px 3px rgba(0, 0, 0, 0.03)'
                e.currentTarget.style.borderColor = '#e2e8f0'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Orders &amp; Avg Ticket
                </span>
                <div style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#0f172a'
                }}>
                  <Receipt size={18} />
                </div>
              </div>
              <div style={{ fontSize: 24, fontWeight: 900, color: '#0f172a', letterSpacing: '-0.03em', marginBottom: 8, fontVariantNumeric: 'tabular-nums' }}>
                {analytics?.summary?.total_orders || 0}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                <span style={{
                  background: '#f1f5f9',
                  border: '1px solid #e2e8f0',
                  color: '#334155',
                  padding: '2px 7px',
                  borderRadius: 6,
                  fontWeight: 600
                }}>
                  AOV: {formatCurrency(analytics?.summary?.avg_order_value || 0)}
                </span>
                <span style={{ color: '#64748b', fontWeight: 500 }}>per bill</span>
              </div>
            </div>

            {/* Card 6: Cash in Register */}
            <div
              onClick={() => setDetailModal('cash')}
              role="button"
              tabIndex={0}
              style={{
                background: '#ffffff',
                padding: '18px 20px',
                borderRadius: 14,
                border: '1px solid #e2e8f0',
                boxShadow: '0 1px 3px rgba(0, 0, 0, 0.03)',
                cursor: 'pointer',
                transition: 'all 0.18s ease'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-2px)'
                e.currentTarget.style.boxShadow = '0 8px 20px -4px rgba(217, 119, 6, 0.12)'
                e.currentTarget.style.borderColor = '#fde68a'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'none'
                e.currentTarget.style.boxShadow = '0 1px 3px rgba(0, 0, 0, 0.03)'
                e.currentTarget.style.borderColor = '#e2e8f0'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#92400e', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Cash In Register
                </span>
                <div style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  background: '#fffbeb',
                  border: '1px solid #fde68a',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#d97706'
                }}>
                  <Wallet size={18} />
                </div>
              </div>
              <div style={{ fontSize: 24, fontWeight: 900, color: '#d97706', letterSpacing: '-0.03em', marginBottom: 8, fontVariantNumeric: 'tabular-nums' }}>
                {formatCurrency(analytics?.ownerMetrics?.cashDrawer?.netCashEstimated || 0)}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, flexWrap: 'wrap' }}>
                <span style={{ color: '#0369a1', fontWeight: 700 }}>Float: {formatCurrency(analytics?.ownerMetrics?.cashDrawer?.openingFloat || 0)}</span>
                <span style={{ color: '#cbd5e1' }}>•</span>
                <span style={{ color: '#15803d', fontWeight: 700 }}>+{formatCurrency(analytics?.ownerMetrics?.cashDrawer?.cashSales || 0)}</span>
                <span style={{ color: '#cbd5e1' }}>•</span>
                <span style={{ color: '#dc2626', fontWeight: 700 }}>-{formatCurrency(analytics?.ownerMetrics?.cashDrawer?.cashExpenses || 0)}</span>
              </div>
            </div>
          </div>

      {/* Main Interactive Chart Section */}
      <div style={{
        background: '#ffffff',
        borderRadius: 12,
        border: '1px solid #e2e8f0',
        padding: '20px 24px',
        boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.04)'
      }}>
        {/* Chart Header */}
        <div style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 20,
          gap: 12
        }}>
          <div>
            <h3 style={{ fontSize: 15, fontWeight: 800, color: '#0f172a', margin: 0, letterSpacing: '-0.02em', display: 'flex', alignItems: 'center', gap: 7 }}>
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, borderRadius: 6, background: '#f0fdf4', border: '1px solid #bbf7d0' }}>
                <TrendingUp size={15} color="#15803d" />
              </span>
              Sales &amp; Revenue Progression
            </h3>
            <p style={{ fontSize: 12, color: '#64748b', margin: '4px 0 0' }}>
              {period === 'daily' && 'Hourly sales velocity and transaction distribution'}
              {period === 'weekly' && 'Daily revenue trends over the 7-day period'}
              {period === 'monthly' && 'Full month day-by-day revenue pattern'}
              {period === 'custom' && 'Timeline breakdown across custom dates'}
            </p>
          </div>

          {/* Chart View Switcher */}
          <div style={{
            display: 'flex',
            background: '#f1f5f9',
            padding: 3,
            borderRadius: 8,
            border: '1px solid #e2e8f0',
            gap: 3
          }}>
            <button
              onClick={() => setChartMode('revenue')}
              style={{
                padding: '5px 14px',
                borderRadius: 6,
                border: chartMode === 'revenue' ? '1px solid #bbf7d0' : '1px solid transparent',
                fontSize: 12,
                fontWeight: chartMode === 'revenue' ? 700 : 600,
                cursor: 'pointer',
                background: chartMode === 'revenue' ? '#f0fdf4' : 'transparent',
                color: chartMode === 'revenue' ? '#15803d' : '#64748b',
                boxShadow: chartMode === 'revenue' ? '0 1px 2px rgba(22,163,74,0.1)' : 'none',
                transition: 'all 0.15s ease'
              }}
            >
              Revenue (Rs.)
            </button>
            <button
              onClick={() => setChartMode('orders')}
              style={{
                padding: '5px 14px',
                borderRadius: 6,
                border: chartMode === 'orders' ? '1.5px solid #16a34a' : '1px solid transparent',
                fontSize: 12,
                fontWeight: chartMode === 'orders' ? 700 : 600,
                cursor: 'pointer',
                background: chartMode === 'orders' ? '#ffffff' : 'transparent',
                color: chartMode === 'orders' ? '#15803d' : '#64748b',
                boxShadow: chartMode === 'orders' ? '0 1px 3px rgba(22,163,74,0.12)' : 'none',
                transition: 'all 0.15s ease'
              }}
            >
              Orders Count
            </button>
            <button
              onClick={() => setChartMode('both')}
              style={{
                padding: '5px 14px',
                borderRadius: 6,
                border: chartMode === 'both' ? '1px solid #0f172a' : '1px solid transparent',
                fontSize: 12,
                fontWeight: chartMode === 'both' ? 700 : 600,
                cursor: 'pointer',
                background: chartMode === 'both' ? '#f1f5f9' : 'transparent',
                color: chartMode === 'both' ? '#0f172a' : '#64748b',
                boxShadow: chartMode === 'both' ? '0 1px 3px rgba(15,23,42,0.08)' : 'none',
                transition: 'all 0.15s ease'
              }}
            >
              Combined View
            </button>
          </div>
        </div>

        {/* Visual Graph Canvas */}
        <div style={{ width: '100%', height: 320 }}>
          {analytics && analytics.timeline.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              {chartMode === 'orders' ? (
                <BarChart data={analytics.timeline} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={{ stroke: '#e2e8f0' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip content={<CustomChartTooltip />} />
                  <Bar dataKey="orders" name="Orders" fill="#0f172a" radius={[6, 6, 0, 0]} maxBarSize={40} />
                </BarChart>
              ) : (
                <AreaChart data={analytics.timeline} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="revenueGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#16a34a" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#16a34a" stopOpacity={0.0} />
                    </linearGradient>
                    <linearGradient id="ordersGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0f172a" stopOpacity={0.20} />
                      <stop offset="95%" stopColor="#0f172a" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={{ stroke: '#e2e8f0' }}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="left"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(val) => `Rs.${(val / 1000).toFixed(0)}k`}
                  />
                  {chartMode === 'both' && (
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      axisLine={false}
                      tickLine={false}
                      allowDecimals={false}
                    />
                  )}
                  <Tooltip content={<CustomChartTooltip />} />
                  <Area
                    yAxisId="left"
                    type="monotone"
                    dataKey="revenue"
                    name="Revenue"
                    stroke="#16a34a"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#revenueGrad)"
                    activeDot={{ r: 5, stroke: '#16a34a', strokeWidth: 2, fill: '#ffffff' }}
                  />
                  {chartMode === 'both' && (
                    <Area
                      yAxisId="right"
                      type="monotone"
                      dataKey="orders"
                      name="Orders"
                      stroke="#0f172a"
                      strokeWidth={2}
                      strokeDasharray="4 4"
                      fillOpacity={1}
                      fill="url(#ordersGrad)"
                    />
                  )}
                </AreaChart>
              )}
            </ResponsiveContainer>
          ) : (
            <div style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              height: '100%',
              color: '#94a3b8'
            }}>
              <BarChart3 size={36} style={{ marginBottom: 8, opacity: 0.4 }} />
              <div style={{ fontSize: 13, fontWeight: 600 }}>No sales recorded for this period</div>
            </div>
          )}
        </div>

        {/* Highlights Bar underneath chart */}
        {analytics?.peakSlot && analytics.peakSlot.revenue > 0 && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            marginTop: 16,
            padding: '12px 16px',
            background: 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)',
            borderRadius: 10,
            border: '1px solid #fde68a'
          }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 30,
              height: 30,
              borderRadius: 8,
              background: '#ffffff',
              color: '#d97706',
              border: '1px solid #fde68a',
              boxShadow: '0 1px 3px rgba(217, 119, 6, 0.12)'
            }}>
              <Sparkles size={16} />
            </div>
            <div style={{ fontSize: 12.5, color: '#92400e' }}>
              <strong style={{ color: '#78350f' }}>Peak Performance Window:</strong> Highest sales occurred at{' '}
              <strong style={{ color: '#b45309', background: '#fef3c7', padding: '1px 6px', borderRadius: 4, border: '1px solid #fde68a' }}>{analytics.peakSlot.label}</strong> generating{' '}
              <strong style={{ color: '#15803d' }}>{formatCurrency(analytics.peakSlot.revenue)}</strong> across{' '}
              <strong style={{ color: '#0f172a' }}>{analytics.peakSlot.orders} orders</strong>.
            </div>
          </div>
        )}
      </div>

      {/* Secondary Visual Breakdowns Grid */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
        gap: 16
      }}>
        {/* Payment Methods Breakdown */}
        <div style={{
          background: '#ffffff',
          borderRadius: 12,
          border: '1px solid #e2e8f0',
          padding: 20,
          boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.04)'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <h3 style={{ fontSize: 14, fontWeight: 800, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: 7, letterSpacing: '-0.01em' }}>
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, borderRadius: 6, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                <CreditCard size={14} color="#0f172a" />
              </span>
              Payment Methods
            </h3>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#0f172a', background: '#f8fafc', padding: '2px 8px', borderRadius: 6, border: '1px solid #e2e8f0' }}>
              {analytics?.paymentBreakdown.reduce((sum, p) => sum + p.count, 0)} Total Payments
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 8 }}>
            {/* Donut Chart */}
            <div style={{ width: 125, height: 125, flexShrink: 0 }}>
              {analytics && analytics.paymentBreakdown.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={analytics.paymentBreakdown}
                      dataKey="total_amount"
                      nameKey="method"
                      cx="50%"
                      cy="50%"
                      innerRadius={36}
                      outerRadius={56}
                      paddingAngle={3}
                    >
                      {analytics.paymentBreakdown.map((entry) => (
                        <Cell
                          key={entry.method}
                          fill={PAYMENT_COLORS[entry.method] || '#94a3b8'}
                        />
                      ))}
                    </Pie>
                    <Tooltip formatter={(value: any) => formatCurrency(Number(value))} />
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: '#94a3b8' }}>
                  No Data
                </div>
              )}
            </div>

            {/* Payment List Details */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
              {['CASH', 'CARD', 'TRANSFER', 'MIXED'].map((method) => {
                const found = analytics?.paymentBreakdown.find((p) => p.method === method)
                const amount = found?.total_amount || 0
                const percent = found?.percent || 0
                const count = found?.count || 0
                const color = PAYMENT_COLORS[method] || '#64748b'
                const methodStyles: Record<string, { bg: string; border: string }> = {
                  CASH: { bg: '#f0fdf4', border: '#dcfce7' },
                  CARD: { bg: '#f8fafc', border: '#e2e8f0' },
                  TRANSFER: { bg: '#f1f5f9', border: '#cbd5e1' },
                  MIXED: { bg: '#fffbeb', border: '#fef3c7' }
                }
                const mStyle = methodStyles[method] || { bg: '#f8fafc', border: '#f1f5f9' }

                return (
                  <div key={method} style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '7px 10px',
                    borderRadius: 8,
                    background: mStyle.bg,
                    border: `1px solid ${mStyle.border}`
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ display: 'flex' }}>{PAYMENT_ICONS[method]}</span>
                      <span style={{ fontSize: 12, fontWeight: 700, color: '#0f172a' }}>
                        {method}
                      </span>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: 12, fontWeight: 800, color: color, fontVariantNumeric: 'tabular-nums' }}>
                        {formatCurrency(amount)}
                      </div>
                      <div style={{ fontSize: 10, color: '#64748b', fontWeight: 600 }}>
                        {count} txns · <strong style={{ color }}>{percent}%</strong>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* Top Selling Products */}
        <div style={{
          background: '#ffffff',
          borderRadius: 12,
          border: '1px solid #e2e8f0',
          padding: 20,
          boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.04)'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <h3 style={{ fontSize: 14, fontWeight: 800, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: 7, letterSpacing: '-0.01em' }}>
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, borderRadius: 6, background: '#fffbeb', border: '1px solid #fde68a' }}>
                <Award size={14} color="#d97706" />
              </span>
              Top Selling Products
            </h3>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#b45309', background: '#fffbeb', padding: '2px 8px', borderRadius: 6, border: '1px solid #fde68a' }}>
              By Revenue
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {analytics?.topProducts && analytics.topProducts.length > 0 ? (
              analytics.topProducts.slice(0, 5).map((prod, idx) => {
                const maxRev = analytics.topProducts[0]?.total_revenue || 1
                const pct = Math.round((prod.total_revenue / maxRev) * 100)
                const rankStyles = [
                  { bg: 'linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)', text: '#b45309', border: '#fcd34d', bar: '#16a34a' },
                  { bg: '#f0fdf4', text: '#15803d', border: '#bbf7d0', bar: '#16a34a' },
                  { bg: '#fff7ed', text: '#c2410c', border: '#fed7aa', bar: '#ea580c' },
                  { bg: '#f8fafc', text: '#334155', border: '#e2e8f0', bar: '#475569' },
                  { bg: '#f8fafc', text: '#475569', border: '#e2e8f0', bar: '#64748b' }
                ]
                const curRank = rankStyles[idx] || rankStyles[4]

                return (
                  <div key={prod.product_name} style={{
                    padding: '8px 12px',
                    borderRadius: 8,
                    background: '#f8fafc',
                    border: '1px solid #f1f5f9'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{
                          width: 20,
                          height: 20,
                          borderRadius: 6,
                          background: curRank.bg,
                          color: curRank.text,
                          border: `1px solid ${curRank.border}`,
                          fontSize: 10,
                          fontWeight: 800,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center'
                        }}>
                          {idx + 1}
                        </span>
                        <span style={{ fontSize: 12, fontWeight: 700, color: '#0f172a', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {prod.product_name}
                        </span>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <span style={{ fontSize: 12, fontWeight: 800, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>
                          {formatCurrency(prod.total_revenue)}
                        </span>
                        <span style={{ fontSize: 10, color: '#64748b', marginLeft: 6 }}>
                          ({prod.total_qty} sold)
                        </span>
                      </div>
                    </div>
                    {/* Progress Bar */}
                    <div style={{ height: 4, background: '#e2e8f0', borderRadius: 99, overflow: 'hidden' }}>
                      <div style={{
                        height: '100%',
                        width: `${pct}%`,
                        background: curRank.bar,
                        borderRadius: 99,
                        transition: 'width 0.4s ease'
                      }} />
                    </div>
                  </div>
                )
              })
            ) : (
              <div style={{ padding: 20, textAlign: 'center', color: '#94a3b8', fontSize: 12 }}>
                No product sales recorded in this period
              </div>
            )}
          </div>
        </div>

        {/* Category Breakdown */}
        <div style={{
          background: '#ffffff',
          borderRadius: 12,
          border: '1px solid #e2e8f0',
          padding: 20,
          boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.04)'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <h3 style={{ fontSize: 14, fontWeight: 800, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: 7, letterSpacing: '-0.01em' }}>
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, borderRadius: 6, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                <Layers size={14} color="#0f172a" />
              </span>
              Category Distribution
            </h3>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#475569', background: '#f1f5f9', padding: '2px 8px', borderRadius: 6, border: '1px solid #e2e8f0' }}>
              Sales Share
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {analytics?.categoryBreakdown && analytics.categoryBreakdown.length > 0 ? (
              analytics.categoryBreakdown.map((cat, idx) => {
                const totalRev = analytics.summary.total_revenue || 1
                const pct = ((cat.total_revenue / totalRev) * 100).toFixed(1)
                const catColor = CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length]

                return (
                  <div key={cat.category_name} style={{
                    padding: '8px 12px',
                    borderRadius: 8,
                    background: '#f8fafc',
                    border: '1px solid #f1f5f9'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{
                          width: 8,
                          height: 8,
                          borderRadius: 99,
                          background: catColor
                        }} />
                        <span style={{ fontSize: 12, fontWeight: 700, color: '#0f172a' }}>
                          {cat.category_name}
                        </span>
                      </div>
                      <div>
                        <span style={{ fontSize: 12, fontWeight: 800, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>
                          {formatCurrency(cat.total_revenue)}
                        </span>
                        <span style={{
                          fontSize: 10,
                          fontWeight: 700,
                          color: catColor,
                          background: `${catColor}15`,
                          padding: '1px 6px',
                          borderRadius: 4,
                          border: `1px solid ${catColor}35`,
                          marginLeft: 6
                        }}>
                          {pct}%
                        </span>
                      </div>
                    </div>
                    {/* Progress Bar */}
                    <div style={{ height: 4, background: '#e2e8f0', borderRadius: 99, overflow: 'hidden' }}>
                      <div style={{
                        height: '100%',
                        width: `${pct}%`,
                        background: catColor,
                        borderRadius: 99,
                        transition: 'width 0.4s ease'
                      }} />
                    </div>
                  </div>
                )
              })
            ) : (
              <div style={{ padding: 20, textAlign: 'center', color: '#94a3b8', fontSize: 12 }}>
                No category data for this period
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Detailed Chronological Breakdown & Recent Transactions */}
      <div style={{
        background: '#ffffff',
        borderRadius: 12,
        border: '1px solid #e2e8f0',
        padding: 20,
        boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.04)',
        marginBottom: 20
      }}>
        {/* Tabs */}
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          borderBottom: '1px solid #e2e8f0',
          paddingBottom: 14,
          marginBottom: 16
        }}>
          <div style={{
            display: 'inline-flex',
            background: '#f1f5f9',
            padding: 3,
            borderRadius: 8,
            border: '1px solid #e2e8f0',
            gap: 2
          }}>
            <button
              onClick={() => setTableTab('items')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 14px',
                borderRadius: 6,
                border: tableTab === 'items' ? '1.5px solid #16a34a' : '1px solid transparent',
                fontSize: 12,
                fontWeight: tableTab === 'items' ? 700 : 600,
                cursor: 'pointer',
                background: tableTab === 'items' ? '#ffffff' : 'transparent',
                color: tableTab === 'items' ? '#15803d' : '#64748b',
                boxShadow: tableTab === 'items' ? '0 1px 2px rgba(22,163,74,0.12)' : 'none',
                transition: 'all 0.15s ease'
              }}
            >
              <Package size={14} color={tableTab === 'items' ? '#16a34a' : '#64748b'} />
              <span>Item-Wise Performance Breakdown ({filteredAndSortedItems.length})</span>
            </button>
            <button
              onClick={() => setTableTab('orders')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 14px',
                borderRadius: 6,
                border: tableTab === 'orders' ? '1px solid #bbf7d0' : '1px solid transparent',
                fontSize: 12,
                fontWeight: tableTab === 'orders' ? 700 : 600,
                cursor: 'pointer',
                background: tableTab === 'orders' ? '#f0fdf4' : 'transparent',
                color: tableTab === 'orders' ? '#15803d' : '#64748b',
                boxShadow: tableTab === 'orders' ? '0 1px 2px rgba(22,163,74,0.08)' : 'none',
                transition: 'all 0.15s ease'
              }}
            >
              <Receipt size={14} color={tableTab === 'orders' ? '#16a34a' : '#64748b'} />
              <span>Completed Orders Log ({analytics?.recentOrders?.length || 0})</span>
            </button>
          </div>

          <span style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>
            {periodDisplayLabel}
          </span>
        </div>

        {/* Tab 1: Item-Wise Sales & Profit Performance Breakdown Table */}
        {tableTab === 'items' && (
          <div>
            {/* Quick Item Performance Highlights */}
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
              gap: 12,
              marginBottom: 16
            }}>
              <div style={{
                background: '#f8fafc',
                padding: '12px 16px',
                borderRadius: 10,
                border: '1px solid #e2e8f0'
              }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Total Units Sold
                </div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#0f172a', marginTop: 3, fontVariantNumeric: 'tabular-nums' }}>
                  {itemSummary.totalQty} units
                </div>
                <div style={{ fontSize: 11, color: '#64748b', fontWeight: 600, marginTop: 2 }}>
                  across {itemSummary.uniqueCount} unique menu items
                </div>
              </div>

              <div style={{
                background: '#f0fdf4',
                padding: '12px 16px',
                borderRadius: 10,
                border: '1px solid #bbf7d0'
              }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: '#166534', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Top Revenue Generator
                </div>
                <div style={{ fontSize: 15, fontWeight: 800, color: '#15803d', marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {itemSummary.topRevenueItem?.product_name || 'None'}
                </div>
                <div style={{ fontSize: 11, color: '#16a34a', fontWeight: 600, marginTop: 2 }}>
                  {itemSummary.topRevenueItem ? formatCurrency(itemSummary.topRevenueItem.total_revenue) : '-'} ({itemSummary.topRevenueItem?.total_qty || 0} sold)
                </div>
              </div>

              <div style={{
                background: '#ecfdf5',
                padding: '12px 16px',
                borderRadius: 10,
                border: '1px solid #a7f3d0'
              }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: '#065f46', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Most Profitable Item
                </div>
                <div style={{ fontSize: 15, fontWeight: 800, color: '#059669', marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {itemSummary.topProfitItem?.product_name || 'None'}
                </div>
                <div style={{ fontSize: 11, color: '#047857', fontWeight: 600, marginTop: 2 }}>
                  Profit: {itemSummary.topProfitItem ? formatCurrency(itemSummary.topProfitItem.gross_profit) : '-'}
                </div>
              </div>

              <div style={{
                background: '#fffbeb',
                padding: '12px 16px',
                borderRadius: 10,
                border: '1px solid #fde68a'
              }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: '#92400e', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Highest Margin Product
                </div>
                <div style={{ fontSize: 15, fontWeight: 800, color: '#b45309', marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {itemSummary.topMarginItem?.product_name || 'None'}
                </div>
                <div style={{ fontSize: 11, color: '#d97706', fontWeight: 600, marginTop: 2 }}>
                  {itemSummary.topMarginItem?.margin_pct || 0}% Gross Margin
                </div>
              </div>
            </div>

            {/* Interactive Search & Filter Controls */}
            <div style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              marginBottom: 16,
              padding: '10px 14px',
              background: '#f8fafc',
              borderRadius: 8,
              border: '1px solid #e2e8f0'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 260 }}>
                {/* Search Input */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  background: '#ffffff',
                  padding: '6px 12px',
                  borderRadius: 6,
                  border: '1px solid #cbd5e1',
                  flex: 1,
                  maxWidth: 320
                }}>
                  <Search size={14} color="#64748b" />
                  <input
                    type="text"
                    placeholder="Search item name, code or category..."
                    value={itemSearch}
                    onChange={(e) => setItemSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setItemSearch('')
                    }}
                    spellCheck={false}
                    autoComplete="off"
                    style={{
                      border: 'none',
                      background: 'transparent',
                      outline: 'none',
                      fontSize: 12,
                      width: '100%',
                      color: '#0f172a'
                    }}
                  />
                  {itemSearch && (
                    <button
                      onClick={() => setItemSearch('')}
                      style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 11, color: '#94a3b8' }}
                    >
                      ✕
                    </button>
                  )}
                </div>

                {/* Category Filter */}
                {uniqueCategories.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Filter size={13} color="#64748b" />
                    <select
                      value={itemCategoryFilter}
                      onChange={(e) => setItemCategoryFilter(e.target.value)}
                      style={{
                        padding: '6px 10px',
                        borderRadius: 6,
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        color: '#0f172a',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      <option value="ALL">All Categories</option>
                      {uniqueCategories.map((cat) => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Sort By Pills */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b' }}>Sort:</span>
                {[
                  { key: 'revenue', label: 'Revenue' },
                  { key: 'qty', label: 'Units Sold' },
                  { key: 'profit', label: 'Profit' },
                  { key: 'margin', label: 'Margin %' }
                ].map((s) => (
                  <button
                    key={s.key}
                    onClick={() => handleItemSort(s.key as ItemSortKey)}
                    title={itemSortKey === s.key ? 'Click again to reverse the order' : `Sort by ${s.label}`}
                    style={{
                      padding: '4px 12px',
                      borderRadius: 6,
                      border: '1px solid',
                      borderColor: itemSortKey === s.key ? '#16a34a' : '#cbd5e1',
                      background: itemSortKey === s.key ? '#f0fdf4' : '#ffffff',
                      color: itemSortKey === s.key ? '#15803d' : '#64748b',
                      fontSize: 11,
                      fontWeight: itemSortKey === s.key ? 700 : 600,
                      cursor: 'pointer',
                      boxShadow: itemSortKey === s.key ? '0 1px 2px rgba(22,163,74,0.15)' : 'none',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    {s.label}
                    {itemSortKey === s.key && (itemSortDir === 'desc' ? ' ↓' : ' ↑')}
                  </button>
                ))}
              </div>
            </div>

            {/* Item Performance Table */}
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                    {([
                      { key: 'code', label: 'Code', align: 'left', padding: '10px 12px', width: 60 },
                      { key: 'name', label: 'Product / Item Name', align: 'left', padding: '10px 14px' },
                      { key: 'category', label: 'Category', align: 'left', padding: '10px 12px' },
                      { key: 'price', label: 'Price / Cost', align: 'right', padding: '10px 12px' },
                      { key: 'qty', label: 'Units Sold', align: 'center', padding: '10px 14px', width: 120 },
                      { key: 'revenue', label: 'Revenue', align: 'right', padding: '10px 14px' },
                      { key: 'cogs', label: 'COGS Cost', align: 'right', padding: '10px 14px' },
                      { key: 'profit', label: 'Gross Profit', align: 'right', padding: '10px 14px' },
                      { key: 'margin', label: 'Margin %', align: 'center', padding: '10px 12px' },
                      { key: 'revenue', label: 'Share', align: 'right', padding: '10px 12px', shareCol: true }
                    ] as Array<{ key: ItemSortKey; label: string; align: 'left' | 'right' | 'center'; padding: string; width?: number; shareCol?: boolean }>).map((col) => {
                      const active = itemSortKey === col.key && !col.shareCol
                      return (
                        <th
                          key={col.label}
                          onClick={() => handleItemSort(col.key)}
                          title={active ? 'Click again to reverse the order' : `Sort by ${col.label}`}
                          aria-sort={active ? (itemSortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                          style={{
                            textAlign: col.align,
                            padding: col.padding,
                            width: col.width,
                            fontWeight: 700,
                            color: active ? '#15803d' : '#475569',
                            textTransform: 'uppercase',
                            letterSpacing: '0.04em',
                            fontSize: 10,
                            cursor: 'pointer',
                            userSelect: 'none',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {col.label}
                          <span style={{ marginLeft: 3, opacity: active ? 1 : 0.25 }}>
                            {active ? (itemSortDir === 'asc' ? '↑' : '↓') : '↕'}
                          </span>
                        </th>
                      )
                    })}
                  </tr>
                </thead>
                <tbody>
                  {filteredAndSortedItems.length > 0 ? (
                    filteredAndSortedItems.map((item, idx) => {
                      const qtyBarWidth = Math.min(100, Math.round(((Number(item.total_qty) || 0) / maxShownQty) * 100))
                      const isTopSeller = `${item.product_id}|${item.product_name}` === topSellerKey
                      const itemHasCost = (Number(item.total_cogs) || 0) > 0

                      return (
                        <tr
                          key={`${item.product_id}|${item.product_name}|${item.item_code}`}
                          style={{
                            borderBottom: '1px solid #f1f5f9',
                            background: idx % 2 === 0 ? '#ffffff' : '#fafbfc',
                            transition: 'background 0.15s ease'
                          }}
                        >
                          <td style={{ padding: '10px 12px', color: '#64748b', fontWeight: 600 }}>
                            <span style={{
                              fontSize: 10,
                              background: '#f1f5f9',
                              padding: '2px 6px',
                              borderRadius: 4,
                              border: '1px solid #e2e8f0',
                              color: '#475569'
                            }}>
                              {item.item_code || idx + 1}
                            </span>
                          </td>

                          <td style={{ padding: '10px 14px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ fontWeight: 700, color: '#0f172a', fontSize: 13 }}>
                                {item.product_name}
                              </span>
                              {isTopSeller && (
                                <span style={{
                                  background: '#fef3c7',
                                  color: '#b45309',
                                  border: '1px solid #fde68a',
                                  fontSize: 9,
                                  fontWeight: 800,
                                  padding: '1px 6px',
                                  borderRadius: 4,
                                  letterSpacing: '0.03em'
                                }}>
                                  TOP SELLER
                                </span>
                              )}
                              {itemHasCost && item.margin_pct >= 50 && (
                                <span style={{
                                  background: '#f0fdf4',
                                  color: '#059669',
                                  border: '1px solid #bbf7d0',
                                  fontSize: 9,
                                  fontWeight: 700,
                                  padding: '1px 6px',
                                  borderRadius: 4
                                }}>
                                  HIGH MARGIN
                                </span>
                              )}
                            </div>
                          </td>

                          <td style={{ padding: '10px 12px', color: '#475569', fontWeight: 600 }}>
                            <span style={{
                              background: '#f1f5f9',
                              border: '1px solid #e2e8f0',
                              padding: '2px 8px',
                              borderRadius: 4,
                              fontSize: 11
                            }}>
                              {item.category_name}
                            </span>
                          </td>

                          <td style={{ padding: '10px 12px', textAlign: 'right' }}>
                            <div style={{ fontWeight: 700, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>
                              {formatCurrency(item.avg_unit_price)}
                            </div>
                            <div style={{ fontSize: 10, color: '#64748b' }}>
                              Cost: {formatCurrency(item.avg_cost_price)}
                            </div>
                          </td>

                          <td style={{ padding: '10px 14px', textAlign: 'center' }}>
                            <div style={{ fontWeight: 800, color: '#0f172a', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
                              {formatReportQty(item.total_qty)}
                            </div>
                            <div style={{ width: '100%', height: 4, background: '#e2e8f0', borderRadius: 99, marginTop: 4, overflow: 'hidden' }}>
                              <div style={{
                                height: '100%',
                                width: `${qtyBarWidth}%`,
                                background: isTopSeller ? '#16a34a' : '#0f172a',
                                borderRadius: 99
                              }} />
                            </div>
                          </td>

                          <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 800, color: '#0f172a', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
                            {formatCurrency(item.total_revenue)}
                          </td>

                          <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 600, color: '#64748b', fontVariantNumeric: 'tabular-nums' }}>
                            {formatCurrency(item.total_cogs)}
                          </td>

                          <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 700, color: item.gross_profit >= 0 ? '#059669' : '#e11d48', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
                            {formatCurrency(item.gross_profit)}
                          </td>

                          <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                            {itemHasCost ? (
                              <span style={{
                                display: 'inline-block',
                                padding: '2px 8px',
                                borderRadius: 4,
                                fontSize: 11,
                                fontWeight: 700,
                                background: '#f1f5f9',
                                border: '1px solid #e2e8f0',
                                color: '#0f172a'
                              }}>
                                {item.margin_pct}%
                              </span>
                            ) : (
                              <span
                                title="This item has no cost price, so its profit and margin are unknown"
                                style={{
                                  display: 'inline-block',
                                  padding: '2px 8px',
                                  borderRadius: 4,
                                  fontSize: 10.5,
                                  fontWeight: 700,
                                  background: '#fffbeb',
                                  border: '1px solid #fde68a',
                                  color: '#b45309',
                                  whiteSpace: 'nowrap'
                                }}
                              >
                                No cost
                              </span>
                            )}
                          </td>

                          <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600, color: '#64748b', fontVariantNumeric: 'tabular-nums' }}>
                            {item.revenue_share_pct}%
                          </td>
                        </tr>
                      )
                    })
                  ) : (
                    <tr>
                      <td colSpan={10} style={{ padding: 32, textAlign: 'center', color: '#94a3b8' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                          <Package size={28} color="#cbd5e1" />
                          <span style={{ fontSize: 13, fontWeight: 600 }}>No item sales recorded matching your filters</span>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>

                {/* Totals Summary Footer */}
                {filteredAndSortedItems.length > 0 && (
                  <tfoot>
                    <tr style={{ background: '#f8fafc', borderTop: '2px solid #e2e8f0', fontWeight: 800 }}>
                      <td colSpan={4} style={{ padding: '12px 14px', color: '#0f172a' }}>
                        TOTALS ({filteredAndSortedItems.length} Products Displayed)
                      </td>
                      <td style={{ padding: '12px 14px', textAlign: 'center', color: '#0f172a', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
                        {formatReportQty(filteredAndSortedItems.reduce((sum, i) => sum + (Number(i.total_qty) || 0), 0))} units
                      </td>
                      <td style={{ padding: '12px 14px', textAlign: 'right', color: '#0f172a', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
                        {formatCurrency(filteredAndSortedItems.reduce((sum, i) => sum + i.total_revenue, 0))}
                      </td>
                      <td style={{ padding: '12px 14px', textAlign: 'right', color: '#64748b', fontVariantNumeric: 'tabular-nums' }}>
                        {formatCurrency(filteredAndSortedItems.reduce((sum, i) => sum + i.total_cogs, 0))}
                      </td>
                      <td style={{ padding: '12px 14px', textAlign: 'right', color: '#059669', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
                        {formatCurrency(filteredAndSortedItems.reduce((sum, i) => sum + i.gross_profit, 0))}
                      </td>
                      <td style={{ padding: '12px 14px', textAlign: 'center', color: '#0f172a' }}>
                        {(() => {
                          const rev = filteredAndSortedItems.reduce((sum, i) => sum + i.total_revenue, 0)
                          const prof = filteredAndSortedItems.reduce((sum, i) => sum + i.gross_profit, 0)
                          return rev > 0 ? `${((prof / rev) * 100).toFixed(1)}%` : '0%'
                        })()}
                      </td>
                      <td style={{ padding: '12px 14px', textAlign: 'right', color: '#0f172a' }}>
                        {(() => {
                          const shareSum = filteredAndSortedItems.reduce((sum, i) => sum + i.revenue_share_pct, 0)
                          return `${Math.min(100, Math.round(shareSum))}%`
                        })()}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        )}

        {/* Tab 2: Individual Completed Orders Log */}
        {tableTab === 'orders' && (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                  <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', fontSize: 10 }}>Order No.</th>
                  <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', fontSize: 10 }}>Time</th>
                  <th style={{ textAlign: 'center', padding: '10px 14px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', fontSize: 10 }}>Items</th>
                  <th style={{ textAlign: 'center', padding: '10px 14px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', fontSize: 10 }}>Payment</th>
                  <th style={{ textAlign: 'right', padding: '10px 14px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', fontSize: 10 }}>Discount</th>
                  <th style={{ textAlign: 'right', padding: '10px 14px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', fontSize: 10 }}>Total Amount</th>
                  <th style={{ textAlign: 'center', padding: '10px 14px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', fontSize: 10 }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {analytics?.recentOrders && analytics.recentOrders.length > 0 ? (
                  analytics.recentOrders.map((ord, idx) => (
                    <tr
                      key={ord.id || ord.order_no}
                      style={{
                        borderBottom: '1px solid #f1f5f9',
                        background: idx % 2 === 0 ? '#ffffff' : '#fafbfc'
                      }}
                    >
                      <td style={{ padding: '10px 14px', fontWeight: 700, color: '#0f172a' }}>
                        {ord.order_no}
                      </td>
                      <td style={{ padding: '10px 14px', color: '#64748b' }}>
                        {formatDateTime(ord.created_at)}
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'center', fontWeight: 600, color: '#475569' }}>
                        {ord.items_count || 1} items
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'center' }}>
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          fontSize: 11,
                          fontWeight: 600,
                          padding: '2px 8px',
                          borderRadius: 4,
                          background: '#f8fafc',
                          border: '1px solid #e2e8f0',
                          color: '#0f172a'
                        }}>
                          {PAYMENT_ICONS[ord.payment_method] || null}
                          {ord.payment_method}
                        </span>
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'right', color: '#64748b', fontVariantNumeric: 'tabular-nums' }}>
                        {ord.discount_amount > 0 ? formatCurrency(ord.discount_amount) : '-'}
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 800, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>
                        {formatCurrency(ord.total_amount)}
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'center' }}>
                        <span style={{
                          background: '#f0fdf4',
                          color: '#059669',
                          border: '1px solid #bbf7d0',
                          fontSize: 10,
                          fontWeight: 700,
                          padding: '2px 8px',
                          borderRadius: 4
                        }}>
                          COMPLETED
                        </span>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={7} style={{ padding: 24, textAlign: 'center', color: '#94a3b8' }}>
                      No orders completed in this period
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
      </>
      )}

      {/* ───── VIEW MODE 2: OWNER'S EXECUTIVE BUSINESS INTELLIGENCE HUB ───── */}
      {viewMode === 'owner' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>

          {/* ── P&L Scoreboard Card ── */}
          <div style={{
            background: '#ffffff',
            borderRadius: 12,
            border: '1px solid #e2e8f0',
            padding: 24,
            boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.04)'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, borderRadius: 6, background: '#fffbeb', border: '1px solid #fde68a' }}>
                    <Crown size={16} color="#d97706" />
                  </span>
                  <h3 style={{ fontSize: 16, fontWeight: 800, margin: 0, color: '#0f172a', letterSpacing: '-0.02em' }}>
                    Executive Profit &amp; Loss (P&amp;L) Statement
                  </h3>
                </div>
                <p style={{ fontSize: 12, color: '#64748b', margin: '4px 0 0' }}>
                  Comprehensive financial summary for {periodDisplayLabel}.
                </p>
              </div>
              <div style={{
                display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 12px',
                borderRadius: 6,
                background: owner.netProfit >= 0 ? '#f0fdf4' : '#fff1f2',
                border: `1px solid ${owner.netProfit >= 0 ? '#bbf7d0' : '#fecdd3'}`,
                color: owner.netProfit >= 0 ? '#059669' : '#e11d48',
                fontSize: 12, fontWeight: 700
              }}>
                <ShieldCheck size={14} />
                <span>Net Margin: {owner.netProfitMargin}%</span>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 20 }}>
              <div
                onClick={() => setDetailModal('revenue')}
                role="button"
                tabIndex={0}
                style={{ background: '#f0fdf4', padding: '16px 18px', borderRadius: 10, border: '1px solid #bbf7d0', cursor: 'pointer', transition: 'all 0.15s ease' }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#16a34a'; e.currentTarget.style.transform = 'translateY(-1px)' }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#bbf7d0'; e.currentTarget.style.transform = 'none' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: 10, fontWeight: 700, color: '#166534', textTransform: 'uppercase', letterSpacing: '0.04em' }}>1. Gross Revenue ↗</span>
                  <DollarSign size={15} color="#16a34a" />
                </div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#15803d', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(analytics?.summary?.total_revenue || 0)}</div>
                <div style={{ fontSize: 11, color: '#16a34a', marginTop: 4 }}>{analytics?.summary?.total_orders || 0} completed orders</div>
              </div>

              <div
                onClick={() => setDetailModal('profit')}
                role="button"
                tabIndex={0}
                style={{ background: '#f8fafc', padding: '16px 18px', borderRadius: 10, border: '1px solid #e2e8f0', cursor: 'pointer', transition: 'all 0.15s ease' }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#0f172a'; e.currentTarget.style.transform = 'translateY(-1px)' }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#e2e8f0'; e.currentTarget.style.transform = 'none' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: 10, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>2. Product Cost (COGS) ↗</span>
                  <Layers size={15} color="#0f172a" />
                </div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(analytics?.summary?.total_cost || 0)}</div>
                <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>Wholesale &amp; purchase cost of goods sold</div>
              </div>

              <div
                onClick={() => setDetailModal('profit')}
                role="button"
                tabIndex={0}
                style={{ background: '#f0fdf4', padding: '16px 18px', borderRadius: 10, border: '1px solid #bbf7d0', cursor: 'pointer', transition: 'all 0.15s ease' }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#16a34a'; e.currentTarget.style.transform = 'translateY(-1px)' }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#bbf7d0'; e.currentTarget.style.transform = 'none' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: 10, fontWeight: 700, color: '#166534', textTransform: 'uppercase', letterSpacing: '0.04em' }}>3. Gross Profit ↗</span>
                  <TrendingUp size={15} color="#15803d" />
                </div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#15803d', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(owner.grossProfit)}</div>
                <div style={{ fontSize: 11, color: '#16a34a', marginTop: 4 }}>Gross Margin: <strong style={{ color: '#15803d' }}>{owner.grossProfitMargin}%</strong></div>
              </div>

              <div
                onClick={() => setDetailModal('expenses')}
                role="button"
                tabIndex={0}
                style={{ background: '#fef2f2', padding: '16px 18px', borderRadius: 10, border: '1px solid #fecaca', cursor: 'pointer', transition: 'all 0.15s ease' }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#dc2626'; e.currentTarget.style.transform = 'translateY(-1px)' }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#fecaca'; e.currentTarget.style.transform = 'none' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: 10, fontWeight: 700, color: '#991b1b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>4. Operating Expenses ↗</span>
                  <TrendingDown size={15} color="#dc2626" />
                </div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#dc2626', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(owner.totalExpenses)}</div>
                <div style={{ fontSize: 11, color: '#b91c1c', marginTop: 4 }}>{owner.expenseCategories.length} expense categories logged</div>
              </div>

              <div
                onClick={() => setDetailModal('profit')}
                role="button"
                tabIndex={0}
                style={{
                  background: owner.netProfit >= 0 ? '#ecfdf5' : '#fff1f2',
                  padding: '16px 18px', borderRadius: 10,
                  border: `1px solid ${owner.netProfit >= 0 ? '#a7f3d0' : '#fecdd3'}`,
                  cursor: 'pointer', transition: 'all 0.15s ease'
                }}
                onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-1px)' }}
                onMouseLeave={(e) => { e.currentTarget.style.transform = 'none' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: 10, fontWeight: 800, color: owner.netProfit >= 0 ? '#065f46' : '#991b1b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>5. Net Bottom Line ↗</span>
                  <Crown size={15} color={owner.netProfit >= 0 ? '#059669' : '#e11d48'} />
                </div>
                <div style={{ fontSize: 22, fontWeight: 900, color: owner.netProfit >= 0 ? '#059669' : '#e11d48', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(owner.netProfit)}</div>
                <div style={{ fontSize: 11, fontWeight: 600, color: owner.netProfit >= 0 ? '#047857' : '#be123c', marginTop: 4 }}>Take-Home: {owner.netProfitMargin}% of revenue</div>
              </div>
            </div>

            {analytics && analytics.summary.total_revenue > 0 && (
              <div style={{ padding: '14px 16px', background: '#f8fafc', borderRadius: 8, border: '1px solid #e2e8f0' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, marginBottom: 8, color: '#0f172a' }}>
                  <span>Revenue Capital Allocation Waterfall</span>
                  <span style={{ color: '#64748b' }}>100% of {formatCurrency(analytics.summary.total_revenue)}</span>
                </div>
                <div style={{ display: 'flex', height: 10, borderRadius: 99, overflow: 'hidden', background: '#e2e8f0', gap: 2 }}>
                  <div style={{ width: `${Math.min(100, Math.max(0, (analytics.summary.total_cost / analytics.summary.total_revenue) * 100))}%`, background: '#0f172a' }} />
                  <div style={{ width: `${Math.min(100, Math.max(0, (owner.totalExpenses / analytics.summary.total_revenue) * 100))}%`, background: '#dc2626' }} />
                  <div style={{ width: `${Math.min(100, Math.max(0, (owner.netProfit / analytics.summary.total_revenue) * 100))}%`, background: owner.netProfit >= 0 ? '#059669' : '#e11d48' }} />
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 10, fontSize: 11, color: '#475569' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: 2, background: '#0f172a' }} /><span>COGS: <strong style={{ color: '#0f172a' }}>{Math.round((analytics.summary.total_cost / analytics.summary.total_revenue) * 100)}%</strong> ({formatCurrency(analytics.summary.total_cost)})</span></div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: 2, background: '#dc2626' }} /><span>Expenses: <strong style={{ color: '#dc2626' }}>{Math.round((owner.totalExpenses / analytics.summary.total_revenue) * 100)}%</strong> ({formatCurrency(owner.totalExpenses)})</span></div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: 2, background: owner.netProfit >= 0 ? '#059669' : '#e11d48' }} /><span>Net Profit: <strong style={{ color: owner.netProfit >= 0 ? '#059669' : '#e11d48' }}>{owner.netProfitMargin}%</strong> ({formatCurrency(owner.netProfit)})</span></div>
                </div>
              </div>
            )}
          </div>

          {/* ── Cash Reconciliation Label ── */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, paddingLeft: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, borderRadius: 6, background: '#fffbeb', border: '1px solid #fde68a' }}>
                <Wallet size={14} color="#d97706" />
              </span>
              <span style={{ fontSize: 13, fontWeight: 800, color: '#0f172a' }}>Counter Cash Reconciliation &amp; Drawer Audit</span>
              <span style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>Real-time physical cash tracking</span>
            </div>
            {(window as any).electronAPI?.createCashSession && (
              <button
                type="button"
                onClick={() => setShowFloatModal(true)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 12px',
                  borderRadius: 8,
                  border: '1px solid #bae6fd',
                  background: '#f0f9ff',
                  color: '#0369a1',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                <Wallet size={13} color="#0284c7" />
                <span>Add / Update Drawer Float</span>
              </button>
            )}
          </div>

          {/* ── Cash Reconciliation 4 standalone cards ── */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14 }}>
            {/* 1. Opening Float */}
            <div
              onClick={() => setDetailModal('cash')}
              role="button"
              tabIndex={0}
              style={{ background: '#ffffff', border: '1px solid #bae6fd', padding: '18px 20px', borderRadius: 12, boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.04)', cursor: 'pointer', transition: 'all 0.15s ease' }}
              onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#0284c7'; e.currentTarget.style.transform = 'translateY(-1px)' }}
              onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#bae6fd'; e.currentTarget.style.transform = 'none' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <div style={{ width: 28, height: 28, borderRadius: 6, background: '#f0f9ff', border: '1px solid #bae6fd', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#0284c7' }}>
                  <Wallet size={16} />
                </div>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#0369a1' }}>Opening Float (Start)</span>
              </div>
              <div style={{ fontSize: 24, fontWeight: 800, color: '#0284c7', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(owner.cashDrawer.openingFloat || 0)}</div>
              <div style={{ fontSize: 11, color: '#0284c7', marginTop: 4 }}>
                {(owner.cashDrawer.sessions || []).length > 0
                  ? `${owner.cashDrawer.sessions!.length} drawer ${owner.cashDrawer.sessions!.length === 1 ? 'session' : 'sessions'} · ${owner.cashDrawer.sessions![0].cashier_name || 'Cashier'} (${owner.cashDrawer.sessions![0].terminal_id})`
                  : 'No opening float recorded for this period'}
              </div>
            </div>

            {/* 2. Cash Inflow */}
            <div
              onClick={() => setDetailModal('cash')}
              role="button"
              tabIndex={0}
              style={{ background: '#ffffff', border: '1px solid #bbf7d0', padding: '18px 20px', borderRadius: 12, boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.04)', cursor: 'pointer', transition: 'all 0.15s ease' }}
              onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#16a34a'; e.currentTarget.style.transform = 'translateY(-1px)' }}
              onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#bbf7d0'; e.currentTarget.style.transform = 'none' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <div style={{ width: 28, height: 28, borderRadius: 6, background: '#f0fdf4', border: '1px solid #bbf7d0', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#16a34a' }}>
                  <ArrowUpRight size={16} />
                </div>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#166534' }}>Cash Inflow (Sales) ↗</span>
              </div>
              <div style={{ fontSize: 24, fontWeight: 800, color: '#15803d', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(owner.cashDrawer.cashSales)}</div>
              <div style={{ fontSize: 11, color: '#16a34a', marginTop: 4 }}>Collected directly from cash customers</div>
            </div>

            {/* 3. Cash Outflow */}
            <div
              onClick={() => setDetailModal('cash')}
              role="button"
              tabIndex={0}
              style={{ background: '#ffffff', border: '1px solid #fecaca', padding: '18px 20px', borderRadius: 12, boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.04)', cursor: 'pointer', transition: 'all 0.15s ease' }}
              onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#dc2626'; e.currentTarget.style.transform = 'translateY(-1px)' }}
              onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#fecaca'; e.currentTarget.style.transform = 'none' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <div style={{ width: 28, height: 28, borderRadius: 6, background: '#fef2f2', border: '1px solid #fecaca', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#dc2626' }}>
                  <ArrowDownRight size={16} />
                </div>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#991b1b' }}>Cash Outflow (Expenses) ↘</span>
              </div>
              <div style={{ fontSize: 24, fontWeight: 800, color: '#dc2626', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(owner.cashDrawer.cashExpenses)}</div>
              <div style={{ fontSize: 11, color: '#b91c1c', marginTop: 4 }}>Petty cash & vendor payouts from drawer</div>
            </div>

            {/* 4. Expected Cash In Register */}
            <div
              onClick={() => setDetailModal('cash')}
              role="button"
              tabIndex={0}
              style={{ background: '#ffffff', border: '1px solid #fde68a', padding: '18px 20px', borderRadius: 12, boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.04)', cursor: 'pointer', transition: 'all 0.15s ease' }}
              onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#d97706'; e.currentTarget.style.transform = 'translateY(-1px)' }}
              onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#fde68a'; e.currentTarget.style.transform = 'none' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <div style={{ width: 28, height: 28, borderRadius: 6, background: '#fffbeb', border: '1px solid #fde68a', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#d97706' }}>
                  <Coins size={16} />
                </div>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#92400e' }}>Expected In Register</span>
              </div>
              <div style={{ fontSize: 24, fontWeight: 800, color: '#d97706', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(owner.cashDrawer.netCashEstimated)}</div>
              <div style={{ fontSize: 11, color: '#b45309', marginTop: 4 }}>Opening Float + Sales - Payouts</div>
            </div>
          </div>

          {/* ── Cash Drawer Opening Float Log (Visible immediately to Owner) ── */}
          {(owner.cashDrawer.sessions || []).length > 0 && (
            <div style={{ background: '#ffffff', borderRadius: 12, border: '1px solid #bae6fd', padding: '16px 20px', boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.04)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Wallet size={15} color="#0284c7" />
                  <h4 style={{ fontSize: 13.5, fontWeight: 800, margin: 0, color: '#0f172a' }}>
                    Cash Drawer Float Entries ({owner.cashDrawer.sessions!.length})
                  </h4>
                </div>
                <span style={{ fontSize: 12, fontWeight: 800, color: '#0284c7' }}>
                  Total Float: {formatCurrency(owner.cashDrawer.openingFloat || 0)}
                </span>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead>
                    <tr style={{ background: '#f0f9ff', borderBottom: '1px solid #bae6fd', color: '#0369a1' }}>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 700 }}>Date</th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 700 }}>Terminal</th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 700 }}>Added By</th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 700 }}>Notes / Breakdown</th>
                      <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700 }}>Drawer Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {owner.cashDrawer.sessions!.map((s) => (
                      <tr key={s.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '8px 10px', fontWeight: 600, color: '#0f172a' }}>{dayjs(s.session_date).format('DD MMM YYYY')}</td>
                        <td style={{ padding: '8px 10px' }}>
                          <span style={{ background: '#e0f2fe', color: '#0369a1', padding: '2px 8px', borderRadius: 99, fontSize: 11, fontWeight: 700 }}>
                            {s.terminal_id || 'T1'}
                          </span>
                        </td>
                        <td style={{ padding: '8px 10px', fontWeight: 700, color: '#334155' }}>{s.cashier_name || 'Staff'}</td>
                        <td style={{ padding: '8px 10px', color: '#64748b' }}>{s.notes || 'Direct entry'}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800, color: '#0284c7', fontVariantNumeric: 'tabular-nums' }}>
                          {formatCurrency(Number(s.opening_float) || 0)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ── Staff & Cashier Accountability – standalone card ── */}
          <div style={{ background: '#ffffff', borderRadius: 12, border: '1px solid #e2e8f0', padding: '20px 24px', boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.04)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, borderRadius: 6, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                <Users size={15} color="#0f172a" />
              </span>
              <div>
                <h4 style={{ fontSize: 14, fontWeight: 800, margin: 0, color: '#0f172a', letterSpacing: '-0.01em' }}>Staff &amp; Cashier Accountability Matrix</h4>
                <div style={{ fontSize: 11, color: '#64748b' }}>Track billing volumes, revenue contribution, and discounts given per staff</div>
              </div>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                    <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 700, color: '#475569', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Cashier</th>
                    <th style={{ padding: '8px 10px', textAlign: 'center', fontWeight: 700, color: '#475569', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Orders</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#475569', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Revenue</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#475569', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Discounts</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#475569', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Avg Ticket</th>
                  </tr>
                </thead>
                <tbody>
                  {owner.cashierPerformance.length > 0 ? (
                    owner.cashierPerformance.map((c, idx) => (
                      <tr key={idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '8px 10px', fontWeight: 700, color: '#0f172a' }}>{c.cashier_name}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                          <span style={{ background: '#f1f5f9', border: '1px solid #e2e8f0', padding: '2px 8px', borderRadius: 4, fontWeight: 700, color: '#0f172a' }}>
                            {c.orders_count}
                          </span>
                        </td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800, color: '#15803d', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(c.total_revenue)}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', color: '#d97706', fontVariantNumeric: 'tabular-nums' }}>{c.total_discount > 0 ? formatCurrency(c.total_discount) : '-'}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', color: '#64748b', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(c.avg_ticket)}</td>
                      </tr>
                    ))
                  ) : (
                    <tr><td colSpan={5} style={{ padding: 16, textAlign: 'center', color: '#94a3b8' }}>No cashier transactions recorded for this period</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* ── POS Terminal Sales – standalone card ── */}
          <div style={{ background: '#ffffff', borderRadius: 12, border: '1px solid #e2e8f0', padding: '20px 24px', boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.04)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, borderRadius: 6, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                <Monitor size={15} color="#0f172a" />
              </span>
              <div>
                <h4 style={{ fontSize: 14, fontWeight: 800, margin: 0, color: '#0f172a', letterSpacing: '-0.01em' }}>POS Terminal Sales Performance</h4>
                <div style={{ fontSize: 11, color: '#64748b' }}>Compare workload and billings across Counter Terminals</div>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {owner.terminalPerformance.length > 0 ? (
                owner.terminalPerformance.map((t, idx) => {
                  const totalRev = analytics?.summary?.total_revenue || 1
                  const share = Math.round((t.total_revenue / totalRev) * 100)
                  return (
                    <div key={idx} style={{ padding: '12px 14px', borderRadius: 8, background: '#f8fafc', border: '1px solid #f1f5f9' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontWeight: 800, fontSize: 11, padding: '2px 8px', borderRadius: 4, background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#15803d' }}>{t.terminal_id}</span>
                          <span style={{ fontSize: 12, color: '#64748b' }}>{t.orders_count} orders completed</span>
                        </div>
                        <span style={{ fontSize: 14, fontWeight: 800, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(t.total_revenue)}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div style={{ flex: 1, height: 4, borderRadius: 99, background: '#e2e8f0', overflow: 'hidden' }}>
                          <div style={{ width: `${share}%`, height: '100%', background: '#0f172a' }} />
                        </div>
                        <span style={{ fontSize: 11, fontWeight: 700, color: '#0f172a' }}>{share}%</span>
                      </div>
                    </div>
                  )
                })
              ) : (
                <div style={{ padding: 24, textAlign: 'center', color: '#94a3b8', fontSize: 12 }}>No terminal records for this period</div>
              )}
            </div>
          </div>

          {/* ── Operating Expenses Breakdown – standalone card ── */}
          <div style={{ background: '#ffffff', borderRadius: 12, border: '1px solid #e2e8f0', padding: '20px 24px', boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.04)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, borderRadius: 6, background: '#fef2f2', border: '1px solid #fecaca' }}>
                  <TrendingDown size={15} color="#dc2626" />
                </span>
                <div>
                  <h4 style={{ fontSize: 14, fontWeight: 800, margin: 0, color: '#0f172a', letterSpacing: '-0.01em' }}>Operating Expenses Breakdown</h4>
                  <div style={{ fontSize: 11, color: '#64748b' }}>Expenses categorized from store expenses registry</div>
                </div>
              </div>
              <span style={{ fontSize: 13, fontWeight: 800, color: '#dc2626', fontVariantNumeric: 'tabular-nums' }}>Total: {formatCurrency(owner.totalExpenses)}</span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                    <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 700, color: '#475569', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Category</th>
                    <th style={{ padding: '8px 10px', textAlign: 'center', fontWeight: 700, color: '#475569', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Vouchers</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#475569', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Amount</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#475569', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Share %</th>
                  </tr>
                </thead>
                <tbody>
                  {owner.expenseCategories.length > 0 ? (
                    owner.expenseCategories.map((exp, idx) => {
                      const share = owner.totalExpenses > 0 ? Math.round((exp.total_amount / owner.totalExpenses) * 100) : 0
                      return (
                        <tr key={idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '8px 10px', fontWeight: 700, color: '#0f172a' }}>{exp.category}</td>
                          <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                            <span style={{ background: '#f1f5f9', border: '1px solid #e2e8f0', padding: '2px 6px', borderRadius: 4, fontWeight: 600, color: '#0f172a' }}>
                              {exp.count}
                            </span>
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800, color: '#dc2626', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(exp.total_amount)}</td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', color: '#64748b', fontWeight: 600 }}>{share}%</td>
                        </tr>
                      )
                    })
                  ) : (
                    <tr><td colSpan={4} style={{ padding: 20, textAlign: 'center', color: '#94a3b8' }}>No operating expenses logged for this period</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* ── Inventory Capital Valuation – standalone card ── */}
          <div style={{ background: '#ffffff', borderRadius: 12, border: '1px solid #e2e8f0', padding: '20px 24px', boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.04)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, borderRadius: 6, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                  <Package size={15} color="#0f172a" />
                </span>
                <div>
                  <h4 style={{ fontSize: 14, fontWeight: 800, margin: 0, color: '#0f172a', letterSpacing: '-0.01em' }}>Inventory Capital Valuation &amp; Spoilage Audit</h4>
                  <div style={{ fontSize: 11, color: '#64748b' }}>Live snapshot of locked capital, potential retail margin, and spoilage losses</div>
                </div>
              </div>
              <button
                onClick={() => setDetailModal('inventory')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '5px 12px',
                  borderRadius: 6,
                  border: '1px solid #e2e8f0',
                  background: '#f8fafc',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  color: '#0f172a',
                  transition: 'all 0.15s ease'
                }}
              >
                <span>Full Audit ↗</span>
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 14 }}>
              <div
                onClick={() => setDetailModal('inventory')}
                style={{ background: '#f8fafc', padding: '14px 16px', borderRadius: 8, border: '1px solid #e2e8f0', cursor: 'pointer', transition: 'all 0.15s ease' }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#0f172a'; e.currentTarget.style.transform = 'translateY(-1px)' }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#e2e8f0'; e.currentTarget.style.transform = 'none' }}
              >
                <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Capital In Stock (At Cost) ↗</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#0f172a', marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(owner.inventoryValuation.totalCostValue)}</div>
                <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>{owner.inventoryValuation.totalProducts} active products</div>
              </div>

              <div
                onClick={() => setDetailModal('inventory')}
                style={{ background: '#f8fafc', padding: '14px 16px', borderRadius: 8, border: '1px solid #e2e8f0', cursor: 'pointer', transition: 'all 0.15s ease' }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#059669'; e.currentTarget.style.transform = 'translateY(-1px)' }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#e2e8f0'; e.currentTarget.style.transform = 'none' }}
              >
                <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Retail Value (Selling Price) ↗</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#0f172a', marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(owner.inventoryValuation.totalRetailValue)}</div>
                <div style={{ fontSize: 11, color: '#15803d', fontWeight: 600, marginTop: 2 }}>+{formatCurrency(owner.inventoryValuation.potentialMarginValue)} profit potential</div>
              </div>

              <div
                onClick={() => setDetailModal('inventory')}
                style={{
                  background: owner.inventoryValuation.lowStockCount > 0 ? '#fffbeb' : '#f8fafc',
                  border: `1px solid ${owner.inventoryValuation.lowStockCount > 0 ? '#fde68a' : '#e2e8f0'}`,
                  padding: '14px 16px', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 10,
                  cursor: 'pointer', transition: 'all 0.15s ease'
                }}
                onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-1px)' }}
                onMouseLeave={(e) => { e.currentTarget.style.transform = 'none' }}
              >
                <AlertTriangle size={18} color={owner.inventoryValuation.lowStockCount > 0 ? '#b45309' : '#94a3b8'} />
                <div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: owner.inventoryValuation.lowStockCount > 0 ? '#b45309' : '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{owner.inventoryValuation.lowStockCount} Items ↗</div>
                  <div style={{ fontSize: 10, color: owner.inventoryValuation.lowStockCount > 0 ? '#b45309' : '#64748b' }}>Low Stock Warning</div>
                </div>
              </div>

              <div
                onClick={() => setDetailModal('inventory')}
                style={{
                  background: owner.inventoryValuation.outOfStockCount > 0 ? '#fff1f2' : '#f8fafc',
                  border: `1px solid ${owner.inventoryValuation.outOfStockCount > 0 ? '#fecdd3' : '#e2e8f0'}`,
                  padding: '14px 16px', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 10,
                  cursor: 'pointer', transition: 'all 0.15s ease'
                }}
                onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-1px)' }}
                onMouseLeave={(e) => { e.currentTarget.style.transform = 'none' }}
              >
                <AlertTriangle size={18} color={owner.inventoryValuation.outOfStockCount > 0 ? '#e11d48' : '#94a3b8'} />
                <div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: owner.inventoryValuation.outOfStockCount > 0 ? '#e11d48' : '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{owner.inventoryValuation.outOfStockCount} Items ↗</div>
                  <div style={{ fontSize: 10, color: owner.inventoryValuation.outOfStockCount > 0 ? '#e11d48' : '#64748b' }}>Out of Stock Risk</div>
                </div>
              </div>
            </div>

            <div
              onClick={() => setDetailModal('inventory')}
              style={{ padding: '12px 16px', borderRadius: 8, background: '#fff1f2', border: '1px solid #fecdd3', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', transition: 'all 0.15s ease' }}
              onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-1px)' }}
              onMouseLeave={(e) => { e.currentTarget.style.transform = 'none' }}
            >
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#be123c' }}>Spoilage &amp; Damaged Stock Lost ↗</div>
                <div style={{ fontSize: 11, color: '#e11d48', marginTop: 2 }}>{owner.damageLoss.quantity} units lost across {owner.damageLoss.events} incidents (Click to view breakdown)</div>
              </div>
              <div style={{ fontSize: 15, fontWeight: 800, color: '#be123c', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(owner.damageLoss.cost)}</div>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Detail Drill-down Modal */}
      {detailModal && (
        <AnalyticsDetailModal
          type={detailModal}
          onClose={() => setDetailModal(null)}
          analytics={analytics}
          shopName={currentShop?.name}
          periodLabel={periodDisplayLabel}
        />
      )}

      {/* Professional Executive Report Generator Modal */}
      {showReportGen && (
        <ReportGeneratorModal
          onClose={() => setShowReportGen(false)}
          analytics={analytics}
          currentShop={currentShop}
          currentPeriodLabel={periodDisplayLabel}
        />
      )}

      {/* Cash Drawer Float Entry / Adjustment Modal */}
      {showFloatModal && (
        <OpeningFloatModal
          cashierName={currentUser?.name || 'Owner'}
          terminalId={currentTerminalId || 'T1'}
          existingFloat={todayTerminalFloat}
          allowCancel={true}
          onClose={() => setShowFloatModal(false)}
          onConfirm={handleSaveReportsDrawerFloat}
        />
      )}
    </div>
  )
}

// Clean Real Empty Analytics State Generator (No Mock/Dummy Numbers)
function generateEmptyTimeline(
  period: PeriodType,
  dateStr: string,
  customStart?: string,
  customEnd?: string
): AnalyticsState['timeline'] {
  const d = dayjs(dateStr)
  const timeline: AnalyticsState['timeline'] = []

  if (period === 'daily') {
    for (let hr = 6; hr <= 22; hr++) {
      const hrStr = hr.toString().padStart(2, '0') + ':00'
      timeline.push({
        label: hrStr,
        hour: hrStr,
        revenue: 0,
        orders: 0,
        discount: 0,
        avgTicket: 0
      })
    }
  } else if (period === 'weekly') {
    for (let i = 6; i >= 0; i--) {
      const dayDate = d.subtract(i, 'day')
      timeline.push({
        label: dayDate.format('ddd (DD)'),
        date: dayDate.format('YYYY-MM-DD'),
        revenue: 0,
        orders: 0,
        discount: 0,
        avgTicket: 0
      })
    }
  } else if (period === 'monthly') {
    const daysCount = d.daysInMonth()
    for (let i = 1; i <= daysCount; i++) {
      const dayDate = d.date(i)
      timeline.push({
        label: dayDate.format('DD MMM'),
        date: dayDate.format('YYYY-MM-DD'),
        revenue: 0,
        orders: 0,
        discount: 0,
        avgTicket: 0
      })
    }
  } else {
    // Custom date range
    let curr = customStart ? dayjs(customStart) : d.subtract(29, 'day')
    const end = customEnd ? dayjs(customEnd) : d

    while (curr.isBefore(end) || curr.isSame(end, 'day')) {
      timeline.push({
        label: curr.format('MM-DD'),
        date: curr.format('YYYY-MM-DD'),
        revenue: 0,
        orders: 0,
        discount: 0,
        avgTicket: 0
      })
      curr = curr.add(1, 'day')
    }
  }

  return timeline
}

function generateEmptyAnalytics(
  period: PeriodType,
  dateStr: string,
  customStart?: string,
  customEnd?: string
): AnalyticsState {
  const timeline = generateEmptyTimeline(period, dateStr, customStart, customEnd)

  return {
    period,
    startDate: period === 'custom' && customStart ? customStart : dateStr,
    endDate: period === 'custom' && customEnd ? customEnd : dateStr,
    summary: {
      total_orders: 0,
      total_revenue: 0,
      total_subtotal: 0,
      total_discount: 0,
      total_tax: 0,
      avg_order_value: 0,
      net_revenue: 0,
      total_cost: 0,
      estimated_profit: 0,
      profit_margin_pct: 0,
      total_items_sold: 0,
      revenue_growth_pct: 0,
      orders_growth_pct: 0,
      prev_revenue: 0,
      prev_orders: 0
    },
    timeline,
    paymentBreakdown: [],
    topProducts: [],
    categoryBreakdown: [],
    itemBreakdown: [],
    ownerMetrics: {
      grossProfit: 0,
      grossProfitMargin: 0,
      totalExpenses: 0,
      netProfit: 0,
      netProfitMargin: 0,
      expenseCategories: [],
      cashierPerformance: [],
      terminalPerformance: [],
      inventoryValuation: {
        totalProducts: 0,
        totalCostValue: 0,
        totalRetailValue: 0,
        potentialMarginValue: 0,
        lowStockCount: 0,
        outOfStockCount: 0
      },
      damageLoss: {
        cost: 0,
        quantity: 0,
        events: 0
      },
      cashDrawer: {
        cashSales: 0,
        cashExpenses: 0,
        netCashEstimated: 0
      },
      detailedExpenses: [],
      lowStockList: [],
      damageLossList: []
    },
    peakSlot: null,
    recentOrders: []
  }
}
