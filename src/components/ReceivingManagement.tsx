import React, { useState, useMemo, useEffect } from 'react';
import {
  AllocatedReceiveRecord,
  DeliveryRecord,
  ReceiveGrade,
  ReceiveRecord,
  UploadTransaction,
} from '../types';
import { allocateDeliveriesToReceives, computeOverdueVsPlan } from '../services/stockService';
import { calendarDayDiff, extractLiteralDate, formatWeightDisplay, round2 } from '../services/formatters';
import { normalizeUpper, RECEIVE_GRADES } from '../services/receiveValidation';
import {
  exportBulkStockTemplate,
  exportOpeningStockTemplate,
  exportPurchasedStockTemplate,
  exportReceivesToExcel,
} from '../services/exportService';
import { BulkUploadStockRequest, BulkUploadStockResponse, formatDateToYYYYMMDD, getDefault7DayRange } from '../services/storage';
import { ReceiveEntryModal, ReceiveFormPayload } from './ReceiveEntryModal';
import { OpeningStockImportModal } from './OpeningStockImportModal';
import { BulkReceiveModifyModal } from './BulkReceiveModifyModal';
import {
  Plus,
  Upload,
  Download,
  ChevronDown,
  Search,
  Calendar,
  XCircle,
  Pencil,
  Copy,
  Ban,
  RotateCcw,
  Trash2,
  ArrowUpRight,
  Layers,
  CheckSquare,
  AlertTriangle,
  CheckCircle2,
  Clock,
  PackageCheck,
  Package,
  Award,
  X,
  History,
  Link2,
  ChevronUp,
  FileSpreadsheet,
  Filter,
} from 'lucide-react';

interface ReceivingManagementProps {
  receives: ReceiveRecord[];
  deliveries: DeliveryRecord[];
  uploadTransactions?: UploadTransaction[];
  currentUser: string;
  companyName: string;
  isLoading?: boolean;
  onAddReceive: (
    payload: ReceiveFormPayload
  ) => Promise<{ success: boolean; warning?: string; error?: string }>;
  onUpdateReceive: (
    id: string,
    updates: Partial<ReceiveRecord>,
    expectedVersion?: number
  ) => Promise<{ success: boolean; error?: string }>;
  onBulkDeleteReceives: (ids: string[]) => Promise<boolean>;
  onBulkUpdateReceives: (
    patches: { ids: string[]; updates: Partial<ReceiveRecord> }[]
  ) => Promise<{ success: boolean; updatedCount?: number; error?: string }>;
  onImportOpeningStock: (rows: unknown[]) => Promise<{
    success: boolean;
    addedCount?: number;
    mergedCount?: number;
    rejectedCount?: number;
    rejected?: { rowIndex: number; batch: string; reason: string }[];
    error?: string;
  }>;
  onBulkUploadStock?: (payload: BulkUploadStockRequest) => Promise<BulkUploadStockResponse>;
  onViewDeliveryBatch: (batchCode: string) => void;
}

const GRADE_PILL: Record<ReceiveGrade, string> = {
  A: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  B: 'bg-blue-100 text-blue-800 border-blue-300',
  C: 'bg-amber-100 text-amber-800 border-amber-300',
  D: 'bg-rose-100 text-rose-800 border-rose-300',
  Sample: 'bg-purple-100 text-purple-800 border-purple-300',
};

type StatusFilterOption = 'All' | 'In Stock' | 'Partial' | 'Delivered' | 'Overdue';
type OpeningStockMode = 'include' | 'exclude' | 'only';

export const ReceivingManagement: React.FC<ReceivingManagementProps> = ({
  receives,
  deliveries,
  uploadTransactions = [],
  currentUser,
  companyName,
  isLoading = false,
  onAddReceive,
  onUpdateReceive,
  onBulkDeleteReceives,
  onBulkUpdateReceives,
  onImportOpeningStock,
  onBulkUploadStock,
  onViewDeliveryBatch,
}) => {
  const todayStr = useMemo(() => formatDateToYYYYMMDD(new Date()), []);

  // Filters
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [gradeFilter, setGradeFilter] = useState<'All' | ReceiveGrade>('All');
  const [devFilter, setDevFilter] = useState<string>('All');
  const [customerFilter, setCustomerFilter] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<StatusFilterOption>('All');
  const [openingMode, setOpeningMode] = useState<OpeningStockMode>('include');
  const [searchQuery, setSearchQuery] = useState('');
  const [uploadTxFilter, setUploadTxFilter] = useState<string | null>(null);
  const [showTransactionsPanel, setShowTransactionsPanel] = useState<boolean>(true);

  // UI & Modal state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [isEntryModalOpen, setIsEntryModalOpen] = useState(false);
  const [editingReceive, setEditingReceive] = useState<ReceiveRecord | null>(null);
  const [duplicatingReceive, setDuplicatingReceive] = useState<ReceiveRecord | null>(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isBulkModifyOpen, setIsBulkModifyOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ReceiveRecord | null>(null);
  const [isConfirmBulkDelete, setIsConfirmBulkDelete] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'warning' | 'error'; message: string } | null>(null);

  const showToast = (type: 'success' | 'warning' | 'error', message: string) => {
    setToast({ type, message });
  };

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  // Derive FIFO allocation across all receives & deliveries
  const allocatedReceives = useMemo(() => {
    return allocateDeliveriesToReceives(receives, deliveries);
  }, [receives, deliveries]);

  // Enrich each row with ageDays & overdue state
  const enrichedReceives = useMemo(() => {
    return allocatedReceives.map(row => {
      const hasStock = !row.isCancelled && row.balanceKg > 0.005;
      const diffAge = calendarDayDiff(todayStr, row.receiveDate);
      const ageDays = hasStock ? Math.max(0, diffAge ?? 0) : 0;

      const planDate = extractLiteralDate(row.batchDeliveryDate);
      const planDiff = planDate ? calendarDayDiff(todayStr, planDate) : null;
      const isOverdue = hasStock && planDiff !== null && planDiff > 0;
      const isDueToday = hasStock && planDiff === 0;
      const isDueSoon = hasStock && planDiff !== null && planDiff < 0 && planDiff >= -3;

      return {
        ...row,
        ageDays,
        isOverdue,
        isDueToday,
        isDueSoon,
        daysOverdue: planDiff ?? 0,
      };
    });
  }, [allocatedReceives, todayStr]);

  // Distinct dropdown lists
  const distinctDevs = useMemo(() => {
    const s = new Set<string>();
    receives.forEach(r => {
      const d = normalizeUpper(r.development);
      if (d) s.add(d);
    });
    return Array.from(s).sort();
  }, [receives]);

  const distinctCustomers = useMemo(() => {
    const s = new Set<string>();
    receives.forEach(r => {
      const c = (r.customerName || '').trim();
      if (c) s.add(c);
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [receives]);

  // Filter rows
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedReceives.filter(r => {
      if (startDate && r.receiveDate < startDate) return false;
      if (endDate && r.receiveDate > endDate) return false;
      if (gradeFilter !== 'All' && r.grade !== gradeFilter) return false;
      if (devFilter !== 'All' && normalizeUpper(r.development) !== devFilter) return false;
      if (customerFilter !== 'All' && (r.customerName || '').trim() !== customerFilter) return false;

      if (openingMode === 'exclude' && r.isOpeningStock) return false;
      if (openingMode === 'only' && !r.isOpeningStock) return false;

      if (statusFilter === 'Overdue') {
        if (!r.isOverdue) return false;
      } else if (statusFilter !== 'All') {
        if (r.isCancelled) return false;
        if (r.status !== statusFilter) return false;
      }

      if (uploadTxFilter && r.uploadTransactionId !== uploadTxFilter) return false;

      if (q) {
        const hay = [
          r.batch,
          r.knittingPo,
          r.yarnLot,
          r.development,
          r.customerName,
          r.remarks,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [
    enrichedReceives,
    startDate,
    endDate,
    gradeFilter,
    devFilter,
    customerFilter,
    openingMode,
    statusFilter,
    uploadTxFilter,
    searchQuery,
  ]);

  // Sort: In Stock / Partial first, then receiveDate desc, then sl desc; Delivered after; Cancelled last
  const sortedRows = useMemo(() => {
    return [...filteredRows].sort((a, b) => {
      const aCancelled = a.isCancelled ? 1 : 0;
      const bCancelled = b.isCancelled ? 1 : 0;
      if (aCancelled !== bCancelled) return aCancelled - bCancelled;

      const aInStock = a.status !== 'Delivered' ? 0 : 1;
      const bInStock = b.status !== 'Delivered' ? 0 : 1;
      if (aInStock !== bInStock) return aInStock - bInStock;

      if (a.receiveDate !== b.receiveDate) {
        return b.receiveDate.localeCompare(a.receiveDate);
      }
      return (b.sl || 0) - (a.sl || 0);
    });
  }, [filteredRows]);

  // Prune stale selected IDs when rows disappear
  useEffect(() => {
    const visibleSet = new Set(receives.map(r => r.id));
    setSelectedIds(prev => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach(id => {
        if (visibleSet.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [receives]);

  // 6 KPI metrics (Section 6.2)
  const kpis = useMemo(() => {
    // Period Received KPIs exclude opening stock (Section 3 rule) unless explicitly viewing 'only' opening
    const periodReceiveRows = filteredRows.filter(
      r => !r.isCancelled && (openingMode === 'only' ? r.isOpeningStock : !r.isOpeningStock)
    );
    const openingFilteredKg = filteredRows
      .filter(r => !r.isCancelled && r.isOpeningStock)
      .reduce((s, r) => s + (r.kgQty || 0), 0);

    const receivedKg = round2(periodReceiveRows.reduce((s, r) => s + (r.kgQty || 0), 0));
    const receivedRolls = periodReceiveRows.reduce((s, r) => s + (r.rollQty || 0), 0);
    const batchesReceivedSet = new Set(
      periodReceiveRows.map(r => normalizeUpper(r.batch) || r.id)
    );
    const aGradeKg = round2(
      periodReceiveRows.filter(r => r.grade === 'A').reduce((s, r) => s + (r.kgQty || 0), 0)
    );
    const aGradePct = receivedKg > 0 ? Number(((aGradeKg / receivedKg) * 100).toFixed(1)) : 0;

    // Live Stock & Overdue across active receives
    const activeStockRows = enrichedReceives.filter(r => !r.isCancelled && r.balanceKg > 0.005);
    const inStockKg = round2(activeStockRows.reduce((s, r) => s + r.balanceKg, 0));
    const inStockBatches = new Set(activeStockRows.map(r => normalizeUpper(r.batch) || r.id)).size;

    const overdueSummary = computeOverdueVsPlan(receives, todayStr, deliveries);

    return {
      receivedKg,
      openingFilteredKg: round2(openingFilteredKg),
      receivedRolls,
      batchesReceived: batchesReceivedSet.size,
      inStockKg,
      inStockBatches,
      overdueKg: overdueSummary.overdueKg,
      overdueBatches: overdueSummary.overdueBatches,
      aGradePct,
    };
  }, [filteredRows, enrichedReceives, openingMode, receives, deliveries, todayStr]);

  // Preset helpers
  const applyPreset = (preset: 'today' | '7d' | '14d' | 'month' | 'all') => {
    if (preset === 'all') {
      setStartDate('');
      setEndDate('');
      return;
    }
    if (preset === 'today') {
      setStartDate(todayStr);
      setEndDate(todayStr);
      return;
    }
    if (preset === '7d') {
      const r = getDefault7DayRange();
      setStartDate(r.startDate);
      setEndDate(r.endDate);
      return;
    }
    if (preset === '14d') {
      const d = new Date();
      d.setDate(d.getDate() - 13);
      setStartDate(formatDateToYYYYMMDD(d));
      setEndDate(todayStr);
      return;
    }
    if (preset === 'month') {
      const d = new Date();
      const first = new Date(d.getFullYear(), d.getMonth(), 1);
      setStartDate(formatDateToYYYYMMDD(first));
      setEndDate(todayStr);
    }
  };

  const range7d = useMemo(() => getDefault7DayRange(), []);
  const range14d = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 13);
    return { start: formatDateToYYYYMMDD(d), end: todayStr };
  }, [todayStr]);
  const rangeMonth = useMemo(() => {
    const d = new Date();
    const first = new Date(d.getFullYear(), d.getMonth(), 1);
    return { start: formatDateToYYYYMMDD(first), end: todayStr };
  }, [todayStr]);

  const isTodayActive = startDate === todayStr && endDate === todayStr;
  const is7dActive = startDate === range7d.startDate && endDate === range7d.endDate;
  const is14dActive = startDate === range14d.start && endDate === range14d.end;
  const isMonthActive = startDate === rangeMonth.start && endDate === rangeMonth.end;
  const isAllDatesActive = !startDate && !endDate;

  const hasActiveFilters = Boolean(
    startDate ||
      endDate ||
      gradeFilter !== 'All' ||
      devFilter !== 'All' ||
      customerFilter !== 'All' ||
      statusFilter !== 'All' ||
      openingMode !== 'include' ||
      uploadTxFilter ||
      searchQuery.trim()
  );

  const clearAllFilters = () => {
    setStartDate('');
    setEndDate('');
    setGradeFilter('All');
    setDevFilter('All');
    setCustomerFilter('All');
    setStatusFilter('All');
    setOpeningMode('include');
    setUploadTxFilter(null);
    setSearchQuery('');
  };

  // Aggregate summary across Upload Transactions
  const uploadTxTotals = useMemo(() => {
    let totalLots = 0;
    let totalKg = 0;
    let totalLinkedLots = 0;
    let totalLinkedKg = 0;
    for (const tx of uploadTransactions) {
      totalLots += tx.addedCount + tx.mergedCount;
      totalKg += tx.totalKg || 0;
      totalLinkedLots += tx.autoLinkedCount || 0;
      totalLinkedKg += tx.autoLinkedKg || 0;
    }
    return {
      count: uploadTransactions.length,
      totalLots,
      totalKg: round2(totalKg),
      totalLinkedLots,
      totalLinkedKg: round2(totalLinkedKg),
    };
  }, [uploadTransactions]);

  const activeUploadTx = useMemo(
    () => (uploadTxFilter ? uploadTransactions.find(t => t.id === uploadTxFilter) || null : null),
    [uploadTxFilter, uploadTransactions]
  );

  // Selection helpers (respect active filters)
  const allFilteredSelected =
    sortedRows.length > 0 && sortedRows.every(r => selectedIds.has(r.id));

  const toggleSelectAllFiltered = () => {
    const next = new Set(selectedIds);
    if (allFilteredSelected) {
      sortedRows.forEach(r => next.delete(r.id));
    } else {
      sortedRows.forEach(r => next.add(r.id));
    }
    setSelectedIds(next);
  };

  const toggleSelectId = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const selectedReceivesList = useMemo(
    () => receives.filter(r => selectedIds.has(r.id)),
    [receives, selectedIds]
  );

  // Save handler bridging ReceiveEntryModal
  const handleSaveEntry = async (
    payload: ReceiveFormPayload,
    editTarget?: ReceiveRecord | null
  ) => {
    if (editTarget) {
      const res = await onUpdateReceive(editTarget.id, payload, editTarget.version);
      if (res.success) {
        showToast('success', `Updated receive batch ${payload.batch} (${payload.kgQty} KG).`);
      }
      return res;
    } else {
      const res = await onAddReceive(payload);
      if (res.success) {
        if (res.warning) {
          showToast('warning', `${payload.batch} saved — ${res.warning}`);
        } else {
          showToast('success', `Added receive batch ${payload.batch} (${payload.kgQty} KG).`);
        }
      }
      return res;
    }
  };

  const handleToggleCancel = async (row: ReceiveRecord) => {
    const nextCancel = !row.isCancelled;
    const updates: Partial<ReceiveRecord> = nextCancel
      ? {
          isCancelled: true,
          cancelledAt: new Date().toISOString(),
          cancelledBy: currentUser,
          cancelReason: 'Cancelled by Admin',
        }
      : {
          isCancelled: false,
          cancelledAt: undefined,
          cancelledBy: undefined,
          cancelReason: undefined,
        };
    const res = await onUpdateReceive(row.id, updates, row.version);
    if (res.success) {
      showToast(
        'success',
        nextCancel ? `Cancelled receive ${row.batch}.` : `Reactivated receive ${row.batch}.`
      );
    } else {
      showToast('error', res.error || 'Failed to update status.');
    }
  };

  const handleBulkCancel = async (cancel: boolean) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const updates: Partial<ReceiveRecord> = cancel
      ? {
          isCancelled: true,
          cancelledAt: new Date().toISOString(),
          cancelledBy: currentUser,
          cancelReason: 'Bulk cancelled by Admin',
        }
      : {
          isCancelled: false,
          cancelledAt: undefined,
          cancelledBy: undefined,
          cancelReason: undefined,
        };
    const res = await onBulkUpdateReceives([{ ids, updates }]);
    if (res.success) {
      showToast(
        'success',
        `${cancel ? 'Cancelled' : 'Reactivated'} ${res.updatedCount ?? ids.length} receive row(s).`
      );
      setSelectedIds(new Set());
    } else {
      showToast('error', res.error || 'Bulk action failed.');
    }
  };

  const handleConfirmSingleDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    const ok = await onBulkDeleteReceives([target.id]);
    if (ok) {
      showToast('success', `Deleted receive entry SL #${target.sl} (${target.batch}).`);
    } else {
      showToast('error', 'Failed to delete receive entry.');
    }
  };

  const handleConfirmBulkDelete = async () => {
    const ids = Array.from(selectedIds);
    setIsConfirmBulkDelete(false);
    if (ids.length === 0) return;
    const ok = await onBulkDeleteReceives(ids);
    if (ok) {
      setSelectedIds(new Set());
      showToast('success', `Deleted ${ids.length} receive row(s).`);
    } else {
      showToast('error', 'Failed to bulk delete selected rows.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-white rounded-lg border border-slate-200 p-4 sm:p-5 shadow-2xs flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
            <span className="font-extrabold text-[#04342c] bg-emerald-50 text-[11px] px-2.5 py-0.5 rounded border border-emerald-200">
              {companyName || 'TPL'}
            </span>
            <span className="text-[10.5px] font-bold text-emerald-700 bg-emerald-50/70 px-2 py-0.5 rounded border border-emerald-200">
              Admin Only Module
            </span>
          </div>
          <h1 className="text-base sm:text-lg font-black text-[#04342c] uppercase tracking-wide">
            Greige Receiving &amp; Stock Ledger
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsImportModalOpen(true)}
            className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold transition-all shadow-2xs cursor-pointer"
          >
            <Upload className="w-4 h-4 text-[#04342c]" />
            <span>Bulk Upload Excel</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingReceive(null);
              setDuplicatingReceive(null);
              setIsEntryModalOpen(true);
            }}
            className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-[#04342c] text-white hover:bg-[#032620] text-xs font-bold transition-all shadow-xs cursor-pointer"
          >
            <Plus className="w-4 h-4 text-emerald-300" />
            <span>Add Receive</span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowExportMenu(prev => !prev)}
              className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md bg-emerald-800 text-white hover:bg-emerald-900 text-xs font-bold transition-all shadow-xs cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Export</span>
              <ChevronDown className="w-3.5 h-3.5 text-emerald-300" />
            </button>

            {showExportMenu && (
              <div
                className="absolute right-0 mt-2 w-64 bg-white rounded-lg shadow-xl border border-slate-200 py-1 z-50 text-xs"
                onClick={() => setShowExportMenu(false)}
              >
                <div className="px-3 py-1.5 bg-slate-50 font-bold text-slate-400 uppercase tracking-wider text-[10px] border-b border-slate-100">
                  Receiving Excel Export
                </div>
                <button
                  type="button"
                  onClick={() => exportReceivesToExcel(sortedRows, 'Filtered_Ledger')}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 font-medium text-slate-800 flex items-center justify-between cursor-pointer"
                >
                  <span>Receiving Ledger ({sortedRows.length})</span>
                  <span className="text-[10px] text-slate-400">.xlsx</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportBulkStockTemplate()}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 font-medium text-slate-800 flex items-center justify-between cursor-pointer"
                >
                  <span>Bulk Stock Upload Template</span>
                  <span className="text-[10px] text-slate-400">Sample</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportOpeningStockTemplate('opening-stock')}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 font-medium text-slate-800 flex items-center justify-between cursor-pointer"
                >
                  <span>Opening Stock Template</span>
                  <span className="text-[10px] text-slate-400">Sample</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportPurchasedStockTemplate()}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 font-medium text-slate-800 flex items-center justify-between cursor-pointer"
                >
                  <span>Purchased Stock Merge Template</span>
                  <span className="text-[10px] text-amber-700 font-semibold">MoT / Lot</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Inline Toast */}
      {toast && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs font-bold flex items-center justify-between shadow-2xs ${
            toast.type === 'success'
              ? 'bg-emerald-600 text-white border-emerald-700'
              : toast.type === 'warning'
              ? 'bg-amber-50 text-amber-900 border-amber-300'
              : 'bg-rose-600 text-white border-rose-700'
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.type === 'warning' ? (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{toast.message}</span>
          </div>
          <button type="button" onClick={() => setToast(null)} className="opacity-80 hover:opacity-100 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 6.1 Filter Bar */}
      <div className="bg-white rounded-lg border border-slate-200 p-3 shadow-2xs space-y-2.5">
        {/* Row 1: Date range + presets + search */}
        <div className="flex items-center justify-between gap-2.5 overflow-x-auto no-scrollbar whitespace-nowrap">
          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
              <Calendar className="w-3.5 h-3.5 text-[#04342c]" />
              <span>Receive Date:</span>
            </div>
            <input
              type="date"
              value={startDate}
              onChange={e => setStartDate(e.target.value)}
              className="text-xs px-2 py-1 rounded border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-[#04342c] text-slate-700 bg-slate-50/50 font-mono w-[124px]"
              title="Receive Start Date"
            />
            <span className="text-[11px] text-slate-400">to</span>
            <input
              type="date"
              value={endDate}
              onChange={e => setEndDate(e.target.value)}
              className="text-xs px-2 py-1 rounded border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-[#04342c] text-slate-700 bg-slate-50/50 font-mono w-[124px]"
              title="Receive End Date"
            />

            <div className="flex items-center gap-1 border-l border-slate-200 pl-2">
              {(
                [
                  { id: 'all', label: 'All Dates', active: isAllDatesActive },
                  { id: 'today', label: 'Today', active: isTodayActive },
                  { id: '7d', label: '7D', active: is7dActive },
                  { id: '14d', label: '14D', active: is14dActive },
                  { id: 'month', label: 'Month', active: isMonthActive },
                ] as const
              ).map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className={`text-[11px] px-2 py-1 rounded transition-colors font-bold cursor-pointer ${
                    p.active
                      ? 'bg-[#04342c] text-white shadow-2xs'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 border-l border-slate-200 pl-2">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-[#04342c] absolute left-2.5 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search batch, PO, yarn lot, dev, customer..."
                className="text-xs pl-8 pr-6 py-1 rounded border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-[#04342c] bg-slate-50/50 text-slate-800 w-56 sm:w-64"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-1.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="text-[11px] px-2.5 py-1 rounded border border-slate-300 text-slate-600 hover:bg-slate-100 font-semibold cursor-pointer"
              >
                Reset All
              </button>
            )}
          </div>
        </div>

        {/* Row 2: Grade chips, Status chips, Dev, Customer, Opening Stock */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 mr-0.5">
              Grade:
            </span>
            {(['All', ...RECEIVE_GRADES] as const).map(g => (
              <button
                key={g}
                type="button"
                onClick={() => setGradeFilter(g)}
                className={`px-2 py-0.5 rounded text-[11px] font-bold border transition-colors cursor-pointer ${
                  gradeFilter === g
                    ? 'bg-[#04342c] text-white border-[#04342c]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {g}
              </button>
            ))}

            <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 ml-2 mr-0.5">
              Status:
            </span>
            {(['All', 'In Stock', 'Partial', 'Delivered', 'Overdue'] as StatusFilterOption[]).map(
              st => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2 py-0.5 rounded text-[11px] font-bold border transition-colors cursor-pointer ${
                    statusFilter === st
                      ? st === 'Overdue'
                        ? 'bg-rose-700 text-white border-rose-800'
                        : st === 'Partial'
                        ? 'bg-blue-700 text-white border-blue-800'
                        : 'bg-[#04342c] text-white border-[#04342c]'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {st}
                </button>
              )
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={devFilter}
              onChange={e => setDevFilter(e.target.value)}
              aria-label="Filter by development"
              className="text-xs px-2 py-1 rounded border border-slate-300 bg-white font-semibold text-slate-700 max-w-[150px]"
            >
              <option value="All">All Devs ({distinctDevs.length})</option>
              {distinctDevs.map(d => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>

            <select
              value={customerFilter}
              onChange={e => setCustomerFilter(e.target.value)}
              aria-label="Filter by customer"
              className="text-xs px-2 py-1 rounded border border-slate-300 bg-white font-semibold text-slate-700 max-w-[170px]"
            >
              <option value="All">All Customers ({distinctCustomers.length})</option>
              {distinctCustomers.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <div className="flex items-center bg-slate-100 p-0.5 rounded border border-slate-200 text-[11px]">
              <span className="px-1.5 text-slate-500 font-bold">Opening:</span>
              {(
                [
                  { id: 'include', label: 'Include' },
                  { id: 'exclude', label: 'Exclude' },
                  { id: 'only', label: 'Only' },
                ] as const
              ).map(m => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setOpeningMode(m.id)}
                  className={`px-2 py-0.5 rounded font-bold cursor-pointer transition-colors ${
                    openingMode === m.id
                      ? 'bg-[#04342c] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 6.2 6 KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white rounded-lg border border-slate-200 p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
            <span>Received KG (Period)</span>
            <Package className="w-4 h-4 text-[#04342c]" />
          </div>
          <div className="mt-1.5 text-lg font-black text-[#04342c] font-mono">
            {formatWeightDisplay(kpis.receivedKg)}
          </div>
          <div className="text-[10.5px] text-slate-500 mt-0.5">
            {openingMode === 'only'
              ? 'Opening stock view'
              : kpis.openingFilteredKg > 0
              ? `+ ${formatWeightDisplay(kpis.openingFilteredKg)} Opening`
              : 'Excl. Opening Stock'}
          </div>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
            <span>Received Rolls</span>
            <Layers className="w-4 h-4 text-slate-600" />
          </div>
          <div className="mt-1.5 text-lg font-black text-slate-900 font-mono">
            {kpis.receivedRolls.toLocaleString('en-US')}
          </div>
          <div className="text-[10.5px] text-slate-500 mt-0.5">Rolls in selected period</div>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
            <span>Batches Received</span>
            <PackageCheck className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="mt-1.5 text-lg font-black text-slate-900 font-mono">
            {kpis.batchesReceived}
          </div>
          <div className="text-[10.5px] text-slate-500 mt-0.5">Distinct batches</div>
        </div>

        <div className="bg-white rounded-lg border border-emerald-200 bg-emerald-50/30 p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-emerald-800">
            <span>Currently In Stock</span>
            <Clock className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="mt-1.5 text-lg font-black text-emerald-900 font-mono">
            {formatWeightDisplay(kpis.inStockKg)}
          </div>
          <div className="text-[10.5px] text-emerald-700 mt-0.5 font-semibold">
            {kpis.inStockBatches} Active Batches
          </div>
        </div>

        <div
          className={`rounded-lg border p-3.5 shadow-2xs ${
            kpis.overdueKg > 0 ? 'bg-rose-50/70 border-rose-300' : 'bg-white border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-rose-800">
            <span>Overdue vs Plan</span>
            <AlertTriangle className="w-4 h-4 text-rose-600" />
          </div>
          <div className="mt-1.5 text-lg font-black text-rose-800 font-mono">
            {formatWeightDisplay(kpis.overdueKg)}
          </div>
          <div className="text-[10.5px] text-rose-700 mt-0.5 font-semibold">
            {kpis.overdueBatches} Overdue Batches
          </div>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
            <span>A-Grade Yield</span>
            <Award className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 text-lg font-black text-emerald-800 font-mono">
            {kpis.aGradePct}%
          </div>
          <div className="text-[10.5px] text-slate-500 mt-0.5">Share of Grade A KG</div>
        </div>
      </div>

      {/* Upload Transactions Section */}
      <div className="bg-white rounded-lg border border-slate-200 shadow-2xs overflow-hidden">
        <div className="px-4 py-2.5 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 font-extrabold text-[#04342c] uppercase tracking-wider text-[11px]">
              <History className="w-4 h-4 text-[#04342c]" />
              <span>Upload Transactions</span>
              <span className="px-1.5 py-0.2 rounded bg-emerald-100 text-[#04342c] font-mono text-[10.5px]">
                {uploadTxTotals.count}
              </span>
            </div>

            {uploadTxTotals.count > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-slate-600">
                <span className="px-2 py-0.5 rounded bg-white border border-slate-200">
                  Uploaded Lots: <strong className="text-slate-900">{uploadTxTotals.totalLots}</strong>
                </span>
                <span className="px-2 py-0.5 rounded bg-white border border-slate-200">
                  Uploaded KG:{' '}
                  <strong className="text-[#04342c]">{formatWeightDisplay(uploadTxTotals.totalKg)}</strong>
                </span>
                {uploadTxTotals.totalLinkedLots > 0 && (
                  <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 inline-flex items-center gap-1">
                    <Link2 className="w-3 h-3 text-emerald-700" />
                    <span>
                      Auto-Linked: <strong>{uploadTxTotals.totalLinkedLots}</strong> lots (
                      {formatWeightDisplay(uploadTxTotals.totalLinkedKg)})
                    </span>
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsImportModalOpen(true)}
              className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[#04342c] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>New Bulk Upload</span>
            </button>
            <button
              type="button"
              onClick={() => setShowTransactionsPanel(prev => !prev)}
              className="px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              {showTransactionsPanel ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>Hide</span>
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span>Show History</span>
                </>
              )}
            </button>
          </div>
        </div>

        {showTransactionsPanel && (
          uploadTransactions.length === 0 ? (
            <div className="px-4 py-4 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
              <span>
                No Excel bulk upload transactions recorded yet. Upload a spreadsheet to track upload batches and auto-link Knitting POs with Delivered records.
              </span>
            </div>
          ) : (
            <div className="overflow-x-auto max-h-56 overflow-y-auto">
              <table className="w-full text-left text-[11.5px] text-slate-700">
                <thead className="bg-slate-100 text-slate-600 uppercase text-[10px] font-bold tracking-wider sticky top-0">
                  <tr>
                    <th className="py-2 px-3">Date &amp; User</th>
                    <th className="py-2 px-3">File / Mode</th>
                    <th className="py-2 px-3 text-center">Rows &rarr; Lots</th>
                    <th className="py-2 px-3 text-center">Added / Merged</th>
                    <th className="py-2 px-3 text-right">Rolls / KG</th>
                    <th className="py-2 px-3">Delivered PO Match</th>
                    <th className="py-2 px-3 text-right">Ledger Filter</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {uploadTransactions.map(tx => {
                    const isFilteredTx = uploadTxFilter === tx.id;
                    return (
                      <tr
                        key={tx.id}
                        className={isFilteredTx ? 'bg-emerald-50/70' : 'hover:bg-slate-50/80'}
                      >
                        <td className="py-2 px-3 whitespace-nowrap">
                          <div className="font-mono font-semibold text-slate-800">
                            {tx.uploadedAt.replace('T', ' ').slice(0, 16)}
                          </div>
                          <div className="text-[10px] text-slate-500">{tx.uploadedBy}</div>
                        </td>
                        <td className="py-2 px-3">
                          <div className="font-semibold text-slate-800 max-w-[200px] truncate" title={tx.fileName}>
                            {tx.fileName}
                          </div>
                          <span
                            className={`inline-block mt-0.5 text-[9.5px] font-bold px-1.5 py-0.2 rounded border ${
                              tx.uploadType === 'opening-stock'
                                ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                : tx.uploadType === 'purchased-stock'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-emerald-50 text-[#04342c] border-emerald-200'
                            }`}
                          >
                            {tx.uploadType === 'opening-stock'
                              ? 'Opening Stock'
                              : tx.uploadType === 'purchased-stock'
                                ? 'Purchased Stock'
                                : 'Bulk Stock'}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums whitespace-nowrap">
                          {tx.sourceRowCount} &rarr; {tx.expandedLotCount}
                        </td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums whitespace-nowrap">
                          <span className="text-emerald-700 font-bold">+{tx.addedCount}</span>
                          {tx.mergedCount > 0 && (
                            <span className="text-blue-700 font-semibold ml-1.5">~{tx.mergedCount}</span>
                          )}
                          {tx.rejectedCount > 0 && (
                            <span className="text-rose-600 font-semibold ml-1.5">!{tx.rejectedCount}</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <span className="text-slate-600">{tx.totalRolls}R</span> ·{' '}
                          <strong className="text-slate-900">{formatWeightDisplay(tx.totalKg)}</strong>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <div className="flex flex-wrap items-center gap-1">
                            {tx.autoLinkedCount > 0 ? (
                              <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-900 border border-emerald-200 text-[10.5px] font-semibold">
                                <Link2 className="w-3 h-3 text-emerald-700" />
                                <span>
                                  {tx.matchedBatches.length} batch ({tx.autoLinkedCount} lots ·{' '}
                                  {formatWeightDisplay(tx.autoLinkedKg)})
                                </span>
                              </div>
                            ) : (
                              <span className="text-slate-400 text-[10.5px]">No Linked Match</span>
                            )}
                            {(tx.createdDeliveriesCount || 0) > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-teal-50 text-[#04342c] border border-teal-200 text-[10px] font-mono font-bold">
                                +{tx.createdDeliveriesCount} Del
                              </span>
                            )}
                            {(tx.updatedDeliveriesCount || 0) > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 text-[10px] font-mono font-bold">
                                ~{tx.updatedDeliveriesCount} Del
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setUploadTxFilter(prev => (prev === tx.id ? null : tx.id))}
                            className={`px-2.5 py-1 rounded text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                              isFilteredTx
                                ? 'bg-[#04342c] text-white'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                            }`}
                          >
                            <Filter className="w-3 h-3" />
                            <span>{isFilteredTx ? 'Showing' : 'Filter Lots'}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>

      {/* Main Receiving Ledger Table Card */}
      <div className="bg-white rounded-lg border border-slate-200 shadow-2xs overflow-hidden flex flex-col">
        {/* Table Sub-header */}
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
              Receiving Ledger ({sortedRows.length})
            </span>
            <span className="text-[10.5px] text-slate-500">
              · Status &amp; balance derived dynamically via FIFO delivery allocation
            </span>
            {activeUploadTx && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-100 text-[#04342c] border border-emerald-300 text-[10.5px] font-bold">
                <span>Upload: {activeUploadTx.fileName}</span>
                <button
                  type="button"
                  onClick={() => setUploadTxFilter(null)}
                  className="hover:text-rose-700 cursor-pointer"
                  title="Clear Upload Filter"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={toggleSelectAllFiltered}
            className="px-2.5 py-1 rounded bg-[#04342c] hover:bg-[#032620] text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <CheckSquare className="w-3.5 h-3.5 text-emerald-300" />
            <span>
              {allFilteredSelected
                ? 'Deselect Filtered'
                : `Select Filtered All (${sortedRows.length})`}
            </span>
          </button>
        </div>

        {/* Bulk Action Bar */}
        {selectedIds.size > 0 && (
          <div className="bg-[#032620] text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs border-y border-emerald-800">
            <div className="flex items-center gap-2">
              <span className="font-bold bg-emerald-700 px-2.5 py-0.5 rounded text-[11px]">
                {selectedIds.size} Selected
              </span>
              <span className="text-emerald-200">Bulk Receive Actions</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setIsBulkModifyOpen(true)}
                className="px-3 py-1.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Bulk Edit ({selectedIds.size})</span>
              </button>

              <button
                type="button"
                onClick={() => handleBulkCancel(true)}
                className="px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-700 text-white font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>Bulk Cancel</span>
              </button>

              <button
                type="button"
                onClick={() => handleBulkCancel(false)}
                className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reactivate</span>
              </button>

              <button
                type="button"
                onClick={() => setIsConfirmBulkDelete(true)}
                className="px-3 py-1.5 rounded bg-red-600 hover:bg-red-700 text-white font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete ({selectedIds.size})</span>
              </button>

              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="px-2.5 py-1.5 rounded border border-white/20 hover:bg-white/10 text-white/90 font-semibold cursor-pointer"
              >
                Clear Selection
              </button>
            </div>
          </div>
        )}

        {/* Loading Skeleton */}
        {isLoading && receives.length === 0 ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map(n => (
              <div key={n} className="h-10 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700">
              <thead className="bg-[#04342c] text-white uppercase text-[10.5px] font-semibold tracking-wider">
                <tr>
                  <th className="py-2.5 px-3 w-8 text-center">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                      className="rounded border-emerald-400 text-emerald-600 focus:ring-0 cursor-pointer"
                      aria-label="Select all visible receives"
                    />
                  </th>
                  <th className="py-2.5 px-2.5">SL</th>
                  <th className="py-2.5 px-2.5">Grade</th>
                  <th className="py-2.5 px-2.5">Development</th>
                  <th className="py-2.5 px-2.5">Customer</th>
                  <th className="py-2.5 px-2.5">Batch</th>
                  <th className="py-2.5 px-2.5">Batch Delivery Date</th>
                  <th className="py-2.5 px-2.5">Knitting PO</th>
                  <th className="py-2.5 px-2.5">Yarn Lot</th>
                  <th className="py-2.5 px-2.5 text-center">Rolls</th>
                  <th className="py-2.5 px-2.5 text-right">KG</th>
                  <th className="py-2.5 px-2.5">Receive Date</th>
                  <th className="py-2.5 px-2.5 text-center">Status</th>
                  <th className="py-2.5 px-2.5 text-center">Age (Days)</th>
                  <th className="py-2.5 px-2.5 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedRows.length === 0 ? (
                  <tr>
                    <td colSpan={15} className="py-12 text-center">
                      <div className="max-w-md mx-auto space-y-2">
                        <p className="text-slate-500 font-semibold text-sm">
                          {receives.length === 0
                            ? 'No greige receive entries yet.'
                            : 'No receive records match the active filters.'}
                        </p>
                        <p className="text-slate-400 text-xs">
                          {receives.length === 0
                            ? 'Add arriving fabric batches or import carry-forward Opening Stock from Excel.'
                            : 'Adjust the date range, grade, status, or search filter.'}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  sortedRows.map(row => {
                    const isSelected = selectedIds.has(row.id);
                    const isLongAged = !row.isCancelled && row.balanceKg > 0.005 && row.ageDays > 30;
                    const rowHighlight = isSelected
                      ? 'bg-emerald-50/70'
                      : row.isCancelled
                      ? 'bg-slate-50/80 opacity-75'
                      : row.isOverdue
                      ? 'bg-rose-50/75 hover:bg-rose-100/60'
                      : isLongAged
                      ? 'bg-amber-50/75 hover:bg-amber-100/60'
                      : 'hover:bg-slate-50/90';

                    const ageBadgeClass =
                      row.isCancelled || row.balanceKg <= 0.005
                        ? 'text-slate-400'
                        : row.ageDays > 30
                        ? 'bg-rose-100 text-rose-800 border-rose-200'
                        : row.ageDays >= 8
                        ? 'bg-amber-100 text-amber-800 border-amber-200'
                        : 'bg-emerald-100 text-emerald-800 border-emerald-200';

                    return (
                      <tr key={row.id} className={`transition-colors ${rowHighlight}`}>
                        <td className="py-2.5 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectId(row.id)}
                            className="rounded border-slate-300 text-[#04342c] focus:ring-0 cursor-pointer"
                          />
                        </td>

                        <td className="py-2.5 px-2.5 font-mono text-slate-500 font-medium">
                          {row.sl}
                        </td>

                        <td className="py-2.5 px-2.5">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded border ${GRADE_PILL[row.grade]}`}
                          >
                            {row.grade}
                          </span>
                        </td>

                        <td className="py-2.5 px-2.5 font-bold text-slate-900 whitespace-nowrap">
                          {row.development}
                        </td>

                        <td
                          className="py-2.5 px-2.5 text-slate-700 font-medium max-w-[140px] truncate"
                          title={row.customerName}
                        >
                          {row.customerName || '-'}
                        </td>

                        <td className="py-2.5 px-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            {row.batch ? (
                              <span className="font-mono font-bold text-[#04342c]">{row.batch}</span>
                            ) : (
                              <span className="text-[10.5px] font-semibold text-slate-500 italic">
                                In Stock (No Batch)
                              </span>
                            )}
                            {row.isOpeningStock && (
                              <span
                                className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 border border-indigo-200"
                                title="Carry-forward Opening Stock"
                              >
                                OPENING
                              </span>
                            )}
                            {row.isPurchasedStock && (
                              <span
                                className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300"
                                title="Purchased Stock Merged (Supplier Lot -> Knitting PO)"
                              >
                                PURCHASED
                              </span>
                            )}
                            {!row.isOpeningStock && !row.isPurchasedStock && row.uploadTransactionId && (
                              <span
                                className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-[#04342c] border border-emerald-200"
                                title="Imported via Bulk Upload Excel"
                              >
                                BULK
                              </span>
                            )}
                          </div>
                          {row.linkedDeliveryId && (
                            <button
                              type="button"
                              onClick={() => onViewDeliveryBatch(row.linkedDeliveryBatch || row.batch)}
                              className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700 hover:text-emerald-900 hover:underline cursor-pointer"
                              title={`Jump to Delivery record for ${row.linkedDeliveryBatch || row.batch}`}
                            >
                              <span>
                                View Delivery ({row.linkedDeliveryStatus}
                                {row.linkedDeliveryBatch && row.linkedDeliveryBatch !== row.batch
                                  ? ` · ${row.linkedDeliveryBatch}`
                                  : ''})
                              </span>
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                          )}
                        </td>

                        <td className="py-2.5 px-2.5 whitespace-nowrap">
                          <div className="font-mono text-slate-700">
                            {row.batchDeliveryDate || <span className="text-slate-400">—</span>}
                          </div>
                          {row.isOverdue && (
                            <span className="inline-block mt-0.5 text-[9.5px] font-bold px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 border border-rose-200">
                              Overdue {row.daysOverdue}d
                            </span>
                          )}
                          {row.isDueToday && (
                            <span className="inline-block mt-0.5 text-[9.5px] font-bold px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 border border-amber-200">
                              Due Today
                            </span>
                          )}
                          {row.isDueSoon && (
                            <span className="inline-block mt-0.5 text-[9.5px] font-bold px-1.5 py-0.2 rounded bg-sky-100 text-sky-800 border border-sky-200">
                              Due in {Math.abs(row.daysOverdue)}d
                            </span>
                          )}
                        </td>

                        <td className="py-2.5 px-2.5 font-mono font-semibold text-slate-800 whitespace-nowrap">
                          {row.knittingPo}
                        </td>

                        <td className="py-2.5 px-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {row.yarnLot || '-'}
                        </td>

                        <td className="py-2.5 px-2.5 text-center font-semibold text-slate-800">
                          {row.rollQty}
                        </td>

                        <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                          <div className="font-mono font-black text-slate-900">
                            {row.kgQty.toLocaleString('en-US', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </div>
                          {row.status === 'Partial' && !row.isCancelled && (
                            <div className="text-[9.5px] font-mono text-blue-700 font-semibold">
                              Bal: {row.balanceKg.toFixed(1)} · Del: {row.deliveredKg.toFixed(1)}
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 px-2.5 whitespace-nowrap">
                          <div className="font-mono text-slate-700">{row.receiveDate}</div>
                          <div className="text-[10px] text-slate-400">{row.receivedBy}</div>
                        </td>

                        <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                          {row.isCancelled ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-black bg-rose-50 text-rose-800 border border-rose-300">
                              <Ban className="w-3 h-3 text-rose-600" />
                              <span>CANCELLED</span>
                            </span>
                          ) : row.status === 'Partial' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                              <span>Partial</span>
                            </span>
                          ) : row.status === 'Delivered' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300">
                              <span>Delivered</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-bold bg-amber-50 text-amber-800 border border-amber-300">
                              <span>In Stock</span>
                            </span>
                          )}
                        </td>

                        <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                          {row.isCancelled || row.balanceKg <= 0.005 ? (
                            <span className="text-slate-400 font-mono">—</span>
                          ) : (
                            <span
                              className={`inline-block px-2 py-0.5 rounded border font-mono font-bold text-[10.5px] ${ageBadgeClass}`}
                            >
                              {row.ageDays}d
                            </span>
                          )}
                        </td>

                        <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setDuplicatingReceive(null);
                                setEditingReceive(row);
                                setIsEntryModalOpen(true);
                              }}
                              className="p-1 rounded text-slate-600 hover:text-blue-700 hover:bg-blue-50 cursor-pointer"
                              title="Edit Receive"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setEditingReceive(null);
                                setDuplicatingReceive(row);
                                setIsEntryModalOpen(true);
                              }}
                              className="p-1 rounded text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                              title="Duplicate Receive Row"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => handleToggleCancel(row)}
                              className={`p-1 rounded cursor-pointer ${
                                row.isCancelled
                                  ? 'text-emerald-700 hover:bg-emerald-50'
                                  : 'text-amber-600 hover:bg-amber-50'
                              }`}
                              title={row.isCancelled ? 'Activate Receive Row' : 'Cancel Receive Row'}
                            >
                              {row.isCancelled ? (
                                <RotateCcw className="w-3.5 h-3.5" />
                              ) : (
                                <Ban className="w-3.5 h-3.5" />
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => setDeleteTarget(row)}
                              className="p-1 rounded text-red-500 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                              title="Delete Receive Row"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Footer */}
        <div className="p-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div>
            Showing <strong className="text-slate-900">{sortedRows.length}</strong> of{' '}
            <strong className="text-slate-900">{receives.length}</strong> receive rows
          </div>
          <div className="flex items-center gap-3 text-[11px]">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded bg-rose-200 border border-rose-300" />
              Overdue vs Plan
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded bg-amber-200 border border-amber-300" />
              In Stock &gt; 30d
            </span>
          </div>
        </div>
      </div>

      {/* Add / Edit / Duplicate Receive Modal */}
      <ReceiveEntryModal
        isOpen={isEntryModalOpen}
        onClose={() => {
          setIsEntryModalOpen(false);
          setEditingReceive(null);
          setDuplicatingReceive(null);
        }}
        onSave={handleSaveEntry}
        existingReceives={receives}
        deliveries={deliveries}
        editRecord={editingReceive}
        duplicateFrom={duplicatingReceive}
        currentUser={currentUser}
      />

      {/* Bulk Stock / Opening Stock Upload Modal */}
      <OpeningStockImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        currentUser={currentUser}
        deliveries={deliveries}
        onImportRows={onImportOpeningStock}
        onBulkUpload={onBulkUploadStock}
      />

      {/* Bulk Receive Edit Modal */}
      <BulkReceiveModifyModal
        isOpen={isBulkModifyOpen}
        onClose={() => setIsBulkModifyOpen(false)}
        selectedReceives={selectedReceivesList}
        allReceives={receives}
        onApplyBulkUpdate={async patches => {
          const res = await onBulkUpdateReceives(patches);
          if (res.success) {
            setSelectedIds(new Set());
            showToast(
              'success',
              `Bulk updated ${res.updatedCount ?? selectedReceivesList.length} receive row(s).`
            );
          }
          return res;
        }}
      />

      {/* Single Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-red-200 w-full max-w-md overflow-hidden">
            <div className="bg-red-700 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-red-100" />
                <h3 className="font-bold text-sm">Delete Receive Entry</h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs text-slate-700">
              <p>Permanently remove this receive record from the ledger?</p>
              <div className="p-3 rounded bg-slate-50 border border-slate-200 font-mono text-[11px] space-y-1">
                <div>
                  SL #{deleteTarget.sl} · Grade {deleteTarget.grade}
                </div>
                <div className="font-bold text-red-700">
                  Batch {deleteTarget.batch} · PO {deleteTarget.knittingPo}
                </div>
                <div>
                  {deleteTarget.rollQty} Rolls · {deleteTarget.kgQty} KG ({deleteTarget.receiveDate})
                </div>
              </div>
            </div>
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSingleDelete}
                className="px-4 py-2 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Delete Confirmation Modal */}
      {isConfirmBulkDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-red-200 w-full max-w-md overflow-hidden">
            <div className="bg-red-600 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-red-100" />
                <h3 className="font-bold text-sm">Confirm Bulk Delete</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsConfirmBulkDelete(false)}
                className="text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 text-xs text-slate-700 space-y-2">
              <p className="font-semibold text-slate-900">
                Permanently delete <span className="text-red-600 font-bold">{selectedIds.size}</span>{' '}
                selected receive row(s)?
              </p>
              <p className="text-slate-500">This action cannot be undone.</p>
            </div>
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsConfirmBulkDelete(false)}
                className="px-3.5 py-2 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmBulkDelete}
                className="px-4 py-2 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
              >
                Delete ({selectedIds.size})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
