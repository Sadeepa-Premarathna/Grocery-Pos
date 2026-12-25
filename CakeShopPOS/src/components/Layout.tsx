import React, { useState, useEffect } from 'react'
import {
  ShoppingCart, ShoppingBag, Package, BarChart3,
  Settings, LogOut, Clock, Store, Monitor, ReceiptText, Receipt, Truck, UserCheck, Wallet
} from 'lucide-react'
import { useAppStore } from '../store/appStore'
import { useStockAlertStore } from '../store/stockAlertStore'
import { SyncIndicator } from './SyncIndicator'
import { StockNotificationBell } from './StockNotificationBell'
import { LowStockAlertModal } from './LowStockAlertModal'
import { OpeningFloatModal } from './OpeningFloatModal'
import { UpdateIndicator } from './UpdateIndicator'
import { NexiFloatingButton, NexiChatPanel } from '../features/ai/NexiChat'
import { shopsApi } from '../api/shopsApi'
import { formatCurrency } from '../lib/formatters'
import dayjs from 'dayjs'

import nexztLogo from '../assets/nexzt-logo.png'
import nexztIcon from '../assets/nexzt-icon.png'

interface LayoutProps {
  children: React.ReactNode
  activeTab: string
  setActiveTab: (tab: string) => void
}

export const Layout: React.FC<LayoutProps> = ({ children, activeTab, setActiveTab }) => {
  const currentShop = useAppStore((s) => s.currentShop)
  const currentTerminalId = useAppStore((s) => s.currentTerminalId)
  const currentUser = useAppStore((s) => s.currentUser)
  const logout = useAppStore((s) => s.logout)
  const setShop = useAppStore((s) => s.setShop)
  const fetchStockAlerts = useStockAlertStore((s) => s.fetchStockAlerts)

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(true)
  const [currentTime, setCurrentTime] = useState(dayjs().format('hh:mm:ss A'))
  const [todayDrawerFloat, setTodayDrawerFloat] = useState<number>(0)
  const [showFloatModal, setShowFloatModal] = useState<boolean>(false)

  // The name of the logged-in user was changed on another device
  useEffect(() => {
    return (window as any).electronAPI?.onUserNameChanged?.((change: { userId: string; name: string }) => {
      const { currentUser: user, setUser } = useAppStore.getState()
      if (user?.id === change.userId) setUser({ ...user, name: change.name })
    })
  }, [])

  useEffect(() => {
    const loadDrawerFloat = async () => {
      try {
        const api = (window as any).electronAPI
        if (!api?.getTodayCashSession) return
        const session = await api.getTodayCashSession({
          terminalId: currentTerminalId || 'T1',
          shopId: currentShop?.id
        })
        setTodayDrawerFloat(Number(session?.openingFloat) || 0)
      } catch {}
    }
    loadDrawerFloat()
    const handleRefresh = () => { loadDrawerFloat() }
    window.addEventListener('pos:cash-session-updated', handleRefresh)
    window.addEventListener('pos:order-completed', handleRefresh)
    return () => {
      window.removeEventListener('pos:cash-session-updated', handleRefresh)
      window.removeEventListener('pos:order-completed', handleRefresh)
    }
  }, [currentUser?.id, currentTerminalId, currentShop?.id])

  const handleSaveDrawerFloat = async (amount: number, notes: string, mode: 'set' | 'add' = 'add') => {
    const api = (window as any).electronAPI
    if (!api?.createCashSession) return
    const shopId = currentShop?.id || (currentUser as any)?.shop_id || (currentUser as any)?.shopId || 'b0000000-0000-0000-0000-000000000001'
    const res = await api.createCashSession({
      openingFloat: amount,
      shopId,
      cashierId: currentUser?.id,
      cashierName: currentUser?.name,
      terminalId: currentTerminalId || 'T1',
      notes: notes || undefined,
      mode
    })
    setTodayDrawerFloat(Number(res?.openingFloat) || 0)
    setShowFloatModal(false)
    window.dispatchEvent(new CustomEvent('pos:cash-session-updated'))
    window.dispatchEvent(new CustomEvent('pos:order-completed'))
    api.triggerSync?.().catch(() => {})
  }

  useEffect(() => {
    const t = setInterval(() => setCurrentTime(dayjs().format('hh:mm:ss A')), 1000)
    return () => clearInterval(t)
  }, [])

  // Auto-fetch latest shop info from DB on mount
  useEffect(() => {
    shopsApi.getCurrent().then((shop) => {
      if (shop && shop.id) {
        setShop({
          id: shop.id,
          tenant_id: 'a0000000-0000-0000-0000-000000000001',
          name: shop.name || 'Rajawaththa Super',
          branch_code: shop.branchCode || 'MAIN',
          address: shop.address || 'Rajawaththa, Peradeniya',
          phone: shop.phone || '0711-950100',
          currency: shop.currency || 'LKR',
          is_active: true
        })
      }
    }).catch(() => {})
  }, [setShop, currentUser?.id])

  // Auto-fetch stock alerts on login / mount and poll every 30 seconds
  useEffect(() => {
    if (!currentUser || !currentShop) return

    // Initial check on login: automatically prompts the Low Stock Modal if items are low
    fetchStockAlerts(currentShop.id, true)

    const timer = setInterval(() => {
      fetchStockAlerts(currentShop.id, false)
    }, 30000)

    const handleOrderCompleted = () => {
      fetchStockAlerts(currentShop.id, false)
    }
    window.addEventListener('pos:order-completed', handleOrderCompleted)

    return () => {
      clearInterval(timer)
      window.removeEventListener('pos:order-completed', handleOrderCompleted)
    }
  }, [currentUser?.id, currentShop?.id])

  const allNavItems = [
    { id: 'pos', label: 'Counter POS', icon: ShoppingCart, roles: ['owner', 'admin', 'manager', 'cashier'] },
    { id: 'products', label: 'Products', icon: ShoppingBag, roles: ['owner', 'admin', 'manager', 'cashier'] },
    { id: 'inventory', label: 'Inventory', icon: Package, roles: ['owner', 'admin', 'manager', 'cashier'] },
    { id: 'suppliers', label: 'Suppliers', icon: Truck, roles: ['owner', 'admin', 'manager', 'cashier'] },
    { id: 'orders', label: 'Daily Orders', icon: ReceiptText, roles: ['owner', 'admin', 'manager', 'cashier'] },
    { id: 'credit-customers', label: 'Credit Customers', icon: UserCheck, roles: ['owner', 'admin', 'manager', 'cashier'] },
    { id: 'expenses', label: 'Expenses', icon: Receipt, roles: ['owner', 'admin', 'manager', 'cashier'] },
    { id: 'reports', label: 'Reports', icon: BarChart3, roles: ['owner', 'admin', 'manager'] },
    { id: 'settings', label: 'Settings', icon: Settings, roles: ['owner', 'admin'] },
  ]

  const userRole = currentUser?.role || 'cashier'
  const navItems = allNavItems.filter((item) => item.roles.includes(userRole))

  const roleLabels: Record<string, { label: string; bg: string }> = {
    owner: { label: 'Owner', bg: '#16a34a' },
    admin: { label: 'Admin', bg: '#16a34a' },
    manager: { label: 'Manager', bg: '#0f172a' },
    cashier: { label: 'Cashier', bg: '#475569' }
  }

  const roleInfo = roleLabels[userRole] || { label: 'Cashier', bg: '#475569' }
  const initials = currentUser?.name?.split(' ').map((n: string) => n[0]).slice(0, 2).join('') || 'CX'

  return (
    <div className="pos-layout">
      {/* ───── Sidebar ───── */}
      <aside className={`sidebar ${isSidebarCollapsed ? 'collapsed' : ''}`}>
        {/* Brand with Nexzt Logo (Click to Toggle Expand/Collapse) */}
        <div
          className="sidebar-brand"
          onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
          title={isSidebarCollapsed ? 'Click to expand sidebar' : 'Click to collapse sidebar'}
          style={{
            padding: isSidebarCollapsed ? '10px 4px 14px' : '14px 10px 16px',
            alignItems: 'center',
            justifyContent: isSidebarCollapsed ? 'center' : 'flex-start',
            borderBottom: '1px solid var(--border-light)',
            marginBottom: 6,
            cursor: 'pointer',
            userSelect: 'none',
            transition: 'opacity 0.15s ease'
          }}
        >
          {!isSidebarCollapsed ? (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '100%',
              background: '#ffffff',
              borderRadius: 12,
              padding: '6px 12px',
              boxShadow: '0 1px 4px rgba(0, 0, 0, 0.06)',
              border: '1px solid #e2e8f0'
            }}>
              <img
                src={nexztLogo}
                alt="Nexzt POS"
                style={{
                  height: 32,
                  maxWidth: '100%',
                  objectFit: 'contain',
                  display: 'block'
                }}
              />
            </div>
          ) : (
            <div style={{
              width: 42,
              height: 42,
              borderRadius: 12,
              background: '#ffffff',
              border: '1.5px solid var(--border)',
              boxShadow: '0 4px 12px rgba(0, 0, 0, 0.06)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              padding: 2,
              transition: 'transform 0.18s ease'
            }}>
              <img
                src={nexztIcon}
                alt="Nexzt"
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'contain',
                  display: 'block'
                }}
              />
            </div>
          )}
        </div>

        {/* Nav */}
        {!isSidebarCollapsed && <div className="nav-section-label">Main Menu</div>}
        {navItems.map((item) => {
          const Icon = item.icon
          return (
            <button
              key={item.id}
              className={`nav-item ${activeTab === item.id ? 'active' : ''}`}
              onClick={() => setActiveTab(item.id)}
              title={isSidebarCollapsed ? item.label : undefined}
            >
              <Icon size={18} />
              {!isSidebarCollapsed && <span>{item.label}</span>}
            </button>
          )
        })}

        <div className="sidebar-spacer" />

        {/* User Session */}
        <div className="sidebar-user">
          <div className="user-avatar" style={{ backgroundColor: roleInfo.bg }}>{initials}</div>
          {!isSidebarCollapsed && (
            <div className="user-info">
              <div className="user-name">{currentUser?.name || 'Cashier'}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
                <span style={{
                  fontSize: 10,
                  fontWeight: 700,
                  color: 'white',
                  background: roleInfo.bg,
                  padding: '1px 6px',
                  borderRadius: 99
                }}>
                  {roleInfo.label}
                </span>
              </div>
            </div>
          )}
          <button className="logout-btn" title="Lock Counter / Logout" onClick={logout}>
            <LogOut size={15} />
          </button>
        </div>
      </aside>

      {/* ───── Main Area ───── */}
      <div className="main-content">
        {/* Topbar */}
        <header className="topbar">
          <div className="topbar-left">
            <div
              className="branch-pill"
              title="Rajawaththa Super · Peradeniya"
              style={{ cursor: 'default' }}
            >
              <Store size={14} style={{ color: '#16a34a' }} />
              <span>{currentShop?.name || 'Rajawaththa Super'}</span>
              <span style={{
                background: 'linear-gradient(135deg, #16a34a 0%, #15803d 100%)',
                color: 'white',
                borderRadius: '99px',
                padding: '2px 8px',
                fontSize: '10.5px',
                fontWeight: 800,
                letterSpacing: '0.02em',
                boxShadow: '0 1px 3px rgba(22, 163, 74, 0.25)'
              }}>
                Peradeniya
              </span>
            </div>
            <div className="terminal-pill">
              <span style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: '#10b981',
                boxShadow: '0 0 0 2px rgba(16, 185, 129, 0.2)',
                display: 'inline-block'
              }} />
              <Monitor size={13} style={{ color: '#0284c7' }} />
              <span>Terminal {currentTerminalId}</span>
            </div>
            {(window as any).electronAPI?.createCashSession && (
              <button
                type="button"
                onClick={() => setShowFloatModal(true)}
                title="Click to add cash or update today's drawer opening float"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  background: '#f0f9ff',
                  border: '1.5px solid #bae6fd',
                  borderRadius: '99px',
                  padding: '5px 12px',
                  fontSize: '12px',
                  fontWeight: 700,
                  color: '#0369a1',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease'
                }}
              >
                <Wallet size={13} style={{ color: '#0284c7' }} />
                <span>Drawer Float: {formatCurrency(todayDrawerFloat)}</span>
              </button>
            )}
          </div>

          <div className="topbar-right">
            <UpdateIndicator />
            <StockNotificationBell onNavigateToInventory={() => setActiveTab('inventory')} />
            <SyncIndicator />
            <div style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              background: '#ffffff',
              border: '1.5px solid #e2e8f0',
              borderRadius: '99px',
              padding: '6px 14px',
              fontSize: '12px',
              fontWeight: 800,
              color: '#15803d',
              fontFeatureSettings: "'tnum'",
              letterSpacing: '0.04em',
              boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)'
            }}>
              <Clock size={13} style={{ color: '#16a34a' }} />
              <span>{currentTime}</span>
            </div>
          </div>
        </header>

        {/* Page Content */}
        <main style={{ flex: 1, overflow: 'hidden' }}>{children}</main>
      </div>

      {/* ── Nexi AI Assistant (available on every screen) ── */}
      <NexiChatPanel activeTab={activeTab} />
      <NexiFloatingButton />

      {/* ── Login / Global Low Stock Alert Modal ── */}
      <LowStockAlertModal onNavigateToInventory={() => setActiveTab('inventory')} />

      {/* ── Quick Add / Update Cash Drawer Float Modal ── */}
      {showFloatModal && (
        <OpeningFloatModal
          cashierName={currentUser?.name || 'Cashier'}
          terminalId={currentTerminalId || 'T1'}
          existingFloat={todayDrawerFloat}
          allowCancel={true}
          onClose={() => setShowFloatModal(false)}
          onConfirm={handleSaveDrawerFloat}
        />
      )}
    </div>
  )
}

