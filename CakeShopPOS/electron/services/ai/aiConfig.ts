import { app, safeStorage } from 'electron'
import fs from 'fs'
import path from 'path'

/**
 * AI Assistant configuration.
 *
 * Stored in a local JSON file inside userData (never in the synced SQLite DB),
 * so API keys never leave this machine. Keys are encrypted with Electron
 * safeStorage (Windows DPAPI / macOS Keychain).
 *
 * Two providers are supported: Google Gemini (has a free tier) and Anthropic
 * Claude (paid). Each keeps its own key and model.
 */

export type AIProvider = 'gemini' | 'claude'

export const CLAUDE_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (most accurate)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (faster, lower cost)' }
] as const

/** "-latest" aliases always point at Google's current model of that size. */
export const GEMINI_MODELS = [
  { id: 'gemini-flash-latest', label: 'Gemini Flash (free tier, recommended)' },
  { id: 'gemini-flash-lite-latest', label: 'Gemini Flash-Lite (free tier, fastest, higher limits)' }
] as const

/** Used automatically when the chosen Gemini model is busy or out of free quota. */
export const GEMINI_FALLBACK_MODEL = 'gemini-flash-lite-latest'

export type ClaudeModelId = (typeof CLAUDE_MODELS)[number]['id']
export type GeminiModelId = (typeof GEMINI_MODELS)[number]['id']
export type AIEffort = 'low' | 'medium' | 'high'

interface StoredAIConfig {
  enabled: boolean
  provider: AIProvider
  model: ClaudeModelId
  geminiModel: GeminiModelId
  effort: AIEffort
  apiKeyEnc?: string
  geminiKeyEnc?: string
}

export interface ProviderKeyInfo {
  hasKey: boolean
  keySource: 'settings' | 'env' | 'none'
  keyHint: string
}

export interface PublicAIConfig {
  enabled: boolean
  provider: AIProvider
  model: ClaudeModelId
  geminiModel: GeminiModelId
  effort: AIEffort
  /** True when the ACTIVE provider has a key. */
  hasApiKey: boolean
  keySource: 'settings' | 'env' | 'none'
  keyHint: string
  claude: ProviderKeyInfo
  gemini: ProviderKeyInfo
  models: { id: string; label: string }[]
  geminiModels: { id: string; label: string }[]
}

export interface SaveAIConfigInput {
  enabled?: boolean
  provider?: string
  model?: string
  geminiModel?: string
  effort?: string
  /** Claude key. string = set new key, null = remove saved key, undefined = keep */
  apiKey?: string | null
  /** Gemini key, same rules. */
  geminiKey?: string | null
}

const DEFAULT_CONFIG: StoredAIConfig = {
  enabled: true,
  provider: 'gemini',
  model: 'claude-opus-5-5',
  geminiModel: 'gemini-flash-latest',
  effort: 'medium'
}

const configPath = () => path.join(app.getPath('userData'), 'ai-config.json')

function readStored(): StoredAIConfig {
  try {
    const raw = fs.readFileSync(configPath(), 'utf8')
    const parsed = JSON.parse(raw)
    const apiKeyEnc = typeof parsed.apiKeyEnc === 'string' ? parsed.apiKeyEnc : undefined
    const geminiKeyEnc = typeof parsed.geminiKeyEnc === 'string' ? parsed.geminiKeyEnc : undefined
    // Older configs had no provider: keep Claude for anyone who already saved a Claude key.
    const provider: AIProvider = parsed.provider === 'claude' || parsed.provider === 'gemini' ? parsed.provider : apiKeyEnc && !geminiKeyEnc ? 'claude' : DEFAULT_CONFIG.provider
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_CONFIG.enabled,
      provider,
      model: CLAUDE_MODELS.some((m) => m.id === parsed.model) ? parsed.model : DEFAULT_CONFIG.model,
      geminiModel: GEMINI_MODELS.some((m) => m.id === parsed.geminiModel) ? parsed.geminiModel : DEFAULT_CONFIG.geminiModel,
      effort: ['low', 'medium', 'high'].includes(parsed.effort) ? parsed.effort : DEFAULT_CONFIG.effort,
      apiKeyEnc,
      geminiKeyEnc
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

function encryptKey(key: string): string {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Secure storage is not available on this computer; the API key cannot be saved safely.')
  }
  return safeStorage.encryptString(key.trim()).toString('base64')
}

function keyInfo(saved: string | undefined, env: string | undefined): ProviderKeyInfo {
  const key = saved || env
  return { hasKey: !!key, keySource: saved ? 'settings' : env ? 'env' : 'none', keyHint: key ? `••••${key.slice(-4)}` : '' }
}

export const aiConfig = {
  getProvider(): AIProvider {
    return readStored().provider
  },

  /** Claude key from Settings, else ANTHROPIC_API_KEY from the environment. */
  getApiKey(): string | undefined {
    return decryptKey(readStored().apiKeyEnc) || process.env.ANTHROPIC_API_KEY || undefined
  },

  /** Gemini key from Settings, else GEMINI_API_KEY from the environment. */
  getGeminiKey(): string | undefined {
    return decryptKey(readStored().geminiKeyEnc) || process.env.GEMINI_API_KEY || undefined
  },

  getModel(): ClaudeModelId {
    return readStored().model
  },

  getGeminiModel(): GeminiModelId {
    return readStored().geminiModel
  },

  getEffort(): AIEffort {
    return readStored().effort
  },

  isEnabled(): boolean {
    return readStored().enabled
  },

  getPublic(): PublicAIConfig {
    const stored = readStored()
    const claude = keyInfo(decryptKey(stored.apiKeyEnc), process.env.ANTHROPIC_API_KEY)
    const gemini = keyInfo(decryptKey(stored.geminiKeyEnc), process.env.GEMINI_API_KEY)
    const active = stored.provider === 'claude' ? claude : gemini
    return {
      enabled: stored.enabled,
      provider: stored.provider,
      model: stored.model,
      geminiModel: stored.geminiModel,
      effort: stored.effort,
      hasApiKey: active.hasKey,
      keySource: active.keySource,
      keyHint: active.keyHint,
      claude,
      gemini,
      models: CLAUDE_MODELS.map((m) => ({ id: m.id, label: m.label })),
      geminiModels: GEMINI_MODELS.map((m) => ({ id: m.id, label: m.label }))
    }
  },

  save(input: SaveAIConfigInput): PublicAIConfig {
    const stored = readStored()

    if (typeof input.enabled === 'boolean') stored.enabled = input.enabled
    if (input.provider !== undefined) {
      if (input.provider !== 'claude' && input.provider !== 'gemini') throw new Error(`Unknown provider: ${input.provider}`)
      stored.provider = input.provider
    }
    if (input.model !== undefined) {
      if (!CLAUDE_MODELS.some((m) => m.id === input.model)) throw new Error(`Unknown model: ${input.model}`)
      stored.model = input.model as ClaudeModelId
    }
    if (input.geminiModel !== undefined) {
      if (!GEMINI_MODELS.some((m) => m.id === input.geminiModel)) throw new Error(`Unknown Gemini model: ${input.geminiModel}`)
      stored.geminiModel = input.geminiModel as GeminiModelId
    }
    if (input.effort !== undefined) {
      if (!['low', 'medium', 'high'].includes(input.effort)) throw new Error(`Unknown effort: ${input.effort}`)
      stored.effort = input.effort as AIEffort
    }

    if (input.apiKey === null) delete stored.apiKeyEnc
    else if (typeof input.apiKey === 'string' && input.apiKey.trim()) stored.apiKeyEnc = encryptKey(input.apiKey)

    if (input.geminiKey === null) delete stored.geminiKeyEnc
    else if (typeof input.geminiKey === 'string' && input.geminiKey.trim()) stored.geminiKeyEnc = encryptKey(input.geminiKey)

    writeStored(stored)
    return this.getPublic()
  }
}
