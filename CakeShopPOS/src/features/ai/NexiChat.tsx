import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Drawer, Tooltip, Modal, Popconfirm, Empty } from 'antd'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Send, Square, RotateCcw, X, Loader2, CheckCircle2, AlertCircle, AlertTriangle, PackagePlus, PackageCheck, PackageMinus, Ban, Tag, Receipt, Undo2, History, BarChart3, MessageSquare, Lightbulb } from 'lucide-react'
import { ReportCard } from './NexiReportCard'
import { NexiReportsTab, NexiInsightsTab } from './NexiTools'
import nexiBot from '../../assets/nexi-bot.png'
import nexiFace from '../../assets/nexi-face.png'
import { useNexiStore, initNexiEvents, type NexiMessage, type NexiToolCall } from '../../store/nexiStore'
import { useAppStore } from '../../store/appStore'
import type { AIActionPreview, AIActionLogRow } from '../../../electron/preload'

/** Friendly labels for tool calls (shown while Nexi works). */
const TOOL_LABELS: Record<string, string> = {
  search_products: 'Products හොයනවා',
  get_product_details: 'Item විස්තර බලනවා',
  get_low_stock_items: 'Low stock බලනවා',
  list_categories: 'Categories බලනවා',
  get_sales_report: 'Sales report හදනවා',
  get_item_sales: 'Item sales බලනවා',
  get_daily_sales_summary: 'දවසේ sales බලනවා',
  get_orders: 'Bills බලනවා',
  get_stock_movements: 'Stock history බලනවා',
  get_expenses: 'වියදම් බලනවා',
  get_supplier_balances: 'Supplier balances බලනවා',
  get_credit_customers: 'ණය customers බලනවා',
  get_cake_orders: 'Cake orders බලනවා',
  propose_new_products: 'අලුත් item එක සූදානම් කරනවා',
  propose_stock_in: 'Stock in එක සූදානම් කරනවා',
  propose_stock_adjustment: 'Stock adjustment එක සූදානම් කරනවා',
  propose_product_update: 'Item වෙනස සූදානම් කරනවා',
  propose_expense: 'වියදම සූදානම් කරනවා',
  create_report: 'Report එක හදනවා',
  get_insights: 'POS data models බලනවා'
}

const PAGE_NAMES: Record<string, string> = {
  pos: 'Counter POS',
  products: 'Products',
  inventory: 'Inventory',
  suppliers: 'Suppliers',
  orders: 'Daily Orders',
  'credit-customers': 'Credit Customers',
  'cake-orders': 'Cake Orders',
  expenses: 'Expenses',
  reports: 'Reports',
  settings: 'Settings'
}

const SUGGESTIONS: { text: string; managerOnly?: boolean }[] = [
  { text: 'අද sales කීයද?' },
  { text: 'Low stock තියෙන items මොනවද?' },
  { text: 'මේ මාසේ profit එක කීයද?', managerOnly: true },
  { text: 'මේ සතියේ වැඩියෙන්ම විකුණපු items 10' , managerOnly: true },
  { text: 'Suppliers ලට ගෙවන්න තියෙන මුදල' },
  { text: 'ණය customers ගෙන් එකතු කරන්න තියෙන මුදල' },
  { text: 'මේ මාසේ sales report එක PDF එකක් විදියට දෙන්න', managerOnly: true },
  { text: 'Stock valuation report එක Excel වලින්', managerOnly: true }
]

const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)
const SHORTCUT_LABEL = isMac ? '⌘J' : 'Ctrl+J'

// ---------------------------------------------------------------------------
// Floating chat-bot button (every screen, drag to move)
// ---------------------------------------------------------------------------

const FAB_SIZE = 62
const FAB_POS_KEY = 'nexi-fab-pos'
type FabPos = { right: number; bottom: number }

function clampPos(p: FabPos): FabPos {
  const maxRight = Math.max(8, window.innerWidth - FAB_SIZE - 8)
  const maxBottom = Math.max(8, window.innerHeight - FAB_SIZE - 8)
  return { right: Math.min(Math.max(8, p.right), maxRight), bottom: Math.min(Math.max(8, p.bottom), maxBottom) }
}

function loadPos(): FabPos {
  try {
    const p = JSON.parse(localStorage.getItem(FAB_POS_KEY) || '')
    if (Number.isFinite(p?.right) && Number.isFinite(p?.bottom)) return clampPos(p)
  } catch { /* first run */ }
  return { right: 22, bottom: 22 }
}

export const NexiFloatingButton: React.FC = () => {
  const toggle = useNexiStore((s) => s.toggle)
  const isBusy = useNexiStore((s) => s.isBusy)
  const isOpen = useNexiStore((s) => s.isOpen)
  const [pos, setPos] = useState<FabPos>(loadPos)
  const drag = useRef<{ x: number; y: number; start: FabPos; moved: boolean } | null>(null)
  const justDragged = useRef(false)

  useEffect(() => {
    const onResize = () => setPos((p) => clampPos(p))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, start: pos, moved: false }
  }
  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 5) return
    d.moved = true
    setPos(clampPos({ right: d.start.right - dx, bottom: d.start.bottom - dy }))
  }
  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    if (d?.moved) {
      justDragged.current = true
      setPos((p) => { localStorage.setItem(FAB_POS_KEY, JSON.stringify(p)); return p })
    }
  }
  const onClick = () => {
    if (justDragged.current) { justDragged.current = false; return }
    toggle()
  }

  if (isOpen) return null
  return (
    <Tooltip title={<span>Nexi ගෙන් අහන්න ({SHORTCUT_LABEL})<br />Drag කරලා තැන මාරු කරන්න පුළුවන්</span>} placement="left">
      <button
        type="button"
        className={`nexi-fab${isBusy ? ' nexi-fab-busy' : ''}`}
        style={{ right: pos.right, bottom: pos.bottom, width: FAB_SIZE, height: FAB_SIZE }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={onClick}
        aria-label="Open Nexi AI assistant"
      >
        <img src={nexiBot} alt="" draggable={false} />
        <span className="nexi-fab-label">Nexi</span>
      </button>
    </Tooltip>
  )
}

/** Nexi's face, used in the chat header, message avatars and the welcome screen. */
const NexiFace: React.FC = () => <img src={nexiFace} alt="Nexi" draggable={false} />

// ---------------------------------------------------------------------------
// Message rendering
// ---------------------------------------------------------------------------

const ToolChip: React.FC<{ tool: NexiToolCall }> = ({ tool }) => (
  <div className={`nexi-tool nexi-tool-${tool.status}`} title={tool.error || tool.name}>
    {tool.status === 'running' && <Loader2 size={12} className="nexi-spin" />}
    {tool.status === 'done' && <CheckCircle2 size={12} />}
    {tool.status === 'error' && <AlertCircle size={12} />}
    <span>{TOOL_LABELS[tool.name] || tool.name}{tool.status === 'running' ? '…' : ''}</span>
  </div>
)

const ACTION_ICON: Record<AIActionPreview['kind'], React.ReactNode> = {
  create_products: <PackagePlus size={15} />,
  stock_in: <PackageCheck size={15} />,
  stock_adjust: <PackageMinus size={15} />,
  update_products: <Tag size={15} />,
  record_expense: <Receipt size={15} />
}

const STATUS_TEXT: Record<AIActionPreview['status'], string> = {
  pending: 'Review & confirm',
  applied: 'Saved',
  cancelled: 'Cancelled',
  failed: 'Not saved',
  superseded: 'Replaced',
  expired: 'Expired',
  undone: 'Undone'
}

const isManagerRole = (role?: string) => role === 'owner' || role === 'admin' || role === 'manager'

/** Review card for a change Nexi proposed. Nothing is saved until Confirm. */
const ActionCard: React.FC<{ action: AIActionPreview }> = ({ action }) => {
  const resolveAction = useNexiStore((s) => s.resolveAction)
  const resolving = useNexiStore((s) => !!s.resolving[action.id])
  const undoAction = useNexiStore((s) => s.undoAction)
  const currentUser = useAppStore((s) => s.currentUser)
  const userId = currentUser?.id
  const [error, setError] = useState<string | null>(null)
  const pending = action.status === 'pending'
  const canUndo = action.status === 'applied' && !!action.undoable && isManagerRole(currentUser?.role)

  const undo = async () => {
    setError(null)
    const res = await undoAction(action.id, { userId, userName: currentUser?.name, role: currentUser?.role })
    if (!res.ok && res.message) setError(res.message)
  }

  const decide = async (decision: 'confirm' | 'cancel') => {
    setError(null)
    const res = await resolveAction(action.id, decision, userId)
    if (!res.ok && res.message) setError(res.message)
  }

  return (
    <div className={`nexi-action nexi-action-${action.status}`}>
      <div className="nexi-action-head">
        <span className="nexi-action-title">{ACTION_ICON[action.kind]} {action.title}</span>
        <span className={`nexi-action-badge nexi-badge-${action.status}`}>
          {resolving ? (action.status === 'applied' ? 'Undoing…' : 'Saving…') : STATUS_TEXT[action.status]}
        </span>
      </div>

      <div className="nexi-action-table-wrap">
        <table className="nexi-action-table">
          <thead>
            <tr>{action.columns.map((c) => <th key={c}>{c}</th>)}</tr>
          </thead>
          <tbody>
            {action.rows.map((r, i) => (
              <tr key={i}>{r.map((cell, j) => <td key={j}>{cell}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>

      {action.summary.length > 0 && (
        <div className="nexi-action-summary">
          {action.summary.map((s) => (
            <div key={s.label}><span>{s.label}</span><strong>{s.value}</strong></div>
          ))}
        </div>
      )}

      {pending && action.warnings.length > 0 && (
        <div className="nexi-action-warnings">
          {action.warnings.map((w, i) => (
            <div key={i}><AlertTriangle size={12} /> {w}</div>
          ))}
        </div>
      )}

      {action.resultMessage && !pending && (
        <div className={`nexi-action-result nexi-result-${action.status}`}>
          {action.status === 'applied' ? <CheckCircle2 size={13} /> : action.status === 'failed' ? <AlertCircle size={13} /> : action.status === 'undone' ? <Undo2 size={13} /> : <Ban size={13} />}
          <span>{action.resultMessage}</span>
        </div>
      )}
      {error && <div className="nexi-action-result nexi-result-failed"><AlertCircle size={13} /> <span>{error}</span></div>}

      {pending && (
        <div className="nexi-action-buttons">
          <button type="button" className="nexi-btn-cancel" disabled={resolving} onClick={() => decide('cancel')}>Cancel</button>
          <button type="button" className="nexi-btn-confirm" disabled={resolving} onClick={() => decide('confirm')}>
            {resolving ? <Loader2 size={14} className="nexi-spin" /> : <CheckCircle2 size={14} />} Confirm & Save
          </button>
        </div>
      )}

      {canUndo && (
        <div className="nexi-action-buttons">
          <Popconfirm
            title="මේ වෙනස undo කරන්නද?"
            description="Save කරපු දේ ආපහු කලින් තිබ්බ විදියට හැරෙනවා."
            okText="Undo"
            cancelText="නැහැ"
            onConfirm={undo}
          >
            <button type="button" className="nexi-btn-undo" disabled={resolving}>
              {resolving ? <Loader2 size={13} className="nexi-spin" /> : <Undo2 size={13} />} Undo
            </button>
          </Popconfirm>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Change history (audit log)
// ---------------------------------------------------------------------------

const KIND_TEXT: Record<AIActionPreview['kind'], string> = {
  create_products: 'New items',
  stock_in: 'Stock in',
  stock_adjust: 'Stock adjust',
  update_products: 'Item change',
  record_expense: 'Expense'
}

const NexiHistoryModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const undoAction = useNexiStore((s) => s.undoAction)
  const resolving = useNexiStore((s) => s.resolving)
  const currentUser = useAppStore((s) => s.currentUser)
  const [rows, setRows] = useState<AIActionLogRow[]>([])
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)

  const load = async () => {
    if (!window.electronAPI?.aiGetActionLog) return
    setLoading(true)
    try { setRows(await window.electronAPI.aiGetActionLog(200)) } finally { setLoading(false) }
  }

  useEffect(() => { if (open) { setNotice(null); load() } }, [open])

  const undo = async (id: string) => {
    const res = await undoAction(id, { userId: currentUser?.id, userName: currentUser?.name, role: currentUser?.role })
    setNotice({ ok: res.ok, text: res.ok ? `Undone: ${res.message || ''}` : res.message || 'Could not undo.' })
    load()
  }

  return (
    <Modal open={open} onCancel={onClose} footer={null} width={760} title={<span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><History size={16} /> Nexi change history</span>}>
      <div className="nexi-history-note">Nexi හරහා කරපු හැම වෙනසක්ම මෙතන. Save කරලා දවස් 7ක් යනකන් undo කරන්න පුළුවන්.</div>
      {notice && <div className={`nexi-action-result ${notice.ok ? 'nexi-result-applied' : 'nexi-result-failed'}`} style={{ marginBottom: 10 }}>{notice.ok ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />} <span>{notice.text}</span></div>}
      {loading && rows.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 30 }}><Loader2 className="nexi-spin" /></div>
      ) : rows.length === 0 ? (
        <Empty description="තාම Nexi හරහා වෙනස් කරපු දෙයක් නැහැ" />
      ) : (
        <div className="nexi-history-list">
          {rows.map((r) => (
            <div key={r.id} className={`nexi-history-row nexi-history-${r.status}`}>
              <div className="nexi-history-main">
                <div className="nexi-history-title">
                  <span className="nexi-history-kind">{KIND_TEXT[r.kind] || r.kind}</span>
                  {r.title}
                </div>
                <div className="nexi-history-meta">
                  {new Date(r.resolvedAt).toLocaleString()} · {r.userName || '-'}{r.userRole ? ` (${r.userRole})` : ''}
                </div>
                {(r.status === 'undone' ? r.undoMessage : r.message || r.error) && (
                  <div className="nexi-history-msg">
                    {r.status === 'undone' ? `Undone${r.undoneBy ? ` by ${r.undoneBy}` : ''}: ${r.undoMessage}` : r.message || r.error}
                  </div>
                )}
                {r.status === 'applied' && !r.undoable && r.undoBlockedReason && (
                  <div className="nexi-history-blocked">Undo බැහැ: {r.undoBlockedReason}</div>
                )}
              </div>
              <div className="nexi-history-side">
                <span className={`nexi-action-badge nexi-badge-${r.status}`}>{STATUS_TEXT[r.status]}</span>
                {r.status === 'applied' && r.undoable && (
                  <Popconfirm title="මේ වෙනස undo කරන්නද?" okText="Undo" cancelText="නැහැ" onConfirm={() => undo(r.id)}>
                    <button type="button" className="nexi-btn-undo" disabled={!!resolving[r.id]}>
                      {resolving[r.id] ? <Loader2 size={13} className="nexi-spin" /> : <Undo2 size={13} />} Undo
                    </button>
                  </Popconfirm>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}

const MessageBubble: React.FC<{ msg: NexiMessage }> = ({ msg }) => {
  if (msg.role === 'user') {
    return (
      <div className="nexi-row nexi-row-user">
        <div className="nexi-bubble nexi-bubble-user">{msg.text}</div>
      </div>
    )
  }
  const showTyping = msg.pending && !msg.text && msg.tools.every((t) => t.status !== 'running')
  return (
    <div className="nexi-row nexi-row-assistant">
      <div className="nexi-avatar"><NexiFace /></div>
      <div className="nexi-bubble nexi-bubble-assistant">
        {msg.tools.length > 0 && (
          <div className="nexi-tools">
            {msg.tools.map((t) => <ToolChip key={t.id} tool={t} />)}
          </div>
        )}
        {msg.text && (
          <div className="nexi-md">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.text}</ReactMarkdown>
          </div>
        )}
        {msg.reports?.map((r) => <ReportCard key={r.id} report={r} />)}
        {msg.actions.map((a) => <ActionCard key={a.id} action={a} />)}
        {showTyping && (
          <div className="nexi-typing"><span /><span /><span /></div>
        )}
        {msg.error && (
          <div className="nexi-error"><AlertCircle size={13} /> {msg.error}</div>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Chat panel
// ---------------------------------------------------------------------------

export const NexiChatPanel: React.FC<{ activeTab: string }> = ({ activeTab }) => {
  const { isOpen, close, toggle, messages, isBusy, send, stop, newChat } = useNexiStore()
  const currentUser = useAppStore((s) => s.currentUser)
  const currentShop = useAppStore((s) => s.currentShop)
  const [input, setInput] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [tab, setTab] = useState<'chat' | 'reports' | 'insights'>('chat')
  const [chatReady, setChatReady] = useState<boolean | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const role = currentUser?.role || 'cashier'
  const isManager = isManagerRole(role)
  const suggestions = useMemo(() => SUGGESTIONS.filter((s) => !s.managerOnly || isManager), [isManager])

  useEffect(() => { initNexiEvents() }, [])

  // Ctrl+J / Cmd+J toggles the panel from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'j' || e.key === 'J')) {
        e.preventDefault()
        toggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggle])

  // A different user logging in must not see the previous user's chat.
  const userId = currentUser?.id
  useEffect(() => { newChat() }, [userId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isOpen) return
    if (tab === 'chat') setTimeout(() => inputRef.current?.focus(), 150)
    // Is chat set up (key + enabled)? Reports / Insights work either way.
    window.electronAPI?.aiGetConfig?.().then((c) => setChatReady(!!c?.enabled && !!c?.hasApiKey)).catch(() => setChatReady(null))
  }, [isOpen, tab])

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages])

  const submit = (text: string) => {
    if (!text.trim() || isBusy) return
    send(text, {
      shopId: currentShop?.id,
      shopName: currentShop?.name,
      userId: currentUser?.id,
      userName: currentUser?.name,
      role,
      page: PAGE_NAMES[activeTab] || activeTab
    })
    setInput('')
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Keep POS shortcuts (F-keys etc.) from firing while typing here.
    e.stopPropagation()
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit(input)
    } else if (e.key === 'Escape') {
      close()
    }
  }

  return (
    <Drawer
      open={isOpen}
      onClose={close}
      placement="right"
      width={460}
      mask={false}
      closable={false}
      destroyOnClose={false}
      rootClassName="nexi-drawer"
      styles={{ body: { padding: 0, display: 'flex', flexDirection: 'column', height: '100%' } }}
    >
      {/* Header */}
      <div className="nexi-head">
        <div className="nexi-head-title">
          <div className="nexi-logo"><NexiFace /></div>
          <div>
            <div className="nexi-name">Nexi</div>
            <div className="nexi-sub">AI Assistant · {PAGE_NAMES[activeTab] || 'Nexzt POS'}</div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          {isManager && (
            <Tooltip title="Change history / Undo">
              <button type="button" className="nexi-icon-btn" onClick={() => setHistoryOpen(true)}>
                <History size={15} />
              </button>
            </Tooltip>
          )}
          <Tooltip title="New chat">
            <button type="button" className="nexi-icon-btn" onClick={newChat} disabled={messages.length === 0}>
              <RotateCcw size={15} />
            </button>
          </Tooltip>
          <Tooltip title={`Close (Esc / ${SHORTCUT_LABEL})`}>
            <button type="button" className="nexi-icon-btn" onClick={close}><X size={16} /></button>
          </Tooltip>
        </div>
      </div>

      {/* Tabs */}
      <div className="nexi-tabs">
        <button type="button" className={tab === 'chat' ? 'active' : ''} onClick={() => setTab('chat')}><MessageSquare size={13} /> Chat</button>
        <button type="button" className={tab === 'reports' ? 'active' : ''} onClick={() => setTab('reports')}><BarChart3 size={13} /> Reports</button>
        {isManager && <button type="button" className={tab === 'insights' ? 'active' : ''} onClick={() => setTab('insights')}><Lightbulb size={13} /> Insights</button>}
      </div>

      {tab === 'reports' && <div className="nexi-list"><NexiReportsTab /></div>}
      {tab === 'insights' && isManager && <div className="nexi-list"><NexiInsightsTab /></div>}

      {tab === 'chat' && (<>
      {chatReady === false && (
        <div className="nexi-setup-note">
          <AlertCircle size={13} />
          <span>Nexi chat දැනට off කරලා හෝ මේ version එකේ නැහැ (Settings → Nexi AI Assistant). <b>Reports</b>{isManager ? <> සහ <b>Insights</b></> : null} tabs offline වැඩ කරනවා.</span>
        </div>
      )}
      {/* Messages */}
      <div className="nexi-list" ref={listRef}>
        {messages.length === 0 ? (
          <div className="nexi-empty">
            <div className="nexi-empty-logo"><NexiFace /></div>
            <div className="nexi-empty-title">ආයුබෝවන් {currentUser?.name?.split(' ')[0] || ''}! මම Nexi.</div>
            <div className="nexi-empty-text">
              Shop එකේ sales, stock, profit, suppliers, ණය customers ගැන ඕනම දෙයක් අහන්න. සිංහලෙන් හෝ English වලින්.
            </div>
            <div className="nexi-suggestions">
              {suggestions.map((s) => (
                <button key={s.text} type="button" className="nexi-chip" onClick={() => submit(s.text)}>
                  {s.text}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => <MessageBubble key={m.id} msg={m} />)
        )}
      </div>

      {/* Input */}
      <div className="nexi-input-wrap">
        <textarea
          ref={inputRef}
          className="nexi-input"
          value={input}
          rows={1}
          placeholder="Nexi ගෙන් අහන්න…  (Enter = send, Shift+Enter = new line)"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          onKeyUp={(e) => e.stopPropagation()}
        />
        {isBusy ? (
          <Tooltip title="Stop">
            <button type="button" className="nexi-send nexi-stop" onClick={stop}><Square size={14} /></button>
          </Tooltip>
        ) : (
          <button type="button" className="nexi-send" onClick={() => submit(input)} disabled={!input.trim()}>
            <Send size={15} />
          </button>
        )}
      </div>
      <div className="nexi-foot">Nexi uses live shop data. Check important figures before acting on them.</div>
      </>)}
      {isManager && <NexiHistoryModal open={historyOpen} onClose={() => setHistoryOpen(false)} />}
    </Drawer>
  )
}
