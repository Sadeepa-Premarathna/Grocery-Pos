import { app, safeStorage } from 'electron'
import fs from 'fs'
import path from 'path'

/**
 * AI Assistant configuration.
 *
 * Stored in a local JSON file inside userData (never in the synced SQLite DB),
 * so the API key never leaves this machine. The key is encrypted with
 * Electron safeStorage (Windows DPAPI / macOS Keychain).
 */

export const AI_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (most accurate)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (faster, lower cost)' }
] as const

export type AIModelId = (typeof AI_MODELS)[number]['id']
export type AIEffort = 'low' | 'medium' | 'high'

interface StoredAIConfig {
  enabled: boolean
  model: AIModelId
  effort: AIEffort
  apiKeyEnc?: string
}

export interface PublicAIConfig {
  enabled: boolean
  model: AIModelId
  effort: AIEffort
  hasApiKey: boolean
  keySource: 'settings' | 'env' | 'none'
  keyHint: string
  models: { id: string; label: string }[]
}

export interface SaveAIConfigInput {
  enabled?: boolean
  model?: string
  effort?: string
  /** string = set new key, null = remove saved key, undefined = keep */
  apiKey?: string | null
}

const DEFAULT_CONFIG: StoredAIConfig = {
  enabled: true,
  model: 'claude-opus-5-5',
  effort: 'medium'
}

const configPath = () => path.join(app.getPath('userData'), 'ai-config.json')

function readStored(): StoredAIConfig {
  try {
    const raw = fs.readFileSync(configPath(), 'utf8')
    const parsed = JSON.parse(raw)
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_CONFIG.enabled,
      model: AI_MODELS.some((m) => m.id === parsed.model) ? parsed.model : DEFAULT_CONFIG.model,
      effort: ['low', 'medium', 'high'].includes(parsed.effort) ? parsed.effort : DEFAULT_CONFIG.effort,
      apiKeyEnc: typeof parsed.apiKeyEnc === 'string' ? parsed.apiKeyEnc : undefined
    }
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

function writeStored(cfg: StoredAIConfig) {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true })
  fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2), 'utf8')
}

function decryptKey(enc?: string): string | undefined {
  if (!enc) return undefined
  try {
    return safeStorage.decryptString(Buffer.from(enc, 'base64'))
  } catch (e) {
    console.error('[AI Config] Could not decrypt saved API key:', e)
    return undefined
  }
}

export const aiConfig = {
  /** API key from Settings, else ANTHROPIC_API_KEY from the environment. */
  getApiKey(): string | undefined {
    return decryptKey(readStored().apiKeyEnc) || process.env.ANTHROPIC_API_KEY || undefined
  },

  getModel(): AIModelId {
    return readStored().model
  },

  getEffort(): AIEffort {
    return readStored().effort
  },

  isEnabled(): boolean {
    return readStored().enabled
  },

  getPublic(): PublicAIConfig {
    const stored = readStored()
    const savedKey = decryptKey(stored.apiKeyEnc)
    const envKey = process.env.ANTHROPIC_API_KEY
    const key = savedKey || envKey
    return {
      enabled: stored.enabled,
      model: stored.model,
      effort: stored.effort,
      hasApiKey: !!key,
      keySource: savedKey ? 'settings' : envKey ? 'env' : 'none',
      keyHint: key ? `••••${key.slice(-4)}` : '',
      models: AI_MODELS.map((m) => ({ id: m.id, label: m.label }))
    }
  },

  save(input: SaveAIConfigInput): PublicAIConfig {
    const stored = readStored()

    if (typeof input.enabled === 'boolean') stored.enabled = input.enabled
    if (input.model !== undefined) {
      if (!AI_MODELS.some((m) => m.id === input.model)) throw new Error(`Unknown model: ${input.model}`)
      stored.model = input.model as AIModelId
    }
    if (input.effort !== undefined) {
      if (!['low', 'medium', 'high'].includes(input.effort)) throw new Error(`Unknown effort: ${input.effort}`)
      stored.effort = input.effort as AIEffort
    }

    if (input.apiKey === null) {
      delete stored.apiKeyEnc
    } else if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('Secure storage is not available on this computer; the API key cannot be saved safely.')
      }
      stored.apiKeyEnc = safeStorage.encryptString(input.apiKey.trim()).toString('base64')
    }

    writeStored(stored)
    return this.getPublic()
  }
}
