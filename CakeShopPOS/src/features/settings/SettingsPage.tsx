import React, { useState, useEffect } from 'react'
import { Settings, Printer, Store, Monitor, Wifi, RefreshCw, Database, ShieldCheck, CheckCircle2, Download, Sparkles, UserRound, Save } from 'lucide-react'
import { message, Input, Button } from 'antd'
import { useAppStore } from '../../store/appStore'
import { backupApi } from '../../api/backupApi'
import { AISettingsPanel } from './AISettingsPanel'

interface SettingCardProps {
  icon: React.ReactNode
  iconBg: string
  iconColor: string
  iconBorder: string
  title: string
  subtitle?: string
  children: React.ReactNode
}

const SettingCard: React.FC<SettingCardProps> = ({ icon, iconBg, iconColor, iconBorder, title, subtitle, children }) => (
  <div style={{
    background: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: 14,
    padding: '22px 24px',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.02)',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between'
  }}>
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <div style={{
          width: 38,
          height: 38,
          borderRadius: 12,
          background: iconBg,
          border: `1px solid ${iconBorder}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: iconColor,
          flexShrink: 0,
          boxShadow: '0 2px 5px rgba(0, 0, 0, 0.03)'
        }}>
          {icon}
        </div>
        <div>
          <div style={{ fontSize: 14, fontWeight: 800, color: '#0f172a' }}>{title}</div>
          {subtitle && <div style={{ fontSize: 11.5, color: '#64748b', fontWeight: 500, marginTop: 1 }}>{subtitle}</div>}
        </div>
      </div>
      {children}
    </div>
  </div>
)

const SettingRow: React.FC<{ label: string; value?: string; children?: React.ReactNode }> = ({ label, value, children }) => (
  <div style={{ marginBottom: 14 }}>
    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 6 }}>
      {label}
    </label>
    {children || (
      <div style={{
        padding: '10px 14px',
        background: '#f8fafc',
        borderRadius: 10,
        border: '1px solid #e2e8f0',
        fontSize: 13,
        fontWeight: 600,
        color: '#1e293b'
      }}>
        {value || '—'}
      </div>
    )}
  </div>
)

export const SettingsPage: React.FC = () => {
  const currentShop = useAppStore((state) => state.currentShop)
  const currentTerminalId = useAppStore((state) => state.currentTerminalId)
  const setTerminalId = useAppStore((state) => state.setTerminalId)
  const isOnline = useAppStore((state) => state.isOnline)
  const apiUrl = useAppStore((state) => state.apiUrl)
  const currentUser = useAppStore((state) => state.currentUser)
  const setUser = useAppStore((state) => state.setUser)
  const isOwnerOrAdmin = currentUser?.role === 'owner' || currentUser?.role === 'admin'
  const [ownerName, setOwnerName] = useState<string>(currentUser?.name || '')
  const [isSavingName, setIsSavingName] = useState(false)

  useEffect(() => {
    setOwnerName(currentUser?.name || '')
  }, [currentUser?.id, currentUser?.name])

  const handleSaveOwnerName = async () => {
    if (!currentUser) return
    const clean = ownerName.trim().replace(/\s+/g, ' ')
    if (clean.length < 2) {
      message.warning('Please enter a valid name (at least 2 characters).')
      return
    }
    if (!window.electronAPI) {
      message.error('Name can only be changed in the desktop app.')
      return
    }
    setIsSavingName(true)
    try {
      const res = await window.electronAPI.dbQuery('db:update-user-name', {
        userId: currentUser.id,
        name: clean,
        requestedBy: currentUser.id
      })
      if (res?.success) {
        setUser({ ...currentUser, name: res.name })
        setOwnerName(res.name)
        message.success(`Name updated to "${res.name}". New bills will show this name.`)
      } else {
        message.error(res?.message || 'Failed to update name.')
      }
    } catch (err: any) {
      message.error(err?.message || 'Failed to update name.')
    } finally {
      setIsSavingName(false)
    }
  }

  const [isTestingPrint, setIsTestingPrint] = useState(false)
  const [isSyncing, setIsSyncing] = useState(false)
  const [isBackingUp, setIsBackingUp] = useState(false)
  const [systemPrinters, setSystemPrinters] = useState<any[]>([])
  const [selectedPrinter, setSelectedPrinter] = useState<string>(localStorage.getItem('selected_printer') || '')
  const [appVersion, setAppVersion] = useState<string>('v1.3.0')
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false)
  const [updateStatusText, setUpdateStatusText] = useState<string>('')
  const [supabaseUrl, setSupabaseUrl] = useState<string>('')
  const [supabaseKey, setSupabaseKey] = useState<string>('')
  const [isSavingSupabase, setIsSavingSupabase] = useState<boolean>(false)
  const [cloudReachable, setCloudReachable] = useState<boolean | null>(null)

  useEffect(() => {
    if (window.electronAPI?.getSupabaseConfig) {
      window.electronAPI.getSupabaseConfig().then((cfg) => {
        if (cfg) {
          setSupabaseUrl(cfg.url || '')
          setSupabaseKey(cfg.anonKey || '')
          setCloudReachable(cfg.isReachable)
        }
      }).catch(() => {})
    }
  }, [])

  useEffect(() => {
    if (window.electronAPI?.getAppVersion) {
      window.electronAPI.getAppVersion().then((v: string) => {
        if (v) setAppVersion(`v${v}`)
      }).catch(() => {})
    }
  }, [])

  useEffect(() => {
    const loadPrinters = async () => {
      if (window.electronAPI?.getPrinters) {
        try {
          const list = await window.electronAPI.getPrinters()
          if (Array.isArray(list) && list.length > 0) {
            setSystemPrinters(list)
            localStorage.removeItem('selected_printer')
            const def = list.find((p: any) => p.isDefault) || list[0]
            setSelectedPrinter(def?.name || '')
          }
        } catch (err) {
          console.error('Failed to load printers:', err)
        }
      }
    }
    loadPrinters()
  }, [])

  const handleCheckForUpdates = async () => {
    setIsCheckingUpdate(true)
    setUpdateStatusText('Checking GitHub for updates...')
    try {
      const api = (window as any).electronAPI
      if (api?.checkForUpdates) {
        const res = await api.checkForUpdates()
        if (res.status === 'downloaded') {
          setUpdateStatusText(`Update v${res.newVersion} ready to install!`)
          message.success(`Update v${res.newVersion} is ready to install! Restart app when ready.`)
        } else if (res.status === 'downloading') {
          setUpdateStatusText(`Downloading update: ${res.percent || 0}%`)
        } else if (res.status === 'available') {
          setUpdateStatusText(`New update found: v${res.newVersion}. Downloading...`)
        } else if (res.status === 'not-available') {
          setUpdateStatusText('Nexzt POS is up to date!')
          message.info('You are already using the latest version of Nexzt POS.')
        } else if (res.error) {
          setUpdateStatusText(res.error)
          message.info(res.error)
        }
      } else {
        message.info('Auto-update is active in production desktop builds.')
      }
    } catch (err: any) {
      setUpdateStatusText(err.message || 'Check failed')
      message.error(err.message || 'Update check failed')
    } finally {
      setIsCheckingUpdate(false)
    }
  }

  const handleBackupNow = async () => {
    setIsBackingUp(true)
    try {
      const res = await backupApi.runBackup()
      if (res && res.success) {
        message.success(`SQLite database backup created! Location: ${res.filePath}`)
      } else {
        message.warning(`Backup notice: ${res?.error || 'Completed'}`)
      }
    } catch (err: any) {
      console.error('Backup error:', err)
      message.error(err.message || 'Database backup failed')
    } finally {
      setIsBackingUp(false)
    }
  }

  const handleTestPrint = async () => {
    setIsTestingPrint(true)
    try {
      if (window.electronAPI) {
        const res = await window.electronAPI.testPrint(selectedPrinter || undefined)
        if (res && res.success) {
          message.success(`Test receipt sent to: ${res.printerUsed || selectedPrinter || 'Printer'}!`)
        } else {
          message.warning(`Print notice: ${res?.message || 'Check printer connection'}`)
        }
      } else {
        await new Promise(r => setTimeout(r, 1200))
        message.info('Thermal test print simulated (Browser mode)')
      }
    } catch (err: any) {
      message.error(err.message || 'Printer test failed')
    } finally {
      setIsTestingPrint(false)
    }
  }

  const handleManualSync = async () => {
    setIsSyncing(true)
    try {
      if (window.electronAPI) {
        const res = await window.electronAPI.triggerSync()
        if (res.success) {
          message.success(`Sync complete! ${res.count || 0} records uploaded.`)
          setCloudReachable(true)
        } else {
          message.warning(res.error || 'Cloud is currently offline')
        }
      } else {
        await new Promise(r => setTimeout(r, 1500))
        message.success('Sync simulation complete!')
      }
    } catch (err: any) {
      message.error(err.message || 'Sync failed')
    } finally {
      setIsSyncing(false)
    }
  }

  const handleSaveSupabaseConfig = async () => {
    const cleanUrl = supabaseUrl.trim()
    const cleanKey = supabaseKey.trim()
    if (!cleanUrl || !cleanUrl.startsWith('https://')) {
      message.warning('Please enter a valid Supabase Project URL starting with https://')
      return
    }
    if (!cleanKey || cleanKey.length < 20) {
      message.warning('Please enter a valid Supabase Anon / Public API Key')
      return
    }

    setIsSavingSupabase(true)
    try {
      if (window.electronAPI?.saveSupabaseConfig) {
        const res = await window.electronAPI.saveSupabaseConfig({
          url: cleanUrl,
          anonKey: cleanKey,
          resyncAll: true
        })
        if (res.success) {
          message.success(res.message)
          const cfg = await window.electronAPI.getSupabaseConfig()
          if (cfg) setCloudReachable(cfg.isReachable)
        } else {
          message.error(res.message || 'Failed to save Supabase configuration')
        }
      } else {
        localStorage.setItem('VITE_SUPABASE_URL', cleanUrl)
        localStorage.setItem('VITE_SUPABASE_ANON_KEY', cleanKey)
        message.success('Supabase credentials saved locally!')
      }
    } catch (err: any) {
      message.error(err.message || 'Failed to update Supabase connection')
    } finally {
      setIsSavingSupabase(false)
    }
  }

  const handleCopySetupSql = async () => {
    try {
      if (window.electronAPI?.getSupabaseSetupSql) {
        const sql = await window.electronAPI.getSupabaseSetupSql()
        await navigator.clipboard.writeText(sql)
        message.success('Supabase Database Schema SQL copied to clipboard! Paste & Run it in your new Supabase SQL Editor.')
      } else {
        message.info('Open database/schema.sql in the project folder to copy the SQL schema.')
      }
    } catch (err: any) {
      message.error('Failed to copy SQL schema to clipboard')
    }
  }

  return (
    <div className="page-container" style={{ overflowY: 'auto' }}>
      {/* Unified Header */}
      <div className="page-header" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 14, flexShrink: 0 }}>
        <div style={{ minWidth: 260, flex: '1 1 auto' }}>
          <div className="page-title" style={{ fontSize: 20 }}>
            <div style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              background: 'linear-gradient(135deg, #f1f5f9 0%, #e2e8f0 100%)',
              color: '#475569',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: '1px solid #cbd5e1',
              boxShadow: '0 2px 6px rgba(0, 0, 0, 0.04)'
            }}>
              <Settings size={20} />
            </div>
            <span>System & Hardware Settings</span>
            <span style={{
              fontSize: 11,
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: 99,
              background: '#ecfdf5',
              color: '#059669',
              border: '1px solid #a7f3d0',
              marginLeft: 4
            }}>
              v1.0.0 Active
            </span>
          </div>
          <div className="page-subtitle" style={{ marginTop: 4 }}>
            Configure branch identity, thermal printer, database backups and cloud sync · <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>{currentShop?.name || 'Main Branch'}</span>
          </div>
        </div>
      </div>

      {/* Settings Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 16, flexShrink: 0, paddingBottom: 24 }}>
        {/* Owner Profile — display name printed on bills */}
        {isOwnerOrAdmin && (
          <SettingCard
            icon={<UserRound size={19} />}
            iconBg="linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%)"
            iconColor="#2563eb"
            iconBorder="#bfdbfe"
            title="Owner Profile"
            subtitle="Name shown as the cashier on printed bills"
          >
            <SettingRow label="Owner Name">
              <Input
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                onPressEnter={handleSaveOwnerName}
                maxLength={60}
                size="large"
                placeholder="Enter owner name"
                style={{ borderRadius: 10, fontWeight: 600 }}
              />
            </SettingRow>
            <SettingRow label="Login Account" value={currentUser?.email || currentUser?.role} />
            <Button
              type="primary"
              icon={<Save size={15} />}
              loading={isSavingName}
              disabled={!ownerName.trim() || ownerName.trim() === (currentUser?.name || '')}
              onClick={handleSaveOwnerName}
              style={{
                borderRadius: 10,
                fontWeight: 700,
                height: 40,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                backgroundColor: '#16a34a',
                borderColor: '#16a34a'
              }}
            >
              Save Name
            </Button>
            <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 10 }}>
              Bills created after saving will print this name. Bills already saved keep the name they were made with.
            </div>
          </SettingCard>
        )}

        {/* Branch Info */}
        <SettingCard
          icon={<Store size={19} />}
          iconBg="linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%)"
          iconColor="#16a34a"
          iconBorder="#bbf7d0"
          title="Active Branch Configuration"
          subtitle="Read-only branch identity settings"
        >
          <SettingRow label="Branch Name" value={currentShop?.name} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <SettingRow label="Branch Code">
              <div style={{
                padding: '9px 12px',
                background: '#f0fdf4',
                borderRadius: 10,
                border: '1.5px solid #bbf7d0',
                fontSize: 13.5,
                fontWeight: 800,
                color: '#15803d',
                fontFamily: 'monospace',
                letterSpacing: '0.05em'
              }}>
                {currentShop?.branch_code || 'MAIN'}
              </div>
            </SettingRow>
            <SettingRow label="Terminal ID">
              <select
                value={currentTerminalId}
                onChange={(e) => setTerminalId(e.target.value)}
                style={{
                  width: '100%',
                  padding: '9px 12px',
                  borderRadius: 10,
                  border: '1.5px solid #cbd5e1',
                  background: '#ffffff',
                  fontSize: 13,
                  fontWeight: 700,
                  color: '#0f172a',
                  outline: 'none',
                  cursor: 'pointer'
                }}
              >
                <option value="T1">T1 — Counter 1</option>
                <option value="T2">T2 — Counter 2</option>
                <option value="T3">T3 — Counter 3</option>
              </select>
            </SettingRow>
          </div>
          <SettingRow label="Address">
            <div style={{
              fontSize: 12.5,
              color: '#475569',
              fontWeight: 500,
              lineHeight: 1.6,
              background: '#f8fafc',
              padding: '10px 14px',
              borderRadius: 10,
              border: '1px solid #e2e8f0'
            }}>
              {currentShop?.address || 'Branch Address'}<br />
              <span style={{ fontWeight: 600, color: '#1e293b' }}>Tel: {currentShop?.phone || '—'}</span>
            </div>
          </SettingRow>
        </SettingCard>

        {/* Database & Backup Safety */}
        <SettingCard
          icon={<Database size={19} />}
          iconBg="linear-gradient(135deg, #ecfdf5 0%, #d1fae5 100%)"
          iconColor="#059669"
          iconBorder="#a7f3d0"
          title="SQLite Database & Automated Backups"
          subtitle="Local AppData database storage & immediate safety snapshots"
        >
          <p style={{ fontSize: 12.5, color: '#64748b', lineHeight: 1.6, marginBottom: 14 }}>
            Local SQLite database engine located in AppData with automatic daily 11:30 PM snapshots and instant manual backup triggers.
          </p>
          <div style={{
            background: '#f8fafc',
            borderRadius: 10,
            border: '1px solid #e2e8f0',
            padding: '12px 14px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            marginBottom: 16
          }}>
            <ShieldCheck size={20} color="#16a34a" />
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Backup Engine</div>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: '#15803d' }}>Active (Auto Daily + On Demand)</div>
            </div>
            <span style={{
              marginLeft: 'auto',
              fontSize: 11,
              fontWeight: 700,
              padding: '3px 8px',
              borderRadius: 99,
              background: '#ecfdf5',
              color: '#059669',
              border: '1px solid #a7f3d0'
            }}>
              Operational
            </span>
          </div>
          <button
            disabled={isBackingUp}
            onClick={handleBackupNow}
            style={{
              width: '100%',
              height: 42,
              borderRadius: 10,
              background: 'linear-gradient(135deg, #16a34a 0%, #15803d 100%)',
              color: '#ffffff',
              border: 'none',
              fontSize: 13,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              cursor: isBackingUp ? 'not-allowed' : 'pointer',
              boxShadow: '0 4px 12px rgba(22, 163, 74, 0.25)',
              transition: 'all 0.15s ease',
              whiteSpace: 'nowrap'
            }}
            onMouseEnter={(e) => {
              if (!isBackingUp) {
                e.currentTarget.style.transform = 'translateY(-1px)'
                e.currentTarget.style.boxShadow = '0 6px 16px rgba(22, 163, 74, 0.35)'
              }
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.transform = 'none'
              e.currentTarget.style.boxShadow = '0 4px 12px rgba(22, 163, 74, 0.25)'
            }}
          >
            <Database size={16} />
            {isBackingUp ? 'Creating SQLite Backup...' : 'Create Database Backup Now'}
          </button>
        </SettingCard>

        {/* Thermal Printer */}
        <SettingCard
          icon={<Printer size={19} />}
          iconBg="linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%)"
          iconColor="#15803d"
          iconBorder="#bbf7d0"
          title="Thermal Bill Printer (ESC/POS)"
          subtitle="Direct high-speed receipt printing"
        >
          <p style={{ fontSize: 12.5, color: '#64748b', lineHeight: 1.6, marginBottom: 12 }}>
            Connected USB thermal receipt printers (80mm / 58mm). Standard ESC/POS and Windows spool supported.
          </p>

          <div style={{ marginBottom: 14 }}>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 6 }}>
              Automatic Windows Default Printer
            </label>
            {systemPrinters.length > 0 ? (
              <div style={{
                padding: '10px 14px',
                background: '#f8fafc',
                borderRadius: 10,
                border: '1.5px solid #cbd5e1',
                fontSize: 13,
                fontWeight: 700,
                color: '#0f172a'
              }}>
                {systemPrinters.find((p: any) => p.isDefault)?.name || selectedPrinter || 'Windows Default Printer'}
                <div style={{ fontSize: 11.5, fontWeight: 500, color: '#64748b', marginTop: 3 }}>
                  Printing automatically uses this machine&apos;s Windows Default printer. Change the default printer in Windows Settings if needed.
                </div>
              </div>
            ) : (
              <div style={{
                padding: '10px 14px',
                background: '#f8fafc',
                borderRadius: 10,
                border: '1px solid #e2e8f0',
                fontSize: 12.5,
                color: '#64748b'
              }}>
                Searching for connected printers...
              </div>
            )}
          </div>

          <div style={{
            background: selectedPrinter ? '#f0fdf4' : '#f8fafc',
            borderRadius: 10,
            border: `1px solid ${selectedPrinter ? '#bbf7d0' : '#e2e8f0'}`,
            padding: '12px 14px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            marginBottom: 16
          }}>
            <Printer size={18} color={selectedPrinter ? '#16a34a' : '#94a3b8'} />
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: selectedPrinter ? '#15803d' : '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Hardware Status
              </div>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: selectedPrinter ? '#166534' : '#475569' }}>
                {selectedPrinter ? `Ready: ${selectedPrinter}` : 'No printer selected'}
              </div>
            </div>
            {selectedPrinter && (
              <span style={{
                marginLeft: 'auto',
                fontSize: 11,
                fontWeight: 700,
                padding: '3px 8px',
                borderRadius: 99,
                background: '#ecfdf5',
                color: '#059669',
                border: '1px solid #a7f3d0',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4
              }}>
                <CheckCircle2 size={12} /> Detected
              </span>
            )}
          </div>

          <button
            disabled={isTestingPrint || !selectedPrinter}
            onClick={handleTestPrint}
            style={{
              width: '100%',
              height: 42,
              borderRadius: 10,
              background: selectedPrinter ? 'linear-gradient(135deg, #15803d 0%, #166534 100%)' : '#cbd5e1',
              color: '#ffffff',
              border: 'none',
              fontSize: 13,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              cursor: (isTestingPrint || !selectedPrinter) ? 'not-allowed' : 'pointer',
              boxShadow: selectedPrinter ? '0 4px 12px rgba(21, 128, 61, 0.25)' : 'none',
              transition: 'all 0.15s ease',
              whiteSpace: 'nowrap'
            }}
            onMouseEnter={(e) => {
              if (!isTestingPrint && selectedPrinter) {
                e.currentTarget.style.transform = 'translateY(-1px)'
                e.currentTarget.style.boxShadow = '0 6px 16px rgba(79, 70, 229, 0.35)'
              }
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.transform = 'none'
              e.currentTarget.style.boxShadow = selectedPrinter ? '0 4px 12px rgba(79, 70, 229, 0.25)' : 'none'
            }}
          >
            <Printer size={16} />
            {isTestingPrint ? 'Sending Command to Printer...' : `Print Test Receipt (${selectedPrinter || 'Select Printer'})`}
          </button>

          <button
            type="button"
            disabled={!selectedPrinter}
            onClick={async () => {
              const api = (window as any).electronAPI
              if (!api?.openCashDrawer) {
                message.warning('Cash drawer control requires the Desktop POS app.')
                return
              }
              const res = await api.openCashDrawer()
              if (res?.success) {
                message.success(`Cash drawer opened via ${res.printerUsed || 'Default Printer'}`)
              } else {
                message.warning(res?.message || 'Could not open cash drawer')
              }
            }}
            style={{
              width: '100%',
              height: 38,
              marginTop: 8,
              borderRadius: 10,
              background: '#ffffff',
              color: selectedPrinter ? '#0f172a' : '#94a3b8',
              border: '1.5px solid #cbd5e1',
              fontSize: 12.5,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              cursor: selectedPrinter ? 'pointer' : 'not-allowed'
            }}
          >
            <span>Test Cash Drawer Open (RJ11 / RJ25)</span>
          </button>
        </SettingCard>

        {/* Cloud Sync */}
        <SettingCard
          icon={<Wifi size={19} />}
          iconBg="linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%)"
          iconColor="#0284c7"
          iconBorder="#bae6fd"
          title="Cloud Sync & Supabase"
          subtitle="Offline-first sync with cloud backup"
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <SettingRow label="Connection Status">
              <div style={{
                padding: '10px 14px',
                background: isOnline ? '#f0fdf4' : '#fffbeb',
                borderRadius: 10,
                border: `1px solid ${isOnline ? '#bbf7d0' : '#fef3c7'}`,
                fontSize: 12.5,
                fontWeight: 700,
                color: isOnline ? '#15803d' : '#b45309',
                display: 'flex',
                alignItems: 'center',
                gap: 8
              }}>
                <span style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: isOnline ? '#16a34a' : '#f59e0b',
                  display: 'inline-block',
                  boxShadow: isOnline ? '0 0 6px rgba(22, 163, 74, 0.6)' : 'none'
                }} />
                {(cloudReachable ?? isOnline) ? 'Online — Cloud Sync Active' : 'Offline — Data saved locally'}
              </div>
            </SettingRow>

            <SettingRow label="Supabase Project URL">
              <input
                type="text"
                value={supabaseUrl}
                onChange={(e) => setSupabaseUrl(e.target.value)}
                placeholder="https://your-project-id.supabase.co"
                style={{
                  width: '100%',
                  padding: '9px 12px',
                  borderRadius: 10,
                  border: '1.5px solid #cbd5e1',
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: '#0f172a',
                  background: '#ffffff',
                  outline: 'none',
                  fontFamily: 'monospace'
                }}
              />
            </SettingRow>

            <SettingRow label="Supabase Anon Public Key">
              <input
                type="password"
                value={supabaseKey}
                onChange={(e) => setSupabaseKey(e.target.value)}
                placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
                style={{
                  width: '100%',
                  padding: '9px 12px',
                  borderRadius: 10,
                  border: '1.5px solid #cbd5e1',
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: '#0f172a',
                  background: '#ffffff',
                  outline: 'none',
                  fontFamily: 'monospace'
                }}
              />
            </SettingRow>

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                disabled={isSavingSupabase}
                onClick={handleSaveSupabaseConfig}
                style={{
                  flex: 1,
                  height: 40,
                  borderRadius: 10,
                  background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
                  color: '#ffffff',
                  border: 'none',
                  fontSize: 12.5,
                  fontWeight: 700,
                  cursor: isSavingSupabase ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6
                }}
              >
                <Database size={14} />
                {isSavingSupabase ? 'Connecting & Syncing...' : 'Save & Connect New Supabase'}
              </button>

              <button
                type="button"
                onClick={handleCopySetupSql}
                title="Copy full PostgreSQL schema for a new Supabase project"
                style={{
                  height: 40,
                  padding: '0 12px',
                  borderRadius: 10,
                  background: '#f8fafc',
                  color: '#334155',
                  border: '1.5px solid #cbd5e1',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                Copy Setup SQL
              </button>
            </div>

            <SettingRow label="Local API Endpoint" value={apiUrl} />
            <button
              disabled={isSyncing}
              onClick={handleManualSync}
              style={{
                width: '100%',
                height: 42,
                borderRadius: 10,
                background: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
                color: '#ffffff',
                border: 'none',
                fontSize: 13,
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                cursor: isSyncing ? 'not-allowed' : 'pointer',
                boxShadow: '0 4px 12px rgba(2, 132, 199, 0.25)',
                transition: 'all 0.15s ease',
                whiteSpace: 'nowrap'
              }}
              onMouseEnter={(e) => {
                if (!isSyncing && isOnline) {
                  e.currentTarget.style.transform = 'translateY(-1px)'
                  e.currentTarget.style.boxShadow = '0 6px 16px rgba(2, 132, 199, 0.35)'
                }
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'none'
                e.currentTarget.style.boxShadow = isOnline ? '0 4px 12px rgba(2, 132, 199, 0.25)' : 'none'
              }}
            >
              <RefreshCw size={15} style={{ animation: isSyncing ? 'spin 1s linear infinite' : 'none' }} />
              {isSyncing ? 'Syncing...' : 'Manual Sync Now'}
            </button>
          </div>
        </SettingCard>

        {/* AI Assistant */}
        <SettingCard
          icon={<Sparkles size={19} />}
          iconBg="linear-gradient(135deg, #faf5ff 0%, #f3e8ff 100%)"
          iconColor="#7c3aed"
          iconBorder="#e9d5ff"
          title="Nexi AI Assistant"
          subtitle="Claude-powered assistant for analysis, stock and reports"
        >
          <AISettingsPanel />
        </SettingCard>

        {/* App Info */}
        <SettingCard
          icon={<Monitor size={19} />}
          iconBg="linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)"
          iconColor="#475569"
          iconBorder="#e2e8f0"
          title="System Information & Updates"
          subtitle="POS software version, database safety & updates"
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
            {[
              { label: 'Application Name', val: 'Nexzt POS' },
              { label: 'Current Installed Version', val: `${appVersion} (Production Build)` },
              { label: 'Auto-Update Channel', val: 'GitHub Releases (Sadeepa-Premarathna/Grocery-Pos)' },
              { label: 'Database Engine', val: 'SQLite Local Storage (AppData)' },
              { label: 'Database Safety', val: 'Automatic Daily Rolling Backups' },
              { label: 'Multi-Branch Engine', val: 'Katugastota (B1) & Poojapitiya (B2)' },
            ].map(item => (
              <div key={item.label} style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '9px 14px',
                background: '#f8fafc',
                borderRadius: 8,
                border: '1px solid #e2e8f0',
                fontSize: 12
              }}>
                <span style={{ color: '#64748b', fontWeight: 600 }}>{item.label}</span>
                <span style={{ color: '#0f172a', fontWeight: 700 }}>{item.val}</span>
              </div>
            ))}
          </div>

          {updateStatusText && (
            <div style={{
              padding: '10px 14px',
              borderRadius: 8,
              background: '#f0fdf4',
              border: '1px solid #bbf7d0',
              color: '#166534',
              fontSize: '12px',
              fontWeight: 600,
              marginBottom: 12,
              display: 'flex',
              alignItems: 'center',
              gap: 8
            }}>
              <Sparkles size={14} color="#16a34a" />
              <span>{updateStatusText}</span>
            </div>
          )}

          <button
            disabled={isCheckingUpdate}
            onClick={handleCheckForUpdates}
            style={{
              width: '100%',
              height: 42,
              borderRadius: 10,
              background: '#ffffff',
              color: '#0f172a',
              border: '1.5px solid #e2e8f0',
              fontSize: 13,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              cursor: isCheckingUpdate ? 'not-allowed' : 'pointer',
              boxShadow: '0 1px 3px rgba(15, 23, 42, 0.06)',
              transition: 'all 0.15s ease'
            }}
          >
            <Download size={15} className={isCheckingUpdate ? 'animate-bounce' : ''} />
            {isCheckingUpdate ? 'Checking for Updates...' : 'Check for Updates Now'}
          </button>
        </SettingCard>
      </div>
    </div>
  )
}

export default SettingsPage
