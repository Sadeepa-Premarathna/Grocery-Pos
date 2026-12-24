import { app } from 'electron'
import initSqlJs from 'sql.js'
import path from 'path'
import fs from 'fs'
import { LOCAL_SCHEMA_SQL } from './schema'

export interface POSDatabase {
  db: any
  dbPath: string
  save: () => void
  run: (sql: string, params?: any[]) => void
  exec: (sql: string) => void
  query: <T = any>(sql: string, params?: any[]) => T[]
  queryOne: <T = any>(sql: string, params?: any[]) => T | undefined
  /** Run many writes inside one transaction and save to disk only once. */
  batch: (fn: (exec: (sql: string, params?: any[]) => void) => void) => void
}

let dbInstance: POSDatabase | null = null

export const getDatabase = async (): Promise<POSDatabase> => {
  if (dbInstance) return dbInstance

  const SQL = await initSqlJs({
    locateFile: (file) => {
      const candidates = [
        path.join(process.resourcesPath || '', file),
        path.join(process.resourcesPath || '', 'sql-wasm.wasm'),
        path.join(__dirname, '../../node_modules/sql.js/dist', file),
        path.join(process.cwd(), 'node_modules/sql.js/dist', file)
      ]
      for (const p of candidates) {
        if (p && fs.existsSync(p)) return p
      }
      return file
    }
  })

  const isPackaged = app?.isPackaged ?? false
  const projectDbDir = isPackaged
    ? path.join(app.getPath('userData'), 'database')
    : fs.existsSync(path.resolve(__dirname, '../../../database'))
    ? path.resolve(__dirname, '../../../database')
    : fs.existsSync(path.resolve(process.cwd(), '../database'))
    ? path.resolve(process.cwd(), '../database')
    : path.resolve(process.cwd(), 'database')

  if (!fs.existsSync(projectDbDir)) {
    fs.mkdirSync(projectDbDir, { recursive: true })
  }

  const dbPath = path.join(projectDbDir, 'cakeshop_local.db')
  console.log(`[Database] Initializing SQLite database (packaged=${isPackaged}) at: ${dbPath}`)

  const MASTER_DB_VERSION = 18 // v18: Ensure stock_movements.shop_id column exists

  // Helper: read product count from a DB buffer
  const getProductCount = (buf: Buffer): number => {
    try {
      const tmpDb = new SQL.Database(buf)
      const res = tmpDb.exec('SELECT COUNT(*) FROM products')
      const count = (res?.[0]?.values?.[0]?.[0] as number) || 0
      tmpDb.close()
      return count
    } catch { return 0 }
  }

  // Helper: read db_version from settings table if it exists
  const getDbVersion = (buf: Buffer): number => {
    try {
      const tmpDb = new SQL.Database(buf)
      const res = tmpDb.exec("SELECT value FROM settings WHERE key='db_version'")
      const val = res?.[0]?.values?.[0]?.[0]
      tmpDb.close()
      return val ? parseInt(String(val), 10) : 0
    } catch { return 0 }
  }

  // Search candidate paths for the master bundled template
  const candidateBundledPaths = [
    path.join(process.resourcesPath || '', 'database', 'cakeshop_local.db'),
    path.join(process.resourcesPath || '', 'cakeshop_local.db'),
    path.join(path.dirname(process.execPath || ''), 'resources', 'database', 'cakeshop_local.db'),
    path.join(path.dirname(process.execPath || ''), 'resources', 'cakeshop_local.db'),
    path.join(path.dirname(process.execPath || ''), 'database', 'cakeshop_local.db'),
    path.join(app?.getAppPath ? app.getAppPath() : '', 'resources', 'database', 'cakeshop_local.db'),
    path.join(app?.getAppPath ? app.getAppPath() : '', 'database', 'cakeshop_local.db'),
    path.resolve(__dirname, '../../../database/cakeshop_local.db'),
    path.resolve(process.cwd(), '../database/cakeshop_local.db'),
    path.resolve(process.cwd(), 'database/cakeshop_local.db')
  ]

  let masterTemplatePath: string | null = null
  for (const cp of candidateBundledPaths) {
    try {
      if (cp && fs.existsSync(cp)) {
        const stats = fs.statSync(cp)
        if (stats.size > 50000 && path.resolve(cp) !== path.resolve(dbPath)) {
          masterTemplatePath = cp
          console.log(`[Database] Found master template database (${stats.size} bytes) at: ${cp}`)
          break
        }
      }
    } catch (_) {}
  }

  // Upgrade safety: if this install has no DB yet but an older build (before the
  // "Nexzt POS" rename) left one in a legacy app-data folder, carry it over so the
  // shop keeps all of its existing data.
  if (isPackaged && !fs.existsSync(dbPath)) {
    try {
      const appData = app.getPath('appData')
      const legacyCandidates = [
        'nexzt-pos',
        'Nexzt POS',
        'cake-shop-pos',
        'Wasana Cake POS',
        'wasana-cake-pos'
      ]
        .map((dir) => path.join(appData, dir, 'database', 'cakeshop_local.db'))
        .filter((p) => path.resolve(p) !== path.resolve(dbPath) && fs.existsSync(p))

      // Count orders in a DB buffer (the most reliable sign of the shop's live data)
      const getOrderCount = (buf: Buffer): number => {
        try {
          const tmpDb = new SQL.Database(buf)
          const res = tmpDb.exec('SELECT COUNT(*) FROM orders')
          const count = (res?.[0]?.values?.[0]?.[0] as number) || 0
          tmpDb.close()
          return count
        } catch { return 0 }
      }

      // Pick the copy with the most sales history; tie-break on most recently modified
      let best: { p: string; products: number; orders: number; mtime: number } | null = null
      for (const p of legacyCandidates) {
        const buf = fs.readFileSync(p)
        const products = getProductCount(buf)
        if (products <= 0) continue
        const orders = getOrderCount(buf)
        const mtime = fs.statSync(p).mtimeMs
        if (!best || orders > best.orders || (orders === best.orders && mtime > best.mtime)) {
          best = { p, products, orders, mtime }
        }
      }
      if (best) {
        fs.copyFileSync(best.p, dbPath)
        console.log(
          `[Database] Migrated existing DB from legacy folder: ${best.p} (${best.products} products, ${best.orders} orders)`
        )
      }
    } catch (legacyErr) {
      console.warn('[Database] Legacy DB migration notice:', legacyErr)
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // FAIL-SAFE BACKUP SYSTEM (Guarantees zero data loss across updates)
  // Creates rolling daily backups before opening or migrating the database.
  // ─────────────────────────────────────────────────────────────────────────
  const backupDatabaseSafely = (dbFilePath: string) => {
    try {
      if (!fs.existsSync(dbFilePath) || fs.statSync(dbFilePath).size === 0) return
      const backupDir = path.join(path.dirname(dbFilePath), 'backups')
      if (!fs.existsSync(backupDir)) {
        fs.mkdirSync(backupDir, { recursive: true })
      }
      const today = new Date().toISOString().split('T')[0] // YYYY-MM-DD
      const backupFile = path.join(backupDir, `cakeshop_backup_${today}.db`)

      // Create backup for today if not already created
      if (!fs.existsSync(backupFile)) {
        fs.copyFileSync(dbFilePath, backupFile)
        console.log(`[Database Safety] Automatic daily backup created at: ${backupFile}`)
      }

      // Pre-update snapshot (always refreshed on boot to preserve the last running state)
      const preUpdateSnapshot = path.join(backupDir, 'cakeshop_last_stable.db')
      fs.copyFileSync(dbFilePath, preUpdateSnapshot)

      // Retain last 7 daily backups
      const files = fs.readdirSync(backupDir)
        .filter((f) => f.startsWith('cakeshop_backup_') && f.endsWith('.db'))
        .sort()
      if (files.length > 7) {
        for (const oldFile of files.slice(0, files.length - 7)) {
          try { fs.unlinkSync(path.join(backupDir, oldFile)) } catch (_) {}
        }
      }
    } catch (err) {
      console.warn('[Database Safety] Backup notice:', err)
    }
  }

  // Check if destination db needs first-time deployment (fresh install only)
  let needsMasterSeed = false
  if (!fs.existsSync(dbPath)) {
    console.log('[Database] No existing DB found. Will deploy master template for first install.')
    needsMasterSeed = true
  } else {
    // Run fail-safe backup on existing database before anything touches it
    backupDatabaseSafely(dbPath)

    try {
      const existingBuf = fs.readFileSync(dbPath)
      const existingProductCount = getProductCount(existingBuf)
      const existingVersion = getDbVersion(existingBuf)

      console.log(`[Database] Existing DB: ${existingProductCount} products, version=${existingVersion}`)

      // Guard: Check if the existing DB contains ANY sales, orders, expenses, or cash sessions
      let hasShopHistory = false
      try {
        const tmpDb = new SQL.Database(existingBuf)
        const orderRes = tmpDb.exec('SELECT COUNT(*) FROM orders')
        const orderCount = (orderRes?.[0]?.values?.[0]?.[0] as number) || 0
        const expenseRes = tmpDb.exec('SELECT COUNT(*) FROM expenses')
        const expenseCount = (expenseRes?.[0]?.values?.[0]?.[0] as number) || 0
        const sessionRes = tmpDb.exec('SELECT COUNT(*) FROM cash_sessions')
        const sessionCount = (sessionRes?.[0]?.values?.[0]?.[0] as number) || 0
        tmpDb.close()

        if (orderCount > 0 || expenseCount > 0 || sessionCount > 0) {
          hasShopHistory = true
          console.log(`[Database Safety] Shop has existing history (${orderCount} orders, ${expenseCount} expenses, ${sessionCount} sessions). Will NEVER overwrite.`)
        }
      } catch (_) {}

      if (hasShopHistory) {
        needsMasterSeed = false
      }
    } catch (_) {
      needsMasterSeed = true
    }
  }

  if (needsMasterSeed && masterTemplatePath) {
    try {
      fs.copyFileSync(masterTemplatePath, dbPath)
      console.log(`[Database] Successfully copied master template (${fs.statSync(dbPath).size} bytes) to ${dbPath}`)
    } catch (copyErr) {
      console.error('[Database] Failed to copy master template:', copyErr)
    }
  }

  let rawDb: any
  let lastMtime = 0

  const openDbFromDisk = (): boolean => {
    try {
      if (fs.existsSync(dbPath) && fs.statSync(dbPath).size > 0) {
        const filebuffer = fs.readFileSync(dbPath)
        rawDb = new SQL.Database(filebuffer)
        lastMtime = fs.statSync(dbPath).mtimeMs

        // Validate table content
        const check = rawDb.exec("SELECT count(*) as cnt FROM products")
        const count = check?.[0]?.values?.[0]?.[0] || 0
        if (count > 0) {
          console.log(`[Database] Database verified with ${count} active products.`)
          return true
        } else {
          console.warn('[Database] Database file has 0 products.')
          return false
        }
      }
    } catch (e) {
      console.warn('[Database] Failed opening database from disk:', e)
    }
    return false
  }

  const isHealthy = openDbFromDisk()

  if (!isHealthy) {
    console.log('[Database] Database missing or empty. Force-restoring from master template or seeding...')
    if (masterTemplatePath && fs.existsSync(masterTemplatePath)) {
      try {
        fs.copyFileSync(masterTemplatePath, dbPath)
        const filebuffer = fs.readFileSync(dbPath)
        rawDb = new SQL.Database(filebuffer)
        lastMtime = fs.statSync(dbPath).mtimeMs
        console.log(`[Database] Master database restored from ${masterTemplatePath}`)
      } catch (err) {
        console.warn('[Database] Restoring from master template failed, falling back to script seeding:', err)
        rawDb = new SQL.Database()
        rawDb.run(LOCAL_SCHEMA_SQL)
        seedInitialLocalData(rawDb)
        const data = rawDb.export()
        fs.writeFileSync(dbPath, Buffer.from(data))
        lastMtime = fs.statSync(dbPath).mtimeMs
      }
    } else {
      rawDb = new SQL.Database()
      rawDb.run(LOCAL_SCHEMA_SQL)
      seedInitialLocalData(rawDb)
      const data = rawDb.export()
      fs.writeFileSync(dbPath, Buffer.from(data))
      lastMtime = fs.statSync(dbPath).mtimeMs
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // SAFE MIGRATION SYSTEM
  // Add new migrations here. Never overwrite/replace the DB for schema changes.
  // Each migration is idempotent (CREATE TABLE IF NOT EXISTS / ALTER TABLE).
  // ─────────────────────────────────────────────────────────────────────────
  const runMigrations = (db: any) => {
    // Migration 1: Ensure expenses table exists
    try {
      db.run(`
        CREATE TABLE IF NOT EXISTS expenses (
          id              TEXT PRIMARY KEY,
          category        TEXT,
          description     TEXT NOT NULL,
          amount          REAL NOT NULL,
          expense_date    TEXT NOT NULL,
          linked_product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
          linked_stock_movement_id TEXT REFERENCES stock_movements(id) ON DELETE SET NULL,
          added_by        TEXT,
          created_at      TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          local_id        TEXT NOT NULL,
          sync_status     TEXT DEFAULT 'pending' CHECK (sync_status IN ('pending','synced','conflict')),
          UNIQUE(local_id)
        );
        CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
      `)
    } catch (e) { console.warn('[Migration-1] expenses table:', e) }

    // Migration 2: Ensure cash_sessions table exists
    try {
      db.run(`
        CREATE TABLE IF NOT EXISTS cash_sessions (
          id              TEXT PRIMARY KEY,
          session_date    TEXT NOT NULL,
          terminal_id     TEXT NOT NULL DEFAULT 'T1',
          cashier_id      TEXT,
          cashier_name    TEXT,
          opening_float   REAL NOT NULL DEFAULT 0,
          notes           TEXT,
          created_at      TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          UNIQUE(session_date, terminal_id)
        );
        CREATE INDEX IF NOT EXISTS idx_cash_sessions_date ON cash_sessions(session_date);
      `)
    } catch (e) { console.warn('[Migration-2] cash_sessions table:', e) }

    // Migration 3: Ensure settings table exists and update db_version
    try {
      db.run(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));`)
      db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('db_version', '${MASTER_DB_VERSION}');`)
    } catch (e) { console.warn('[Migration-3] settings/version:', e) }

    // Migration 4: Ensure suppliers table exists & seed default suppliers
    try {
      db.run(`
        CREATE TABLE IF NOT EXISTS suppliers (
          id             TEXT PRIMARY KEY,
          name           TEXT NOT NULL,
          phone          TEXT,
          contact_person TEXT,
          email          TEXT,
          address        TEXT,
          notes          TEXT,
          is_active      INTEGER DEFAULT 1,
          created_at     TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          UNIQUE(name)
        );
      `)
    } catch (e) { console.warn('[Migration-4] suppliers table:', e) }

    // Migration 5: Add supplier and payment tracking to stock_movements
    const stockMovementsCols = [
      'supplier_id TEXT',
      'supplier_name TEXT',
      'total_cost REAL',
      'invoice_no TEXT',
      'payment_method TEXT DEFAULT "CASH"',
      'done_by TEXT'
    ]
    for (const col of stockMovementsCols) {
      try {
        db.run(`ALTER TABLE stock_movements ADD COLUMN ${col};`)
      } catch (_) { /* column already exists */ }
    }

    // Migration 6: Add supplier and payment tracking to expenses
    const expensesCols = [
      'supplier_id TEXT',
      'supplier_name TEXT',
      'invoice_no TEXT',
      'payment_method TEXT DEFAULT "CASH"'
    ]
    for (const col of expensesCols) {
      try {
        db.run(`ALTER TABLE expenses ADD COLUMN ${col};`)
      } catch (_) { /* column already exists */ }
    }

    // Migration 7: Add sync_status to suppliers table
    try {
      db.run(`ALTER TABLE suppliers ADD COLUMN sync_status TEXT DEFAULT 'pending';`)
    } catch (_) { /* column already exists */ }

    // Migration 8: Branch 2 (Wasana Cake - Poojapitiya) support and shop_id columns
    try {
      try {
        db.run(`ALTER TABLE orders ADD COLUMN shop_id TEXT DEFAULT 'b0000000-0000-0000-0000-000000000001';`)
      } catch (_) {}
      try {
        db.run(`ALTER TABLE expenses ADD COLUMN shop_id TEXT DEFAULT 'b0000000-0000-0000-0000-000000000001';`)
      } catch (_) {}

      // Ensure Branch 2 (Wasana Cake - Poojapitiya) shop exists
      db.run(`
        INSERT OR IGNORE INTO shops (id, name, branch_code, address, phone, email, currency, receipt_footer)
        VALUES (
          'b0000000-0000-0000-0000-000000000002',
          'Wasana Cake - Poojapitiya',
          'B2',
          'Wasana Cake, Poojapitiya Road, Poojapitiya',
          '071-1172201',
          'poojapitiya@wasanacake.com',
          'LKR',
          'Thank you for visiting Wasana Cake - Poojapitiya!'
        );
        UPDATE shops
        SET name = 'Wasana Cake - Poojapitiya',
            branch_code = 'B2',
            address = 'Wasana Cake, Poojapitiya Road, Poojapitiya',
            phone = '071-1172201',
            email = 'poojapitiya@wasanacake.com',
            receipt_footer = 'Thank you for visiting Wasana Cake - Poojapitiya!'
        WHERE id = 'b0000000-0000-0000-0000-000000000002';
      `)

      // Ensure Branch 2 operator exists with PIN 886655
      db.run(`
        INSERT OR IGNORE INTO users (id, shop_id, name, email, pin_hash, password_hash, role, is_active)
        VALUES (
          'u0000000-0000-0000-0000-000000000005',
          'b0000000-0000-0000-0000-000000000002',
          'Wasana Cake - Poojapitiya',
          'branch2@wasanacake.com',
          '886655',
          '886655',
          'cashier',
          1
        );
        UPDATE users
        SET shop_id = 'b0000000-0000-0000-0000-000000000002',
            name = 'Wasana Cake - Poojapitiya',
            email = 'branch2@wasanacake.com',
            pin_hash = '886655',
            password_hash = '886655',
            role = 'cashier',
            is_active = 1
        WHERE id = 'u0000000-0000-0000-0000-000000000005';
      `)
    } catch (e) { console.warn('[Migration-8] Poojapitiya branch setup:', e) }

    // Migration 9: Add shop_id to products and inventory tables for multi-branch support
    try {
      // Add shop_id to products (default to Katugastota = B1)
      try {
        db.run(`ALTER TABLE products ADD COLUMN shop_id TEXT DEFAULT 'b0000000-0000-0000-0000-000000000001';`)
        console.log('[Migration-9] Added shop_id to products table.')
      } catch (_) { /* column already exists */ }

      // Add shop_id to inventory
      try {
        db.run(`ALTER TABLE inventory ADD COLUMN shop_id TEXT DEFAULT 'b0000000-0000-0000-0000-000000000001';`)
        console.log('[Migration-9] Added shop_id to inventory table.')
      } catch (_) { /* column already exists */ }

      // Add shop_id to categories (shared by default, but can be branch-specific)
      try {
        db.run(`ALTER TABLE categories ADD COLUMN shop_id TEXT DEFAULT NULL;`)
        console.log('[Migration-9] Added shop_id to categories table.')
      } catch (_) { /* column already exists */ }

      // Update existing products to explicitly belong to Katugastota (B1)
      try {
        db.run(`UPDATE products SET shop_id = 'b0000000-0000-0000-0000-000000000001' WHERE shop_id IS NULL;`)
        db.run(`UPDATE inventory SET shop_id = 'b0000000-0000-0000-0000-000000000001' WHERE shop_id IS NULL;`)
      } catch (_) {}
    } catch (e) { console.warn('[Migration-9] Products shop_id migration:', e) }

    // Migration 10: Scope product barcode and item_code uniqueness per branch (shop_id)
    try {
      const schemaRes = db.exec("SELECT sql FROM sqlite_master WHERE type='table' AND name='products'")
      const currentSql = schemaRes[0]?.values[0]?.[0] || ''
      const hasGlobalBarcodeUnique = currentSql.includes('UNIQUE(barcode)') || currentSql.includes('UNIQUE (barcode)')
      const hasGlobalItemCodeUnique = currentSql.includes('UNIQUE(item_code)') || currentSql.includes('UNIQUE (item_code)')

      if (hasGlobalBarcodeUnique || hasGlobalItemCodeUnique) {
        console.log('[Migration-10] Rebuilding products table to support per-branch barcode/item_code uniqueness...')
        const colInfo = db.exec('PRAGMA table_info(products)')
        const existingCols = colInfo[0]?.values.map((v: any[]) => v[1]) || []
        const hasShopId = existingCols.includes('shop_id')
        const hasLocalId = existingCols.includes('local_id')

        db.run(`
          CREATE TABLE products_new (
            id              TEXT PRIMARY KEY,
            category_id     TEXT REFERENCES categories(id) ON DELETE SET NULL,
            item_code       TEXT NOT NULL,
            name            TEXT NOT NULL,
            description     TEXT,
            price           REAL NOT NULL,
            cost_price      REAL,
            barcode         TEXT,
            image_path      TEXT,
            unit            TEXT DEFAULT 'pcs',
            track_inventory INTEGER DEFAULT 1,
            is_active       INTEGER DEFAULT 1,
            shop_id         TEXT DEFAULT 'b0000000-0000-0000-0000-000000000001',
            created_at      TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            updated_at      TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            local_id        TEXT,
            sync_status     TEXT DEFAULT 'pending' CHECK (sync_status IN ('pending','synced','conflict'))
          );
        `)

        const shopIdExpr = hasShopId ? "COALESCE(shop_id, 'b0000000-0000-0000-0000-000000000001')" : "'b0000000-0000-0000-0000-000000000001'"
        const localIdExpr = hasLocalId ? 'local_id' : 'NULL'

        db.run(`
          INSERT INTO products_new (
            id, category_id, item_code, name, description, price, cost_price,
            barcode, image_path, unit, track_inventory, is_active, shop_id,
            created_at, updated_at, local_id, sync_status
          )
          SELECT 
            id, category_id, item_code, name, description, price, cost_price,
            barcode, image_path, unit, track_inventory, is_active,
            ${shopIdExpr},
            created_at, updated_at,
            ${localIdExpr},
            sync_status
          FROM products;
        `)

        db.run(`DROP TABLE products;`)
        db.run(`ALTER TABLE products_new RENAME TO products;`)
        console.log('[Migration-10] Successfully rebuilt products table.')
      }

      db.run(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_products_shop_barcode 
        ON products(shop_id, barcode) 
        WHERE barcode IS NOT NULL AND barcode != '';
      `)
      db.run(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_products_shop_item_code 
        ON products(shop_id, item_code) 
        WHERE item_code IS NOT NULL AND item_code != '';
      `)
      db.run(`CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);`)
      db.run(`CREATE INDEX IF NOT EXISTS idx_products_shop ON products(shop_id);`)
    } catch (e) {
      console.warn('[Migration-10] products per-branch uniqueness migration:', e)
    }

    // Migration 11: Add shop_id and sync_status to cash_sessions
    try {
      try {
        db.run(`ALTER TABLE cash_sessions ADD COLUMN shop_id TEXT DEFAULT 'b0000000-0000-0000-0000-000000000001';`)
      } catch (_) {}
      try {
        db.run(`ALTER TABLE cash_sessions ADD COLUMN sync_status TEXT DEFAULT 'pending';`)
      } catch (_) {}
    } catch (e) {
      console.warn('[Migration-11] cash_sessions columns:', e)
    }

    // Migration 12: Ensure cake_orders table exists for custom cake advance orders
    try {
      db.run(`
        CREATE TABLE IF NOT EXISTS cake_orders (
          id                   TEXT PRIMARY KEY,
          order_no             TEXT NOT NULL UNIQUE,
          shop_id              TEXT DEFAULT 'b0000000-0000-0000-0000-000000000001',
          customer_name        TEXT NOT NULL,
          customer_phone       TEXT NOT NULL,
          customer_email       TEXT,
          cake_name            TEXT NOT NULL,
          flavor               TEXT,
          weight_kg            REAL DEFAULT 1,
          shape                TEXT DEFAULT 'Round',
          tier_count           INTEGER DEFAULT 1,
          wording              TEXT,
          special_instructions TEXT,
          reference_image      TEXT,
          pickup_date          TEXT NOT NULL,
          pickup_time          TEXT,
          total_amount         REAL NOT NULL DEFAULT 0,
          advance_amount       REAL NOT NULL DEFAULT 0,
          balance_amount       REAL NOT NULL DEFAULT 0,
          advance_payment_method TEXT DEFAULT 'CASH',
          balance_payment_method TEXT,
          payment_status       TEXT DEFAULT 'advance_paid' CHECK(payment_status IN ('pending', 'advance_paid', 'fully_paid')),
          status               TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'baking', 'ready', 'completed', 'cancelled')),
          taken_by             TEXT,
          created_at           TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          updated_at           TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          completed_at         TEXT,
          sync_status          TEXT DEFAULT 'pending'
        );
        CREATE INDEX IF NOT EXISTS idx_cake_orders_pickup_date ON cake_orders(pickup_date);
        CREATE INDEX IF NOT EXISTS idx_cake_orders_status ON cake_orders(status);
        CREATE INDEX IF NOT EXISTS idx_cake_orders_shop ON cake_orders(shop_id);
      `)
      console.log('[Migration-12] cake_orders table verified/created.')
    } catch (e) {
      console.warn('[Migration-12] cake_orders table error:', e)
    }

    // Migration 13: Ensure supplier_payments table exists for tracking payments made to suppliers
    try {
      db.run(`
        CREATE TABLE IF NOT EXISTS supplier_payments (
          id              TEXT PRIMARY KEY,
          supplier_id     TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
          supplier_name   TEXT NOT NULL,
          amount          REAL NOT NULL,
          payment_method  TEXT NOT NULL DEFAULT 'CASH',
          payment_date    TEXT NOT NULL,
          reference_no    TEXT,
          notes           TEXT,
          paid_by         TEXT,
          shop_id         TEXT DEFAULT 'b0000000-0000-0000-0000-000000000001',
          created_at      TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          sync_status     TEXT DEFAULT 'pending'
        );
        CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier ON supplier_payments(supplier_id);
        CREATE INDEX IF NOT EXISTS idx_supplier_payments_date ON supplier_payments(payment_date);
        CREATE INDEX IF NOT EXISTS idx_supplier_payments_shop ON supplier_payments(shop_id);
      `)
      console.log('[Migration-13] supplier_payments table verified/created.')
    } catch (e) {
      console.warn('[Migration-13] supplier_payments table error:', e)
    }

    // Migration 14: Customer Credit & Debt Accounts (customers, customer_payments, orders credit fields)
    try {
      db.run(`
        CREATE TABLE IF NOT EXISTS customers (
          id             TEXT PRIMARY KEY,
          name           TEXT NOT NULL,
          phone          TEXT,
          address        TEXT,
          email          TEXT,
          credit_limit   REAL DEFAULT 0,
          notes          TEXT,
          is_active      INTEGER DEFAULT 1,
          shop_id        TEXT DEFAULT 'b0000000-0000-0000-0000-000000000001',
          created_at     TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          sync_status    TEXT DEFAULT 'pending'
        );
        CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
        CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name);
        CREATE INDEX IF NOT EXISTS idx_customers_shop ON customers(shop_id);

        CREATE TABLE IF NOT EXISTS customer_payments (
          id             TEXT PRIMARY KEY,
          customer_id    TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
          customer_name  TEXT NOT NULL,
          amount         REAL NOT NULL,
          payment_method TEXT NOT NULL DEFAULT 'CASH',
          payment_date   TEXT NOT NULL,
          reference_no   TEXT,
          notes          TEXT,
          received_by    TEXT,
          order_id       TEXT,
          shop_id        TEXT DEFAULT 'b0000000-0000-0000-0000-000000000001',
          created_at     TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          sync_status    TEXT DEFAULT 'pending'
        );
        CREATE INDEX IF NOT EXISTS idx_customer_payments_customer ON customer_payments(customer_id);
        CREATE INDEX IF NOT EXISTS idx_customer_payments_date ON customer_payments(payment_date);
        CREATE INDEX IF NOT EXISTS idx_customer_payments_shop ON customer_payments(shop_id);
      `)

      // Add columns to orders table
      const orderCreditCols = [
        'customer_id TEXT',
        'customer_name TEXT',
        'customer_phone TEXT',
        'is_credit INTEGER DEFAULT 0',
        'credit_amount REAL DEFAULT 0'
      ]
      for (const col of orderCreditCols) {
        try {
          db.run(`ALTER TABLE orders ADD COLUMN ${col};`)
        } catch (_) { /* column already exists */ }
      }

      // Ensure payments table allows CREDIT method without CHECK constraint failure
      try {
        db.run(`
          CREATE TABLE IF NOT EXISTS payments_v2 (
            id            TEXT PRIMARY KEY,
            order_id      TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
            method        TEXT NOT NULL,
            amount        REAL NOT NULL,
            cash_given    REAL,
            change_given  REAL,
            reference_no  TEXT,
            created_at    TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
          );
          INSERT OR IGNORE INTO payments_v2 SELECT id, order_id, method, amount, cash_given, change_given, reference_no, created_at FROM payments;
          DROP TABLE payments;
          ALTER TABLE payments_v2 RENAME TO payments;
          CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
        `)
      } catch (payMigErr) {
        console.warn('[Migration-14] payments check constraint relax note:', payMigErr)
      }

      console.log('[Migration-14] Customer Credit and Debt system tables initialized.')
    } catch (e) {
      console.warn('[Migration-14] Customer Credit migration error:', e)
    }

    // Migration 15: Product Discounts (unconditional % / flat Rs., or quantity-tier based)
    try {
      const discountCols = [
        "discount_type TEXT DEFAULT 'NONE'",
        "discount_value REAL DEFAULT 0",
        "discount_min_qty REAL DEFAULT 1",
        "discount_label TEXT DEFAULT ''"
      ]
      for (const col of discountCols) {
        try {
          db.run(`ALTER TABLE products ADD COLUMN ${col};`)
        } catch (_) { /* column already exists */ }
      }
      console.log('[Migration-15] Product discount columns initialized.')
    } catch (e) {
      console.warn('[Migration-15] Product discount columns migration error:', e)
    }

    // Migration 16: Transition Categories to Grocery Shop Categories
    try {
      const mig16Check = db.exec("SELECT value FROM settings WHERE key = 'grocery_categories_v16'")
      const mig16Done = mig16Check?.[0]?.values?.[0]?.[0] === '1'
      if (!mig16Done) {
        // 1. Update reusable legacy categories in-place so existing products keep their category links
        db.run(`UPDATE categories SET name = 'Beverages & Drinks', code_prefix = 'BEV', color = '#10b981', icon = 'coffee', sort_order = 5, is_active = 1 WHERE id = '536a3768-5597-4c7c-ad09-c877796aff54';`)
        db.run(`UPDATE categories SET name = 'Sweets & Chocolates', code_prefix = 'SWT', color = '#a855f7', icon = 'cookie', sort_order = 6, is_active = 1 WHERE id = '50990b73-4919-460f-85f1-848b8f0838f7';`)
        db.run(`UPDATE categories SET name = 'Biscuits & Snacks', code_prefix = 'SNK', color = '#f59e0b', icon = 'cookie', sort_order = 7, is_active = 1 WHERE id = '48685b8b-b44d-4caa-b9c1-490155e87ea3';`)
        db.run(`UPDATE categories SET name = 'Bakery & Breads', code_prefix = 'BAK', color = '#ec4899', icon = 'croissant', sort_order = 8, is_active = 1 WHERE id = 'c40fc4e3-9a5b-477b-aa4d-b256f0a74267';`)
        db.run(`UPDATE categories SET name = 'Meat, Fish & Frozen', code_prefix = 'FRZ', color = '#06b6d4', icon = 'snowflake', sort_order = 9, is_active = 1 WHERE id = '56187eec-97ca-41b4-9d11-171e664a79af';`)

        // 2. Insert core Grocery Shop categories
        db.run(`
          INSERT OR IGNORE INTO categories (id, name, code_prefix, color, icon, sort_order, is_active)
          VALUES
            ('cat-groc-rice', 'Rice, Grains & Pulses', 'RCE', '#b45309', 'package', 1, 1),
            ('cat-groc-spices', 'Spices, Oil & Cooking', 'SPC', '#dc2626', 'flame', 2, 1),
            ('cat-groc-dairy', 'Dairy, Eggs & Chilled', 'DRY', '#0ea5e9', 'droplet', 3, 1),
            ('cat-groc-produce', 'Fresh Veg & Fruits', 'PRD', '#16a34a', 'leaf', 4, 1),
            ('cat-groc-personal', 'Personal Care & Health', 'PER', '#8b5cf6', 'sparkles', 10, 1),
            ('cat-groc-household', 'Household & Cleaning', 'HHD', '#3b82f6', 'home', 11, 1),
            ('cat-groc-general', 'Stationery & General', 'GEN', '#64748b', 'tag', 12, 1);
        `)

        // 3. Reassign any products from legacy cake-only categories and deactivate those 3 categories
        db.run(`UPDATE products SET category_id = 'c40fc4e3-9a5b-477b-aa4d-b256f0a74267' WHERE category_id IN ('10eb67e2-985f-4ed6-9339-4504e9ada336', '6b9be91b-1297-425c-9395-27cf952c8358');`)
        db.run(`UPDATE products SET category_id = 'cat-groc-general' WHERE category_id = '0e801936-12bf-4872-a59d-e3ae989c2ce0';`)
        db.run(`UPDATE categories SET is_active = 0 WHERE id IN ('10eb67e2-985f-4ed6-9339-4504e9ada336', '6b9be91b-1297-425c-9395-27cf952c8358', '0e801936-12bf-4872-a59d-e3ae989c2ce0');`)

        db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('grocery_categories_v16', '1');")
        console.log('[Migration-16] Grocery shop categories initialized.')
      }
    } catch (e) {
      console.warn('[Migration-16] Grocery categories migration error:', e)
    }

    // Migration 17: Connect to new Supabase project (zvhknxxuyjsyfybpxqrk) & queue all local data for sync
    try {
      const mig17Check = db.exec("SELECT value FROM settings WHERE key = 'supabase_account_v17'")
      const mig17Done = mig17Check?.[0]?.values?.[0]?.[0] === '1'
      if (!mig17Done) {
        db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('supabase_url', 'https://zvhknxxuyjsyfybpxqrk.supabase.co');")
        db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('supabase_anon_key', 'sb_publishable_RCuWNXcxKIOcsSI39kncwA_eSl88-f8');")

        const tablesToQueue = [
          'suppliers',
          'products',
          'orders',
          'stock_movements',
          'expenses',
          'cash_sessions',
          'customers',
          'supplier_payments',
          'customer_payments'
        ]
        for (const tbl of tablesToQueue) {
          try {
            db.run(`UPDATE ${tbl} SET sync_status = 'pending';`)
          } catch (_) {}
        }

        db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('supabase_account_v17', '1');")
        console.log('[Migration-17] Configured new Supabase project (zvhknxxuyjsyfybpxqrk) and queued all local records for cloud sync.')
      }
    } catch (e) {
      console.warn('[Migration-17] New Supabase account migration error:', e)
    }

    // Migration 18: Ensure stock_movements has shop_id column
    try {
      db.run(`ALTER TABLE stock_movements ADD COLUMN shop_id TEXT DEFAULT 'b0000000-0000-0000-0000-000000000001';`)
      console.log('[Migration-18] Added shop_id column to stock_movements.')
    } catch (_) { /* column already exists */ }

    // Migration 19: Ensure owner@rj.com, cashier1@rj.com, cashier2@rj.com accounts exist
    try {
      db.run(`UPDATE users SET email = 'owner@rj.com' WHERE id = 'u0000000-0000-0000-0000-000000000001' OR LOWER(email) = 'owner@wasanabakes.lk';`)
      db.run(`UPDATE users SET email = 'manager@rj.com' WHERE id = 'u0000000-0000-0000-0000-000000000002' OR LOWER(email) = 'manager@wasanabakes.lk';`)
      db.run(`UPDATE users SET email = 'cashier1@rj.com' WHERE id = 'u0000000-0000-0000-0000-000000000003' OR LOWER(email) = 'cashier1@wasanabakes.lk';`)
      db.run(`UPDATE users SET email = 'cashier2@rj.com' WHERE id = 'u0000000-0000-0000-0000-000000000004' OR LOWER(email) = 'cashier2@wasanabakes.lk';`)

      const c1 = db.exec("SELECT COUNT(*) FROM users WHERE LOWER(email) = 'cashier1@rj.com'")?.[0]?.values?.[0]?.[0] || 0
      if (c1 === 0) {
        db.run(`INSERT OR IGNORE INTO users (id, shop_id, name, email, pin_hash, password_hash, role, is_active) VALUES ('u0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000001', 'Cashier 01', 'cashier1@rj.com', '843522', 'cashier123', 'cashier', 1);`)
      }
      const c2 = db.exec("SELECT COUNT(*) FROM users WHERE LOWER(email) = 'cashier2@rj.com'")?.[0]?.values?.[0]?.[0] || 0
      if (c2 === 0) {
        db.run(`INSERT OR IGNORE INTO users (id, shop_id, name, email, pin_hash, password_hash, role, is_active) VALUES ('u0000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000001', 'Cashier 02', 'cashier2@rj.com', '843522', 'cashier123', 'cashier', 1);`)
      }
      console.log('[Migration-19] Verified owner@rj.com and cashier1@rj.com / cashier2@rj.com accounts.')
    } catch (e) {
      console.warn('[Migration-19] User accounts migration error:', e)
    }

    // ─── Migration 20: Multi-tier quantity discounts (discount_tiers JSON) ──────
    try {
      db.run(`ALTER TABLE products ADD COLUMN discount_tiers TEXT DEFAULT '[]';`)
      console.log('[Migration-20] Added discount_tiers column to products table.')
    } catch (_) {
      /* column already exists */
    }

    // ─── Migration 21: Update Owner display name to Mr.Malinda ──────────────────
    // Runs only ONCE per device so a name changed later from Settings is never reset.
    try {
      const doneRes = db.exec(`SELECT value FROM settings WHERE key = 'migration_21_owner_name_done';`)
      const alreadyDone = !!doneRes?.[0]?.values?.[0]?.[0]
      if (!alreadyDone) {
        db.run(`UPDATE users SET name = 'Mr.Malinda' WHERE id = 'u0000000-0000-0000-0000-000000000001' OR LOWER(email) = 'owner@rj.com';`)
        db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('migration_21_owner_name_done', '1');`)
        console.log('[Migration-21] Updated Owner display name to Mr.Malinda (one-time).')
      }
    } catch (e) {
      console.warn('[Migration-21] Owner name update error:', e)
    }

    // Re-apply any display names the owner changed from Settings (always wins over seeds/cloud)
    try {
      const res = db.exec(`SELECT key, value FROM settings WHERE key LIKE 'user_name_override:%';`)
      for (const [key, value] of (res?.[0]?.values || []) as Array<[string, string]>) {
        const userId = String(key).slice('user_name_override:'.length)
        if (userId && value) db.run(`UPDATE users SET name = ? WHERE id = ?;`, [value, userId])
      }
    } catch (e) {
      console.warn('[Migration] User name override apply error:', e)
    }

    // Migration 22: Performance indexes for fast page loads with large datasets
    try {
      db.run(`
        CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
        CREATE INDEX IF NOT EXISTS idx_payments_order_id ON payments(order_id);
        CREATE INDEX IF NOT EXISTS idx_stock_movements_created ON stock_movements(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements(product_id);
        CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date DESC);
        CREATE INDEX IF NOT EXISTS idx_products_shop_active ON products(shop_id, is_active);
        CREATE INDEX IF NOT EXISTS idx_orders_shop_created ON orders(shop_id, created_at DESC);
      `)
    } catch (e) {
      console.warn('[Migration-22] Performance indexes notice:', e)
    }

    // Migration 23: FIFO Stock Batches table for preserving old stock prices when new stock arrives at a different price
    try {
      db.run(`
        CREATE TABLE IF NOT EXISTS stock_batches (
          id             TEXT PRIMARY KEY,
          shop_id        TEXT DEFAULT 'b0000000-0000-0000-0000-000000000001',
          product_id     TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
          selling_price  REAL NOT NULL,
          cost_price     REAL DEFAULT 0,
          initial_qty    REAL NOT NULL DEFAULT 0,
          remaining_qty  REAL NOT NULL DEFAULT 0,
          supplier_id    TEXT,
          supplier_name  TEXT,
          invoice_no     TEXT,
          received_at    TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          sync_status    TEXT DEFAULT 'pending'
        );
        CREATE INDEX IF NOT EXISTS idx_stock_batches_product ON stock_batches(product_id, received_at ASC);
      `)
    } catch (e) {
      console.warn('[Migration-23] stock_batches table notice:', e)
    }

    // Migration 24: Set cashier account PIN to 223344
    try {
      db.run(`
        UPDATE users
        SET pin_hash = '223344', updated_at = datetime('now')
        WHERE LOWER(role) = 'cashier' AND id != 'u0000000-0000-0000-0000-000000000005';
      `)
    } catch (e) {
      console.warn('[Migration-24] Cashier PIN update error:', e)
    }

    // Migration 25: Professionally capitalize (Title Case) all existing product names
    try {
      const formatTitleCase = (raw?: string | null): string => {
        const cleaned = String(raw || '').trim().replace(/\s+/g, ' ')
        if (!cleaned) return ''
        return cleaned
          .split(' ')
          .map((word) =>
            word
              .split('-')
              .map((part) => {
                if (!part || /^\d/.test(part)) return part
                return part.charAt(0).toUpperCase() + part.slice(1)
              })
              .join('-')
          )
          .join(' ')
      }

      const stmt = db.prepare(`SELECT id, name FROM products WHERE name IS NOT NULL AND TRIM(name) != '';`)
      const updates: Array<[string, string]> = []
      while (stmt.step()) {
        const row = stmt.getAsObject() as { id: string; name: string }
        const formatted = formatTitleCase(row.name)
        if (formatted && formatted !== row.name) {
          updates.push([formatted, row.id])
        }
      }
      stmt.free()

      if (updates.length > 0) {
        for (const [formattedName, id] of updates) {
          db.run(
            `UPDATE products SET name = ?, sync_status = 'pending', updated_at = datetime('now') WHERE id = ?;`,
            [formattedName, id]
          )
        }
        console.log(`[Migration-25] Formatted ${updates.length} existing product names to professional Title Case.`)
      }
    } catch (e) {
      console.warn('[Migration-25] Product name capitalization notice:', e)
    }

    // Migration 26: Track inventory sync_status so every stock change reliably syncs to Supabase
    try {
      db.run(`ALTER TABLE inventory ADD COLUMN sync_status TEXT DEFAULT 'pending';`)
      console.log('[Migration-26] Added sync_status column to inventory table.')
    } catch (_) { /* column already exists */ }

    // Migration 27: Sync stale single-price-tier stock_batches with updated product prices
    // Fixes any products whose catalog price was edited earlier while an old stock batch kept the old price.
    try {
      const mismatched = db.exec(`
        SELECT p.id, p.price, p.cost_price
        FROM products p
        JOIN stock_batches sb ON sb.product_id = p.id
        WHERE sb.remaining_qty > 0.0001
          AND p.price > 0
          AND p.id IN (
            SELECT product_id
            FROM stock_batches
            WHERE remaining_qty > 0.0001
            GROUP BY product_id
            HAVING COUNT(DISTINCT ROUND(selling_price, 2)) = 1
          )
          AND ABS(sb.selling_price - p.price) > 0.001
        GROUP BY p.id;
      `)
      const rows = mismatched?.[0]?.values || []
      if (rows.length > 0) {
        for (const [prodId, price] of rows) {
          db.run(
            `UPDATE stock_batches SET selling_price = ?, sync_status = 'pending' WHERE product_id = ? AND remaining_qty > 0.0001;`,
            [price, prodId]
          )
        }
        console.log(`[Migration-27] Synced ${rows.length} single-tier product batch prices to match current catalog prices.`)
      }
    } catch (e) {
      console.warn('[Migration-27] Stock batch price sync notice:', e)
    }

    // Migration 28: Support multiple selling prices per product via price_variants JSON column
    try {
      db.run(`ALTER TABLE products ADD COLUMN price_variants TEXT DEFAULT '[]';`)
      console.log('[Migration-28] Added price_variants column to products table.')
    } catch (_) { /* column already exists */ }

    // Migration 29: Indexes for the queries that run on every sale, every sync cycle
    // and every report refresh. Each is created on its own so a missing column on an
    // older database only skips that one index.
    const perfIndexes = [
      'CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items(product_id);',
      'CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at);',
      'CREATE INDEX IF NOT EXISTS idx_sync_queue_record ON sync_queue(table_name, record_id);',
      'CREATE INDEX IF NOT EXISTS idx_products_sync ON products(sync_status);',
      'CREATE INDEX IF NOT EXISTS idx_stock_movements_sync ON stock_movements(sync_status);',
      'CREATE INDEX IF NOT EXISTS idx_expenses_sync ON expenses(sync_status);',
      'CREATE INDEX IF NOT EXISTS idx_suppliers_sync ON suppliers(sync_status);',
      'CREATE INDEX IF NOT EXISTS idx_inventory_sync ON inventory(sync_status);',
      'CREATE INDEX IF NOT EXISTS idx_stock_batches_sync ON stock_batches(sync_status);',
      'CREATE INDEX IF NOT EXISTS idx_stock_movements_shop_created ON stock_movements(shop_id, created_at);',
      'CREATE INDEX IF NOT EXISTS idx_expenses_shop_date ON expenses(shop_id, expense_date);'
    ]
    for (const sql of perfIndexes) {
      try { db.run(sql) } catch (_) { /* column/table not present on this DB */ }
    }

    // Migration 30: Keep the database small. Rows in sync_queue that were already
    // synced are never read again, but each holds a full JSON payload, and the whole
    // file is rewritten on every save. Drop the ones older than 14 days.
    try {
      db.run(
        `DELETE FROM sync_queue WHERE status = 'synced' AND COALESCE(synced_at, created_at) < datetime('now', '-14 days');`
      )
      const removed = db.getRowsModified ? db.getRowsModified() : 0
      if (removed > 0) console.log(`[Migration-30] Removed ${removed} old synced sync_queue rows.`)
      if (removed > 2000) {
        db.run('VACUUM;')
        console.log('[Migration-30] Database compacted (VACUUM).')
      }
    } catch (e) {
      console.warn('[Migration-30] sync_queue cleanup notice:', e)
    }

    // Migration 31: Nexi AI action audit log (local only, never synced).
    // One row per change the AI assistant proposed and the user confirmed or cancelled.
    try {
      db.run(`
        CREATE TABLE IF NOT EXISTS ai_action_log (
          id            TEXT PRIMARY KEY,
          session_id    TEXT,
          kind          TEXT NOT NULL,
          status        TEXT NOT NULL,
          title         TEXT,
          payload       TEXT,
          result        TEXT,
          error         TEXT,
          shop_id       TEXT,
          user_id       TEXT,
          user_name     TEXT,
          user_role     TEXT,
          proposed_at   TEXT,
          resolved_at   TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );
      `)
      db.run(`CREATE INDEX IF NOT EXISTS idx_ai_action_log_resolved ON ai_action_log(resolved_at);`)
    } catch (e) {
      console.warn('[Migration-31] ai_action_log notice:', e)
    }

    // Migration 32: undo support for Nexi actions.
    try {
      const cols = (db.exec(`PRAGMA table_info(ai_action_log);`)[0]?.values || []).map((v: any[]) => v[1])
      for (const col of ['undo_data TEXT', 'undone_at TEXT', 'undone_by TEXT', 'undo_message TEXT']) {
        if (!cols.includes(col.split(' ')[0])) db.run(`ALTER TABLE ai_action_log ADD COLUMN ${col};`)
      }
    } catch (e) {
      console.warn('[Migration-32] ai_action_log undo columns notice:', e)
    }

    try { db.run('PRAGMA optimize;') } catch (_) {}

    console.log(`[Migration] All migrations applied. DB version set to ${MASTER_DB_VERSION}.`)
  }

  runMigrations(rawDb)

  // Update shop name and official details (safe update, never deletes data)
  try {
    rawDb.run(`
      UPDATE shops 
      SET name = 'Rajawaththa Super',
          address = 'Rajawaththa Super',
          phone = '071-1172201',
          receipt_footer = 'Thank you for shopping at Rajawaththa Super!'
      WHERE id = 'b0000000-0000-0000-0000-000000000001';
    `)
    rawDb.run(`
      UPDATE shops 
      SET name = 'Rajawaththa Super - Branch 2',
          address = 'Rajawaththa Super - Branch 2',
          receipt_footer = 'Thank you for shopping at Rajawaththa Super!'
      WHERE id = 'b0000000-0000-0000-0000-000000000002';
    `)
  } catch (shopErr) {
    console.warn('[Database] Notice on shop details update:', shopErr)
  }

  // Save all migration changes to disk
  try {
    const migratedData = rawDb.export()
    fs.writeFileSync(dbPath, Buffer.from(migratedData))
    lastMtime = fs.statSync(dbPath).mtimeMs
    console.log(`[Database] Migration changes saved to disk.`)
  } catch (saveErr) {
    console.warn('[Database] Failed to save migration changes:', saveErr)
  }

  // ─────────────────────────────────────────────────────────────────────────
  // PERSISTENCE
  // sql.js keeps the database in memory; saving means exporting the WHOLE
  // database and writing it to disk, so the cost of a save grows with the data.
  // Previously every single db.run() saved, so one sale (order + items + stock +
  // payments + queue ≈ 20–40 statements) rewrote the full file 20–40 times.
  //
  // Now:
  //  • run()/exec() only mark the DB dirty and schedule ONE save shortly after
  //    the burst of writes ends (debounced, with a max wait).
  //  • save()/batch() flush right away, so a finished sale is on disk at once,
  //    but as a single write instead of dozens.
  //  • Writes go to a temp file and are renamed over the DB file, so a power cut
  //    mid-write can never leave a half-written (corrupt) database.
  //  • The disk write itself runs asynchronously, so a slow disk does not freeze
  //    the app; writes are serialised and only the newest snapshot is written.
  // ─────────────────────────────────────────────────────────────────────────
  const SAVE_DEBOUNCE_MS = 400
  const SAVE_MAX_WAIT_MS = 2000
  const RELOAD_CHECK_INTERVAL_MS = 1500
  const tmpPath = `${dbPath}.tmp`

  let dirty = false
  let firstDirtyAt = 0
  let saveTimer: NodeJS.Timeout | null = null
  let writing = false
  let pendingSnapshot: Uint8Array | null = null
  let writeIdleWaiters: Array<() => void> = []
  let lastReloadCheck = 0

  const writeSnapshotSync = (data: Uint8Array) => {
    const buf = Buffer.from(data)
    try {
      fs.writeFileSync(tmpPath, buf)
      fs.renameSync(tmpPath, dbPath)
    } catch (err) {
      // Rename can fail on Windows if another program briefly holds the file
      // (antivirus, backup tool). Fall back to a direct write.
      console.warn('[Database] Atomic save failed, writing directly:', err)
      fs.writeFileSync(dbPath, buf)
    }
    try { lastMtime = fs.statSync(dbPath).mtimeMs } catch {}
  }

  const drainWrites = async () => {
    if (writing) return
    writing = true
    try {
      while (pendingSnapshot) {
        const data = pendingSnapshot
        pendingSnapshot = null
        const buf = Buffer.from(data)
        try {
          await fs.promises.writeFile(tmpPath, buf)
          await fs.promises.rename(tmpPath, dbPath)
        } catch (err) {
          console.warn('[Database] Atomic save failed, writing directly:', err)
          try {
            await fs.promises.writeFile(dbPath, buf)
          } catch (err2) {
            console.error('[Database] Saving database failed:', err2)
            dirty = true // retry with the next save
          }
        }
        try { lastMtime = fs.statSync(dbPath).mtimeMs } catch {}
      }
    } finally {
      writing = false
      const waiters = writeIdleWaiters
      writeIdleWaiters = []
      waiters.forEach((w) => w())
    }
  }

  /** Snapshot the in-memory DB now and write it to disk in the background. */
  const flushNow = () => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    if (!dirty) return
    dirty = false
    firstDirtyAt = 0
    pendingSnapshot = rawDb.export() // newest snapshot replaces any not-yet-written one
    void drainWrites()
  }

  const scheduleSave = () => {
    const now = Date.now()
    if (!dirty) {
      dirty = true
      firstDirtyAt = now
    }
    if (saveTimer) clearTimeout(saveTimer)
    const waited = now - firstDirtyAt
    const delay = waited >= SAVE_MAX_WAIT_MS ? 0 : Math.min(SAVE_DEBOUNCE_MS, SAVE_MAX_WAIT_MS - waited)
    saveTimer = setTimeout(flushNow, delay)
  }

  const markDirtyAndFlush = () => {
    dirty = true
    flushNow()
  }

  // Dev setups may share the DB file with another process (e.g. the C# API), so
  // pick up external changes — but never while we have unsaved or in-flight
  // changes of our own (reloading then would throw our newest data away), and
  // check the file at most every RELOAD_CHECK_INTERVAL_MS instead of on every query.
  const reloadFromDiskIfNeeded = () => {
    if (dirty || writing || pendingSnapshot) return
    const now = Date.now()
    if (now - lastReloadCheck < RELOAD_CHECK_INTERVAL_MS) return
    lastReloadCheck = now
    try {
      const stats = fs.statSync(dbPath)
      if (stats.mtimeMs > lastMtime) {
        const filebuffer = fs.readFileSync(dbPath)
        rawDb = new SQL.Database(filebuffer)
        lastMtime = stats.mtimeMs
      }
    } catch (e) {
      // file missing or locked — keep using the in-memory copy
    }
  }

  /** Write any unsaved changes and wait until they are on disk (used on app quit). */
  flushAndWait = async () => {
    flushNow()
    if (writing || pendingSnapshot) {
      await new Promise<void>((resolve) => writeIdleWaiters.push(resolve))
    }
  }

  /** Last-resort synchronous save (process exit). */
  flushSyncOnExit = () => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    if (!dirty && !pendingSnapshot) return
    try {
      writeSnapshotSync(rawDb.export())
      dirty = false
      pendingSnapshot = null
    } catch (e) {
      console.error('[Database] Final save failed:', e)
    }
  }

  dbInstance = {
    get db() {
      return rawDb
    },
    dbPath,
    save: markDirtyAndFlush,
    run: (sql: string, params: any[] = []) => {
      reloadFromDiskIfNeeded()
      rawDb.run(sql, params)
      scheduleSave()
    },
    exec: (sql: string) => {
      reloadFromDiskIfNeeded()
      rawDb.exec(sql)
      scheduleSave()
    },
    query: <T = any>(sql: string, params: any[] = []): T[] => {
      reloadFromDiskIfNeeded()
      ;[sql, params] = optimizeDateFilters(sql, params)
      const stmt = rawDb.prepare(sql)
      try {
        stmt.bind(params)
        const results: T[] = []
        while (stmt.step()) {
          results.push(stmt.getAsObject() as T)
        }
        return results
      } finally {
        stmt.free()
      }
    },
    queryOne: <T = any>(sql: string, params: any[] = []): T | undefined => {
      reloadFromDiskIfNeeded()
      ;[sql, params] = optimizeDateFilters(sql, params)
      const stmt = rawDb.prepare(sql)
      try {
        stmt.bind(params)
        return stmt.step() ? (stmt.getAsObject() as T) : undefined
      } finally {
        stmt.free()
      }
    },
    batch: (fn: (exec: (sql: string, params?: any[]) => void) => void) => {
      reloadFromDiskIfNeeded()
      rawDb.run('BEGIN TRANSACTION;')
      try {
        fn((sql: string, params: any[] = []) => rawDb.run(sql, params))
        rawDb.run('COMMIT;')
      } catch (err) {
        try { rawDb.run('ROLLBACK;') } catch (_) {}
        throw err
      }
      markDirtyAndFlush()
    }
  }

  return dbInstance
}

let flushAndWait: () => Promise<void> = async () => {}
let flushSyncOnExit: () => void = () => {}

/** Write any unsaved changes to disk and wait for the write to finish. Call before quitting. */
export const flushDatabase = (): Promise<void> => flushAndWait()

/** Synchronous last-chance save, for process exit handlers. */
export const flushDatabaseSync = (): void => flushSyncOnExit()

// ─────────────────────────────────────────────────────────────────────────
// DATE-FILTER OPTIMISER
// Reports filter orders by *local* calendar date with expressions such as
//   COALESCE(strftime('%Y-%m-%d', o.created_at, 'localtime'), substr(o.created_at, 1, 10)) >= ?
// SQLite cannot use an index for that, so every report scanned every order ever
// made — slower each day. This rewrites each such filter to ALSO carry a plain
// range on the raw column, which the created_at indexes can use:
//   (o.created_at >= date(?, '-1 day') AND <original expression> >= ?)
// The original expression is kept, so results are exactly the same; the extra
// range is a ±1-day superset (local time is never more than 14 h from UTC), and
// it is disabled (COALESCE to '' / '~') if the parameter is not a valid date.
// ─────────────────────────────────────────────────────────────────────────
const DATE_FILTER_RE =
  /(COALESCE\(strftime\('%Y-%m-%d',\s*([A-Za-z_][\w.]*),\s*'localtime'\),\s*substr\(\2,\s*1,\s*10\)\)|substr\(([A-Za-z_][\w.]*(?:_at|date)),\s*1,\s*10\))\s*(>=|<=|=)\s*\?/g

const optimizedSqlCache = new Map<string, { sql: string; plan: number[] | null }>()

/** Count `?` placeholders in sql[0..end), ignoring ones inside quoted literals. */
const countPlaceholders = (sql: string, end: number): number => {
  let n = 0
  let quote: string | null = null
  for (let i = 0; i < end; i++) {
    const c = sql[i]
    if (quote) {
      if (c === quote) quote = null
    } else if (c === "'" || c === '"') {
      quote = c
    } else if (c === '?') {
      n++
    }
  }
  return n
}

export const optimizeDateFilters = (sql: string, params: any[]): [string, any[]] => {
  if (!Array.isArray(params) || sql.indexOf("1, 10)") === -1) return [sql, params]

  let cached = optimizedSqlCache.get(sql)
  if (!cached) {
    // plan[i] = index of the original param that new param i takes its value from
    if (/\?\d|[:@$][A-Za-z_]/.test(sql)) {
      cached = { sql, plan: null } // numbered/named params: leave untouched
    } else {
      const total = countPlaceholders(sql, sql.length)
      const plan: number[] = []
      let out = ''
      let last = 0
      let consumed = 0
      let changed = false
      for (const m of sql.matchAll(DATE_FILTER_RE)) {
        const start = m.index as number
        const end = start + m[0].length
        const paramIdx = countPlaceholders(sql, end) - 1
        // copy text and placeholders before this match unchanged
        out += sql.slice(last, start)
        for (; consumed < paramIdx; consumed++) plan.push(consumed)
        const expr = m[1]
        const col = m[2] || m[3]
        const op = m[4]
        const lower = `${col} >= COALESCE(date(?, '-1 day'), '')`
        const upper = `${col} < COALESCE(date(?, '+2 day'), '~')`
        if (op === '>=') {
          out += `(${lower} AND ${expr} >= ?)`
          plan.push(paramIdx, paramIdx)
        } else if (op === '<=') {
          out += `(${upper} AND ${expr} <= ?)`
          plan.push(paramIdx, paramIdx)
        } else {
          out += `(${lower} AND ${upper} AND ${expr} = ?)`
          plan.push(paramIdx, paramIdx, paramIdx)
        }
        consumed = paramIdx + 1
        last = end
        changed = true
      }
      if (!changed) {
        cached = { sql, plan: null }
      } else {
        out += sql.slice(last)
        for (; consumed < total; consumed++) plan.push(consumed)
        cached = { sql: out, plan }
      }
    }
    if (optimizedSqlCache.size > 500) optimizedSqlCache.clear()
    optimizedSqlCache.set(sql, cached)
  }

  if (!cached.plan) return [sql, params]
  return [cached.sql, cached.plan.map((i) => params[i])]
}

export const seedInitialLocalData = (db: any) => {
  console.log('[Database] Seeding complete default branch, categories, products and operators...')

  // 1. Seed Shops (Rajawaththa Super)
  db.run(`
    INSERT OR REPLACE INTO shops (id, name, branch_code, address, phone, email, currency, receipt_footer)
    VALUES 
      (
        'b0000000-0000-0000-0000-000000000001',
        'Rajawaththa Super',
        'B1',
        'Rajawaththa Super',
        '071-1172201',
        'info@rajawaththasuper.lk',
        'LKR',
        'Thank you for shopping at Rajawaththa Super!'
      ),
      (
        'b0000000-0000-0000-0000-000000000002',
        'Rajawaththa Super - Branch 2',
        'B2',
        'Rajawaththa Super - Branch 2',
        '071-1172201',
        'branch2@rajawaththasuper.lk',
        'LKR',
        'Thank you for shopping at Rajawaththa Super!'
      );
  `)

  // 2. Seed Default Operators (Cashier PIN: 223344, Owner/Manager PIN: 843522, Branch2: 886655)
  db.run(`
    INSERT OR REPLACE INTO users (id, shop_id, name, email, pin_hash, password_hash, role, is_active)
    VALUES 
      ('u0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Mr.Malinda', 'owner@rj.com', '843522', 'JanakaW@2024!', 'owner', 1),
      ('u0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'Sunil Jayasinghe (Manager)', 'manager@rj.com', '843522', 'manager123', 'manager', 1),
      ('u0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000001', 'Cashier 01', 'cashier1@rj.com', '223344', 'WB_Cash1#2024', 'cashier', 1),
      ('u0000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000001', 'Cashier 02', 'cashier2@rj.com', '223344', 'WB_Cash2#2024', 'cashier', 1),
      ('u0000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000002', 'Wasana Cake - Poojapitiya', 'branch2@wasanacake.com', '886655', '886655', 'cashier', 1);
  `)

  // 3. Seed 12 Core Grocery Shop Categories
  db.run(`
    INSERT OR REPLACE INTO categories (id, name, code_prefix, color, icon, sort_order, is_active)
    VALUES 
      ('cat-groc-rice', 'Rice, Grains & Pulses', 'RCE', '#b45309', 'package', 1, 1),
      ('cat-groc-spices', 'Spices, Oil & Cooking', 'SPC', '#dc2626', 'flame', 2, 1),
      ('cat-groc-dairy', 'Dairy, Eggs & Chilled', 'DRY', '#0ea5e9', 'droplet', 3, 1),
      ('cat-groc-produce', 'Fresh Veg & Fruits', 'PRD', '#16a34a', 'leaf', 4, 1),
      ('536a3768-5597-4c7c-ad09-c877796aff54', 'Beverages & Drinks', 'BEV', '#10b981', 'coffee', 5, 1),
      ('50990b73-4919-460f-85f1-848b8f0838f7', 'Sweets & Chocolates', 'SWT', '#a855f7', 'cookie', 6, 1),
      ('48685b8b-b44d-4caa-b9c1-490155e87ea3', 'Biscuits & Snacks', 'SNK', '#f59e0b', 'cookie', 7, 1),
      ('c40fc4e3-9a5b-477b-aa4d-b256f0a74267', 'Bakery & Breads', 'BAK', '#ec4899', 'croissant', 8, 1),
      ('56187eec-97ca-41b4-9d11-171e664a79af', 'Meat, Fish & Frozen', 'FRZ', '#06b6d4', 'snowflake', 9, 1),
      ('cat-groc-personal', 'Personal Care & Health', 'PER', '#8b5cf6', 'sparkles', 10, 1),
      ('cat-groc-household', 'Household & Cleaning', 'HHD', '#3b82f6', 'home', 11, 1),
      ('cat-groc-general', 'Stationery & General', 'GEN', '#64748b', 'tag', 12, 1);
  `)

  // 4. App Settings (db_version) — keep product catalog clean until shop adds items
  db.run(`
    INSERT OR REPLACE INTO settings (key, value)
    VALUES ('db_version', '3');
  `)
}
