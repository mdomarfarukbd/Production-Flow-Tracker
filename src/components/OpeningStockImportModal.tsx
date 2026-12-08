import React, { useState, useRef, useEffect, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { DeliveryRecord, UploadTransactionType } from '../types';
import { exportOpeningStockTemplate } from '../services/exportService';
import {
  detectPurchasedStockSheet,
  extractSheetRowsSmart,
  ParsedOpeningStockRow,
  parseBulkStockWorkbook,
  summarizeParsedUploadRows,
} from '../services/openingStockParser';
import { BulkUploadStockRequest, BulkUploadStockResponse } from '../services/storage';
import { formatWeightDisplay } from '../services/formatters';
import {
  X,
  Upload,
  FileSpreadsheet,
  Download,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Loader2,
  Link2,
  Layers,
} from 'lucide-react';

interface OpeningStockImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: string;
  deliveries?: DeliveryRecord[];
  onImportRows: (rows: unknown[]) => Promise<{
    success: boolean;
    addedCount?: number;
    mergedCount?: number;
    rejectedCount?: number;
    rejected?: { rowIndex: number; batch: string; reason: string }[];
    error?: string;
  }>;
  onBulkUpload?: (payload: BulkUploadStockRequest) => Promise<BulkUploadStockResponse>;
}

type PreviewFilter = 'all' | 'errors' | 'valid';

function pickRawPreviewValue(raw: Record<string, unknown>, aliases: string[]): string {
  const aliasSet = new Set(aliases);
  for (const [k, v] of Object.entries(raw || {})) {
    const nk = String(k || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    if (aliasSet.has(nk) && v !== undefined && v !== null && String(v).trim() !== '') {
      return String(v).trim();
    }
  }
  return '';
}

export const OpeningStockImportModal: React.FC<OpeningStockImportModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  deliveries = [],
  onImportRows,
  onBulkUpload,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadType, setUploadType] = useState<UploadTransactionType>('bulk-stock');
  const [autoDetectedPurchased, setAutoDetectedPurchased] = useState<boolean>(false);
  const [autoLinkMatched, setAutoLinkMatched] = useState<boolean>(true);
  const [syncDatesFromMatched, setSyncDatesFromMatched] = useState<boolean>(true);

  const [fileName, setFileName] = useState<string>('');
  const [fileBuffer, setFileBuffer] = useState<ArrayBuffer | null>(null);
  const [parsedRows, setParsedRows] = useState<ParsedOpeningStockRow[]>([]);
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('all');
  const [showAllPreviewRows, setShowAllPreviewRows] = useState<boolean>(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [serverResult, setServerResult] = useState<{
    addedCount: number;
    mergedCount: number;
    rejectedCount: number;
    rejected: { rowIndex: number; batch: string; reason: string }[];
    autoLinkedCount: number;
    autoLinkedKg: number;
    createdDeliveriesCount: number;
    updatedDeliveriesCount: number;
    matchedBatches: string[];
    transactionLogged: boolean;
  } | null>(null);

  // Re-parse workbook whenever mode/options change so preview stays accurate
  useEffect(() => {
    if (!fileBuffer) return;
    try {
      const rows = parseBulkStockWorkbook(fileBuffer, {
        receivedByFallback: currentUser,
        uploadType,
        deliveries,
        syncDatesFromMatchedDeliveries: syncDatesFromMatched,
      });
      if (rows.length === 0) {
        setParsedRows([]);
        setParseError('No data rows found in the uploaded file.');
      } else {
        setParseError(null);
        setParsedRows(rows);
      }
    } catch (err: any) {
      setParsedRows([]);
      setParseError(err?.message || 'Failed to read Excel/CSV file.');
    }
  }, [fileBuffer, uploadType, syncDatesFromMatched, currentUser, deliveries]);

  const summary = useMemo(() => summarizeParsedUploadRows(parsedRows), [parsedRows]);
  const validReceiveRows = useMemo(
    () => parsedRows.filter(r => r.valid && r.rowKind !== 'delivery-issue' && r.normalized),
    [parsedRows]
  );
  const validDeliveryIssues = useMemo(
    () => parsedRows.filter(r => r.valid && r.rowKind === 'delivery-issue' && r.deliveryIssue),
    [parsedRows]
  );
  const totalValidCount = validReceiveRows.length + validDeliveryIssues.length;

  // Always move invalid rows to the top so errors are immediately visible and never hidden past row 100
  const prioritizedRows = useMemo(() => {
    const filtered =
      previewFilter === 'errors'
        ? parsedRows.filter(r => !r.valid)
        : previewFilter === 'valid'
          ? parsedRows.filter(r => r.valid)
          : parsedRows;

    const invalidList: ParsedOpeningStockRow[] = [];
    const validList: ParsedOpeningStockRow[] = [];
    for (const r of filtered) {
      if (!r.valid) invalidList.push(r);
      else validList.push(r);
    }
    return [...invalidList, ...validList];
  }, [parsedRows, previewFilter]);

  const visiblePreviewRows = useMemo(() => {
    if (showAllPreviewRows || previewFilter === 'errors') {
      return prioritizedRows;
    }
    // Guarantee every single invalid row is always visible, plus up to 150 valid rows
    const invalidCount = prioritizedRows.filter(r => !r.valid).length;
    const cap = Math.max(150, invalidCount + 100);
    return prioritizedRows.slice(0, cap);
  }, [prioritizedRows, showAllPreviewRows, previewFilter]);

  if (!isOpen) return null;

  const handleFileSelected = async (file: File) => {
    setParseError(null);
    setServerResult(null);
    setPreviewFilter('all');
    setShowAllPreviewRows(false);
    setAutoDetectedPurchased(false);
    setFileName(file.name);
    try {
      const buffer = await file.arrayBuffer();
      try {
        const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
        const firstSheetName = wb.SheetNames[0];
        if (firstSheetName) {
          const smartRows = extractSheetRowsSmart(wb.Sheets[firstSheetName]);
          if (detectPurchasedStockSheet(smartRows)) {
            setUploadType('purchased-stock');
            setAutoDetectedPurchased(true);
          }
        }
      } catch {
        // Fallback to standard parsing error reporting in useEffect
      }
      setFileBuffer(buffer);
    } catch (err: any) {
      setFileBuffer(null);
      setParsedRows([]);
      setParseError(err?.message || 'Failed to read Excel/CSV file.');
    }
  };

  const handleExecuteImport = async () => {
    if (totalValidCount === 0) return;
    setIsImporting(true);
    setParseError(null);

    const payloadRows = validReceiveRows.map(r => r.normalized);
    const deliveryIssues = validDeliveryIssues.map(r => r.deliveryIssue);
    let res: BulkUploadStockResponse;

    if (onBulkUpload) {
      res = await onBulkUpload({
        rows: payloadRows,
        deliveryIssues,
        fileName: fileName || undefined,
        uploadType,
        sourceRowCount: summary.sourceRowCount,
        autoLinkMatchedDeliveries: autoLinkMatched,
        syncDeliveryDatesFromMatched: syncDatesFromMatched,
      });
    } else {
      res = await onImportRows(payloadRows);
    }

    setIsImporting(false);

    if (!res.success) {
      setParseError(res.error || 'Upload failed on server.');
      return;
    }

    setServerResult({
      addedCount: res.addedCount ?? 0,
      mergedCount: res.mergedCount ?? 0,
      rejectedCount: res.rejectedCount ?? 0,
      rejected: res.rejected ?? [],
      autoLinkedCount: res.autoLinkedCount ?? 0,
      autoLinkedKg: res.autoLinkedKg ?? 0,
      createdDeliveriesCount: res.createdDeliveriesCount ?? 0,
      updatedDeliveriesCount: res.updatedDeliveriesCount ?? 0,
      matchedBatches: res.matchedBatches ?? [],
      transactionLogged: Boolean(res.transaction),
    });
  };

  const handleReset = () => {
    setFileName('');
    setFileBuffer(null);
    setParsedRows([]);
    setAutoDetectedPurchased(false);
    setPreviewFilter('all');
    setShowAllPreviewRows(false);
    setParseError(null);
    setServerResult(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-5xl overflow-hidden my-4 flex flex-col max-h-[92vh] animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="bg-[#04342c] text-white px-5 py-3.5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-300">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-black uppercase tracking-wide">
                Bulk Stock Upload (Excel / CSV)
              </h2>
              <p className="text-[11px] text-emerald-200">
                Upload stock batches, expand multi-line cells, auto-link Knitting POs &amp; dates with Delivered batches
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="text-white/75 hover:text-white p-1.5 rounded-md hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
          {/* Upload Mode & Matching Options */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div className="flex flex-wrap items-center gap-1.5 bg-white p-1 rounded-md border border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setUploadType('bulk-stock');
                  setAutoDetectedPurchased(false);
                }}
                className={`px-3 py-1.5 rounded text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  uploadType === 'bulk-stock'
                    ? 'bg-[#04342c] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Bulk Stock Receive
              </button>
              <button
                type="button"
                onClick={() => {
                  setUploadType('opening-stock');
                  setAutoDetectedPurchased(false);
                }}
                className={`px-3 py-1.5 rounded text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  uploadType === 'opening-stock'
                    ? 'bg-[#04342c] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Opening Stock (Carry-Forward)
              </button>
              <button
                type="button"
                onClick={() => setUploadType('purchased-stock')}
                className={`px-3 py-1.5 rounded text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  uploadType === 'purchased-stock'
                    ? 'bg-amber-700 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Purchased Stock (Merge)
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
              <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoLinkMatched}
                  onChange={e => setAutoLinkMatched(e.target.checked)}
                  className="rounded border-slate-300 text-[#04342c] focus:ring-[#04342c]"
                />
                <span>Sync &amp; auto-link Delivered batches</span>
              </label>
              <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={syncDatesFromMatched}
                  onChange={e => setSyncDatesFromMatched(e.target.checked)}
                  className="rounded border-slate-300 text-[#04342c] focus:ring-[#04342c]"
                />
                <span>Take Delivery Date from matched Delivered records</span>
              </label>
            </div>
          </div>

          {autoDetectedPurchased && (
            <div className="px-3.5 py-2 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-center justify-between gap-2">
              <span>
                Purchased Stock format detected (<span className="font-mono font-bold">MoT · Lot &rarr; Knitting PO · Blank Yarn Lot · F/SF/A Batches</span>). Receives &amp; Batching/Lab deliveries will be merged into the main DB automatically.
              </span>
            </div>
          )}

          {/* Step 1: Template & Upload */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 space-y-2">
              <div className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                1. Download Excel Template
              </div>
              {uploadType === 'purchased-stock' ? (
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Purchased Stock columns: <strong>Date</strong>, <strong>MoT</strong> (<em>Received-From-supplier</em>,{' '}
                  <em>Delivery-to-Batching</em>, <em>Delivery-to-Lab</em>), <strong>Dev</strong>,{' '}
                  <strong>Customer</strong>, <strong>Buyer</strong>, <strong>Sales Order</strong>,{' '}
                  <strong>Color</strong>, <strong>Batch</strong> (<em>F / SF / A</em>),{' '}
                  <strong>Lot</strong> (mapped to <strong>Knitting PO</strong>; Yarn Lot stays blank),{' '}
                  <strong>Rcvd. Roll/KG Qty</strong>, <strong>Del. Roll/KG Qty</strong>.
                </p>
              ) : (
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Template columns: <strong>Grade</strong>, <strong>Deve</strong>, <strong>Customer</strong>,{' '}
                  <strong>Batch</strong>, <strong>Delivery Date</strong>, <strong>Knitting PO</strong>,{' '}
                  <strong>Yarn Lot</strong>, <strong>Roll</strong>, <strong>KG</strong> (or combined{' '}
                  <strong>Roll KG</strong>), <strong>Receive date</strong>. Leave <strong>Batch</strong> and{' '}
                  <strong>Delivery Date</strong> blank for fabric currently <strong>In Stock</strong>, or enter multiple lines inside one cell.
                </p>
              )}
              <button
                type="button"
                onClick={() => exportOpeningStockTemplate(uploadType)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white border border-slate-300 hover:bg-slate-100 text-[#04342c] text-xs font-bold shadow-2xs cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  Download{' '}
                  {uploadType === 'bulk-stock'
                    ? 'Bulk Stock'
                    : uploadType === 'purchased-stock'
                      ? 'Purchased Stock Merge'
                      : 'Opening Stock'}{' '}
                  .xlsx Template
                </span>
              </button>
            </div>

            <div className="p-3.5 rounded-lg border-2 border-dashed border-emerald-300 bg-emerald-50/40 flex flex-col justify-between gap-2">
              <div className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                2. Upload Spreadsheet (.xlsx, .xls, .csv)
              </div>
              <p className="text-[11px] text-slate-600">
                Batches with a Delivery Date automatically create or update Delivered records &amp; deduct from stock. Rows missing Batch &amp; Delivery Date stay In Stock.
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={e => {
                  const file = e.target.files?.[0];
                  if (file) handleFileSelected(file);
                }}
                className="hidden"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#04342c] hover:bg-[#032620] text-white text-xs font-bold shadow-xs cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-emerald-300" />
                  <span>{fileName ? 'Choose Different File' : 'Select Excel / CSV File'}</span>
                </button>
                {fileName && (
                  <span className="text-xs font-mono font-semibold text-slate-700 truncate max-w-[220px]">
                    {fileName}
                  </span>
                )}
              </div>
            </div>
          </div>

          {parseError && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{parseError}</span>
            </div>
          )}

          {/* Server Upload Transaction Result Summary */}
          {serverResult && (
            <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-300 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-emerald-900 font-bold text-xs">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>
                    {uploadType === 'bulk-stock'
                      ? 'Bulk Stock Upload Complete'
                      : uploadType === 'purchased-stock'
                        ? 'Purchased Stock Merge Complete'
                        : 'Opening Stock Import Complete'}
                  </span>
                </div>
                {serverResult.transactionLogged && (
                  <span className="text-[10.5px] font-bold px-2 py-0.5 rounded bg-white text-[#04342c] border border-emerald-300">
                    Recorded in Upload Transactions
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                <div className="bg-white rounded p-2.5 border border-emerald-200">
                  <div className="text-[10px] text-slate-500 uppercase font-bold">Added Lots</div>
                  <div className="text-base font-black text-emerald-700 font-mono tabular-nums">
                    {serverResult.addedCount}
                  </div>
                </div>
                <div className="bg-white rounded p-2.5 border border-blue-200">
                  <div className="text-[10px] text-slate-500 uppercase font-bold">Merged Lots</div>
                  <div className="text-base font-black text-blue-700 font-mono tabular-nums">
                    {serverResult.mergedCount}
                  </div>
                </div>
                <div className="bg-white rounded p-2.5 border border-teal-300">
                  <div className="text-[10px] text-slate-500 uppercase font-bold">Deliveries Synced</div>
                  <div className="text-base font-black text-[#04342c] font-mono tabular-nums">
                    +{serverResult.createdDeliveriesCount}{' '}
                    <span className="text-xs font-bold text-blue-700">
                      / ~{serverResult.updatedDeliveriesCount}
                    </span>
                  </div>
                </div>
                <div className="bg-white rounded p-2.5 border border-emerald-300">
                  <div className="text-[10px] text-slate-500 uppercase font-bold">Auto-Linked Lots</div>
                  <div className="text-base font-black text-[#04342c] font-mono tabular-nums">
                    {serverResult.autoLinkedCount}{' '}
                    <span className="text-[11px] font-semibold text-emerald-700">
                      ({formatWeightDisplay(serverResult.autoLinkedKg)})
                    </span>
                  </div>
                </div>
                <div className="bg-white rounded p-2.5 border border-rose-200">
                  <div className="text-[10px] text-slate-500 uppercase font-bold">Rejected</div>
                  <div className="text-base font-black text-rose-700 font-mono tabular-nums">
                    {serverResult.rejectedCount}
                  </div>
                </div>
              </div>

              {serverResult.matchedBatches.length > 0 && (
                <div className="text-[11px] text-emerald-900 bg-white/80 rounded border border-emerald-200 px-3 py-2 flex flex-wrap items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span className="font-bold">Matched / Synced Batches:</span>
                  {serverResult.matchedBatches.slice(0, 12).map(b => (
                    <span
                      key={b}
                      className="font-mono font-bold text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-200"
                    >
                      {b}
                    </span>
                  ))}
                  {serverResult.matchedBatches.length > 12 && (
                    <span className="text-slate-500">+{serverResult.matchedBatches.length - 12} more</span>
                  )}
                </div>
              )}

              {serverResult.rejected.length > 0 && (
                <div className="mt-1 bg-white rounded border border-rose-200 p-2 max-h-36 overflow-y-auto text-[11px] space-y-1">
                  {serverResult.rejected.map((rej, idx) => (
                    <div key={idx} className="text-rose-800">
                      <span className="font-mono font-bold">
                        Row #{rej.rowIndex} ({rej.batch}):
                      </span>{' '}
                      {rej.reason}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Client Preview */}
          {parsedRows.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                  <span className="px-2.5 py-1 rounded bg-slate-100 text-slate-800 font-bold border border-slate-200 inline-flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5 text-slate-600" />
                    <span>
                      {summary.sourceRowCount} Row{summary.sourceRowCount === 1 ? '' : 's'} &rarr;{' '}
                      {summary.expandedLotCount} Lot{summary.expandedLotCount === 1 ? '' : 's'}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setPreviewFilter(previewFilter === 'valid' ? 'all' : 'valid')}
                    className={`px-2.5 py-1 rounded font-bold border transition-colors cursor-pointer ${
                      previewFilter === 'valid'
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-emerald-100 text-emerald-900 border-emerald-200 hover:bg-emerald-200/70'
                    }`}
                  >
                    Receive Lots: {summary.receiveValidCount} ({summary.totalRolls} Rolls · {formatWeightDisplay(summary.totalKg)})
                  </button>
                  {summary.deliveryIssueCount > 0 && (
                    <span className="px-2.5 py-1 rounded bg-amber-100 text-amber-900 font-bold border border-amber-300 inline-flex items-center gap-1">
                      <Link2 className="w-3.5 h-3.5 text-amber-700" />
                      <span>
                        Del Issues: {summary.deliveryIssueCount} ({formatWeightDisplay(summary.deliveryIssueKg)})
                      </span>
                    </span>
                  )}
                  {summary.matchedDeliveredCount > 0 && (
                    <span className="px-2.5 py-1 rounded bg-teal-50 text-[#04342c] font-bold border border-teal-300 inline-flex items-center gap-1">
                      <Link2 className="w-3.5 h-3.5 text-emerald-700" />
                      <span>
                        Matched Delivered: {summary.matchedDeliveredCount} ({formatWeightDisplay(summary.matchedDeliveredKg)})
                      </span>
                    </span>
                  )}
                  {summary.invalidCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setPreviewFilter(previewFilter === 'errors' ? 'all' : 'errors')}
                      title="Click to filter only invalid rows"
                      className={`px-2.5 py-1 rounded font-bold border flex items-center gap-1 transition-colors cursor-pointer ${
                        previewFilter === 'errors'
                          ? 'bg-rose-600 text-white border-rose-700'
                          : 'bg-rose-100 text-rose-900 border-rose-300 hover:bg-rose-200'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>
                        Invalid: {summary.invalidCount} (skipped){previewFilter === 'errors' ? ' · Showing Only Errors' : ''}
                      </span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {summary.invalidCount > 0 && (
                    <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setPreviewFilter('all')}
                        className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                          previewFilter === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        All (Errors First)
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewFilter('errors')}
                        className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                          previewFilter === 'errors'
                            ? 'bg-rose-600 text-white shadow-2xs'
                            : 'text-rose-700 hover:bg-rose-50'
                        }`}
                      >
                        Errors ({summary.invalidCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewFilter('valid')}
                        className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                          previewFilter === 'valid'
                            ? 'bg-emerald-600 text-white shadow-2xs'
                            : 'text-emerald-800 hover:bg-emerald-50'
                        }`}
                      >
                        Valid ({summary.validCount})
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={handleReset}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    Clear Preview
                  </button>
                </div>
              </div>

              {summary.invalidCount > 0 && previewFilter !== 'valid' && (
                <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-[11px] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>
                      {summary.invalidCount} invalid row{summary.invalidCount === 1 ? '' : 's'} moved to the top so you can check and fix them in your Excel sheet (XL row # = spreadsheet row including header).
                    </span>
                  </div>
                </div>
              )}

              <div className="border border-slate-200 rounded-lg overflow-hidden max-h-80 overflow-y-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-100 text-slate-700 font-bold uppercase text-[10px] sticky top-0 z-10">
                    <tr>
                      <th className="py-2 px-2">Row</th>
                      <th className="py-2 px-2">Grade</th>
                      <th className="py-2 px-2">Deve</th>
                      <th className="py-2 px-2">Customer</th>
                      <th className="py-2 px-2">Batch</th>
                      <th className="py-2 px-2">Knitting PO</th>
                      <th className="py-2 px-2">Delivery Date</th>
                      <th className="py-2 px-2">Yarn Lot</th>
                      <th className="py-2 px-2 text-right">Rolls / KG</th>
                      <th className="py-2 px-2">Receive Date</th>
                      <th className="py-2 px-2">Delivery Match / Errors</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visiblePreviewRows.map(row => {
                      const rawGrade = pickRawPreviewValue(row.raw, ['grade', 'fabricgrade', 'receivegrade', 'quality']);
                      const rawDev = pickRawPreviewValue(row.raw, ['deve', 'development', 'devcode', 'dev', 'developmentcode', 'fabriccode']);
                      const rawCustomer = pickRawPreviewValue(row.raw, ['customer', 'customername', 'buyer', 'party', 'buyername']);
                      const rawBatch = pickRawPreviewValue(row.raw, ['batch', 'usedbatch', 'batchid', 'batchcode', 'batchno', 'batches']);
                      const rawPo = pickRawPreviewValue(row.raw, ['knittingpo', 'knittingpono', 'kpo', 'lot', 'lotno', 'supplierlot', 'po', 'pono', 'ponumber']);
                      const rawPlanDate = pickRawPreviewValue(row.raw, ['deliverydate', 'batchdeliverydate', 'deliveryplandate', 'plandate', 'committeddate', 'targetdate']);
                      const rawYarn = pickRawPreviewValue(row.raw, ['yarnlot', 'yarn', 'yarnlotno']);
                      const rawRolls = pickRawPreviewValue(row.raw, ['roll', 'rolls', 'rollqty', 'totalrolls', 'rcvdrollqty', 'delrollqty']);
                      const rawKg = pickRawPreviewValue(row.raw, ['kg', 'kgqty', 'qtykg', 'weight', 'weightkg', 'quantity', 'rcvdkgqty', 'delkgqty']);
                      const rawRollKg = pickRawPreviewValue(row.raw, ['rollkg', 'rollskg', 'rollsandkg', 'rollqtykgqty']);
                      const rawRecDate = pickRawPreviewValue(row.raw, ['receivedate', 'receiveddate', 'openingdate', 'date', 'stockdate']);

                      const isDeliveryIssue = row.rowKind === 'delivery-issue' && row.deliveryIssue;
                      const isPurchasedRow = Boolean(isDeliveryIssue || row.normalized?.isPurchasedStock);
                      const issue = row.deliveryIssue;

                      return (
                        <tr
                          key={row.rowIndex}
                          className={
                            !row.valid
                              ? 'bg-rose-50/90'
                              : isDeliveryIssue
                              ? 'bg-amber-50/40'
                              : row.matchedDelivery?.status === 'Delivered'
                              ? 'bg-emerald-50/40'
                              : 'bg-white'
                          }
                        >
                          <td className="py-1.5 px-2 font-mono text-slate-600 whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              <span className="font-bold">#{row.rowLabel}</span>
                              <span
                                className="text-[9px] text-slate-400"
                                title={`Spreadsheet row ${row.sourceRowIndex + 1}`}
                              >
                                XL{row.sourceRowIndex + 1}
                              </span>
                              {row.expandedFromMultiLine && (
                                <span
                                  className="text-[9px] font-bold px-1 rounded bg-slate-100 text-slate-600 border border-slate-200"
                                  title="Expanded from multi-line cell"
                                >
                                  SPLIT
                                </span>
                              )}
                              {isDeliveryIssue && (
                                <span
                                  className={`text-[9px] font-bold px-1 rounded border ${
                                    issue?.isLabDelivery
                                      ? 'bg-sky-100 text-sky-800 border-sky-200'
                                      : 'bg-amber-100 text-amber-900 border-amber-300'
                                  }`}
                                >
                                  {issue?.isLabDelivery ? 'DEL-LAB' : 'DEL-BATCH'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-1.5 px-2 font-bold">
                            {row.normalized?.grade || issue?.grade || rawGrade || <span className="text-rose-500">—</span>}
                          </td>
                          <td className="py-1.5 px-2 font-mono">
                            {row.normalized?.development || issue?.development || rawDev || <span className="text-rose-500">—</span>}
                          </td>
                          <td
                            className="py-1.5 px-2 max-w-[130px] truncate"
                            title={row.normalized?.customerName || issue?.customerName || rawCustomer}
                          >
                            {row.normalized?.customerName || issue?.customerName || rawCustomer || <span className="text-rose-500">—</span>}
                          </td>
                          <td className="py-1.5 px-2 font-mono font-bold text-[#04342c] whitespace-nowrap">
                            {issue ? (
                              issue.batch
                            ) : row.normalized ? (
                              row.normalized.batch || (
                                <span className="font-sans font-semibold text-slate-500 italic">
                                  In Stock (No Batch)
                                </span>
                              )
                            ) : (
                              rawBatch || (
                                <span className="font-sans font-semibold text-slate-500 italic">
                                  In Stock (No Batch)
                                </span>
                              )
                            )}
                          </td>
                          <td className="py-1.5 px-2 font-mono whitespace-nowrap">
                            {row.normalized?.knittingPo || issue?.knittingPo || rawPo || <span className="text-rose-500">—</span>}
                          </td>
                          <td className="py-1.5 px-2 font-mono whitespace-nowrap">
                            <span>{row.normalized?.batchDeliveryDate || issue?.deliveryDate || rawPlanDate || '—'}</span>
                            {row.dateTakenFromDelivery && (
                              <span
                                className="ml-1 text-[9px] font-sans font-bold px-1 rounded bg-teal-100 text-[#04342c]"
                                title="Date taken from matched Delivered record"
                              >
                                DEL
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 font-mono whitespace-nowrap">
                            {isPurchasedRow ? (
                              <span className="font-sans text-[10px] text-amber-800 italic">
                                — Purchased
                              </span>
                            ) : (
                              row.normalized?.yarnLot || rawYarn || <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                            {row.normalized
                              ? `${row.normalized.rollQty} / ${row.normalized.kgQty}`
                              : issue
                              ? `${issue.rollQty} / ${issue.kgQty}`
                              : rawRollKg || (rawRolls || rawKg ? `${rawRolls || '?'} / ${rawKg || '?'}` : '—')}
                          </td>
                          <td className="py-1.5 px-2 font-mono whitespace-nowrap">
                            {isDeliveryIssue ? (
                              <span className="text-slate-400">—</span>
                            ) : (
                              row.normalized?.receiveDate || rawRecDate || <span className="text-rose-500">—</span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 min-w-[210px] max-w-[300px]">
                            {row.errors.length > 0 ? (
                              <div className="space-y-0.5 text-rose-700 font-semibold leading-snug">
                                {row.errors.map((err, i) => (
                                  <div key={i}>• {err}</div>
                                ))}
                              </div>
                            ) : isDeliveryIssue ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold text-[10px]">
                                <Link2 className="w-3 h-3" />
                                Will Deduct PO {issue?.knittingPo} &amp; Sync Delivery
                              </span>
                            ) : row.normalized?.batch && row.normalized?.hasExplicitDeliveryDate ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 font-bold text-[10px]">
                                <Link2 className="w-3 h-3" />
                                {row.matchedDelivery?.status === 'Delivered'
                                  ? `Matched Delivered (${row.matchedDelivery.deliveryDate})`
                                  : row.matchedDelivery?.status === 'Pending'
                                    ? `Promote Pending -> Delivered (${row.normalized.batchDeliveryDate})`
                                    : `Create Delivered (${row.normalized.batchDeliveryDate})`}
                              </span>
                            ) : row.matchedDelivery?.status === 'Delivered' ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 font-bold text-[10px]">
                                <Link2 className="w-3 h-3" />
                                Matched Delivered ({row.matchedDelivery.deliveryDate})
                              </span>
                            ) : row.matchedDelivery?.status === 'Pending' ? (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">
                                Pending Delivery ({row.matchedDelivery.kgQty} KG)
                              </span>
                            ) : (
                              <span className="text-slate-500">New In Stock</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {prioritizedRows.length > visiblePreviewRows.length && (
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span className="italic">
                    Showing {visiblePreviewRows.length} of {prioritizedRows.length} rows (all {summary.invalidCount} error rows are included at top).
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAllPreviewRows(true)}
                    className="font-bold text-[#04342c] hover:underline cursor-pointer"
                  >
                    Show all {prioritizedRows.length} rows
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-semibold cursor-pointer"
          >
            {serverResult ? 'Done & Close' : 'Cancel'}
          </button>
          {!serverResult && (
            <button
              type="button"
              disabled={totalValidCount === 0 || isImporting}
              onClick={handleExecuteImport}
              className="px-5 py-2 rounded-lg bg-[#04342c] hover:bg-[#032620] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              {isImporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              <span>
                {uploadType === 'purchased-stock'
                  ? `Merge ${validReceiveRows.length} Receives & ${validDeliveryIssues.length} Deliveries`
                  : `Upload ${validReceiveRows.length} ${uploadType === 'bulk-stock' ? 'Bulk Stock Lots' : 'Opening Stock Rows'}`}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
