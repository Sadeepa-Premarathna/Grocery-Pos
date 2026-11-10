import { getDatabase } from '../database'
import { v4 as uuidv4 } from 'uuid'

export interface DBCustomer {
  id: string
  name: string
  phone?: string
  address?: string
  email?: string
  credit_limit: number
  notes?: string
  is_active: number
  shop_id: string
  created_at: string
  sync_status?: string
}

export interface CustomerInput {
  id?: string
  name: string
  phone?: string
  address?: string
  email?: string
  creditLimit?: number
  notes?: string
  shopId?: string
}

export interface CustomerPaymentInput {
  id?: string
  customerId: string
  customerName: string
  amount: number
  paymentMethod?: string
  paymentDate?: string
  referenceNo?: string
  notes?: string
  receivedBy?: string
  orderId?: string
  shopId?: string
  recordCashDrawer?: boolean
}

export interface DBCustomerPayment {
  id: string
  customer_id: string
  customer_name: string
  amount: number
  payment_method: string
  payment_date: string
  reference_no?: string
  notes?: string
  received_by?: string
  order_id?: string
  shop_id: string
  created_at: string
  sync_status?: string
}

export const customersRepo = {
  getAll: async (shopId?: string): Promise<any[]> => {
    const db = await getDatabase()
    let query = `SELECT * FROM customers WHERE is_active = 1`
    const sqlParams: any[] = []

    if (shopId && shopId !== 'all') {
      query += ` AND shop_id = ?`
      sqlParams.push(shopId)
    }

    query += ` ORDER BY name ASC`
    const rows = db.query<DBCustomer>(query, sqlParams)

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      phone: r.phone || '',
      address: r.address || '',
      email: r.email || '',
      creditLimit: r.credit_limit || 0,
      notes: r.notes || '',
      shopId: r.shop_id,
      createdAt: r.created_at,
      syncStatus: r.sync_status || 'synced'
    }))
  },

  getById: async (id: string): Promise<any | null> => {
    const db = await getDatabase()
    const r = db.queryOne<DBCustomer>(
      `SELECT * FROM customers WHERE id = ? LIMIT 1`,
      [id]
    )
    if (!r) return null
    return {
      id: r.id,
      name: r.name,
      phone: r.phone || '',
      address: r.address || '',
      email: r.email || '',
      creditLimit: r.credit_limit || 0,
      notes: r.notes || '',
      shopId: r.shop_id,
      createdAt: r.created_at,
      syncStatus: r.sync_status || 'synced'
    }
  },

  create: async (data: CustomerInput): Promise<any> => {
    const db = await getDatabase()
    const id = data.id || uuidv4()
    const name = (data.name || '').trim()
    const shopId = data.shopId || 'b0000000-0000-0000-0000-000000000001'

    db.run(
      `
      INSERT INTO customers (
        id, name, phone, address, email, credit_limit, notes, is_active, shop_id, created_at, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, datetime('now'), 'pending')
    `,
      [
        id,
        name,
        data.phone?.trim() || null,
        data.address?.trim() || null,
        data.email?.trim() || null,
        data.creditLimit || 0,
        data.notes?.trim() || null,
        shopId
      ]
    )

    // Sync queue
    const payload = JSON.stringify({
      id,
      name,
      phone: data.phone?.trim() || null,
      address: data.address?.trim() || null,
      email: data.email?.trim() || null,
      credit_limit: data.creditLimit || 0,
      notes: data.notes?.trim() || null,
      is_active: 1,
      shop_id: shopId
    })

    db.run(
      `
      INSERT INTO sync_queue (table_name, operation, record_id, payload, status, created_at)
      VALUES ('customers', 'INSERT', ?, ?, 'pending', datetime('now'))
    `,
      [id, payload]
    )

    db.save()

    return {
      id,
      name,
      phone: data.phone || '',
      address: data.address || '',
      email: data.email || '',
      creditLimit: data.creditLimit || 0,
      notes: data.notes || '',
      shopId,
      createdAt: new Date().toISOString()
    }
  },

  update: async (id: string, data: CustomerInput): Promise<any> => {
    const db = await getDatabase()
    db.run(
      `
      UPDATE customers SET
        name = ?,
        phone = ?,
        address = ?,
        email = ?,
        credit_limit = ?,
        notes = ?,
        sync_status = 'pending'
      WHERE id = ?
    `,
      [
        data.name.trim(),
        data.phone?.trim() || null,
        data.address?.trim() || null,
        data.email?.trim() || null,
        data.creditLimit || 0,
        data.notes?.trim() || null,
        id
      ]
    )

    const payload = JSON.stringify({
      id,
      name: data.name.trim(),
      phone: data.phone?.trim() || null,
      address: data.address?.trim() || null,
      email: data.email?.trim() || null,
      credit_limit: data.creditLimit || 0,
      notes: data.notes?.trim() || null,
      is_active: 1
    })

    db.run(
      `
      INSERT INTO sync_queue (table_name, operation, record_id, payload, status, created_at)
      VALUES ('customers', 'UPDATE', ?, ?, 'pending', datetime('now'))
    `,
      [id, payload]
    )

    db.save()
    return customersRepo.getById(id)
  },

  delete: async (id: string): Promise<boolean> => {
    const db = await getDatabase()
    db.run(`UPDATE customers SET is_active = 0, sync_status = 'pending' WHERE id = ?`, [id])
    db.run(
      `
      INSERT INTO sync_queue (table_name, operation, record_id, payload, status, created_at)
      VALUES ('customers', 'DELETE', ?, ?, 'pending', datetime('now'))
    `,
      [id, JSON.stringify({ id, is_active: 0 })]
    )
    db.save()
    return true
  },

  // ─────────────────────────────────────────────────────────────
  // Customer Payments / Settlements
  // ─────────────────────────────────────────────────────────────
  getPayments: async (params?: { customerId?: string; shopId?: string; from?: string; to?: string }): Promise<any[]> => {
    const db = await getDatabase()
    let query = `SELECT * FROM customer_payments WHERE 1=1`
    const sqlParams: any[] = []

    if (params?.customerId && params.customerId !== 'all') {
      query += ` AND customer_id = ?`
      sqlParams.push(params.customerId)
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
    const rows = db.query<DBCustomerPayment>(query, sqlParams)

    return rows.map((r) => ({
      id: r.id,
      customerId: r.customer_id,
      customerName: r.customer_name,
      amount: r.amount,
      paymentMethod: r.payment_method,
      paymentDate: r.payment_date,
      referenceNo: r.reference_no || '',
      notes: r.notes || '',
      receivedBy: r.received_by || '',
      orderId: r.order_id || '',
      shopId: r.shop_id,
      createdAt: r.created_at,
      syncStatus: r.sync_status || 'synced'
    }))
  },

  createPayment: async (data: CustomerPaymentInput): Promise<any> => {
    const db = await getDatabase()
    const id = data.id || uuidv4()
    const paymentDate = data.paymentDate || new Date().toISOString().split('T')[0]
    const method = (data.paymentMethod || 'CASH').toUpperCase()
    const shopId = data.shopId || 'b0000000-0000-0000-0000-000000000001'

    db.run(
      `
      INSERT INTO customer_payments (
        id, customer_id, customer_name, amount, payment_method, payment_date, reference_no, notes, received_by, order_id, shop_id, created_at, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), 'pending')
    `,
      [
        id,
        data.customerId,
        data.customerName,
        data.amount,
        method,
        paymentDate,
        data.referenceNo?.trim() || null,
        data.notes?.trim() || null,
        data.receivedBy?.trim() || null,
        data.orderId || null,
        shopId
      ]
    )

    // Sync queue
    const payload = JSON.stringify({
      id,
      customer_id: data.customerId,
      customer_name: data.customerName,
      amount: data.amount,
      payment_method: method,
      payment_date: paymentDate,
      reference_no: data.referenceNo?.trim() || null,
      notes: data.notes?.trim() || null,
      received_by: data.receivedBy?.trim() || null,
      order_id: data.orderId || null,
      shop_id: shopId
    })

    db.run(
      `
      INSERT INTO sync_queue (table_name, operation, record_id, payload, status, created_at)
      VALUES ('customer_payments', 'INSERT', ?, ?, 'pending', datetime('now'))
    `,
      [id, payload]
    )

    db.save()

    return {
      id,
      customerId: data.customerId,
      customerName: data.customerName,
      amount: data.amount,
      paymentMethod: method,
      paymentDate,
      referenceNo: data.referenceNo || '',
      notes: data.notes || '',
      receivedBy: data.receivedBy || '',
      orderId: data.orderId || '',
      shopId,
      createdAt: new Date().toISOString()
    }
  },

  deletePayment: async (id: string): Promise<boolean> => {
    const db = await getDatabase()
    db.run(`DELETE FROM customer_payments WHERE id = ?`, [id])
    db.run(
      `
      INSERT INTO sync_queue (table_name, operation, record_id, payload, status, created_at)
      VALUES ('customer_payments', 'DELETE', ?, ?, 'pending', datetime('now'))
    `,
      [id, JSON.stringify({ id })]
    )
    db.save()
    return true
  },

  // ─────────────────────────────────────────────────────────────
  // Credit Orders Ledger
  // ─────────────────────────────────────────────────────────────
  getCreditOrders: async (params?: { customerId?: string; shopId?: string }): Promise<any[]> => {
    const db = await getDatabase()
    let query = `
      SELECT o.*,
             (SELECT count(*) FROM order_items WHERE order_id = o.id) as items_count
      FROM orders o
      WHERE (o.is_credit = 1 OR EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND UPPER(p.method) = 'CREDIT'))
    `
    const sqlParams: any[] = []

    if (params?.customerId && params.customerId !== 'all') {
      query += ` AND o.customer_id = ?`
      sqlParams.push(params.customerId)
    }

    if (params?.shopId && params.shopId !== 'all') {
      query += ` AND o.shop_id = ?`
      sqlParams.push(params.shopId)
    }

    query += ` ORDER BY o.created_at DESC`
    const orders = db.query<any>(query, sqlParams)

    // Load items for each order
    return orders.map((o) => {
      const items = db.query<any>(
        `SELECT product_name, item_code, unit_price, quantity, discount, subtotal FROM order_items WHERE order_id = ?`,
        [o.id]
      )
      const payments = db.query<any>(
        `SELECT method, amount, cash_given, change_given, reference_no FROM payments WHERE order_id = ?`,
        [o.id]
      )
      return {
        id: o.id,
        orderNo: o.order_no,
        customerId: o.customer_id,
        customerName: o.customer_name,
        customerPhone: o.customer_phone,
        totalAmount: o.total_amount,
        subtotal: o.subtotal,
        discountAmount: o.discount_amount,
        creditAmount: o.credit_amount || o.total_amount,
        cashierName: o.cashier_name,
        createdAt: o.created_at,
        status: o.status,
        items,
        payments
      }
    })
  }
}
