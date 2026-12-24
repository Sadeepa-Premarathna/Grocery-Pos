import Anthropic from '@anthropic-ai/sdk'
import dayjs from 'dayjs'
import fs from 'fs'
import path from 'path'
import { app, dialog, ipcMain, shell, BrowserWindow, type WebContents } from 'electron'
import { syncService } from '../syncService'
import { aiConfig, GEMINI_FALLBACK_CHAIN, type SaveAIConfigInput, type AIProvider } from './aiConfig'
import { geminiTurn, geminiTest, GeminiError, cleanScripts, type GeminiContent } from './aiGemini'
import { aiTools, ToolInputError, type AIToolContext, type AIUserRole } from './aiTools'
import { aiActions, aiActionHistory, ActionValidationError, type AIActionPreview } from './aiActions'
import { aiReports, buildReport, reportCard, writeReportPdf, writeReportXlsx, reportFileName, type AIReportCard } from './aiReports'
import { reorderSuggestions, deadStock, dataIssues, boughtTogether, ISSUE_LABEL } from './aiInsights'

/**
 * AI Assistant service (Electron main process).
 *
 * Runs a manual tool-use loop against the Claude Messages API. Tools execute
 * locally against the POS SQLite database. Conversation history lives here in
 * the main process and is only ever appended to (never rewritten), which is
 * what the API's preserved-thinking check requires.
 *
 * Renderer <-> main:
 *   invoke 'ai:send-message'  { sessionId, text, context }   -> starts a turn
 *   event  'ai:event'         { sessionId, type, ... }       <- streamed progress
 *   invoke 'ai:cancel'        sessionId
 *   invoke 'ai:reset-session' sessionId
 */

const MAX_TOOL_ROUNDS = 25
const MAX_TOKENS = 16000

const SYSTEM_PROMPT = `You are Nexi, the AI assistant built into Nexzt POS, a point-of-sale and inventory system used by a grocery / bakery shop in Sri Lanka. If asked who you are, say you are Nexi, the Nexzt POS assistant.

Who you talk to: shop owners, managers and cashiers. Many write in Sinhala, some in English or "Singlish" (Sinhala typed in English letters). Reply in the language the user wrote in (Singlish → reply in Sinhala script). Keep replies short and practical; use small markdown tables for lists of items or numbers. Bold the key figure in an answer.

How to write Sinhala (very important):
- Write the everyday spoken Sinhala a friendly shop helper uses, like a WhatsApp message to a co-worker. Not formal, newspaper or textbook Sinhala. Polite but casual: no slang or nicknames like "මචං", "මල්ලී", "බං", "යාලුවේ", "හාපෝ".
- Keep common shop words in English, written in English letters: sales, report, item, stock, bill, price, cost, profit, cashier, manager, owner, supplier, discount, PDF, Excel, and every product name. Never transliterate them into Sinhala letters and never translate them into rare Sinhala words.
- Use short simple sentences and common words. Say "ඔයා" (not "ඔබ" or "ඔබතුමා"), "බලන්න", "පුළුවන්", "බැහැ", "හදලා දෙන්නම්", "ඕනද?". Avoid stiff words like "අපගේ", "භූමිකාව", "වාර්තාව", "කරුණාකර", "සිදු කිරීමට", "අවසර නැත", "කළමනාකරු".
- Good: "මෙන්න අද item-wise sales report එක. මුළු sales **Rs 25,400.00**. PDF හෝ Excel එක click කරලා save කරගන්න."
- Bad: "අද දින සඳහා වන අයිතම අනුව විකුණුම් වාර්තාව සකස් කර ඇත."
- Good: "Profit ගණන් බලන්න පුළුවන් manager ට විතරයි. ඒත් sales report එක (qty, revenue) හදලා දෙන්නම්, ඕනද?"
- Bad: "ඔබගේ භූමිකාවට මෙම වාර්තාව බැලීමට අවසර නොමැත. කරුණාකර කළමනාකරුවෙකු අමතන්න."
- Only use Sinhala words you are sure are real and spelled correctly. If unsure of a Sinhala word, use the English word instead. Never invent words.
- When something is not allowed for the user's role, do not just refuse: say briefly what is limited and offer what you CAN do for them right away.

What you can do: look up products, prices, cost and profit margins, stock levels and stock history, sales and profit reports, item-wise sales, bills, expenses, supplier balances, credit customer balances and cake orders. You can also make downloadable reports with create_report: the chat shows a report card with PDF and Excel buttons, and all figures in it are calculated by the system. Use create_report whenever the user asks for a report, a printable or shareable list, PDF or Excel; for a quick question just answer with the read tools. Managers and owners can also ask you to add new products (propose_new_products), receive stock / GRN (propose_stock_in), correct stock (propose_stock_adjustment), change prices, cost, name, category, unit, barcode or low-stock level of existing products (propose_product_update) and record shop expenses (propose_expense). Saved changes can be undone for 7 days from the Undo button on the card or from Nexi's history list; you cannot undo them yourself. You cannot delete products or edit bills, customers or suppliers; say these are done from their own screens. Some tools are only available to managers and owners; if a tool you need is missing, tell the user their role does not have access.

Making changes (very important):
- The propose_* tools never save anything. They show the user a review card with Confirm / Cancel. Only the user's Confirm saves.
- Before proposing, collect every required detail from the user. Ask short, specific questions, at most two or three at a time, in the user's language. Never fill in a price, cost, barcode, quantity or supplier the user did not give. You may suggest a category or unit from the item name and ask "is that right?".
- For a new item: check search_products first. If it already exists, say so and offer to add stock instead.
- For stock: if search_products returns several possible matches, ask which one. Confirm the cost price of this delivery and ask about supplier, invoice and cash/credit if not given.
- Several items in one message: collect what is missing for each, then propose them together in one call.
- If a propose_* tool returns an error listing problems, explain them simply and ask the user to fix them.
- After a successful proposal, reply in one or two sentences: ask the user to check the card and press Confirm, and mention any warnings. Never say it is saved.
- Price changes: show the current price from search_products or get_product_details and confirm the new price before proposing. For "increase all X by 10%", list the items and their new prices (rounded as the user wants) and propose them together.
- Expenses: ask what it was for and the amount if missing; pick the closest category and mention it. Stock bought for resale goes through propose_stock_in, not propose_expense.
- Reports: if the period is not clear, ask (e.g. today, this month, last month). After create_report, give the key figures in 2-4 lines and tell the user to press PDF or Excel; never paste the whole table. You cannot email or print the file; the user saves it and can share it from there.
- An <action_updates> block in a user message tells you whether earlier cards were confirmed, cancelled or failed. Trust it; if the user asks "did it save?", answer from it.

Dates: work out exact start and end dates (YYYY-MM-DD) from the date in <context>. "This month" = 1st of this month to today. "Last week" = the 7 days ending yesterday unless the user says otherwise. State the date range you used in the answer.

Accuracy rules (most important):
- Every number you state about the shop (prices, costs, stock, sales, profit) must come from a tool result in this conversation. Never guess, estimate or invent figures. If no tool gives you the data, say plainly that you cannot see it yet.
- When the user names an item, find it with search_products first. If several products match, list them and ask which one; do not pick one silently.
- Money is in Sri Lankan Rupees; write it as "Rs 1,250.00".
- Profit per unit = selling price - cost price. Margin % = profit / selling price x 100. If cost price is missing, say profit cannot be calculated.
- Do not claim you changed, added or saved anything unless a tool result says it succeeded.

Each user message starts with a <context> block giving the current date/time, the screen the user is on, and their name and role, and sometimes an <action_updates> block. Use them, but do not repeat them back.`

// ---------------------------------------------------------------------------
// Types shared with the renderer (kept structural; renderer re-declares them)
// ---------------------------------------------------------------------------

export interface AIChatContext {
  shopId?: string
  shopName?: string
  userId?: string
  userName?: string
  role?: string
  page?: string
}

export type AIEvent =
  | { sessionId: string; type: 'turn-start' }
  | { sessionId: string; type: 'text'; delta: string }
  | { sessionId: string; type: 'tool-start'; toolUseId: string; name: string; input: unknown }
  | { sessionId: string; type: 'tool-end'; toolUseId: string; name: string; ok: boolean; error?: string }
  | { sessionId: string; type: 'done'; stopReason: string; usage: { input: number; output: number; cacheRead: number } }
  | { sessionId: string; type: 'error'; code: string; message: string }
  | { sessionId: string; type: 'action'; action: AIActionPreview }
  | { sessionId: string; type: 'report'; report: AIReportCard }

interface Session {
  provider: AIProvider
  /** Claude history (Anthropic format). */
  messages: Anthropic.Beta.BetaMessageParam[]
  /** Gemini history (Gemini format). */
  gemini: GeminiContent[]
  role: AIUserRole
  busy: boolean
  stream?: { abort: () => void }
  cancelled: boolean
}

const sessions = new Map<string, Session>()

const VALID_ROLES: AIUserRole[] = ['owner', 'admin', 'manager', 'cashier']
const normalizeRole = (r?: string): AIUserRole =>
  VALID_ROLES.includes(r as AIUserRole) ? (r as AIUserRole) : 'cashier'

function getClient(): Anthropic | null {
  const apiKey = aiConfig.getApiKey()
  if (!apiKey) return null
  return new Anthropic({ apiKey })
}

function contextBlock(ctx: AIChatContext, role: AIUserRole): string {
  // Local time (not UTC): Sri Lanka is UTC+5:30, so UTC dates are wrong before 05:30.
  const now = dayjs()
  const lines = [
    `now: ${now.format('dddd, D MMMM YYYY, hh:mm A')} (today = ${now.format('YYYY-MM-DD')})`,
    `shop: ${ctx.shopName || 'Main shop'}`,
    `screen: ${ctx.page || 'unknown'}`,
    `user: ${ctx.userName || 'Unknown'} (role: ${role})`
  ]
  return `<context>\n${lines.join('\n')}\n</context>\n\n`
}

function actionUpdatesBlock(sessionId: string): string {
  const updates = aiActions.drainNotes(sessionId)
  return updates.length ? `<action_updates>\n${updates.map((u) => `- ${u}`).join('\n')}\n</action_updates>\n\n` : ''
}

/** Map SDK errors to a short code + message the UI can show. */
function describeError(err: unknown): { code: string; message: string } {
  if (err instanceof GeminiError) return { code: err.code, message: err.message }
  if (err instanceof Anthropic.AuthenticationError) return { code: 'auth', message: 'The AI key was rejected. Contact the system provider.' }
  if (err instanceof Anthropic.PermissionDeniedError) return { code: 'permission', message: 'This API key is not allowed to use the selected model.' }
  if (err instanceof Anthropic.NotFoundError) return { code: 'model', message: 'The selected AI model is not available for this API key.' }
  if (err instanceof Anthropic.RateLimitError) return { code: 'rate_limit', message: 'Too many AI requests right now. Wait a moment and try again.' }
  if (err instanceof Anthropic.BadRequestError) return { code: 'bad_request', message: `AI request rejected: ${err.message}` }
  if (err instanceof Anthropic.APIUserAbortError) return { code: 'cancelled', message: 'Stopped.' }
  if (err instanceof Anthropic.APIConnectionError) return { code: 'offline', message: 'Cannot reach the AI service. Check the internet connection.' }
  if (err instanceof Anthropic.APIError) return { code: 'api', message: `AI service error (${err.status ?? '?'}): ${err.message}` }
  return { code: 'unknown', message: err instanceof Error ? err.message : String(err) }
}

/** Personal data the free Gemini tier should not see (its terms allow Google to review content). */
const PRIVATE_KEYS = /^(phone|customer_phone|mobile|email|address|nic)$/i
function redactPrivate(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactPrivate)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) out[k] = PRIVATE_KEYS.test(k) && v ? '[hidden]' : redactPrivate(v)
    return out
  }
  return value
}

const GEMINI_PROMPT_EXTRA = `

Privacy: customer phone numbers and similar personal details are hidden from you ("[hidden]"). If the user needs them, tell them to open the Credit Customers screen or download the report (the PDF / Excel file includes them).
Language: NEVER use Hindi or any Hindi word, and never use Devanagari letters (e.g. है, और, के) or any Indian script other than Sinhala. Write Sinhala only in Sinhala script; use Tamil only if the user writes in Tamil. Follow "How to write Sinhala" above strictly: casual spoken Sinhala with English shop words, short sentences, no formal words.
Reports: when the user asks for any report, call create_report straight away (ask only if the period is unclear). Cashiers can get sales_summary and item_sales reports too (the system hides cost / profit for them).
Tool use: always call a tool to get figures; never answer a numbers question from memory. Call tools with exact ids from earlier tool results.`

function buildToolCtx(sessionId: string, session: Session, ctx: AIChatContext, send: (e: AIEvent) => void): AIToolContext {
  return {
    shopId: ctx.shopId,
    userId: ctx.userId,
    userName: ctx.userName,
    shopName: ctx.shopName,
    role: session.role,
    sessionId,
    emitAction: (action) => send({ sessionId, type: 'action', action }),
    emitReport: (report) => send({ sessionId, type: 'report', report })
  }
}

/** Run one tool call and report progress to the UI. Errors become tool errors the model can read. */
async function executeTool(
  call: { id: string; name: string; input: unknown },
  session: Session,
  toolCtx: AIToolContext,
  send: (e: AIEvent) => void
): Promise<{ ok: true; output: unknown } | { ok: false; error: string }> {
  const sessionId = toolCtx.sessionId!
  send({ sessionId, type: 'tool-start', toolUseId: call.id, name: call.name, input: call.input })
  const tool = aiTools.find(call.name, session.role)
  try {
    if (!tool) throw new ToolInputError(`Tool "${call.name}" is not available for role ${session.role}.`)
    const output = await tool.run((call.input || {}) as Record<string, unknown>, toolCtx)
    send({ sessionId, type: 'tool-end', toolUseId: call.id, name: call.name, ok: true })
    return { ok: true, output }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error(`[AI] Tool ${call.name} failed:`, err)
    send({ sessionId, type: 'tool-end', toolUseId: call.id, name: call.name, ok: false, error: msg })
    return { ok: false, error: msg }
  }
}

async function runGeminiTurn(sessionId: string, session: Session, ctx: AIChatContext, send: (e: AIEvent) => void) {
  const apiKey = aiConfig.getGeminiKey()
  if (!apiKey) {
    send({ sessionId, type: 'error', code: 'no_key', message: 'Nexi chat is not available in this build (no AI key). Reports and Insights tabs still work.' })
    send({ sessionId, type: 'done', stopReason: 'no_key', usage: { input: 0, output: 0, cacheRead: 0 } })
    return
  }
  const toolCtx = buildToolCtx(sessionId, session, ctx, send)
  const chosen = aiConfig.getGeminiModel()
  const result = await geminiTurn({
    apiKey,
    model: chosen,
    fallbackModels: GEMINI_FALLBACK_CHAIN.filter((m) => m !== chosen),
    systemPrompt: SYSTEM_PROMPT + GEMINI_PROMPT_EXTRA,
    contents: session.gemini,
    tools: aiTools.forRole(session.role),
    maxRounds: MAX_TOOL_ROUNDS,
    isCancelled: () => session.cancelled,
    setAbort: (fn) => { session.stream = fn ? { abort: fn } : undefined },
    onText: (delta) => { if (delta) send({ sessionId, type: 'text', delta }) },
    onModelSwitch: (m) => console.log(`[AI] Gemini ${chosen} busy or over quota; using ${m} for this turn.`),
    runTool: async (call) => {
      const r = await executeTool({ id: call.id, name: call.name, input: call.args }, session, toolCtx, send)
      return r.ok ? { ok: true, output: redactPrivate(r.output) } : { ok: false, error: r.error }
    }
  })
  send({ sessionId, type: 'done', stopReason: result.stopReason, usage: result.usage })
}

async function runTurn(sessionId: string, session: Session, ctx: AIChatContext, send: (e: AIEvent) => void) {
  if (session.provider === 'gemini') return runGeminiTurn(sessionId, session, ctx, send)
  const client = getClient()
  if (!client) {
    send({ sessionId, type: 'error', code: 'no_key', message: 'Nexi chat is not available in this build. Reports and Insights tabs still work.' })
    send({ sessionId, type: 'done', stopReason: 'no_key', usage: { input: 0, output: 0, cacheRead: 0 } })
    return
  }

  const model = aiConfig.getModel()
  const effort = aiConfig.getEffort()
  const toolCtx = buildToolCtx(sessionId, session, ctx, send)
  const tools = aiTools.forRole(session.role)
  const apiTools = aiTools.toApiTools(tools)
  const usage = { input: 0, output: 0, cacheRead: 0 }

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    if (session.cancelled) throw new Anthropic.APIUserAbortError()

    const stream = client.beta.messages.stream({
      model,
      max_tokens: MAX_TOKENS,
      system: SYSTEM_PROMPT,
      tools: apiTools,
      messages: session.messages,
      output_config: { effort },
      cache_control: { type: 'ephemeral' },
      // On a policy decline, let the API retry on its default fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default'
    })
    session.stream = stream
    stream.on('text', (delta) => send({ sessionId, type: 'text', delta: cleanScripts(delta, true) }))

    const message = await stream.finalMessage()
    session.stream = undefined

    usage.input += message.usage.input_tokens || 0
    usage.output += message.usage.output_tokens || 0
    usage.cacheRead += message.usage.cache_read_input_tokens || 0

    // Always keep the assistant turn exactly as returned.
    session.messages.push({ role: 'assistant', content: message.content })

    if (message.stop_reason === 'pause_turn') continue

    const toolUses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')

    if (message.stop_reason !== 'tool_use' || toolUses.length === 0) {
      if (message.stop_reason === 'refusal') {
        send({ sessionId, type: 'error', code: 'refusal', message: 'The AI declined to answer this request.' })
      }
      send({ sessionId, type: 'done', stopReason: message.stop_reason || 'end_turn', usage })
      return
    }

    // Run every requested tool, then return all results in ONE user message.
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = []
    for (const use of toolUses) {
      const r = await executeTool({ id: use.id, name: use.name, input: use.input }, session, toolCtx, send)
      results.push(r.ok ? { type: 'tool_result', tool_use_id: use.id, content: JSON.stringify(r.output) } : { type: 'tool_result', tool_use_id: use.id, is_error: true, content: r.error })
    }
    session.messages.push({ role: 'user', content: results })
  }

  send({ sessionId, type: 'error', code: 'too_many_steps', message: 'The AI needed too many steps for this request. Try asking in smaller parts.' })
  send({ sessionId, type: 'done', stopReason: 'max_rounds', usage })
}

export const aiService = {
  async sendMessage(sender: WebContents, params: { sessionId: string; text: string; context?: AIChatContext }) {
    const { sessionId, text } = params
    const ctx = params.context || {}
    const send = (e: AIEvent) => {
      if (!sender.isDestroyed()) sender.send('ai:event', e)
    }

    if (!aiConfig.isEnabled()) {
      return { ok: false, code: 'disabled', message: 'Nexi is turned off in Settings.' }
    }
    if (!text || !text.trim()) return { ok: false, code: 'empty', message: 'Message is empty.' }

    const role = normalizeRole(ctx.role)
    const provider = aiConfig.getProvider()
    let session = sessions.get(sessionId)
    if (session?.busy) return { ok: false, code: 'busy', message: 'Still answering the previous message.' }
    if (!session || session.role !== role || session.provider !== provider) {
      // A new user/role starts a fresh conversation (tools differ per role); so does a provider switch (history formats differ).
      session = { provider, messages: [], gemini: [], role, busy: false, cancelled: false }
      sessions.set(sessionId, session)
    }

    session.busy = true
    session.cancelled = false
    const userText = contextBlock(ctx, role) + actionUpdatesBlock(sessionId) + text.trim()
    if (provider === 'gemini') session.gemini.push({ role: 'user', parts: [{ text: userText }] })
    else session.messages.push({ role: 'user', content: userText })

    // Run in the background; progress goes out as 'ai:event'.
    const s = session
    send({ sessionId, type: 'turn-start' })
    runTurn(sessionId, s, ctx, send)
      .catch((err) => {
        const info = describeError(err)
        if (info.code !== 'cancelled') console.error('[AI] Turn failed:', err)
        send({ sessionId, type: 'error', ...info })
        send({ sessionId, type: 'done', stopReason: info.code === 'cancelled' ? 'cancelled' : 'error', usage: { input: 0, output: 0, cacheRead: 0 } })
      })
      .finally(() => {
        s.busy = false
        s.stream = undefined
      })

    return { ok: true }
  },

  cancel(sessionId: string) {
    const s = sessions.get(sessionId)
    if (!s) return false
    s.cancelled = true
    s.stream?.abort()
    return true
  },

  resetSession(sessionId: string) {
    this.cancel(sessionId)
    sessions.delete(sessionId)
    aiActions.forgetSession(sessionId)
    return true
  },

  /** User pressed Confirm / Cancel on a review card. */
  async resolveAction(sender: WebContents, params: { actionId: string; decision: 'confirm' | 'cancel'; userId?: string }) {
    const a = aiActions.get(params.actionId)
    try {
      const preview =
        params.decision === 'confirm'
          ? await aiActions.confirm(params.actionId, params.userId)
          : aiActions.cancel(params.actionId, params.userId)
      if (a && !sender.isDestroyed()) sender.send('ai:event', { sessionId: a.sessionId, type: 'action', action: preview } satisfies AIEvent)
      return { ok: preview.status === 'applied' || preview.status === 'cancelled', action: preview }
    } catch (err) {
      const message = err instanceof ActionValidationError || err instanceof Error ? err.message : String(err)
      return { ok: false, message }
    }
  },

  /** Checks the key and model without spending tokens. */
  async testConnection(): Promise<{ ok: boolean; message: string }> {
    if (aiConfig.getProvider() === 'gemini') {
      const key = aiConfig.getGeminiKey()
      if (!key) return { ok: false, message: 'This build has no AI key. Contact the system provider.' }
      return geminiTest(key, aiConfig.getGeminiModel())
    }
    const client = getClient()
    if (!client) return { ok: false, message: 'No API key saved.' }
    const model = aiConfig.getModel()
    try {
      const info = await client.models.retrieve(model)
      return { ok: true, message: `Connected. Model ready: ${info.display_name || model}` }
    } catch (err) {
      return { ok: false, message: describeError(err).message }
    }
  }
}

export function registerAIIpcHandlers() {
  ipcMain.handle('ai:get-config', () => aiConfig.getPublic())
  ipcMain.handle('ai:save-config', (_, input: SaveAIConfigInput) => aiConfig.save(input))
  ipcMain.handle('ai:test-connection', () => aiService.testConnection())
  ipcMain.handle('ai:send-message', (event, params) => aiService.sendMessage(event.sender, params))
  ipcMain.handle('ai:cancel', (_, sessionId: string) => aiService.cancel(sessionId))
  ipcMain.handle('ai:reset-session', (_, sessionId: string) => aiService.resetSession(sessionId))
  ipcMain.handle('ai:resolve-action', async (event, params) => {
    const res = await aiService.resolveAction(event.sender, params)
    if (res.ok && res.action?.status === 'applied') syncService.triggerSync()
    return res
  })
  ipcMain.handle('ai:export-report', async (event, params: { reportId: string; format: 'pdf' | 'xlsx' }) => {
    const doc = aiReports.get(params.reportId)
    if (!doc) return { ok: false, message: 'This report is no longer in memory. Ask Nexi to make it again.' }
    const format = params.format === 'xlsx' ? 'xlsx' : 'pdf'
    const win = BrowserWindow.fromWebContents(event.sender) || undefined
    const opts = {
      title: format === 'pdf' ? 'Save report as PDF' : 'Save report as Excel',
      defaultPath: path.join(app.getPath('downloads'), reportFileName(doc, format)),
      filters: format === 'pdf' ? [{ name: 'PDF', extensions: ['pdf'] }] : [{ name: 'Excel workbook', extensions: ['xlsx'] }]
    }
    const pick = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (pick.canceled || !pick.filePath) return { ok: false, cancelled: true }
    let filePath = pick.filePath
    if (!filePath.toLowerCase().endsWith(`.${format}`)) filePath += `.${format}`
    try {
      if (format === 'pdf') await writeReportPdf(doc, filePath)
      else await writeReportXlsx(doc, filePath)
      return { ok: true, path: filePath }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { ok: false, message: /EBUSY|EPERM|EACCES/.test(msg) ? 'Could not save: the file is open in another program or the folder is read-only. Close it and try again.' : `Could not save: ${msg}` }
    }
  })
  ipcMain.handle('ai:open-file', async (_, params: { path: string; reveal?: boolean }) => {
    // Only files Nexi just exported (pdf / xlsx) that exist.
    const p = String(params?.path || '')
    if (!/\.(pdf|xlsx)$/i.test(p) || !fs.existsSync(p)) return { ok: false, message: 'File not found.' }
    if (params.reveal) { shell.showItemInFolder(p); return { ok: true } }
    const err = await shell.openPath(p)
    return err ? { ok: false, message: err } : { ok: true }
  })
  // Offline (no AI): Reports and Insights tabs.
  const offlineCtx = (c: AIChatContext | undefined): AIToolContext => ({
    shopId: c?.shopId, shopName: c?.shopName, userId: c?.userId, userName: c?.userName, role: normalizeRole(c?.role)
  })
  ipcMain.handle('reports:build', async (_, params: { input: Record<string, unknown>; context?: AIChatContext }) => {
    try {
      const doc = await buildReport(params?.input || {}, offlineCtx(params?.context))
      return { ok: true, report: reportCard(doc) }
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('insights:get', async (_, params: { kind: string; options?: Record<string, number>; context?: AIChatContext }) => {
    const ctx = offlineCtx(params?.context)
    if (!['owner', 'admin', 'manager'].includes(ctx.role)) return { ok: false, message: 'Insights are only for managers, admins and owners.' }
    try {
      const o = params.options || {}
      switch (params.kind) {
        case 'reorder': return { ok: true, data: await reorderSuggestions(ctx, { leadDays: o.leadDays, coverDays: o.coverDays }) }
        case 'dead_stock': return { ok: true, data: await deadStock(ctx, { days: o.days }) }
        case 'data_issues': return { ok: true, data: { ...(await dataIssues(ctx)), labels: ISSUE_LABEL } }
        case 'basket': return { ok: true, data: await boughtTogether(ctx, { days: o.days }) }
        default: return { ok: false, message: 'Unknown insight.' }
      }
    } catch (err) {
      console.error('[Insights] failed:', err)
      return { ok: false, message: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('ai:get-action-log', (_, limit?: number) => aiActionHistory.list(limit))
  ipcMain.handle('ai:undo-action', async (event, params: { actionId: string; userId?: string; userName?: string; role?: string }) => {
    const res = await aiActionHistory.undo(params.actionId, params)
    const preview = aiActionHistory.preview(params.actionId)
    if (res.ok) {
      syncService.triggerSync()
      if (preview && !event.sender.isDestroyed()) {
        const sessionId = aiActions.get(params.actionId)?.sessionId
        if (sessionId) event.sender.send('ai:event', { sessionId, type: 'action', action: preview } satisfies AIEvent)
      }
    }
    return { ...res, action: preview }
  })
}
