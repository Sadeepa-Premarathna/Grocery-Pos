import { getDatabase } from '../db/database'
import { syncRepo } from '../db/repositories/syncRepo'
import { syncUserNames } from './userNameSync'
import axios from 'axios'
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'

let syncInterval: NodeJS.Timeout | null = null
let isSyncInProgress = false

const FALLBACK_SUPABASE_URL = 'https://zvhknxxuyjsyfybpxqrk.supabase.co'
const FALLBACK_SUPABASE_ANON_KEY = 'sb_publishable_RCuWNXcxKIOcsSI39kncwA_eSl88-f8'

let runtimeSupabaseUrl: string | null = null
let runtimeSupabaseKey: string | null = null

function getSupabaseConfig(): { url: string; key: string } {
  if (runtimeSupabaseUrl && runtimeSupabaseKey) {
    return { url: runtimeSupabaseUrl.replace(/\/$/, ''), key: runtimeSupabaseKey }
  }

  let url = process.env.VITE_SUPABASE_URL || FALLBACK_SUPABASE_URL
  let key = process.env.VITE_SUPABASE_ANON_KEY || FALLBACK_SUPABASE_ANON_KEY

  try {
    const searchDirs = [
      process.cwd(),
      path.join(process.cwd(), 'CakeShopPOS'),
      path.resolve(__dirname, '..'),
      path.resolve(__dirname, '../..')
    ]

    for (const dir of searchDirs) {
      const envPath = path.join(dir, '.env')
      if (fs.existsSync(envPath)) {
        const content = fs.readFileSync(envPath, 'utf8')
        content.split('\n').forEach((line) => {
          const parts = line.split('=')
          if (parts.length >= 2 && !line.startsWith('#')) {
            const k = parts[0].trim()
            const v = parts.slice(1).join('=').trim()
            if (k === 'VITE_SUPABASE_URL' && v && !v.includes('placeholder')) url = v
            if (k === 'VITE_SUPABASE_ANON_KEY' && v && !v.includes('placeholder')) key = v
          }
        })
        break
      }
    }
  } catch (_) {}

  return { url: url.replace(/\/$/, ''), key }
}

async function loadSavedSupabaseConfigFromDb(): Promise<void> {
  try {
    const db = await getDatabase()
    const urlRow = db.queryOne<{ value: string }>(`SELECT value FROM settings WHERE key = 'supabase_url' LIMIT 1;`)
    const keyRow = db.queryOne<{ value: string }>(`SELECT value FROM settings WHERE key = 'supabase_anon_key' LIMIT 1;`)
    if (urlRow?.value && keyRow?.value) {
      runtimeSupabaseUrl = urlRow.value.trim().replace(/\/$/, '')
      runtimeSupabaseKey = keyRow.value.trim()
    }
  } catch (_) {}
}

export function toValidUuid(id?: string | null): string | null {
  if (!id) return null
  const str = String(id).trim()
  if (!str) return null
  if (str.startsWith('u0000000-')) {
    return 'd' + str.slice(1)
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str)) {
    return str.toLowerCase()
  }
  // Deterministically hash any arbitrary ID (e.g. prod-123, cat-456, inv-789) into a valid RFC4122 UUID v4
  const hash = crypto.createHash('md5').update(str).digest('hex')
  return (
    hash.slice(0, 8) + '-' +
    hash.slice(8, 12) + '-' +
    '4' + hash.slice(13, 16) + '-' +
    'a' + hash.slice(17, 20) + '-' +
    hash.slice(20, 32)
  )
}

/**
 * Resolve a user reference (cashier_id, done_by, added_by, paid_by, received_by) to a valid
 * Supabase users(id) UUID ONLY if it actually corresponds to a real user in local SQLite.
 * Display names like "Owner" or "Mr.Malinda" return null so PostgreSQL FK constraints never fail.
 */
export function resolveExistingUserUuid(db: any, rawVal?: string | null): string | null {
  if (!rawVal) return null
  const str = String(rawVal).trim()
  if (!str) return null
  try {
    const direct = db.queryOne(
      `SELECT id FROM users WHERE id = ? OR LOWER(id) = LOWER(?) LIMIT 1;`,
      [str, str]
    ) as { id: string } | undefined
    if (direct?.id) return toValidUuid(direct.id)

    const candidateUuid = toValidUuid(str)
    if (!candidateUuid) return null
    const allUsers = db.query(`SELECT id FROM users;`) as Array<{ id: string }> | undefined
    for (const u of allUsers || []) {
      if (toValidUuid(u.id) === candidateUuid) {
        return candidateUuid
      }
    }
  } catch (_) {}
  return null
}

const defaultTenantId = 'a0000000-0000-0000-0000-000000000001'
const defaultShopId = 'b0000000-0000-0000-0000-000000000001'

export function isNetworkError(err: any): boolean {
  if (!err) return false
  const code = err.code || err.cause?.code
  const msg = String(err.message || '')
  return (
    code === 'ENOTFOUND' ||
    code === 'ECONNREFUSED' ||
    code === 'ETIMEDOUT' ||
    code === 'ENETUNREACH' ||
    code === 'EAI_AGAIN' ||
    code === 'ECONNABORTED' ||
    msg.includes('ENOTFOUND') ||
    msg.includes('ECONNREFUSED') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('Network Error') ||
    msg.includes('getaddrinfo')
  )
}

let lastReachabilityCheck = 0
let lastReachabilityResult: boolean | null = null
const REACHABILITY_CACHE_MS = 20000 // Cache offline status for 20s to avoid hammering DNS

export async function checkCloudReachability(): Promise<boolean> {
  const now = Date.now()
  if (lastReachabilityResult === false && (now - lastReachabilityCheck < REACHABILITY_CACHE_MS)) {
    return false
  }

  const { url, key } = getSupabaseConfig()
  if (!url || !url.startsWith('http')) {
    lastReachabilityResult = false
    return false
  }

  try {
    lastReachabilityCheck = now
    await axios.get(`${url}/rest/v1/`, {
      headers: { apikey: key },
      timeout: 3000,
      validateStatus: () => true
    })
    lastReachabilityResult = true
    return true
  } catch (err: any) {
    lastReachabilityCheck = now
    lastReachabilityResult = false
    return false
  }
}

function buildSupabaseHeaders(key: string, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: key,
    ...extra
  }
  // Legacy anon keys are JWTs (eyJ...) and expect Authorization: Bearer <jwt>.
  // New Supabase publishable keys (sb_publishable_...) authenticate via the `apikey` header
  // and Supabase's gateway automatically injects the project anon JWT into Authorization.
  if (key.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${key}`
  }
  return headers
}

async function postSupabase(endpoint: string, data: any): Promise<boolean> {
  const { url, key } = getSupabaseConfig()
  try {
    const res = await axios.post(`${url}/rest/v1/${endpoint}`, data, {
      headers: buildSupabaseHeaders(key, {
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates'
      }),
      timeout: 8000
    })
    return res.status >= 200 && res.status < 300
  } catch (err: any) {
    if (isNetworkError(err)) {
      lastReachabilityResult = false
      throw new Error(`[Cloud Offline] Network or DNS unreachable (${err.code || 'ENOTFOUND'})`)
    }
    const msg = err.response?.data?.message || err.response?.data?.details || err.response?.data?.hint || err.message
    console.error(`[AutoSync] ❌ Post error on ${endpoint}:`, msg, err.response?.data)
    throw new Error(`[Supabase ${endpoint}] ${msg}`)
  }
}

/** Exchange user display names with the cloud (the latest change wins on every device). */
async function syncUserNamesUnlocked(db: any): Promise<boolean> {
  const { url, key } = getSupabaseConfig()
  return syncUserNames(db, { url, headers: buildSupabaseHeaders(key), shopId: defaultShopId })
}

async function patchSupabase(endpoint: string, data: any): Promise<boolean> {
  const { url, key } = getSupabaseConfig()
  try {
    const res = await axios.patch(`${url}/rest/v1/${endpoint}`, data, {
      headers: buildSupabaseHeaders(key, {
        'Content-Type': 'application/json'
      }),
      timeout: 8000
    })
    return res.status >= 200 && res.status < 300
  } catch (err: any) {
    if (isNetworkError(err)) {
      lastReachabilityResult = false
      return false
    }
    const msg = err.response?.data?.message || err.message
    console.warn(`[AutoSync] Patch notice on ${endpoint}:`, msg)
    return false
  }
}

async function deleteSupabase(endpoint: string): Promise<boolean> {
  const { url, key } = getSupabaseConfig()
  try {
    const res = await axios.delete(`${url}/rest/v1/${endpoint}`, {
      headers: buildSupabaseHeaders(key),
      timeout: 8000
    })
    return res.status >= 200 && res.status < 300
  } catch (err: any) {
    if (isNetworkError(err)) {
      lastReachabilityResult = false
      return false
    }
    const msg = err.response?.data?.message || err.message
    console.warn(`[AutoSync] Delete notice on ${endpoint}:`, msg)
    return false
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// FULL CLOUD → LOCAL PULL
// Downloads EVERY row of every business table from Supabase (paginated, so the
// 1000-row API cap never truncates data) and merges it into the local SQLite DB.
//  • Rows with local un-synced changes (sync_status = 'pending') are never overwritten.
//  • Only columns that exist locally are written, so cloud/local schema drift is safe.
//  • All writes run in one transaction per table with a single disk save (fast).
// ─────────────────────────────────────────────────────────────────────────────

const PULL_PAGE_SIZE = 1000

// Dependency order: parents before children.
const PULL_TABLES: Array<{ table: string; conflict: string }> = [
  { table: 'shops', conflict: 'id' },
  { table: 'categories', conflict: 'id' },
  { table: 'users', conflict: 'id' },
  { table: 'suppliers', conflict: 'id' },
  { table: 'customers', conflict: 'id' },
  { table: 'products', conflict: 'id' },
  { table: 'inventory', conflict: 'product_id' },
  { table: 'orders', conflict: 'id' },
  { table: 'order_items', conflict: 'id' },
  { table: 'payments', conflict: 'id' },
  { table: 'stock_movements', conflict: 'id' },
  { table: 'expenses', conflict: 'id' },
  { table: 'cash_sessions', conflict: 'id' },
  { table: 'supplier_payments', conflict: 'id' },
  { table: 'customer_payments', conflict: 'id' },
  { table: 'cake_orders', conflict: 'id' },
  { table: 'stock_batches', conflict: 'id' }
]

let isPullInProgress = false

async function fetchAllCloudRows(url: string, key: string, table: string): Promise<any[]> {
  const rows: any[] = []
  let offset = 0
  // Loop until an empty page – works even if the server's max-rows cap is below PULL_PAGE_SIZE.
  for (let guard = 0; guard < 1000; guard++) {
    const res = await axios.get(
      `${url}/rest/v1/${table}?select=*&order=id.asc&limit=${PULL_PAGE_SIZE}&offset=${offset}`,
      { headers: buildSupabaseHeaders(key), timeout: 20000 }
    )
    const page = Array.isArray(res.data) ? res.data : []
    if (page.length === 0) break
    rows.push(...page)
    offset += page.length
  }
  return rows
}

function getLocalColumns(db: any, table: string): Set<string> {
  try {
    const cols = db.query(`PRAGMA table_info(${table});`) as Array<{ name: string }>
    return new Set(cols.map((c) => c.name))
  } catch (_) {
    return new Set()
  }
}

/** Convert a Supabase row into the shape the local SQLite table expects. */
function normalizeCloudRow(table: string, cloudRow: any): any {
  const row: any = {}
  for (const [k, v] of Object.entries(cloudRow)) {
    if (typeof v === 'boolean') row[k] = v ? 1 : 0
    else if (v !== null && typeof v === 'object') row[k] = JSON.stringify(v)
    else row[k] = v
  }
  row.sync_status = 'synced'
  const today = new Date().toISOString().split('T')[0]

  switch (table) {
    case 'products':
      row.shop_id = row.shop_id || defaultShopId
      row.barcode = row.barcode ? String(row.barcode).trim() : null
      row.item_code = row.item_code || row.barcode || `ITM-${String(row.id).slice(0, 8)}`
      if (row.name) {
        row.name = String(row.name)
          .trim()
          .replace(/\s+/g, ' ')
          .split(' ')
          .map((w) =>
            w
              .split('-')
              .map((part) => (!part || /^\d/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
              .join('-')
          )
          .join(' ')
      }
      break
    case 'inventory':
      row.id = row.id || `inv-${row.product_id}`
      row.shop_id = row.shop_id || defaultShopId
      break
    case 'orders':
      row.shop_id = row.shop_id || defaultShopId
      row.local_id = row.local_id || row.id
      row.status = String(row.status || 'completed').toLowerCase()
      break
    case 'order_items':
      row.product_id = row.product_id || 'deleted-product'
      row.product_name = row.product_name || 'Item'
      break
    case 'payments':
      row.method = String(row.method || 'CASH').toUpperCase()
      break
    case 'stock_movements':
      row.shop_id = row.shop_id || defaultShopId
      row.product_id = row.product_id || 'deleted-product'
      row.type = String(row.type || 'ADJUST').toUpperCase()
      break
    case 'expenses':
      row.shop_id = row.shop_id || defaultShopId
      row.local_id = row.local_id || row.id
      row.description = row.description || 'Expense'
      row.expense_date = String(row.expense_date || row.created_at || today).slice(0, 10)
      break
    case 'cash_sessions':
      row.shop_id = row.shop_id || defaultShopId
      row.session_date = String(row.session_date || row.created_at || today).slice(0, 10)
      break
    case 'cake_orders':
      row.shop_id = row.shop_id || defaultShopId
      row.pickup_date = String(row.pickup_date || today).slice(0, 10)
      break
  }
  return row
}

function buildUpsertSql(table: string, keys: string[], conflict: string, hasSyncStatus: boolean): string {
  const cols = keys.map((k) => `"${k}"`).join(', ')
  const placeholders = keys.map(() => '?').join(', ')
  const updatable = keys.filter((k) => k !== conflict && k !== 'id' && k !== 'created_at')

  if (updatable.length === 0) {
    return `INSERT INTO ${table} (${cols}) VALUES (${placeholders}) ON CONFLICT("${conflict}") DO NOTHING;`
  }

  const setClause = updatable
    .map((k) => {
      if (table === 'products' && k === 'image_path') {
        return `"image_path" = CASE WHEN products.image_path IS NOT NULL AND products.image_path != '' THEN products.image_path ELSE excluded.image_path END`
      }
      if (table === 'products' && k === 'barcode') {
        return `"barcode" = CASE WHEN excluded.barcode IS NOT NULL AND excluded.barcode != '' THEN excluded.barcode ELSE products.barcode END`
      }
      if (table === 'products' && k === 'discount_tiers') {
        return `"discount_tiers" = CASE WHEN excluded.discount_tiers IS NOT NULL AND excluded.discount_tiers != '' THEN excluded.discount_tiers ELSE products.discount_tiers END`
      }
      return `"${k}" = excluded."${k}"`
    })
    .join(', ')

  // Never clobber rows that have local changes still waiting to be pushed ('pending'),
  // or local changes the cloud table refused ('conflict' — the cloud copy is older).
  const guard = hasSyncStatus ? ` WHERE COALESCE(${table}.sync_status, 'pending') NOT IN ('pending', 'conflict')` : ''
  return `INSERT INTO ${table} (${cols}) VALUES (${placeholders}) ON CONFLICT("${conflict}") DO UPDATE SET ${setClause}${guard};`
}

// ─────────────────────────────────────────────────────────────────────────
// SYNC LOCK
// A push (processSyncQueue) and a pull (pullCloudCatalog) must never overlap.
// Otherwise this happens: the pull downloads the OLD product from the cloud,
// meanwhile the push uploads the user's edit and marks the local row 'synced',
// then the pull writes the old copy over it (its guard only protects 'pending'
// rows). Login fires several syncs at once, so edits were lost after re-login.
// ─────────────────────────────────────────────────────────────────────────
let syncLock: Promise<void> = Promise.resolve()
function withSyncLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = syncLock.then(fn, fn)
  syncLock = run.then(() => {}, () => {})
  return run
}

function pullCloudCatalog(): Promise<{ success: boolean; tables: Record<string, { cloud: number; merged: number; skipped: number }>; error?: string }> {
  return withSyncLock(pullCloudCatalogUnlocked)
}

async function pullCloudCatalogUnlocked(): Promise<{ success: boolean; tables: Record<string, { cloud: number; merged: number; skipped: number }>; error?: string }> {
  const summary: Record<string, { cloud: number; merged: number; skipped: number }> = {}
  if (isPullInProgress) return { success: true, tables: summary }
  isPullInProgress = true

  try {
    const isOnline = await checkCloudReachability()
    if (!isOnline) {
      console.log('[CloudPull] Cloud is offline or unreachable. Operating in local offline-first mode.')
      return { success: true, tables: summary }
    }

    const { url, key } = getSupabaseConfig()
    const db = await getDatabase()

    for (const { table, conflict } of PULL_TABLES) {
      let cloudRows: any[] = []
      try {
        cloudRows = await fetchAllCloudRows(url, key, table)
      } catch (fetchErr: any) {
        if (isNetworkError(fetchErr)) {
          console.log('[CloudPull] Network disconnected during pull. Deferring to local mode.')
          break
        }
        console.warn(`[CloudPull] Could not fetch ${table}:`, fetchErr?.message || fetchErr)
        continue
      }

      const localCols = getLocalColumns(db, table)
      if (localCols.size === 0) continue
      const hasSyncStatus = localCols.has('sync_status')

      let merged = 0
      let skipped = 0

      db.batch((exec) => {
        for (const cloudRow of cloudRows) {
          const row = normalizeCloudRow(table, cloudRow)
          const keys = Object.keys(row).filter((k) => localCols.has(k) && row[k] !== undefined)
          if (keys.length === 0) continue

          try {
            exec(buildUpsertSql(table, keys, conflict, hasSyncStatus), keys.map((k) => row[k]))
            merged++
          } catch (_) {
            // A different UNIQUE key collided (e.g. same product item_code / order_no under
            // a different id). For products, merge into the existing local record instead.
            if (table === 'products') {
              try {
                const match = db.queryOne<{ id: string }>(
                  `SELECT id FROM products
                   WHERE (shop_id = ? OR shop_id IS NULL)
                     AND ((item_code = ? AND item_code != '') OR (? IS NOT NULL AND barcode = ?))
                   LIMIT 1;`,
                  [row.shop_id, row.item_code, row.barcode, row.barcode]
                )
                if (match?.id) {
                  const retryRow = { ...row, id: match.id }
                  exec(buildUpsertSql(table, keys, conflict, hasSyncStatus), keys.map((k) => retryRow[k]))
                  merged++
                  continue
                }
              } catch (_) {}
            } else if (table === 'cash_sessions') {
              try {
                const match = db.queryOne<{ id: string; sync_status?: string; created_at?: string }>(
                  `SELECT id, sync_status, created_at FROM cash_sessions
                   WHERE session_date = ? AND terminal_id = ?
                   LIMIT 1;`,
                  [row.session_date, row.terminal_id || 'T1']
                )
                if (match?.id && match.sync_status !== 'pending') {
                  const cloudStamp = String(row.updated_at || row.created_at || '')
                  const localStamp = String(match.created_at || '')
                  if (!localStamp || cloudStamp >= localStamp) {
                    exec(`DELETE FROM cash_sessions WHERE id = ?;`, [match.id])
                    exec(buildUpsertSql(table, keys, conflict, hasSyncStatus), keys.map((k) => row[k]))
                    merged++
                    continue
                  }
                }
              } catch (_) {}
            } else if (table === 'users' && row.email) {
              try {
                const match = db.queryOne<{ id: string }>(
                  `SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1;`,
                  [row.email]
                )
                if (match?.id) {
                  const retryRow = { ...row, id: match.id }
                  exec(buildUpsertSql(table, keys, conflict, hasSyncStatus), keys.map((k) => retryRow[k]))
                  merged++
                  continue
                }
              } catch (_) {}
            } else if (table === 'categories' && row.name) {
              try {
                const match = db.queryOne<{ id: string }>(
                  `SELECT id FROM categories WHERE (shop_id = ? OR shop_id IS NULL) AND LOWER(name) = LOWER(?) LIMIT 1;`,
                  [row.shop_id || defaultShopId, row.name]
                )
                if (match?.id) {
                  const retryRow = { ...row, id: match.id }
                  exec(buildUpsertSql(table, keys, conflict, hasSyncStatus), keys.map((k) => retryRow[k]))
                  merged++
                  continue
                }
              } catch (_) {}
            } else if (table === 'orders' && row.order_no) {
              try {
                const match = db.queryOne<{ id: string; sync_status?: string }>(
                  `SELECT id, sync_status FROM orders WHERE order_no = ? LIMIT 1;`,
                  [row.order_no]
                )
                if (match?.id && match.sync_status !== 'pending') {
                  const retryRow = { ...row, id: match.id }
                  exec(buildUpsertSql(table, keys, conflict, hasSyncStatus), keys.map((k) => retryRow[k]))
                  merged++
                  continue
                }
              } catch (_) {}
            }
            // Otherwise the record already exists locally under another key – keep local copy.
            skipped++
          }
        }
      })

      summary[table] = { cloud: cloudRows.length, merged, skipped }
    }

    await syncUserNamesUnlocked(db)

    // Keep display names the owner set in Settings even if the cloud still has an old name
    try {
      const overrides = db.query<{ key: string; value: string }>(
        `SELECT key, value FROM settings WHERE key LIKE 'user_name_override:%';`
      )
      if (overrides && overrides.length > 0) {
        db.batch((exec) => {
          for (const o of overrides) {
            const userId = String(o.key).slice('user_name_override:'.length)
            if (userId && o.value) exec(`UPDATE users SET name = ? WHERE id = ?;`, [o.value, userId])
          }
        })
      }
    } catch (_) {}

    db.save()
    const totals = Object.entries(summary).map(([t, s]) => `${t}=${s.merged}/${s.cloud}`).join(', ')
    console.log(`[CloudPull] 📥 Full Supabase → Local merge complete: ${totals}`)
    return { success: true, tables: summary }
  } catch (err: any) {
    // Offline or network unreachable – continue smoothly offline
    return { success: false, tables: summary, error: err?.message || String(err) }
  } finally {
    isPullInProgress = false
  }
}

let debounceTimer: NodeJS.Timeout | null = null

export function countPendingDatabaseUpdates(db: any): number {
  try {
    let invPending = 0
    try {
      const invRes = db.queryOne(`SELECT COUNT(*) AS cnt FROM inventory WHERE sync_status = 'pending' OR sync_status IS NULL;`) as { cnt: number } | undefined
      invPending = invRes?.cnt || 0
    } catch (_) {}

    const res = db.queryOne(`
      SELECT (
        (SELECT COUNT(*) FROM sync_queue WHERE status = 'pending') +
        (SELECT COUNT(*) FROM products WHERE sync_status = 'pending' OR sync_status IS NULL) +
        (SELECT COUNT(*) FROM orders WHERE sync_status = 'pending' OR sync_status IS NULL) +
        (SELECT COUNT(*) FROM stock_movements WHERE sync_status = 'pending' OR sync_status IS NULL) +
        (SELECT COUNT(*) FROM expenses WHERE sync_status = 'pending' OR sync_status IS NULL) +
        (SELECT COUNT(*) FROM suppliers WHERE sync_status = 'pending' OR sync_status IS NULL) +
        (SELECT COUNT(*) FROM cash_sessions WHERE sync_status = 'pending' OR sync_status IS NULL) +
        (SELECT COUNT(*) FROM customers WHERE sync_status = 'pending' OR sync_status IS NULL) +
        (SELECT COUNT(*) FROM supplier_payments WHERE sync_status = 'pending' OR sync_status IS NULL) +
        (SELECT COUNT(*) FROM customer_payments WHERE sync_status = 'pending' OR sync_status IS NULL) +
        (SELECT COUNT(*) FROM cake_orders WHERE sync_status = 'pending' OR sync_status IS NULL) +
        (SELECT COUNT(*) FROM stock_batches WHERE sync_status = 'pending' OR sync_status IS NULL)
      ) AS cnt;
    `) as { cnt: number } | undefined
    return (res?.cnt || 0) + invPending
  } catch (_) {
    return 0
  }
}

export const syncService = {
  getCloudConfig: async (): Promise<{ url: string; anonKey: string; isReachable: boolean }> => {
    await loadSavedSupabaseConfigFromDb()
    const { url, key } = getSupabaseConfig()
    const isReachable = await checkCloudReachability()
    return { url, anonKey: key, isReachable }
  },

  saveCloudConfig: async (params: { url: string; anonKey: string; resyncAll?: boolean }): Promise<{ success: boolean; message: string; syncedCount?: number }> => {
    const cleanUrl = (params.url || '').trim().replace(/\/$/, '')
    const cleanKey = (params.anonKey || '').trim()

    if (!cleanUrl || !cleanUrl.startsWith('https://')) {
      return { success: false, message: 'Please enter a valid Supabase Project URL starting with https://' }
    }
    if (!cleanKey || cleanKey.length < 20) {
      return { success: false, message: 'Please enter a valid Supabase Anon / Public API Key' }
    }

    const db = await getDatabase()
    const previousUrl = getSupabaseConfig().url
    const urlChanged = previousUrl !== cleanUrl

    // 1. Update in-memory runtime config
    runtimeSupabaseUrl = cleanUrl
    runtimeSupabaseKey = cleanKey
    process.env.VITE_SUPABASE_URL = cleanUrl
    process.env.VITE_SUPABASE_ANON_KEY = cleanKey

    // 2. Persist to SQLite settings table
    try {
      db.run(
        `INSERT INTO settings (id, shop_id, key, value, updated_at)
         VALUES ('cfg-supabase-url', ?, 'supabase_url', ?, datetime('now'))
         ON CONFLICT(shop_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now');`,
        [defaultShopId, cleanUrl]
      )
      db.run(
        `INSERT INTO settings (id, shop_id, key, value, updated_at)
         VALUES ('cfg-supabase-key', ?, 'supabase_anon_key', ?, datetime('now'))
         ON CONFLICT(shop_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now');`,
        [defaultShopId, cleanKey]
      )
    } catch (_) {
      try {
        db.run(`DELETE FROM settings WHERE key IN ('supabase_url', 'supabase_anon_key');`)
        db.run(`INSERT INTO settings (id, shop_id, key, value) VALUES ('cfg-supabase-url', ?, 'supabase_url', ?);`, [defaultShopId, cleanUrl])
        db.run(`INSERT INTO settings (id, shop_id, key, value) VALUES ('cfg-supabase-key', ?, 'supabase_anon_key', ?);`, [defaultShopId, cleanKey])
      } catch (_) {}
    }

    // 3. Also write to .env so Vite renderer and future restarts read the new credentials
    try {
      const targetEnvDirs = [
        process.cwd(),
        path.join(process.cwd(), 'CakeShopPOS'),
        path.resolve(__dirname, '../..')
      ]
      for (const dir of targetEnvDirs) {
        if (fs.existsSync(path.join(dir, 'package.json'))) {
          const envContent = [
            `# Supabase Cloud Configuration`,
            `VITE_SUPABASE_URL=${cleanUrl}`,
            `VITE_SUPABASE_ANON_KEY=${cleanKey}`,
            ``
          ].join('\n')
          fs.writeFileSync(path.join(dir, '.env'), envContent, 'utf8')
        }
      }
    } catch (_) {}

    // 4. Reset reachability cache and test new connection
    lastReachabilityCheck = 0
    lastReachabilityResult = null
    const reachable = await checkCloudReachability()

    // 5. If switching to a new Supabase project or resyncAll is requested, mark all local records pending so they push to the new database
    if (params.resyncAll !== false || urlChanged) {
      const tablesToResync = [
        'suppliers',
        'products',
        'inventory',
        'orders',
        'stock_movements',
        'expenses',
        'cash_sessions',
        'customers',
        'supplier_payments',
        'customer_payments',
        'cake_orders',
        'stock_batches'
      ]
      for (const tbl of tablesToResync) {
        try {
          db.run(`UPDATE ${tbl} SET sync_status = 'pending';`)
        } catch (_) {}
      }
    }

    db.save()

    if (!reachable) {
      return {
        success: true,
        message: 'Supabase credentials saved! Cloud server is currently unreachable or offline — data will automatically sync once connected.'
      }
    }

    // 6. Trigger immediate push-first then pull sync to the Supabase account
    const syncRes = await syncService.processSyncQueue()
    await pullCloudCatalog().catch(() => {})
    return {
      success: true,
      message: `Connected to ${cleanUrl} and synced ${syncRes.count || 0} records!`,
      syncedCount: syncRes.count || 0
    }
  },

  getSetupSql: async (): Promise<string> => {
    const candidatePaths = [
      path.resolve(process.cwd(), '../database/schema.sql'),
      path.resolve(process.cwd(), 'database/schema.sql'),
      path.resolve(__dirname, '../../../database/schema.sql'),
      path.resolve(__dirname, '../../database/schema.sql')
    ]
    for (const p of candidatePaths) {
      if (fs.existsSync(p)) {
        try {
          return fs.readFileSync(p, 'utf8')
        } catch (_) {}
      }
    }
    return '-- database/schema.sql not found in workspace'
  },

  /**
   * Trigger an immediate event-driven sync when a database mutation occurs (insert, update, delete).
   * Debounces multiple fast sequential updates (e.g. order + items + payment).
   */
  triggerSync: (delayMs = 350) => {
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      syncService.processSyncQueue().catch((err) => {
        console.warn('[AutoSync] Triggered sync notice:', err?.message || err)
      })
    }, delayMs)
  },

  startBackgroundSync: (getApiUrl?: () => string) => {
    if (syncInterval) {
      clearInterval(syncInterval)
      syncInterval = null
    }

    console.log(`[SyncService] Event-Driven Cloud Sync Engine active (syncs strictly when database updates occur).`)

    // Initial single bidirectional check on application startup: Push local pending first, then Pull cloud updates
    setTimeout(async () => {
      await loadSavedSupabaseConfigFromDb()
      await syncService.processSyncQueue(getApiUrl?.()).catch(() => {})
      await pullCloudCatalog().catch(() => {})
    }, 2500)
  },

  stopBackgroundSync: () => {
    if (syncInterval) {
      clearInterval(syncInterval)
      syncInterval = null
    }
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  },

  pullCatalogNow: () => pullCloudCatalog(),

  syncUserNames: (): Promise<boolean> => withSyncLock(async () => {
    if (!(await checkCloudReachability())) return false
    return syncUserNamesUnlocked(await getDatabase())
  }),

  // Runs under the sync lock so a push never overlaps a cloud pull (see withSyncLock).
  processSyncQueue: (apiUrl?: string): Promise<{ success: boolean; count?: number; error?: string }> => withSyncLock(async () => {
    if (isSyncInProgress) {
      return { success: true, count: 0 }
    }

    const db = await getDatabase()

    // ─────────────────────────────────────────────────────────────────────────
    // ZERO-TRAFFIC GUARD:
    // Only connect or sync with Supabase Cloud if there are actual pending updates!
    // ─────────────────────────────────────────────────────────────────────────
    const pendingCount = countPendingDatabaseUpdates(db)
    if (pendingCount === 0) {
      return { success: true, count: 0 }
    }

    const isOnline = await checkCloudReachability()
    if (!isOnline) {
      return { success: false, error: 'Offline' }
    }

    isSyncInProgress = true
    try {
      if (apiUrl) {
        axios.post(`${apiUrl}/api/sync/trigger`, {}, { timeout: 3000 }).catch(() => {})
      }

      let totalSynced = 0

      // =========================================================================
      // 0. ENSURE TENANT & SHOPS ANCHORS EXIST IN SUPABASE (Vital for new Supabase accounts)
      // =========================================================================
      try {
        await postSupabase('tenants', [{
          id: defaultTenantId,
          name: 'Nexzt POS',
          plan: 'pro',
          is_active: true
        }])
        const localShops = db.query<any>(`SELECT * FROM shops;`)
        if (localShops && localShops.length > 0) {
          const shopPayload = localShops.map((sh) => ({
            id: toValidUuid(sh.id) || defaultShopId,
            tenant_id: defaultTenantId,
            name: sh.name || 'Main Store',
            branch_code: sh.branch_code || 'B1',
            address: sh.address || null,
            phone: sh.phone || null,
            email: sh.email || null,
            currency: sh.currency || 'LKR',
            receipt_footer: sh.receipt_footer || null,
            is_active: sh.is_active !== 0
          }))
          await postSupabase('shops', shopPayload)
        }
        // Get newer names first, so this device never uploads an old one
        await syncUserNamesUnlocked(db)
        const localUsers = db.query<any>(`SELECT * FROM users;`)
        if (localUsers && localUsers.length > 0) {
          const userPayload = localUsers
            .map((u) => {
              const uid = toValidUuid(u.id)
              if (!uid) return null
              return {
                id: uid,
                tenant_id: defaultTenantId,
                shop_id: toValidUuid(u.shop_id) || defaultShopId,
                name: u.name || 'Staff',
                email: u.email || null,
                pin_hash: u.pin_hash || 'default',
                password_hash: u.password_hash || null,
                role: u.role || 'cashier',
                is_active: u.is_active !== 0
              }
            })
            .filter(Boolean)
          if (userPayload.length > 0) {
            await postSupabase('users', userPayload).catch(() => {})
          }
        }
      } catch (_) {}

      // =========================================================================
      // 1. DIRECT SYNC: Suppliers (Sync FIRST so expenses/movements can reference)
      // =========================================================================
      const pendingSuppliers = db.query<any>(
        `SELECT * FROM suppliers WHERE sync_status = 'pending' OR sync_status IS NULL LIMIT 50;`
      )
      if (pendingSuppliers && pendingSuppliers.length > 0) {
        for (const sup of pendingSuppliers) {
          try {
            const validId = toValidUuid(sup.id) || sup.id
            // Supabase suppliers table: id, name, phone, contact_person, email, address, notes, is_active, created_at
            // NOTE: suppliers table has NO tenant_id / shop_id columns.
            const supPayload = {
              id: validId,
              name: sup.name,
              phone: sup.phone || null,
              contact_person: sup.contact_person || null,
              email: sup.email || null,
              address: sup.address || null,
              notes: sup.notes || null,
              is_active: sup.is_active !== 0
            }

            // 1. Try to post directly to 'suppliers' table
            // NOTE: If Supabase RLS blocks anon writes (code 42501), we gracefully
            //       fall through and still mirror to sync_queue below.
            let directOk = false
            let queueOk = false
            try {
              directOk = await postSupabase('suppliers', [supPayload])
              console.log(`[AutoSync] ✅ Synced Supplier "${sup.name}" directly to Supabase.`)
            } catch (supErr: any) {
              const code = supErr.message?.match(/42501|RLS|security policy/i)
              if (code) {
                console.warn(`[AutoSync] ⚠️ Supplier "${sup.name}" blocked by RLS – stored in sync_queue instead.`)
              } else {
                console.warn(`[AutoSync] ⚠️ Supplier direct post notice: ${supErr.message}`)
              }
            }

            // 2. Always mirror rich payload into sync_queue (guaranteed cloud persistence)
            try {
              queueOk = await postSupabase('sync_queue', [{
                table_name: 'suppliers',
                operation: 'UPSERT',
                record_id: validId,
                payload: supPayload,
                status: 'synced',
                created_at: new Date().toISOString()
              }])
            } catch (qErr: any) {
              console.warn('[AutoSync] sync_queue supplier mirror notice:', qErr.message)
            }

            if (directOk || queueOk) {
              // If only the cloud table not updated (only the sync_queue mirror worked): mark 'conflict', not 'synced', so the next cloud pull cannot overwrite the local edit with the cloud's old copy.
              db.run(`UPDATE suppliers SET sync_status = ? WHERE id = ?;`, [directOk ? 'synced' : 'conflict', sup.id])
              db.run(`UPDATE sync_queue SET status = 'synced', synced_at = datetime('now') WHERE table_name = 'suppliers' AND record_id = ?;`, [sup.id])
              totalSynced++
            }
          } catch (supErr: any) {
            console.error(`[AutoSync] ❌ Could not sync Supplier "${sup.name}":`, supErr.message)
          }
        }
      }

      // =========================================================================
      // 2. DIRECT SYNC: Categories in SQLite (Sync FIRST for FKs)
      // =========================================================================
      const allCategories = db.query<any>(`SELECT * FROM categories;`)
      if (allCategories && allCategories.length > 0) {
        const catPayload = allCategories.map((c) => ({
          id: toValidUuid(c.id)!,
          tenant_id: defaultTenantId,
          shop_id: defaultShopId,
          name: c.name,
          code_prefix: c.code_prefix || 'CAT',
          color: c.color || '#6366f1',
          icon: c.icon || 'cake',
          sort_order: c.sort_order || 0,
          is_active: c.is_active !== 0
        }))
        try {
          await postSupabase('categories', catPayload)
        } catch (catErr: any) {
          console.warn('[AutoSync] Categories sync notice:', catErr.message)
        }
      }

      // Helper: Push a single product with progressive schema/FK/unique fallback
      const syncSingleProduct = async (p: any): Promise<{ ok: boolean; validId: string }> => {
        const validId = toValidUuid(p.id)!
        const pShopId = toValidUuid(p.shop_id) || defaultShopId
        const row: any = {
          id: validId,
          tenant_id: defaultTenantId,
          shop_id: pShopId,
          category_id: toValidUuid(p.category_id),
          item_code: p.item_code || p.barcode || ('ITM-' + Date.now().toString().slice(-6)),
          name: p.name,
          description: p.description || '',
          price: Number(p.price) || 0,
          cost_price: p.cost_price ? Number(p.cost_price) : null,
          barcode: p.barcode ? String(p.barcode).trim() : null,
          image_path: p.image_path && !String(p.image_path).startsWith('data:') ? p.image_path : null,
          unit: p.unit || 'pcs',
          track_inventory: p.track_inventory === 1 || p.track_inventory === true,
          is_active: p.is_active !== undefined ? (p.is_active ? true : false) : true,
          discount_type: p.discount_type || 'none',
          discount_value: Number(p.discount_value) || 0,
          discount_min_qty: Number(p.discount_min_qty) || 1,
          discount_label: p.discount_label || null,
          discount_tiers: p.discount_tiers || '[]',
          price_variants: p.price_variants || '[]',
          sync_status: 'synced'
        }

        let directOk = false
        let queueOk = false
        let workingRow: any = { ...row }

        for (let attempt = 0; attempt < 5; attempt++) {
          try {
            directOk = await postSupabase('products', [workingRow])
            if (directOk) break
          } catch (postErr: any) {
            const errMsg = postErr.message || ''
            if (errMsg.includes('price_variants') && 'price_variants' in workingRow) {
              const { price_variants: _pv, ...rest } = workingRow
              workingRow = rest
              continue
            }
            if (errMsg.includes('discount_tiers') && 'discount_tiers' in workingRow) {
              const { discount_tiers: _dt, ...rest } = workingRow
              workingRow = rest
              continue
            }
            if (errMsg.includes('discount_') && ('discount_type' in workingRow || 'discount_value' in workingRow)) {
              const { discount_type, discount_value, discount_min_qty, discount_label, discount_tiers, ...rest } = workingRow
              workingRow = rest
              continue
            }
            if ((errMsg.includes('23503') || errMsg.includes('foreign key') || errMsg.includes('category')) && workingRow.category_id !== null) {
              workingRow = { ...workingRow, category_id: null }
              continue
            }
            if (errMsg.includes('barcode') && workingRow.barcode !== null) {
              workingRow = { ...workingRow, barcode: null }
              continue
            }
            if (errMsg.includes('item_code') || errMsg.includes('23505') || errMsg.includes('duplicate key')) {
              const uniqueCode = `${workingRow.item_code}-${Math.floor(100 + Math.random() * 900)}`
              workingRow = { ...workingRow, item_code: uniqueCode }
              try {
                db.run(`UPDATE products SET item_code = ? WHERE id = ?;`, [uniqueCode, p.id])
              } catch (_) {}
              continue
            }
            console.warn(`[AutoSync] Product direct post notice for "${p.name}":`, errMsg)
            break
          }
        }

        // Always mirror to Supabase sync_queue
        try {
          queueOk = await postSupabase('sync_queue', [{
            table_name: 'products',
            operation: 'UPSERT',
            record_id: validId,
            payload: workingRow,
            status: 'synced',
            created_at: new Date().toISOString()
          }])
        } catch (_) {}

        if (directOk || queueOk) {
          // 'synced' only when the cloud products row really holds this edit. If the
          // direct write failed, or had to drop the category/barcode to get through,
          // the cloud table not updated (only the sync_queue mirror worked): mark 'conflict', not 'synced', so the next cloud pull cannot overwrite the local edit with the cloud's old copy.
          const fullyInCloud = directOk && workingRow.category_id === row.category_id && workingRow.barcode === row.barcode
          const nextStatus = fullyInCloud ? 'synced' : 'conflict'
          if (p.id !== validId) {
            db.run(`UPDATE products SET id = ?, sync_status = ?, updated_at = datetime('now') WHERE id = ?;`, [validId, nextStatus, p.id])
            db.run(`UPDATE inventory SET product_id = ?, sync_status = 'pending' WHERE product_id = ?;`, [validId, p.id])
          } else {
            db.run(`UPDATE products SET sync_status = ?, updated_at = datetime('now') WHERE id = ?;`, [nextStatus, p.id])
          }
          db.run(`UPDATE sync_queue SET status = 'synced', synced_at = datetime('now') WHERE table_name = 'products' AND record_id = ?;`, [p.id])
          console.log(`[AutoSync] ✅ Mirrored Product "${p.name}" (${workingRow.item_code}) to Supabase Cloud (direct=${directOk}).`)
          return { ok: true, validId }
        }
        return { ok: false, validId }
      }

      // =========================================================================
      // 3. DIRECT SYNC: Any pending products in SQLite
      // =========================================================================
      const pendingProducts = db.query<any>(
        `SELECT * FROM products WHERE sync_status = 'pending' OR sync_status IS NULL LIMIT 50;`
      )

      if (pendingProducts && pendingProducts.length > 0) {
        for (const p of pendingProducts) {
          try {
            const res = await syncSingleProduct(p)
            if (res.ok) totalSynced++
          } catch (singleErr: any) {
            console.error(`[AutoSync] ❌ Product sync error for "${p.name}":`, singleErr.message)
          }
        }
      }

      // =========================================================================
      // 4. DIRECT SYNC: Any pending orders in SQLite
      // =========================================================================
      const pendingOrders = db.query<any>(
        `SELECT * FROM orders WHERE sync_status = 'pending' OR sync_status IS NULL LIMIT 50;`
      )

      if (pendingOrders && pendingOrders.length > 0) {
        for (const o of pendingOrders) {
          try {
            const orderId = toValidUuid(o.id) || o.id
            const orderRow: any = {
              id: orderId,
              shop_id: toValidUuid(o.shop_id) || defaultShopId,
              order_no: o.order_no,
              terminal_id: o.terminal_id || 'T1',
              cashier_id: resolveExistingUserUuid(db, o.cashier_id),
              cashier_name: o.cashier_name || 'Cashier',
              subtotal: Number(o.subtotal) || 0,
              discount_type: o.discount_type || 'fixed',
              discount_amount: Number(o.discount_amount) || 0,
              tax_amount: Number(o.tax_amount) || 0,
              total_amount: Number(o.total_amount) || 0,
              status: o.status || 'completed',
              note: o.note || null,
              customer_id: toValidUuid(o.customer_id),
              customer_name: o.customer_name || null,
              customer_phone: o.customer_phone || null,
              is_credit: o.is_credit === 1 || o.is_credit === true,
              credit_amount: Number(o.credit_amount) || 0,
              local_id: o.local_id || orderId,
              sync_status: 'synced',
              created_at: o.created_at || new Date().toISOString()
            }

            try {
              await postSupabase('orders', [orderRow])
            } catch (postErr: any) {
              const errMsg = postErr.message || ''
              if (errMsg.includes('is_credit') || errMsg.includes('credit_amount') || errMsg.includes('customer_id')) {
                const { customer_id, customer_name, customer_phone, is_credit, credit_amount, ...baseOrderRow } = orderRow
                await postSupabase('orders', [baseOrderRow])
              } else if (errMsg.includes('orders_shop_id_order_no_key') || errMsg.includes('23505') || errMsg.includes('duplicate key')) {
                const disambiguatedOrderNo = `${orderRow.order_no}-${Math.floor(100 + Math.random() * 900)}`
                orderRow.order_no = disambiguatedOrderNo
                db.run(`UPDATE orders SET order_no = ? WHERE id = ?;`, [disambiguatedOrderNo, o.id])
                await postSupabase('orders', [orderRow])
              } else if (errMsg.includes('cashier') || errMsg.includes('23503') || errMsg.includes('foreign key')) {
                orderRow.cashier_id = null
                await postSupabase('orders', [orderRow])
              } else {
                throw postErr
              }
            }

            const orderShopId = toValidUuid(o.shop_id) || defaultShopId
            const orderItems = db.query<any>(`SELECT * FROM order_items WHERE order_id = ?;`, [o.id])
            if (orderItems && orderItems.length > 0) {
              const itemPayload = orderItems.map((i) => ({
                id: toValidUuid(i.id) || undefined,
                shop_id: orderShopId,
                order_id: orderId,
                product_id: toValidUuid(i.product_id),
                product_name: i.product_name || 'Item',
                item_code: i.item_code || null,
                unit_price: Number(i.unit_price) || 0,
                cost_price: i.cost_price ? Number(i.cost_price) : null,
                quantity: Number(i.quantity) || 1,
                discount: Number(i.discount) || 0,
                subtotal: Number(i.subtotal) || 0
              }))

              try {
                await postSupabase('order_items', itemPayload)
              } catch (itemErr: any) {
                if (itemErr.message?.includes('23503') || itemErr.message?.includes('foreign key')) {
                  const fallbackItems = itemPayload.map((it) => ({ ...it, product_id: null }))
                  await postSupabase('order_items', fallbackItems)
                }
              }
            }

            const payments = db.query<any>(`SELECT * FROM payments WHERE order_id = ?;`, [o.id])
            if (payments && payments.length > 0) {
              const payPayload = payments.map((p) => ({
                id: toValidUuid(p.id) || undefined,
                shop_id: orderShopId,
                order_id: orderId,
                method: (p.method || 'CASH').toUpperCase(),
                amount: Number(p.amount) || 0,
                cash_given: p.cash_given ? Number(p.cash_given) : null,
                change_given: p.change_given ? Number(p.change_given) : null,
                reference_no: p.reference_no || null,
                created_at: p.created_at || new Date().toISOString()
              }))
              try {
                await postSupabase('payments', payPayload)
              } catch (_) {}
            }

            db.run(`UPDATE orders SET sync_status = 'synced' WHERE id = ?;`, [o.id])
            db.run(`UPDATE sync_queue SET status = 'synced', synced_at = datetime('now') WHERE record_id = ? OR record_id = ?;`, [o.id, o.local_id])
            totalSynced++
            console.log(`[AutoSync] 🚀 Successfully synced Order #${orderRow.order_no} to Supabase Cloud!`)
          } catch (ordErr: any) {
            console.warn('[AutoSync] Order sync notice:', ordErr.response?.data?.message || ordErr.message)
          }
        }
      }

      // =========================================================================
      // 5. DIRECT SYNC: Stock Movements (with Supplier and Invoice details)
      // =========================================================================
      const pendingStock = db.query<any>(
        `SELECT * FROM stock_movements WHERE sync_status = 'pending' OR sync_status IS NULL LIMIT 50;`
      )

      if (pendingStock && pendingStock.length > 0) {
        for (const s of pendingStock) {
          try {
            const movId = toValidUuid(s.id) || s.id
            const sShopId = toValidUuid(s.shop_id) || defaultShopId
            let richNote = s.note || ''
            if (s.supplier_name && !richNote.includes(s.supplier_name)) {
              richNote = `[Supplier: ${s.supplier_name}] ` + richNote
            }
            if (s.invoice_no && !richNote.includes(s.invoice_no)) {
              richNote += ` [Inv: ${s.invoice_no}]`
            }
            if (s.total_cost && Number(s.total_cost) > 0) {
              richNote += ` [Total: Rs. ${s.total_cost}]`
            }

            const movRow: any = {
              id: movId,
              shop_id: sShopId,
              product_id: toValidUuid(s.product_id),
              type: s.type || 'SALE',
              quantity: Number(s.quantity) || 0,
              quantity_before: Number(s.quantity_before) || 0,
              quantity_after: Number(s.quantity_after) || 0,
              note: richNote.trim() || null,
              cost_per_unit: s.cost_per_unit ? Number(s.cost_per_unit) : null,
              done_by: resolveExistingUserUuid(db, s.done_by),
              local_id: s.local_id || s.id,
              sync_status: 'synced'
            }

            let directOk = false
            let queueOk = false
            try {
              directOk = await postSupabase('stock_movements', [movRow])
            } catch (movPostErr: any) {
              const errMsg = movPostErr.message || ''
              if (errMsg.includes('23503') || errMsg.includes('foreign key')) {
                // Ensure parent product exists in Supabase first, and clear done_by if needed
                try {
                  const parentProd = db.queryOne<any>(`SELECT * FROM products WHERE id = ? LIMIT 1;`, [s.product_id])
                  if (parentProd) {
                    await syncSingleProduct(parentProd)
                  }
                } catch (_) {}
                try {
                  directOk = await postSupabase('stock_movements', [{ ...movRow, done_by: null }])
                } catch (retryErr: any) {
                  console.warn('[AutoSync] stock_movements retry notice:', retryErr.message)
                }
              } else {
                console.warn('[AutoSync] stock_movements direct post notice:', errMsg)
              }
            }

            // Also mirror rich payload into Supabase sync_queue
            try {
              queueOk = await postSupabase('sync_queue', [{
                table_name: 'stock_movements',
                operation: 'UPSERT',
                record_id: movId,
                payload: {
                  id: movId,
                  shop_id: sShopId,
                  product_id: s.product_id,
                  type: s.type,
                  quantity: s.quantity,
                  quantity_before: s.quantity_before,
                  quantity_after: s.quantity_after,
                  supplier_id: s.supplier_id || null,
                  supplier_name: s.supplier_name || null,
                  total_cost: s.total_cost || null,
                  invoice_no: s.invoice_no || null,
                  payment_method: s.payment_method || 'CASH',
                  note: s.note,
                  created_at: s.created_at
                },
                status: 'synced',
                created_at: new Date().toISOString()
              }])
            } catch (_) {}

            if (directOk || queueOk) {
              db.run(`UPDATE stock_movements SET sync_status = 'synced' WHERE id = ?;`, [s.id])
              db.run(`UPDATE sync_queue SET status = 'synced', synced_at = datetime('now') WHERE table_name = 'stock_movements' AND record_id = ?;`, [s.id])
              totalSynced++
            }
          } catch (_) {}
        }
      }

      // =========================================================================
      // 6. DIRECT SYNC: Inventory Stock Levels (Chunked + Per-Row FK Recovery)
      // =========================================================================
      const invRecords = db.query<any>(`
        SELECT i.*, p.shop_id as prod_shop_id FROM inventory i
        INNER JOIN products p ON p.id = i.product_id
        WHERE i.sync_status = 'pending' OR i.sync_status IS NULL
        LIMIT 200;
      `)
      if (invRecords && invRecords.length > 0) {
        // Deduplicate by (shop_id, product_id) so Postgres ON CONFLICT never hits 21000
        const dedupedMap = new Map<string, { localProductId: string; payload: any }>()
        for (const i of invRecords) {
          const pId = toValidUuid(i.product_id)
          if (!pId) continue
          const invShopId = toValidUuid(i.shop_id || i.prod_shop_id) || defaultShopId
          const key = `${invShopId}:${pId}`
          dedupedMap.set(key, {
            localProductId: i.product_id,
            payload: {
              shop_id: invShopId,
              product_id: pId,
              quantity: Number(i.quantity) || 0,
              min_quantity: Number(i.min_quantity) || 5,
              updated_at: i.updated_at || new Date().toISOString()
            }
          })
        }

        const invItems = Array.from(dedupedMap.values())
        const CHUNK_SIZE = 25
        for (let idx = 0; idx < invItems.length; idx += CHUNK_SIZE) {
          const chunk = invItems.slice(idx, idx + CHUNK_SIZE)
          try {
            const ok = await postSupabase('inventory?on_conflict=shop_id,product_id', chunk.map((c) => c.payload))
            if (ok) {
              for (const item of chunk) {
                db.run(`UPDATE inventory SET sync_status = 'synced' WHERE product_id = ?;`, [item.localProductId])
              }
              totalSynced += chunk.length
              continue
            }
          } catch (chunkErr: any) {
            console.warn('[AutoSync] Inventory chunk failed, falling back to per-row sync:', chunkErr.message)
          }

          // Per-row fallback so one bad FK never blocks the rest of inventory
          for (const item of chunk) {
            let rowOk = false
            try {
              rowOk = await postSupabase('inventory?on_conflict=shop_id,product_id', [item.payload])
            } catch (rowErr: any) {
              const errMsg = rowErr.message || ''
              if (errMsg.includes('23503') || errMsg.includes('foreign key')) {
                // Parent product missing in Supabase — push parent product first, then retry inventory
                try {
                  const parentProd = db.queryOne<any>(`SELECT * FROM products WHERE id = ? LIMIT 1;`, [item.localProductId])
                  if (parentProd) {
                    const pRes = await syncSingleProduct(parentProd)
                    if (pRes.ok) {
                      rowOk = await postSupabase('inventory?on_conflict=shop_id,product_id', [{
                        ...item.payload,
                        product_id: pRes.validId
                      }])
                    }
                  }
                } catch (retryErr: any) {
                  console.warn(`[AutoSync] Inventory per-row retry failed for ${item.localProductId}:`, retryErr.message)
                }
              } else {
                console.warn(`[AutoSync] Inventory row notice for ${item.localProductId}:`, errMsg)
              }
            }
            if (rowOk) {
              db.run(`UPDATE inventory SET sync_status = 'synced' WHERE product_id = ?;`, [item.localProductId])
              totalSynced++
            }
          }
        }
      }

      // =========================================================================
      // 7. DIRECT SYNC: Expenses (with full supplier, invoice, and payment details)
      // =========================================================================
      const pendingExpenses = db.query<any>(
        `SELECT * FROM expenses WHERE sync_status = 'pending' OR sync_status IS NULL LIMIT 50;`
      )
      if (pendingExpenses && pendingExpenses.length > 0) {
        for (const exp of pendingExpenses) {
          try {
            const expId = toValidUuid(exp.id) || exp.id

            let richDesc = exp.description || 'Expense'
            if (exp.supplier_name && !richDesc.includes(exp.supplier_name)) {
              richDesc += ` | Supplier: ${exp.supplier_name}`
            }
            if (exp.invoice_no && !richDesc.includes(exp.invoice_no)) {
              richDesc += ` | Inv: ${exp.invoice_no}`
            }
            if (exp.payment_method && !richDesc.includes(exp.payment_method)) {
              richDesc += ` | Paid: ${exp.payment_method}`
            }

            const expRow: any = {
              id: expId,
              shop_id: toValidUuid(exp.shop_id) || defaultShopId,
              category: exp.category || 'General',
              description: richDesc,
              amount: Number(exp.amount) || 0,
              expense_date: exp.expense_date ? exp.expense_date.slice(0, 10) : new Date().toISOString().split('T')[0],
              linked_product_id: toValidUuid(exp.linked_product_id) || null,
              linked_stock_movement_id: toValidUuid(exp.linked_stock_movement_id) || null,
              added_by: resolveExistingUserUuid(db, exp.added_by),
              local_id: exp.local_id || exp.id,
              sync_status: 'synced',
              created_at: exp.created_at || new Date().toISOString()
            }

            try {
              await postSupabase('expenses', [expRow])
            } catch (postExpErr: any) {
              console.warn('[AutoSync] Retrying expense post with detached FKs:', postExpErr.message)
              expRow.linked_product_id = null
              expRow.linked_stock_movement_id = null
              expRow.added_by = null
              await postSupabase('expenses', [expRow])
            }

            // Also mirror rich payload into Supabase sync_queue JSONB table
            try {
              await postSupabase('sync_queue', [{
                table_name: 'expenses',
                operation: 'UPSERT',
                record_id: expId,
                payload: {
                  id: expId,
                  shop_id: toValidUuid(exp.shop_id) || defaultShopId,
                  category: exp.category,
                  description: exp.description,
                  amount: exp.amount,
                  expense_date: exp.expense_date,
                  supplier_id: exp.supplier_id || null,
                  supplier_name: exp.supplier_name || null,
                  invoice_no: exp.invoice_no || null,
                  payment_method: exp.payment_method || 'CASH',
                  local_id: exp.local_id,
                  created_at: exp.created_at
                },
                status: 'synced',
                created_at: new Date().toISOString()
              }])
            } catch (_) {}

            db.run(`UPDATE expenses SET sync_status = 'synced' WHERE id = ?;`, [exp.id])
            db.run(`UPDATE sync_queue SET status = 'synced', synced_at = datetime('now') WHERE table_name = 'expenses' AND record_id = ?;`, [exp.id])
            totalSynced++
            console.log(`[AutoSync] ✅ Mirrored Expense "${exp.description}" (Rs. ${exp.amount}) to Supabase Cloud.`)
          } catch (expErr: any) {
            console.error(`[AutoSync] ❌ Could not mirror Expense "${exp.description}":`, expErr.message)
          }
        }
      }

      // =========================================================================
      // 8. DIRECT SYNC: Cash Sessions (Opening Float per Terminal/Shop)
      // =========================================================================
      const pendingCashSessions = db.query<any>(
        `SELECT * FROM cash_sessions WHERE sync_status = 'pending' OR sync_status IS NULL LIMIT 50;`
      )
      if (pendingCashSessions && pendingCashSessions.length > 0) {
        for (const cs of pendingCashSessions) {
          try {
            const csId = toValidUuid(cs.id) || cs.id
            const csShopId = toValidUuid(cs.shop_id) || defaultShopId
            const sessionDate = cs.session_date ? cs.session_date.slice(0, 10) : new Date().toISOString().split('T')[0]

            // Supabase cash_sessions: id, shop_id, cashier_id, cashier_name,
            //   session_date, terminal_id, opening_float, notes, created_at, updated_at
            // NOTE: no sync_status column in Supabase cash_sessions.
            const csPayload: any = {
              id: csId,
              shop_id: csShopId,
              session_date: sessionDate,
              terminal_id: cs.terminal_id || 'T1',
              cashier_id: resolveExistingUserUuid(db, cs.cashier_id),
              cashier_name: cs.cashier_name || 'Cashier',
              opening_float: Number(cs.opening_float) || 0,
              notes: cs.notes || null,
              created_at: cs.created_at || new Date().toISOString()
            }

            // 1. Try direct table upsert (reusing existing cloud session id if same shop/date/terminal)
            let syncedId = csId
            try {
              const { url, key } = getSupabaseConfig()
              const csPayloadNoFk: any = { ...csPayload }
              let existingCloudRows: any[] = []
              try {
                const checkRes = await axios.get(
                  `${url}/rest/v1/cash_sessions?shop_id=eq.${encodeURIComponent(csShopId)}&session_date=eq.${encodeURIComponent(sessionDate)}&terminal_id=eq.${encodeURIComponent(csPayload.terminal_id)}&select=id`,
                  { headers: buildSupabaseHeaders(key), timeout: 6000 }
                )
                if (Array.isArray(checkRes.data)) existingCloudRows = checkRes.data
              } catch (_) {}

              const matchingSameId = existingCloudRows.find((r) => r.id === csId)
              if (!matchingSameId && existingCloudRows.length > 0 && existingCloudRows[0]?.id) {
                const canonicalCloudId = existingCloudRows[0].id
                const patchBody: any = {
                  cashier_id: csPayloadNoFk.cashier_id,
                  cashier_name: csPayloadNoFk.cashier_name,
                  opening_float: csPayloadNoFk.opening_float,
                  notes: csPayloadNoFk.notes
                }
                let patched = await patchSupabase(`cash_sessions?id=eq.${canonicalCloudId}`, patchBody)
                if (!patched && patchBody.cashier_id) {
                  patchBody.cashier_id = null
                  patched = await patchSupabase(`cash_sessions?id=eq.${canonicalCloudId}`, patchBody)
                }
                if (patched) {
                  syncedId = canonicalCloudId
                  csPayload.id = canonicalCloudId
                  try {
                    db.run(`UPDATE cash_sessions SET id = ? WHERE id = ?;`, [canonicalCloudId, cs.id])
                  } catch (_) {}
                  console.log(`[AutoSync] ✅ Updated existing Cash Session (${sessionDate} / ${csPayload.terminal_id}) in Supabase.`)
                }
              } else {
                try {
                  await postSupabase('cash_sessions', [csPayloadNoFk])
                  console.log(`[AutoSync] ✅ Synced Cash Session (${sessionDate}) directly to Supabase.`)
                } catch (postErr: any) {
                  const isRls = postErr.message?.match(/42501|RLS|security policy/i)
                  const isFk = postErr.message?.match(/23503|foreign key/i)
                  if (isFk) {
                    csPayloadNoFk.cashier_id = null
                    await postSupabase('cash_sessions', [csPayloadNoFk])
                  } else if (isRls) {
                    console.warn(`[AutoSync] ⚠️ Cash Session blocked by RLS – stored in sync_queue instead.`)
                  } else {
                    console.warn('[AutoSync] ⚠️ Cash session direct post notice:', postErr.message)
                  }
                }
              }
            } catch (_) {}

            // 2. Always mirror into sync_queue (guaranteed cloud persistence)
            try {
              await postSupabase('sync_queue', [{
                table_name: 'cash_sessions',
                operation: 'UPSERT',
                record_id: syncedId,
                payload: csPayload,
                status: 'synced',
                created_at: new Date().toISOString()
              }])
            } catch (_) {}

            db.run(`UPDATE cash_sessions SET sync_status = 'synced' WHERE id = ?;`, [syncedId])
            db.run(`UPDATE sync_queue SET status = 'synced', synced_at = datetime('now') WHERE table_name = 'cash_sessions' AND (record_id = ? OR record_id = ?);`, [cs.id, syncedId])
            totalSynced++
            console.log(`[AutoSync] ✅ Mirrored Cash Session (${sessionDate} / Terminal ${csPayload.terminal_id} / Rs. ${csPayload.opening_float}) to Supabase Cloud.`)
          } catch (csErr: any) {
            console.error('[AutoSync] ❌ Cash session sync error:', csErr.message)
          }
        }
      }

      // =========================================================================
      // 8b. DIRECT SYNC: Customers, Supplier Payments & Customer Payments
      // =========================================================================
      const pendingCustomers = db.query<any>(
        `SELECT * FROM customers WHERE sync_status = 'pending' OR sync_status IS NULL LIMIT 50;`
      )
      if (pendingCustomers && pendingCustomers.length > 0) {
        for (const cust of pendingCustomers) {
          try {
            const custId = toValidUuid(cust.id) || cust.id
            const custShopId = toValidUuid(cust.shop_id) || defaultShopId
            const custPayload = {
              id: custId,
              shop_id: custShopId,
              name: cust.name,
              phone: cust.phone || null,
              nic: cust.nic || null,
              address: cust.address || null,
              credit_limit: Number(cust.credit_limit) || 0,
              notes: cust.notes || null,
              is_active: cust.is_active !== 0,
              sync_status: 'synced',
              created_at: cust.created_at || new Date().toISOString()
            }
            let directOk = false
            let queueOk = false
            try {
              directOk = await postSupabase('customers', [custPayload])
            } catch (_) {}
            try {
              queueOk = await postSupabase('sync_queue', [{
                table_name: 'customers',
                operation: 'UPSERT',
                record_id: custId,
                payload: custPayload,
                status: 'synced',
                created_at: new Date().toISOString()
              }])
            } catch (_) {}
            if (directOk || queueOk) {
              db.run(`UPDATE customers SET sync_status = ? WHERE id = ?;`, [directOk ? 'synced' : 'conflict', cust.id])
              totalSynced++
            }
          } catch (_) {}
        }
      }

      const pendingSupplierPayments = db.query<any>(
        `SELECT * FROM supplier_payments WHERE sync_status = 'pending' OR sync_status IS NULL LIMIT 50;`
      )
      if (pendingSupplierPayments && pendingSupplierPayments.length > 0) {
        for (const sp of pendingSupplierPayments) {
          try {
            const spId = toValidUuid(sp.id) || sp.id
            const spShopId = toValidUuid(sp.shop_id) || defaultShopId
            const spPayload = {
              id: spId,
              shop_id: spShopId,
              supplier_id: toValidUuid(sp.supplier_id),
              supplier_name: sp.supplier_name || null,
              amount: Number(sp.amount) || 0,
              payment_method: sp.payment_method || 'CASH',
              reference_no: sp.reference_no || null,
              notes: sp.notes || null,
              payment_date: sp.payment_date ? String(sp.payment_date).slice(0, 10) : new Date().toISOString().split('T')[0],
              paid_by: resolveExistingUserUuid(db, sp.paid_by),
              sync_status: 'synced',
              created_at: sp.created_at || new Date().toISOString()
            }
            let directOk = false
            let queueOk = false
            try {
              directOk = await postSupabase('supplier_payments', [spPayload])
            } catch (spErr: any) {
              if ((spErr.message || '').includes('23503') || (spErr.message || '').includes('foreign key')) {
                try {
                  directOk = await postSupabase('supplier_payments', [{ ...spPayload, paid_by: null }])
                } catch (_) {}
              }
            }
            try {
              queueOk = await postSupabase('sync_queue', [{
                table_name: 'supplier_payments',
                operation: 'UPSERT',
                record_id: spId,
                payload: spPayload,
                status: 'synced',
                created_at: new Date().toISOString()
              }])
            } catch (_) {}
            if (directOk || queueOk) {
              db.run(`UPDATE supplier_payments SET sync_status = 'synced' WHERE id = ?;`, [sp.id])
              totalSynced++
            }
          } catch (_) {}
        }
      }

      const pendingCustomerPayments = db.query<any>(
        `SELECT * FROM customer_payments WHERE sync_status = 'pending' OR sync_status IS NULL LIMIT 50;`
      )
      if (pendingCustomerPayments && pendingCustomerPayments.length > 0) {
        for (const cp of pendingCustomerPayments) {
          try {
            const cpId = toValidUuid(cp.id) || cp.id
            const cpShopId = toValidUuid(cp.shop_id) || defaultShopId
            const cpPayload = {
              id: cpId,
              shop_id: cpShopId,
              customer_id: toValidUuid(cp.customer_id),
              customer_name: cp.customer_name || null,
              order_id: toValidUuid(cp.order_id),
              amount: Number(cp.amount) || 0,
              payment_method: cp.payment_method || 'CASH',
              reference_no: cp.reference_no || null,
              notes: cp.notes || null,
              payment_date: cp.payment_date ? String(cp.payment_date).slice(0, 10) : new Date().toISOString().split('T')[0],
              received_by: resolveExistingUserUuid(db, cp.received_by),
              sync_status: 'synced',
              created_at: cp.created_at || new Date().toISOString()
            }
            let directOk = false
            let queueOk = false
            try {
              directOk = await postSupabase('customer_payments', [cpPayload])
            } catch (cpErr: any) {
              if ((cpErr.message || '').includes('23503') || (cpErr.message || '').includes('foreign key')) {
                try {
                  directOk = await postSupabase('customer_payments', [{ ...cpPayload, received_by: null, order_id: null }])
                } catch (_) {}
              }
            }
            try {
              queueOk = await postSupabase('sync_queue', [{
                table_name: 'customer_payments',
                operation: 'UPSERT',
                record_id: cpId,
                payload: cpPayload,
                status: 'synced',
                created_at: new Date().toISOString()
              }])
            } catch (_) {}
            if (directOk || queueOk) {
              db.run(`UPDATE customer_payments SET sync_status = 'synced' WHERE id = ?;`, [cp.id])
              totalSynced++
            }
          } catch (_) {}
        }
      }

      // =========================================================================
      // 8c. DIRECT SYNC: Cake Orders
      // =========================================================================
      try {
        const pendingCakeOrders = db.query<any>(
          `SELECT * FROM cake_orders WHERE sync_status = 'pending' OR sync_status IS NULL LIMIT 50;`
        )
        if (pendingCakeOrders && pendingCakeOrders.length > 0) {
          for (const co of pendingCakeOrders) {
            try {
              const coId = toValidUuid(co.id) || co.id
              const coShopId = toValidUuid(co.shop_id) || defaultShopId
              const coPayload = {
                id: coId,
                order_no: co.order_no,
                shop_id: coShopId,
                customer_name: co.customer_name,
                customer_phone: co.customer_phone,
                customer_email: co.customer_email || null,
                cake_name: co.cake_name,
                flavor: co.flavor || null,
                weight_kg: Number(co.weight_kg) || 1,
                shape: co.shape || 'Round',
                tier_count: Number(co.tier_count) || 1,
                wording: co.wording || null,
                special_instructions: co.special_instructions || null,
                reference_image: co.reference_image && !String(co.reference_image).startsWith('data:') ? co.reference_image : null,
                pickup_date: co.pickup_date ? String(co.pickup_date).slice(0, 10) : new Date().toISOString().split('T')[0],
                pickup_time: co.pickup_time || null,
                total_amount: Number(co.total_amount) || 0,
                advance_amount: Number(co.advance_amount) || 0,
                balance_amount: Number(co.balance_amount) || 0,
                advance_payment_method: co.advance_payment_method || 'CASH',
                balance_payment_method: co.balance_payment_method || null,
                payment_status: co.payment_status || 'advance_paid',
                status: co.status || 'pending',
                taken_by: co.taken_by || null,
                created_at: co.created_at || new Date().toISOString(),
                updated_at: co.updated_at || new Date().toISOString(),
                completed_at: co.completed_at || null,
                sync_status: 'synced'
              }
              let directOk = false
              let queueOk = false
              try {
                directOk = await postSupabase('cake_orders', [coPayload])
              } catch (_) {}
              try {
                queueOk = await postSupabase('sync_queue', [{
                  table_name: 'cake_orders',
                  operation: 'UPSERT',
                  record_id: coId,
                  payload: coPayload,
                  status: 'synced',
                  created_at: new Date().toISOString()
                }])
              } catch (_) {}
              if (directOk || queueOk) {
                db.run(`UPDATE cake_orders SET sync_status = ? WHERE id = ?;`, [directOk ? 'synced' : 'conflict', co.id])
                totalSynced++
              }
            } catch (_) {}
          }
        }
      } catch (_) {}

      // =========================================================================
      // 8d. DIRECT SYNC: FIFO Stock Batches
      // =========================================================================
      try {
        const pendingBatches = db.query<any>(
          `SELECT * FROM stock_batches WHERE sync_status = 'pending' OR sync_status IS NULL LIMIT 50;`
        )
        if (pendingBatches && pendingBatches.length > 0) {
          for (const sb of pendingBatches) {
            try {
              const sbId = toValidUuid(sb.id) || sb.id
              const sbPayload = {
                id: sbId,
                shop_id: toValidUuid(sb.shop_id) || defaultShopId,
                product_id: toValidUuid(sb.product_id),
                selling_price: Number(sb.selling_price) || 0,
                cost_price: Number(sb.cost_price) || 0,
                initial_qty: Number(sb.initial_qty) || 0,
                remaining_qty: Number(sb.remaining_qty) || 0,
                supplier_id: toValidUuid(sb.supplier_id),
                supplier_name: sb.supplier_name || null,
                invoice_no: sb.invoice_no || null,
                received_at: sb.received_at || new Date().toISOString(),
                sync_status: 'synced'
              }
              let directOk = false
              let queueOk = false
              try {
                directOk = await postSupabase('stock_batches', [sbPayload])
              } catch (sbErr: any) {
                if ((sbErr.message || '').includes('23503') || (sbErr.message || '').includes('foreign key')) {
                  try {
                    const parentProd = db.queryOne<any>(`SELECT * FROM products WHERE id = ? LIMIT 1;`, [sb.product_id])
                    if (parentProd) {
                      await syncSingleProduct(parentProd)
                    }
                  } catch (_) {}
                  try {
                    directOk = await postSupabase('stock_batches', [{ ...sbPayload, supplier_id: null }])
                  } catch (_) {}
                }
              }
              try {
                queueOk = await postSupabase('sync_queue', [{
                  table_name: 'stock_batches',
                  operation: 'UPSERT',
                  record_id: sbId,
                  payload: sbPayload,
                  status: 'synced',
                  created_at: new Date().toISOString()
                }])
              } catch (_) {}
              if (directOk || queueOk) {
                // A batch's selling price drives the POS price: never let a stale cloud copy replace it.
                db.run(`UPDATE stock_batches SET sync_status = ? WHERE id = ?;`, [directOk ? 'synced' : 'conflict', sb.id])
                totalSynced++
              }
            } catch (_) {}
          }
        }
      } catch (_) {}

      // =========================================================================
      // 9. PROCESS SYNC QUEUE TABLE (including Cloud DELETES)
      // =========================================================================
      const pendingQueue = (await syncRepo.getPendingItems(50)) || []
      if (pendingQueue.length > 0) {
        for (const item of pendingQueue) {
          try {
            if (item.operation === 'DELETE') {
              const recId = toValidUuid(item.record_id) || item.record_id
              if (item.table_name === 'products') {
                try {
                  // 1. Delete matching inventory & stock_batches in cloud
                  await deleteSupabase(`inventory?product_id=eq.${recId}`)
                  await deleteSupabase(`stock_batches?product_id=eq.${recId}`)
                  // 2. Attempt hard delete of product
                  const delOk = await deleteSupabase(`products?id=eq.${recId}`)
                  if (!delOk) {
                    // Soft-delete if constrained by historic orders
                    await patchSupabase(`products?id=eq.${recId}`, { is_active: false, barcode: null })
                  }
                } catch (_) {
                  await patchSupabase(`products?id=eq.${recId}`, { is_active: false, barcode: null })
                }
              } else if (item.table_name === 'expenses') {
                await deleteSupabase(`expenses?id=eq.${recId}`)
              } else if (item.table_name === 'suppliers') {
                await deleteSupabase(`suppliers?id=eq.${recId}`)
              } else if (item.table_name === 'customers') {
                await deleteSupabase(`customers?id=eq.${recId}`)
              } else if (item.table_name === 'customer_payments') {
                await deleteSupabase(`customer_payments?id=eq.${recId}`)
              } else if (item.table_name === 'supplier_payments') {
                await deleteSupabase(`supplier_payments?id=eq.${recId}`)
              } else if (item.table_name === 'categories') {
                await deleteSupabase(`categories?id=eq.${recId}`)
              } else if (item.table_name === 'cake_orders') {
                await deleteSupabase(`cake_orders?id=eq.${recId}`)
              }

              // Always mirror delete operation into cloud sync_queue
              try {
                await postSupabase('sync_queue', [{
                  table_name: item.table_name,
                  operation: 'DELETE',
                  record_id: recId,
                  payload: { id: recId, is_active: false },
                  status: 'synced',
                  created_at: new Date().toISOString()
                }])
              } catch (_) {}
            }
          } catch (itemErr: any) {
            console.warn(`[AutoSync] Queue item ${item.table_name} processing notice:`, itemErr.message)
          }
        }

        const qIds = pendingQueue.map((i) => i.id)
        await syncRepo.markAsSynced(qIds)
        totalSynced += qIds.length
      }

      if (totalSynced > 0) {
        console.log(`[AutoSync] 🚀 Auto-sync completed: ${totalSynced} items synchronized with Supabase Cloud.`)
        db.save()
        // If more than 50 records were pending, automatically drain the remaining batches
        if (countPendingDatabaseUpdates(db) > 0) {
          syncService.triggerSync(400)
        }
        return { success: true, count: totalSynced }
      }

      return { success: true, count: 0 }
    } catch (err: any) {
      console.warn(`[AutoSync] Cycle deferred:`, err.message)
      return { success: false, error: err.message }
    } finally {
      isSyncInProgress = false
    }
  })
}
