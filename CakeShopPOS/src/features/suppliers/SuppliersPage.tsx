import React, { useState, useEffect, useMemo, useCallback } from 'react'
import {
  Table,
  Button,
  Input,
  Tag,
  Card,
  Row,
  Col,
  Drawer,
  Tabs,
  Popconfirm,
  message,
  Space,
  Badge,
  Tooltip
} from 'antd'
import {
  Truck,
  Plus,
  Search,
  Banknote,
  Receipt,
  RotateCw,
  Edit2,
  Trash2,
  Eye,
  FileSpreadsheet,
  Phone,
  User,
  MapPin,
  AlertCircle,
  ShoppingBag
} from 'lucide-react'
import { suppliersApi, SupplierDto, SupplierPaymentDto } from '../../api/suppliersApi'
import { inventoryApi, StockPurchaseRecord } from '../../api/inventoryApi'
import { formatCurrency, formatDateTime } from '../../lib/formatters'
import { downloadCsv } from '../../lib/csvExport'
import { useAppStore } from '../../store/appStore'
import { AddSupplierModal } from '../inventory/AddSupplierModal'
import { SupplierGRNModal } from '../inventory/SupplierGRNModal'
import { RecordSupplierPaymentModal } from './RecordSupplierPaymentModal'
import dayjs from 'dayjs'

export const SuppliersPage: React.FC = () => {
  const currentShop = useAppStore((s) => s.currentShop)
  const currentUser = useAppStore((s) => s.currentUser)
  const isCashier = (currentUser?.role || 'cashier') === 'cashier'

  // Data states
  const [suppliers, setSuppliers] = useState<SupplierDto[]>([])
  const [purchases, setPurchases] = useState<StockPurchaseRecord[]>([])
  const [payments, setPayments] = useState<SupplierPaymentDto[]>([])
  const [isLoading, setIsLoading] = useState<boolean>(true)

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState<string>('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'due' | 'settled'>('all')

  // Modals & Drawer
  const [isAddSupplierModalOpen, setIsAddSupplierModalOpen] = useState(false)
  const [editingSupplier, setEditingSupplier] = useState<SupplierDto | null>(null)
  const [isGRNModalOpen, setIsGRNModalOpen] = useState(false)
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false)
  const [paymentPreselectedSupplierId, setPaymentPreselectedSupplierId] = useState<string | undefined>(undefined)

  // Supplier Detail Drawer
  const [selectedSupplierForDrawer, setSelectedSupplierForDrawer] = useState<SupplierDto | null>(null)
  const [drawerActiveTab, setDrawerActiveTab] = useState<'bills' | 'payments' | 'products'>('bills')

  // ── Fetch All Data ───────────────────────────────────────────────────────────
  const fetchData = useCallback(async () => {
    setIsLoading(true)
    try {
      const [supList, purchaseList, payList] = await Promise.all([
        suppliersApi.getAll(),
        inventoryApi.getStockPurchases({ shopId: currentShop?.id || 'all' } as any),
        suppliersApi.getPayments({ shopId: currentShop?.id || 'all' })
      ])
      setSuppliers(supList || [])
      setPurchases(purchaseList || [])
      setPayments(payList || [])
    } catch (err) {
      console.error('Failed to fetch suppliers data:', err)
      message.error('Failed to load suppliers data')
    } finally {
      setIsLoading(false)
    }
  }, [currentShop?.id])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  // ── Balance Calculation per Supplier ────────────────────────────────────────
  // Total Bills: Sum of stock movements for this supplier
  // Cash on Delivery: Bills received with paymentMethod === 'CASH'
  // Direct Payments: Payments recorded in supplier_payments
  // Total Paid = Cash on Delivery + Direct Payments
  // Balance Due = max(0, Total Bills - Total Paid)
  const supplierLedgerStats = useMemo(() => {
    const stats: Record<
      string,
      {
        totalPurchases: number
        cashPurchases: number
        creditPurchases: number
        billsCount: number
        directPayments: number
        totalPaid: number
        balanceDue: number
        lastBillDate?: string
        lastPaymentDate?: string
        bills: Record<string, { invoiceNo: string; date: string; method: string; total: number; doneBy: string; items: StockPurchaseRecord[] }>
      }
    > = {}

    // 1. Process purchases
    purchases.forEach((p) => {
      // Resolve supplier ID
      let supId = p.supplierId
      if (!supId) {
        const found = suppliers.find((s) => s.name.toLowerCase() === (p.supplierName || '').toLowerCase())
        if (found) supId = found.id
      }
      if (!supId) return

      if (!stats[supId]) {
        stats[supId] = {
          totalPurchases: 0,
          cashPurchases: 0,
          creditPurchases: 0,
          billsCount: 0,
          directPayments: 0,
          totalPaid: 0,
          balanceDue: 0,
          bills: {}
        }
      }

      const rowCost = Number(p.totalCost) || (Number(p.quantity) * Number(p.costPerUnit)) || 0
      stats[supId].totalPurchases += rowCost

      const isCredit = (p.paymentMethod || 'CASH').toUpperCase() === 'CREDIT'
      if (isCredit) {
        stats[supId].creditPurchases += rowCost
      } else {
        stats[supId].cashPurchases += rowCost
      }

      // Group into consolidated bill by invoiceNo or date
      const invKey = (p.invoiceNo && p.invoiceNo.trim() !== '') ? p.invoiceNo.trim() : `BILL-${dayjs(p.createdAt).format('YYYYMMDD-HHmm')}`
      if (!stats[supId].bills[invKey]) {
        stats[supId].bills[invKey] = {
          invoiceNo: p.invoiceNo || 'Direct Bill',
          date: p.createdAt,
          method: p.paymentMethod || 'CASH',
          total: 0,
          doneBy: p.doneBy || 'Staff',
          items: []
        }
      }
      stats[supId].bills[invKey].total += rowCost
      stats[supId].bills[invKey].items.push(p)

      // Track last bill date
      if (!stats[supId].lastBillDate || dayjs(p.createdAt).isAfter(dayjs(stats[supId].lastBillDate))) {
        stats[supId].lastBillDate = p.createdAt
      }
    })

    // Update bills count
    Object.keys(stats).forEach((supId) => {
      stats[supId].billsCount = Object.keys(stats[supId].bills).length
    })

    // 2. Process payments
    payments.forEach((pay) => {
      const supId = pay.supplierId
      if (!supId) return

      if (!stats[supId]) {
        stats[supId] = {
          totalPurchases: 0,
          cashPurchases: 0,
          creditPurchases: 0,
          billsCount: 0,
          directPayments: 0,
          totalPaid: 0,
          balanceDue: 0,
          bills: {}
        }
      }

      const amt = Number(pay.amount) || 0
      stats[supId].directPayments += amt

      if (!stats[supId].lastPaymentDate || dayjs(pay.paymentDate).isAfter(dayjs(stats[supId].lastPaymentDate))) {
        stats[supId].lastPaymentDate = pay.paymentDate
      }
    })

    // 3. Finalize totalPaid & balanceDue
    Object.keys(stats).forEach((supId) => {
      const item = stats[supId]
      item.totalPaid = Math.round((item.cashPurchases + item.directPayments) * 100) / 100
      item.totalPurchases = Math.round(item.totalPurchases * 100) / 100
      const diff = item.totalPurchases - item.totalPaid
      item.balanceDue = diff > 0.01 ? Math.round(diff * 100) / 100 : 0
    })

    return stats
  }, [suppliers, purchases, payments])

  // ── Overall Metric Totals ───────────────────────────────────────────────────
  const overallMetrics = useMemo(() => {
    let grandPurchases = 0
    let grandPaid = 0
    let grandDue = 0

    Object.values(supplierLedgerStats).forEach((s) => {
      grandPurchases += s.totalPurchases
      grandPaid += s.totalPaid
      grandDue += s.balanceDue
    })

    return {
      totalSuppliers: suppliers.length,
      grandPurchases,
      grandPaid,
      grandDue
    }
  }, [suppliers.length, supplierLedgerStats])

  // ── Filtered Suppliers Table Data ───────────────────────────────────────────
  const filteredSuppliers = useMemo(() => {
    return suppliers.filter((sup) => {
      const q = searchQuery.toLowerCase().trim()
      const matchSearch =
        !q ||
        sup.name.toLowerCase().includes(q) ||
        (sup.phone && sup.phone.includes(q)) ||
        (sup.contactPerson && sup.contactPerson.toLowerCase().includes(q)) ||
        (sup.address && sup.address.toLowerCase().includes(q)) ||
        (sup.notes && sup.notes.toLowerCase().includes(q))

      const bal = supplierLedgerStats[sup.id]?.balanceDue || 0
      let matchStatus = true
      if (statusFilter === 'due') {
        matchStatus = bal > 0
      } else if (statusFilter === 'settled') {
        matchStatus = bal <= 0
      }

      return matchSearch && matchStatus
    })
  }, [suppliers, searchQuery, statusFilter, supplierLedgerStats])

  // ── Delete Supplier Handler ─────────────────────────────────────────────────
  const handleDeleteSupplier = async (id: string, name: string) => {
    if (isCashier) {
      message.warning('Only Owner or Manager can delete suppliers.')
      return
    }
    try {
      await suppliersApi.delete(id)
      message.success(`Supplier "${name}" deleted`)
      if (selectedSupplierForDrawer?.id === id) {
        setSelectedSupplierForDrawer(null)
      }
      fetchData()
    } catch (err: any) {
      message.error(err.message || 'Failed to delete supplier')
    }
  }

  // ── Delete Payment Handler ──────────────────────────────────────────────────
  const handleDeletePayment = async (payId: string, amount: number) => {
    try {
      await suppliersApi.deletePayment(payId)
      message.success(`Payment voucher of ${formatCurrency(amount)} deleted`)
      fetchData()
    } catch (err: any) {
      message.error(err.message || 'Failed to delete payment')
    }
  }

  // ── Export CSV Handler ──────────────────────────────────────────────────────
  const handleExportCSV = () => {
    if (suppliers.length === 0) {
      message.warning('No suppliers data to export')
      return
    }

    const rows = suppliers.map((sup) => {
      const stats = supplierLedgerStats[sup.id] || { totalPurchases: 0, totalPaid: 0, balanceDue: 0, billsCount: 0 }
      return {
        'Supplier Name': sup.name,
        'Phone Number': sup.phone || '',
        'Contact Person': sup.contactPerson || '',
        'Address': sup.address || '',
        'Goods Supplied / Notes': sup.notes || '',
        'Bills Count': stats.billsCount,
        'Total Purchases (Rs.)': stats.totalPurchases.toFixed(2),
        'Total Paid (Rs.)': stats.totalPaid.toFixed(2),
        'Balance Due (Rs.)': stats.balanceDue.toFixed(2),
        'Status': stats.balanceDue > 0 ? 'HAS DUE' : 'SETTLED'
      }
    })

    downloadCsv(`Suppliers_Ledger_Summary_${dayjs().format('YYYY-MM-DD')}.csv`, rows)
    message.success('Suppliers summary exported to CSV!')
  }

  // ── Main Table Columns ──────────────────────────────────────────────────────
  const columns = [
    {
      title: 'Supplier & Contact',
      key: 'name',
      render: (_: any, sup: SupplierDto) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontWeight: 700, fontSize: 14.5, color: '#0f172a' }}>
              {sup.name}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 12, color: '#64748b' }}>
            {sup.contactPerson && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <User size={13} color="#94a3b8" />
                {sup.contactPerson}
              </span>
            )}
            {sup.phone && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600, color: '#0369a1' }}>
                <Phone size={13} color="#0284c7" />
                {sup.phone}
              </span>
            )}
            {sup.address && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <MapPin size={13} color="#94a3b8" />
                {sup.address}
              </span>
            )}
          </div>
          {sup.notes && (
            <div style={{ fontSize: 11.5, color: '#64748b', fontStyle: 'italic', marginTop: 1 }}>
              Supplies: {sup.notes}
            </div>
          )}
        </div>
      )
    },
    {
      title: 'Total Inward Bills',
      key: 'totalPurchases',
      width: 170,
      render: (_: any, sup: SupplierDto) => {
        const stats = supplierLedgerStats[sup.id]
        const total = stats?.totalPurchases || 0
        const billsCount = stats?.billsCount || 0
        return (
          <div>
            <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>
              {formatCurrency(total)}
            </div>
            <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>
              {billsCount} {billsCount === 1 ? 'bill received' : 'bills received'}
            </div>
          </div>
        )
      }
    },
    {
      title: 'Total Paid',
      key: 'totalPaid',
      width: 160,
      render: (_: any, sup: SupplierDto) => {
        const stats = supplierLedgerStats[sup.id]
        const paid = stats?.totalPaid || 0
        return (
          <div>
            <div style={{ fontWeight: 700, fontSize: 14, color: '#16a34a' }}>
              {formatCurrency(paid)}
            </div>
            <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
              {stats?.directPayments ? `Vouchers: ${formatCurrency(stats.directPayments)}` : 'COD / Direct'}
            </div>
          </div>
        )
      }
    },
    {
      title: 'Balance Due',
      key: 'balanceDue',
      width: 170,
      render: (_: any, sup: SupplierDto) => {
        const stats = supplierLedgerStats[sup.id]
        const due = stats?.balanceDue || 0
        if (due > 0) {
          return (
            <div>
              <Tag
                color="error"
                style={{
                  padding: '4px 10px',
                  borderRadius: 6,
                  fontWeight: 800,
                  fontSize: 13,
                  border: '1px solid #fecaca'
                }}
              >
                {formatCurrency(due)}
              </Tag>
              <div style={{ fontSize: 11, color: '#dc2626', fontWeight: 600, marginTop: 3 }}>
                Owed to Supplier
              </div>
            </div>
          )
        }
        return (
          <Tag
            color="success"
            style={{
              padding: '4px 10px',
              borderRadius: 6,
              fontWeight: 700,
              fontSize: 12.5,
              border: '1px solid #bbf7d0'
            }}
          >
            ✓ Settled
          </Tag>
        )
      }
    },
    {
      title: 'Actions',
      key: 'actions',
      width: 250,
      align: 'right' as const,
      render: (_: any, sup: SupplierDto) => {
        const bal = supplierLedgerStats[sup.id]?.balanceDue || 0
        return (
          <Space size={6}>
            {/* View Statement Drawer */}
            <Tooltip title="View Bills, Payments & Statement">
              <Button
                size="middle"
                icon={<Eye size={15} />}
                onClick={() => {
                  setSelectedSupplierForDrawer(sup)
                  setDrawerActiveTab('bills')
                }}
                style={{
                  borderRadius: 8,
                  fontWeight: 600,
                  fontSize: 12.5,
                  color: '#0369a1',
                  borderColor: '#bae6fd',
                  background: '#f0f9ff'
                }}
              >
                History
              </Button>
            </Tooltip>

            {/* Pay Now Button */}
            <Tooltip title="Record a payment to this supplier">
              <Button
                size="middle"
                icon={<Banknote size={15} />}
                onClick={() => {
                  setPaymentPreselectedSupplierId(sup.id)
                  setIsPaymentModalOpen(true)
                }}
                style={{
                  borderRadius: 8,
                  fontWeight: 700,
                  fontSize: 12.5,
                  background: bal > 0 ? '#16a34a' : '#f8fafc',
                  borderColor: bal > 0 ? '#16a34a' : '#e2e8f0',
                  color: bal > 0 ? '#ffffff' : '#334155'
                }}
              >
                Pay
              </Button>
            </Tooltip>

            {/* Edit & Delete Supplier (Owner / Manager / Admin only) */}
            {!isCashier && (
              <>
                <Tooltip title="Edit Supplier Details">
                  <Button
                    size="middle"
                    icon={<Edit2 size={14} />}
                    onClick={() => {
                      setEditingSupplier(sup)
                      setIsAddSupplierModalOpen(true)
                    }}
                    style={{ borderRadius: 8, color: '#475569' }}
                  />
                </Tooltip>

                <Popconfirm
                  title="Delete Supplier?"
                  description={`Are you sure you want to remove "${sup.name}"? Past bills will be retained.`}
                  onConfirm={() => handleDeleteSupplier(sup.id, sup.name)}
                  okText="Delete"
                  okButtonProps={{ danger: true }}
                  cancelText="Cancel"
                >
                  <Button
                    size="middle"
                    danger
                    icon={<Trash2 size={14} />}
                    style={{ borderRadius: 8 }}
                  />
                </Popconfirm>
              </>
            )}
          </Space>
        )
      }
    }
  ]

  // ── Selected Supplier Data in Drawer ─────────────────────────────────────────
  const selectedDrawerStats = selectedSupplierForDrawer
    ? supplierLedgerStats[selectedSupplierForDrawer.id]
    : undefined

  const selectedDrawerBills = useMemo(() => {
    if (!selectedDrawerStats) return []
    return Object.values(selectedDrawerStats.bills).sort((a, b) =>
      dayjs(b.date).valueOf() - dayjs(a.date).valueOf()
    )
  }, [selectedDrawerStats])

  const selectedDrawerPayments = useMemo(() => {
    if (!selectedSupplierForDrawer) return []
    return payments
      .filter((p) => p.supplierId === selectedSupplierForDrawer.id)
      .sort((a, b) => dayjs(b.paymentDate).valueOf() - dayjs(a.paymentDate).valueOf())
  }, [selectedSupplierForDrawer, payments])

  const selectedDrawerProducts = useMemo(() => {
    if (!selectedSupplierForDrawer) return []
    const prodsMap: Record<string, { name: string; code: string; unit: string; totalQty: number; lastCost: number; lastDate: string }> = {}
    purchases
      .filter((p) => p.supplierId === selectedSupplierForDrawer.id || p.supplierName.toLowerCase() === selectedSupplierForDrawer.name.toLowerCase())
      .forEach((p) => {
        const key = p.productId || p.productName
        if (!prodsMap[key]) {
          prodsMap[key] = {
            name: p.productName,
            code: p.itemCode || '',
            unit: p.unit || 'pcs',
            totalQty: 0,
            lastCost: p.costPerUnit || 0,
            lastDate: p.createdAt
          }
        }
        prodsMap[key].totalQty += Number(p.quantity) || 0
        if (p.costPerUnit && p.costPerUnit > 0) {
          prodsMap[key].lastCost = p.costPerUnit
        }
        if (dayjs(p.createdAt).isAfter(dayjs(prodsMap[key].lastDate))) {
          prodsMap[key].lastDate = p.createdAt
        }
      })
    return Object.values(prodsMap).sort((a, b) => b.totalQty - a.totalQty)
  }, [selectedSupplierForDrawer, purchases])

  return (
    <div
      style={{
        padding: '24px 28px',
        background: '#f8fafc',
        height: '100%',
        overflowY: 'auto',
        fontFamily: "'Poppins', 'Noto Sans Sinhala', system-ui, sans-serif"
      }}
    >
      {/* ───── Page Header ───── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 16,
          marginBottom: 20
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            style={{
              width: 46,
              height: 46,
              borderRadius: 14,
              background: '#ecfdf5',
              border: '1.5px solid #a7f3d0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#059669',
              flexShrink: 0,
              boxShadow: '0 2px 8px rgba(16, 185, 129, 0.15)'
            }}
          >
            <Truck size={24} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <h1
                style={{
                  fontSize: 22,
                  fontWeight: 800,
                  color: '#0f172a',
                  margin: 0,
                  letterSpacing: '-0.02em'
                }}
              >
                Suppliers & Accounts
              </h1>
              <Badge
                count={suppliers.length}
                overflowCount={999}
                style={{
                  backgroundColor: '#f1f5f9',
                  color: '#475569',
                  fontWeight: 700,
                  boxShadow: 'none',
                  border: '1px solid #cbd5e1'
                }}
              />
            </div>
            <p style={{ fontSize: 13, color: '#64748b', margin: '3px 0 0 0', fontWeight: 500 }}>
              Track supplier delivery bills, purchase ledger, payments made, and outstanding credit balances
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {/* Refresh */}
          <Button
            icon={<RotateCw size={15} />}
            onClick={fetchData}
            loading={isLoading}
            style={{ borderRadius: 10, height: 40, fontWeight: 600 }}
          >
            Refresh
          </Button>

          {/* Export CSV */}
          <Button
            icon={<FileSpreadsheet size={15} />}
            onClick={handleExportCSV}
            style={{ borderRadius: 10, height: 40, fontWeight: 600 }}
          >
            Export Ledger
          </Button>

          {/* Record Payment */}
          <Button
            icon={<Banknote size={16} />}
            onClick={() => {
              setPaymentPreselectedSupplierId(undefined)
              setIsPaymentModalOpen(true)
            }}
            style={{
              borderRadius: 10,
              height: 40,
              fontWeight: 700,
              background: '#ffffff',
              borderColor: '#0284c7',
              color: '#0284c7'
            }}
          >
            Record Payment
          </Button>

          {/* Add Supplier & Inward Bill (GRN) — Owner / Manager / Admin only */}
          {!isCashier && (
            <>
              <Button
                icon={<Plus size={16} />}
                onClick={() => {
                  setEditingSupplier(null)
                  setIsAddSupplierModalOpen(true)
                }}
                style={{
                  borderRadius: 10,
                  height: 40,
                  fontWeight: 700,
                  background: '#ffffff',
                  borderColor: '#64748b',
                  color: '#334155'
                }}
              >
                New Supplier
              </Button>

              <Button
                type="primary"
                icon={<Receipt size={16} />}
                onClick={() => setIsGRNModalOpen(true)}
                style={{
                  borderRadius: 10,
                  height: 40,
                  padding: '0 20px',
                  fontWeight: 700,
                  background: '#16a34a',
                  borderColor: '#16a34a',
                  boxShadow: '0 4px 12px rgba(22, 163, 74, 0.25)'
                }}
              >
                + Receive Bill (GRN)
              </Button>
            </>
          )}
        </div>
      </div>

      {/* ───── Metric Stat Cards ───── */}
      <Row gutter={[16, 16]} style={{ marginBottom: 20 }}>
        {/* Card 1: Suppliers Count */}
        <Col xs={24} sm={12} md={6}>
          <Card
            bordered={false}
            style={{
              borderRadius: 14,
              border: '1px solid #e2e8f0',
              boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
              background: '#ffffff'
            }}
            bodyStyle={{ padding: '16px 20px' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#64748b', textTransform: 'uppercase' }}>
                  Registered Suppliers
                </div>
                <div style={{ fontSize: 24, fontWeight: 800, color: '#0f172a', marginTop: 4 }}>
                  {overallMetrics.totalSuppliers}
                </div>
                <div style={{ fontSize: 11.5, color: '#16a34a', fontWeight: 600, marginTop: 2 }}>
                  Active vendors in catalog
                </div>
              </div>
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 10,
                  background: '#f1f5f9',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#475569'
                }}
              >
                <Truck size={20} />
              </div>
            </div>
          </Card>
        </Col>

        {/* Card 2: Total Bills Inward */}
        <Col xs={24} sm={12} md={6}>
          <Card
            bordered={false}
            style={{
              borderRadius: 14,
              border: '1px solid #e2e8f0',
              boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
              background: '#ffffff'
            }}
            bodyStyle={{ padding: '16px 20px' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#64748b', textTransform: 'uppercase' }}>
                  Total Inward Bills
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, color: '#0f172a', marginTop: 4 }}>
                  {formatCurrency(overallMetrics.grandPurchases)}
                </div>
                <div style={{ fontSize: 11.5, color: '#64748b', fontWeight: 500, marginTop: 2 }}>
                  All-time received stock cost
                </div>
              </div>
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 10,
                  background: '#eff6ff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#2563eb'
                }}
              >
                <Receipt size={20} />
              </div>
            </div>
          </Card>
        </Col>

        {/* Card 3: Total Paid */}
        <Col xs={24} sm={12} md={6}>
          <Card
            bordered={false}
            style={{
              borderRadius: 14,
              border: '1px solid #e2e8f0',
              boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
              background: '#ffffff'
            }}
            bodyStyle={{ padding: '16px 20px' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#64748b', textTransform: 'uppercase' }}>
                  Total Paid
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, color: '#16a34a', marginTop: 4 }}>
                  {formatCurrency(overallMetrics.grandPaid)}
                </div>
                <div style={{ fontSize: 11.5, color: '#15803d', fontWeight: 600, marginTop: 2 }}>
                  Cash at delivery & vouchers
                </div>
              </div>
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 10,
                  background: '#f0fdf4',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#16a34a'
                }}
              >
                <Banknote size={20} />
              </div>
            </div>
          </Card>
        </Col>

        {/* Card 4: Total Outstanding Due */}
        <Col xs={24} sm={12} md={6}>
          <Card
            bordered={false}
            style={{
              borderRadius: 14,
              border: `1px solid ${overallMetrics.grandDue > 0 ? '#fecaca' : '#e2e8f0'}`,
              boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
              background: overallMetrics.grandDue > 0 ? '#fff5f5' : '#ffffff'
            }}
            bodyStyle={{ padding: '16px 20px' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: overallMetrics.grandDue > 0 ? '#991b1b' : '#64748b', textTransform: 'uppercase' }}>
                  Total Outstanding
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, color: overallMetrics.grandDue > 0 ? '#dc2626' : '#16a34a', marginTop: 4 }}>
                  {formatCurrency(overallMetrics.grandDue)}
                </div>
                <div style={{ fontSize: 11.5, color: overallMetrics.grandDue > 0 ? '#b91c1c' : '#16a34a', fontWeight: 600, marginTop: 2 }}>
                  {overallMetrics.grandDue > 0 ? 'Pending credit balance to settle' : 'All supplier accounts settled'}
                </div>
              </div>
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 10,
                  background: overallMetrics.grandDue > 0 ? '#fee2e2' : '#f0fdf4',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: overallMetrics.grandDue > 0 ? '#dc2626' : '#16a34a'
                }}
              >
                <AlertCircle size={20} />
              </div>
            </div>
          </Card>
        </Col>
      </Row>

      {/* ───── Table Filter & Search Controls ───── */}
      <Card
        bordered={false}
        style={{
          borderRadius: 14,
          border: '1px solid #e2e8f0',
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
          marginBottom: 16,
          background: '#ffffff'
        }}
        bodyStyle={{ padding: '14px 18px' }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12
          }}
        >
          {/* Search Box */}
          <div style={{ flex: 1, minWidth: 260 }}>
            <Input
              size="large"
              placeholder="Search by supplier name, contact person, phone, or goods supplied..."
              prefix={<Search size={16} color="#94a3b8" style={{ marginRight: 6 }} />}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              allowClear
              style={{ borderRadius: 10 }}
            />
          </div>

          {/* Status Filter Tabs */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: '#64748b' }}>Filter:</span>
            <div style={{ display: 'flex', background: '#f1f5f9', padding: 3, borderRadius: 10 }}>
              <button
                onClick={() => setStatusFilter('all')}
                style={{
                  padding: '6px 14px',
                  borderRadius: 8,
                  fontSize: 12.5,
                  fontWeight: 600,
                  border: 'none',
                  cursor: 'pointer',
                  background: statusFilter === 'all' ? '#ffffff' : 'transparent',
                  color: statusFilter === 'all' ? '#0f172a' : '#64748b',
                  boxShadow: statusFilter === 'all' ? '0 1px 3px rgba(0,0,0,0.06)' : 'none'
                }}
              >
                All Suppliers ({suppliers.length})
              </button>
              <button
                onClick={() => setStatusFilter('due')}
                style={{
                  padding: '6px 14px',
                  borderRadius: 8,
                  fontSize: 12.5,
                  fontWeight: 700,
                  border: 'none',
                  cursor: 'pointer',
                  background: statusFilter === 'due' ? '#fee2e2' : 'transparent',
                  color: statusFilter === 'due' ? '#dc2626' : '#64748b',
                  boxShadow: statusFilter === 'due' ? '0 1px 3px rgba(0,0,0,0.06)' : 'none'
                }}
              >
                With Outstanding Due ({suppliers.filter((s) => (supplierLedgerStats[s.id]?.balanceDue || 0) > 0).length})
              </button>
              <button
                onClick={() => setStatusFilter('settled')}
                style={{
                  padding: '6px 14px',
                  borderRadius: 8,
                  fontSize: 12.5,
                  fontWeight: 600,
                  border: 'none',
                  cursor: 'pointer',
                  background: statusFilter === 'settled' ? '#ffffff' : 'transparent',
                  color: statusFilter === 'settled' ? '#16a34a' : '#64748b',
                  boxShadow: statusFilter === 'settled' ? '0 1px 3px rgba(0,0,0,0.06)' : 'none'
                }}
              >
                Settled ({suppliers.filter((s) => (supplierLedgerStats[s.id]?.balanceDue || 0) <= 0).length})
              </button>
            </div>
          </div>
        </div>
      </Card>

      {/* ───── Main Suppliers Table ───── */}
      <Card
        bordered={false}
        style={{
          borderRadius: 14,
          border: '1px solid #e2e8f0',
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
          background: '#ffffff',
          overflow: 'hidden'
        }}
        bodyStyle={{ padding: 0 }}
      >
        <Table
          columns={columns}
          dataSource={filteredSuppliers}
          rowKey="id"
          loading={isLoading}
          pagination={{ pageSize: 12, showSizeChanger: true }}
          style={{ width: '100%' }}
        />
      </Card>

      {/* ───── Supplier History & Ledger Drawer ───── */}
      <Drawer
        open={!!selectedSupplierForDrawer}
        onClose={() => setSelectedSupplierForDrawer(null)}
        width={820}
        styles={{
          header: { borderBottom: '1px solid #e2e8f0', padding: '18px 24px' },
          body: { padding: '20px 24px', background: '#f8fafc' }
        }}
        title={
          selectedSupplierForDrawer && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div
                  style={{
                    width: 42,
                    height: 42,
                    borderRadius: 12,
                    background: '#ecfdf5',
                    border: '1.5px solid #a7f3d0',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#059669',
                    flexShrink: 0
                  }}
                >
                  <Truck size={22} />
                </div>
                <div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: '#0f172a' }}>
                    {selectedSupplierForDrawer.name}
                  </div>
                  <div style={{ fontSize: 12, color: '#64748b', display: 'flex', gap: 12, marginTop: 2 }}>
                    {selectedSupplierForDrawer.contactPerson && (
                      <span>Contact: <strong>{selectedSupplierForDrawer.contactPerson}</strong></span>
                    )}
                    {selectedSupplierForDrawer.phone && (
                      <span>Phone: <strong>{selectedSupplierForDrawer.phone}</strong></span>
                    )}
                  </div>
                </div>
              </div>

              {/* Quick Actions in Drawer */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Button
                  icon={<Banknote size={15} />}
                  onClick={() => {
                    setPaymentPreselectedSupplierId(selectedSupplierForDrawer.id)
                    setIsPaymentModalOpen(true)
                  }}
                  style={{
                    borderRadius: 8,
                    fontWeight: 700,
                    fontSize: 12.5,
                    background: '#16a34a',
                    borderColor: '#16a34a',
                    color: '#ffffff'
                  }}
                >
                  Pay Now
                </Button>
                <Button
                  icon={<Receipt size={15} />}
                  onClick={() => setIsGRNModalOpen(true)}
                  style={{ borderRadius: 8, fontWeight: 600, fontSize: 12.5 }}
                >
                  + Receive Bill
                </Button>
              </div>
            </div>
          )
        }
      >
        {selectedSupplierForDrawer && (
          <div>
            {/* Drawer Mini Summary Banner */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 12,
                marginBottom: 20
              }}
            >
              <div
                style={{
                  background: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: 12,
                  padding: '12px 16px'
                }}
              >
                <div style={{ fontSize: 11.5, color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>
                  Total Inward Bills
                </div>
                <div style={{ fontSize: 18, fontWeight: 800, color: '#0f172a', marginTop: 3 }}>
                  {formatCurrency(selectedDrawerStats?.totalPurchases || 0)}
                </div>
                <div style={{ fontSize: 11, color: '#64748b', marginTop: 1 }}>
                  {selectedDrawerBills.length} delivery bills
                </div>
              </div>

              <div
                style={{
                  background: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: 12,
                  padding: '12px 16px'
                }}
              >
                <div style={{ fontSize: 11.5, color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>
                  Total Payments Made
                </div>
                <div style={{ fontSize: 18, fontWeight: 800, color: '#16a34a', marginTop: 3 }}>
                  {formatCurrency(selectedDrawerStats?.totalPaid || 0)}
                </div>
                <div style={{ fontSize: 11, color: '#16a34a', marginTop: 1 }}>
                  {selectedDrawerPayments.length} payment vouchers
                </div>
              </div>

              <div
                style={{
                  background: (selectedDrawerStats?.balanceDue || 0) > 0 ? '#fef2f2' : '#f0fdf4',
                  border: `1px solid ${(selectedDrawerStats?.balanceDue || 0) > 0 ? '#fecaca' : '#bbf7d0'}`,
                  borderRadius: 12,
                  padding: '12px 16px'
                }}
              >
                <div style={{ fontSize: 11.5, color: (selectedDrawerStats?.balanceDue || 0) > 0 ? '#991b1b' : '#166534', fontWeight: 700, textTransform: 'uppercase' }}>
                  Current Balance Due
                </div>
                <div style={{ fontSize: 18, fontWeight: 800, color: (selectedDrawerStats?.balanceDue || 0) > 0 ? '#dc2626' : '#16a34a', marginTop: 3 }}>
                  {formatCurrency(selectedDrawerStats?.balanceDue || 0)}
                </div>
                <div style={{ fontSize: 11, color: (selectedDrawerStats?.balanceDue || 0) > 0 ? '#b91c1c' : '#15803d', fontWeight: 600, marginTop: 1 }}>
                  {(selectedDrawerStats?.balanceDue || 0) > 0 ? 'Pending payment' : 'Fully settled'}
                </div>
              </div>
            </div>

            {/* Tabs: Bills, Payments, Products */}
            <Tabs
              activeKey={drawerActiveTab}
              onChange={(k) => setDrawerActiveTab(k as any)}
              items={[
                {
                  key: 'bills',
                  label: (
                    <span style={{ fontWeight: 700, fontSize: 13 }}>
                      Delivery Bills / GRN ({selectedDrawerBills.length})
                    </span>
                  ),
                  children: (
                    <div>
                      {selectedDrawerBills.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '40px 20px', color: '#94a3b8' }}>
                          <Receipt size={36} color="#cbd5e1" style={{ marginBottom: 8 }} />
                          <div style={{ fontSize: 14, fontWeight: 600 }}>No bills recorded yet for this supplier</div>
                          <div style={{ fontSize: 12, marginTop: 4 }}>Click "+ Receive Bill" to add inventory from this supplier.</div>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                          {selectedDrawerBills.map((bill, idx) => (
                            <Card
                              key={idx}
                              size="small"
                              bordered={false}
                              style={{
                                borderRadius: 12,
                                border: '1px solid #e2e8f0',
                                boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
                                background: '#ffffff'
                              }}
                              bodyStyle={{ padding: '14px 16px' }}
                            >
                              {/* Bill Header */}
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                  <div
                                    style={{
                                      width: 32,
                                      height: 32,
                                      borderRadius: 8,
                                      background: '#f1f5f9',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      color: '#475569'
                                    }}
                                  >
                                    <Receipt size={17} />
                                  </div>
                                  <div>
                                    <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a' }}>
                                      Invoice: {bill.invoiceNo}
                                    </div>
                                    <div style={{ fontSize: 11.5, color: '#64748b' }}>
                                      {formatDateTime(bill.date)} · By: {bill.doneBy}
                                    </div>
                                  </div>
                                </div>

                                <div style={{ textAlign: 'right' }}>
                                  <div style={{ fontSize: 16, fontWeight: 800, color: '#0f172a' }}>
                                    {formatCurrency(bill.total)}
                                  </div>
                                  <Tag
                                    color={bill.method.toUpperCase() === 'CASH' ? 'success' : 'warning'}
                                    style={{ margin: 0, fontWeight: 700, fontSize: 11 }}
                                  >
                                    {bill.method.toUpperCase() === 'CASH' ? 'PAID (CASH)' : 'CREDIT BILL'}
                                  </Tag>
                                </div>
                              </div>

                              {/* Items Table inside Bill */}
                              <div style={{ background: '#f8fafc', borderRadius: 8, border: '1px solid #f1f5f9', overflow: 'hidden' }}>
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                                  <thead>
                                    <tr style={{ borderBottom: '1px solid #e2e8f0', color: '#64748b', fontWeight: 600 }}>
                                      <th style={{ padding: '6px 10px', textAlign: 'left' }}>Item</th>
                                      <th style={{ padding: '6px 10px', textAlign: 'center' }}>Qty</th>
                                      <th style={{ padding: '6px 10px', textAlign: 'right' }}>Cost Price</th>
                                      <th style={{ padding: '6px 10px', textAlign: 'right' }}>Line Total</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {bill.items.map((it, iIdx) => (
                                      <tr key={iIdx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                                        <td style={{ padding: '6px 10px', fontWeight: 600, color: '#1e293b' }}>
                                          {it.productName}
                                          {it.itemCode && <span style={{ color: '#94a3b8', fontSize: 11, marginLeft: 6 }}>({it.itemCode})</span>}
                                        </td>
                                        <td style={{ padding: '6px 10px', textAlign: 'center', color: '#059669', fontWeight: 700 }}>
                                          {it.quantity} {it.unit || 'pcs'}
                                        </td>
                                        <td style={{ padding: '6px 10px', textAlign: 'right', color: '#475569' }}>
                                          {formatCurrency(it.costPerUnit)}
                                        </td>
                                        <td style={{ padding: '6px 10px', textAlign: 'right', fontWeight: 700, color: '#0f172a' }}>
                                          {formatCurrency(it.totalCost || (it.quantity * it.costPerUnit))}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </Card>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                },
                {
                  key: 'payments',
                  label: (
                    <span style={{ fontWeight: 700, fontSize: 13 }}>
                      Payments Made ({selectedDrawerPayments.length})
                    </span>
                  ),
                  children: (
                    <div>
                      {selectedDrawerPayments.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '40px 20px', color: '#94a3b8' }}>
                          <Banknote size={36} color="#cbd5e1" style={{ marginBottom: 8 }} />
                          <div style={{ fontSize: 14, fontWeight: 600 }}>No separate payment vouchers recorded yet</div>
                          <div style={{ fontSize: 12, marginTop: 4 }}>Cash paid at delivery is marked on the individual bills.</div>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                          {selectedDrawerPayments.map((pay) => (
                            <Card
                              key={pay.id}
                              size="small"
                              bordered={false}
                              style={{
                                borderRadius: 12,
                                border: '1px solid #e2e8f0',
                                boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
                                background: '#ffffff'
                              }}
                              bodyStyle={{ padding: '12px 16px' }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                  <div
                                    style={{
                                      width: 32,
                                      height: 32,
                                      borderRadius: 8,
                                      background: '#f0fdf4',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      color: '#16a34a'
                                    }}
                                  >
                                    <Banknote size={17} />
                                  </div>
                                  <div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                      <span style={{ fontSize: 14, fontWeight: 700, color: '#0f172a' }}>
                                        {formatCurrency(pay.amount)}
                                      </span>
                                      <Tag color="blue" style={{ fontSize: 11, fontWeight: 700, margin: 0 }}>
                                        {pay.paymentMethod}
                                      </Tag>
                                      {pay.referenceNo && (
                                        <span style={{ fontSize: 11.5, color: '#475569', background: '#f1f5f9', padding: '1px 6px', borderRadius: 4 }}>
                                          Ref: {pay.referenceNo}
                                        </span>
                                      )}
                                    </div>
                                    <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>
                                      Paid on: <strong>{dayjs(pay.paymentDate).format('YYYY-MM-DD')}</strong>
                                      {pay.paidBy && <span> · By: {pay.paidBy}</span>}
                                      {pay.notes && <span> · Notes: {pay.notes}</span>}
                                    </div>
                                  </div>
                                </div>

                                <Popconfirm
                                  title="Delete this payment record?"
                                  description="This will restore the supplier's balance due."
                                  onConfirm={() => handleDeletePayment(pay.id, pay.amount)}
                                  okText="Delete"
                                  okButtonProps={{ danger: true }}
                                  cancelText="Cancel"
                                >
                                  <Button size="small" danger icon={<Trash2 size={13} />} />
                                </Popconfirm>
                              </div>
                            </Card>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                },
                {
                  key: 'products',
                  label: (
                    <span style={{ fontWeight: 700, fontSize: 13 }}>
                      Supplied Products ({selectedDrawerProducts.length})
                    </span>
                  ),
                  children: (
                    <div>
                      {selectedDrawerProducts.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '40px 20px', color: '#94a3b8' }}>
                          <ShoppingBag size={36} color="#cbd5e1" style={{ marginBottom: 8 }} />
                          <div style={{ fontSize: 14, fontWeight: 600 }}>No products supplied yet</div>
                        </div>
                      ) : (
                        <Card
                          bordered={false}
                          style={{ borderRadius: 12, border: '1px solid #e2e8f0', background: '#ffffff', overflow: 'hidden' }}
                          bodyStyle={{ padding: 0 }}
                        >
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                            <thead>
                              <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', color: '#475569', fontWeight: 600 }}>
                                <th style={{ padding: '10px 14px', textAlign: 'left' }}>Product Name</th>
                                <th style={{ padding: '10px 14px', textAlign: 'center' }}>Total Qty Inward</th>
                                <th style={{ padding: '10px 14px', textAlign: 'right' }}>Latest Cost Price</th>
                                <th style={{ padding: '10px 14px', textAlign: 'right' }}>Last Inward Date</th>
                              </tr>
                            </thead>
                            <tbody>
                              {selectedDrawerProducts.map((prod, pIdx) => (
                                <tr key={pIdx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                                  <td style={{ padding: '10px 14px', fontWeight: 700, color: '#0f172a' }}>
                                    {prod.name}
                                    {prod.code && <span style={{ color: '#94a3b8', fontSize: 11, marginLeft: 6 }}>({prod.code})</span>}
                                  </td>
                                  <td style={{ padding: '10px 14px', textAlign: 'center', color: '#059669', fontWeight: 700 }}>
                                    {prod.totalQty} {prod.unit}
                                  </td>
                                  <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 600, color: '#334155' }}>
                                    {formatCurrency(prod.lastCost)}
                                  </td>
                                  <td style={{ padding: '10px 14px', textAlign: 'right', color: '#64748b' }}>
                                    {dayjs(prod.lastDate).format('YYYY-MM-DD')}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </Card>
                      )}
                    </div>
                  )
                }
              ]}
            />
          </div>
        )}
      </Drawer>

      {/* ───── Modals ───── */}
      {/* 1. Add / Edit Supplier Modal */}
      <AddSupplierModal
        open={!isCashier && isAddSupplierModalOpen}
        onClose={() => {
          setIsAddSupplierModalOpen(false)
          setEditingSupplier(null)
        }}
        onSuccess={() => {
          fetchData()
        }}
        supplier={editingSupplier}
      />

      {/* 2. Record Supplier Payment Modal */}
      <RecordSupplierPaymentModal
        open={isPaymentModalOpen}
        onClose={() => {
          setIsPaymentModalOpen(false)
          setPaymentPreselectedSupplierId(undefined)
        }}
        onSuccess={() => {
          fetchData()
        }}
        suppliers={suppliers}
        preselectedSupplierId={paymentPreselectedSupplierId}
        supplierBalances={supplierLedgerStats}
      />

      {/* 3. Receive Supplier Delivery Bill (GRN) Modal */}
      <SupplierGRNModal
        open={!isCashier && isGRNModalOpen}
        onClose={() => setIsGRNModalOpen(false)}
        onSuccess={() => {
          fetchData()
        }}
        suppliers={suppliers}
        onSupplierAdded={() => {
          fetchData()
        }}
      />
    </div>
  )
}

export default SuppliersPage
