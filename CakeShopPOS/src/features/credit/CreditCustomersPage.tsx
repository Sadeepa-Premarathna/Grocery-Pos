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
  UserCheck,
  Search,
  Banknote,
  Receipt,
  RotateCw,
  Edit2,
  Trash2,
  Eye,
  FileSpreadsheet,
  Phone,
  MapPin,
  AlertCircle,
  ShoppingBag,
  UserPlus
} from 'lucide-react'
import { customersApi, CustomerDto, CustomerPaymentDto, CustomerCreditOrderDto } from '../../api/customersApi'
import { formatCurrency, formatDateTime } from '../../lib/formatters'
import { downloadCsv } from '../../lib/csvExport'
import { useAppStore } from '../../store/appStore'
import { AddCustomerModal } from './AddCustomerModal'
import { CollectCustomerPaymentModal } from './CollectCustomerPaymentModal'
import dayjs from 'dayjs'

export const CreditCustomersPage: React.FC = () => {
  const currentShop = useAppStore((s) => s.currentShop)
  const currentUser = useAppStore((s) => s.currentUser)
  const isCashier = (currentUser?.role || 'cashier') === 'cashier'

  // Data states
  const [customers, setCustomers] = useState<CustomerDto[]>([])
  const [creditOrders, setCreditOrders] = useState<CustomerCreditOrderDto[]>([])
  const [payments, setPayments] = useState<CustomerPaymentDto[]>([])
  const [isLoading, setIsLoading] = useState<boolean>(true)

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState<string>('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'due' | 'settled'>('all')

  // Modals & Drawer
  const [isAddCustomerModalOpen, setIsAddCustomerModalOpen] = useState(false)
  const [editingCustomer, setEditingCustomer] = useState<CustomerDto | null>(null)
  const [isCollectPaymentModalOpen, setIsCollectPaymentModalOpen] = useState(false)
  const [collectPreselectedCustomerId, setCollectPreselectedCustomerId] = useState<string | undefined>(undefined)

  // Customer Detail Drawer
  const [selectedCustomerForDrawer, setSelectedCustomerForDrawer] = useState<CustomerDto | null>(null)
  const [drawerActiveTab, setDrawerActiveTab] = useState<'bills' | 'payments' | 'products'>('bills')

  // ── Fetch All Data ───────────────────────────────────────────────────────────
  const fetchData = useCallback(async () => {
    setIsLoading(true)
    try {
      const [custList, ordersList, payList] = await Promise.all([
        customersApi.getAll(currentShop?.id),
        customersApi.getCreditOrders({ shopId: currentShop?.id }),
        customersApi.getPayments({ shopId: currentShop?.id })
      ])
      setCustomers(custList || [])
      setCreditOrders(ordersList || [])
      setPayments(payList || [])
    } catch (err) {
      console.error('Failed to fetch credit customers data:', err)
      message.error('Failed to load credit customers data')
    } finally {
      setIsLoading(false)
    }
  }, [currentShop?.id])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  // ── Balance Calculation per Customer ────────────────────────────────────────
  // Total Credit Given: Sum of credit orders for this customer
  // Total Repaid: Sum of customer_payments for this customer
  // Balance Due = max(0, Total Credit Given - Total Repaid)
  const customerLedgerStats = useMemo(() => {
    const stats: Record<
      string,
      {
        totalCredit: number
        totalPaid: number
        balanceDue: number
        billsCount: number
        orders: CustomerCreditOrderDto[]
      }
    > = {}

    // 1. Process credit orders
    creditOrders.forEach((o) => {
      let custId = o.customerId
      if (!custId && o.customerName) {
        const found = customers.find((c) => c.name.toLowerCase() === o.customerName?.toLowerCase())
        if (found) custId = found.id
      }
      if (!custId) return

      if (!stats[custId]) {
        stats[custId] = {
          totalCredit: 0,
          totalPaid: 0,
          balanceDue: 0,
          billsCount: 0,
          orders: []
        }
      }

      const creditAmt = Number(o.creditAmount) || Number(o.totalAmount) || 0
      stats[custId].totalCredit += creditAmt
      stats[custId].billsCount += 1
      stats[custId].orders.push(o)
    })

    // 2. Process payments received
    payments.forEach((pay) => {
      const custId = pay.customerId
      if (!custId) return

      if (!stats[custId]) {
        stats[custId] = {
          totalCredit: 0,
          totalPaid: 0,
          balanceDue: 0,
          billsCount: 0,
          orders: []
        }
      }

      const amt = Number(pay.amount) || 0
      stats[custId].totalPaid += amt
    })

    // 3. Calculate balanceDue
    Object.keys(stats).forEach((custId) => {
      const item = stats[custId]
      item.totalCredit = Math.round(item.totalCredit * 100) / 100
      item.totalPaid = Math.round(item.totalPaid * 100) / 100
      const diff = item.totalCredit - item.totalPaid
      item.balanceDue = diff > 0.01 ? Math.round(diff * 100) / 100 : 0
    })

    return stats
  }, [customers, creditOrders, payments])

  // ── Overall Metric Totals ───────────────────────────────────────────────────
  const overallMetrics = useMemo(() => {
    let grandCredit = 0
    let grandPaid = 0
    let grandDue = 0

    Object.values(customerLedgerStats).forEach((s) => {
      grandCredit += s.totalCredit
      grandPaid += s.totalPaid
      grandDue += s.balanceDue
    })

    return {
      totalCustomers: customers.length,
      grandCredit,
      grandPaid,
      grandDue
    }
  }, [customers.length, customerLedgerStats])

  // ── Filtered Customers Table Data ───────────────────────────────────────────
  const filteredCustomers = useMemo(() => {
    return customers.filter((cust) => {
      const q = searchQuery.toLowerCase().trim()
      const matchSearch =
        !q ||
        cust.name.toLowerCase().includes(q) ||
        (cust.phone && cust.phone.includes(q)) ||
        (cust.address && cust.address.toLowerCase().includes(q)) ||
        (cust.notes && cust.notes.toLowerCase().includes(q))

      const bal = customerLedgerStats[cust.id]?.balanceDue || 0
      let matchStatus = true
      if (statusFilter === 'due') {
        matchStatus = bal > 0
      } else if (statusFilter === 'settled') {
        matchStatus = bal <= 0
      }

      return matchSearch && matchStatus
    })
  }, [customers, searchQuery, statusFilter, customerLedgerStats])

  // ── Delete Customer Handler ─────────────────────────────────────────────────
  const handleDeleteCustomer = async (id: string, name: string) => {
    if (isCashier) return
    try {
      await customersApi.delete(id)
      message.success(`Customer "${name}" deleted`)
      if (selectedCustomerForDrawer?.id === id) {
        setSelectedCustomerForDrawer(null)
      }
      fetchData()
    } catch (err: any) {
      message.error(err.message || 'Failed to delete customer')
    }
  }

  // ── Delete Payment Handler ──────────────────────────────────────────────────
  const handleDeletePayment = async (payId: string, amount: number) => {
    if (isCashier) return
    try {
      await customersApi.deletePayment(payId)
      message.success(`Payment voucher of ${formatCurrency(amount)} deleted`)
      fetchData()
    } catch (err: any) {
      message.error(err.message || 'Failed to delete payment')
    }
  }

  // ── Export CSV Handler ──────────────────────────────────────────────────────
  const handleExportCSV = () => {
    if (customers.length === 0) {
      message.warning('No customers data to export')
      return
    }

    const rows = customers.map((c) => {
      const stats = customerLedgerStats[c.id] || { totalCredit: 0, totalPaid: 0, balanceDue: 0, billsCount: 0 }
      return {
        'Customer Name': c.name,
        'Phone Number': c.phone || '',
        'Address': c.address || '',
        'Notes': c.notes || '',
        'Credit Bills Count': stats.billsCount,
        'Total Credit Taken (Rs.)': stats.totalCredit.toFixed(2),
        'Total Repaid (Rs.)': stats.totalPaid.toFixed(2),
        'Balance Due (Rs.)': stats.balanceDue.toFixed(2),
        'Status': stats.balanceDue > 0 ? 'HAS OUTSTANDING DUE' : 'SETTLED'
      }
    })

    downloadCsv(`Customer_Credit_Ledger_${dayjs().format('YYYY-MM-DD')}.csv`, rows)
    message.success('Customer ledger exported to CSV!')
  }

  // ── Main Table Columns ──────────────────────────────────────────────────────
  const columns = [
    {
      title: 'Customer & Contact',
      key: 'name',
      render: (_: any, cust: CustomerDto) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontWeight: 700, fontSize: 14.5, color: '#0f172a' }}>
              {cust.name}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 12, color: '#64748b' }}>
            {cust.phone && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600, color: '#0369a1' }}>
                <Phone size={13} color="#0284c7" />
                {cust.phone}
              </span>
            )}
            {cust.address && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <MapPin size={13} color="#94a3b8" />
                {cust.address}
              </span>
            )}
          </div>
          {cust.notes && (
            <div style={{ fontSize: 11.5, color: '#64748b', fontStyle: 'italic', marginTop: 1 }}>
              {cust.notes}
            </div>
          )}
        </div>
      )
    },
    {
      title: 'Total Credit Taken',
      key: 'totalCredit',
      width: 170,
      render: (_: any, cust: CustomerDto) => {
        const stats = customerLedgerStats[cust.id]
        const total = stats?.totalCredit || 0
        const billsCount = stats?.billsCount || 0
        return (
          <div>
            <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>
              {formatCurrency(total)}
            </div>
            <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>
              {billsCount} {billsCount === 1 ? 'bill on credit' : 'bills on credit'}
            </div>
          </div>
        )
      }
    },
    {
      title: 'Total Repaid',
      key: 'totalPaid',
      width: 160,
      render: (_: any, cust: CustomerDto) => {
        const stats = customerLedgerStats[cust.id]
        const paid = stats?.totalPaid || 0
        return (
          <div>
            <div style={{ fontWeight: 700, fontSize: 14, color: '#16a34a' }}>
              {formatCurrency(paid)}
            </div>
            <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
              Settlements received
            </div>
          </div>
        )
      }
    },
    {
      title: 'Balance Due',
      key: 'balanceDue',
      width: 180,
      render: (_: any, cust: CustomerDto) => {
        const stats = customerLedgerStats[cust.id]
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
                Pending Due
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
      width: 240,
      align: 'right' as const,
      render: (_: any, cust: CustomerDto) => {
        const bal = customerLedgerStats[cust.id]?.balanceDue || 0
        return (
          <Space size={6}>
            {/* View Statement Drawer */}
            <Tooltip title="View Bills, Repayments & Full History">
              <Button
                size="middle"
                icon={<Eye size={15} />}
                onClick={() => {
                  setSelectedCustomerForDrawer(cust)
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

            {/* Collect Payment Button */}
            <Tooltip title="Collect payment from this customer">
              <Button
                size="middle"
                icon={<Banknote size={15} />}
                onClick={() => {
                  setCollectPreselectedCustomerId(cust.id)
                  setIsCollectPaymentModalOpen(true)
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
                Collect
              </Button>
            </Tooltip>

            {/* Edit & Delete Customer — Owner / Manager only */}
            {!isCashier && (
              <>
                <Tooltip title="Edit Customer Details">
                  <Button
                    size="middle"
                    icon={<Edit2 size={14} />}
                    onClick={() => {
                      setEditingCustomer(cust)
                      setIsAddCustomerModalOpen(true)
                    }}
                    style={{ borderRadius: 8, color: '#475569' }}
                  />
                </Tooltip>

                <Popconfirm
                  title="Delete Customer?"
                  description={`Are you sure you want to delete "${cust.name}"? Past credit orders will be retained.`}
                  onConfirm={() => handleDeleteCustomer(cust.id, cust.name)}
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

  // ── Selected Customer Data in Drawer ─────────────────────────────────────────
  const selectedDrawerStats = selectedCustomerForDrawer
    ? customerLedgerStats[selectedCustomerForDrawer.id]
    : undefined

  const selectedDrawerBills = useMemo(() => {
    if (!selectedDrawerStats) return []
    return selectedDrawerStats.orders || []
  }, [selectedDrawerStats])

  const selectedDrawerPayments = useMemo(() => {
    if (!selectedCustomerForDrawer) return []
    return payments
      .filter((p) => p.customerId === selectedCustomerForDrawer.id)
      .sort((a, b) => dayjs(b.paymentDate).valueOf() - dayjs(a.paymentDate).valueOf())
  }, [selectedCustomerForDrawer, payments])

  const selectedDrawerProducts = useMemo(() => {
    if (!selectedCustomerForDrawer) return []
    const prodsMap: Record<string, { name: string; code: string; totalQty: number; totalCost: number }> = {}
    selectedDrawerBills.forEach((o) => {
      (o.items || []).forEach((it) => {
        const key = it.product_name
        if (!prodsMap[key]) {
          prodsMap[key] = {
            name: it.product_name,
            code: it.item_code || '',
            totalQty: 0,
            totalCost: 0
          }
        }
        prodsMap[key].totalQty += Number(it.quantity) || 0
        prodsMap[key].totalCost += Number(it.subtotal) || 0
      })
    })
    return Object.values(prodsMap).sort((a, b) => b.totalQty - a.totalQty)
  }, [selectedCustomerForDrawer, selectedDrawerBills])

  return (
    <div
      style={{
        padding: '24px 28px',
        background: '#f8fafc',
        minHeight: '100%',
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
              background: '#fef2f2',
              border: '1.5px solid #fecaca',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#dc2626',
              flexShrink: 0,
              boxShadow: '0 2px 8px rgba(220, 38, 38, 0.15)'
            }}
          >
            <UserCheck size={24} />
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
                Credit Customers
              </h1>
              <Badge
                count={customers.length}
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
              Manage customer credit sales, debt ledger, repayments, and outstanding credit balances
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

          {/* Register New Customer */}
          <Button
            icon={<UserPlus size={16} />}
            onClick={() => {
              setEditingCustomer(null)
              setIsAddCustomerModalOpen(true)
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
            + Register Customer
          </Button>

          {/* Collect Payment Button */}
          <Button
            type="primary"
            icon={<Banknote size={16} />}
            onClick={() => {
              setCollectPreselectedCustomerId(undefined)
              setIsCollectPaymentModalOpen(true)
            }}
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
            + Collect Payment
          </Button>
        </div>
      </div>

      {/* ───── Metric Stat Cards ───── */}
      <Row gutter={[16, 16]} style={{ marginBottom: 20 }}>
        {/* Card 1: Credit Customers Count */}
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
                  Registered Customers
                </div>
                <div style={{ fontSize: 24, fontWeight: 800, color: '#0f172a', marginTop: 4 }}>
                  {overallMetrics.totalCustomers}
                </div>
                <div style={{ fontSize: 11.5, color: '#16a34a', fontWeight: 600, marginTop: 2 }}>
                  Active credit accounts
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
                <UserCheck size={20} />
              </div>
            </div>
          </Card>
        </Col>

        {/* Card 2: Total Credit Given */}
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
                  Total Credit Given
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, color: '#0f172a', marginTop: 4 }}>
                  {formatCurrency(overallMetrics.grandCredit)}
                </div>
                <div style={{ fontSize: 11.5, color: '#64748b', fontWeight: 500, marginTop: 2 }}>
                  All-time credit sales total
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

        {/* Card 3: Total Repaid */}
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
                  Total Collected
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, color: '#16a34a', marginTop: 4 }}>
                  {formatCurrency(overallMetrics.grandPaid)}
                </div>
                <div style={{ fontSize: 11.5, color: '#15803d', fontWeight: 600, marginTop: 2 }}>
                  Customer debt settlements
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
                  {overallMetrics.grandDue > 0 ? 'Pending credit balance to collect' : 'All customer credits settled'}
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
              placeholder="Search by customer name, phone number, or address..."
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
                All Customers ({customers.length})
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
                With Outstanding Due ({customers.filter((c) => (customerLedgerStats[c.id]?.balanceDue || 0) > 0).length})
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
                Settled ({customers.filter((c) => (customerLedgerStats[c.id]?.balanceDue || 0) <= 0).length})
              </button>
            </div>
          </div>
        </div>
      </Card>

      {/* ───── Main Customers Table ───── */}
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
          dataSource={filteredCustomers}
          rowKey="id"
          loading={isLoading}
          pagination={{ pageSize: 12, showSizeChanger: true }}
          style={{ width: '100%' }}
        />
      </Card>

      {/* ───── Customer History & Ledger Drawer ───── */}
      <Drawer
        open={!!selectedCustomerForDrawer}
        onClose={() => setSelectedCustomerForDrawer(null)}
        width={820}
        styles={{
          header: { borderBottom: '1px solid #e2e8f0', padding: '18px 24px' },
          body: { padding: '20px 24px', background: '#f8fafc' }
        }}
        title={
          selectedCustomerForDrawer && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div
                  style={{
                    width: 42,
                    height: 42,
                    borderRadius: 12,
                    background: '#fef2f2',
                    border: '1.5px solid #fecaca',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#dc2626',
                    flexShrink: 0
                  }}
                >
                  <UserCheck size={22} />
                </div>
                <div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: '#0f172a' }}>
                    {selectedCustomerForDrawer.name}
                  </div>
                  <div style={{ fontSize: 12, color: '#64748b', display: 'flex', gap: 12, marginTop: 2 }}>
                    {selectedCustomerForDrawer.phone && (
                      <span>Phone: <strong>{selectedCustomerForDrawer.phone}</strong></span>
                    )}
                    {selectedCustomerForDrawer.address && (
                      <span>Address: <strong>{selectedCustomerForDrawer.address}</strong></span>
                    )}
                  </div>
                </div>
              </div>

              {/* Quick Actions in Drawer */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Button
                  icon={<Banknote size={15} />}
                  onClick={() => {
                    setCollectPreselectedCustomerId(selectedCustomerForDrawer.id)
                    setIsCollectPaymentModalOpen(true)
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
                  Collect Payment
                </Button>
              </div>
            </div>
          )
        }
      >
        {selectedCustomerForDrawer && (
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
                  Total Credit Taken
                </div>
                <div style={{ fontSize: 18, fontWeight: 800, color: '#0f172a', marginTop: 3 }}>
                  {formatCurrency(selectedDrawerStats?.totalCredit || 0)}
                </div>
                <div style={{ fontSize: 11, color: '#64748b', marginTop: 1 }}>
                  {selectedDrawerBills.length} credit orders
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
                  Total Repaid
                </div>
                <div style={{ fontSize: 18, fontWeight: 800, color: '#16a34a', marginTop: 3 }}>
                  {formatCurrency(selectedDrawerStats?.totalPaid || 0)}
                </div>
                <div style={{ fontSize: 11, color: '#16a34a', marginTop: 1 }}>
                  {selectedDrawerPayments.length} settlements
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
                  {(selectedDrawerStats?.balanceDue || 0) > 0 ? 'Pending repayment' : 'Fully settled'}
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
                      Credit Bills ({selectedDrawerBills.length})
                    </span>
                  ),
                  children: (
                    <div>
                      {selectedDrawerBills.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '40px 20px', color: '#94a3b8' }}>
                          <Receipt size={36} color="#cbd5e1" style={{ marginBottom: 8 }} />
                          <div style={{ fontSize: 14, fontWeight: 600 }}>No credit orders found for this customer</div>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                          {selectedDrawerBills.map((bill) => (
                            <Card
                              key={bill.id}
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
                                      background: '#fef2f2',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      color: '#dc2626'
                                    }}
                                  >
                                    <Receipt size={17} />
                                  </div>
                                  <div>
                                    <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a' }}>
                                      Order: {bill.orderNo}
                                    </div>
                                    <div style={{ fontSize: 11.5, color: '#64748b' }}>
                                      {formatDateTime(bill.createdAt)} {bill.cashierName && `· Cashier: ${bill.cashierName}`}
                                    </div>
                                  </div>
                                </div>

                                <div style={{ textAlign: 'right' }}>
                                  <div style={{ fontSize: 16, fontWeight: 800, color: '#dc2626' }}>
                                    {formatCurrency(bill.creditAmount || bill.totalAmount)}
                                  </div>
                                  <Tag color="error" style={{ margin: 0, fontWeight: 700, fontSize: 11 }}>
                                    CREDIT SALE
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
                                      <th style={{ padding: '6px 10px', textAlign: 'right' }}>Unit Price</th>
                                      <th style={{ padding: '6px 10px', textAlign: 'right' }}>Subtotal</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {(bill.items || []).map((it, iIdx) => (
                                      <tr key={iIdx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                                        <td style={{ padding: '6px 10px', fontWeight: 600, color: '#1e293b' }}>
                                          {it.product_name}
                                          {it.item_code && <span style={{ color: '#94a3b8', fontSize: 11, marginLeft: 6 }}>({it.item_code})</span>}
                                        </td>
                                        <td style={{ padding: '6px 10px', textAlign: 'center', color: '#059669', fontWeight: 700 }}>
                                          {it.quantity}
                                        </td>
                                        <td style={{ padding: '6px 10px', textAlign: 'right', color: '#475569' }}>
                                          {formatCurrency(it.unit_price)}
                                        </td>
                                        <td style={{ padding: '6px 10px', textAlign: 'right', fontWeight: 700, color: '#0f172a' }}>
                                          {formatCurrency(it.subtotal)}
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
                      Repayments Received ({selectedDrawerPayments.length})
                    </span>
                  ),
                  children: (
                    <div>
                      {selectedDrawerPayments.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '40px 20px', color: '#94a3b8' }}>
                          <Banknote size={36} color="#cbd5e1" style={{ marginBottom: 8 }} />
                          <div style={{ fontSize: 14, fontWeight: 600 }}>No repayment records found yet</div>
                          <div style={{ fontSize: 12, marginTop: 4 }}>Click "Collect Payment" to record a debt settlement.</div>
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
                                      Received on: <strong>{dayjs(pay.paymentDate).format('YYYY-MM-DD')}</strong>
                                      {pay.receivedBy && <span> · By: {pay.receivedBy}</span>}
                                      {pay.notes && <span> · Notes: {pay.notes}</span>}
                                    </div>
                                  </div>
                                </div>

                                {!isCashier && (
                                  <Popconfirm
                                    title="Delete this payment record?"
                                    description="This will restore the customer's balance due."
                                    onConfirm={() => handleDeletePayment(pay.id, pay.amount)}
                                    okText="Delete"
                                    okButtonProps={{ danger: true }}
                                    cancelText="Cancel"
                                  >
                                    <Button size="small" danger icon={<Trash2 size={13} />} />
                                  </Popconfirm>
                                )}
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
                      Purchased Items ({selectedDrawerProducts.length})
                    </span>
                  ),
                  children: (
                    <div>
                      {selectedDrawerProducts.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '40px 20px', color: '#94a3b8' }}>
                          <ShoppingBag size={36} color="#cbd5e1" style={{ marginBottom: 8 }} />
                          <div style={{ fontSize: 14, fontWeight: 600 }}>No products recorded</div>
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
                                <th style={{ padding: '10px 14px', textAlign: 'center' }}>Total Qty Bought</th>
                                <th style={{ padding: '10px 14px', textAlign: 'right' }}>Total Value</th>
                              </tr>
                            </thead>
                            <tbody>
                              {selectedDrawerProducts.map((prod, pIdx) => (
                                <tr key={pIdx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                                  <td style={{ padding: '10px 14px', fontWeight: 700, color: '#0f172a' }}>
                                    {prod.name}
                                    {prod.code && <span style={{ color: '#94a3b8', fontSize: 11, marginLeft: 6 }}>({prod.code})</span>}
                                  </td>
                                  <td style={{ padding: '10px 14px', textAlign: 'center', color: '#dc2626', fontWeight: 700 }}>
                                    {prod.totalQty}
                                  </td>
                                  <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 600, color: '#334155' }}>
                                    {formatCurrency(prod.totalCost)}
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
      {/* 1. Register / Edit Customer Modal */}
      <AddCustomerModal
        open={isAddCustomerModalOpen}
        onClose={() => {
          setIsAddCustomerModalOpen(false)
          setEditingCustomer(null)
        }}
        onSuccess={() => {
          fetchData()
        }}
        customer={isCashier ? null : editingCustomer}
      />

      {/* 2. Collect Customer Payment Modal */}
      <CollectCustomerPaymentModal
        open={isCollectPaymentModalOpen}
        onClose={() => {
          setIsCollectPaymentModalOpen(false)
          setCollectPreselectedCustomerId(undefined)
        }}
        onSuccess={() => {
          fetchData()
        }}
        customers={customers}
        preselectedCustomerId={collectPreselectedCustomerId}
        customerBalances={customerLedgerStats}
      />
    </div>
  )
}

export default CreditCustomersPage
