import React, { useEffect, useState } from 'react'
import { message, Select, Switch } from 'antd'
import { KeyRound, PlugZap, Save, Trash2 } from 'lucide-react'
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

const inputStyle: React.CSSProperties = {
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
}

const buttonStyle = (primary: boolean, disabled: boolean): React.CSSProperties => ({
  flex: 1,
  height: 40,
  borderRadius: 10,
  background: primary ? 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)' : '#ffffff',
  color: primary ? '#ffffff' : '#0f172a',
  border: primary ? 'none' : '1.5px solid #cbd5e1',
  fontSize: 12.5,
  fontWeight: 700,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 8,
  cursor: disabled ? 'not-allowed' : 'pointer',
  opacity: disabled ? 0.6 : 1
})

/** Inner content of the "AI Assistant" settings card. */
export const AISettingsPanel: React.FC = () => {
  const [config, setConfig] = useState<AIConfigInfo | null>(null)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)

  useEffect(() => {
    window.electronAPI?.aiGetConfig?.().then(setConfig).catch(() => setConfig(null))
  }, [])

  if (!window.electronAPI?.aiGetConfig) {
    return <div style={{ fontSize: 12.5, color: '#64748b' }}>AI Assistant is available in the desktop app only.</div>
  }
  if (!config) return <div style={{ fontSize: 12.5, color: '#64748b' }}>Loading…</div>

  const save = async (input: Parameters<typeof window.electronAPI.aiSaveConfig>[0], okText: string) => {
    setSaving(true)
    try {
      const next = await window.electronAPI.aiSaveConfig(input)
      setConfig(next)
      setTestResult(null)
      message.success(okText)
      return true
    } catch (e: any) {
      message.error(e?.message || 'Could not save AI settings')
      return false
    } finally {
      setSaving(false)
    }
  }

  const isGemini = config.provider === 'gemini'
  const keyInfo = isGemini ? config.gemini : config.claude

  const handleSaveKey = async () => {
    const key = apiKeyInput.trim()
    if (!key) {
      message.warning(`Paste a ${isGemini ? 'Gemini' : 'Claude'} API key first`)
      return
    }
    if (await save(isGemini ? { geminiKey: key } : { apiKey: key }, 'API key saved securely')) setApiKeyInput('')
  }

  const handleTest = async () => {
    setTesting(true)
    try {
      setTestResult(await window.electronAPI.aiTestConnection())
    } finally {
      setTesting(false)
    }
  }

  const statusOk = keyInfo.hasKey && config.enabled
  const providerCard = (id: 'gemini' | 'claude', title: string, sub: string) => {
    const active = config.provider === id
    return (
      <button
        type="button"
        disabled={saving}
        onClick={() => !active && save({ provider: id }, `${title} selected`)}
        style={{
          flex: 1, textAlign: 'left', padding: '10px 12px', borderRadius: 10, cursor: active ? 'default' : 'pointer',
          border: active ? '2px solid #6d28d9' : '1.5px solid #cbd5e1', background: active ? '#faf5ff' : '#fff'
        }}
      >
        <div style={{ fontSize: 13, fontWeight: 800, color: '#0f172a' }}>{title}</div>
        <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>{sub}</div>
        <div style={{ fontSize: 10.5, fontWeight: 700, marginTop: 4, color: (id === 'gemini' ? config.gemini : config.claude).hasKey ? '#15803d' : '#94a3b8' }}>
          {(id === 'gemini' ? config.gemini : config.claude).hasKey ? 'Key saved' : 'No key'}
        </div>
      </button>
    )
  }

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
          {!keyInfo.hasKey
            ? `Chat not set up: add a ${isGemini ? 'Gemini' : 'Claude'} API key (Reports & Insights work without one)`
            : !config.enabled
            ? 'Turned off'
            : `Ready · ${isGemini ? 'Gemini' : 'Claude'} · key ${keyInfo.keyHint}${keyInfo.keySource === 'env' ? ' (from environment)' : ''}`}
        </span>
        <Switch
          size="small"
          checked={config.enabled}
          disabled={saving}
          onChange={(v) => save({ enabled: v }, v ? 'AI Assistant turned on' : 'AI Assistant turned off')}
        />
      </div>

      <div>
        <label style={labelStyle}>AI provider for chat</label>
        <div style={{ display: 'flex', gap: 8 }}>
          {providerCard('gemini', 'Google Gemini', 'Free tier with daily limits')}
          {providerCard('claude', 'Anthropic Claude', 'Paid per use, most accurate')}
        </div>
      </div>

      <div>
        <label style={labelStyle}>{isGemini ? 'Gemini' : 'Claude'} API Key</label>
        <input
          type="password"
          value={apiKeyInput}
          onChange={(e) => setApiKeyInput(e.target.value)}
          placeholder={keyInfo.hasKey ? `Saved (${keyInfo.keyHint}). Paste a new key to replace` : isGemini ? 'Paste Gemini API key' : 'sk-ant-...'}
          style={inputStyle}
          autoComplete="off"
        />
        <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 5 }}>
          {isGemini
            ? 'Get a free key at aistudio.google.com. On the free tier Google may review what is sent; customer phone numbers are hidden from it.'
            : 'Get a key at console.anthropic.com.'}{' '}
          The key is encrypted and stored only on this computer.
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10 }}>
        <div style={{ flex: 1 }}>
          <label style={labelStyle}>Model</label>
          {isGemini ? (
            <Select
              style={{ width: '100%' }}
              value={config.geminiModel}
              disabled={saving}
              options={config.geminiModels.map((m) => ({ value: m.id, label: m.label }))}
              onChange={(v) => save({ geminiModel: v }, 'Model updated')}
            />
          ) : (
            <Select
              style={{ width: '100%' }}
              value={config.model}
              disabled={saving}
              options={config.models.map((m) => ({ value: m.id, label: m.label }))}
              onChange={(v) => save({ model: v }, 'Model updated')}
            />
          )}
        </div>
        {!isGemini && (
          <div style={{ width: 130 }}>
            <label style={labelStyle}>Effort</label>
            <Select
              style={{ width: '100%' }}
              value={config.effort}
              disabled={saving}
              options={[
                { value: 'low', label: 'Low (fast)' },
                { value: 'medium', label: 'Medium' },
                { value: 'high', label: 'High (thorough)' }
              ]}
              onChange={(v) => save({ effort: v }, 'Effort updated')}
            />
          </div>
        )}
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

      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" disabled={saving} onClick={handleSaveKey} style={buttonStyle(true, saving)}>
          <Save size={15} /> Save Key
        </button>
        <button type="button" disabled={testing || !keyInfo.hasKey} onClick={handleTest} style={buttonStyle(false, testing || !keyInfo.hasKey)}>
          <PlugZap size={15} /> {testing ? 'Testing…' : 'Test'}
        </button>
        {keyInfo.keySource === 'settings' && (
          <button
            type="button"
            disabled={saving}
            onClick={() => save(isGemini ? { geminiKey: null } : { apiKey: null }, 'API key removed')}
            style={{ ...buttonStyle(false, saving), flex: 'none', width: 44 }}
            title="Remove saved key"
          >
            <Trash2 size={15} />
          </button>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#94a3b8' }}>
        <KeyRound size={12} /> Chat needs internet. Reports and Insights (inside Nexi) work offline without any key.
      </div>
    </div>
  )
}

export default AISettingsPanel
