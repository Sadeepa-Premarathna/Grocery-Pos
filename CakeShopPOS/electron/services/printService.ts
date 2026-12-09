import { app, BrowserWindow } from 'electron'
import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import { getLineDiscountInfo, splitBillDiscount } from '../../src/lib/lineDiscount'

let cachedBillLogoDataUri: string | null = null

function getBillHeaderLogoDataUri(): string | null {
  if (cachedBillLogoDataUri) return cachedBillLogoDataUri
  const filename = 'bill-header-logo.jpg'
  const candidatePaths = [
    path.join(__dirname, '../renderer/images', filename),
    path.join(__dirname, '../../public/images', filename),
    path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'public/images', filename),
    path.join(app.getAppPath(), 'out/renderer/images', filename),
    path.join(process.resourcesPath || '', 'images', filename),
    path.join(process.cwd(), 'public/images', filename)
  ]
  for (const p of candidatePaths) {
    try {
      if (p && fs.existsSync(p)) {
        const b64 = fs.readFileSync(p).toString('base64')
        cachedBillLogoDataUri = `data:image/jpeg;base64,${b64}`
        return cachedBillLogoDataUri
      }
    } catch (_) {}
  }
  return null
}

export interface ReceiptPrintData {
  shopName: string
  branchName?: string
  address?: string
  phone?: string
  orderNo: string
  cashierName?: string
  dateTime: string
  items: Array<{
    name: string
    quantity: number | string
    unitPrice: number
    subtotal: number
    /** Item-level discount for this line (Rs.) */
    discount?: number
    /** Raw numeric quantity (quantity above may be a formatted string like "1.25 kg") */
    numericQuantity?: number
  }>
  subtotal: number
  discountAmount: number
  taxAmount: number
  totalAmount: number
  paymentMethod: string
  cashGiven?: number
  changeGiven?: number
  footerNote?: string
  customerName?: string
  customerPhone?: string
  isCredit?: boolean
  creditAmount?: number
}

function fmtRs(amount: number | string | undefined | null): string {
  const n = Number(amount)
  if (amount === undefined || amount === null || isNaN(n)) return 'Rs. 0.00'
  return `Rs. ${n.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function escHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function formatBillName(raw?: string | null): string {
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

export interface ExpenseVoucherPrintData {
  shopName?: string
  branchName?: string
  address?: string
  phone?: string
  voucherNo: string
  dateTime: string
  category: string
  description: string
  amount: number
  addedBy?: string
  footerNote?: string
}

export interface CakeOrderPrintData {
  shopName?: string
  branchName?: string
  address?: string
  phone?: string
  orderNo: string
  dateTime: string
  customerName: string
  customerPhone: string
  cakeName: string
  flavor?: string
  weightKg?: number
  shape?: string
  tierCount?: number
  wording?: string
  specialInstructions?: string
  pickupDate: string
  pickupTime?: string
  totalAmount: number
  advanceAmount: number
  balanceAmount: number
  advancePaymentMethod?: string
  balancePaymentMethod?: string
  paymentStatus?: string
  status?: string
  takenBy?: string
  isBalanceReceipt?: boolean
  footerNote?: string
}


const VIRTUAL_PRINTER_RE = /microsoft print to pdf|onenote|xps|fax|send to onenote|foxit|nitro|pdf/i

function resolveTargetPrinter(
  systemPrinters: Electron.PrinterInfo[]
): { deviceName: string; isVirtual: boolean } {
  if (!systemPrinters || systemPrinters.length === 0) {
    return { deviceName: '', isVirtual: false }
  }

  // Always use the machine's Windows default printer automatically
  const defaultPrinter = systemPrinters.find((p) => p.isDefault)
  if (defaultPrinter) {
    return {
      deviceName: defaultPrinter.name,
      isVirtual: VIRTUAL_PRINTER_RE.test(defaultPrinter.name)
    }
  }

  // If Windows has no explicit default marked, fall back to the first available printer
  const fallback = systemPrinters[0]
  return {
    deviceName: fallback?.name || '',
    isVirtual: fallback ? VIRTUAL_PRINTER_RE.test(fallback.name) : false
  }
}

async function executeHtmlPrint(
  html: string,
  _preferredPrinter?: string,
  label: string = 'Receipt',
  options?: { interactive?: boolean }
): Promise<{ success: boolean; message?: string; printerUsed?: string }> {
  let tmpFile = ''
  let printWin: BrowserWindow | null = null

  try {
    tmpFile = path.join(
      app.getPath('temp'),
      `nexzt-print-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.html`
    )
    fs.writeFileSync(tmpFile, html, 'utf-8')

    printWin = new BrowserWindow({
      width: 302,
      height: 600,
      show: false,
      paintWhenInitiallyHidden: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true
      }
    })

    await printWin.loadFile(tmpFile)

    // Ensure images, custom fonts, and a composite frame are ready, then measure exact receipt height
    const measuredHeightPx: number = await printWin.webContents
      .executeJavaScript(
        `(async () => {
          try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch {}
          const imgs = Array.from(document.images || []);
          await Promise.all(imgs.map(img => img.complete ? Promise.resolve() : new Promise(r => { img.onload = r; img.onerror = r; })));
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          await new Promise(r => setTimeout(r, 150));
          return Math.ceil(Math.max(document.body?.scrollHeight || 0, document.documentElement?.scrollHeight || 0, 320));
        })()`
      )
      .catch(() => 600)

    // Convert measured CSS pixels (96 DPI) to microns for exact 80mm thermal roll page height
    const pageHeightMicrons = Math.max(80000, Math.ceil((measuredHeightPx / 96) * 25400) + 16000)

    const systemPrinters = await printWin.webContents.getPrintersAsync()
    if (!systemPrinters || systemPrinters.length === 0) {
      return { success: false, message: 'No printers installed in Windows.' }
    }

    const { deviceName, isVirtual } = resolveTargetPrinter(systemPrinters)
    console.log(
      `[PrintService] [${label}] Target printer: "${deviceName || 'System Default'}" (virtual=${isVirtual}, interactive=${Boolean(options?.interactive)}, heightPx=${measuredHeightPx}, available=${systemPrinters.length})`
    )

    const runPrint = (silentMode: boolean, targetDevice?: string, useExactPageSize: boolean = true) =>
      new Promise<{ success: boolean; failureReason?: string }>((resolve) => {
        if (!printWin || printWin.isDestroyed()) {
          resolve({ success: false, failureReason: 'Print window closed unexpectedly' })
          return
        }
        printWin.webContents.print(
          {
            silent: silentMode,
            printBackground: true,
            ...(targetDevice ? { deviceName: targetDevice } : {}),
            margins: { marginType: 'none' },
            ...(useExactPageSize && !isVirtual
              ? { pageSize: { width: 80000, height: pageHeightMicrons } }
              : {})
          },
          (success, failureReason) => {
            resolve({ success, failureReason })
          }
        )
      })

    if (options?.interactive) {
      const dialogRes = await runPrint(false, undefined, false)
      if (dialogRes.success) {
        return { success: true, printerUsed: 'System Print Dialog' }
      }
      return {
        success: false,
        message: dialogRes.failureReason || 'Print cancelled',
        printerUsed: deviceName
      }
    }

    // Virtual printers (Microsoft Print to PDF / XPS) fail in silent mode; show dialog so user isn't stuck
    let result = await runPrint(!isVirtual, deviceName || undefined, true)

    // Fallback 1: Some Windows thermal drivers reject custom pageSize -> retry silent with driver's default 80mm paper
    if (!result.success && !isVirtual) {
      console.warn(
        `[PrintService] [${label}] Silent print with custom pageSize failed on "${deviceName}" (${result.failureReason || 'unknown'}), retrying with driver default paper...`
      )
      result = await runPrint(true, deviceName || undefined, false)
    }

    // Fallback 2: If silent print still fails, open interactive Windows print dialog
    if (!result.success && !isVirtual) {
      console.warn(
        `[PrintService] [${label}] Silent print failed on "${deviceName}" (${result.failureReason || 'unknown'}), retrying with interactive print dialog...`
      )
      result = await runPrint(false, undefined, false)
    }

    if (result.success) {
      console.log(`[PrintService] ✅ Printed [${label}] via "${deviceName || 'Default'}"`)
      return { success: true, printerUsed: deviceName || 'Default' }
    }

    console.warn(`[PrintService] ⚠️ Print did not complete [${label}]:`, result.failureReason)
    return {
      success: false,
      message: result.failureReason || 'Printing cancelled or failed. Check printer connection & Settings.',
      printerUsed: deviceName
    }
  } catch (err: any) {
    console.error(`[PrintService] Error executing print [${label}]:`, err)
    return { success: false, message: err?.message || 'Print error' }
  } finally {
    try {
      if (printWin && !printWin.isDestroyed()) printWin.close()
    } catch (_) {}
    if (tmpFile) {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile)
      } catch (_) {}
    }
  }
}

export const printService = {
  /**
   * Sends universal ESC/POS RJ11/RJ12/RJ25 cash drawer kick pulse (Pin 2 + Pin 5)
   * directly to the machine's Windows Default receipt printer via winspool.drv RAW job.
   */
  openCashDrawer: async (win?: BrowserWindow): Promise<{ success: boolean; message?: string; printerUsed?: string }> => {
    if (process.platform !== 'win32') {
      return { success: false, message: 'Cash drawer kick is only supported on Windows.' }
    }
    try {
      const systemPrinters = await printService.getPrinters(win)
      if (!systemPrinters || systemPrinters.length === 0) {
        return { success: false, message: 'No printers installed in Windows.' }
      }
      const { deviceName, isVirtual } = resolveTargetPrinter(systemPrinters)
      if (!deviceName) {
        return { success: false, message: 'No Windows default printer found.' }
      }
      if (isVirtual) {
        console.log(`[PrintService] Skipping cash drawer kick on virtual printer "${deviceName}".`)
        return { success: false, message: `Default printer "${deviceName}" is a virtual printer.`, printerUsed: deviceName }
      }

      const safePrinterName = deviceName.replace(/'/g, "''")
      // Standard ESC/POS DK pulse for both Pin 2 (0x00) and Pin 5 (0x01): ESC p m t1 t2
      const psScript = `
$ErrorActionPreference = 'Stop'
$code = @'
using System;
using System.Runtime.InteropServices;
public class NexztRawDrawer {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DOCINFO {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.Drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.Drv", EntryPoint = "ClosePrinter", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, Int32 level, [In] ref DOCINFO di);
  [DllImport("winspool.Drv", EntryPoint = "EndDocPrinter", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "StartPagePrinter", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "EndPagePrinter", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "WritePrinter", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, Int32 dwCount, out Int32 dwWritten);

  public static bool Kick(string printerName) {
    IntPtr hPrinter;
    if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) return false;
    try {
      DOCINFO di = new DOCINFO();
      di.pDocName = "Nexzt Cash Drawer";
      di.pDataType = "RAW";
      if (!StartDocPrinter(hPrinter, 1, ref di)) return false;
      try {
        if (!StartPagePrinter(hPrinter)) return false;
        byte[] bytes = new byte[] { 0x1B, 0x70, 0x00, 0x19, 0xFA, 0x1B, 0x70, 0x01, 0x19, 0xFA };
        IntPtr unmanaged = Marshal.AllocCoTaskMem(bytes.Length);
        try {
          Marshal.Copy(bytes, 0, unmanaged, bytes.Length);
          int written = 0;
          bool ok = WritePrinter(hPrinter, unmanaged, bytes.Length, out written);
          EndPagePrinter(hPrinter);
          return ok && written == bytes.Length;
        } finally {
          Marshal.FreeCoTaskMem(unmanaged);
        }
      } finally {
        EndDocPrinter(hPrinter);
      }
    } finally {
      ClosePrinter(hPrinter);
    }
  }
}
'@
if (-not ('NexztRawDrawer' -as [type])) { Add-Type -TypeDefinition $code }
$ok = [NexztRawDrawer]::Kick('${safePrinterName}')
if (-not $ok) { exit 1 }
`

      return await new Promise((resolve) => {
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
          { windowsHide: true, timeout: 6000 },
          (err) => {
            if (err) {
              console.warn(`[PrintService] Cash drawer kick failed on "${deviceName}":`, err.message)
              resolve({ success: false, message: `Could not open cash drawer via "${deviceName}"`, printerUsed: deviceName })
            } else {
              console.log(`[PrintService] Cash drawer kick pulse sent via "${deviceName}"`)
              resolve({ success: true, printerUsed: deviceName })
            }
          }
        )
      })
    } catch (err: any) {
      console.warn('[PrintService] Cash drawer error:', err?.message || err)
      return { success: false, message: err?.message || 'Cash drawer error' }
    }
  },

  getPrinters: async (win?: BrowserWindow): Promise<any[]> => {
    try {
      if (win && !win.isDestroyed()) {
        return await win.webContents.getPrintersAsync()
      }
      const tempWin = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: false, contextIsolation: true } })
      const printers = await tempWin.webContents.getPrintersAsync()
      tempWin.close()
      return printers
    } catch (e) {
      console.error('[PrintService] Failed to retrieve system printers:', e)
      return []
    }
  },

  printReceipt: async (
    data: ReceiptPrintData,
    preferredPrinter?: string,
    options?: { interactive?: boolean }
  ): Promise<{ success: boolean; message?: string; printerUsed?: string }> => {
    try {
      console.log(`[PrintService] Initiating thermal print for order #${data.orderNo}...`)

      // Layout mirrors the on-screen "Printed Receipt Preview" (ReceiptModal) exactly
      const itemsHtml = (data.items || []).map((item) => {
        const qtyNum = item.numericQuantity ?? (parseFloat(String(item.quantity)) || 0)
        const d = getLineDiscountInfo(qtyNum, item.unitPrice, item.subtotal, item.discount)
        if (!d.hasDiscount) {
          return `
          <div class="item-block">
            <div class="item-title">${escHtml(formatBillName(item.name))}</div>
            <div class="row item-sub">
              <span>${escHtml(item.quantity)} &times; ${fmtRs(item.unitPrice)}</span>
              <span class="item-subtotal">${fmtRs(item.subtotal)}</span>
            </div>
          </div>`
        }
        // Discounted line: original price struck through, discounted price next to it
        return `
          <div class="item-block">
            <div class="item-title">${escHtml(formatBillName(item.name))}</div>
            <div class="row item-sub">
              <span>${escHtml(item.quantity)} &times; <span class="strike">${fmtRs(item.unitPrice)}</span> <b>${fmtRs(d.discountedUnitPrice)}</b></span>
              <span class="item-subtotal"><span class="strike strike-total">${fmtRs(d.grossTotal)}</span> ${fmtRs(item.subtotal)}</span>
            </div>
            <div class="row item-disc">
              <span>Item discount</span>
              <span>-${fmtRs(d.discountAmount)}</span>
            </div>
          </div>`
      }).join('')

      const shopName = data.shopName || 'Rajawaththa Super'
      const billLogoDataUri = getBillHeaderLogoDataUri()
      const headerHtml = billLogoDataUri
        ? `
          <div class="text-center logo-wrap">
            <img class="logo" src="${billLogoDataUri}" alt="${escHtml(shopName)}" />
          </div>
        `
        : `
          <div class="text-center logo-wrap">
            <div class="title">${escHtml(shopName.toUpperCase())}</div>
            ${data.branchName ? `<div class="subtitle">${escHtml(data.branchName)}</div>` : ''}
            <div class="subtitle">${escHtml(data.address || 'Rajawaththa Super')}</div>
            <div class="subtitle">Tel: ${escHtml(data.phone || '071-1172201')}</div>
          </div>
        `

      const customerHtml = data.customerName
        ? `<div class="row customer"><span class="bold">Customer:</span><span>${escHtml(formatBillName(data.customerName))}${data.customerPhone ? ` (${escHtml(data.customerPhone)})` : ''}</span></div>`
        : ''

      const paymentHtml = data.isCredit
        ? `
          <div class="credit-box">
            <div class="row bold"><span>Payment:</span><span>CREDIT</span></div>
            ${Number(data.creditAmount) > 0 ? `<div class="row bold"><span>Amount on Credit:</span><span>${fmtRs(data.creditAmount)}</span></div>` : ''}
          </div>
        `
        : `
          <div class="row"><span>Payment Method:</span><span class="bold">${escHtml(data.paymentMethod || 'CASH')}</span></div>
          ${Number(data.cashGiven) > 0 ? `<div class="row"><span>Cash Tendered:</span><span>${fmtRs(data.cashGiven)}</span></div>` : ''}
          ${Number(data.changeGiven) > 0 ? `<div class="row bold"><span>Change Given:</span><span>${fmtRs(data.changeGiven)}</span></div>` : ''}
        `

      const html = `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>Receipt ${escHtml(data.orderNo)}</title>
          <style>
            @page { margin: 0; }
            * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            html { margin: 0; padding: 0; background: #fff; }
            body {
              margin: 0;
              padding: 4px 4mm 14px 4mm;
              width: 72mm;
              max-width: 72mm;
              font-family: 'Segoe UI', Arial, Helvetica, 'Noto Sans Sinhala', sans-serif;
              font-size: 11.5px;
              line-height: 1.55;
              color: #000;
              background: #fff;
            }
            .text-center { text-align: center; }
            .bold { font-weight: 800; }
            .logo-wrap { margin-bottom: 8px; }
            .logo { width: 100%; max-width: 100%; height: auto; display: block; margin: 0 auto; object-fit: contain; }
            .title { font-size: 17px; font-weight: 900; letter-spacing: 0.3px; margin-bottom: 2px; }
            .subtitle { font-size: 11px; margin-bottom: 1px; }
            .dash { border-top: 1.5px dashed #000; margin: 8px 0; }
            .row { display: flex; justify-content: space-between; align-items: flex-start; gap: 6px; }
            .row > span:last-child { text-align: right; }
            .meta strong { font-weight: 800; }
            .customer { font-weight: 800; margin-top: 2px; }
            .items-head { font-weight: 800; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 5px; }
            .item-block { margin-bottom: 5px; padding-bottom: 4px; border-bottom: 1px dotted #000; }
            .item-block:last-child { border-bottom: none; }
            .item-title { font-weight: 700; font-size: 12px; word-break: break-word; line-height: 1.35; }
            .item-sub { font-size: 11.5px; margin-top: 1px; }
            .item-subtotal { font-weight: 800; white-space: nowrap; }
            .strike { text-decoration: line-through; font-weight: 400; }
            .strike-total { font-size: 0.9em; }
            .item-disc { font-size: 0.92em; font-weight: 700; }
            .totals { font-size: 12px; line-height: 1.8; }
            .total-due { font-size: 15px; font-weight: 900; padding-top: 5px; margin-top: 3px; border-top: 1.5px solid #000; }
            .payment { font-size: 11.5px; line-height: 1.75; }
            .credit-box { border: 1px dashed #000; padding: 4px 6px; margin: 3px 0; }
            .footer { margin-top: 10px; padding-top: 8px; border-top: 1.5px dashed #000; text-align: center; font-size: 11px; }
            .footer p { margin: 0; }
            .footer-note { font-weight: 800; }
            .footer-sub { font-size: 10px; margin-top: 2px !important; }
            .branding { margin-top: 8px; padding-top: 6px; border-top: 1px solid #000; font-size: 11.5px; font-weight: 900; letter-spacing: 0.04em; text-transform: uppercase; }
          </style>
        </head>
        <body>
          ${headerHtml}

          <div class="dash"></div>

          <div class="meta">
            <div class="row"><span><strong>Order No:</strong></span><span>${escHtml(data.orderNo)}</span></div>
            <div class="row"><span><strong>Date &amp; Time:</strong></span><span>${escHtml(data.dateTime)}</span></div>
            <div class="row"><span><strong>Cashier:</strong></span><span>${escHtml(formatBillName(data.cashierName || 'Cashier 1'))}</span></div>
            ${customerHtml}
          </div>

          <div class="dash"></div>

          <div class="row items-head">
            <span>Product / Qty &times; Price</span>
            <span>Total</span>
          </div>
          ${itemsHtml}

          <div class="dash"></div>

          <div class="totals">
            <div class="row"><span>Subtotal:</span><span class="bold">${fmtRs(data.subtotal)}</span></div>
            ${(() => {
              if (!(Number(data.discountAmount) > 0)) return ''
              const split = splitBillDiscount(data.items || [], data.discountAmount)
              return (
                (split.itemDiscounts > 0 ? `<div class="row bold"><span>Item Discounts:</span><span>-${fmtRs(split.itemDiscounts)}</span></div>` : '') +
                (split.billDiscount > 0 ? `<div class="row bold"><span>Bill Discount:</span><span>-${fmtRs(split.billDiscount)}</span></div>` : '')
              )
            })()}
            ${Number(data.taxAmount) > 0 ? `<div class="row"><span>Tax:</span><span>${fmtRs(data.taxAmount)}</span></div>` : ''}
            <div class="row total-due"><span>TOTAL DUE:</span><span>${fmtRs(data.totalAmount)}</span></div>
          </div>

          <div class="dash"></div>

          <div class="payment">
            ${paymentHtml}
          </div>

          <div class="footer">
            <p class="footer-note">${escHtml(data.footerNote || 'Thank you for shopping at Rajawaththa Super!')}</p>
            <p class="footer-sub">Please come again soon</p>
            <div class="branding">Software By Nexzt.lk</div>
          </div>
        </body>
        </html>
      `

      return await executeHtmlPrint(html, preferredPrinter, `Receipt #${data.orderNo}`, options)
    } catch (err: any) {
      console.error('[PrintService] Error executing print:', err)
      return { success: false, message: err.message }
    }
  },

  testPrint: async (targetPrinter?: string): Promise<{ success: boolean; message?: string; printerUsed?: string }> => {
    return printService.printReceipt({
      shopName: 'Rajawaththa Super',
      branchName: 'Rajawaththa Super — Test Print',
      orderNo: 'B1-TEST-' + Math.floor(1000 + Math.random() * 9000),
      dateTime: new Date().toLocaleString(),
      items: [
        { name: 'Keeri Samba Rice 5kg', quantity: 1, unitPrice: 1300, subtotal: 1300 },
        { name: 'Anchor Milk Powder 400g', quantity: 2, unitPrice: 1050, subtotal: 2100 },
        { name: 'Coconut Oil 1L', quantity: 1, unitPrice: 780, subtotal: 780 }
      ],
      subtotal: 4180,
      discountAmount: 0,
      taxAmount: 0,
      totalAmount: 4980,
      paymentMethod: 'CASH',
      cashGiven: 5000,
      changeGiven: 20,
      footerNote: 'TEST PRINT SUCCESSFUL — PRINTER CONNECTED! ✅'
    }, targetPrinter)
  },

  printExpenseVoucher: async (
    data: ExpenseVoucherPrintData,
    preferredPrinter?: string
  ): Promise<{ success: boolean; message?: string; printerUsed?: string }> => {
    try {
      console.log(`[PrintService] Printing petty cash voucher #${data.voucherNo}...`)

      const html = `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>Expense Voucher ${data.voucherNo}</title>
          <style>
            @page {
              margin: 0;
            }
            * {
              box-sizing: border-box;
            }
            html {
              margin: 0;
              padding: 0;
            }
            body {
              margin: 0 auto;
              padding: 6px 4mm 16px 4mm;
              font-family: 'Courier New', Courier, 'Noto Sans Sinhala', monospace, sans-serif;
              font-size: 12.5px;
              line-height: 1.35;
              color: #000;
              background: #fff;
              width: 72mm;
              max-width: 100%;
            }
            .text-center { text-align: center; }
            .text-right { text-align: right; }
            .bold { font-weight: bold; }
            .title {
              font-size: 16px;
              font-weight: 900;
              letter-spacing: 0.5px;
              margin-bottom: 2px;
            }
            .badge-voucher {
              display: inline-block;
              border: 1.5px solid #000;
              padding: 2px 8px;
              font-size: 12px;
              font-weight: 900;
              letter-spacing: 1px;
              margin: 5px 0;
            }
            .divider {
              border-bottom: 1px dashed #000;
              margin: 6px 0;
            }
            .double-divider {
              border-bottom: 2px solid #000;
              margin: 6px 0;
            }
            .row {
              display: flex;
              justify-content: space-between;
              align-items: flex-start;
              margin-bottom: 4px;
            }
            .amount-box {
              border: 1.5px solid #000;
              padding: 6px 8px;
              margin: 8px 0;
              text-align: center;
            }
            .amount-title {
              font-size: 11px;
              font-weight: bold;
              text-transform: uppercase;
            }
            .amount-val {
              font-size: 18px;
              font-weight: 900;
              margin-top: 2px;
            }
            .sign-area {
              margin-top: 20px;
              padding-top: 4px;
            }
            .sign-line {
              border-bottom: 1px solid #000;
              height: 22px;
              margin-bottom: 3px;
            }
            .footer {
              text-align: center;
              font-size: 11px;
              margin-top: 12px;
              color: #333;
            }
          </style>
        </head>
        <body>
          <div class="text-center">
            <div class="title">${data.shopName || 'Rajawaththa Super'}</div>
            ${data.branchName ? `<div style="font-size: 11px;">${data.branchName}</div>` : ''}
            ${data.address ? `<div style="font-size: 10px; color: #222;">${data.address}</div>` : ''}
            ${data.phone ? `<div style="font-size: 10px; color: #222;">Tel: ${data.phone}</div>` : ''}
            <div><span class="badge-voucher">PETTY CASH VOUCHER</span></div>
          </div>

          <div class="divider"></div>

          <div class="row">
            <span>Voucher No:</span>
            <span class="bold">#${data.voucherNo}</span>
          </div>
          <div class="row">
            <span>Date & Time:</span>
            <span>${data.dateTime}</span>
          </div>
          <div class="row">
            <span>Category:</span>
            <span class="bold">${data.category}</span>
          </div>
          <div class="row">
            <span>Paid By / Staff:</span>
            <span>${data.addedBy || 'Counter Cashier'}</span>
          </div>

          <div class="divider"></div>

          <div style="font-size: 11px; font-weight: bold; margin-bottom: 2px;">EXPENSE PURPOSE / DESCRIPTION:</div>
          <div style="font-size: 13px; font-weight: 600; padding: 4px 0; word-break: break-word;">
            ${data.description}
          </div>

          <div class="amount-box">
            <div class="amount-title">PAID AMOUNT (LKR)</div>
            <div class="amount-val">Rs. ${Number(data.amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
            <div style="font-size: 10px; color: #333; margin-top: 2px;">Paid From: Counter Cash Drawer</div>
          </div>

          <div class="sign-area">
            <div class="row" style="align-items: flex-end;">
              <div style="width: 46%;">
                <div class="sign-line"></div>
                <div style="font-size: 10px; text-align: center;">Cashier Signature</div>
              </div>
              <div style="width: 46%;">
                <div class="sign-line"></div>
                <div style="font-size: 10px; text-align: center;">Recipient / Approved</div>
              </div>
            </div>
          </div>

          <div class="footer">
            <div>${data.footerNote || 'Wasana Cake Katugastota · POS Cash Drawer Outflow'}</div>
            <div style="font-size: 9px; color: #666; margin-top: 3px;">Printed: ${new Date().toLocaleTimeString()}</div>
          </div>
        </body>
        </html>
      `

      return await executeHtmlPrint(html, preferredPrinter, `Expense #${data.voucherNo}`)
    } catch (err: any) {
      console.error('[PrintService] Error printing expense voucher:', err)
      return { success: false, message: err.message }
    }
  },

  printCakeOrderReceipt: async (data: CakeOrderPrintData, preferredPrinter?: string): Promise<{ success: boolean; message?: string; printerUsed?: string }> => {
    try {
      console.log(`[PrintService] Initiating thermal print for Cake Order #${data.orderNo}...`)

      const isCompleted = data.status === 'completed' || data.isBalanceReceipt || (Number(data.balanceAmount) <= 0)
      const badgeTitle = isCompleted ? 'CAKE ORDER - FINAL RECEIPT' : 'CAKE ORDER - ADVANCE VOUCHER'

      const html = `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>Cake Order ${data.orderNo}</title>
          <style>
            @page {
              margin: 0;
            }
            * {
              box-sizing: border-box;
            }
            html {
              margin: 0;
              padding: 0;
            }
            body {
              margin: 0 auto;
              padding: 4px 4mm 14px 4mm;
              font-family: 'Courier New', Courier, 'Noto Sans Sinhala', monospace, sans-serif;
              font-size: 12.5px;
              line-height: 1.35;
              color: #000;
              background: #fff;
              width: 72mm;
              max-width: 100%;
            }
            .text-center { text-align: center; }
            .text-right { text-align: right; }
            .bold { font-weight: bold; }
            .title {
              font-size: 16px;
              font-weight: 900;
              letter-spacing: 0.5px;
              margin-bottom: 2px;
            }
            .badge-order {
              display: inline-block;
              border: 1.5px solid #000;
              padding: 3px 8px;
              font-size: 11px;
              font-weight: 900;
              letter-spacing: 0.5px;
              margin: 5px 0;
            }
            .divider {
              border-bottom: 1px dashed #000;
              margin: 6px 0;
            }
            .double-divider {
              border-bottom: 2px solid #000;
              margin: 6px 0;
            }
            .row {
              display: flex;
              justify-content: space-between;
              align-items: flex-start;
              margin-bottom: 3px;
            }
            .highlight-box {
              border: 2px solid #000;
              padding: 6px 8px;
              margin: 6px 0;
              text-align: center;
              background-color: #f7f7f7;
            }
            .highlight-label {
              font-size: 11px;
              font-weight: 900;
              text-transform: uppercase;
              letter-spacing: 0.5px;
            }
            .highlight-val {
              font-size: 16px;
              font-weight: 900;
              margin-top: 2px;
            }
            .wording-box {
              border: 1px dashed #444;
              padding: 5px 8px;
              margin: 5px 0;
              font-style: italic;
              font-size: 13px;
              font-weight: bold;
              text-align: center;
            }
            .balance-box {
              border: 2px solid #000;
              padding: 6px 8px;
              margin: 8px 0;
              text-align: center;
            }
            .balance-title {
              font-size: 11px;
              font-weight: bold;
              text-transform: uppercase;
            }
            .balance-val {
              font-size: 18px;
              font-weight: 900;
              margin-top: 2px;
            }
            .sign-area {
              margin-top: 20px;
              padding-top: 4px;
            }
            .sign-line {
              border-bottom: 1px solid #000;
              height: 22px;
              margin-bottom: 3px;
            }
            .footer {
              text-align: center;
              font-size: 11px;
              margin-top: 10px;
              color: #333;
            }
          </style>
        </head>
        <body>
          <div class="text-center">
            <div class="title">${data.shopName || 'Rajawaththa Super'}</div>
            ${data.branchName ? `<div style="font-size: 11px;">${data.branchName}</div>` : ''}
            ${data.address ? `<div style="font-size: 10px; color: #222;">${data.address}</div>` : ''}
            ${data.phone ? `<div style="font-size: 10px; color: #222;">Tel: ${data.phone}</div>` : ''}
            <div><span class="badge-order">${badgeTitle}</span></div>
          </div>

          <div class="divider"></div>

          <div class="row">
            <span>Order No:</span>
            <span class="bold">#${data.orderNo}</span>
          </div>
          <div class="row">
            <span>Date Booked:</span>
            <span>${data.dateTime}</span>
          </div>
          <div class="row">
            <span>Customer Name:</span>
            <span class="bold">${data.customerName}</span>
          </div>
          <div class="row">
            <span>Phone:</span>
            <span class="bold" style="font-size: 14px;">${data.customerPhone}</span>
          </div>
          <div class="row">
            <span>Taken By:</span>
            <span>${data.takenBy || 'Cashier'}</span>
          </div>

          <!-- Highlight Pickup Date & Time -->
          <div class="highlight-box">
            <div class="highlight-label">PICKUP / DELIVERY TIME</div>
            <div class="highlight-val">${data.pickupDate} ${data.pickupTime ? `at ${data.pickupTime}` : ''}</div>
          </div>

          <div class="divider"></div>

          <div style="font-size: 12px; font-weight: bold; margin-bottom: 3px; text-transform: uppercase;">Cake Details:</div>
          <div class="row">
            <span>Item / Cake:</span>
            <span class="bold">${data.cakeName}</span>
          </div>
          ${data.flavor ? `
          <div class="row">
            <span>Flavor:</span>
            <span class="bold">${data.flavor}</span>
          </div>` : ''}
          <div class="row">
            <span>Weight & Shape:</span>
            <span class="bold">${data.weightKg} kg (${data.shape || 'Round'}, ${data.tierCount || 1} Tier)</span>
          </div>

          ${data.wording ? `
          <div style="margin-top: 5px;">
            <span style="font-size: 11px; font-weight: bold;">Wording on Cake:</span>
            <div class="wording-box">"${data.wording}"</div>
          </div>` : ''}

          ${data.specialInstructions ? `
          <div style="margin-top: 4px; font-size: 11px;">
            <span class="bold">Kitchen Notes:</span>
            <div style="padding: 2px 0;">${data.specialInstructions}</div>
          </div>` : ''}

          <div class="double-divider"></div>

          <!-- Financial Breakdown -->
          <div class="row">
            <span>Total Cake Price:</span>
            <span class="bold">Rs. ${Number(data.totalAmount || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
          <div class="row">
            <span>Advance Paid (${data.advancePaymentMethod || 'CASH'}):</span>
            <span class="bold">Rs. ${Number(data.advanceAmount || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
          ${data.balancePaymentMethod ? `
          <div class="row">
            <span>Balance Paid (${data.balancePaymentMethod}):</span>
            <span class="bold">Rs. ${Number(data.totalAmount - data.advanceAmount).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>` : ''}

          <div class="balance-box">
            <div class="balance-title">${Number(data.balanceAmount) <= 0 ? 'STATUS: FULLY PAID' : 'REMAINING BALANCE DUE'}</div>
            <div class="balance-val">Rs. ${Number(data.balanceAmount || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
          </div>

          <div class="sign-area">
            <div class="row" style="margin-top: 8px;">
              <div style="width: 45%; text-align: center;">
                <div class="sign-line"></div>
                <span style="font-size: 10px;">Customer Sign</span>
              </div>
              <div style="width: 45%; text-align: center;">
                <div class="sign-line"></div>
                <span style="font-size: 10px;">Cashier Sign</span>
              </div>
            </div>
          </div>

          <div class="footer">
            <div style="font-size: 10px; font-weight: bold; margin-bottom: 2px;">
              * Please bring this receipt when picking up your cake.
            </div>
            <div>${data.footerNote || 'Thank you for choosing Wasana Cake!'}</div>
          </div>
        </body>
        </html>
      `

      return await executeHtmlPrint(html, preferredPrinter, `Order #${data.orderNo}`)
    } catch (err: any) {
      console.error('[PrintService] Error printing cake order receipt:', err)
      return { success: false, message: err.message }
    }
  }
}

