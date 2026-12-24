import type Anthropic from '@anthropic-ai/sdk'

/** Shared types and input helpers for AI tools. */

export type AIUserRole = 'owner' | 'admin' | 'manager' | 'cashier'

export const MANAGERS: AIUserRole[] = ['owner', 'admin', 'manager']

export interface AIToolContext {
  shopId?: string
  userId?: string
  userName?: string
  shopName?: string
  role: AIUserRole
  /** Set during a chat turn; write tools need it to attach proposals to the session. */
  sessionId?: string
  /** Sends a proposal card (or an update to one) to the chat UI. */
  emitAction?: (preview: import('./aiActions').AIActionPreview) => void
  /** Sends a finished report card (download buttons) to the chat UI. */
  emitReport?: (card: import('./aiReports').AIReportCard) => void
}

export interface AITool {
  name: string
  description: string
  input_schema: Anthropic.Beta.BetaTool['input_schema']
  access: 'read' | 'write'
  /** Roles allowed to use this tool. Omit = everyone. */
  roles?: AIUserRole[]
  run: (input: Record<string, unknown>, ctx: AIToolContext) => Promise<unknown>
}

export class ToolInputError extends Error {}

export function optString(input: Record<string, unknown>, key: string): string | undefined {
  const v = input[key]
  if (v === null || v === undefined) return undefined
  if (typeof v !== 'string') throw new ToolInputError(`${key} must be a string`)
  const t = v.trim()
  return t ? t : undefined
}

export function optInt(input: Record<string, unknown>, key: string, min: number, max: number, fallback: number): number {
  const v = input[key]
  if (v === null || v === undefined) return fallback
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new ToolInputError(`${key} must be a number`)
  return Math.min(max, Math.max(min, Math.round(v)))
}

export function optEnum<T extends string>(input: Record<string, unknown>, key: string, values: readonly T[], fallback: T): T {
  const v = input[key]
  if (v === null || v === undefined) return fallback
  if (typeof v !== 'string' || !values.includes(v as T)) throw new ToolInputError(`${key} must be one of: ${values.join(', ')}`)
  return v as T
}

/** YYYY-MM-DD, validated as a real calendar date. */
export function optDate(input: Record<string, unknown>, key: string): string | undefined {
  const v = optString(input, key)
  if (!v) return undefined
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new ToolInputError(`${key} must be a date in YYYY-MM-DD format`)
  const d = new Date(`${v}T00:00:00Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw new ToolInputError(`${key} is not a real date: ${v}`)
  return v
}

export const round2 = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100

export function normalize(s: string) {
  return s.toLowerCase().replace(/\s+/g, ' ').trim()
}

/** Nullable schema field (strict tool schemas require every property in `required`). */
export const nullable = (type: 'string' | 'integer' | 'number' | 'boolean', description: string) => ({
  type: [type, 'null'],
  description
})

export const dateField = (description: string) => nullable('string', `${description} Format YYYY-MM-DD.`)
