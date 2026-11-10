import { apiClient } from './apiClient'

export interface SupplierDto {
  id: string
  name: string
  phone?: string
  contactPerson?: string
  email?: string
  address?: string
  notes?: string
  createdAt?: string
}

export interface CreateSupplierRequest {
  name: string
  phone?: string
  contactPerson?: string
  email?: string
  address?: string
  notes?: string
}

export interface SupplierPaymentDto {
  id: string
  supplierId: string
  supplierName: string
  amount: number
  paymentMethod: string
  paymentDate: string
  referenceNo?: string
  notes?: string
  paidBy?: string
  shopId?: string
  createdAt: string
  syncStatus?: string
}

export interface CreateSupplierPaymentRequest {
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

export const suppliersApi = {
  getAll: async (): Promise<SupplierDto[]> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.getSuppliers) {
        return await (window as any).electronAPI.getSuppliers()
      }
      return await apiClient.get<SupplierDto[]>('/suppliers')
    } catch (err) {
      console.warn('[SuppliersApi] Failed to fetch suppliers:', err)
      return []
    }
  },

  create: async (data: CreateSupplierRequest): Promise<SupplierDto> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.createSupplier) {
        return await (window as any).electronAPI.createSupplier(data)
      }
      return await apiClient.post<SupplierDto>('/suppliers', data)
    } catch (err) {
      console.warn('[SuppliersApi] Failed to create supplier:', err)
      throw err
    }
  },

  update: async (id: string, data: CreateSupplierRequest): Promise<SupplierDto> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.updateSupplier) {
        return await (window as any).electronAPI.updateSupplier(id, data)
      }
      return await apiClient.put<SupplierDto>(`/suppliers/${id}`, data)
    } catch (err) {
      console.warn('[SuppliersApi] Failed to update supplier:', err)
      throw err
    }
  },

  delete: async (id: string): Promise<boolean> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.deleteSupplier) {
        return await (window as any).electronAPI.deleteSupplier(id)
      }
      await apiClient.delete(`/suppliers/${id}`)
      return true
    } catch (err) {
      console.warn('[SuppliersApi] Failed to delete supplier:', err)
      throw err
    }
  },

  // ─────────────────────────────────────────────────────────────
  // Supplier Payments
  // ─────────────────────────────────────────────────────────────
  getPayments: async (params?: { supplierId?: string; from?: string; to?: string; shopId?: string }): Promise<SupplierPaymentDto[]> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.getSupplierPayments) {
        return await (window as any).electronAPI.getSupplierPayments(params)
      }
      return await apiClient.get<SupplierPaymentDto[]>('/suppliers/payments', { params })
    } catch (err) {
      console.warn('[SuppliersApi] Failed to fetch supplier payments:', err)
      return []
    }
  },

  recordPayment: async (data: CreateSupplierPaymentRequest): Promise<SupplierPaymentDto> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.createSupplierPayment) {
        return await (window as any).electronAPI.createSupplierPayment(data)
      }
      return await apiClient.post<SupplierPaymentDto>('/suppliers/payments', data)
    } catch (err) {
      console.warn('[SuppliersApi] Failed to record supplier payment:', err)
      throw err
    }
  },

  deletePayment: async (id: string): Promise<boolean> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.deleteSupplierPayment) {
        return await (window as any).electronAPI.deleteSupplierPayment(id)
      }
      await apiClient.delete(`/suppliers/payments/${id}`)
      return true
    } catch (err) {
      console.warn('[SuppliersApi] Failed to delete supplier payment:', err)
      throw err
    }
  }
}

export default suppliersApi
