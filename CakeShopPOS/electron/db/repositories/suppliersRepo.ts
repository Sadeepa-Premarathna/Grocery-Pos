import { getDatabase } from '../database'
import { v4 as uuidv4 } from 'uuid'

export interface DBSupplier {
  id: string
  name: string
  phone?: string
  contact_person?: string
  email?: string
  address?: string
  notes?: string
  is_active: number
  created_at: string
  sync_status?: string
}

export interface SupplierInput {
  id?: string
  name: string
  phone?: string
  contactPerson?: string
  email?: string
  address?: string
  notes?: string
}

export interface SupplierPaymentInput {
  id?: string
  supplierId: string
  supplierName: string
  amount: number
  paymentMethod?: string
  paymentDate?: string
  referenceNo?: string
  notes?: string
  paidBy?: string
  shopId?: string
  recordExpense?: boolean
}

export interface DBSupplierPayment {
  id: string
  supplier_id: string
  supplier_name: string
  amount: number
  payment_method: string
  payment_date: string
  reference_no?: string
  notes?: string
  paid_by?: string
  shop_id?: string
  created_at: string
  sync_status?: string
}

export const suppliersRepo = {
  getAll: async (): Promise<any[]> => {
    const db = await getDatabase()
    const rows = db.query<DBSupplier>(
      `SELECT * FROM suppliers WHERE is_active = 1 ORDER BY name ASC`
    )
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      phone: r.phone || '',
      contactPerson: r.contact_person || '',
      email: r.email || '',
      address: r.address || '',
      notes: r.notes || '',
      createdAt: r.created_at,
      syncStatus: r.sync_status || 'synced'
    }))
  },

  getById: async (id: string): Promise<any | null> => {
    const db = await getDatabase()
    const r = db.queryOne<DBSupplier>(
      `SELECT * FROM suppliers WHERE id = ? LIMIT 1`,
      [id]
    )
    if (!r) return null
    return {
      id: r.id,
      name: r.name,
      phone: r.phone || '',
      contactPerson: r.contact_person || '',
      email: r.email || '',
      address: r.address || '',
      notes: r.notes || '',
      createdAt: r.created_at,
      syncStatus: r.sync_status || 'synced'
    }
  },

  create: async (data: SupplierInput): Promise<any> => {
    const db = await getDatabase()
    const id = data.id || uuidv4()
    const name = (data.name || '').trim()

    db.run(
      `
      INSERT INTO suppliers (
        id, name, phone, contact_person, email, address, notes, is_active, created_at, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, datetime('now'), 'pending')
      ON CONFLICT(name) DO UPDATE SET
        phone = excluded.phone,
        contact_person = excluded.contact_person,
        email = excluded.email,
        address = excluded.address,
        notes = excluded.notes,
        is_active = 1,
        sync_status = 'pending'
    `,
      [
        id,
        name,
        data.phone?.trim() || null,
        data.contactPerson?.trim() || null,
        data.email?.trim() || null,
        data.address?.trim() || null,
        data.notes?.trim() || null
      ]
    )

    // Enqueue in sync_queue for cloud mirroring
    const payload = JSON.stringify({
      id,
      name,
      phone: data.phone?.trim() || null,
      contact_person: data.contactPerson?.trim() || null,
      email: data.email?.trim() || null,
      address: data.address?.trim() || null,
      notes: data.notes?.trim() || null,
      is_active: 1
    })

    db.run(
      `
      INSERT INTO sync_queue (table_name, operation, record_id, payload, status, created_at)
      VALUES ('suppliers', 'INSERT', ?, ?, 'pending', datetime('now'))
    `,
      [id, payload]
    )

    db.save()

    return {
      id,
      name,
      phone: data.phone || '',
      contactPerson: data.contactPerson || '',
      email: data.email || '',
      address: data.address || '',
      notes: data.notes || '',
      syncStatus: 'pending',
      createdAt: new Date().toISOString()
    }
  },

  update: async (id: string, data: SupplierInput): Promise<any> => {
    const db = await getDatabase()
    db.run(
      `
      UPDATE suppliers SET
        name = ?,
        phone = ?,
        contact_person = ?,
        email = ?,
        address = ?,
        notes = ?,
        sync_status = 'pending'
      WHERE id = ?
    `,
      [
        data.name.trim(),
        data.phone?.trim() || null,
        data.contactPerson?.trim() || null,
        data.email?.trim() || null,
        data.address?.trim() || null,
        data.notes?.trim() || null,
        id
      ]
    )

    const payload = JSON.stringify({
      id,
      name: data.name.trim(),
      phone: data.phone?.trim() || null,
      contact_person: data.contactPerson?.trim() || null,
      email: data.email?.trim() || null,
      address: data.address?.trim() || null,
      notes: data.notes?.trim() || null,
      is_active: 1
    })

    db.run(
      `
      INSERT INTO sync_queue (table_name, operation, record_id, payload, status, created_at)
      VALUES ('suppliers', 'UPDATE', ?, ?, 'pending', datetime('now'))
    `,
      [id, payload]
    )

    db.save()
    return suppliersRepo.getById(id)
  },

  delete: async (id: string): Promise<boolean> => {
    const db = await getDatabase()
    // Soft delete
    db.run(`UPDATE suppliers SET is_active = 0, sync_status = 'pending' WHERE id = ?`, [id])
    db.run(
      `
      INSERT INTO sync_queue (table_name, operation, record_id, payload, status, created_at)
      VALUES ('suppliers', 'DELETE', ?, ?, 'pending', datetime('now'))
    `,
      [id, JSON.stringify({ id, is_active: 0 })]
    )
    db.save()
    return true
  },

  // ─────────────────────────────────────────────────────────────
  // Supplier Payments
  // ─────────────────────────────────────────────────────────────
  getPayments: async (params?: { supplierId?: string; from?: string; to?: string; shopId?: string }): Promise<any[]> => {
    const db = await getDatabase()
    let query = `SELECT * FROM supplier_payments WHERE 1=1`
    const sqlParams: any[] = []

    if (params?.supplierId && params.supplierId !== 'all') {
      query += ` AND supplier_id = ?`
      sqlParams.push(params.supplierId)
    }

    if (params?.shopId && params.shopId !== 'all') {
      query += ` AND shop_id = ?`
      sqlParams.push(params.shopId)
    }

    if (params?.from) {
      query += ` AND payment_date >= ?`
      sqlParams.push(params.from)
    }

    if (params?.to) {
      query += ` AND payment_date <= ?`
      sqlParams.push(params.to)
    }

    query += ` ORDER BY payment_date DESC, created_at DESC`

    const rows = db.query<DBSupplierPayment>(query, sqlParams)
    return rows.map((r) => ({
      id: r.id,
      supplierId: r.supplier_id,
      supplierName: r.supplier_name,
      amount: r.amount,
      paymentMethod: r.payment_method,
      paymentDate: r.payment_date,
      referenceNo: r.reference_no || '',
      notes: r.notes || '',
      paidBy: r.paid_by || '',
      shopId: r.shop_id || '',
      createdAt: r.created_at,
      syncStatus: r.sync_status || 'synced'
    }))
  },

  createPayment: async (data: SupplierPaymentInput): Promise<any> => {
    const db = await getDatabase()
    const id = data.id || uuidv4()
    const paymentDate = data.paymentDate || new Date().toISOString().split('T')[0]
    const method = (data.paymentMethod || 'CASH').toUpperCase()
    const shopId = data.shopId || 'b0000000-0000-0000-0000-000000000001'

    db.run(
      `
      INSERT INTO supplier_payments (
        id, supplier_id, supplier_name, amount, payment_method, payment_date, reference_no, notes, paid_by, shop_id, created_at, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), 'pending')
    `,
      [
        id,
        data.supplierId,
        data.supplierName,
        data.amount,
        method,
        paymentDate,
        data.referenceNo?.trim() || null,
        data.notes?.trim() || null,
        data.paidBy?.trim() || null,
        shopId
      ]
    )

    // Sync queue
    const payload = JSON.stringify({
      id,
      supplier_id: data.supplierId,
      supplier_name: data.supplierName,
      amount: data.amount,
      payment_method: method,
      payment_date: paymentDate,
      reference_no: data.referenceNo?.trim() || null,
      notes: data.notes?.trim() || null,
      paid_by: data.paidBy?.trim() || null,
      shop_id: shopId
    })

    db.run(
      `
      INSERT INTO sync_queue (table_name, operation, record_id, payload, status, created_at)
      VALUES ('supplier_payments', 'INSERT', ?, ?, 'pending', datetime('now'))
    `,
      [id, payload]
    )

    // If recordExpense is requested (or if Cash payment), also add to expenses so cash drawer matches
    if (data.recordExpense) {
      try {
        const expenseId = uuidv4()
        const desc = `Supplier Payment: ${data.supplierName} ${data.referenceNo ? '[Ref: ' + data.referenceNo + ']' : ''}`
        db.run(
          `
          INSERT INTO expenses (
            id, category, description, amount, expense_date, supplier_id, supplier_name, invoice_no, payment_method, added_by, shop_id, local_id, created_at, sync_status
          ) VALUES (?, 'Supplier Payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), 'pending')
        `,
          [
            expenseId,
            desc,
            data.amount,
            paymentDate,
            data.supplierId,
            data.supplierName,
            data.referenceNo || null,
            method,
            data.paidBy || null,
            shopId,
            expenseId
          ]
        )
      } catch (expErr) {
        console.warn('[SupplierRepo] Could not mirror to expenses table:', expErr)
      }
    }

    db.save()

    return {
      id,
      supplierId: data.supplierId,
      supplierName: data.supplierName,
      amount: data.amount,
      paymentMethod: method,
      paymentDate,
      referenceNo: data.referenceNo || '',
      notes: data.notes || '',
      paidBy: data.paidBy || '',
      shopId,
      createdAt: new Date().toISOString()
    }
  },

  deletePayment: async (id: string): Promise<boolean> => {
    const db = await getDatabase()
    db.run(`DELETE FROM supplier_payments WHERE id = ?`, [id])
    db.run(
      `
      INSERT INTO sync_queue (table_name, operation, record_id, payload, status, created_at)
      VALUES ('supplier_payments', 'DELETE', ?, ?, 'pending', datetime('now'))
    `,
      [id, JSON.stringify({ id })]
    )
    db.save()
    return true
  }
}
