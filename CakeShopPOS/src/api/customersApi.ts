import { apiClient } from './apiClient'

export interface CustomerDto {
  id: string
  name: string
  phone?: string
  address?: string
  email?: string
  creditLimit?: number
  notes?: string
  shopId?: string
  createdAt?: string
}

export interface CreateCustomerRequest {
  name: string
  phone?: string
  address?: string
  email?: string
  creditLimit?: number
  notes?: string
  shopId?: string
}

export interface CustomerPaymentDto {
  id: string
  customerId: string
  customerName: string
  amount: number
  paymentMethod: string
  paymentDate: string
  referenceNo?: string
  notes?: string
  receivedBy?: string
  orderId?: string
  shopId?: string
  createdAt: string
}

export interface CreateCustomerPaymentRequest {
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

export interface CustomerCreditOrderDto {
  id: string
  orderNo: string
  customerId?: string
  customerName?: string
  customerPhone?: string
  totalAmount: number
  subtotal: number
  discountAmount: number
  creditAmount: number
  cashierName?: string
  createdAt: string
  status: string
  items: Array<{
    product_name: string
    item_code?: string
    unit_price: number
    quantity: number
    discount: number
    subtotal: number
  }>
  payments: Array<{
    method: string
    amount: number
    cash_given?: number
    change_given?: number
    reference_no?: string
  }>
}

export const customersApi = {
  getAll: async (shopId?: string): Promise<CustomerDto[]> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.getCustomers) {
        return await (window as any).electronAPI.getCustomers(shopId)
      }
      return await apiClient.get<CustomerDto[]>('/customers', { params: { shopId } })
    } catch (err) {
      console.warn('[CustomersApi] Failed to fetch customers:', err)
      return []
    }
  },

  getById: async (id: string): Promise<CustomerDto | null> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.getCustomerById) {
        return await (window as any).electronAPI.getCustomerById(id)
      }
      return await apiClient.get<CustomerDto>(`/customers/${id}`)
    } catch (err) {
      console.warn('[CustomersApi] Failed to fetch customer by id:', err)
      return null
    }
  },

  create: async (data: CreateCustomerRequest): Promise<CustomerDto> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.createCustomer) {
        return await (window as any).electronAPI.createCustomer(data)
      }
      return await apiClient.post<CustomerDto>('/customers', data)
    } catch (err) {
      console.warn('[CustomersApi] Failed to create customer:', err)
      throw err
    }
  },

  update: async (id: string, data: CreateCustomerRequest): Promise<CustomerDto> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.updateCustomer) {
        return await (window as any).electronAPI.updateCustomer(id, data)
      }
      return await apiClient.put<CustomerDto>(`/customers/${id}`, data)
    } catch (err) {
      console.warn('[CustomersApi] Failed to update customer:', err)
      throw err
    }
  },

  delete: async (id: string): Promise<boolean> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.deleteCustomer) {
        return await (window as any).electronAPI.deleteCustomer(id)
      }
      await apiClient.delete(`/customers/${id}`)
      return true
    } catch (err) {
      console.warn('[CustomersApi] Failed to delete customer:', err)
      throw err
    }
  },

  getPayments: async (params?: { customerId?: string; shopId?: string; from?: string; to?: string }): Promise<CustomerPaymentDto[]> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.getCustomerPayments) {
        return await (window as any).electronAPI.getCustomerPayments(params)
      }
      return await apiClient.get<CustomerPaymentDto[]>('/customers/payments', { params })
    } catch (err) {
      console.warn('[CustomersApi] Failed to fetch customer payments:', err)
      return []
    }
  },

  recordPayment: async (data: CreateCustomerPaymentRequest): Promise<CustomerPaymentDto> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.createCustomerPayment) {
        return await (window as any).electronAPI.createCustomerPayment(data)
      }
      return await apiClient.post<CustomerPaymentDto>('/customers/payments', data)
    } catch (err) {
      console.warn('[CustomersApi] Failed to record customer payment:', err)
      throw err
    }
  },

  deletePayment: async (id: string): Promise<boolean> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.deleteCustomerPayment) {
        return await (window as any).electronAPI.deleteCustomerPayment(id)
      }
      await apiClient.delete(`/customers/payments/${id}`)
      return true
    } catch (err) {
      console.warn('[CustomersApi] Failed to delete customer payment:', err)
      throw err
    }
  },

  getCreditOrders: async (params?: { customerId?: string; shopId?: string }): Promise<CustomerCreditOrderDto[]> => {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.getCustomerCreditOrders) {
        return await (window as any).electronAPI.getCustomerCreditOrders(params)
      }
      return await apiClient.get<CustomerCreditOrderDto[]>('/customers/credit-orders', { params })
    } catch (err) {
      console.warn('[CustomersApi] Failed to fetch credit orders:', err)
      return []
    }
  }
}

export default customersApi
