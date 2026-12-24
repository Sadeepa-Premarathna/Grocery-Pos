import React, { useEffect, useState } from 'react'
import { message, Select, Switch } from 'antd'
import { PlugZap, WifiOff } from 'lucide-react'
import type { AIConfigInfo } from '../../../electron/preload'

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 11,
  fontWeight: 700,
  color: '#64748b',
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
  marginBottom: 6
}

const buttonStyle = (disabled: boolean): React.CSSProperties => ({
  height: 40,
  padding: '0 18px',
  borderRadius: 10,
  background: '#ffffff',
  color: '#0f172a',
  border: '1.5px solid #cbd5e1',
  fontSize: 12.5,
  fontWeight: 700,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 8,
  cursor: disabled ? 'not-allowed' : 'pointer',
  opacity: disabled ? 0.6 : 1
})

/** Inner content of the "Nexi AI Assistant" settings card. The AI key is built into the app. */
export const AISettingsPanel: React.FC = () => {
  const [config, setConfig] = useState<AIConfigInfo | null>(null)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)

  useEffect(() => {
    window.electronAPI?.aiGetConfig?.().then(setConfig).catch(() => setConfig(null))
  }, [])

  if (!window.electronAPI?.aiGetConfig) {
    return <div style={{ fontSize: 12.5, color: '#64748b' }}>Nexi AI is available in the desktop app only.</div>
  }
  if (!config) return <div style={{ fontSize: 12.5, color: '#64748b' }}>Loading…</div>

  const save = async (input: Parameters<typeof window.electronAPI.aiSaveConfig>[0], okText: string) => {
    setSaving(true)
    try {
      setConfig(await window.electronAPI.aiSaveConfig(input))
      setTestResult(null)
      message.success(okText)
    } catch (e: any) {
      message.error(e?.message || 'Could not save AI settings')
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    setTesting(true)
    try {
      setTestResult(await window.electronAPI.aiTestConnection())
    } finally {
      setTesting(false)
    }
  }

  const statusOk = config.hasApiKey && config.enabled

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{
        padding: '10px 14px',
        background: statusOk ? '#f0fdf4' : '#fffbeb',
        borderRadius: 10,
        border: `1px solid ${statusOk ? '#bbf7d0' : '#fef3c7'}`,
        fontSize: 12.5,
        fontWeight: 700,
        color: statusOk ? '#15803d' : '#b45309',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8
      }}>
        <span>
          {!config.hasApiKey
            ? 'Chat not available in this build (Reports & Insights still work)'
            : !config.enabled
            ? 'Turned off'
            : 'Ready · Google Gemini (built in)'}
        </span>
        <Switch
          size="small"
          checked={config.enabled}
          disabled={saving}
          onChange={(v) => save({ enabled: v }, v ? 'Nexi AI turned on' : 'Nexi AI turned off')}
        />
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }}>
          <label style={labelStyle}>Model</label>
          <Select
            style={{ width: '100%' }}
            value={config.geminiModel}
            disabled={saving}
            options={config.geminiModels.map((m) => ({ value: m.id, label: m.label }))}
            onChange={(v) => save({ geminiModel: v }, 'Model updated')}
          />
        </div>
        <button type="button" disabled={testing || !config.hasApiKey} onClick={handleTest} style={buttonStyle(testing || !config.hasApiKey)}>
          <PlugZap size={15} /> {testing ? 'Testing…' : 'Test'}
        </button>
      </div>

      {testResult && (
        <div style={{
          padding: '8px 12px',
          borderRadius: 10,
          fontSize: 12,
          fontWeight: 600,
          background: testResult.ok ? '#f0fdf4' : '#fef2f2',
          color: testResult.ok ? '#15803d' : '#b91c1c',
          border: `1px solid ${testResult.ok ? '#bbf7d0' : '#fecaca'}`
        }}>
          {testResult.message}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 11, color: '#94a3b8', lineHeight: 1.5 }}>
        <WifiOff size={12} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>
          Chat needs internet. Reports and Insights (inside Nexi) work offline. Customer phone numbers are never sent to the AI.
        </span>
      </div>
    </div>
  )
}

export default AISettingsPanel
