import { contextBridge, ipcRenderer } from 'electron'
import type { AIActionPreview, AIActionLogRow } from './services/ai/aiActions'
import type { AIReportCard } from './services/ai/aiReports'

export type { AIActionPreview, AIActionLogRow, AIReportCard }

export interface AIProviderKeyInfo {
  hasKey: boolean
  keySource: 'settings' | 'env' | 'none'
  keyHint: string
}

export interface AIConfigInfo {
  enabled: boolean
  provider: 'gemini' | 'claude'
  model: string
  geminiModel: string
  effort: 'low' | 'medium' | 'high'
  /** True when the active provider has a key. */
  hasApiKey: boolean
  keySource: 'settings' | 'env' | 'none'
  keyHint: string
  claude: AIProviderKeyInfo
  gemini: AIProviderKeyInfo
  models: { id: string; label: string }[]
  geminiModels: { id: string; label: string }[]
}

export interface AIChatContextInput {
  shopId?: string
  shopName?: string
  userId?: string
  userName?: string
  role?: string
  page?: string
}

export type AIStreamEvent =
  | { sessionId: string; type: 'turn-start' }
  | { sessionId: string; type: 'text'; delta: string }
  | { sessionId: string; type: 'tool-start'; toolUseId: string; name: string; input: unknown }
  | { sessionId: string; type: 'tool-end'; toolUseId: string; name: string; ok: boolean; error?: string }
  | { sessionId: string; type: 'done'; stopReason: string; usage: { input: number; output: number; cacheRead: number } }
  | { sessionId: string; type: 'error'; code: string; message: string }
  | { sessionId: string; type: 'action'; action: AIActionPreview }
  | { sessionId: string; type: 'report'; report: AIReportCard }

// Custom APIs for renderer
export interface ElectronAPI {
  // Database Operations
  dbQuery: (channel: string, data?: any) => Promise<any>
  getProducts: (shopId?: string) => Promise<any[]>
  getProductByBarcode: (params: { shopId?: string; barcode: string }) => Promise<any>
  upsertProduct: (product: any) => Promise<void>
  deleteProduct: (id: string) => Promise<{ success: boolean; softDeleted: boolean }>
  getCategories: (shopId?: string) => Promise<any[]>
  upsertCategory: (category: any) => Promise<void>
  
  // Suppliers Management
  getSuppliers: () => Promise<any[]>
  createSupplier: (data: any) => Promise<any>
  updateSupplier: (id: string, data: any) => Promise<any>
  deleteSupplier: (id: string) => Promise<boolean>
  getSupplierPayments: (params?: any) => Promise<any[]>
  createSupplierPayment: (data: any) => Promise<any>
  deleteSupplierPayment: (id: string) => Promise<boolean>

  // Customer Credit & Debt Management
  getCustomers: (shopId?: string) => Promise<any[]>
  getCustomerById: (id: string) => Promise<any | null>
  createCustomer: (data: any) => Promise<any>
  updateCustomer: (id: string, data: any) => Promise<any>
  deleteCustomer: (id: string) => Promise<boolean>
  getCustomerPayments: (params?: any) => Promise<any[]>
  createCustomerPayment: (data: any) => Promise<any>
  deleteCustomerPayment: (id: string) => Promise<boolean>
  getCustomerCreditOrders: (params?: any) => Promise<any[]>

  // Stock Movement & Purchases
  getStockPurchases: (params?: any) => Promise<any[]>
  recordStockMovement: (movement: any) => Promise<any>

  // Expenses Management
  getExpenses: (params?: any) => Promise<any[]>
  getExpenseById: (id: string) => Promise<any>
  createExpense: (expense: any) => Promise<any>
  updateExpense: (id: string, expense: any) => Promise<any>
  deleteExpense: (id: string) => Promise<{ success: boolean }>
  getExpenseSummary: (params?: any) => Promise<any>
  printExpenseVoucher: (data: any, printerName?: string) => Promise<{ success: boolean; message?: string; printerUsed?: string }>

  // Cash Session (Opening Float)
  getTodayCashSession: (terminalIdOrParams?: string | { terminalId?: string; shopId?: string }) => Promise<any | null>
  getCashSessionByDate: (date: string, terminalId?: string, shopId?: string) => Promise<any | null>
  createCashSession: (data: {
    openingFloat: number
    shopId?: string
    cashierId?: string
    cashierName?: string
    terminalId?: string
    notes?: string
    sessionDate?: string
    mode?: 'set' | 'add'
  }) => Promise<any>
  getRecentCashSessions: (limit?: number) => Promise<any[]>

  // Cake Orders Management
  getCakeOrders: (params?: any) => Promise<any[]>
  getCakeOrderById: (id: string) => Promise<any>
  getCakeOrdersDueCount: (shopId?: string) => Promise<number>
  getUpcomingCakeOrders: (params?: { shopId?: string; limit?: number }) => Promise<any[]>
  getCakeOrderSummary: (shopId?: string) => Promise<any>
  getNextCakeOrderNo: (shopId?: string) => Promise<string>
  createCakeOrder: (data: any) => Promise<any>
  updateCakeOrderStatus: (id: string, status: string) => Promise<any>
  collectCakeOrderBalance: (id: string, paymentMethod: string) => Promise<any>
  deleteCakeOrder: (id: string) => Promise<any>
  printCakeOrderSlip: (data: any, printerName?: string) => Promise<{ success: boolean; message?: string; printerUsed?: string }>

  // Hardware & Printing
  getPrinters: () => Promise<any[]>
  printReceipt: (receiptData: any, printerName?: string, options?: { interactive?: boolean }) => Promise<{ success: boolean; message?: string; printerUsed?: string }>
  testPrint: (printerName?: string) => Promise<{ success: boolean; message?: string; printerUsed?: string }>
  openCashDrawer: () => Promise<{ success: boolean; message?: string; printerUsed?: string }>
  
  // Image Storage (AppData)
  saveProductImage: (sourceFilePath: string) => Promise<{ success: boolean; relativePath?: string; error?: string }>
  saveBase64Image: (base64Data: string, prefix?: string) => Promise<{ success: boolean; relativePath?: string; error?: string }>
  selectImageDialog: () => Promise<string | null>
  
  // Sync & Cloud
  getPendingSyncCount: () => Promise<number>
  triggerSync: () => Promise<{ success: boolean; count?: number; error?: string }>
  getSupabaseConfig: () => Promise<{ url: string; anonKey: string; isReachable: boolean }>
  saveSupabaseConfig: (params: { url: string; anonKey: string; resyncAll?: boolean }) => Promise<{ success: boolean; message: string; syncedCount?: number }>
  getSupabaseSetupSql: () => Promise<string>
  
  // Local .NET API Info
  getApiUrl: () => Promise<string>
  getAppVersion: () => Promise<string>

  // Auto-Updater
  checkForUpdates: () => Promise<any>
  installUpdate: () => Promise<void>
  getUpdaterStatus: () => Promise<any>
  onUpdaterStatus: (callback: (status: any) => void) => () => void

  // AI Assistant
  aiGetConfig: () => Promise<AIConfigInfo>
  aiSaveConfig: (input: { enabled?: boolean; provider?: 'gemini' | 'claude'; model?: string; geminiModel?: string; effort?: string; apiKey?: string | null; geminiKey?: string | null }) => Promise<AIConfigInfo>
  aiTestConnection: () => Promise<{ ok: boolean; message: string }>
  aiSendMessage: (params: { sessionId: string; text: string; context?: AIChatContextInput }) => Promise<{ ok: boolean; code?: string; message?: string }>
  aiCancel: (sessionId: string) => Promise<boolean>
  aiResetSession: (sessionId: string) => Promise<boolean>
  aiResolveAction: (params: { actionId: string; decision: 'confirm' | 'cancel'; userId?: string }) => Promise<{ ok: boolean; action?: AIActionPreview; message?: string }>
  aiGetActionLog: (limit?: number) => Promise<AIActionLogRow[]>
  aiExportReport: (params: { reportId: string; format: 'pdf' | 'xlsx' }) => Promise<{ ok: boolean; path?: string; cancelled?: boolean; message?: string }>
  aiOpenFile: (params: { path: string; reveal?: boolean }) => Promise<{ ok: boolean; message?: string }>
  reportsBuild: (params: { input: Record<string, unknown>; context?: AIChatContextInput }) => Promise<{ ok: boolean; report?: AIReportCard; message?: string }>
  insightsGet: (params: { kind: 'reorder' | 'dead_stock' | 'data_issues' | 'basket'; options?: Record<string, number>; context?: AIChatContextInput }) => Promise<{ ok: boolean; data?: any; message?: string }>
  aiUndoAction: (params: { actionId: string; userId?: string; userName?: string; role?: string }) => Promise<{ ok: boolean; message: string; action?: AIActionPreview | null }>
  onAIEvent: (callback: (event: AIStreamEvent) => void) => () => void
}

const electronAPI: ElectronAPI = {
  dbQuery: (channel, data) => ipcRenderer.invoke(channel, data),
  getProducts: (shopId) => ipcRenderer.invoke('db:get-products', shopId),
  getProductByBarcode: (params) => ipcRenderer.invoke('db:get-product-by-barcode', params),
  upsertProduct: (product) => ipcRenderer.invoke('db:upsert-product', product),
  deleteProduct: (id) => ipcRenderer.invoke('db:delete-product', id),
  getCategories: (shopId) => ipcRenderer.invoke('db:get-categories', shopId),
  upsertCategory: (category) => ipcRenderer.invoke('db:upsert-category', category),

  // Suppliers
  getSuppliers: () => ipcRenderer.invoke('db:get-suppliers'),
  createSupplier: (data) => ipcRenderer.invoke('db:create-supplier', data),
  updateSupplier: (id, data) => ipcRenderer.invoke('db:update-supplier', { id, data }),
  deleteSupplier: (id) => ipcRenderer.invoke('db:delete-supplier', id),
  getSupplierPayments: (params) => ipcRenderer.invoke('db:get-supplier-payments', params),
  createSupplierPayment: (data) => ipcRenderer.invoke('db:create-supplier-payment', data),
  deleteSupplierPayment: (id) => ipcRenderer.invoke('db:delete-supplier-payment', id),

  // Customer Credit & Debt
  getCustomers: (shopId) => ipcRenderer.invoke('db:get-customers', shopId),
  getCustomerById: (id) => ipcRenderer.invoke('db:get-customer-by-id', id),
  createCustomer: (data) => ipcRenderer.invoke('db:create-customer', data),
  updateCustomer: (id, data) => ipcRenderer.invoke('db:update-customer', { id, data }),
  deleteCustomer: (id) => ipcRenderer.invoke('db:delete-customer', id),
  getCustomerPayments: (params) => ipcRenderer.invoke('db:get-customer-payments', params),
  createCustomerPayment: (data) => ipcRenderer.invoke('db:create-customer-payment', data),
  deleteCustomerPayment: (id) => ipcRenderer.invoke('db:delete-customer-payment', id),
  getCustomerCreditOrders: (params) => ipcRenderer.invoke('db:get-customer-credit-orders', params),

  // Stock Movements & Purchases
  getStockPurchases: (params) => ipcRenderer.invoke('db:get-stock-purchases', params),
  recordStockMovement: (movement) => ipcRenderer.invoke('db:record-stock-movement', movement),

  // Expenses
  getExpenses: (params) => ipcRenderer.invoke('db:get-expenses', params),
  getExpenseById: (id) => ipcRenderer.invoke('db:get-expense-by-id', id),
  createExpense: (expense) => ipcRenderer.invoke('db:create-expense', expense),
  updateExpense: (id, expense) => ipcRenderer.invoke('db:update-expense', { id, data: expense }),
  deleteExpense: (id) => ipcRenderer.invoke('db:delete-expense', id),
  getExpenseSummary: (params) => ipcRenderer.invoke('db:get-expense-summary', params),
  printExpenseVoucher: (data, printerName) => ipcRenderer.invoke('printer:print-expense-voucher', { data, printerName }),

  // Cash Sessions
  getTodayCashSession: (terminalIdOrParams) => ipcRenderer.invoke('db:get-today-cash-session', terminalIdOrParams),
  getCashSessionByDate: (date, terminalId, shopId) => ipcRenderer.invoke('db:get-cash-session-by-date', { date, terminalId, shopId }),
  createCashSession: (data) => ipcRenderer.invoke('db:create-cash-session', data),
  getRecentCashSessions: (limit) => ipcRenderer.invoke('db:get-recent-cash-sessions', limit),

  // Cake Orders
  getCakeOrders: (params) => ipcRenderer.invoke('db:get-cake-orders', params),
  getCakeOrderById: (id) => ipcRenderer.invoke('db:get-cake-order-by-id', id),
  getCakeOrdersDueCount: (shopId) => ipcRenderer.invoke('db:get-cake-orders-due-count', shopId),
  getUpcomingCakeOrders: (params) => ipcRenderer.invoke('db:get-upcoming-cake-orders', params),
  getCakeOrderSummary: (shopId) => ipcRenderer.invoke('db:get-cake-order-summary', shopId),
  getNextCakeOrderNo: (shopId) => ipcRenderer.invoke('db:get-next-cake-order-no', shopId),
  createCakeOrder: (data) => ipcRenderer.invoke('db:create-cake-order', data),
  updateCakeOrderStatus: (id, status) => ipcRenderer.invoke('db:update-cake-order-status', { id, status }),
  collectCakeOrderBalance: (id, paymentMethod) => ipcRenderer.invoke('db:collect-cake-order-balance', { id, paymentMethod }),
  deleteCakeOrder: (id) => ipcRenderer.invoke('db:delete-cake-order', id),
  printCakeOrderSlip: (data, printerName) => ipcRenderer.invoke('printer:print-cake-order-slip', { data, printerName }),

  getPrinters: () => ipcRenderer.invoke('printer:get-printers'),
  printReceipt: (receiptData, printerName, options) => ipcRenderer.invoke('printer:print-receipt', { data: receiptData, printerName, options }),
  testPrint: (printerName) => ipcRenderer.invoke('printer:test-print', printerName),
  openCashDrawer: () => ipcRenderer.invoke('printer:open-cash-drawer'),
  saveProductImage: (sourceFilePath) => ipcRenderer.invoke('image:save', sourceFilePath),
  saveBase64Image: (base64Data, prefix) => ipcRenderer.invoke('image:save-base64', { base64Data, prefix }),
  selectImageDialog: () => ipcRenderer.invoke('image:select-dialog'),
  getPendingSyncCount: () => ipcRenderer.invoke('sync:pending-count'),
  triggerSync: () => ipcRenderer.invoke('sync:trigger'),
  getSupabaseConfig: () => ipcRenderer.invoke('sync:get-config'),
  saveSupabaseConfig: (params) => ipcRenderer.invoke('sync:save-config', params),
  getSupabaseSetupSql: () => ipcRenderer.invoke('sync:get-setup-sql'),
  getApiUrl: () => ipcRenderer.invoke('app:get-api-url'),
  getAppVersion: () => ipcRenderer.invoke('app:get-version'),

  // Auto-Updater
  checkForUpdates: () => ipcRenderer.invoke('updater:check-for-updates'),
  installUpdate: () => ipcRenderer.invoke('updater:quit-and-install'),
  getUpdaterStatus: () => ipcRenderer.invoke('updater:get-status'),
  onUpdaterStatus: (callback: (status: any) => void) => {
    const handler = (_: any, status: any) => callback(status)
    ipcRenderer.on('updater:status', handler)
    return () => {
      ipcRenderer.removeListener('updater:status', handler)
    }
  },

  // AI Assistant
  aiGetConfig: () => ipcRenderer.invoke('ai:get-config'),
  aiSaveConfig: (input) => ipcRenderer.invoke('ai:save-config', input),
  aiTestConnection: () => ipcRenderer.invoke('ai:test-connection'),
  aiSendMessage: (params) => ipcRenderer.invoke('ai:send-message', params),
  aiCancel: (sessionId) => ipcRenderer.invoke('ai:cancel', sessionId),
  aiResetSession: (sessionId) => ipcRenderer.invoke('ai:reset-session', sessionId),
  aiResolveAction: (params) => ipcRenderer.invoke('ai:resolve-action', params),
  aiGetActionLog: (limit) => ipcRenderer.invoke('ai:get-action-log', limit),
  aiExportReport: (params) => ipcRenderer.invoke('ai:export-report', params),
  aiOpenFile: (params) => ipcRenderer.invoke('ai:open-file', params),
  reportsBuild: (params) => ipcRenderer.invoke('reports:build', params),
  insightsGet: (params) => ipcRenderer.invoke('insights:get', params),
  aiUndoAction: (params) => ipcRenderer.invoke('ai:undo-action', params),
  onAIEvent: (callback) => {
    const handler = (_: any, event: AIStreamEvent) => callback(event)
    ipcRenderer.on('ai:event', handler)
    return () => {
      ipcRenderer.removeListener('ai:event', handler)
    }
  }
}

// Use `contextBridge` to expose Electron APIs safely
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electronAPI', electronAPI)
  } catch (error) {
    console.error('Failed to expose electronAPI:', error)
  }
} else {
  // @ts-ignore (fallback)
  window.electronAPI = electronAPI
}
