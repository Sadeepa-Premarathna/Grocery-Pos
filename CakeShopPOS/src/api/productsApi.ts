import { apiClient } from './apiClient'
import { type ProductDiscountTier, parseDiscountTiers, serializeDiscountTiers } from '../lib/discountHelper'
import { type ProductPriceVariant, parsePriceVariants, serializePriceVariants } from '../lib/priceVariantsHelper'

export interface ProductDto {
  id: string
  categoryId?: string
  category_id?: string
  categoryName?: string
  category_name?: string
  categoryColor?: string
  category_color?: string
  itemCode?: string
  item_code?: string
  name: string
  description?: string
  price: number
  costPrice?: number
  cost_price?: number
  barcode?: string
  unit: string
  trackInventory?: boolean
  track_inventory?: number | boolean
  isActive?: boolean
  is_active?: number | boolean
  currentStock?: number
  current_stock?: number
  isLowStock?: boolean
  imagePath?: string
  image_path?: string
  shop_id?: string
  discountType?: string
  discount_type?: string
  discountValue?: number
  discount_value?: number
  discountMinQty?: number
  discount_min_qty?: number
  discountLabel?: string
  discount_label?: string
  discountTiers?: ProductDiscountTier[]
  discount_tiers?: ProductDiscountTier[] | string
  priceVariants?: ProductPriceVariant[]
  price_variants?: ProductPriceVariant[] | string
}

export interface CreateProductRequest {
  categoryId?: string
  category_id?: string
  itemCode?: string
  item_code?: string
  name: string
  description?: string
  price: number
  costPrice?: number
  cost_price?: number
  barcode?: string
  unit: string
  trackInventory: boolean
  initialStock?: number
  minStockAlert?: number
  imagePath?: string
  image_path?: string
  shopId?: string
  shop_id?: string
  discountType?: string
  discount_type?: string
  discountValue?: number
  discount_value?: number
  discountMinQty?: number
  discount_min_qty?: number
  discountLabel?: string
  discount_label?: string
  discountTiers?: ProductDiscountTier[]
  discount_tiers?: ProductDiscountTier[] | string
  priceVariants?: ProductPriceVariant[]
  price_variants?: ProductPriceVariant[] | string
}

export interface UpdateProductRequest {
  categoryId?: string
  category_id?: string
  name: string
  description?: string
  price: number
  costPrice?: number
  cost_price?: number
  barcode?: string
  unit: string
  trackInventory: boolean
  isActive: boolean
  imagePath?: string
  image_path?: string
  shop_id?: string
  shopId?: string
  discountType?: string
  discount_type?: string
  discountValue?: number
  discount_value?: number
  discountMinQty?: number
  discount_min_qty?: number
  discountLabel?: string
  discount_label?: string
  discountTiers?: ProductDiscountTier[]
  discount_tiers?: ProductDiscountTier[] | string
  priceVariants?: ProductPriceVariant[]
  price_variants?: ProductPriceVariant[] | string
}

export const productsApi = {
  getAll: async (includeInactive: boolean = false, shopId: string = 'b0000000-0000-0000-0000-000000000001'): Promise<ProductDto[]> => {
    try {
      const res = await apiClient.get<ProductDto[]>('/products', { params: { includeInactive, shopId } })
      if (Array.isArray(res)) {
        return res.map((p: any) => ({
          ...p,
          imagePath: p.imagePath || p.image_path || '',
          image_path: p.image_path || p.imagePath || ''
        }))
      }
      return res
    } catch (err) {
      console.warn('[ProductsApi] REST API failed, trying Electron IPC SQLite:', err)
      const api = typeof window !== 'undefined' ? (window as any).electronAPI : undefined
      if (api) {
        let local: any[] = []
        if (api.getProducts) {
          local = await api.getProducts(shopId)
        } else if (api.dbQuery) {
          local = await api.dbQuery('db:get-products', shopId)
        }

        if (Array.isArray(local) && local.length > 0) {
          return local.map((p: any) => ({
            id: p.id,
            shop_id: p.shop_id || shopId,
            categoryId: p.category_id || p.categoryId,
            category_id: p.category_id || p.categoryId,
            categoryName: p.category_name || p.categoryName,
            categoryColor: p.category_color || p.categoryColor,
            itemCode: p.item_code || p.itemCode || p.barcode || 'ITEM',
            name: p.name,
            description: p.description,
            price: Number(p.price) || 0,
            costPrice: p.cost_price !== null && p.cost_price !== undefined ? Number(p.cost_price) : undefined,
            barcode: p.barcode,
            unit: p.unit || 'pcs',
            trackInventory: Boolean(p.track_inventory),
            isActive: p.is_active !== undefined ? Boolean(p.is_active) : true,
            currentStock: Number(p.current_stock) || 0,
            isLowStock: Boolean(p.track_inventory && (Number(p.current_stock) || 0) <= 5),
            imagePath: p.image_path || p.imagePath || '',
            image_path: p.image_path || p.imagePath || '',
            discount_type: p.discount_type || p.discountType || 'NONE',
            discountType: p.discountType || p.discount_type || 'NONE',
            discount_value: p.discount_value !== undefined ? Number(p.discount_value) : 0,
            discountValue: p.discount_value !== undefined ? Number(p.discount_value) : 0,
            discount_min_qty: p.discount_min_qty !== undefined ? Number(p.discount_min_qty) : 1,
            discountMinQty: p.discount_min_qty !== undefined ? Number(p.discount_min_qty) : 1,
            discount_label: p.discount_label || p.discountLabel || '',
            discountLabel: p.discount_label || p.discountLabel || '',
            discount_tiers: parseDiscountTiers(p.discount_tiers ?? p.discountTiers),
            discountTiers: parseDiscountTiers(p.discountTiers ?? p.discount_tiers),
            price_variants: parsePriceVariants(p.price_variants ?? p.priceVariants),
            priceVariants: parsePriceVariants(p.priceVariants ?? p.price_variants)
          }))
        }
      }
      return []
    }
  },
  
  getByBarcode: async (barcode: string, shopId: string = 'b0000000-0000-0000-0000-000000000001'): Promise<ProductDto> => {
    try {
      const p = await apiClient.get<ProductDto>(`/products/by-barcode/${encodeURIComponent(barcode)}`, { params: { shopId } })
      if (p) {
        return {
          ...p,
          imagePath: p.imagePath || p.image_path || '',
          image_path: p.image_path || p.imagePath || ''
        }
      }
      return p
    } catch (err) {
      const api = typeof window !== 'undefined' ? (window as any).electronAPI : undefined
      if (api) {
        if (api.getProductByBarcode) {
          const p = await api.getProductByBarcode({ shopId, barcode })
          if (p) return { ...p, imagePath: p.image_path || p.imagePath || '', image_path: p.image_path || p.imagePath || '', discount_tiers: parseDiscountTiers(p.discount_tiers ?? p.discountTiers), discountTiers: parseDiscountTiers(p.discountTiers ?? p.discount_tiers), price_variants: parsePriceVariants(p.price_variants ?? p.priceVariants), priceVariants: parsePriceVariants(p.priceVariants ?? p.price_variants) }
        } else if (api.dbQuery) {
          const p = await api.dbQuery('db:get-product-by-barcode', { shopId, barcode })
          if (p) return { ...p, imagePath: p.image_path || p.imagePath || '', image_path: p.image_path || p.imagePath || '', discount_tiers: parseDiscountTiers(p.discount_tiers ?? p.discountTiers), discountTiers: parseDiscountTiers(p.discountTiers ?? p.discount_tiers), price_variants: parsePriceVariants(p.price_variants ?? p.priceVariants), priceVariants: parsePriceVariants(p.priceVariants ?? p.price_variants) }
        }
      }
      throw err
    }
  },
  
  create: async (data: CreateProductRequest): Promise<ProductDto> => {
    const shopId = data.shopId || data.shop_id || 'b0000000-0000-0000-0000-000000000001'
    const img = data.imagePath || data.image_path || ''
    const payload = {
      ...data,
      imagePath: img,
      image_path: img,
      shopId,
      shop_id: shopId
    }
    let res: ProductDto | null = null
    try {
      res = await apiClient.post<ProductDto>('/products', payload)
    } catch (err) {
      console.warn('[ProductsApi] REST API create failed, using local SQLite:', err)
    }

    const api = typeof window !== 'undefined' ? (window as any).electronAPI : undefined
    if (api) {
      const id = res?.id || ((typeof crypto !== 'undefined' && crypto.randomUUID) 
        ? crypto.randomUUID() 
        : '00000000-0000-4000-8000-' + Date.now().toString(16).padStart(12, '0'))
      const sanitize = (v: any) => String(v || '').replace(/[\r\n\t\x00-\x1F\x7F]/g, '').trim()
      const cleanBarcodeVal = sanitize(data.barcode)
      const cleanBarcode = cleanBarcodeVal || null
      const itemCode = sanitize(res?.itemCode) || cleanBarcode || sanitize(data.itemCode || data.item_code) || ('ITM-' + Date.now().toString().slice(-6))
      const newProduct = {
        id,
        category_id: data.categoryId || data.category_id,
        name: data.name,
        description: data.description || '',
        price: Number(data.price) || 0,
        cost_price: data.costPrice ? Number(data.costPrice) : (data.cost_price ? Number(data.cost_price) : null),
        barcode: cleanBarcode,
        item_code: itemCode,
        unit: data.unit || 'pcs',
        track_inventory: data.trackInventory ? 1 : 0,
        is_active: 1,
        image_path: img || null,
        initialStock: data.initialStock || 0,
        shop_id: shopId,
        shopId: shopId,
        discount_type: data.discountType || data.discount_type || 'NONE',
        discountType: data.discountType || data.discount_type || 'NONE',
        discount_value: data.discountValue !== undefined ? Number(data.discountValue) : (data.discount_value !== undefined ? Number(data.discount_value) : 0),
        discountValue: data.discountValue !== undefined ? Number(data.discountValue) : (data.discount_value !== undefined ? Number(data.discount_value) : 0),
        discount_min_qty: data.discountMinQty !== undefined ? Number(data.discountMinQty) : (data.discount_min_qty !== undefined ? Number(data.discount_min_qty) : 1),
        discountMinQty: data.discountMinQty !== undefined ? Number(data.discountMinQty) : (data.discount_min_qty !== undefined ? Number(data.discount_min_qty) : 1),
        discount_label: data.discountLabel || data.discount_label || '',
        discountLabel: data.discountLabel || data.discount_label || '',
        discount_tiers: serializeDiscountTiers(data.discountTiers ?? data.discount_tiers),
        discountTiers: parseDiscountTiers(data.discountTiers ?? data.discount_tiers),
        price_variants: serializePriceVariants(data.priceVariants ?? data.price_variants),
        priceVariants: parsePriceVariants(data.priceVariants ?? data.price_variants)
      }
      if (api.upsertProduct) {
        await api.upsertProduct(newProduct)
      } else if (api.dbQuery) {
        await api.dbQuery('db:upsert-product', newProduct)
      }
      if (!res) {
        return {
          ...newProduct,
          currentStock: data.initialStock || 0,
          isLowStock: false,
          trackInventory: data.trackInventory,
          isActive: true,
          imagePath: img,
          image_path: img
        } as any
      }
    }
    if (res) {
      return {
        ...res,
        imagePath: res.imagePath || res.image_path || img,
        image_path: res.image_path || res.imagePath || img
      }
    }
    throw new Error('Failed to create product')
  },
  
  update: async (id: string, data: UpdateProductRequest): Promise<void> => {
    const shopId = data.shopId || data.shop_id
    const img = data.imagePath || data.image_path || ''
    const payload = {
      ...data,
      imagePath: img,
      image_path: img,
      ...(shopId ? { shopId, shop_id: shopId } : {})
    }
    try {
      await apiClient.put<void>(`/products/${id}`, payload)
    } catch (err) {
      console.warn('[ProductsApi] REST API update failed, updating local SQLite:', err)
    }

    const api = typeof window !== 'undefined' ? (window as any).electronAPI : undefined
    if (api) {
      const cleanBarcodeVal = data.barcode !== undefined ? String(data.barcode || '').replace(/[\r\n\t\x00-\x1F\x7F]/g, '').trim() : undefined
      const payloadIpc = {
        id,
        category_id: data.categoryId,
        name: data.name,
        description: data.description,
        price: data.price,
        cost_price: data.costPrice,
        barcode: cleanBarcodeVal,
        ...(cleanBarcodeVal ? { item_code: cleanBarcodeVal } : {}),
        unit: data.unit,
        track_inventory: data.trackInventory ? 1 : 0,
        is_active: data.isActive ? 1 : 0,
        image_path: img,
        discount_type: data.discountType || data.discount_type || 'NONE',
        discountType: data.discountType || data.discount_type || 'NONE',
        discount_value: data.discountValue !== undefined ? Number(data.discountValue) : (data.discount_value !== undefined ? Number(data.discount_value) : 0),
        discountValue: data.discountValue !== undefined ? Number(data.discountValue) : (data.discount_value !== undefined ? Number(data.discount_value) : 0),
        discount_min_qty: data.discountMinQty !== undefined ? Number(data.discountMinQty) : (data.discount_min_qty !== undefined ? Number(data.discount_min_qty) : 1),
        discountMinQty: data.discountMinQty !== undefined ? Number(data.discountMinQty) : (data.discount_min_qty !== undefined ? Number(data.discount_min_qty) : 1),
        discount_label: data.discountLabel || data.discount_label || '',
        discountLabel: data.discountLabel || data.discount_label || '',
        discount_tiers: serializeDiscountTiers(data.discountTiers ?? data.discount_tiers),
        discountTiers: parseDiscountTiers(data.discountTiers ?? data.discount_tiers),
        ...(data.priceVariants !== undefined || data.price_variants !== undefined
          ? {
              price_variants: serializePriceVariants(data.priceVariants ?? data.price_variants),
              priceVariants: parsePriceVariants(data.priceVariants ?? data.price_variants)
            }
          : {}),
        ...(shopId ? { shop_id: shopId, shopId: shopId } : {})
      }
      if (api.upsertProduct) {
        await api.upsertProduct(payloadIpc)
      } else if (api.dbQuery) {
        await api.dbQuery('db:upsert-product', payloadIpc)
      }
    }
  },
  
  delete: async (id: string): Promise<void> => {
    const api = typeof window !== 'undefined' ? (window as any).electronAPI : undefined
    if (api) {
      if (api.deleteProduct) {
        await api.deleteProduct(id)
      } else if (api.dbQuery) {
        await api.dbQuery('db:delete-product', id)
      }
    }
    // Also try REST API if it happens to be running
    try {
      await apiClient.delete<void>(`/products/${id}`)
    } catch (_) {
      // Non-critical if offline or REST API is inactive; local DB and sync engine handle it
    }
  }
}

export default productsApi

