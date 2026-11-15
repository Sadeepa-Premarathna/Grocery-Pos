import { getDatabase } from '../database'
import { v4 as uuidv4 } from 'uuid'
import dayjs from 'dayjs'

interface CashSession {
  id: string
  shop_id?: string
  session_date: string
  terminal_id: string
  cashier_id: string | null
  cashier_name: string | null
  opening_float: number
  notes: string | null
  created_at: string
  sync_status?: string
}

export const cashSessionRepo = {
  /**
   * Check if a session already exists for a given date + terminal
   */
  getByDate: async (date: string, terminalId: string = 'T1', shopId?: string): Promise<any | null> => {
    const db = await getDatabase()
    const row = shopId
      ? db.queryOne<CashSession>(
          `SELECT * FROM cash_sessions
           WHERE session_date = ? AND terminal_id = ? AND (shop_id = ? OR shop_id IS NULL)
           ORDER BY CASE WHEN shop_id = ? THEN 0 ELSE 1 END, created_at DESC
           LIMIT 1`,
          [date, terminalId, shopId, shopId]
        )
      : db.queryOne<CashSession>(
          `SELECT * FROM cash_sessions WHERE session_date = ? AND terminal_id = ? ORDER BY created_at DESC LIMIT 1`,
          [date, terminalId]
        )
    if (!row) return null
    return {
      id: row.id,
      shopId: row.shop_id || 'b0000000-0000-0000-0000-000000000001',
      sessionDate: row.session_date,
      terminalId: row.terminal_id,
      cashierId: row.cashier_id,
      cashierName: row.cashier_name,
      openingFloat: Number(row.opening_float) || 0,
      notes: row.notes,
      createdAt: row.created_at,
      syncStatus: row.sync_status || 'pending'
    }
  },

  /**
   * Check if today's session exists for a given terminal
   */
  getTodaySession: async (terminalId: string = 'T1', shopId?: string): Promise<any | null> => {
    const today = dayjs().format('YYYY-MM-DD')
    return cashSessionRepo.getByDate(today, terminalId, shopId)
  },

  /**
   * Create or update a cash session (opening float entry), preserving existing session ID per (session_date, terminal_id)
   */
  create: async (data: {
    openingFloat: number
    shopId?: string
    cashierId?: string
    cashierName?: string
    terminalId?: string
    notes?: string
    sessionDate?: string
    mode?: 'set' | 'add'
  }): Promise<any> => {
    const db = await getDatabase()
    const sessionDate = data.sessionDate || dayjs().format('YYYY-MM-DD')
    const terminalId = data.terminalId || 'T1'
    const shopId = data.shopId || 'b0000000-0000-0000-0000-000000000001'
    const enteredAmount = Number(data.openingFloat) || 0

    const existing = db.queryOne<CashSession>(
      `SELECT * FROM cash_sessions WHERE session_date = ? AND terminal_id = ? LIMIT 1`,
      [sessionDate, terminalId]
    )

    const id = existing?.id || uuidv4()
    const finalFloat =
      existing && data.mode === 'add'
        ? (Number(existing.opening_float) || 0) + enteredAmount
        : enteredAmount

    let finalNotes: string | null = data.notes || existing?.notes || null
    if (existing && data.mode === 'add') {
      const addedPart = `+Rs.${enteredAmount}${data.notes ? ` (${data.notes})` : ''}`
      finalNotes = existing.notes ? `${existing.notes} | ${addedPart}` : addedPart
    }

    const cashierId = data.cashierId || existing?.cashier_id || null
    const cashierName = data.cashierName || existing?.cashier_name || null

    if (existing) {
      db.run(
        `UPDATE cash_sessions
         SET shop_id = ?, cashier_id = ?, cashier_name = ?, opening_float = ?, notes = ?, sync_status = 'pending'
         WHERE id = ?`,
        [shopId, cashierId, cashierName, finalFloat, finalNotes, id]
      )
    } else {
      db.run(
        `INSERT INTO cash_sessions
          (id, shop_id, session_date, terminal_id, cashier_id, cashier_name, opening_float, notes, sync_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
        [id, shopId, sessionDate, terminalId, cashierId, cashierName, finalFloat, finalNotes]
      )
    }

    // Enqueue in sync_queue for immediate cloud sync
    try {
      db.run(
        `DELETE FROM sync_queue WHERE table_name = 'cash_sessions' AND record_id = ? AND status = 'pending'`,
        [id]
      )
      db.run(
        `INSERT INTO sync_queue (table_name, operation, record_id, payload, status, created_at)
         VALUES ('cash_sessions', 'UPSERT', ?, ?, 'pending', datetime('now'))`,
        [
          id,
          JSON.stringify({
            id,
            shop_id: shopId,
            session_date: sessionDate,
            terminal_id: terminalId,
            cashier_id: cashierId,
            cashier_name: cashierName,
            opening_float: finalFloat,
            notes: finalNotes
          })
        ]
      )
    } catch (_) {}

    db.save()

    return {
      id,
      shopId,
      sessionDate,
      terminalId,
      cashierId,
      cashierName,
      openingFloat: finalFloat,
      notes: finalNotes
    }
  },

  /**
   * Get opening float for a specific date (for Reports)
   */
  getOpeningFloat: async (date: string, terminalId: string = 'T1'): Promise<number> => {
    const session = await cashSessionRepo.getByDate(date, terminalId)
    return session?.openingFloat || 0
  },

  /**
   * Get recent sessions (last 30 days) for reporting
   */
  getRecent: async (limit: number = 30): Promise<any[]> => {
    const db = await getDatabase()
    const rows = db.query<CashSession>(
      `SELECT * FROM cash_sessions ORDER BY session_date DESC, created_at DESC LIMIT ?`,
      [limit]
    )
    return rows.map((r) => ({
      id: r.id,
      sessionDate: r.session_date,
      terminalId: r.terminal_id,
      cashierId: r.cashier_id,
      cashierName: r.cashier_name,
      openingFloat: Number(r.opening_float) || 0,
      notes: r.notes,
      createdAt: r.created_at
    }))
  }
}
