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

  const MASTER_DB_VERSION = 17 // v17: Switch to new Supabase account (zvhknxxuyjsyfybpxqrk) & resync all local records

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
      const legacyCandidates = ['cake-shop-pos', 'Wasana Cake POS', 'wasana-cake-pos']
        .map((dir) => path.join(appData, dir, 'database', 'cakeshop_local.db'))
        .filter((p) => path.resolve(p) !== path.resolve(dbPath) && fs.existsSync(p))

      let best: { p: string; count: number } | null = null
      for (const p of legacyCandidates) {
        const count = getProductCount(fs.readFileSync(p))
        if (count > 0 && (!best || count > best.count)) best = { p, count }
      }
      if (best) {
        fs.copyFileSync(best.p, dbPath)
        console.log(`[Database] Migrated existing DB from legacy folder: ${best.p} (${best.count} products)`)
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
      } else if (existingProductCount < 5) {
        console.warn(`[Database] Existing DB appears empty (${existingProductCount} products and no history). Deploying from master template.`)
        needsMasterSeed = true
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
      const supCheck = db.exec("SELECT count(*) FROM suppliers")
      const supCount = supCheck?.[0]?.values?.[0]?.[0] || 0
      if (supCount === 0) {
        const defaultSuppliers = [
          ['sup-001', 'Ceylon Biscuits Ltd (CBL)', '011-5000000', 'Mr. Perera', 'Sales & Distribution', 'Pannipitiya'],
          ['sup-002', 'Maliban Biscuit Manufactories', '011-2655255', 'Mr. Fernando', 'Baking Division', 'Ratmalana'],
          ['sup-003', 'Fonterra Brands (Anchor Butter/Dairy)', '011-2678900', 'Customer Support', 'Dairy Supplies', 'Biyagama'],
          ['sup-004', 'Pelwatte Dairy Industries', '011-2300400', 'Distribution Desk', 'Fresh Milk & Butter', 'Colombo'],
          ['sup-005', 'Prima Ceylon Flour Mills', '011-2438888', 'Orders Desk', 'Flour & Premixes', 'Trincomalee / Colombo'],
          ['sup-006', 'Central Egg & Farm Supplies (Katugastota)', '077-8901234', 'Kamal', 'Daily Farm Fresh Eggs', 'Katugastota'],
          ['sup-007', 'Kandy Packaging & Cake Box World', '081-2233445', 'Nimal', 'Boxes, Ribbons, Boards', 'Kandy'],
          ['sup-008', 'General Market / Direct Cash Purchase', '071-1172201', 'Cashier / Chef', 'Local Market Ingredients', 'Katugastota Town']
        ]
        for (const s of defaultSuppliers) {
          db.run(
            `INSERT OR IGNORE INTO suppliers (id, name, phone, contact_person, notes, address) VALUES (?, ?, ?, ?, ?, ?)`,
            s
          )
        }
      }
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

    console.log(`[Migration] All migrations applied. DB version set to ${MASTER_DB_VERSION}.`)
  }

  runMigrations(rawDb)

  // Update shop address and phone to official details (safe update, never deletes data)
  try {
    rawDb.run(`
      UPDATE shops 
      SET address = 'Horana Wasana Bakers Galagedara Road Katugastota',
          phone = '071-1172201'
      WHERE id = 'b0000000-0000-0000-0000-000000000001';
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

  const reloadFromDiskIfNeeded = () => {
    try {
      if (fs.existsSync(dbPath)) {
        const stats = fs.statSync(dbPath)
        if (stats.mtimeMs > lastMtime) {
          const filebuffer = fs.readFileSync(dbPath)
          rawDb = new SQL.Database(filebuffer)
          lastMtime = stats.mtimeMs
        }
      }
    } catch (e) {
      console.warn('[Database] Failed to reload DB from disk:', e)
    }
  }

  const saveToDisk = () => {
    const data = rawDb.export()
    fs.writeFileSync(dbPath, Buffer.from(data))
    try {
      lastMtime = fs.statSync(dbPath).mtimeMs
    } catch {}
  }

  dbInstance = {
    db: rawDb,
    dbPath,
    save: saveToDisk,
    run: (sql: string, params: any[] = []) => {
      reloadFromDiskIfNeeded()
      rawDb.run(sql, params)
      saveToDisk()
    },
    exec: (sql: string) => {
      reloadFromDiskIfNeeded()
      rawDb.exec(sql)
      saveToDisk()
    },
    query: <T = any>(sql: string, params: any[] = []): T[] => {
      reloadFromDiskIfNeeded()
      const stmt = rawDb.prepare(sql)
      stmt.bind(params)
      const results: T[] = []
      while (stmt.step()) {
        results.push(stmt.getAsObject() as T)
      }
      stmt.free()
      return results
    },
    queryOne: <T = any>(sql: string, params: any[] = []): T | undefined => {
      reloadFromDiskIfNeeded()
      const stmt = rawDb.prepare(sql)
      stmt.bind(params)
      let result: T | undefined = undefined
      if (stmt.step()) {
        result = stmt.getAsObject() as T
      }
      stmt.free()
      return result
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
      saveToDisk()
    }
  }

  return dbInstance
}

export const seedInitialLocalData = (db: any) => {
  console.log('[Database] Seeding complete default branch, categories, products and operators...')

  // 1. Seed Shops (Katugastota & Poojapitiya)
  db.run(`
    INSERT OR REPLACE INTO shops (id, name, branch_code, address, phone, email, currency, receipt_footer)
    VALUES 
      (
        'b0000000-0000-0000-0000-000000000001',
        'Wasana Cake - Katugastota',
        'B1',
        'Horana Wasana Bakers Galagedara Road Katugastota',
        '071-1172201',
        'wasana@cakes.lk',
        'LKR',
        'Thank you for visiting Wasana Cake - Katugastota! 🎂'
      ),
      (
        'b0000000-0000-0000-0000-000000000002',
        'Wasana Cake - Poojapitiya',
        'B2',
        'Wasana Cake, Poojapitiya Road, Poojapitiya',
        '071-1172201',
        'poojapitiya@wasanacake.com',
        'LKR',
        'Thank you for visiting Wasana Cake - Poojapitiya! 🎂'
      );
  `)

  // 2. Seed Default Operators (PIN: 123456 / 843522 / 886655)
  db.run(`
    INSERT OR REPLACE INTO users (id, shop_id, name, email, pin_hash, password_hash, role, is_active)
    VALUES 
      ('u0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Janaka Ariyarathna (Owner)', 'owner@wasanabakes.lk', '843522', 'JanakaW@2024!', 'owner', 1),
      ('u0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'Sunil Jayasinghe (Manager)', 'manager@wasanabakes.lk', '843522', 'manager123', 'manager', 1),
      ('u0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000001', 'Cashier 01', 'cashier1@wasanabakes.lk', '843522', 'WB_Cash1#2024', 'cashier', 1),
      ('u0000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000001', 'Cashier 02', 'cashier2@wasanabakes.lk', '843522', 'WB_Cash2#2024', 'cashier', 1),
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

  // 4. Seed Products (Ritzbury) & Inventory
  db.run(`
    INSERT OR REPLACE INTO products (id, category_id, item_code, name, description, price, cost_price, barcode, unit, track_inventory, is_active, sync_status)
    VALUES
      ('e21d1c04-aafd-4f21-8913-1a01662dff22', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-001', 'Choco-La Kiddies Milk 20g', 'Ritzbury Choco-La Kiddies Milk 20g', 50.00, 0, 'SWT-001', 'pcs', 1, 1, 'synced'),
      ('d56678ff-22b0-48c9-921f-949fea55b7b0', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-002', 'Choco-La Milk Sweet 20g', 'Ritzbury Choco-La Milk Sweet 20g', 50.00, 0, 'SWT-002', 'pcs', 1, 1, 'synced'),
      ('2f4e7115-75b5-4d93-85e5-c7fab78e7b31', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-003', 'Choco-La Milk 45g', 'Ritzbury Choco-La Milk 45g', 100.00, 0, 'SWT-003', 'pcs', 1, 1, 'synced'),
      ('36fa3d50-2557-4a5b-9a64-66327817545c', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-004', 'Choco-La Peanut 45g', 'Ritzbury Choco-La Peanut 45g', 120.00, 0, 'SWT-004', 'pcs', 1, 1, 'synced'),
      ('94d1daa7-54a5-47dc-9193-300a7343ef46', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-005', 'Choco-La Milk 90g', 'Ritzbury Choco-La Milk 90g', 200.00, 0, 'SWT-005', 'pcs', 1, 1, 'synced'),
      ('1da3b3c5-3358-485e-a366-8e3409364358', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-006', 'Roccoa Milk IBB 25g', 'Ritzbury Roccoa Milk IBB 25g', 170.00, 0, 'SWT-006', 'pcs', 1, 1, 'synced'),
      ('b6ac1022-21bb-443e-9d5d-5fbaa74a252b', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-007', 'Roccoa Milk IBB 45g', 'Ritzbury Roccoa Milk IBB 45g', 280.00, 0, 'SWT-007', 'pcs', 1, 1, 'synced'),
      ('6ce55cf9-77db-4d51-9191-b854a79ccf3f', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-008', 'Roccoa Milk IBB 90g', 'Ritzbury Roccoa Milk IBB 90g', 570.00, 0, 'SWT-008', 'pcs', 1, 1, 'synced'),
      ('02578d5b-3cc9-4f43-8ccb-c634d3f39ad2', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-009', 'Ritzbury Milk 45g', 'Ritzbury Ritzbury Milk 45g', 140.00, 0, 'SWT-009', 'pcs', 1, 1, 'synced'),
      ('778f1a0a-da41-4aec-b6ef-c4e81745c356', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-010', 'Ritzbury Milk Sweet 93g', 'Ritzbury Ritzbury Milk Sweet 93g', 230.00, 0, 'SWT-010', 'pcs', 1, 1, 'synced'),
      ('3382985e-25a2-4dd4-9476-b31c5505d3f3', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-011', 'Ritzbury Cashew 93g', 'Ritzbury Ritzbury Cashew 93g', 380.00, 0, 'SWT-011', 'pcs', 1, 1, 'synced'),
      ('f93696b5-e2cf-40f2-aba9-41e1afb606e9', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-012', 'Ritzbury Milk 170g', 'Ritzbury Ritzbury Milk 170g', 530.00, 0, 'SWT-012', 'pcs', 1, 1, 'synced'),
      ('94618602-0332-4c5e-a72f-f27e23c4bed7', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-013', 'Bubbles 30g', 'Ritzbury Bubbles 30g', 100.00, 0, 'SWT-013', 'pcs', 1, 1, 'synced'),
      ('5f0622ba-a560-47b6-82f3-775eca57cdf3', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-014', 'Bubbles 100g', 'Ritzbury Bubbles 100g', 250.00, 0, 'SWT-014', 'pcs', 1, 1, 'synced'),
      ('776aedc9-6766-437a-974f-7b0f5658f8ba', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-015', 'Bubbles 170g', 'Ritzbury Bubbles 170g', 450.00, 0, 'SWT-015', 'pcs', 1, 1, 'synced'),
      ('163de812-8386-4eff-8bf8-f859846e59a4', '50990b73-4919-460f-85f1-848b8f0838f7', 'SWT-016', 'Revello Milk 50g', 'Ritzbury Revello Milk 50g', 350.00, 0, 'SWT-016', 'pcs', 1, 1, 'synced'),
      ('64f3ae02-f174-41b4-b40a-50c8de4ac6eb', '48685b8b-b44d-4caa-b9c1-490155e87ea3', 'BIS-001', 'Chocolate Fingers 18g', 'Ritzbury Chocolate Fingers 18g', 40.00, 0, 'BIS-001', 'pcs', 1, 1, 'synced'),
      ('343a4b16-bfb2-44f0-ac4c-b2ab1ea5d4b4', '48685b8b-b44d-4caa-b9c1-490155e87ea3', 'BIS-002', 'Chocolate Fingers 40g', 'Ritzbury Chocolate Fingers 40g', 100.00, 0, 'BIS-002', 'pcs', 1, 1, 'synced');
  `)

  db.run(`
    INSERT OR REPLACE INTO inventory (id, product_id, quantity, min_quantity, updated_at)
    VALUES
      ('6afd7a0e-fa59-4dbb-809c-ab07ae70b1be', 'e21d1c04-aafd-4f21-8913-1a01662dff22', 50, 5, datetime('now')),
      ('be3928d9-39ad-424a-b1c3-8fce54e1a65e', 'd56678ff-22b0-48c9-921f-949fea55b7b0', 50, 5, datetime('now')),
      ('34840227-9dd4-4e88-a3d0-f56dc5cdc718', '2f4e7115-75b5-4d93-85e5-c7fab78e7b31', 50, 5, datetime('now')),
      ('ca0d438c-ac8d-4067-b3ec-7223a16825b5', '36fa3d50-2557-4a5b-9a64-66327817545c', 50, 5, datetime('now')),
      ('a896837d-9d74-407f-99ad-11c1ecd1c27e', '94d1daa7-54a5-47dc-9193-300a7343ef46', 50, 5, datetime('now')),
      ('d96ca519-2962-4af2-9961-5647dcd8d012', '1da3b3c5-3358-485e-a366-8e3409364358', 50, 5, datetime('now')),
      ('b444aaf0-fd78-4f6b-86f5-1799b7b7adb0', 'b6ac1022-21bb-443e-9d5d-5fbaa74a252b', 50, 5, datetime('now')),
      ('ffe5af74-32e4-4469-87c8-7916adf68c57', '6ce55cf9-77db-4d51-9191-b854a79ccf3f', 50, 5, datetime('now')),
      ('24dbbfc3-84e2-4a6e-a196-d93ee0764a02', '02578d5b-3cc9-4f43-8ccb-c634d3f39ad2', 50, 5, datetime('now')),
      ('5db79c47-bfcb-40e7-a823-866534892729', '778f1a0a-da41-4aec-b6ef-c4e81745c356', 50, 5, datetime('now')),
      ('fb7fecb0-1957-4f7a-bdc0-ef9d4c567171', '3382985e-25a2-4dd4-9476-b31c5505d3f3', 50, 5, datetime('now')),
      ('cd6e8731-8bae-432b-aba2-8dab7fca88df', 'f93696b5-e2cf-40f2-aba9-41e1afb606e9', 50, 5, datetime('now')),
      ('8099bc9a-fb29-41d1-b08b-b270f071fd7a', '94618602-0332-4c5e-a72f-f27e23c4bed7', 50, 5, datetime('now')),
      ('49fd5159-ca4b-4380-bac4-1410af4d3cd7', '5f0622ba-a560-47b6-82f3-775eca57cdf3', 50, 5, datetime('now')),
      ('4dab1960-4596-4a6c-979a-1b96f061f66b', '776aedc9-6766-437a-974f-7b0f5658f8ba', 50, 5, datetime('now')),
      ('adaf0eea-13e3-4596-b025-236580890e5f', '163de812-8386-4eff-8bf8-f859846e59a4', 50, 5, datetime('now')),
      ('2ee8a2bd-e3fe-456e-9687-1612b051f636', '64f3ae02-f174-41b4-b40a-50c8de4ac6eb', 50, 5, datetime('now')),
      ('b3a18b55-f93a-417f-a396-141569029047', '343a4b16-bfb2-44f0-ac4c-b2ab1ea5d4b4', 50, 5, datetime('now'));
  `)

  // 5. Seed App Settings (db_version)
  db.run(`
    INSERT OR REPLACE INTO settings (key, value)
    VALUES ('db_version', '3');
  `)
}
