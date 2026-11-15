import React, { useState, useEffect } from 'react'
import { ConfigProvider, theme } from 'antd'
import { Layout } from './components/Layout'
import { LoginPage } from './features/auth/LoginPage'
import { POSPage } from './features/pos/POSPage'
import { ProductsPage } from './features/products/ProductsPage'
import { InventoryPage } from './features/inventory/InventoryPage'
import { SuppliersPage } from './features/suppliers/SuppliersPage'
import { ReportsPage } from './features/reports/ReportsPage'
import { ExpensesPage } from './features/expenses/ExpensesPage'
import { OrdersPage } from './features/orders/OrdersPage'
import { CreditCustomersPage } from './features/credit/CreditCustomersPage'
import { SettingsPage } from './features/settings/SettingsPage'
import { CakeOrdersPage } from './features/cakeOrders/CakeOrdersPage'
import { OpeningFloatModal } from './components/OpeningFloatModal'
import { useAppStore } from './store/appStore'

import { ShieldAlert } from 'lucide-react'

export const App: React.FC = () => {
  const currentUser = useAppStore((s) => s.currentUser)
  const currentTerminalId = useAppStore((s) => s.currentTerminalId)
  const [activeTab, setActiveTab] = useState<string>('pos')
  const [floatRequired, setFloatRequired] = useState(false)
  const [floatChecked, setFloatChecked] = useState(false)

  // Initial startup sync on mount (only once on app launch)
  useEffect(() => {
    if (typeof window !== 'undefined' && (window as any).electronAPI?.triggerSync) {
      (window as any).electronAPI.triggerSync().catch(() => {})
    }
  }, [])

  // Check if today's opening float has been entered (runs on login)
  useEffect(() => {
    if (!currentUser) {
      setFloatChecked(false)
      setFloatRequired(false)
      return
    }

    const checkFloat = async () => {
      try {
        const api = (window as any).electronAPI
        if (!api?.getTodayCashSession) {
          // Not in Electron (web/dev mode) — skip check
          setFloatChecked(true)
          setFloatRequired(false)
          return
        }
        const terminalId = currentTerminalId || 'T1'
        const shopId = (currentUser as any)?.shop_id || (currentUser as any)?.shopId || 'b0000000-0000-0000-0000-000000000001'
        const session = await api.getTodayCashSession({ terminalId, shopId })
        setFloatRequired(!session)
        setFloatChecked(true)

        // Sync with Supabase in background so Owner / other terminals immediately pull latest drawer sessions
        if (api.triggerSync) {
          api.triggerSync()
            .then(async () => {
              const refreshed = await api.getTodayCashSession({ terminalId, shopId })
              if (refreshed) {
                setFloatRequired(false)
              }
              window.dispatchEvent(new CustomEvent('pos:cash-session-updated'))
            })
            .catch(() => {})
        }
      } catch {
        // If check fails, don't block access
        setFloatChecked(true)
        setFloatRequired(false)
      }
    }

    checkFloat()
  }, [currentUser?.id])

  const handleFloatConfirm = async (amount: number, notes: string, mode: 'set' | 'add' = 'set') => {
    const api = (window as any).electronAPI
    const terminalId = currentTerminalId || 'T1'
    const shopId = (currentUser as any)?.shop_id || (currentUser as any)?.shopId || 'b0000000-0000-0000-0000-000000000001'
    await api.createCashSession({
      openingFloat: amount,
      shopId,
      cashierId: currentUser?.id,
      cashierName: currentUser?.name,
      terminalId,
      notes: notes || undefined,
      mode
    })
    setFloatRequired(false)
    window.dispatchEvent(new CustomEvent('pos:cash-session-updated'))
    window.dispatchEvent(new CustomEvent('pos:order-completed'))
    api.triggerSync?.().catch(() => {})
  }

  if (!currentUser) return <LoginPage />

  // Show opening float modal — mandatory, no skip
  if (floatChecked && floatRequired) {
    return (
      <OpeningFloatModal
        cashierName={currentUser.name || 'Cashier'}
        terminalId={currentTerminalId || 'T1'}
        onConfirm={handleFloatConfirm}
      />
    )
  }

  const userRole = currentUser.role || 'cashier'

  // Role Permissions Matrix
  const rolePermissions: Record<string, string[]> = {
    owner: ['pos', 'orders', 'credit-customers', 'products', 'inventory', 'suppliers', 'reports', 'expenses', 'settings'],
    admin: ['pos', 'orders', 'credit-customers', 'products', 'inventory', 'suppliers', 'reports', 'expenses', 'settings'],
    manager: ['pos', 'orders', 'credit-customers', 'products', 'inventory', 'suppliers', 'reports', 'expenses'],
    cashier: ['pos', 'orders', 'credit-customers', 'products', 'inventory', 'suppliers', 'expenses']
  }

  const allowedTabs = rolePermissions[userRole] || ['pos']

  const renderView = () => {
    if (!allowedTabs.includes(activeTab)) {
      return (
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          padding: 40,
          textAlign: 'center'
        }}>
          <ShieldAlert size={48} color="#ef4444" style={{ marginBottom: 12 }} />
          <h2 style={{ fontSize: 18, fontWeight: 800, color: 'var(--text-primary)', marginBottom: 6 }}>
            Access Restricted
          </h2>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', maxWidth: 420, marginBottom: 20, lineHeight: 1.6 }}>
            Your account role (<strong>{currentUser.role?.toUpperCase()}</strong>) does not have permission to access this module. Please contact the store owner or manager.
          </p>
          <button
            className="btn-primary"
            onClick={() => setActiveTab('pos')}
            style={{ padding: '10px 22px' }}
          >
            Return to Counter POS
          </button>
        </div>
      )
    }

    switch (activeTab) {
      case 'pos': return <POSPage />
      case 'cake-orders': return <CakeOrdersPage />
      case 'orders': return <OrdersPage />
      case 'credit-customers': return <CreditCustomersPage />
      case 'products': return <ProductsPage />
      case 'inventory': return <InventoryPage />
      case 'suppliers': return <SuppliersPage />
      case 'reports': return <ReportsPage />
      case 'expenses': return <ExpensesPage />
      case 'settings': return <SettingsPage />
      default: return <POSPage />
    }
  }

  return (
    <ConfigProvider
      theme={{
        algorithm: theme.defaultAlgorithm,
        token: {
          colorPrimary: '#059669',
          colorSuccess: '#10b981',
          colorWarning: '#f59e0b',
          colorError: '#ef4444',
          colorInfo: '#0284c7',
          colorBgBase: '#f8fafc',
          colorBgContainer: '#ffffff',
          colorTextBase: '#0f172a',
          colorTextSecondary: '#475569',
          colorBorder: '#e2e8f0',
          borderRadius: 12,
          controlHeight: 38,
          fontFamily: "'Poppins', 'Noto Sans Sinhala', system-ui, -apple-system, sans-serif"
        },
        components: {
          Button: {
            borderRadius: 10,
            controlHeight: 38,
            fontWeight: 600,
            boxShadow: '0 1px 2px rgba(0, 0, 0, 0.04)'
          },
          Input: {
            borderRadius: 10,
            controlHeight: 38,
            activeBorderColor: '#059669',
            hoverBorderColor: '#94a3b8'
          },
          Select: {
            borderRadius: 10,
            controlHeight: 38
          },
          Modal: {
            borderRadiusLG: 20,
            boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.25)'
          },
          Table: {
            borderRadius: 14,
            headerBg: '#f8fafc',
            headerColor: '#475569',
            rowHoverBg: '#f0fdf4'
          },
          Card: {
            borderRadiusLG: 16,
            boxShadow: '0 1px 3px rgba(15, 23, 42, 0.05)'
          },
          Tag: {
            borderRadius: 6
          }
        }
      }}
    >
      <Layout activeTab={activeTab} setActiveTab={setActiveTab}>
        {renderView()}
      </Layout>
    </ConfigProvider>
  )
}

export default App
