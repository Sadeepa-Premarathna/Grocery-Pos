import React, { useEffect, useMemo, useState } from 'react'
import { DatePicker, Input, InputNumber, Switch } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import { Loader2, AlertCircle, RefreshCw, FileDown, ShoppingCart, PackageX, ShieldAlert, Link2, BarChart3, Info } from 'lucide-react'
import { useAppStore } from '../../store/appStore'
import type { AIReportCard, AIChatContextInput } from '../../../electron/preload'
import { ReportCard } from './NexiReportCard'

/**
 * Offline parts of Nexi: Reports and Insights tabs.
 * They call the same report engine and models as the AI, but need no internet or API key.
 */

const isManagerRole = (role?: string) => role === 'owner' || role === 'admin' || role === 'manager'

function useNexiContext(): AIChatContextInput {
  const currentUser = useAppStore((s) => s.currentUser)
  const currentShop = useAppStore((s) => s.currentShop)
  return useMemo(
    () => ({ shopId: currentShop?.id, shopName: currentShop?.name, userId: currentUser?.id, userName: currentUser?.name, role: currentUser?.role || 'cashier' }),
    [currentShop?.id, currentShop?.name, currentUser?.id, currentUser?.name, currentUser?.role]
  )
}

const money = (n: number | null | undefined) => (n == null ? '-' : `Rs ${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
const qty = (n: number | null | undefined) => (n == null ? '-' : Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }))

// ---------------------------------------------------------------------------
// Reports tab
// ---------------------------------------------------------------------------

type DateMode = 'range' | 'none' | 'pickup'
interface ReportDef {
  type: string
  label: string
  desc: string
  manager?: boolean
  /** Set when a cashier may open a sales-only version (no cost / profit). */
  cashierDesc?: string
  cashierLabel?: string
  dates: DateMode
  category?: boolean
  balance?: boolean
  days?: { label: string; def: number }
}

const REPORTS: ReportDef[] = [
  { type: 'sales_summary', label: 'Sales & Profit', desc: 'Revenue, profit, දවසින් දවස, payment methods, categories, වියදම්', cashierLabel: 'Sales Summary', cashierDesc: 'Revenue, bills, දවසින් දවස, payment methods, categories', manager: true, dates: 'range' },
  { type: 'item_sales', label: 'Item-wise Sales', desc: 'හැම item එකකම qty, revenue, cost, profit', cashierDesc: 'හැම item එකකම qty, revenue, discount', manager: true, dates: 'range', category: true },
  { type: 'stock_valuation', label: 'Stock Valuation & Price List', desc: 'Stock, cost, price, margin, stock value', manager: true, dates: 'none', category: true },
  { type: 'low_stock', label: 'Low Stock / Reorder', desc: 'අවම මට්ටමට අඩු items', dates: 'none' },
  { type: 'reorder_suggestions', label: 'Reorder Suggestions (smart)', desc: 'විකිණීම අනුව දැන් ගන්න ඕන ප්‍රමාණය', manager: true, dates: 'none' },
  { type: 'dead_stock', label: 'Items Not Selling', desc: 'විකිණෙන්නේ නැති stock සහ හිරවෙලා තියෙන සල්ලි', manager: true, dates: 'none', days: { label: 'දවස් කීයක් විකිණුනේ නැද්ද', def: 30 } },
  { type: 'data_issues', label: 'Price & Data Problems', desc: 'Cost එකට අඩු ගණන්, cost නැති items, negative stock…', manager: true, dates: 'none' },
  { type: 'bought_together', label: 'Items Bought Together', desc: 'එකට ගන්න items (combo, shelf)', manager: true, dates: 'none', days: { label: 'History දවස්', def: 90 } },
  { type: 'stock_movements', label: 'Stock Movements', desc: 'Stock in, out, sales, damage history', manager: true, dates: 'range' },
  { type: 'expenses', label: 'Expenses', desc: 'වියදම් category අනුව සහ සියල්ල', manager: true, dates: 'range' },
  { type: 'supplier_balances', label: 'Supplier Balances', desc: 'Suppliers ලට ගෙවන්න තියෙන මුදල', manager: true, dates: 'none', balance: true },
  { type: 'credit_customers', label: 'Credit Customers', desc: 'ණය customers ගෙන් එකතු කරන්න තියෙන මුදල', dates: 'none', balance: true },
  { type: 'cake_orders', label: 'Cake Orders', desc: 'Pickup date අනුව cake orders', dates: 'pickup' }
]

const PRESETS: { label: string; value: [Dayjs, Dayjs] }[] = [
  { label: 'අද', value: [dayjs().startOf('day'), dayjs().endOf('day')] },
  { label: 'ඊයේ', value: [dayjs().subtract(1, 'day').startOf('day'), dayjs().subtract(1, 'day').endOf('day')] },
  { label: 'දවස් 7', value: [dayjs().subtract(6, 'day').startOf('day'), dayjs().endOf('day')] },
  { label: 'මේ මාසේ', value: [dayjs().startOf('month'), dayjs().endOf('day')] },
  { label: 'පසුගිය මාසේ', value: [dayjs().subtract(1, 'month').startOf('month'), dayjs().subtract(1, 'month').endOf('month')] }
]

export const NexiReportsTab: React.FC = () => {
  const context = useNexiContext()
  const manager = isManagerRole(context.role)
  const list = REPORTS.filter((r) => !r.manager || manager || r.cashierDesc).map((r) =>
    r.manager && !manager ? { ...r, label: r.cashierLabel || r.label, desc: r.cashierDesc || r.desc } : r
  )
  const [type, setType] = useState(list[0]?.type || 'low_stock')
  const def = list.find((r) => r.type === type) || list[0]
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()])
  const [category, setCategory] = useState('')
  const [onlyBalance, setOnlyBalance] = useState(true)
  const [days, setDays] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [made, setMade] = useState<AIReportCard[]>([])

  useEffect(() => {
    setDays(def?.days?.def ?? null)
    setError(null)
    if (def?.dates === 'pickup') setRange([dayjs().startOf('day'), dayjs().add(14, 'day')])
  }, [type]) // eslint-disable-line react-hooks/exhaustive-deps

  const build = async () => {
    if (!window.electronAPI?.reportsBuild || !def) return
    setBusy(true)
    setError(null)
    try {
      const input: Record<string, unknown> = { report_type: def.type }
      if (def.dates !== 'none') {
        input.start_date = range[0].format('YYYY-MM-DD')
        input.end_date = range[1].format('YYYY-MM-DD')
      }
      if (def.category && category.trim()) input.category = category.trim()
      if (def.balance) input.only_with_balance = onlyBalance
      if (def.days && days) input.days = days
      const res = await window.electronAPI.reportsBuild({ input, context })
      if (res.ok && res.report) setMade((m) => [res.report!, ...m].slice(0, 6))
      else setError(res.message || 'Could not create the report.')
    } catch (e: any) {
      setError(e?.message || 'Could not create the report.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="nexi-tab">
      <div className="nexi-tab-note"><Info size={12} /> Internet හෝ API key එකක් නැතුව වැඩ කරනවා. ගණන් හැදෙන්නේ POS data වලින්ම.</div>
      <div className="nexi-report-types">
        {list.map((r) => (
          <button key={r.type} type="button" className={`nexi-report-type ${r.type === type ? 'active' : ''}`} onClick={() => setType(r.type)}>
            <strong>{r.label}</strong>
            <span>{r.desc}</span>
          </button>
        ))}
      </div>

      {def && (
        <div className="nexi-report-form">
          {def.dates !== 'none' && (
            <div>
              <label>{def.dates === 'pickup' ? 'Pickup දින' : 'කාලය'}</label>
              <DatePicker.RangePicker
                value={range}
                onChange={(v) => v && v[0] && v[1] && setRange([v[0], v[1]])}
                presets={def.dates === 'range' ? PRESETS : undefined}
                allowClear={false}
                style={{ width: '100%' }}
                format="YYYY-MM-DD"
                disabledDate={def.dates === 'range' ? (d) => d.isAfter(dayjs(), 'day') : undefined}
              />
            </div>
          )}
          {def.category && (
            <div>
              <label>Category (හිස් = සියල්ල)</label>
              <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="උදා: Bakery" allowClear />
            </div>
          )}
          {def.balance && (
            <div className="nexi-inline">
              <Switch size="small" checked={onlyBalance} onChange={setOnlyBalance} /> <span>ගෙවන්න / ලැබෙන්න තියෙන අය විතරයි</span>
            </div>
          )}
          {def.days && (
            <div>
              <label>{def.days.label}</label>
              <InputNumber min={7} max={730} value={days ?? def.days.def} onChange={(v) => setDays(Number(v) || def.days!.def)} style={{ width: '100%' }} />
            </div>
          )}
          <button type="button" className="nexi-btn-build" disabled={busy} onClick={build}>
            {busy ? <Loader2 size={14} className="nexi-spin" /> : <BarChart3 size={14} />} Report එක හදන්න
          </button>
          {error && <div className="nexi-action-result nexi-result-failed" style={{ margin: 0 }}><AlertCircle size={13} /> <span>{error}</span></div>}
        </div>
      )}

      {made.map((r) => <ReportCard key={r.id} report={r} />)}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Insights tab
// ---------------------------------------------------------------------------

type InsightKind = 'reorder' | 'dead_stock' | 'data_issues' | 'basket'

const INSIGHTS: { kind: InsightKind; label: string; icon: React.ReactNode; report: string }[] = [
  { kind: 'reorder', label: 'ගන්න ඕන', icon: <ShoppingCart size={13} />, report: 'reorder_suggestions' },
  { kind: 'dead_stock', label: 'විකිණෙන්නේ නැති', icon: <PackageX size={13} />, report: 'dead_stock' },
  { kind: 'data_issues', label: 'ගැටලු', icon: <ShieldAlert size={13} />, report: 'data_issues' },
  { kind: 'basket', label: 'එකට ගන්න', icon: <Link2 size={13} />, report: 'bought_together' }
]

const SEVERITY_TEXT: Record<string, string> = { high: 'වැදගත්', medium: 'බලන්න', info: 'තොරතුරු' }

export const NexiInsightsTab: React.FC = () => {
  const context = useNexiContext()
  const [kind, setKind] = useState<InsightKind>('reorder')
  const [data, setData] = useState<Record<string, any>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<AIReportCard | null>(null)
  const [making, setMaking] = useState(false)
  const [showAll, setShowAll] = useState(false)

  const load = async (k: InsightKind, force = false) => {
    if (!force && data[k]) return
    if (!window.electronAPI?.insightsGet) return
    setLoading(true)
    setError(null)
    try {
      const res = await window.electronAPI.insightsGet({ kind: k, context })
      if (res.ok) setData((d) => ({ ...d, [k]: res.data }))
      else setError(res.message || 'Could not load.')
    } catch (e: any) {
      setError(e?.message || 'Could not load.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { setReport(null); setShowAll(false); load(kind) }, [kind]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!isManagerRole(context.role)) {
    return <div className="nexi-tab"><div className="nexi-tab-note"><Info size={12} /> Insights බලන්න පුළුවන් managers, admins, owners ට විතරයි.</div></div>
  }

  const makeReport = async () => {
    const def = INSIGHTS.find((i) => i.kind === kind)!
    if (!window.electronAPI?.reportsBuild) return
    setMaking(true)
    try {
      const res = await window.electronAPI.reportsBuild({ input: { report_type: def.report }, context })
      if (res.ok && res.report) setReport(res.report)
      else setError(res.message || 'Could not create the report.')
    } finally {
      setMaking(false)
    }
  }

  const d = data[kind]
  const limit = showAll ? 200 : 15
  const rows: any[] = d?.rows || []

  return (
    <div className="nexi-tab">
      <div className="nexi-insight-tabs">
        {INSIGHTS.map((i) => (
          <button key={i.kind} type="button" className={i.kind === kind ? 'active' : ''} onClick={() => setKind(i.kind)}>{i.icon} {i.label}</button>
        ))}
      </div>
      <div className="nexi-insight-actions">
        <button type="button" onClick={() => load(kind, true)} disabled={loading}><RefreshCw size={12} className={loading ? 'nexi-spin' : ''} /> Refresh</button>
        <button type="button" onClick={makeReport} disabled={making || !d}>{making ? <Loader2 size={12} className="nexi-spin" /> : <FileDown size={12} />} PDF / Excel</button>
      </div>

      {error && <div className="nexi-action-result nexi-result-failed" style={{ margin: '0 0 8px' }}><AlertCircle size={13} /> <span>{error}</span></div>}
      {loading && !d && <div className="nexi-insight-empty"><Loader2 className="nexi-spin" size={18} /> POS data වලින් ගණනය කරනවා…</div>}
      {report && <ReportCard report={report} />}

      {d && kind === 'reorder' && (
        <>
          <div className="nexi-insight-summary">
            <div><span>ගන්න ඕන items</span><strong>{d.totalItems}</strong></div>
            <div><span>දළ වියදම</span><strong>{money(d.estTotalCost)}</strong></div>
            <div><span>පසුගිය සතියේ අනාවැකි නිවැරදිභාවය</span><strong>{d.backtest.accuracyPercent == null ? 'Data මදි' : `${d.backtest.accuracyPercent}%`}</strong></div>
          </div>
          <div className="nexi-insight-help">පසුගිය දවස් {d.settings.windowDays} විකිණීම අනුව. Delivery දවස් {d.settings.leadDays} + තියාගන්න දවස් {d.settings.coverDays}. {d.backtest.accuracyPercent == null ? d.backtest.note : ''}</div>
          {rows.slice(0, limit).map((r) => (
            <div key={r.productId} className="nexi-insight-row">
              <div className="nexi-insight-main">
                <strong>{r.name}</strong>
                <span>Stock {qty(r.stock)} {r.unit} · දවසකට {qty(r.avgDaily)} · {r.daysLeft == null ? (r.stock <= 0 ? 'ඉවරයි' : 'මෑතක විකිණිලා නැහැ') : `දවස් ${qty(r.daysLeft)}ක් ඇති`}</span>
                {r.lastSupplier && <span>Supplier: {r.lastSupplier}{r.lastCost ? ` · ${money(r.lastCost)}` : ''}</span>}
              </div>
              <div className="nexi-insight-side">
                <span className="nexi-insight-big">+{qty(r.suggestedQty)}</span>
                <span className={`nexi-conf nexi-conf-${r.confidence}`}>{r.confidence}</span>
              </div>
            </div>
          ))}
        </>
      )}

      {d && kind === 'dead_stock' && (
        <>
          <div className="nexi-insight-summary">
            <div><span>Items</span><strong>{d.totalItems}</strong></div>
            <div><span>කවදාවත් විකිණිලා නැති</span><strong>{d.neverSold}</strong></div>
            <div><span>හිරවෙලා තියෙන සල්ලි (cost)</span><strong>{money(d.valueAtCost)}</strong></div>
          </div>
          <div className="nexi-insight-help">දවස් {d.settings.days}ක් විකිණුනේ නැති, stock තියෙන items. අලුතෙන් එකතු කරපු items {d.skippedNewItems}ක් අයින් කළා.</div>
          {rows.slice(0, limit).map((r) => (
            <div key={r.productId} className="nexi-insight-row">
              <div className="nexi-insight-main">
                <strong>{r.name}</strong>
                <span>Stock {qty(r.stock)} {r.unit} · {r.lastSold ? `අන්තිමට විකිණුනේ ${r.lastSold} (දවස් ${r.daysSinceSale})` : 'කවදාවත් විකිණිලා නැහැ'}</span>
              </div>
              <div className="nexi-insight-side"><span className="nexi-insight-money">{money(r.valueAtCost)}</span></div>
            </div>
          ))}
        </>
      )}

      {d && kind === 'data_issues' && (
        <>
          <div className="nexi-issue-counts">
            {Object.entries<number>(d.counts).filter(([, n]) => n > 0).map(([k, n]) => (
              <div key={k}><span>{d.labels[k]}</span><strong>{n}</strong></div>
            ))}
            {d.totalIssues === 0 && <div><span>ගැටලු හම්බුණේ නැහැ</span><strong>✓</strong></div>}
          </div>
          {rows.slice(0, limit).map((r, i) => (
            <div key={i} className={`nexi-insight-row nexi-sev-${r.severity}`}>
              <div className="nexi-insight-main">
                <strong>{r.item}</strong>
                <span>{d.labels[r.kind]}: {r.detail}</span>
              </div>
              <div className="nexi-insight-side"><span className={`nexi-sev-tag nexi-sev-tag-${r.severity}`}>{SEVERITY_TEXT[r.severity]}</span></div>
            </div>
          ))}
        </>
      )}

      {d && kind === 'basket' && (
        <>
          <div className="nexi-insight-summary">
            <div><span>Bills</span><strong>{d.billsAnalysed}</strong></div>
            <div><span>Items 2+ තියෙන bills</span><strong>{d.billsWithTwoOrMore}</strong></div>
            <div><span>ශක්තිමත් යුගල</span><strong>{d.totalPairs}</strong></div>
          </div>
          <div className="nexi-insight-help">පසුගිය දවස් {d.settings.days}. "Lift 3" = අහම්බෙන් වෙනවට වඩා 3 ගුණයක් එකට ගන්නවා. {d.note || ''}</div>
          {rows.slice(0, limit).map((r, i) => (
            <div key={i} className="nexi-insight-row">
              <div className="nexi-insight-main">
                <strong>{r.itemA} + {r.itemB}</strong>
                <span>Bills {r.bills}ක එකට · {r.itemA} ගන්න අයගෙන් {qty(r.aAlsoB)}% ක් {r.itemB} ත් ගන්නවා</span>
              </div>
              <div className="nexi-insight-side"><span className="nexi-insight-big">×{qty(r.lift)}</span></div>
            </div>
          ))}
        </>
      )}

      {d && rows.length === 0 && <div className="nexi-insight-empty">දැනට පෙන්නන්න දෙයක් නැහැ.</div>}
      {d && rows.length > limit && (
        <button type="button" className="nexi-show-all" onClick={() => setShowAll(true)}>තව {rows.length - limit}ක් පෙන්නන්න (හෝ PDF / Excel ගන්න)</button>
      )}
    </div>
  )
}
