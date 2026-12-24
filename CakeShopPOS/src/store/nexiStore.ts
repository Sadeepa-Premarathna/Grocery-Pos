import { create } from 'zustand'
import type { AIActionPreview, AIChatContextInput, AIStreamEvent, AIReportCard } from '../../electron/preload'

/**
 * Nexi (AI assistant) chat state.
 * The conversation sent to Claude lives in the Electron main process; this
 * store only keeps what the chat panel shows.
 */

export interface NexiToolCall {
  id: string
  name: string
  status: 'running' | 'done' | 'error'
  error?: string
}

export interface NexiMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  tools: NexiToolCall[]
  /** Review cards Nexi proposed in this reply. */
  actions: AIActionPreview[]
  /** Downloadable reports Nexi made in this reply. */
  reports: AIReportCard[]
  error?: string
  pending?: boolean
}

interface NexiState {
  isOpen: boolean
  sessionId: string
  messages: NexiMessage[]
  isBusy: boolean
  /** Action ids currently being confirmed / cancelled. */
  resolving: Record<string, boolean>
  open: () => void
  close: () => void
  toggle: () => void
  send: (text: string, context: AIChatContextInput) => Promise<void>
  stop: () => void
  newChat: () => void
  resolveAction: (actionId: string, decision: 'confirm' | 'cancel', userId?: string) => Promise<{ ok: boolean; message?: string }>
  /** Reverse a saved change (from a card or the history list). */
  undoAction: (actionId: string, user: { userId?: string; userName?: string; role?: string }) => Promise<{ ok: boolean; message?: string }>
  handleEvent: (e: AIStreamEvent) => void
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
const newSessionId = () => `nexi-${newId()}`

/** Update the assistant message currently being written (the last one). */
function patchLast(messages: NexiMessage[], fn: (m: NexiMessage) => NexiMessage): NexiMessage[] {
  const idx = messages.length - 1
  if (idx < 0 || messages[idx].role !== 'assistant') return messages
  const next = messages.slice()
  next[idx] = fn(messages[idx])
  return next
}

export const useNexiStore = create<NexiState>((set, get) => ({
  isOpen: false,
  sessionId: newSessionId(),
  messages: [],
  isBusy: false,
  resolving: {},

  open: () => set({ isOpen: true }),
  close: () => set({ isOpen: false }),
  toggle: () => set((s) => ({ isOpen: !s.isOpen })),

  send: async (text, context) => {
    const trimmed = text.trim()
    const api = window.electronAPI
    if (!trimmed || get().isBusy) return

    set((s) => ({
      isBusy: true,
      messages: [
        ...s.messages,
        { id: newId(), role: 'user', text: trimmed, tools: [], actions: [], reports: [] },
        { id: newId(), role: 'assistant', text: '', tools: [], actions: [], reports: [], pending: true }
      ]
    }))

    if (!api?.aiSendMessage) {
      set((s) => ({ isBusy: false, messages: patchLast(s.messages, (m) => ({ ...m, pending: false, error: 'Nexi works only in the desktop app.' })) }))
      return
    }

    try {
      const res = await api.aiSendMessage({ sessionId: get().sessionId, text: trimmed, context })
      if (!res.ok) {
        set((s) => ({ isBusy: false, messages: patchLast(s.messages, (m) => ({ ...m, pending: false, error: res.message || 'Could not send.' })) }))
      }
    } catch (err: any) {
      set((s) => ({ isBusy: false, messages: patchLast(s.messages, (m) => ({ ...m, pending: false, error: err?.message || 'Could not send.' })) }))
    }
  },

  stop: () => {
    window.electronAPI?.aiCancel?.(get().sessionId)
  },

  newChat: () => {
    const old = get().sessionId
    window.electronAPI?.aiResetSession?.(old)
    set({ sessionId: newSessionId(), messages: [], isBusy: false, resolving: {} })
  },

  resolveAction: async (actionId, decision, userId) => {
    const api = window.electronAPI
    if (!api?.aiResolveAction || get().resolving[actionId]) return { ok: false }
    set((s) => ({ resolving: { ...s.resolving, [actionId]: true } }))
    try {
      const res = await api.aiResolveAction({ actionId, decision, userId })
      if (res.action) upsertAction(set, res.action)
      if (res.action?.status === 'applied') {
        // Let open screens reload their data.
        window.dispatchEvent(new CustomEvent('pos:products-updated'))
        window.dispatchEvent(new CustomEvent('nexi:data-changed', { detail: { kind: res.action.kind } }))
      }
      return { ok: res.ok, message: res.message }
    } catch (err: any) {
      return { ok: false, message: err?.message || 'Could not save.' }
    } finally {
      set((s) => {
        const { [actionId]: _, ...rest } = s.resolving
        return { resolving: rest }
      })
    }
  },

  undoAction: async (actionId, user) => {
    const api = window.electronAPI
    if (!api?.aiUndoAction || get().resolving[actionId]) return { ok: false }
    set((s) => ({ resolving: { ...s.resolving, [actionId]: true } }))
    try {
      const res = await api.aiUndoAction({ actionId, ...user })
      // Only refresh a card already shown in this chat.
      if (res.action) updateActionIfShown(set, res.action)
      if (res.ok) {
        window.dispatchEvent(new CustomEvent('pos:products-updated'))
        window.dispatchEvent(new CustomEvent('nexi:data-changed', { detail: { kind: res.action?.kind, undo: true } }))
      }
      return { ok: res.ok, message: res.message }
    } catch (err: any) {
      return { ok: false, message: err?.message || 'Could not undo.' }
    } finally {
      set((s) => {
        const { [actionId]: _, ...rest } = s.resolving
        return { resolving: rest }
      })
    }
  },

  handleEvent: (e) => {
    if (e.sessionId !== get().sessionId) return
    switch (e.type) {
      case 'text':
        set((s) => ({ messages: patchLast(s.messages, (m) => ({ ...m, text: m.text + e.delta })) }))
        break
      case 'tool-start':
        set((s) => ({
          messages: patchLast(s.messages, (m) => ({
            ...m,
            // Separate text written before and after a tool call.
            text: m.text && !m.text.endsWith('\n') ? m.text + '\n\n' : m.text,
            tools: [...m.tools, { id: e.toolUseId, name: e.name, status: 'running' }]
          }))
        }))
        break
      case 'tool-end':
        set((s) => ({
          messages: patchLast(s.messages, (m) => ({
            ...m,
            tools: m.tools.map((t) => (t.id === e.toolUseId ? { ...t, status: e.ok ? 'done' : 'error', error: e.error } : t))
          }))
        }))
        break
      case 'error':
        if (e.code === 'cancelled') {
          set((s) => ({ messages: patchLast(s.messages, (m) => ({ ...m, text: m.text || '_(Stopped)_' })) }))
        } else {
          set((s) => ({ messages: patchLast(s.messages, (m) => ({ ...m, error: e.message })) }))
        }
        break
      case 'action':
        upsertAction(set, e.action)
        break
      case 'report':
        set((s) => ({ messages: patchLast(s.messages, (m) => ({ ...m, reports: [...m.reports.filter((r) => r.id !== e.report.id), e.report] })) }))
        break
      case 'done':
        set((s) => ({ isBusy: false, messages: patchLast(s.messages, (m) => ({ ...m, pending: false })) }))
        break
    }
  }
}))

/** Insert a new review card on the current reply, or update an existing card anywhere in the chat. */
function upsertAction(set: (fn: (s: NexiState) => Partial<NexiState>) => void, action: AIActionPreview) {
  set((s) => {
    const exists = s.messages.some((m) => m.actions.some((a) => a.id === action.id))
    if (exists) {
      return { messages: s.messages.map((m) => ({ ...m, actions: m.actions.map((a) => (a.id === action.id ? action : a)) })) }
    }
    return { messages: patchLast(s.messages, (m) => ({ ...m, actions: [...m.actions, action] })) }
  })
}

function updateActionIfShown(set: (fn: (s: NexiState) => Partial<NexiState>) => void, action: AIActionPreview) {
  set((s) => ({ messages: s.messages.map((m) => ({ ...m, actions: m.actions.map((a) => (a.id === action.id ? action : a)) })) }))
}

/** Subscribe the store to main-process events once. Call at app start. */
let subscribed = false
export function initNexiEvents() {
  if (subscribed || !window.electronAPI?.onAIEvent) return
  subscribed = true
  window.electronAPI.onAIEvent((e) => useNexiStore.getState().handleEvent(e))
}
