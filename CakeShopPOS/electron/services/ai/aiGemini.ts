import type { AITool } from './aiToolHelpers'

/**
 * Google Gemini provider (REST, generateContent) for Nexi.
 *
 * Same tools, review cards and reports as the Claude provider; only the wire
 * format differs. The model's turns (including thoughtSignature parts) are
 * appended to the history unchanged, as Gemini requires for function calling.
 */

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'
const REQUEST_TIMEOUT_MS = 120_000
/** The preferred model gets less time when a fallback exists, so a hung request does not block the user. */
const PRIMARY_TIMEOUT_MS = 45_000
/** After the preferred model is busy / over quota / slow, go straight to the fallback for a while. */
const BUSY_COOLDOWN_MS = 5 * 60_000
const busyUntil = new Map<string, number>()
const MAX_OUTPUT_TOKENS = 8192

export interface GeminiContent {
  role: 'user' | 'model'
  parts: any[]
}

export class GeminiError extends Error {
  constructor(public code: string, message: string, public status?: number) {
    super(message)
  }
}

// ---------------------------------------------------------------------------
// Tool schemas: JSON Schema (our tools) -> Gemini OpenAPI subset
// ---------------------------------------------------------------------------

function toGeminiSchema(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema
  const out: any = {}
  let type = schema.type
  if (Array.isArray(type)) {
    if (type.includes('null')) out.nullable = true
    type = type.find((t: string) => t !== 'null')
  }
  if (type) out.type = String(type).toUpperCase()
  if (schema.description) out.description = schema.description
  if (Array.isArray(schema.enum)) {
    const values = schema.enum.filter((v: unknown) => v !== null).map(String)
    if (values.length) out.enum = values
    if (schema.enum.includes(null)) out.nullable = true
  }
  if (schema.items) out.items = toGeminiSchema(schema.items)
  if (schema.properties) {
    out.properties = {}
    const required: string[] = []
    for (const [k, v] of Object.entries<any>(schema.properties)) {
      out.properties[k] = toGeminiSchema(v)
      const nullableProp = (Array.isArray(v?.type) && v.type.includes('null')) || (Array.isArray(v?.enum) && v.enum.includes(null))
      if (Array.isArray(schema.required) && schema.required.includes(k) && !nullableProp) required.push(k)
    }
    if (required.length) out.required = required
  }
  return out
}

export function toGeminiTools(tools: AITool[]) {
  return [
    {
      functionDeclarations: tools.map((t) => {
        const params = t.input_schema as any
        const hasProps = params?.properties && Object.keys(params.properties).length > 0
        return { name: t.name, description: t.description, ...(hasProps ? { parameters: toGeminiSchema(params) } : {}) }
      })
    }
  ]
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

function errorFor(status: number, body: any): GeminiError {
  const msg: string = body?.error?.message || `HTTP ${status}`
  const st: string = body?.error?.status || ''
  if (status === 400 && /api key|API_KEY/i.test(msg + st + JSON.stringify(body?.error?.details || ''))) {
    return new GeminiError('auth', 'The built-in AI key was rejected (it may have been removed or blocked). Contact the system provider. Reports and Insights tabs still work.', status)
  }
  if (status === 401 || status === 403) return new GeminiError('auth', 'The built-in AI key is not allowed to use this model. Contact the system provider. Reports and Insights tabs still work.', status)
  if (status === 404) return new GeminiError('model', 'The selected Gemini model is not available for this key.', status)
  if (status === 429) {
    const daily = /per\s*day|PerDay|daily/i.test(msg + JSON.stringify(body?.error?.details || ''))
    return new GeminiError(
      'rate_limit',
      daily
        ? "Today's free Gemini limit is used up. It resets daily; until then use the Reports and Insights tabs (they work without AI)."
        : 'Gemini free limit reached for the moment. Wait a minute and try again.',
      status
    )
  }
  if (status >= 500) return new GeminiError('busy', 'Gemini is busy right now. Try again in a minute.', status)
  return new GeminiError('bad_request', `AI request rejected: ${msg}`, status)
}

async function postJson(url: string, apiKey: string, body: unknown, setAbort: (fn?: () => void) => void, isCancelled: () => boolean, timeoutMs = REQUEST_TIMEOUT_MS): Promise<any> {
  const ctrl = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; ctrl.abort() }, timeoutMs)
  setAbort(() => ctrl.abort())
  let res: Response
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, body: JSON.stringify(body), signal: ctrl.signal })
  } catch (err) {
    if (isCancelled()) throw new GeminiError('cancelled', 'Stopped.')
    if (timedOut) throw new GeminiError('timeout', 'Gemini took too long to answer. Try again.')
    throw new GeminiError('offline', 'Cannot reach the AI service. Check the internet connection. (Reports and Insights tabs still work offline.)')
  } finally {
    clearTimeout(timer)
    setAbort(undefined)
  }
  const text = await res.text()
  let json: any = null
  try { json = text ? JSON.parse(text) : null } catch { /* non-JSON error page */ }
  if (!res.ok) throw errorFor(res.status, json)
  return json
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function stripSignatures(contents: GeminiContent[]) {
  for (const c of contents) for (const p of c.parts) if (p && typeof p === 'object' && 'thoughtSignature' in p) delete p.thoughtSignature
}

// ---------------------------------------------------------------------------
// Turn loop
// ---------------------------------------------------------------------------

export interface GeminiTurnOptions {
  apiKey: string
  model: string
  fallbackModel?: string
  systemPrompt: string
  contents: GeminiContent[]
  tools: AITool[]
  maxRounds: number
  isCancelled: () => boolean
  setAbort: (fn?: () => void) => void
  onText: (text: string) => void
  onModelSwitch?: (model: string) => void
  runTool: (call: { id: string; name: string; args: Record<string, unknown> }) => Promise<{ ok: boolean; output?: unknown; error?: string }>
}

export interface GeminiTurnResult {
  stopReason: string
  usage: { input: number; output: number; cacheRead: number }
  model: string
}

export async function geminiTurn(o: GeminiTurnOptions): Promise<GeminiTurnResult> {
  const usage = { input: 0, output: 0, cacheRead: 0 }
  const tools = toGeminiTools(o.tools)
  let model = o.model
  if (o.fallbackModel && model !== o.fallbackModel && (busyUntil.get(model) || 0) > Date.now()) {
    model = o.fallbackModel
    o.onModelSwitch?.(model)
  }
  let malformedRetries = 0

  for (let round = 0; round < o.maxRounds; round++) {
    if (o.isCancelled()) throw new GeminiError('cancelled', 'Stopped.')
    const body = {
      systemInstruction: { parts: [{ text: o.systemPrompt }] },
      contents: o.contents,
      tools,
      toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
      generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS }
    }

    // Busy / over quota: retry once, then move to the fallback model for the rest of this turn.
    let json: any
    let strippedSignatures = false
    for (let attempt = 0; ; attempt++) {
      try {
        const canFallBack = !!o.fallbackModel && model !== o.fallbackModel
        json = await postJson(`${API_BASE}/${model}:generateContent`, o.apiKey, body, o.setAbort, o.isCancelled, canFallBack ? PRIMARY_TIMEOUT_MS : REQUEST_TIMEOUT_MS)
        break
      } catch (err) {
        if (!(err instanceof GeminiError)) throw err
        if (err.code === 'busy' && attempt === 0 && !(o.fallbackModel && model !== o.fallbackModel)) { await sleep(1500); continue }
        if ((err.code === 'busy' || err.code === 'rate_limit' || err.code === 'timeout') && o.fallbackModel && model !== o.fallbackModel) {
          busyUntil.set(model, Date.now() + BUSY_COOLDOWN_MS)
          model = o.fallbackModel
          o.onModelSwitch?.(model)
          continue
        }
        if (err.code === 'bad_request' && /signature/i.test(err.message) && !strippedSignatures) {
          stripSignatures(o.contents)
          strippedSignatures = true
          continue
        }
        throw err
      }
    }

    const um = json?.usageMetadata || {}
    usage.input += Number(um.promptTokenCount) || 0
    usage.output += (Number(um.candidatesTokenCount) || 0) + (Number(um.thoughtsTokenCount) || 0)
    usage.cacheRead += Number(um.cachedContentTokenCount) || 0

    if (json?.promptFeedback?.blockReason) {
      throw new GeminiError('refusal', 'Gemini declined to answer this request.')
    }
    const cand = json?.candidates?.[0]
    const finish: string = cand?.finishReason || 'STOP'
    const parts: any[] = cand?.content?.parts || []

    if (finish === 'MALFORMED_FUNCTION_CALL' || finish === 'UNEXPECTED_TOOL_CALL') {
      if (malformedRetries++ < 2) continue
      throw new GeminiError('bad_tool_call', 'The AI made a broken tool call. Please ask again, maybe in simpler words.')
    }
    if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION'].includes(finish) && parts.length === 0) {
      throw new GeminiError('refusal', 'Gemini declined to answer this request.')
    }

    // Keep the model turn exactly as returned (thought signatures included).
    if (parts.length) o.contents.push({ role: 'model', parts })

    const text = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('')
    if (text) o.onText(text)

    const calls = parts.filter((p) => p.functionCall).map((p) => p.functionCall)
    if (calls.length === 0) {
      if (!text) o.onText(round === 0 ? 'මට උත්තරයක් හදාගන්න බැරි වුණා. කරුණාකර ආයෙ අහන්න.' : '')
      if (finish === 'MAX_TOKENS') o.onText('\n\n_(Answer cut short.)_')
      return { stopReason: finish === 'MAX_TOKENS' ? 'max_tokens' : 'end_turn', usage, model }
    }

    const responses: any[] = []
    for (let i = 0; i < calls.length; i++) {
      const c = calls[i]
      const id = c.id || `${c.name}-${round}-${i}`
      const res = await o.runTool({ id, name: c.name, args: (c.args || {}) as Record<string, unknown> })
      const response = res.ok ? { result: JSON.parse(JSON.stringify(res.output ?? null)) } : { error: res.error || 'Tool failed' }
      responses.push({ functionResponse: { ...(c.id ? { id: c.id } : {}), name: c.name, response } })
    }
    o.contents.push({ role: 'user', parts: responses })
  }

  throw new GeminiError('too_many_steps', 'The AI needed too many steps for this request. Try asking in smaller parts.')
}

/** Check the key and model without generating anything. */
export async function geminiTest(apiKey: string, model: string): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(`${API_BASE}/${model}`, { headers: { 'x-goog-api-key': apiKey }, signal: AbortSignal.timeout(20_000) })
    const json: any = await res.json().catch(() => null)
    if (!res.ok) return { ok: false, message: errorFor(res.status, json).message }
    return { ok: true, message: `Connected. Model ready: ${json?.displayName || model}` }
  } catch {
    return { ok: false, message: 'Cannot reach Google. Check the internet connection.' }
  }
}
