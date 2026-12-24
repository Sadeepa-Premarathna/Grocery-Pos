import { app } from 'electron'
import fs from 'fs'
import path from 'path'

/**
 * Nexi AI configuration.
 *
 * Chat runs on Google Gemini with a key built into the app at build time
 * (MAIN_VITE_GEMINI_API_KEY in .env, main process only; never sent to the
 * renderer). Users do not enter keys. Only on/off and the model are stored,
 * in userData/ai-config.json.
 */

export type AIProvider = 'gemini' | 'claude'

/**
 * Free-tier models, best Sinhala first. Tested Dec 2026: the 3.x Flash models write natural
 * spoken Sinhala; Flash-Lite is fastest but slangy. Google maps these ids to its newest build.
 */
export const GEMINI_MODELS = [
  { id: 'gemini-3.7-flash', label: 'Gemini Flash (recommended, best Sinhala)' },
  { id: 'gemini-3.5-flash', label: 'Gemini Flash (older)' },
  { id: 'gemini-flash-lite-latest', label: 'Gemini Flash-Lite (fastest, more casual language)' }
] as const

/** Tried in this order when the chosen model is busy, slow or out of free quota. Flash-Lite stays last. */
export const GEMINI_FALLBACK_CHAIN = ['gemini-3.7-flash', 'gemini-3.5-flash', 'gemini-flash-lite-latest']

export type GeminiModelId = (typeof GEMINI_MODELS)[number]['id']
export type AIEffort = 'low' | 'medium' | 'high'

interface StoredAIConfig {
  enabled: boolean
  geminiModel: GeminiModelId
}

export interface PublicAIConfig {
  enabled: boolean
  provider: 'gemini'
  geminiModel: GeminiModelId
  /** True when this build contains an AI key. */
  hasApiKey: boolean
  geminiModels: { id: string; label: string }[]
}

export interface SaveAIConfigInput {
  enabled?: boolean
  geminiModel?: string
}

const DEFAULT_CONFIG: StoredAIConfig = { enabled: true, geminiModel: 'gemini-3.7-flash' }

/** Key baked in by electron-vite from .env. Tests and dev can also use GEMINI_API_KEY. */
function builtInKey(): string | undefined {
  let baked: string | undefined
  try {
    baked = import.meta.env?.MAIN_VITE_GEMINI_API_KEY
  } catch {
    baked = undefined
  }
  return (baked && baked.trim()) || process.env.GEMINI_API_KEY || undefined
}

const configPath = () => path.join(app.getPath('userData'), 'ai-config.json')

function readStored(): StoredAIConfig {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath(), 'utf8'))
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_CONFIG.enabled,
      geminiModel: GEMINI_MODELS.some((m) => m.id === parsed.geminiModel) ? parsed.geminiModel : DEFAULT_CONFIG.geminiModel
    }
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

function writeStored(cfg: StoredAIConfig) {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true })
  // Writing only these fields also drops any API keys saved by older versions.
  fs.writeFileSync(configPath(), JSON.stringify({ enabled: cfg.enabled, geminiModel: cfg.geminiModel }, null, 2), 'utf8')
}

export const aiConfig = {
  getProvider(): AIProvider {
    return 'gemini'
  },

  getGeminiKey(): string | undefined {
    return builtInKey()
  },

  /** Claude is not used in this build (no key). Kept so the Claude code path compiles. */
  getApiKey(): string | undefined {
    return undefined
  },

  getModel(): 'claude-opus-5-5' {
    return 'claude-opus-5-5'
  },

  getEffort(): AIEffort {
    return 'medium'
  },

  getGeminiModel(): GeminiModelId {
    return readStored().geminiModel
  },

  isEnabled(): boolean {
    return readStored().enabled
  },

  getPublic(): PublicAIConfig {
    const stored = readStored()
    return {
      enabled: stored.enabled,
      provider: 'gemini',
      geminiModel: stored.geminiModel,
      hasApiKey: !!builtInKey(),
      geminiModels: GEMINI_MODELS.map((m) => ({ id: m.id, label: m.label }))
    }
  },

  save(input: SaveAIConfigInput): PublicAIConfig {
    const stored = readStored()
    if (typeof input.enabled === 'boolean') stored.enabled = input.enabled
    if (input.geminiModel !== undefined) {
      if (!GEMINI_MODELS.some((m) => m.id === input.geminiModel)) throw new Error(`Unknown model: ${input.geminiModel}`)
      stored.geminiModel = input.geminiModel as GeminiModelId
    }
    writeStored(stored)
    return this.getPublic()
  }
}
