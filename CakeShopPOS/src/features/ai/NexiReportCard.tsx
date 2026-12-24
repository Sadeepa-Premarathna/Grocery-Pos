import React, { useState } from 'react'
import { Loader2, CheckCircle2, AlertCircle, FileText, FileSpreadsheet, FolderOpen, ExternalLink, BarChart3 } from 'lucide-react'
import type { AIReportCard } from '../../../electron/preload'

// ---------------------------------------------------------------------------
// Report card (PDF / Excel download)
// ---------------------------------------------------------------------------

export const ReportCard: React.FC<{ report: AIReportCard }> = ({ report }) => {
  const [busy, setBusy] = useState<'pdf' | 'xlsx' | null>(null)
  const [saved, setSaved] = useState<{ path: string; format: 'pdf' | 'xlsx' } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const download = async (format: 'pdf' | 'xlsx') => {
    if (!window.electronAPI?.aiExportReport || busy) return
    setBusy(format)
    setError(null)
    try {
      const res = await window.electronAPI.aiExportReport({ reportId: report.id, format })
      if (res.ok && res.path) setSaved({ path: res.path, format })
      else if (!res.cancelled) setError(res.message || 'Could not save the file.')
    } catch (err: any) {
      setError(err?.message || 'Could not save the file.')
    } finally {
      setBusy(null)
    }
  }

  const open = async (reveal: boolean) => {
    if (!saved) return
    const res = await window.electronAPI?.aiOpenFile?.({ path: saved.path, reveal })
    if (res && !res.ok) setError(res.message || 'Could not open the file.')
  }

  const totalRows = report.tables.reduce((t, x) => t + x.rows, 0)

  return (
    <div className="nexi-report">
      <div className="nexi-report-head">
        <div className="nexi-report-icon"><BarChart3 size={16} /></div>
        <div style={{ minWidth: 0 }}>
          <div className="nexi-report-title">{report.title}</div>
          <div className="nexi-report-period">{report.period}</div>
        </div>
      </div>

      {report.summary.length > 0 && (
        <div className="nexi-report-kpis">
          {report.summary.map((s) => (
            <div key={s.label} className="nexi-report-kpi"><span>{s.label}</span><strong>{s.value}</strong></div>
          ))}
        </div>
      )}

      {report.preview && report.preview.rows.length > 0 && (
        <div className="nexi-action-table-wrap nexi-report-preview">
          <table className="nexi-action-table">
            <thead><tr>{report.preview.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>
              {report.preview.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}
            </tbody>
          </table>
          {report.preview.totalRows > report.preview.rows.length && (
            <div className="nexi-report-more">+ තව rows {report.preview.totalRows - report.preview.rows.length}ක් file එකේ තියෙනවා</div>
          )}
        </div>
      )}

      <div className="nexi-report-meta">
        {report.tables.length} table{report.tables.length === 1 ? '' : 's'} · rows {totalRows}
      </div>

      {saved && (
        <div className="nexi-action-result nexi-result-applied">
          <CheckCircle2 size={13} />
          <span style={{ flex: 1, minWidth: 0, wordBreak: 'break-all' }}>Saved: {saved.path}</span>
        </div>
      )}
      {error && <div className="nexi-action-result nexi-result-failed"><AlertCircle size={13} /> <span>{error}</span></div>}

      <div className="nexi-action-buttons">
        <button type="button" className="nexi-btn-pdf" disabled={!!busy} onClick={() => download('pdf')}>
          {busy === 'pdf' ? <Loader2 size={14} className="nexi-spin" /> : <FileText size={14} />} PDF
        </button>
        <button type="button" className="nexi-btn-xlsx" disabled={!!busy} onClick={() => download('xlsx')}>
          {busy === 'xlsx' ? <Loader2 size={14} className="nexi-spin" /> : <FileSpreadsheet size={14} />} Excel
        </button>
      </div>
      {saved && (
        <div className="nexi-report-open">
          <button type="button" onClick={() => open(false)}><ExternalLink size={12} /> Open</button>
          <button type="button" onClick={() => open(true)}><FolderOpen size={12} /> Show in folder</button>
        </div>
      )}
    </div>
  )
}

