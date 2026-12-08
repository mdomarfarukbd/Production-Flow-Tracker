import React, { useState, useMemo, useEffect, useRef } from 'react';
import { DeliveryRecord, DeliveryPriority, DeliveryStatus, ReceiveGrade } from '../types';
import {
  X,
  Search,
  Filter,
  CheckCircle2,
  Palette,
  ArrowRight,
  ArrowLeft,
  CheckSquare,
  Square,
  Building2,
  Trash2,
  Save,
  RotateCcw,
  Sparkles,
  Layers,
  UserCheck,
  FileSpreadsheet,
} from 'lucide-react';
import { getDistinctDevelopments } from '../services/storage';
import { RECEIVE_GRADES, resolveDeliveryGrade } from '../services/receiveValidation';

interface BulkBatchModifyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaveBulk: (updatedRecords: DeliveryRecord[]) => void;
  existingRecords: DeliveryRecord[];
  initialSelectedIds?: string[];
  currentUser?: string;
}

// 12 Standard Textile Apparel Color Presets
const COLOR_PRESETS = [
  { name: 'Black', hex: '#18181b', border: false },
  { name: 'Navy Blue', hex: '#1e3a8a', border: false },
  { name: 'Off White', hex: '#f4f4f5', border: true },
  { name: 'Stony Grey', hex: '#64748b', border: false },
  { name: 'White', hex: '#ffffff', border: true },
  { name: 'Olive', hex: '#4d7c0f', border: false },
  { name: 'Royal Blue', hex: '#2563eb', border: false },
  { name: 'Bottle Green', hex: '#064e3b', border: false },
  { name: 'Charcoal', hex: '#334155', border: false },
  { name: 'Maroon', hex: '#831843', border: false },
  { name: 'Khaki', hex: '#a16207', border: false },
  { name: 'Coral', hex: '#f43f5e', border: false },
];

export const BulkBatchModifyModal: React.FC<BulkBatchModifyModalProps> = ({
  isOpen,
  onClose,
  onSaveBulk,
  existingRecords,
  initialSelectedIds = [],
  currentUser = 'Admin',
}) => {
  // Step state: 1 = Filter & Select Batches, 2 = Modify Information
  const [step, setStep] = useState<1 | 2>(1);

  // Selection state in Step 1 (Persists across ALL filter and development switches!)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set(initialSelectedIds));

  // Step 1 Quick Bulk Assign (Customer, Development, Sales Order, Color)
  const [step1QuickTab, setStep1QuickTab] = useState<'customer' | 'development' | 'salesOrder' | 'color'>('customer');
  const [step1CustomerInput, setStep1CustomerInput] = useState<string>('');
  const [step1DevInput, setStep1DevInput] = useState<string>('');
  const [step1SalesOrderInput, setStep1SalesOrderInput] = useState<string>('');
  const [step1ColorInput, setStep1ColorInput] = useState<string>('');
  const [step1Toast, setStep1Toast] = useState<string | null>(null);

  // Step 1 Filtering state
  const [filterDev, setFilterDev] = useState<string>('all');
  const [filterCustomer, setFilterCustomer] = useState<string>('all');
  const [filterColor, setFilterColor] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'Pending' | 'Delivered'>('all');
  const [filterGrade, setFilterGrade] = useState<'all' | ReceiveGrade>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Step 2 Modification state: In-memory clone of selected records being modified
  const [editingRows, setEditingRows] = useState<DeliveryRecord[]>([]);

  // Step 2 Bulk Apply (Quick Set) Bar values
  const [bulkDevInput, setBulkDevInput] = useState<string>('');
  const [bulkCustomerInput, setBulkCustomerInput] = useState<string>('');
  const [bulkSalesOrderInput, setBulkSalesOrderInput] = useState<string>('');
  const [bulkColorInput, setBulkColorInput] = useState<string>('');
  const [bulkGradeInput, setBulkGradeInput] = useState<ReceiveGrade | ''>('');
  const [bulkPriorityInput, setBulkPriorityInput] = useState<DeliveryPriority | ''>('');
  const [bulkStatusInput, setBulkStatusInput] = useState<DeliveryStatus | ''>('');
  const [bulkReceiveDateInput, setBulkReceiveDateInput] = useState<string>('');
  const [bulkDeliveryDateInput, setBulkDeliveryDateInput] = useState<string>('');

  // Track modal opening to only initialize ONCE when opening, never reset during interaction or parent re-renders
  const prevIsOpenRef = useRef(false);

  // Extract distinct developments, customers and colors
  const distinctDevs = useMemo(() => getDistinctDevelopments(existingRecords), [existingRecords]);
  const distinctCustomers = useMemo(() => {
    const set = new Set<string>();
    existingRecords.forEach(r => {
      if (r.customerName && r.customerName.trim()) set.add(r.customerName.trim());
    });
    return Array.from(set).sort();
  }, [existingRecords]);
  const distinctColors = useMemo(() => {
    const set = new Set<string>();
    existingRecords.forEach(r => {
      if (r.color && r.color.trim()) set.add(r.color.trim());
    });
    return Array.from(set).sort();
  }, [existingRecords]);
  const distinctSalesOrders = useMemo(() => {
    const set = new Set<string>();
    existingRecords.forEach(r => {
      if (r.salesOrder && r.salesOrder.trim()) set.add(r.salesOrder.trim());
    });
    return Array.from(set).sort();
  }, [existingRecords]);

  // Initialize ONLY on modal open transition (false -> true)
  useEffect(() => {
    if (isOpen && !prevIsOpenRef.current) {
      const initial = new Set(initialSelectedIds || []);
      setSelectedIds(initial);
      setStep(1);
      setStep1CustomerInput('');
      setStep1Toast(null);
      setFilterDev('all');
      setFilterCustomer('all');
      setFilterColor('all');
      setFilterStatus('all');
      setFilterGrade('all');
      setSearchQuery('');
      setEditingRows([]);
    }
    prevIsOpenRef.current = isOpen;
  }, [isOpen]);

  // Breakdown of selected batches across developments to display clear feedback to user
  const selectedDevsBreakdown = useMemo(() => {
    if (selectedIds.size === 0) return '';
    const counts: Record<string, number> = {};
    existingRecords.forEach(r => {
      if (selectedIds.has(r.id)) {
        const d = r.development || 'Unknown';
        counts[d] = (counts[d] || 0) + 1;
      }
    });
    return Object.entries(counts)
      .map(([dev, count]) => `${dev}: ${count}`)
      .join(', ');
  }, [selectedIds, existingRecords]);

  // Filtered records in Step 1
  const filteredBatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return existingRecords.filter(r => {
      if (filterDev !== 'all' && (r.development || '').toLowerCase() !== filterDev.toLowerCase()) return false;
      if (filterCustomer !== 'all' && (r.customerName || '').toLowerCase() !== filterCustomer.toLowerCase()) return false;
      if (filterColor !== 'all' && (r.color || '').toLowerCase() !== filterColor.toLowerCase()) return false;
      if (filterStatus !== 'all' && r.status !== filterStatus) return false;
      if (filterGrade !== 'all' && resolveDeliveryGrade(r) !== filterGrade) return false;

      if (q) {
        const g = resolveDeliveryGrade(r).toLowerCase();
        const matchBatch = (r.batch || '').toLowerCase().includes(q);
        const matchDev = (r.development || '').toLowerCase().includes(q);
        const matchCust = (r.customerName || '').toLowerCase().includes(q);
        const matchCol = (r.color || '').toLowerCase().includes(q);
        const matchSo = (r.salesOrder || '').toLowerCase().includes(q);
        const matchGrade = g === q || `grade ${g}`.includes(q);
        if (!matchBatch && !matchDev && !matchCust && !matchCol && !matchSo && !matchGrade) return false;
      }
      return true;
    });
  }, [existingRecords, filterDev, filterCustomer, filterColor, filterStatus, filterGrade, searchQuery]);

  // Checkbox handlers for Step 1
  const toggleSelect = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  // Select all items matching CURRENT filter without erasing items previously selected from other filters
  const handleSelectAllFiltered = () => {
    const next = new Set(selectedIds);
    filteredBatches.forEach(b => next.add(b.id));
    setSelectedIds(next);
  };

  // Deselect only items in CURRENT filter
  const handleDeselectFiltered = () => {
    const next = new Set(selectedIds);
    filteredBatches.forEach(b => next.delete(b.id));
    setSelectedIds(next);
  };

  // Clear all selections globally
  const handleClearAllSelection = () => {
    setSelectedIds(new Set());
  };

  const isAllFilteredSelected =
    filteredBatches.length > 0 && filteredBatches.every(b => selectedIds.has(b.id));

  // Quick Apply Customer Name directly from Step 1!
  const handleStep1ApplyCustomer = () => {
    if (!step1CustomerInput.trim() || selectedIds.size === 0) return;
    const targetCust = step1CustomerInput.trim();
    const updated = existingRecords
      .filter(r => selectedIds.has(r.id))
      .map(r => ({ ...r, customerName: targetCust }));
    onSaveBulk(updated);
    setStep1Toast(`Customer "${targetCust}" applied to ${updated.length} selected batches!`);
    setTimeout(() => setStep1Toast(null), 4000);
  };

  // Quick Apply Development Code directly from Step 1!
  const handleStep1ApplyDev = () => {
    if (!step1DevInput.trim() || selectedIds.size === 0) return;
    const targetDev = step1DevInput.trim().toUpperCase();
    const updated = existingRecords
      .filter(r => selectedIds.has(r.id))
      .map(r => ({ ...r, development: targetDev }));
    onSaveBulk(updated);
    setStep1Toast(`Development "${targetDev}" applied to ${updated.length} selected batches!`);
    setTimeout(() => setStep1Toast(null), 4000);
  };

  // Quick Apply Sales Order directly from Step 1!
  const handleStep1ApplySalesOrder = () => {
    if (!step1SalesOrderInput.trim() || selectedIds.size === 0) return;
    const targetSo = step1SalesOrderInput.trim().toUpperCase();
    const updated = existingRecords
      .filter(r => selectedIds.has(r.id))
      .map(r => ({ ...r, salesOrder: targetSo }));
    onSaveBulk(updated);
    setStep1Toast(`Sales Order "${targetSo}" applied to ${updated.length} selected batches!`);
    setTimeout(() => setStep1Toast(null), 4000);
  };

  // Quick Apply Color directly from Step 1!
  const handleStep1ApplyColor = (colorToApply?: string) => {
    const targetColor = (colorToApply || step1ColorInput).trim();
    if (!targetColor || selectedIds.size === 0) return;
    const updated = existingRecords
      .filter(r => selectedIds.has(r.id))
      .map(r => ({ ...r, color: targetColor }));
    onSaveBulk(updated);
    setStep1Toast(`Color "${targetColor}" applied to ${updated.length} selected batches!`);
    setTimeout(() => setStep1Toast(null), 4000);
  };

  // Proceed to Step 2: Load selected records and open Step 2
  const handleProceedToModify = () => {
    if (selectedIds.size === 0) return;
    const toEdit = existingRecords.filter(r => selectedIds.has(r.id)).map(r => ({ ...r }));
    setEditingRows(toEdit);

    // If all selected rows share the same development or customer, pre-fill the bulk input
    const devSet = new Set(toEdit.map(r => r.development).filter(Boolean));
    if (devSet.size === 1) setBulkDevInput(Array.from(devSet)[0] || '');
    else setBulkDevInput('');

    const custSet = new Set(toEdit.map(r => r.customerName).filter(Boolean));
    if (custSet.size === 1) setBulkCustomerInput(Array.from(custSet)[0] || '');
    else if (step1CustomerInput.trim()) setBulkCustomerInput(step1CustomerInput.trim());
    else setBulkCustomerInput('');

    setStep(2);
  };

  // Step 2: Row-level edits
  const handleRowChange = (id: string, field: keyof DeliveryRecord, value: any) => {
    setEditingRows(prev =>
      prev.map(row => {
        if (row.id === id) {
          const updated = { ...row, [field]: value };
          if (field === 'grade') {
            const g = value as ReceiveGrade;
            updated.orderType = g === 'Sample' ? 'Sample' : 'Bulk';
            if (g === 'Sample') {
              if (!updated.customerName || !updated.customerName.trim() || updated.customerName === 'Other customer') {
                updated.customerName = 'R&D Sample';
              }
            }
          }
          if (field === 'orderType' && value === 'Sample') {
            updated.grade = 'Sample';
            if (!updated.customerName || !updated.customerName.trim() || updated.customerName === 'Other customer') {
              updated.customerName = 'R&D Sample';
            }
          }
          return updated;
        }
        return row;
      })
    );
  };

  const handleRemoveRowFromEdit = (id: string) => {
    setEditingRows(prev => prev.filter(r => r.id !== id));
    const nextSelected = new Set(selectedIds);
    nextSelected.delete(id);
    setSelectedIds(nextSelected);
  };

  // Step 2: Bulk Apply Customer Name to ALL batches
  const handleApplyBulkCustomer = () => {
    if (!bulkCustomerInput.trim()) return;
    setEditingRows(prev => prev.map(r => ({ ...r, customerName: bulkCustomerInput.trim() })));
  };

  // Step 2: Fill Only Empty Customer rows
  const handleFillEmptyCustomer = () => {
    if (!bulkCustomerInput.trim()) return;
    setEditingRows(prev =>
      prev.map(r => {
        if (!r.customerName || !r.customerName.trim()) {
          return { ...r, customerName: bulkCustomerInput.trim() };
        }
        return r;
      })
    );
  };

  const handleApplyBulkDev = () => {
    if (!bulkDevInput.trim()) return;
    const clean = bulkDevInput.trim().toUpperCase();
    setEditingRows(prev => prev.map(r => ({ ...r, development: clean })));
  };

  const handleFillEmptyDev = () => {
    if (!bulkDevInput.trim()) return;
    const clean = bulkDevInput.trim().toUpperCase();
    setEditingRows(prev =>
      prev.map(r => {
        if (!r.development || !r.development.trim()) {
          return { ...r, development: clean };
        }
        return r;
      })
    );
  };

  const handleApplyBulkSalesOrder = () => {
    if (!bulkSalesOrderInput.trim()) return;
    const clean = bulkSalesOrderInput.trim().toUpperCase();
    setEditingRows(prev => prev.map(r => ({ ...r, salesOrder: clean })));
  };

  const handleFillEmptySalesOrder = () => {
    if (!bulkSalesOrderInput.trim()) return;
    const clean = bulkSalesOrderInput.trim().toUpperCase();
    setEditingRows(prev =>
      prev.map(r => {
        if (!r.salesOrder || !r.salesOrder.trim()) {
          return { ...r, salesOrder: clean };
        }
        return r;
      })
    );
  };

  const handleApplyBulkColor = (colorToApply: string) => {
    if (!colorToApply.trim()) return;
    setEditingRows(prev => prev.map(r => ({ ...r, color: colorToApply.trim() })));
  };

  const handleFillEmptyColors = (colorToApply: string) => {
    if (!colorToApply.trim()) return;
    setEditingRows(prev =>
      prev.map(r => {
        if (!r.color || !r.color.trim()) {
          return { ...r, color: colorToApply.trim() };
        }
        return r;
      })
    );
  };

  const handleApplyBulkGrade = () => {
    if (!bulkGradeInput) return;
    setEditingRows(prev =>
      prev.map(r => {
        const nextGrade = bulkGradeInput as ReceiveGrade;
        const nextOrderType = nextGrade === 'Sample' ? 'Sample' : 'Bulk';
        const nextCustomer =
          nextGrade === 'Sample' && (!r.customerName || !r.customerName.trim() || r.customerName === 'Other customer')
            ? 'R&D Sample'
            : r.customerName;
        return { ...r, grade: nextGrade, orderType: nextOrderType, customerName: nextCustomer };
      })
    );
  };

  const handleApplyBulkPriority = () => {
    if (!bulkPriorityInput) return;
    setEditingRows(prev => prev.map(r => ({ ...r, priority: bulkPriorityInput as DeliveryPriority })));
  };

  const handleApplyBulkStatus = () => {
    if (!bulkStatusInput) return;
    setEditingRows(prev => prev.map(r => ({ ...r, status: bulkStatusInput as DeliveryStatus })));
  };

  const handleApplyBulkReceiveDate = () => {
    if (!bulkReceiveDateInput) return;
    setEditingRows(prev =>
      prev.map(r => {
        const existingTime = (r.receivedAt || '').split(' ')[1] || '09:00:00';
        return { ...r, receivedAt: `${bulkReceiveDateInput} ${existingTime}` };
      })
    );
  };

  const handleApplyBulkDeliveryDate = () => {
    if (!bulkDeliveryDateInput) return;
    setEditingRows(prev =>
      prev.map(r => {
        const existingTime = (r.deliveredAt || '').split(' ')[1] || '12:00:00';
        return {
          ...r,
          status: 'Delivered',
          deliveredAt: `${bulkDeliveryDateInput} ${existingTime}`,
        };
      })
    );
  };

  // Step 2: Save All
  const handleSaveAll = () => {
    if (editingRows.length === 0) return;
    onSaveBulk(editingRows);
    onClose();
  };

  // Step 2 Summary KPIs
  const modifyMetrics = useMemo(() => {
    let totalRolls = 0;
    let totalKg = 0;
    const colors = new Set<string>();
    const customers = new Set<string>();
    editingRows.forEach(r => {
      totalRolls += Number(r.rollQty) || 0;
      totalKg += Number(r.kgQty) || 0;
      if (r.color && r.color.trim()) colors.add(r.color.trim());
      if (r.customerName && r.customerName.trim()) customers.add(r.customerName.trim());
    });
    return {
      batches: editingRows.length,
      totalRolls,
      totalKg: Math.round(totalKg * 100) / 100,
      uniqueColors: colors.size,
      uniqueCustomers: customers.size,
    };
  }, [editingRows]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-xl shadow-2xl border border-slate-300 w-full max-w-6xl overflow-hidden my-4 flex flex-col max-h-[92vh] animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="bg-[#04342c] text-white px-5 py-3.5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-emerald-500/20 text-emerald-300">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-black tracking-wide uppercase">
                  Bulk Batch Information Modifier
                </h2>
                <span className="bg-emerald-600/60 text-emerald-100 text-[11px] font-bold px-2 py-0.5 rounded">
                  Admin Tool
                </span>
              </div>
              <p className="text-xs text-emerald-200">
                {step === 1
                  ? 'Screen 1: Filter & select batches across developments to modify customer name & colors'
                  : `Screen 2: Modifying information for ${editingRows.length} selected batches`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Step Indicators */}
            <div className="hidden sm:flex items-center gap-1.5 text-xs mr-3 bg-[#032620] px-3 py-1.5 rounded-md border border-emerald-800/80">
              <button
                type="button"
                className={`font-bold px-2 py-0.5 rounded cursor-pointer transition-colors ${
                  step === 1 ? 'bg-emerald-600 text-white' : 'text-emerald-300 hover:text-white'
                }`}
                onClick={() => setStep(1)}
              >
                1. Filter & Select ({selectedIds.size})
              </button>
              <span className="text-emerald-400">→</span>
              <button
                type="button"
                disabled={selectedIds.size === 0}
                className={`font-bold px-2 py-0.5 rounded transition-colors ${
                  step === 2
                    ? 'bg-emerald-600 text-white'
                    : selectedIds.size > 0
                    ? 'text-emerald-300 hover:text-white cursor-pointer'
                    : 'text-slate-500 cursor-not-allowed'
                }`}
                onClick={() => {
                  if (selectedIds.size > 0) handleProceedToModify();
                }}
              >
                2. Modify Information ({editingRows.length || selectedIds.size})
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="text-white/80 hover:text-white p-1 rounded hover:bg-white/10 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* SCREEN 1: FILTERING & SELECTING BATCHES */}
        {step === 1 && (
          <div className="flex-1 flex flex-col overflow-hidden bg-slate-50">
            {/* Filter Toolbar */}
            <div className="p-4 bg-white border-b border-slate-200 shrink-0 space-y-3">
              {/* Row 1: Search & Dropdowns */}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-2.5">
                {/* Search */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="Search Batch, Dev, Grade, Customer..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md border border-slate-300 bg-white text-slate-800 placeholder-slate-400 focus:outline-hidden focus:ring-1 focus:ring-emerald-600"
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
                    >
                      ✕
                    </button>
                  )}
                </div>

                {/* Filter Grade */}
                <div>
                  <select
                    value={filterGrade}
                    onChange={e => setFilterGrade(e.target.value as any)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 bg-white text-slate-800 font-bold focus:outline-hidden focus:ring-1 focus:ring-emerald-600"
                  >
                    <option value="all">All Grades</option>
                    {RECEIVE_GRADES.map(g => (
                      <option key={g} value={g}>
                        {g === 'Sample' ? 'Sample' : `Grade ${g}`}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Filter Development */}
                <div>
                  <select
                    value={filterDev}
                    onChange={e => setFilterDev(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 bg-white text-slate-800 font-bold focus:outline-hidden focus:ring-1 focus:ring-emerald-600"
                  >
                    <option value="all">All Developments ({distinctDevs.length})</option>
                    {distinctDevs.map(dev => (
                      <option key={dev} value={dev}>
                        {dev}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Filter Customer */}
                <div>
                  <select
                    value={filterCustomer}
                    onChange={e => setFilterCustomer(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 bg-white text-slate-800 font-medium focus:outline-hidden focus:ring-1 focus:ring-emerald-600"
                  >
                    <option value="all">All Customers ({distinctCustomers.length})</option>
                    {distinctCustomers.map(c => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Filter Status */}
                <div>
                  <select
                    value={filterStatus}
                    onChange={e => setFilterStatus(e.target.value as any)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 bg-white text-slate-800 font-medium focus:outline-hidden focus:ring-1 focus:ring-emerald-600"
                  >
                    <option value="all">All Delivery Statuses</option>
                    <option value="Pending">Pending Only</option>
                    <option value="Delivered">Delivered Only</option>
                  </select>
                </div>
              </div>

              {/* Row 2: Multi-Field Quick-Assign Bar (Allows Bulk Modifying Customer, Development, Sales Order, and Color in Step 1!) */}
              <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-lg p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200/60 pb-2">
                  <div className="flex items-center gap-1.5 text-emerald-950 font-bold text-xs shrink-0">
                    <Sparkles className="w-4 h-4 text-emerald-700" />
                    <span>Quick Bulk Apply to Selected ({selectedIds.size}):</span>
                  </div>

                  {/* Field Selector Tabs */}
                  <div className="flex items-center bg-white/80 p-0.5 rounded-md border border-emerald-200 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setStep1QuickTab('customer')}
                      className={`px-2.5 py-1 rounded transition-all cursor-pointer flex items-center gap-1 ${
                        step1QuickTab === 'customer'
                          ? 'bg-[#04342c] text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Customer</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setStep1QuickTab('development')}
                      className={`px-2.5 py-1 rounded transition-all cursor-pointer flex items-center gap-1 ${
                        step1QuickTab === 'development'
                          ? 'bg-[#04342c] text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      <span>Development</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setStep1QuickTab('salesOrder')}
                      className={`px-2.5 py-1 rounded transition-all cursor-pointer flex items-center gap-1 ${
                        step1QuickTab === 'salesOrder'
                          ? 'bg-[#04342c] text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Sales Order</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setStep1QuickTab('color')}
                      className={`px-2.5 py-1 rounded transition-all cursor-pointer flex items-center gap-1 ${
                        step1QuickTab === 'color'
                          ? 'bg-[#04342c] text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Palette className="w-3.5 h-3.5" />
                      <span>Color</span>
                    </button>
                  </div>
                </div>

                {/* Tab Content: Customer */}
                {step1QuickTab === 'customer' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[200px] max-w-md">
                      <input
                        type="text"
                        list="step1-distinct-customer-list"
                        value={step1CustomerInput}
                        onChange={e => setStep1CustomerInput(e.target.value)}
                        placeholder="Type or select Customer Name..."
                        className="w-full px-3 py-1.5 text-xs rounded-md border border-emerald-300 bg-white text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-emerald-600"
                      />
                      <datalist id="step1-distinct-customer-list">
                        {distinctCustomers.map(c => (
                          <option key={c} value={c} />
                        ))}
                      </datalist>
                    </div>

                    <button
                      type="button"
                      disabled={!step1CustomerInput.trim() || selectedIds.size === 0}
                      onClick={handleStep1ApplyCustomer}
                      className="px-3.5 py-1.5 rounded-md bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold transition-all shadow-xs cursor-pointer shrink-0"
                      title="Assign this Customer Name to all selected batches immediately"
                    >
                      Apply Customer to Selected ({selectedIds.size})
                    </button>
                  </div>
                )}

                {/* Tab Content: Development */}
                {step1QuickTab === 'development' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[200px] max-w-md">
                      <input
                        type="text"
                        list="step1-distinct-dev-list"
                        value={step1DevInput}
                        onChange={e => setStep1DevInput(e.target.value.toUpperCase())}
                        placeholder="Enter Development Code (e.g. DPOSV0601A, PVPEEL002D)..."
                        className="w-full px-3 py-1.5 text-xs font-mono font-bold uppercase rounded-md border border-emerald-300 bg-white text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-emerald-600"
                      />
                      <datalist id="step1-distinct-dev-list">
                        {distinctDevs.map(d => (
                          <option key={d} value={d} />
                        ))}
                      </datalist>
                    </div>

                    <button
                      type="button"
                      disabled={!step1DevInput.trim() || selectedIds.size === 0}
                      onClick={handleStep1ApplyDev}
                      className="px-3.5 py-1.5 rounded-md bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold transition-all shadow-xs cursor-pointer shrink-0"
                      title="Assign this Development Code to all selected batches immediately"
                    >
                      Apply Dev to Selected ({selectedIds.size})
                    </button>
                  </div>
                )}

                {/* Tab Content: Sales Order */}
                {step1QuickTab === 'salesOrder' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[200px] max-w-md">
                      <input
                        type="text"
                        list="step1-distinct-so-list"
                        value={step1SalesOrderInput}
                        onChange={e => setStep1SalesOrderInput(e.target.value.toUpperCase())}
                        placeholder="Enter Sales Order / SO# (e.g. SMS2600081, SO-9401)..."
                        className="w-full px-3 py-1.5 text-xs font-mono font-bold uppercase rounded-md border border-emerald-300 bg-white text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-emerald-600"
                      />
                      <datalist id="step1-distinct-so-list">
                        {distinctSalesOrders.map(s => (
                          <option key={s} value={s} />
                        ))}
                      </datalist>
                    </div>

                    <button
                      type="button"
                      disabled={!step1SalesOrderInput.trim() || selectedIds.size === 0}
                      onClick={handleStep1ApplySalesOrder}
                      className="px-3.5 py-1.5 rounded-md bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold transition-all shadow-xs cursor-pointer shrink-0"
                      title="Assign this Sales Order to all selected batches immediately"
                    >
                      Apply SO to Selected ({selectedIds.size})
                    </button>
                  </div>
                )}

                {/* Tab Content: Color */}
                {step1QuickTab === 'color' && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[180px] max-w-md">
                        <input
                          type="text"
                          list="step1-distinct-color-list"
                          value={step1ColorInput}
                          onChange={e => setStep1ColorInput(e.target.value)}
                          placeholder="Type or select Color (e.g. Black, Navy Blue, Off White)..."
                          className="w-full px-3 py-1.5 text-xs rounded-md border border-emerald-300 bg-white text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-emerald-600"
                        />
                        <datalist id="step1-distinct-color-list">
                          {distinctColors.map(c => (
                            <option key={c} value={c} />
                          ))}
                        </datalist>
                      </div>

                      <button
                        type="button"
                        disabled={!step1ColorInput.trim() || selectedIds.size === 0}
                        onClick={() => handleStep1ApplyColor()}
                        className="px-3.5 py-1.5 rounded-md bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold transition-all shadow-xs cursor-pointer shrink-0"
                      >
                        Apply Color to Selected ({selectedIds.size})
                      </button>
                    </div>

                    {/* Quick Swatches in Step 1 */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[10.5px] font-bold text-emerald-950 mr-1">Quick Presets:</span>
                      {COLOR_PRESETS.map(preset => (
                        <button
                          key={preset.name}
                          type="button"
                          disabled={selectedIds.size === 0}
                          onClick={() => {
                            setStep1ColorInput(preset.name);
                            handleStep1ApplyColor(preset.name);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-white hover:bg-emerald-100 disabled:opacity-50 border border-slate-200 transition-all cursor-pointer shadow-2xs"
                          title={`Click to set color "${preset.name}" to all selected batches`}
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                            style={{
                              backgroundColor: preset.hex,
                              border: preset.border ? '1px solid #cbd5e1' : 'none',
                            }}
                          />
                          <span>{preset.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {step1Toast && (
                  <div className="text-xs font-bold text-emerald-800 flex items-center gap-1 bg-white px-2.5 py-1 rounded border border-emerald-300 animate-in fade-in">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>{step1Toast}</span>
                  </div>
                )}
              </div>

              {/* Row 3: Selection Bar with Select All Filtered & Global Count */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={isAllFilteredSelected ? handleDeselectFiltered : handleSelectAllFiltered}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#04342c] text-white hover:bg-[#032620] text-xs font-bold transition-all shadow-2xs cursor-pointer"
                  >
                    {isAllFilteredSelected ? (
                      <>
                        <CheckSquare className="w-3.5 h-3.5 text-emerald-300" />
                        <span>Deselect Filtered ({filteredBatches.length})</span>
                      </>
                    ) : (
                      <>
                        <Square className="w-3.5 h-3.5 text-emerald-300" />
                        <span>Select Filtered All ({filteredBatches.length})</span>
                      </>
                    )}
                  </button>

                  {selectedIds.size > 0 && (
                    <button
                      type="button"
                      onClick={handleClearAllSelection}
                      className="px-2.5 py-1.5 rounded-md border border-slate-300 hover:bg-slate-100 text-red-600 text-xs font-semibold cursor-pointer"
                    >
                      Clear Selection ({selectedIds.size})
                    </button>
                  )}

                  <span className="text-xs font-medium text-slate-600 ml-1">
                    Showing <strong className="text-slate-800">{filteredBatches.length}</strong> matching batches
                    {filterDev !== 'all' && (
                      <span className="ml-1 text-emerald-800 font-bold bg-emerald-100 px-1.5 py-0.5 rounded border border-emerald-300">
                        Dev: {filterDev}
                      </span>
                    )}
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <div className="text-xs">
                    <span className="font-bold text-slate-700">Total Selected: </span>
                    <span className="font-black text-emerald-800 bg-emerald-100 px-2.5 py-0.5 rounded-full border border-emerald-300">
                      {selectedIds.size} batches
                    </span>
                  </div>

                  <button
                    type="button"
                    disabled={selectedIds.size === 0}
                    onClick={handleProceedToModify}
                    className={`flex items-center gap-1.5 px-4 py-1.5 rounded-md text-xs font-bold transition-all shadow-xs cursor-pointer ${
                      selectedIds.size > 0
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                    }`}
                  >
                    <span>Proceed to Modify Information ({selectedIds.size})</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Multi-Development Selection Feedback Banner */}
              {selectedIds.size > 0 && selectedDevsBreakdown && (
                <div className="bg-slate-100 border border-slate-200 rounded px-3 py-1.5 text-[11px] text-slate-700 flex items-center justify-between">
                  <span>
                    <strong>Selected across developments: </strong>
                    <span className="font-mono text-emerald-800 font-bold">{selectedDevsBreakdown}</span>
                  </span>
                  <span className="text-slate-500 italic">
                    Selections are retained when you switch developments
                  </span>
                </div>
              )}
            </div>

            {/* Batch Table */}
            <div className="flex-1 overflow-auto p-4">
              <div className="bg-white rounded-lg border border-slate-200 shadow-2xs overflow-hidden">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-[#04342c] text-white uppercase text-[10.5px] font-semibold tracking-wider sticky top-0 z-10">
                    <tr>
                      <th className="py-2.5 px-3 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={isAllFilteredSelected}
                          onChange={isAllFilteredSelected ? handleDeselectFiltered : handleSelectAllFiltered}
                          className="rounded border-emerald-400 text-emerald-600 focus:ring-0 cursor-pointer"
                        />
                      </th>
                      <th className="py-2.5 px-3">SL</th>
                      <th className="py-2.5 px-3">Grade</th>
                      <th className="py-2.5 px-3">Batch ID</th>
                      <th className="py-2.5 px-3">Development</th>
                      <th className="py-2.5 px-3">Customer</th>
                      <th className="py-2.5 px-3">Color</th>
                      <th className="py-2.5 px-3 text-center">Rolls</th>
                      <th className="py-2.5 px-3 text-right">KG</th>
                      <th className="py-2.5 px-3 text-center">Status</th>
                      <th className="py-2.5 px-3 text-center">Priority</th>
                      <th className="py-2.5 px-3">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredBatches.length === 0 ? (
                      <tr>
                        <td colSpan={12} className="py-12 text-center text-slate-400">
                          No batches found matching the selected filters.
                        </td>
                      </tr>
                    ) : (
                      filteredBatches.map((rec, index) => {
                        const isSelected = selectedIds.has(rec.id);
                        const recGrade = resolveDeliveryGrade(rec);
                        return (
                          <tr
                            key={rec.id}
                            onClick={() => toggleSelect(rec.id)}
                            className={`cursor-pointer transition-colors ${
                              isSelected ? 'bg-emerald-50 hover:bg-emerald-100/70' : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="py-2 px-3 text-center" onClick={e => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelect(rec.id)}
                                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                              />
                            </td>
                            <td className="py-2 px-3 font-mono text-[11px] text-slate-500">{rec.sl || index + 1}</td>
                            <td className="py-2 px-3">
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                                  recGrade === 'Sample'
                                    ? 'bg-purple-100 text-purple-800 border-purple-200'
                                    : recGrade === 'B'
                                    ? 'bg-blue-100 text-blue-800 border-blue-200'
                                    : recGrade === 'C'
                                    ? 'bg-amber-100 text-amber-800 border-amber-200'
                                    : recGrade === 'D'
                                    ? 'bg-rose-100 text-rose-800 border-rose-200'
                                    : 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                }`}
                              >
                                {recGrade}
                              </span>
                            </td>
                            <td className="py-2 px-3 font-mono font-bold text-slate-900">{rec.batch}</td>
                            <td className="py-2 px-3 font-mono font-bold text-[#04342c]">{rec.development}</td>
                            <td className="py-2 px-3 font-medium text-slate-700">
                              {rec.customerName ? (
                                <span className="font-semibold text-slate-800">{rec.customerName}</span>
                              ) : (
                                <span className="text-amber-600 italic text-[11px]">No customer</span>
                              )}
                            </td>
                            <td className="py-2 px-3">
                              {rec.color ? (
                                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 font-medium text-[11px] border border-slate-200">
                                  <span className="w-2 h-2 rounded-full bg-slate-600 shrink-0" />
                                  {rec.color}
                                </span>
                              ) : (
                                <span className="text-slate-400 text-[11px] italic">Not set</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-center font-bold">{rec.rollQty}</td>
                            <td className="py-2 px-3 text-right font-bold text-slate-800">{rec.kgQty}</td>
                            <td className="py-2 px-3 text-center">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  rec.status === 'Delivered'
                                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                    : 'bg-amber-100 text-amber-800 border border-amber-300'
                                }`}
                              >
                                {rec.status}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-center">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10.5px] font-bold ${
                                  rec.priority === 'High'
                                    ? 'bg-red-100 text-red-800'
                                    : rec.priority === 'Hold'
                                    ? 'bg-orange-100 text-orange-800'
                                    : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {rec.priority || 'Regular'}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-slate-500 font-mono text-[11px]">
                              {(rec.receivedAt || rec.createdAt || '').split(' ')[0]}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Step 1 Footer */}
            <div className="p-3.5 bg-white border-t border-slate-200 flex items-center justify-between shrink-0">
              <div className="text-xs text-slate-500">
                You can select batches across multiple developments. Selections are kept safe when switching filters.
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-1.5 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-semibold"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={selectedIds.size === 0}
                  onClick={handleProceedToModify}
                  className={`flex items-center gap-1.5 px-4 py-1.5 rounded-md text-xs font-bold transition-all shadow-xs cursor-pointer ${
                    selectedIds.size > 0
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  <span>Proceed to Modify ({selectedIds.size})</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* SCREEN 2: MODIFY BATCH INFORMATION */}
        {step === 2 && (
          <div className="flex-1 flex flex-col overflow-hidden bg-slate-50">
            {/* Top Bar with Back button and Quick Overview */}
            <div className="px-5 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>← Back to Batch Selection</span>
                </button>
                <span className="text-xs text-slate-500">
                  Modifying <strong className="text-emerald-700 font-bold">{editingRows.length}</strong> selected batches
                </span>
              </div>

              {/* KPI Badges */}
              <div className="flex items-center gap-2 text-xs">
                <span className="bg-slate-100 text-slate-800 px-2.5 py-1 rounded font-medium border border-slate-200">
                  Total Rolls: <strong>{modifyMetrics.totalRolls}</strong>
                </span>
                <span className="bg-slate-100 text-slate-800 px-2.5 py-1 rounded font-medium border border-slate-200">
                  Total KG: <strong>{modifyMetrics.totalKg}</strong>
                </span>
                <span className="bg-emerald-50 text-emerald-800 px-2.5 py-1 rounded font-bold border border-emerald-200">
                  Colors: {modifyMetrics.uniqueColors}
                </span>
                <span className="bg-emerald-50 text-emerald-800 px-2.5 py-1 rounded font-bold border border-emerald-200">
                  Customers: {modifyMetrics.uniqueCustomers}
                </span>
              </div>
            </div>

            {/* Scrollable Center: Customer Name & Color Focus + Batch Table */}
            <div className="flex-1 overflow-auto p-4 space-y-4">
              {/* PRIMARY BULK CONTROLS: DEVELOPMENT, CUSTOMER NAME, COLOR, AND SALES ORDER */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* 1. BULK DEVELOPMENT */}
                <div className="bg-white rounded-lg border border-slate-200 p-4 shadow-2xs space-y-2.5">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <div className="flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-emerald-700" />
                      <h3 className="text-xs font-black text-slate-800 uppercase tracking-wide">
                        Bulk Development Code
                      </h3>
                    </div>
                    <span className="text-[11px] text-slate-500">Apply to all or empty</span>
                  </div>

                  <div className="space-y-2">
                    <div className="relative">
                      <input
                        type="text"
                        list="step2-distinct-dev-list"
                        value={bulkDevInput}
                        onChange={e => setBulkDevInput(e.target.value.toUpperCase())}
                        placeholder="Enter Development Code (e.g., DEV-001)..."
                        className="w-full px-3 py-2 text-xs font-mono font-bold uppercase rounded-md border border-slate-300 text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-emerald-600"
                      />
                      <datalist id="step2-distinct-dev-list">
                        {distinctDevs.map(d => (
                          <option key={d} value={d} />
                        ))}
                      </datalist>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!bulkDevInput.trim()}
                        onClick={handleApplyBulkDev}
                        className="px-3.5 py-1.5 rounded-md bg-[#04342c] hover:bg-[#032620] disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold transition-all shadow-xs cursor-pointer"
                      >
                        Apply Dev to ALL ({editingRows.length})
                      </button>

                      <button
                        type="button"
                        disabled={!bulkDevInput.trim()}
                        onClick={handleFillEmptyDev}
                        className="px-3 py-1.5 rounded-md border border-slate-300 hover:bg-slate-100 disabled:bg-slate-100 disabled:text-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        Fill Only Empty Dev Rows
                      </button>
                    </div>
                  </div>
                </div>

                {/* 2. BULK CUSTOMER NAME */}
                <div className="bg-white rounded-lg border border-slate-200 p-4 shadow-2xs space-y-2.5">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <div className="flex items-center gap-2">
                      <UserCheck className="w-4 h-4 text-emerald-700" />
                      <h3 className="text-xs font-black text-slate-800 uppercase tracking-wide">
                        Bulk Customer Name
                      </h3>
                    </div>
                    <span className="text-[11px] text-slate-500">Apply to all or empty</span>
                  </div>

                  <div className="space-y-2">
                    <div className="relative">
                      <input
                        type="text"
                        list="step2-distinct-customer-list"
                        value={bulkCustomerInput}
                        onChange={e => setBulkCustomerInput(e.target.value)}
                        placeholder="Enter Customer / Buyer Name..."
                        className="w-full px-3 py-2 text-xs font-semibold rounded-md border border-slate-300 text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-emerald-600"
                      />
                      <datalist id="step2-distinct-customer-list">
                        {distinctCustomers.map(c => (
                          <option key={c} value={c} />
                        ))}
                      </datalist>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!bulkCustomerInput.trim()}
                        onClick={handleApplyBulkCustomer}
                        className="px-3.5 py-1.5 rounded-md bg-[#04342c] hover:bg-[#032620] disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold transition-all shadow-xs cursor-pointer"
                      >
                        Apply Customer to ALL ({editingRows.length})
                      </button>

                      <button
                        type="button"
                        disabled={!bulkCustomerInput.trim()}
                        onClick={handleFillEmptyCustomer}
                        className="px-3 py-1.5 rounded-md border border-slate-300 hover:bg-slate-100 disabled:bg-slate-100 disabled:text-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        Fill Only Empty Customer Rows
                      </button>
                    </div>
                  </div>
                </div>

                {/* 3. COLOR FOCUS ("mostly color") */}
                <div className="bg-white rounded-lg border border-slate-200 p-4 shadow-2xs space-y-2.5">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <div className="flex items-center gap-2">
                      <Palette className="w-4 h-4 text-emerald-700" />
                      <h3 className="text-xs font-black text-slate-800 uppercase tracking-wide">
                        Bulk Color / Shade ("Mostly Color")
                      </h3>
                    </div>
                    <span className="text-[11px] text-slate-500">Preset swatches & custom</span>
                  </div>

                  {/* Swatches Bar */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {COLOR_PRESETS.map(preset => (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() => setBulkColorInput(preset.name)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold transition-all cursor-pointer border ${
                          bulkColorInput.toLowerCase() === preset.name.toLowerCase()
                            ? 'bg-[#04342c] text-white border-[#04342c] ring-2 ring-emerald-400'
                            : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 shadow-xs"
                          style={{
                            backgroundColor: preset.hex,
                            border: preset.border ? '1px solid #cbd5e1' : 'none',
                          }}
                        />
                        <span>{preset.name}</span>
                      </button>
                    ))}
                  </div>

                  <div className="space-y-2 pt-1">
                    <div className="relative">
                      <input
                        type="text"
                        list="step2-distinct-color-list"
                        value={bulkColorInput}
                        onChange={e => setBulkColorInput(e.target.value)}
                        placeholder="Enter or select color name..."
                        className="w-full px-3 py-1.5 text-xs rounded-md border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-emerald-600 font-medium"
                      />
                      <datalist id="step2-distinct-color-list">
                        {distinctColors.map(col => (
                          <option key={col} value={col} />
                        ))}
                      </datalist>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!bulkColorInput.trim()}
                        onClick={() => handleApplyBulkColor(bulkColorInput)}
                        className="px-3.5 py-1.5 rounded-md bg-[#04342c] text-white hover:bg-[#032620] disabled:bg-slate-200 disabled:text-slate-400 text-xs font-bold transition-all shadow-xs cursor-pointer"
                      >
                        Apply Color to ALL ({editingRows.length})
                      </button>

                      <button
                        type="button"
                        disabled={!bulkColorInput.trim()}
                        onClick={() => handleFillEmptyColors(bulkColorInput)}
                        className="px-3 py-1.5 rounded-md border border-slate-300 hover:bg-slate-100 disabled:bg-slate-100 disabled:text-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        Fill Only Empty Color Rows
                      </button>
                    </div>
                  </div>
                </div>

                {/* 4. BULK SALES ORDER (SO#) */}
                <div className="bg-white rounded-lg border border-slate-200 p-4 shadow-2xs space-y-2.5">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <div className="flex items-center gap-2">
                      <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                      <h3 className="text-xs font-black text-slate-800 uppercase tracking-wide">
                        Bulk Sales Order (SO)
                      </h3>
                    </div>
                    <span className="text-[11px] text-slate-500">Apply to all or empty</span>
                  </div>

                  <div className="space-y-2">
                    <div className="relative">
                      <input
                        type="text"
                        list="step2-distinct-so-list"
                        value={bulkSalesOrderInput}
                        onChange={e => setBulkSalesOrderInput(e.target.value.toUpperCase())}
                        placeholder="Enter Sales Order (SO #)..."
                        className="w-full px-3 py-2 text-xs font-mono font-bold uppercase rounded-md border border-slate-300 text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-emerald-600"
                      />
                      <datalist id="step2-distinct-so-list">
                        {distinctSalesOrders.map(s => (
                          <option key={s} value={s} />
                        ))}
                      </datalist>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!bulkSalesOrderInput.trim()}
                        onClick={handleApplyBulkSalesOrder}
                        className="px-3.5 py-1.5 rounded-md bg-[#04342c] hover:bg-[#032620] disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold transition-all shadow-xs cursor-pointer"
                      >
                        Apply SO to ALL ({editingRows.length})
                      </button>

                      <button
                        type="button"
                        disabled={!bulkSalesOrderInput.trim()}
                        onClick={handleFillEmptySalesOrder}
                        className="px-3 py-1.5 rounded-md border border-slate-300 hover:bg-slate-100 disabled:bg-slate-100 disabled:text-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        Fill Only Empty SO Rows
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* QUICK PRIORITY & STATUS BAR */}
              <div className="bg-slate-50 rounded-lg border border-slate-200 p-3 shadow-2xs flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                    Quick Apply Attributes:
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-4">
                  {/* Bulk Grade */}
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold text-slate-600 uppercase">Grade:</span>
                    <select
                      value={bulkGradeInput}
                      onChange={e => setBulkGradeInput(e.target.value as any)}
                      className="px-2.5 py-1 text-xs rounded border border-slate-300 bg-white font-medium"
                    >
                      <option value="">Select...</option>
                      {RECEIVE_GRADES.map(g => (
                        <option key={g} value={g}>
                          {g === 'Sample' ? 'Sample' : `Grade ${g}`}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!bulkGradeInput}
                      onClick={handleApplyBulkGrade}
                      className="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold cursor-pointer"
                    >
                      Apply
                    </button>
                  </div>

                  {/* Bulk Priority */}
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold text-slate-600 uppercase">Priority:</span>
                    <select
                      value={bulkPriorityInput}
                      onChange={e => setBulkPriorityInput(e.target.value as any)}
                      className="px-2.5 py-1 text-xs rounded border border-slate-300 bg-white font-medium"
                    >
                      <option value="">Select...</option>
                      <option value="Regular">Regular</option>
                      <option value="High">High</option>
                      <option value="Hold">Hold</option>
                    </select>
                    <button
                      type="button"
                      disabled={!bulkPriorityInput}
                      onClick={handleApplyBulkPriority}
                      className="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold cursor-pointer"
                    >
                      Apply
                    </button>
                  </div>

                  {/* Bulk Status */}
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold text-slate-600 uppercase">Status:</span>
                    <select
                      value={bulkStatusInput}
                      onChange={e => setBulkStatusInput(e.target.value as any)}
                      className="px-2.5 py-1 text-xs rounded border border-slate-300 bg-white font-medium"
                    >
                      <option value="">Select...</option>
                      <option value="Pending">Pending</option>
                      <option value="Delivered">Delivered</option>
                    </select>
                    <button
                      type="button"
                      disabled={!bulkStatusInput}
                      onClick={handleApplyBulkStatus}
                      className="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold cursor-pointer"
                    >
                      Apply
                    </button>
                  </div>

                  {/* Bulk Receive Date */}
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold text-slate-600 uppercase">Receive Date:</span>
                    <input
                      type="date"
                      value={bulkReceiveDateInput}
                      onChange={e => setBulkReceiveDateInput(e.target.value)}
                      className="px-2 py-1 text-xs font-mono rounded border border-slate-300 bg-white"
                    />
                    <button
                      type="button"
                      disabled={!bulkReceiveDateInput}
                      onClick={handleApplyBulkReceiveDate}
                      className="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold cursor-pointer"
                    >
                      Apply
                    </button>
                  </div>

                  {/* Bulk Delivery Date */}
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold text-slate-600 uppercase">Delivery Date:</span>
                    <input
                      type="date"
                      value={bulkDeliveryDateInput}
                      onChange={e => setBulkDeliveryDateInput(e.target.value)}
                      className="px-2 py-1 text-xs font-mono rounded border border-slate-300 bg-white"
                    />
                    <button
                      type="button"
                      disabled={!bulkDeliveryDateInput}
                      onClick={handleApplyBulkDeliveryDate}
                      className="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold cursor-pointer"
                    >
                      Apply
                    </button>
                  </div>
                </div>
              </div>

              {/* ROW 3: INTERACTIVE BATCH TABLE WITH CUSTOMER & COLOR PER ROW */}
              <div className="bg-white rounded-lg border border-slate-200 shadow-2xs overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-100/80 border-b border-slate-200 flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-800 uppercase text-[11px]">
                    Batch Rows ({editingRows.length}) — Customize Customer, Color, and Qty
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Directly edit any field below
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-slate-700">
                    <thead className="bg-[#04342c] text-white uppercase text-[10.5px] font-semibold tracking-wider">
                      <tr>
                        <th className="py-2 px-3 w-8">#</th>
                        <th className="py-2 px-3">Batch ID</th>
                        <th className="py-2 px-3 w-24">Grade</th>
                        <th className="py-2 px-3">Development</th>
                        <th className="py-2 px-3">Customer Name</th>
                        <th className="py-2 px-3">Color ("Mostly Color")</th>
                        <th className="py-2 px-3">Sales Order (SO)</th>
                        <th className="py-2 px-3 w-20 text-center">Rolls</th>
                        <th className="py-2 px-3 w-24 text-right">KG</th>
                        <th className="py-2 px-3 w-28 text-center">Priority</th>
                        <th className="py-2 px-3 w-28 text-center">Status</th>
                        <th className="py-2 px-3 w-36">Receive Date</th>
                        <th className="py-2 px-3 w-36">Delivery Date</th>
                        <th className="py-2 px-3 w-10 text-center">Remove</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {editingRows.map((row, index) => {
                        return (
                          <tr key={row.id} className="hover:bg-slate-50">
                            <td className="py-2 px-3 font-mono text-[11px] text-slate-400">{index + 1}</td>

                            {/* Batch ID (Reference) */}
                            <td className="py-2 px-3">
                              <span className="font-mono font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                                {row.batch}
                              </span>
                            </td>

                            {/* Grade */}
                            <td className="py-2 px-3">
                              <select
                                value={resolveDeliveryGrade(row)}
                                onChange={e => handleRowChange(row.id, 'grade', e.target.value)}
                                className="px-1.5 py-1 text-xs rounded border border-slate-300 bg-white font-bold"
                              >
                                {RECEIVE_GRADES.map(g => (
                                  <option key={g} value={g}>
                                    {g}
                                  </option>
                                ))}
                              </select>
                            </td>

                            {/* Development */}
                            <td className="py-2 px-3">
                              <input
                                type="text"
                                value={row.development}
                                onChange={e => handleRowChange(row.id, 'development', e.target.value.toUpperCase())}
                                className="w-32 px-2 py-1 text-xs font-mono font-bold uppercase rounded border border-slate-300 focus:ring-1 focus:ring-emerald-600"
                              />
                            </td>

                            {/* Customer Name */}
                            <td className="py-2 px-3">
                              <input
                                type="text"
                                list={`row-customer-list-${row.id}`}
                                value={row.customerName || ''}
                                onChange={e => handleRowChange(row.id, 'customerName', e.target.value)}
                                placeholder="Customer Name"
                                className="w-40 px-2 py-1 text-xs font-semibold rounded border border-slate-300 focus:ring-1 focus:ring-emerald-600"
                              />
                              <datalist id={`row-customer-list-${row.id}`}>
                                {distinctCustomers.map(c => (
                                  <option key={c} value={c} />
                                ))}
                              </datalist>
                            </td>

                            {/* Color: Key Feature */}
                            <td className="py-2 px-3">
                              <div className="flex items-center gap-1.5">
                                {/* Color dot preview */}
                                <span
                                  className="w-3.5 h-3.5 rounded-full shrink-0 shadow-2xs border border-slate-300"
                                  style={{
                                    backgroundColor:
                                      COLOR_PRESETS.find(
                                        p => p.name.toLowerCase() === (row.color || '').toLowerCase()
                                      )?.hex || '#cbd5e1',
                                  }}
                                />
                                <input
                                  type="text"
                                  list={`color-list-${row.id}`}
                                  value={row.color || ''}
                                  onChange={e => handleRowChange(row.id, 'color', e.target.value)}
                                  placeholder="Select / type color"
                                  className="w-36 px-2 py-1 text-xs font-medium rounded border border-slate-300 focus:ring-1 focus:ring-emerald-600"
                                />
                                <datalist id={`color-list-${row.id}`}>
                                  {COLOR_PRESETS.map(p => (
                                    <option key={p.name} value={p.name} />
                                  ))}
                                </datalist>
                              </div>
                            </td>

                            {/* Sales Order (SO) */}
                            <td className="py-2 px-3">
                              <input
                                type="text"
                                list={`row-so-list-${row.id}`}
                                value={row.salesOrder || ''}
                                onChange={e => handleRowChange(row.id, 'salesOrder', e.target.value.toUpperCase())}
                                placeholder="SO #"
                                className="w-28 px-2 py-1 text-xs font-mono font-bold uppercase rounded border border-slate-300 focus:ring-1 focus:ring-emerald-600"
                              />
                              <datalist id={`row-so-list-${row.id}`}>
                                {distinctSalesOrders.map(s => (
                                  <option key={s} value={s} />
                                ))}
                              </datalist>
                            </td>

                            {/* Rolls */}
                            <td className="py-2 px-3 text-center">
                              <input
                                type="number"
                                min="0"
                                value={row.rollQty}
                                onChange={e => handleRowChange(row.id, 'rollQty', parseInt(e.target.value, 10) || 0)}
                                className="w-16 px-1.5 py-1 text-xs text-center font-bold rounded border border-slate-300 focus:ring-1 focus:ring-emerald-600"
                              />
                            </td>

                            {/* KG */}
                            <td className="py-2 px-3 text-right">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={row.kgQty}
                                onChange={e => handleRowChange(row.id, 'kgQty', parseFloat(e.target.value) || 0)}
                                className="w-20 px-1.5 py-1 text-xs text-right font-bold rounded border border-slate-300 focus:ring-1 focus:ring-emerald-600"
                              />
                            </td>

                            {/* Priority */}
                            <td className="py-2 px-3 text-center">
                              <select
                                value={row.priority || 'Regular'}
                                onChange={e => handleRowChange(row.id, 'priority', e.target.value)}
                                className="px-1.5 py-1 text-xs rounded border border-slate-300 bg-white"
                              >
                                <option value="Regular">Regular</option>
                                <option value="High">High</option>
                                <option value="Hold">Hold</option>
                              </select>
                            </td>

                            {/* Status */}
                            <td className="py-2 px-3 text-center">
                              <select
                                value={row.status}
                                onChange={e => {
                                  const next = e.target.value as DeliveryStatus;
                                  handleRowChange(row.id, 'status', next);
                                  if (next === 'Pending') {
                                    handleRowChange(row.id, 'deliveredAt', null);
                                  }
                                }}
                                className={`px-1.5 py-1 text-xs rounded border font-bold ${
                                  row.status === 'Delivered'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                    : 'bg-amber-50 text-amber-800 border-amber-300'
                                }`}
                              >
                                <option value="Pending">Pending</option>
                                <option value="Delivered">Delivered</option>
                              </select>
                            </td>

                            {/* Receive Date */}
                            <td className="py-2 px-3">
                              <input
                                type="date"
                                value={(row.receivedAt || '').slice(0, 10)}
                                onChange={e => {
                                  const d = e.target.value;
                                  if (!d) return;
                                  const t = (row.receivedAt || '').split(' ')[1] || '09:00:00';
                                  handleRowChange(row.id, 'receivedAt', `${d} ${t}`);
                                }}
                                className="px-1.5 py-1 text-xs font-mono rounded border border-slate-300 bg-white focus:ring-1 focus:ring-emerald-600"
                              />
                            </td>

                            {/* Delivery Date */}
                            <td className="py-2 px-3">
                              <input
                                type="date"
                                value={(row.deliveredAt || '').slice(0, 10)}
                                onChange={e => {
                                  const d = e.target.value;
                                  if (!d) {
                                    handleRowChange(row.id, 'deliveredAt', null);
                                    handleRowChange(row.id, 'status', 'Pending');
                                    return;
                                  }
                                  const t = (row.deliveredAt || '').split(' ')[1] || '12:00:00';
                                  handleRowChange(row.id, 'deliveredAt', `${d} ${t}`);
                                  handleRowChange(row.id, 'status', 'Delivered');
                                }}
                                className="px-1.5 py-1 text-xs font-mono rounded border border-slate-300 bg-white focus:ring-1 focus:ring-emerald-600"
                              />
                            </td>

                            {/* Remove Row */}
                            <td className="py-2 px-3 text-center">
                              <button
                                type="button"
                                onClick={() => handleRemoveRowFromEdit(row.id)}
                                className="text-slate-400 hover:text-red-600 p-1 rounded hover:bg-slate-100 transition-colors"
                                title="Exclude this batch from bulk modification"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Step 2 Footer */}
            <div className="p-4 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="px-3.5 py-2 rounded-md border border-slate-300 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  ← Back to Selection
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-md border border-slate-200 hover:bg-slate-50 text-xs text-slate-500 cursor-pointer"
                >
                  Cancel
                </button>
              </div>

              <div className="flex items-center gap-3">
                <span className="text-xs text-slate-600">
                  Ready to update <strong className="text-slate-900">{editingRows.length}</strong> batches
                </span>

                <button
                  type="button"
                  onClick={handleSaveAll}
                  disabled={editingRows.length === 0}
                  className="flex items-center gap-2 px-5 py-2 rounded-md bg-[#04342c] hover:bg-[#032620] text-white text-xs font-black uppercase tracking-wide transition-all shadow-md cursor-pointer"
                >
                  <Save className="w-4 h-4 text-emerald-300" />
                  <span>Save All Changes ({editingRows.length})</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
