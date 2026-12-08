import React, { useState, useMemo, useEffect } from 'react';
import {
  DeliveryRecord,
  ReceiveRecord,
  UploadTransaction,
  UserRole,
  DateFilter,
  AdminExportType,
  DeliveryPriority,
} from '../types';
import { DateFilterRow } from './DateFilterRow';
import { exportToExcel } from '../services/exportService';
import { formatDateToYYYYMMDD, extractRecordDate, getDefault7DayRange } from '../services/storage';
import { computeStockPosition } from '../services/stockService';
import {
  getDeliveryGradeLabel,
  isSampleDelivery,
  matchesDeliverySearch,
  resolveDeliveryGrade,
} from '../services/receiveValidation';
import { LoginDashboardCharts } from './LoginDashboardCharts';
import { ReceivingManagement } from './ReceivingManagement';
import { StockAnalysis } from './StockAnalysis';
import type { ReceiveFormPayload } from './ReceiveEntryModal';
import type { BulkUploadStockRequest, BulkUploadStockResponse } from '../services/storage';
import {
  Plus,
  FileText,
  Download,
  Search,
  XCircle,
  Pencil,
  Trash2,
  CheckCircle,
  RotateCcw,
  User,
  ChevronDown,
  Clock,
  Filter,
  Camera,
  Image as ImageIcon,
  Lock,
  X,
  AlertTriangle,
  Building2,
  PauseCircle,
  Users,
  Ban,
  Layers,
  CheckSquare,
  BarChart3,
  TrendingUp,
  Activity,
  Calendar,
  Truck,
  PackagePlus,
  Warehouse,
  ClipboardPaste,
} from 'lucide-react';
import { BulkBatchModifyModal } from './BulkBatchModifyModal';
import { PublicDashboard, formatWeightDisplay } from './PublicDashboard';

type AdminWorkspaceTab = 'delivery' | 'receiving' | 'stock';

function parseHashToTab(hash: string): AdminWorkspaceTab {
  const clean = (hash || '').replace(/^#/, '').toLowerCase();
  if (clean === 'receiving') return 'receiving';
  if (clean === 'stock') return 'stock';
  return 'delivery';
}

interface AuthenticatedWorkspaceProps {
  currentRole: UserRole;
  currentUser?: string;
  records: DeliveryRecord[];
  receives?: ReceiveRecord[];
  uploadTransactions?: UploadTransaction[];
  receivesLoading?: boolean;
  dateFilter: DateFilter;
  onFilterChange: (filter: DateFilter) => void;
  onOpenNewEntry: () => void;
  onOpenPlImport?: () => void;
  onEditRecord: (record: DeliveryRecord) => void;
  onOpenDailyReport: () => void;
  onRequestDelete: (record: DeliveryRecord) => void;
  onBulkDeleteRecords?: (recordIds: string[]) => void;
  onBulkDeliverRecords?: (recordIds: string[]) => void;
  onToggleStatus: (record: DeliveryRecord) => void;
  onSaveRecord?: (record: DeliveryRecord) => void;
  onBulkAddRecords?: (records: DeliveryRecord[]) => void;
  onBulkUpdateRecords?: (records: DeliveryRecord[]) => void;
  companyName?: string;
  onOpenAdminBranding?: () => void;
  onUpdateCompanyName?: (name: string) => void;
  onOpenManpower?: () => void;
  onToggleCancelBatch?: (recordId: string, cancel: boolean, reason?: string) => void;
  onOpenAdminCancelled?: () => void;
  onOpenAdminHolidays?: () => void;
  holidaysCount?: number;
  onAddReceive?: (
    payload: ReceiveFormPayload
  ) => Promise<{ success: boolean; warning?: string; error?: string }>;
  onUpdateReceive?: (
    id: string,
    updates: Partial<ReceiveRecord>,
    expectedVersion?: number
  ) => Promise<{ success: boolean; error?: string }>;
  onBulkDeleteReceives?: (ids: string[]) => Promise<boolean>;
  onBulkUpdateReceives?: (
    patches: { ids: string[]; updates: Partial<ReceiveRecord> }[]
  ) => Promise<{ success: boolean; updatedCount?: number; error?: string }>;
  onImportOpeningStock?: (rows: unknown[]) => Promise<{
    success: boolean;
    addedCount?: number;
    mergedCount?: number;
    rejectedCount?: number;
    rejected?: { rowIndex: number; batch: string; reason: string }[];
    error?: string;
  }>;
  onBulkUploadStock?: (payload: BulkUploadStockRequest) => Promise<BulkUploadStockResponse>;
}

export const AuthenticatedWorkspace: React.FC<AuthenticatedWorkspaceProps> = ({
  companyName,
  onOpenAdminBranding,
  onUpdateCompanyName,
  currentRole,
  currentUser = 'Admin',
  records,
  receives = [],
  uploadTransactions = [],
  receivesLoading = false,
  dateFilter,
  onFilterChange,
  onOpenNewEntry,
  onOpenPlImport,
  onEditRecord,
  onOpenDailyReport,
  onRequestDelete,
  onBulkDeleteRecords,
  onBulkDeliverRecords,
  onToggleStatus,
  onSaveRecord,
  onBulkAddRecords,
  onBulkUpdateRecords,
  onOpenManpower,
  onToggleCancelBatch,
  onOpenAdminCancelled,
  onOpenAdminHolidays,
  holidaysCount,
  onAddReceive,
  onUpdateReceive,
  onBulkDeleteReceives,
  onBulkUpdateReceives,
  onImportOpeningStock,
  onBulkUploadStock,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<'All' | 'Regular' | 'High' | 'Hold'>('All');
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [viewScope, setViewScope] = useState<'active_daily' | 'all'>('active_daily');
  const [editorScope, setEditorScope] = useState<'all_daily' | 'yesterday_pending' | 'today_received' | 'today_delivered'>('all_daily');
  const [statusToast, setStatusToast] = useState<{ batch: string; status: string } | null>(null);
  const [isEditingCompanyName, setIsEditingCompanyName] = useState(false);
  const [companyNameDraft, setCompanyNameDraft] = useState(companyName || 'TPL');
  const [isAnalyticsOpen, setIsAnalyticsOpen] = useState(true);
  const [activeAdminTab, setActiveAdminTab] = useState<AdminWorkspaceTab>(() =>
    typeof window !== 'undefined' ? parseHashToTab(window.location.hash) : 'delivery'
  );

  useEffect(() => {
    setCompanyNameDraft(companyName || 'TPL');
  }, [companyName]);

  const isAdmin = currentRole === 'admin';
  const todayStr = useMemo(() => formatDateToYYYYMMDD(new Date()), []);

  // Sync Admin workspace tab with URL hash (#delivery, #receiving, #stock)
  useEffect(() => {
    if (!isAdmin) return;
    const handleHashChange = () => {
      setActiveAdminTab(parseHashToTab(window.location.hash));
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, [isAdmin]);

  const switchAdminTab = (tab: AdminWorkspaceTab) => {
    setActiveAdminTab(tab);
    if (typeof window !== 'undefined') {
      const targetHash = `#${tab}`;
      if (window.location.hash !== targetHash) {
        window.history.replaceState(null, '', targetHash);
      }
    }
  };

  const handleViewDeliveryFromReceive = (batchCode: string) => {
    setSearchTerm(batchCode);
    setPriorityFilter('All');
    setViewScope('all');
    onFilterChange({ startDate: '', endDate: '', isFiltered: false });
    switchAdminTab('delivery');
  };

  const liveStockSummary = useMemo(() => {
    if (!isAdmin) return null;
    return computeStockPosition(receives, records, todayStr);
  }, [isAdmin, receives, records, todayStr]);

  // Admin workspace defaults to 7 calendar days; Editor workspace focuses on active daily workload
  useEffect(() => {
    if (isAdmin) {
      if (!dateFilter.isFiltered || !dateFilter.startDate || !dateFilter.endDate) {
        const range = getDefault7DayRange();
        onFilterChange({
          startDate: range.startDate,
          endDate: range.endDate,
          isFiltered: true,
        });
      }
    }
  }, [isAdmin]);

  // Hidden keyboard shortcut for Admin Manpower: Alt+Shift+M or Ctrl+Alt+M (free in Firefox)
  useEffect(() => {
    if (!isAdmin || !onOpenManpower) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }

      const isMKey = e.key === 'm' || e.key === 'M' || e.code === 'KeyM';
      const isCtrlAltM = (e.ctrlKey || e.metaKey) && e.altKey && isMKey;
      const isAltShiftM = e.altKey && e.shiftKey && isMKey;

      if (isCtrlAltM || isAltShiftM) {
        e.preventDefault();
        onOpenManpower();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAdmin, onOpenManpower]);

  // Multi-select bulk actions state (Admin only)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isConfirmingBulkDelete, setIsConfirmingBulkDelete] = useState(false);
  const [isBulkModifyModalOpen, setIsBulkModifyModalOpen] = useState(false);

  // Requisition Image Preview Modal state (Admin only access for best quality view & download)
  const [previewImageRecord, setPreviewImageRecord] = useState<DeliveryRecord | null>(null);

  // Quick workload counts & weights for today & staging queue
  const workloadMetrics = useMemo(() => {
    let todayReceived = 0;
    let todayReceivedKg = 0;
    let todayDelivered = 0;
    let todayDeliveredKg = 0;
    let previousPending = 0;
    let previousPendingKg = 0;
    let totalPending = 0;
    let totalPendingKg = 0;

    records.forEach(r => {
      const recDate = extractRecordDate(r.receivedAt || r.createdAt);
      const delDate = extractRecordDate(r.deliveredAt || '');
      const kg = r.kgQty || 0;

      if (recDate === todayStr) {
        todayReceived++;
        todayReceivedKg += kg;
      }
      if (r.status === 'Delivered' && delDate === todayStr) {
        todayDelivered++;
        todayDeliveredKg += kg;
      }
      // Cancelled batches do not count in pending
      if (r.status === 'Pending' && !r.isCancelled) {
        totalPending++;
        totalPendingKg += kg;
        if (recDate && recDate < todayStr) {
          previousPending++;
          previousPendingKg += kg;
        }
      }
    });

    return {
      todayReceived,
      todayReceivedKg,
      todayDelivered,
      todayDeliveredKg,
      previousPending,
      previousPendingKg,
      totalPending,
      totalPendingKg,
    };
  }, [records, todayStr]);

  // Filter records based on role:
  // FOR EDITOR: Strictly show yesterday's pending, today's received, and today's delivered (no multi-month / historical clutter)
  // FOR ADMIN: Show all records as it is, subject to date filter (7 days default), search, priority
  const filteredRecords = useMemo(() => {
    const cleanSearch = searchTerm.trim().toLowerCase();

    // 1. EDITOR DASHBOARD (Operational view: only yesterday's pending and today's receive / pending delivery)
    if (!isAdmin) {
      return records.filter(r => {
        if (priorityFilter !== 'All') {
          const itemPriority = r.priority || 'Regular';
          if (itemPriority !== priorityFilter) return false;
        }

        if (cleanSearch && !matchesDeliverySearch(r, cleanSearch, false)) {
          return false;
        }

        const recDate = extractRecordDate(r.receivedAt || r.createdAt);
        const delDate = extractRecordDate(r.deliveredAt || '');

        const isTodayReceived = recDate === todayStr;
        const isPreviousPending = r.status === 'Pending' && !r.isCancelled && Boolean(recDate && recDate < todayStr);
        const isDeliveredToday = r.status === 'Delivered' && delDate === todayStr;

        if (editorScope === 'yesterday_pending') {
          return isPreviousPending;
        }
        if (editorScope === 'today_received') {
          return isTodayReceived;
        }
        if (editorScope === 'today_delivered') {
          return isDeliveredToday;
        }

        // Default 'all_daily': only show yesterday's pending and today receive pending delivery
        return isTodayReceived || isPreviousPending || isDeliveredToday;
      });
    }

    // 2. ADMIN DASHBOARD (Complete enterprise database view with full date filtering & historical data)
    return records.filter(r => {
      // Priority filter: All | Regular | High | Hold
      if (priorityFilter !== 'All') {
        const itemPriority = r.priority || 'Regular';
        if (itemPriority !== priorityFilter) return false;
      }

      // Search matching Development, Batch, Customer, Sales Order, Color, Grade, or Linked PO/Yarn Lot
      if (cleanSearch && !matchesDeliverySearch(r, cleanSearch, true)) {
        return false;
      }

      const recDate = extractRecordDate(r.receivedAt || r.createdAt);
      const delDate = extractRecordDate(r.deliveredAt || '');

      // When date filter is NOT active (e.g. user clicked Clear), SHOW ALL RECORDS
      if (!dateFilter.isFiltered) {
        return true;
      }

      // When date filter is active:
      if (r.status === 'Delivered') {
        if (dateFilter.startDate && delDate && delDate < dateFilter.startDate) return false;
        if (dateFilter.endDate && delDate && delDate > dateFilter.endDate) return false;
      } else {
        if (dateFilter.endDate && recDate && recDate > dateFilter.endDate) return false;
      }

      return true;
    });
  }, [records, searchTerm, priorityFilter, dateFilter, todayStr, isAdmin, editorScope]);

  // Handle DateFilterRow changes: when user clears dateFilter, automatically set viewScope to 'all' so all data displays
  const handleFilterChangeWrapper = (newFilter: DateFilter) => {
    if (!newFilter.isFiltered) {
      setViewScope('all');
    }
    onFilterChange(newFilter);
  };

  // Clear search and date filter: MUST show ALL data
  const handleClearAll = () => {
    setSearchTerm('');
    setPriorityFilter('All');
    setViewScope('all');
    onFilterChange({
      startDate: '',
      endDate: '',
      isFiltered: false,
    });
  };

  // Status toggle wrapper with feedback toast
  const handleStatusToggle = (rec: DeliveryRecord) => {
    onToggleStatus(rec);
    const nextStatus = rec.status === 'Delivered' ? 'Pending' : 'Delivered';
    setStatusToast({ batch: rec.batch, status: nextStatus });
    setTimeout(() => setStatusToast(null), 3500);
  };

  // Admin Excel Export handler
  const handleAdminExport = (type: AdminExportType) => {
    if (!isAdmin) {
      alert('Unauthorized: Excel export is restricted to Admin users.');
      return;
    }
    exportToExcel(filteredRecords, type, dateFilter);
    setShowExportMenu(false);
  };

  // Sort records: Pending on top (first), then Delivered in descending delivery timing (newest delivered first)
  const sortedRecords = useMemo(() => {
    return [...filteredRecords].sort((a, b) => {
      // 1. Pending items always on top
      const aIsPending = a.status === 'Pending';
      const bIsPending = b.status === 'Pending';

      if (aIsPending && !bIsPending) return -1;
      if (!aIsPending && bIsPending) return 1;

      // 2. Both are Pending: High priority first, then received timing / SL descending
      if (aIsPending && bIsPending) {
        const priorityOrder: Record<string, number> = { High: 0, Regular: 1, Hold: 2 };
        const pA = priorityOrder[a.priority || 'Regular'] ?? 1;
        const pB = priorityOrder[b.priority || 'Regular'] ?? 1;
        if (pA !== pB) return pA - pB;

        const timeA = a.receivedAt || a.createdAt || '';
        const timeB = b.receivedAt || b.createdAt || '';
        if (timeA !== timeB) return timeB.localeCompare(timeA);
        return (b.sl || 0) - (a.sl || 0);
      }

      // 3. Both are Delivered: sort by deliveredAt descending timing (newest delivery first)
      const delTimeA = a.deliveredAt || a.receivedAt || a.createdAt || '';
      const delTimeB = b.deliveredAt || b.receivedAt || b.createdAt || '';
      if (delTimeA !== delTimeB) {
        return delTimeB.localeCompare(delTimeA);
      }
      return (b.sl || 0) - (a.sl || 0);
    });
  }, [filteredRecords]);

  // Multi-selection handlers for all records on single page
  const toggleSelectId = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const toggleSelectAllVisible = () => {
    const allSelected = sortedRecords.length > 0 && sortedRecords.every(r => selectedIds.has(r.id));
    const next = new Set(selectedIds);
    if (allSelected) {
      sortedRecords.forEach(r => next.delete(r.id));
    } else {
      sortedRecords.forEach(r => next.add(r.id));
    }
    setSelectedIds(next);
  };

  const handleBulkDeleteConfirm = () => {
    if (selectedIds.size === 0) return;
    if (onBulkDeleteRecords) {
      onBulkDeleteRecords(Array.from(selectedIds));
    }
    setSelectedIds(new Set());
    setIsConfirmingBulkDelete(false);
  };

  const handleBulkDeliverConfirm = () => {
    if (selectedIds.size === 0) return;
    if (onBulkDeliverRecords) {
      onBulkDeliverRecords(Array.from(selectedIds));
    }
    setSelectedIds(new Set());
  };

  // Download high-resolution requisition slip image with exact filename: [Batch]_[Development]_[Delivery Date].[file type]
  const handleDownloadSlipImage = (rec: DeliveryRecord) => {
    if (!rec.requisitionImage) return;
    const fileExt = (rec.requisitionImageMimeType?.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
    const safeDate = extractRecordDate(rec.deliveredAt || rec.receivedAt || rec.createdAt) || 'date';
    const cleanBatch = (rec.batch || 'BATCH').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const cleanDev = (rec.development || 'DEV').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const filename = `${cleanBatch}_${cleanDev}_${safeDate}.${fileExt}`;

    const link = document.createElement('a');
    link.href = rec.requisitionImage;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Immediate Priority Change Handler (Regular, High, Hold)
  const handlePriorityChange = (rec: DeliveryRecord, newPriority: DeliveryPriority) => {
    const updated: DeliveryRecord = { ...rec, priority: newPriority };
    if (onSaveRecord) {
      onSaveRecord(updated);
    }
    setStatusToast({
      batch: rec.batch,
      status: `Priority set to ${newPriority}`,
    });
  };

  // Additional Admin/Editor Analytics: Priority Fulfillment & Order Type Distribution
  const renderPriorityAndOrderTypeAnalytics = () => {
    let highDelKg = 0, highPendKg = 0, highDelBatches = 0, highPendBatches = 0;
    let regDelKg = 0, regPendKg = 0, regDelBatches = 0, regPendBatches = 0;
    let holdKg = 0, holdBatches = 0;
    let bulkDelKg = 0, bulkPendKg = 0, bulkBatches = 0;
    let sampleDelKg = 0, samplePendKg = 0, sampleBatches = 0;

    filteredRecords.forEach(r => {
      const kg = r.kgQty || 0;
      const isDel = r.status === 'Delivered';

      if (r.priority === 'High') {
        if (isDel) {
          highDelKg += kg;
          highDelBatches += 1;
        } else {
          highPendKg += kg;
          highPendBatches += 1;
        }
      } else if (r.priority === 'Hold') {
        holdKg += kg;
        holdBatches += 1;
      } else {
        if (isDel) {
          regDelKg += kg;
          regDelBatches += 1;
        } else {
          regPendKg += kg;
          regPendBatches += 1;
        }
      }

      if (isSampleDelivery(r)) {
        sampleBatches += 1;
        if (isDel) sampleDelKg += kg;
        else samplePendKg += kg;
      } else {
        bulkBatches += 1;
        if (isDel) bulkDelKg += kg;
        else bulkPendKg += kg;
      }
    });

    const highTotalKg = highDelKg + highPendKg;
    const highPct = highTotalKg > 0 ? Math.round((highDelKg / highTotalKg) * 100) : 0;
    const regTotalKg = regDelKg + regPendKg;
    const regPct = regTotalKg > 0 ? Math.round((regDelKg / regTotalKg) * 100) : 0;
    const totalOrderKg = bulkDelKg + bulkPendKg + sampleDelKg + samplePendKg;
    const bulkPct = totalOrderKg > 0 ? Math.round(((bulkDelKg + bulkPendKg) / totalOrderKg) * 100) : 0;
    const samplePct = totalOrderKg > 0 ? Math.round(((sampleDelKg + samplePendKg) / totalOrderKg) * 100) : 0;

    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4">
        {/* Priority Fulfillment Velocity */}
        <div className="bg-white rounded-lg border border-slate-200 p-4 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100 mb-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#04342c]" />
              <h3 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                Priority Fulfillment Velocity
              </h3>
            </div>
            <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
              {filteredRecords.length} Active Batches
            </span>
          </div>

          <div className="space-y-3">
            {/* High Priority */}
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="font-bold text-rose-700 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-rose-600" />
                  High Priority ({highDelBatches + highPendBatches} Batches)
                </span>
                <span className="font-mono font-bold text-slate-800">
                  {formatWeightDisplay(highDelKg, true)} / {formatWeightDisplay(highTotalKg, true)} ({highPct}%)
                </span>
              </div>
              <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden border border-slate-200">
                <div className="bg-rose-600 h-full rounded-full transition-all duration-300" style={{ width: `${highPct}%` }} />
              </div>
            </div>

            {/* Regular Priority */}
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="font-bold text-[#04342c] flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-600" />
                  Regular Priority ({regDelBatches + regPendBatches} Batches)
                </span>
                <span className="font-mono font-bold text-slate-800">
                  {formatWeightDisplay(regDelKg, true)} / {formatWeightDisplay(regTotalKg, true)} ({regPct}%)
                </span>
              </div>
              <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden border border-slate-200">
                <div className="bg-emerald-600 h-full rounded-full transition-all duration-300" style={{ width: `${regPct}%` }} />
              </div>
            </div>

            {/* Hold Batches */}
            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
              <span className="font-bold text-orange-700 flex items-center gap-1.5">
                <PauseCircle className="w-3.5 h-3.5 text-orange-600" />
                Hold Stage Batches
              </span>
              <span className="font-mono font-bold text-orange-900 bg-orange-50 px-2 py-0.5 rounded border border-orange-200">
                {holdBatches} Batches · {formatWeightDisplay(holdKg, true)}
              </span>
            </div>
          </div>
        </div>

        {/* Order Type Distribution (Bulk vs Sample) */}
        <div className="bg-white rounded-lg border border-slate-200 p-4 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100 mb-3">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#04342c]" />
              <h3 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                Order Type Distribution
              </h3>
            </div>
            <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
              Bulk vs Sample
            </span>
          </div>

          <div className="space-y-3">
            {/* Bulk Orders */}
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="font-bold text-indigo-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-indigo-600" />
                  Bulk Production ({bulkBatches} Batches · {bulkPct}%)
                </span>
                <span className="font-mono font-bold text-slate-800">
                  {formatWeightDisplay(bulkDelKg + bulkPendKg, true)}
                </span>
              </div>
              <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden border border-slate-200">
                <div className="bg-indigo-600 h-full rounded-full transition-all duration-300" style={{ width: `${bulkPct}%` }} />
              </div>
              <div className="flex items-center justify-between text-[10.5px] text-slate-500 mt-0.5">
                <span>Delivered: {formatWeightDisplay(bulkDelKg, true)}</span>
                <span>Pending: {formatWeightDisplay(bulkPendKg, true)}</span>
              </div>
            </div>

            {/* Sample Orders */}
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="font-bold text-purple-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-purple-600" />
                  Sample / R&D ({sampleBatches} Batches · {samplePct}%)
                </span>
                <span className="font-mono font-bold text-slate-800">
                  {formatWeightDisplay(sampleDelKg + samplePendKg, true)}
                </span>
              </div>
              <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden border border-slate-200">
                <div className="bg-purple-600 h-full rounded-full transition-all duration-300" style={{ width: `${samplePct}%` }} />
              </div>
              <div className="flex items-center justify-between text-[10.5px] text-slate-500 mt-0.5">
                <span>Delivered: {formatWeightDisplay(sampleDelKg, true)}</span>
                <span>Pending: {formatWeightDisplay(samplePendKg, true)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* ADMIN-ONLY TOP-LEVEL MODULE TAB BAR: [ Delivery ] [ Receiving ] [ Stock & Aging ] */}
      {isAdmin && (
        <div
          role="tablist"
          aria-label="Admin Lifecycle Modules"
          className="bg-white rounded-lg border border-slate-200 p-1.5 shadow-2xs flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              role="tab"
              aria-selected={activeAdminTab === 'delivery'}
              onClick={() => switchAdminTab('delivery')}
              className={`flex items-center gap-2 px-4 py-2 rounded-md text-xs font-extrabold uppercase tracking-wider transition-all cursor-pointer ${
                activeAdminTab === 'delivery'
                  ? 'bg-[#04342c] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Truck className="w-4 h-4" />
              <span>Delivery</span>
              <span
                className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                  activeAdminTab === 'delivery'
                    ? 'bg-emerald-700 text-emerald-100'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {records.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeAdminTab === 'receiving'}
              onClick={() => switchAdminTab('receiving')}
              className={`flex items-center gap-2 px-4 py-2 rounded-md text-xs font-extrabold uppercase tracking-wider transition-all cursor-pointer ${
                activeAdminTab === 'receiving'
                  ? 'bg-[#04342c] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <PackagePlus className="w-4 h-4" />
              <span>Receiving</span>
              <span
                className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                  activeAdminTab === 'receiving'
                    ? 'bg-emerald-700 text-emerald-100'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {receives.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeAdminTab === 'stock'}
              onClick={() => switchAdminTab('stock')}
              className={`flex items-center gap-2 px-4 py-2 rounded-md text-xs font-extrabold uppercase tracking-wider transition-all cursor-pointer ${
                activeAdminTab === 'stock'
                  ? 'bg-[#04342c] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Warehouse className="w-4 h-4" />
              <span>Stock &amp; Aging</span>
              {liveStockSummary && (
                <span
                  className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                    activeAdminTab === 'stock'
                      ? 'bg-emerald-700 text-emerald-100'
                      : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  }`}
                >
                  {formatWeightDisplay(liveStockSummary.closingKg)}
                </span>
              )}
            </button>
          </div>

          <div className="text-[11px] font-semibold text-slate-500 px-2 hidden md:block">
            Lifecycle: Receive &rarr; Stock &rarr; Delivery
          </div>
        </div>
      )}

      {isAdmin && activeAdminTab === 'receiving' && onAddReceive && onUpdateReceive && onBulkDeleteReceives && onBulkUpdateReceives && onImportOpeningStock ? (
        <ReceivingManagement
          receives={receives}
          deliveries={records}
          uploadTransactions={uploadTransactions}
          currentUser={currentUser}
          companyName={companyName || 'TPL'}
          isLoading={receivesLoading}
          onAddReceive={onAddReceive}
          onUpdateReceive={onUpdateReceive}
          onBulkDeleteReceives={onBulkDeleteReceives}
          onBulkUpdateReceives={onBulkUpdateReceives}
          onImportOpeningStock={onImportOpeningStock}
          onBulkUploadStock={onBulkUploadStock}
          onViewDeliveryBatch={handleViewDeliveryFromReceive}
        />
      ) : isAdmin && activeAdminTab === 'stock' ? (
        <StockAnalysis
          receives={receives}
          deliveries={records}
          companyName={companyName || 'TPL'}
          onNavigateToReceiving={() => switchAdminTab('receiving')}
          onViewDeliveryBatch={handleViewDeliveryFromReceive}
        />
      ) : (
        <>
      {/* 1. Header Row: Company Name, Daily Report, Add Data (+ Form Popup) & Export */}
      <div className="bg-white rounded-lg border border-slate-200 p-4 sm:p-5 shadow-2xs flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
            <span className="font-extrabold text-[#04342c] bg-emerald-50 text-[11px] px-2.5 py-0.5 rounded border border-emerald-200 shadow-2xs">
              {companyName || 'TPL'}
            </span>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setIsEditingCompanyName(true)}
                className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-slate-600 hover:text-[#04342c] bg-slate-100 hover:bg-slate-200 px-2.5 py-0.5 rounded transition-colors cursor-pointer border border-slate-200 shadow-2xs"
                title="Change Company / Factory Name"
              >
                <Pencil className="w-2.5 h-2.5 text-[#04342c]" />
                <span>Edit Company Name</span>
              </button>
            )}
          </div>
          <h1 className="text-base sm:text-lg font-black text-[#04342c] uppercase tracking-wide">
            Delivery Management Workspace
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Daily Report Download Button (End of day) */}
          <button
            onClick={onOpenDailyReport}
            className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold transition-all shadow-2xs"
          >
            <FileText className="w-4 h-4 text-[#04342c]" />
            <span>Daily Report</span>
          </button>

          {/* Add Data Button (Opens Entry Popup Modal) */}
          <button
            onClick={onOpenNewEntry}
            className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-[#04342c] text-white hover:bg-[#032620] text-xs font-bold transition-all shadow-xs cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4 text-emerald-300" />
            <span>Add Data</span>
          </button>

          {/* Import from PL Tracker Button */}
          {onOpenPlImport && (
            <button
              type="button"
              onClick={onOpenPlImport}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-xs font-bold transition-all shadow-2xs cursor-pointer whitespace-nowrap shrink-0"
              title="Paste link, JSON, or rows from external PL Tracker app"
            >
              <ClipboardPaste className="w-4 h-4 text-indigo-700" />
              <span>Import from PL</span>
            </button>
          )}

          {/* Bulk Modify Batches Button (Admin: Screen 1 filter & select, Screen 2 bulk modify customer/colors) */}
          {isAdmin && (
            <button
              onClick={() => setIsBulkModifyModalOpen(true)}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold transition-all shadow-xs cursor-pointer"
              title="Bulk filter, select and modify batch information (Customer, Colors, Development)"
            >
              <Layers className="w-4 h-4 text-indigo-200" />
              <span>Bulk Modify Info</span>
            </button>
          )}

          {/* Holidays & Calendar Notes Button for Admin */}
          {isAdmin && onOpenAdminHolidays && (
            <button
              onClick={onOpenAdminHolidays}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold transition-all shadow-2xs cursor-pointer"
              title="Manage holidays and short comments shown on calendar"
            >
              <Calendar className="w-4 h-4 text-amber-700" />
              <span>Holidays {holidaysCount !== undefined && holidaysCount > 0 ? `(${holidaysCount})` : ''}</span>
            </button>
          )}




          {/* Admin-only Excel Export Dropdown */}
          {isAdmin && (
            <div className="relative">
              <button
                onClick={() => setShowExportMenu(!showExportMenu)}
                className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md bg-emerald-800 text-white hover:bg-emerald-900 text-xs font-bold transition-all shadow-xs"
              >
                <Download className="w-4 h-4" />
                <span>Export</span>
                <ChevronDown className="w-3.5 h-3.5 text-emerald-300" />
              </button>

              {showExportMenu && (
                <div
                  className="absolute right-0 mt-2 w-64 bg-white rounded-lg shadow-xl border border-slate-200 py-1 z-50 text-xs animate-in fade-in duration-100"
                  onClick={() => setShowExportMenu(false)}
                >
                  <div className="px-3 py-1.5 bg-slate-50 font-bold text-slate-400 uppercase tracking-wider text-[10px] border-b border-slate-100">
                    Admin Excel Reports
                  </div>
                  <button
                    onClick={() => handleAdminExport('all')}
                    className="w-full text-left px-3 py-2 hover:bg-slate-50 font-medium text-slate-800 flex items-center justify-between"
                  >
                    <span>All Delivery Records</span>
                    <span className="text-[10px] text-slate-400">Complete</span>
                  </button>
                  <button
                    onClick={() => handleAdminExport('previous-day')}
                    className="w-full text-left px-3 py-2 hover:bg-slate-50 font-medium text-slate-800 flex items-center justify-between"
                  >
                    <span>Previous-Day Delivery</span>
                    <span className="text-[10px] text-slate-400">Yesterday</span>
                  </button>
                  <button
                    onClick={() => handleAdminExport('selected-date')}
                    className="w-full text-left px-3 py-2 hover:bg-slate-50 font-medium text-slate-800 flex items-center justify-between"
                  >
                    <span>Selected Date Range</span>
                    <span className="text-[10px] text-slate-400">Filtered</span>
                  </button>
                  <button
                    onClick={() => handleAdminExport('pending')}
                    className="w-full text-left px-3 py-2 hover:bg-slate-50 font-medium text-slate-800 flex items-center justify-between"
                  >
                    <span>Pending Batches</span>
                    <span className="text-[10px] text-slate-400">Staging</span>
                  </button>
                  <button
                    onClick={() => handleAdminExport('development-wise')}
                    className="w-full text-left px-3 py-2 hover:bg-slate-50 font-medium text-slate-800 flex items-center justify-between"
                  >
                    <span>Development-Wise Summary</span>
                    <span className="text-[10px] text-slate-400">Fabric</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 2. FOR ADMIN: Date Filter Row (Default: 7 calendar days with interactive search & historical access) */}
      {isAdmin && (
        <DateFilterRow
          filter={dateFilter}
          onFilterChange={handleFilterChangeWrapper}
          defaultMode="7days"
          records={records}
          searchQuery={searchTerm}
          onSearchQueryChange={setSearchTerm}
        />
      )}



      {/* 3. FOR ADMIN ONLY: Collapsible Analytics & Public Charts View */}
      {isAdmin && (
        <div className="bg-white rounded-lg border border-slate-200 shadow-2xs overflow-hidden transition-all">
          <button
            type="button"
            onClick={() => setIsAnalyticsOpen(!isAnalyticsOpen)}
            className="w-full px-4 py-3 bg-slate-50/90 hover:bg-slate-100 flex items-center justify-between border-b border-slate-200 transition-colors cursor-pointer select-none"
          >
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#04342c]" />
              <span className="text-xs font-black uppercase tracking-wider text-[#04342c]">
                Delivery Performance & Analytics Charts
              </span>
              <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-[#04342c] border border-emerald-300">
                {isAnalyticsOpen ? 'Charts Expanded' : 'Charts Collapsed'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-600 font-bold">
              <span>{isAnalyticsOpen ? 'Collapse Charts' : 'Expand Charts'}</span>
              <ChevronDown
                className={`w-4 h-4 text-slate-600 transition-transform duration-200 ${
                  isAnalyticsOpen ? 'rotate-180' : ''
                }`}
              />
            </div>
          </button>

          {isAnalyticsOpen && (
            <div className="p-4 bg-slate-50/40 space-y-4 animate-in fade-in duration-200">
              <PublicDashboard
                records={records}
                dateFilter={dateFilter}
                onFilterChange={onFilterChange}
                hideFilterRow={true}
                hideDataTable={true}
                extraCharts={
                  <div className="space-y-4">
                    <LoginDashboardCharts
                      records={records}
                      filteredRecords={filteredRecords}
                      dateFilter={dateFilter}
                    />
                    {renderPriorityAndOrderTypeAnalytics()}
                  </div>
                }
              />
            </div>
          )}
        </div>
      )}

      {/* 4. THE MAIN DATABASE VIEW */}
      <div className="bg-white rounded-lg border border-slate-200 shadow-2xs overflow-hidden flex flex-col">
        {/* Status Toast Alert */}
        {statusToast && (
          <div className="bg-emerald-600 text-white px-4 py-2.5 text-xs font-bold flex items-center justify-between animate-in slide-in-from-top-2 duration-150 shadow-sm">
            <div className="flex items-center gap-2">
              <CheckCircle className="w-4 h-4 text-emerald-200" />
              <span>
                Status updated: Batch <span className="font-mono underline">{statusToast.batch}</span> is now marked as{' '}
                <span className="uppercase tracking-wide font-black">{statusToast.status}</span>.
              </span>
            </div>
            <button
              onClick={() => setStatusToast(null)}
              className="text-white/80 hover:text-white font-bold text-xs cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* Compact Table Header Bar (Admin Only - Editor starts table directly below cards) */}
        {isAdmin && (
          <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
                Database Records ({filteredRecords.length})
              </span>
              {!dateFilter.isFiltered ? (
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-900 border border-blue-200">
                  All Historical Batches Shown
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-[#04342c] border border-emerald-200">
                  Filtered: {dateFilter.startDate || 'Any'} to {dateFilter.endDate || 'Any'}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                tabIndex={0}
                onClick={toggleSelectAllVisible}
                className="px-2.5 py-1 rounded bg-[#04342c] hover:bg-[#032620] text-white text-[11px] font-bold flex items-center gap-1.5 transition-all shadow-2xs cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#04342c] focus-visible:ring-offset-1"
                title="Select or deselect all currently filtered batches"
              >
                <CheckSquare className="w-3.5 h-3.5 text-emerald-300" />
                <span>
                  {sortedRecords.length > 0 && sortedRecords.every(r => selectedIds.has(r.id))
                    ? 'Deselect Filtered'
                    : `Select Filtered All (${sortedRecords.length})`}
                </span>
              </button>

              {/* Priority Filter */}
              <div className="flex items-center gap-1 shrink-0 bg-white border border-slate-200 rounded px-2 py-0.5 shadow-2xs focus-within:ring-2 focus-within:ring-[#04342c]">
                <span className="text-[10.5px] font-bold text-slate-600">Priority:</span>
                <select
                  tabIndex={0}
                  value={priorityFilter}
                  onChange={e => setPriorityFilter(e.target.value as any)}
                  aria-label="Filter records by priority"
                  className="text-xs bg-transparent font-semibold text-slate-800 focus:outline-hidden cursor-pointer"
                >
                  <option value="All">All</option>
                  <option value="Regular">Regular</option>
                  <option value="High">High</option>
                  <option value="Hold">Hold</option>
                </select>
              </div>

              {(searchTerm || dateFilter.isFiltered || priorityFilter !== 'All') && (
                <button
                  type="button"
                  tabIndex={0}
                  onClick={() => {
                    handleClearAll();
                    setPriorityFilter('All');
                  }}
                  className="text-[10.5px] px-2 py-1 rounded bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#04342c] focus-visible:ring-offset-1"
                  title="Reset all search, date and priority filters"
                >
                  Clear Filters
                </button>
              )}

              {!dateFilter.isFiltered ? (
                <button
                  type="button"
                  tabIndex={0}
                  onClick={() => {
                    const today = formatDateToYYYYMMDD(new Date());
                    setViewScope('active_daily');
                    onFilterChange({
                      startDate: today,
                      endDate: today,
                      isFiltered: true,
                    });
                  }}
                  className="text-[11px] font-bold text-[#04342c] hover:underline cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#04342c] focus-visible:ring-offset-1 rounded px-1"
                >
                  Switch to Today's Workload
                </button>
              ) : (
                <button
                  type="button"
                  tabIndex={0}
                  onClick={handleClearAll}
                  className="text-[11px] font-bold text-slate-600 hover:text-slate-900 cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#04342c] focus-visible:ring-offset-1 rounded px-1"
                >
                  Show All Data ({records.length})
                </button>
              )}
            </div>
          </div>
        )}

        {/* Admin Multi-Select Bulk Actions Toolbar */}
        {isAdmin && selectedIds.size > 0 && (
          <div className="bg-[#032620] text-white px-4 py-2.5 rounded-none flex flex-wrap items-center justify-between gap-3 text-xs border-y border-emerald-800 animate-in fade-in">
            <div className="flex items-center gap-2">
              <span className="font-bold bg-emerald-700 px-2.5 py-0.5 rounded text-[11px] text-white">
                {selectedIds.size} Selected
              </span>
              <span className="text-emerald-200 text-xs">
                Admin Bulk Management
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsConfirmingBulkDelete(true)}
                className="px-3 py-1.5 rounded bg-red-600 hover:bg-red-700 text-white font-bold flex items-center gap-1.5 transition-colors shadow-xs"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Selected ({selectedIds.size})</span>
              </button>

              {onBulkDeliverRecords && (
                <button
                  type="button"
                  onClick={handleBulkDeliverConfirm}
                  className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5 transition-colors shadow-xs"
                >
                  <CheckCircle className="w-3.5 h-3.5" />
                  <span>Deliver Selected</span>
                </button>
              )}

              {/* Modify Info Button */}
              <button
                type="button"
                onClick={() => setIsBulkModifyModalOpen(true)}
                className="px-3 py-1.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white font-bold flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer"
                title="Modify bulk information for selected batches"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Modify Info ({selectedIds.size})</span>
              </button>

              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="px-2.5 py-1.5 rounded border border-white/20 hover:bg-white/10 text-white/90 text-xs font-semibold transition-colors"
              >
                Clear Selection
              </button>
            </div>
          </div>
        )}

        {/* Database Table Matching Image 1 */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-700">
            <thead className="bg-[#04342c] text-white uppercase text-[10.5px] font-semibold tracking-wider">
              <tr>
                {isAdmin && (
                  <th className="py-2.5 px-3 w-8 text-center">
                    <input
                      type="checkbox"
                      checked={
                        sortedRecords.length > 0 &&
                        sortedRecords.every(r => selectedIds.has(r.id))
                      }
                      onChange={toggleSelectAllVisible}
                      className="rounded border-emerald-400 text-emerald-600 focus:ring-0 cursor-pointer"
                      title="Select all records"
                    />
                  </th>
                )}
                <th className="py-2.5 px-3">SL</th>
                <th className="py-2.5 px-3">Grade</th>
                <th className="py-2.5 px-3">Dev Code</th>
                <th className="py-2.5 px-3">Customer</th>
                <th className="py-2.5 px-3">Batch</th>
                <th className="py-2.5 px-3 text-center">Rolls</th>
                <th className="py-2.5 px-3 text-right">KG</th>
                <th className="py-2.5 px-3 text-center">Priority</th>
                <th className="py-2.5 px-3">Remarks</th>
                <th className="py-2.5 px-3">Received At</th>
                <th className="py-2.5 px-3">Delivered At / Time</th>
                <th className="py-2.5 px-3 text-center">Status / Completed</th>
                <th className="py-2.5 px-3 text-center">Change Status</th>
                <th className="py-2.5 px-3 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sortedRecords.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 15 : 14} className="py-12 text-center text-slate-400 font-medium">
                    No matching records found.
                  </td>
                </tr>
              ) : (
                sortedRecords.map(rec => {
                  const isDelivered = rec.status === 'Delivered';
                  const isSelected = selectedIds.has(rec.id);
                  return (
                    <tr
                      key={rec.id}
                      className={`transition-colors ${
                        isSelected ? 'bg-emerald-50/70' : 'hover:bg-slate-50/90'
                      }`}
                    >
                      {/* Checkbox (Admin Only) */}
                      {isAdmin && (
                        <td className="py-2.5 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectId(rec.id)}
                            className="rounded border-slate-300 text-[#04342c] focus:ring-0 cursor-pointer"
                          />
                        </td>
                      )}

                      {/* SL */}
                      <td className="py-2.5 px-3 font-mono font-medium text-slate-500">
                        {rec.sl}
                      </td>

                      {/* Grade Badge */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {(() => {
                          const recGrade = resolveDeliveryGrade(rec);
                          const pillClass =
                            recGrade === 'Sample'
                              ? 'bg-purple-100 text-purple-800 border-purple-200'
                              : recGrade === 'B'
                              ? 'bg-blue-100 text-blue-800 border-blue-200'
                              : recGrade === 'C'
                              ? 'bg-amber-100 text-amber-800 border-amber-200'
                              : recGrade === 'D'
                              ? 'bg-rose-100 text-rose-800 border-rose-200'
                              : 'bg-emerald-100 text-emerald-800 border-emerald-200';
                          return (
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${pillClass}`}>
                              {getDeliveryGradeLabel(recGrade)}
                            </span>
                          );
                        })()}
                      </td>

                      {/* Dev Code */}
                      <td className="py-2.5 px-3 font-bold text-slate-900 tracking-wide font-sans">
                        {rec.development}
                      </td>

                      {/* Customer Name & Sales Order */}
                      <td className="py-2.5 px-3 font-medium text-slate-800 whitespace-nowrap text-xs">
                        {rec.customerName ? (
                          <div className="flex items-center gap-1.5">
                            <Building2 className="w-3 h-3 text-[#04342c] shrink-0" />
                            <span className="font-semibold text-slate-800 max-w-[130px] truncate" title={rec.customerName}>
                              {rec.customerName}
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400 font-mono">-</span>
                        )}
                        {rec.salesOrder && (
                          <div className="text-[10px] text-slate-500 font-mono mt-0.5" title="Sales Order">
                            SO: {rec.salesOrder}
                          </div>
                        )}
                      </td>

                      {/* Batch, Requisition Slip Badge & Linked Knitted Stock */}
                      <td className="py-2.5 px-3 font-mono font-bold text-[#04342c]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span>{rec.batch}</span>
                          {rec.requisitionImage && (
                            <button
                              type="button"
                              onClick={() => isAdmin ? setPreviewImageRecord(rec) : null}
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-bold border transition-colors ${
                                isAdmin
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100 cursor-pointer shadow-2xs'
                                  : 'bg-slate-100 text-slate-500 border-slate-200 cursor-not-allowed opacity-75'
                              }`}
                              title={
                                isAdmin
                                  ? 'Admin Access: View & Download High-Quality Requisition Slip'
                                  : 'Requisition Slip Attached (Admin Access Only)'
                              }
                            >
                              {isAdmin ? (
                                <Camera className="w-3 h-3 text-emerald-700" />
                              ) : (
                                <Lock className="w-3 h-3 text-slate-400" />
                              )}
                              <span>Slip</span>
                            </button>
                          )}
                        </div>
                        {isAdmin && Array.isArray(rec.linkedReceives) && rec.linkedReceives.length > 0 && (
                          <button
                            type="button"
                            onClick={() => onEditRecord(rec)}
                            className="mt-0.5 inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-teal-50 text-teal-800 border border-teal-200 hover:bg-teal-100 text-[9.5px] font-semibold cursor-pointer"
                            title="Linked knitted stock lots (click to edit links)"
                          >
                            <span>
                              Stock: {rec.linkedReceives.map(l => l.knittingPo || l.batch).join(', ')} ·{' '}
                              {formatWeightDisplay(
                                rec.linkedReceives.reduce((s, l) => s + (Number(l.usedKg) || 0), 0),
                                true
                              )}
                            </span>
                          </button>
                        )}
                      </td>

                      {/* Rolls */}
                      <td className="py-2.5 px-3 text-center font-semibold text-slate-800">
                        {rec.rollQty}
                      </td>

                      {/* KG */}
                      <td className="py-2.5 px-3 text-right font-black text-slate-900 font-mono">
                        {rec.kgQty.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>

                      {/* Priority Selector with Hold Option */}
                      <td className="py-2.5 px-3 text-center">
                        <select
                          tabIndex={0}
                          value={rec.priority || 'Regular'}
                          onChange={e => handlePriorityChange(rec, e.target.value as DeliveryPriority)}
                          aria-label={`Change priority for batch ${rec.batch}`}
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded border cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#04342c] focus-visible:ring-offset-1 transition-all ${
                            rec.priority === 'High'
                              ? 'bg-red-50 text-red-700 border-red-300'
                              : rec.priority === 'Hold'
                              ? 'bg-amber-100 text-amber-900 border-amber-300 font-black'
                              : 'bg-blue-50 text-blue-700 border-blue-200'
                          }`}
                          title="Change item priority (Regular, High, Hold)"
                        >
                          <option value="Regular">Regular</option>
                          <option value="High">High</option>
                          <option value="Hold">Hold</option>
                        </select>
                      </td>

                      {/* Remarks */}
                      <td className="py-2.5 px-3 text-slate-500 text-[11px] truncate max-w-[120px]" title={rec.remarks}>
                        {rec.remarks || '-'}
                      </td>

                      {/* Received At with User Badge */}
                      <td className="py-2.5 px-3 whitespace-nowrap text-[11px]">
                        <div className="font-mono text-slate-600">{rec.receivedAt || '-'}</div>
                        <div className="text-[10px] text-slate-400 flex items-center gap-1 font-semibold">
                          <User className="w-3 h-3 text-[#04342c]" />
                          <span>{rec.receivedBy || 'Admin'}</span>
                        </div>
                      </td>

                      {/* Delivered At / Time with Deliverer */}
                      <td className="py-2.5 px-3 whitespace-nowrap text-[11px]">
                        {isDelivered && rec.deliveredAt ? (
                          <div>
                            <div className="font-mono font-bold text-emerald-800 flex items-center gap-1">
                              <CheckCircle className="w-3 h-3 text-emerald-600 shrink-0" />
                              <span>{rec.deliveredAt}</span>
                            </div>
                            <div className="text-[10px] text-slate-500 font-medium">
                              by {rec.deliveredBy || 'Admin'}
                            </div>
                          </div>
                        ) : isDelivered ? (
                          <div className="font-bold text-emerald-700 font-mono text-[10.5px] flex items-center gap-1">
                            <CheckCircle className="w-3 h-3 text-emerald-600" />
                            <span>Delivered</span>
                          </div>
                        ) : (
                          <span className="text-slate-400 font-mono text-[10.5px] italic">Pending</span>
                        )}
                      </td>

                      {/* Status / Completed Badge */}
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {rec.isCancelled ? (
                          <div
                            className="inline-flex flex-col items-center px-2 py-1 rounded text-[10.5px] font-bold bg-rose-50 text-rose-800 border border-rose-300 shadow-2xs"
                            title={`Cancelled by ${rec.cancelledBy || 'Admin'}${rec.cancelledAt ? ` on ${rec.cancelledAt}` : ''}. Reason: ${rec.cancelReason || 'Admin Action'}`}
                          >
                            <span className="flex items-center gap-1 font-black text-rose-700">
                              <Ban className="w-3.5 h-3.5 text-rose-600" />
                              <span>CANCELLED</span>
                            </span>
                            <span className="text-[9px] text-rose-600 font-medium truncate max-w-[100px]">
                              {rec.cancelReason || 'Admin Locked'}
                            </span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            tabIndex={0}
                            onClick={() => handleStatusToggle(rec)}
                            onKeyDown={e => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleStatusToggle(rec);
                              }
                            }}
                            aria-label={`Toggle delivery status for batch ${rec.batch}. Current: ${isDelivered ? 'Delivered' : 'Pending'}. Press Enter or Space to toggle.`}
                            className={`inline-flex flex-col items-center px-2.5 py-1 rounded text-[11px] font-bold border transition-all cursor-pointer hover:opacity-90 active:scale-95 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-1 ${
                              isDelivered
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                                : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                            }`}
                            title={`Click or press Enter/Space to switch status to ${isDelivered ? 'Pending' : 'Delivered'}`}
                          >
                            <span className="flex items-center gap-1">
                              {isDelivered ? (
                                <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Clock className="w-3.5 h-3.5 text-amber-600" />
                              )}
                              <span>{isDelivered ? 'Delivered' : 'Pending'}</span>
                            </span>
                            {isDelivered && rec.deliveredBy && (
                              <span className="text-[9px] text-emerald-700 font-normal mt-0.5">
                                ✓ {rec.deliveredBy} {rec.deliveredAt?.split(' ')[1] || ''}
                              </span>
                            )}
                          </button>
                        )}
                      </td>

                      {/* Explicit Deliver / Reopen Status Switcher Button */}
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {rec.isCancelled ? (
                          isAdmin ? (
                            <button
                              type="button"
                              tabIndex={0}
                              onClick={() => onToggleCancelBatch?.(rec.id, false)}
                              onKeyDown={e => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  onToggleCancelBatch?.(rec.id, false);
                                }
                              }}
                              className="px-2.5 py-1.5 rounded-md bg-rose-600 hover:bg-rose-700 active:scale-95 text-white font-bold text-xs flex items-center gap-1 mx-auto transition-all shadow-xs cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-rose-600 focus-visible:ring-offset-1"
                              title="Click or press Enter/Space to Activate this batch (Admin Only)"
                              aria-label={`Activate batch ${rec.batch}`}
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Activate</span>
                            </button>
                          ) : (
                            <span
                              className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-400 font-bold text-[10.5px] inline-flex items-center gap-1 border border-slate-200 cursor-not-allowed"
                              title="This batch is cancelled. It cannot be delivered until an Admin activates it."
                            >
                              <Lock className="w-3 h-3 text-slate-400" />
                              <span>Locked</span>
                            </span>
                          )
                        ) : isDelivered ? (
                          <button
                            type="button"
                            tabIndex={0}
                            onClick={() => handleStatusToggle(rec)}
                            onKeyDown={e => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleStatusToggle(rec);
                              }
                            }}
                            className="px-3 py-1.5 rounded-md bg-amber-500 hover:bg-amber-600 active:scale-95 text-white font-bold text-xs flex items-center gap-1.5 mx-auto transition-all shadow-xs cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-1"
                            title="Reopen batch back to Pending status (Enter or Space)"
                            aria-label={`Reopen batch ${rec.batch} to Pending status. Press Enter or Space to toggle.`}
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Reopen</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            tabIndex={0}
                            onClick={() => handleStatusToggle(rec)}
                            onKeyDown={e => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleStatusToggle(rec);
                              }
                            }}
                            className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-xs flex items-center gap-1.5 mx-auto transition-all shadow-xs cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-1"
                            title="Mark batch as Delivered (Enter or Space)"
                            aria-label={`Mark batch ${rec.batch} as Delivered. Press Enter or Space to toggle.`}
                          >
                            <CheckCircle className="w-3.5 h-3.5 text-white" />
                            <span>Deliver</span>
                          </button>
                        )}
                      </td>

                      {/* Actions: Edit (All users), Cancel / Activate & Delete (Admin Only) */}
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            tabIndex={0}
                            onClick={() => onEditRecord(rec)}
                            className="p-1 rounded text-slate-600 hover:text-blue-700 hover:bg-blue-50 transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1"
                            title="Edit Record"
                            aria-label={`Edit record for batch ${rec.batch}`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          {isAdmin && (
                            <button
                              type="button"
                              tabIndex={0}
                              onClick={() => {
                                if (rec.isCancelled) {
                                  onToggleCancelBatch?.(rec.id, false);
                                } else {
                                  onToggleCancelBatch?.(rec.id, true, 'Cancelled by Admin');
                                }
                              }}
                              className={`p-1 rounded transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-offset-1 ${
                                rec.isCancelled
                                  ? 'text-emerald-700 hover:text-emerald-900 hover:bg-emerald-50 focus-visible:ring-emerald-600'
                                  : 'text-amber-600 hover:text-amber-800 hover:bg-amber-50 focus-visible:ring-amber-500'
                              }`}
                              title={rec.isCancelled ? 'Activate Batch' : 'Cancel Batch (Admin)'}
                              aria-label={rec.isCancelled ? `Activate batch ${rec.batch}` : `Cancel batch ${rec.batch}`}
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {isAdmin && (
                            <button
                              type="button"
                              tabIndex={0}
                              onClick={() => onRequestDelete(rec)}
                              className="p-1 rounded text-red-500 hover:text-red-700 hover:bg-red-50 transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-1"
                              title="Delete Record (Admin Only)"
                              aria-label={`Delete record for batch ${rec.batch}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Single Page Records Footer */}
        <div className="p-3 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between text-xs text-slate-600 gap-2">
          <div className="font-medium">
            Showing all <span className="font-bold text-slate-900">{sortedRecords.length}</span> records on single page
            {dateFilter.isFiltered ? (
              <span className="text-slate-500 ml-1">
                ({dateFilter.startDate === dateFilter.endDate ? `Date: ${dateFilter.startDate}` : `${dateFilter.startDate} to ${dateFilter.endDate}`})
              </span>
            ) : (
              <span className="text-slate-500 ml-1">(All Dates)</span>
            )}
          </div>
          {selectedIds.size > 0 && (
            <div className="text-emerald-800 font-bold bg-emerald-100/80 px-2.5 py-1 rounded border border-emerald-200 text-xs">
              {selectedIds.size} records selected for bulk actions
            </div>
          )}
        </div>
      </div>

      {/* Admin Bulk Delete Confirmation Modal */}
      {isConfirmingBulkDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-red-200 w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-red-600 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-red-100" />
                <h3 className="font-bold text-sm tracking-wide">Confirm Admin Bulk Delete</h3>
              </div>
              <button
                onClick={() => setIsConfirmingBulkDelete(false)}
                className="text-white/80 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-700">
              <p className="font-semibold text-slate-900">
                Are you sure you want to permanently delete these <span className="text-red-600 font-bold">{selectedIds.size}</span> selected records?
              </p>
              <p className="text-slate-500 leading-relaxed">
                This action is irreversible. The selected batches will be permanently removed from the greige database.
              </p>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsConfirmingBulkDelete(false)}
                className="px-3.5 py-2 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleBulkDeleteConfirm}
                className="px-4 py-2 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-colors shadow-xs"
              >
                Confirm & Delete ({selectedIds.size})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Requisition Slip Image Modal (Admin Only Access) */}
      {previewImageRecord && previewImageRecord.requisitionImage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-300 w-full max-w-3xl overflow-hidden my-6 animate-in fade-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="bg-[#04342c] text-white px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Camera className="w-5 h-5 text-emerald-300" />
                <div>
                  <h3 className="text-sm font-bold tracking-wide">
                    Requisition Slip Image — Batch {previewImageRecord.batch}
                  </h3>
                  <p className="text-[11px] text-emerald-200 font-mono">
                    {previewImageRecord.development} • {previewImageRecord.rollQty} Rolls • {previewImageRecord.kgQty} KG
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => handleDownloadSlipImage(previewImageRecord)}
                    className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 transition-colors shadow-xs"
                    title="Download original high-quality image named [Batch]_[Development]_[Delivery Date].[ext]"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download Best Quality</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewImageRecord(null)}
                  className="text-white/80 hover:text-white p-1 rounded"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* High Resolution Image Preview */}
            <div className="p-4 bg-slate-900 flex items-center justify-center max-h-[70vh] overflow-auto">
              <img
                src={previewImageRecord.requisitionImage}
                alt={`Slip for Batch ${previewImageRecord.batch}`}
                className="max-w-full max-h-[65vh] object-contain rounded border border-slate-700 shadow-xl"
              />
            </div>

            {/* Footer with Naming Convention Note */}
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between text-xs text-slate-600 gap-2">
              <div className="font-mono text-[11px] text-slate-500">
                Download file name: <code className="bg-slate-200 px-1 py-0.5 rounded text-slate-800 font-bold">{previewImageRecord.batch}_{previewImageRecord.development}_{extractRecordDate(previewImageRecord.deliveredAt || previewImageRecord.receivedAt || previewImageRecord.createdAt) || 'date'}.{(previewImageRecord.requisitionImageMimeType?.split('/')[1] || 'jpg').replace('jpeg', 'jpg')}</code>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewImageRecord(null)}
                  className="px-4 py-1.5 rounded border border-slate-300 hover:bg-slate-100 text-xs font-bold text-slate-700"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Batch Information Modify Modal */}
      {isBulkModifyModalOpen && (
        <BulkBatchModifyModal
          isOpen={isBulkModifyModalOpen}
          onClose={() => setIsBulkModifyModalOpen(false)}
          onSaveBulk={(updatedRecords) => {
            if (onBulkUpdateRecords) {
              onBulkUpdateRecords(updatedRecords);
            }
            setIsBulkModifyModalOpen(false);
            setSelectedIds(new Set());
            setStatusToast({
              batch: `${updatedRecords.length} Batches`,
              status: `Bulk modified successfully!`,
            });
          }}
          existingRecords={records}
          initialSelectedIds={Array.from(selectedIds)}
          currentUser={currentUser}
        />
      )}

      {/* Quick Edit Company Name Modal */}
      {isEditingCompanyName && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-[#04342c] text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-emerald-300" />
                <h3 className="font-bold text-sm tracking-wide">Edit Company / Factory Name</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsEditingCompanyName(false)}
                className="text-white/70 hover:text-white p-1 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Company / Mill Name:
                </label>
                <input
                  type="text"
                  value={companyNameDraft}
                  onChange={e => setCompanyNameDraft(e.target.value)}
                  placeholder="e.g. Apex Textile Mills Ltd, Divine Textiles, TPL..."
                  className="w-full px-3 py-2 text-sm font-semibold text-slate-800 bg-white border border-slate-300 rounded-md focus:outline-hidden focus:ring-2 focus:ring-[#04342c]"
                  autoFocus
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const clean = companyNameDraft.trim();
                      if (onUpdateCompanyName) {
                        onUpdateCompanyName(clean || 'TPL');
                      }
                      setIsEditingCompanyName(false);
                      setStatusToast({
                        batch: 'Company Name',
                        status: `Updated to "${clean || 'TPL'}"`,
                      });
                    }
                  }}
                />
                <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
                  This name appears on the workspace header, navigation bars, official daily reports, and login screens.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsEditingCompanyName(false)}
                  className="px-3.5 py-1.5 rounded-md border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const clean = companyNameDraft.trim();
                    if (onUpdateCompanyName) {
                      onUpdateCompanyName(clean || 'TPL');
                    }
                    setIsEditingCompanyName(false);
                    setStatusToast({
                      batch: 'Company Name',
                      status: `Updated to "${clean || 'TPL'}"`,
                    });
                  }}
                  className="px-4 py-1.5 rounded-md bg-[#04342c] hover:bg-[#032620] text-white text-xs font-bold transition-all shadow-xs cursor-pointer"
                >
                  Save Company Name
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

        </>
      )}
    </div>
  );
};
