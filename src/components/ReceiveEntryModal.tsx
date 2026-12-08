import React, { useState, useEffect, useMemo, useRef } from 'react';
import { DeliveryRecord, ReceiveGrade, ReceiveRecord } from '../types';
import {
  applyKnittingPoPrefixForGrade,
  checkReceiveDuplicate,
  normalizeUpper,
  RECEIVE_GRADES,
  validateKnittingPoPrefix,
} from '../services/receiveValidation';
import { formatDateToYYYYMMDD } from '../services/storage';
import { round2 } from '../services/formatters';
import {
  X,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  PackagePlus,
  Link2,
  PlusCircle,
  Loader2,
} from 'lucide-react';

export interface ReceiveFormPayload {
  grade: ReceiveGrade;
  development: string;
  customerName: string;
  batch: string;
  batchDeliveryDate: string;
  knittingPo: string;
  yarnLot: string;
  rollQty: number;
  kgQty: number;
  receiveDate: string;
  receivedBy: string;
  isOpeningStock: boolean;
  isPurchasedStock?: boolean;
  remarks?: string;
}

interface ReceiveEntryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (
    payload: ReceiveFormPayload,
    editTarget?: ReceiveRecord | null
  ) => Promise<{ success: boolean; warning?: string; error?: string }>;
  existingReceives: ReceiveRecord[];
  deliveries: DeliveryRecord[];
  editRecord?: ReceiveRecord | null;
  duplicateFrom?: ReceiveRecord | null;
  currentUser?: string;
}

const GRADE_STYLE: Record<ReceiveGrade, { active: string; idle: string }> = {
  A: {
    active: 'bg-emerald-700 text-white border-emerald-800 shadow-xs',
    idle: 'bg-emerald-50/70 text-emerald-800 border-emerald-200 hover:bg-emerald-100',
  },
  B: {
    active: 'bg-blue-700 text-white border-blue-800 shadow-xs',
    idle: 'bg-blue-50/70 text-blue-800 border-blue-200 hover:bg-blue-100',
  },
  C: {
    active: 'bg-amber-600 text-white border-amber-700 shadow-xs',
    idle: 'bg-amber-50/70 text-amber-800 border-amber-200 hover:bg-amber-100',
  },
  D: {
    active: 'bg-rose-700 text-white border-rose-800 shadow-xs',
    idle: 'bg-rose-50/70 text-rose-800 border-rose-200 hover:bg-rose-100',
  },
  Sample: {
    active: 'bg-purple-700 text-white border-purple-800 shadow-xs',
    idle: 'bg-purple-50/70 text-purple-800 border-purple-200 hover:bg-purple-100',
  },
};

export const ReceiveEntryModal: React.FC<ReceiveEntryModalProps> = ({
  isOpen,
  onClose,
  onSave,
  existingReceives,
  deliveries,
  editRecord = null,
  duplicateFrom = null,
  currentUser = 'Admin',
}) => {
  const todayStr = useMemo(() => formatDateToYYYYMMDD(new Date()), []);

  const [grade, setGrade] = useState<ReceiveGrade>('A');
  const [development, setDevelopment] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [batch, setBatch] = useState('');
  const [batchDeliveryDate, setBatchDeliveryDate] = useState(todayStr);
  const [knittingPo, setKnittingPo] = useState('K');
  const [yarnLot, setYarnLot] = useState('');
  const [rollQty, setRollQty] = useState('');
  const [kgQty, setKgQty] = useState('');
  const [receiveDate, setReceiveDate] = useState(todayStr);
  const [isOpeningStock, setIsOpeningStock] = useState(false);
  const [isPurchasedStock, setIsPurchasedStock] = useState(false);
  const [remarks, setRemarks] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const [showDevSuggestions, setShowDevSuggestions] = useState(false);
  const [showCustSuggestions, setShowCustSuggestions] = useState(false);
  const [showBatchSuggestions, setShowBatchSuggestions] = useState(false);
  const [showPoSuggestions, setShowPoSuggestions] = useState(false);
  const [showYarnSuggestions, setShowYarnSuggestions] = useState(false);

  const batchInputRef = useRef<HTMLInputElement>(null);
  const devContainerRef = useRef<HTMLDivElement>(null);
  const custContainerRef = useRef<HTMLDivElement>(null);
  const batchContainerRef = useRef<HTMLDivElement>(null);
  const poContainerRef = useRef<HTMLDivElement>(null);
  const yarnContainerRef = useRef<HTMLDivElement>(null);

  // Initialize form on open
  useEffect(() => {
    if (!isOpen) return;
    setSubmitError(null);
    setSuccessBanner(null);
    setIsSubmitting(false);

    if (editRecord) {
      setGrade(editRecord.grade);
      setDevelopment(editRecord.development || '');
      setCustomerName(editRecord.customerName || '');
      setBatch(editRecord.batch || '');
      setBatchDeliveryDate(editRecord.batchDeliveryDate || todayStr);
      setKnittingPo(editRecord.knittingPo || (editRecord.grade === 'Sample' ? 'SK' : 'K'));
      setYarnLot(editRecord.yarnLot || '');
      setRollQty(String(editRecord.rollQty || ''));
      setKgQty(String(editRecord.kgQty || ''));
      setReceiveDate(editRecord.receiveDate || todayStr);
      setIsOpeningStock(Boolean(editRecord.isOpeningStock));
      setIsPurchasedStock(Boolean(editRecord.isPurchasedStock));
      setRemarks(editRecord.remarks || '');
    } else if (duplicateFrom) {
      setGrade(duplicateFrom.grade);
      setDevelopment(duplicateFrom.development || '');
      setCustomerName(duplicateFrom.customerName || '');
      setBatch(duplicateFrom.batch || '');
      setBatchDeliveryDate(duplicateFrom.batchDeliveryDate || todayStr);
      setKnittingPo(duplicateFrom.knittingPo || (duplicateFrom.grade === 'Sample' ? 'SK' : 'K'));
      setYarnLot(duplicateFrom.yarnLot || '');
      setRollQty(String(duplicateFrom.rollQty || ''));
      setKgQty(String(duplicateFrom.kgQty || ''));
      setReceiveDate(todayStr);
      setIsOpeningStock(Boolean(duplicateFrom.isOpeningStock));
      setIsPurchasedStock(Boolean(duplicateFrom.isPurchasedStock));
      setRemarks(duplicateFrom.remarks || '');
    } else {
      setGrade('A');
      setDevelopment('');
      setCustomerName('');
      setBatch('');
      setBatchDeliveryDate(todayStr);
      setKnittingPo('K');
      setYarnLot('');
      setRollQty('');
      setKgQty('');
      setReceiveDate(todayStr);
      setIsOpeningStock(false);
      setIsPurchasedStock(false);
      setRemarks('');
    }
  }, [isOpen, editRecord, duplicateFrom, todayStr]);

  // Outside click to close suggestion popovers
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (devContainerRef.current && !devContainerRef.current.contains(target)) setShowDevSuggestions(false);
      if (custContainerRef.current && !custContainerRef.current.contains(target)) setShowCustSuggestions(false);
      if (batchContainerRef.current && !batchContainerRef.current.contains(target)) setShowBatchSuggestions(false);
      if (poContainerRef.current && !poContainerRef.current.contains(target)) setShowPoSuggestions(false);
      if (yarnContainerRef.current && !yarnContainerRef.current.contains(target)) setShowYarnSuggestions(false);
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Distinct autosuggest lists merged from Receives + Deliveries
  const distinctDevs = useMemo(() => {
    const set = new Set<string>();
    deliveries.forEach(d => {
      const v = normalizeUpper(d.development);
      if (v && v !== 'SAMPLE') set.add(v);
    });
    existingReceives.forEach(r => {
      const v = normalizeUpper(r.development);
      if (v && v !== 'SAMPLE') set.add(v);
    });
    return Array.from(set).sort();
  }, [deliveries, existingReceives]);

  const distinctCustomers = useMemo(() => {
    const set = new Set<string>(['R&D Sample']);
    deliveries.forEach(d => {
      const v = (d.customerName || '').trim();
      if (v) set.add(v);
    });
    existingReceives.forEach(r => {
      const v = (r.customerName || '').trim();
      if (v) set.add(v);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [deliveries, existingReceives]);

  const batchSuggestions = useMemo(() => {
    const map = new Map<
      string,
      { batch: string; development: string; customerName: string; source: 'Delivery' | 'Receive'; status?: string }
    >();
    deliveries.forEach(d => {
      if (d.isCancelled) return;
      const b = normalizeUpper(d.batch);
      if (!b) return;
      map.set(b, {
        batch: b,
        development: normalizeUpper(d.development),
        customerName: (d.customerName || '').trim(),
        source: 'Delivery',
        status: d.status,
      });
    });
    existingReceives.forEach(r => {
      const b = normalizeUpper(r.batch);
      if (!b || map.has(b)) return;
      map.set(b, {
        batch: b,
        development: normalizeUpper(r.development),
        customerName: (r.customerName || '').trim(),
        source: 'Receive',
      });
    });
    return Array.from(map.values()).sort((a, b) => a.batch.localeCompare(b.batch));
  }, [deliveries, existingReceives]);

  const distinctKnittingPos = useMemo(() => {
    const set = new Set<string>();
    existingReceives.forEach(r => {
      const po = normalizeUpper(r.knittingPo);
      if (po) set.add(po);
    });
    return Array.from(set).sort();
  }, [existingReceives]);

  const distinctYarnLots = useMemo(() => {
    const set = new Set<string>();
    existingReceives.forEach(r => {
      const y = normalizeUpper(r.yarnLot);
      if (y) set.add(y);
    });
    return Array.from(set).sort();
  }, [existingReceives]);

  // Live matched DeliveryRecord for selected/typed Batch
  const matchedDelivery = useMemo(() => {
    const normBatch = normalizeUpper(batch);
    if (!normBatch) return null;
    return (
      deliveries.find(d => !d.isCancelled && normalizeUpper(d.batch) === normBatch) || null
    );
  }, [batch, deliveries]);

  // Grade change handler: auto-switch Knitting PO prefix (K <-> SK) & customer default for Sample
  const handleGradeChange = (newGrade: ReceiveGrade) => {
    const prevGrade = grade;
    setGrade(newGrade);
    if (!isPurchasedStock) {
      setKnittingPo(prev => applyKnittingPoPrefixForGrade(prev, newGrade));
    }
    if (newGrade === 'Sample') {
      if (!customerName.trim()) {
        setCustomerName('R&D Sample');
      }
    } else if (prevGrade === 'Sample' && customerName.trim() === 'R&D Sample') {
      setCustomerName('');
    }
  };

  // Selecting a batch from dropdown auto-fills Development & Customer if blank (or from delivery)
  const handleSelectBatchSuggestion = (item: {
    batch: string;
    development: string;
    customerName: string;
  }) => {
    setBatch(item.batch);
    if (!development.trim() && item.development) {
      setDevelopment(item.development);
    }
    if ((!customerName.trim() || customerName.trim() === 'R&D Sample') && item.customerName) {
      setCustomerName(item.customerName);
    }
    setShowBatchSuggestions(false);
  };

  const handleBatchBlur = () => {
    if (matchedDelivery) {
      if (!development.trim() && matchedDelivery.development) {
        setDevelopment(normalizeUpper(matchedDelivery.development));
      }
      if (!customerName.trim() && matchedDelivery.customerName) {
        setCustomerName(matchedDelivery.customerName.trim());
      }
    }
  };

  // Live validations
  const poCheck = useMemo(
    () => validateKnittingPoPrefix(knittingPo, grade, isPurchasedStock),
    [knittingPo, grade, isPurchasedStock]
  );

  const rollNum = Math.round(Number(rollQty));
  const kgNum = round2(Number(kgQty));

  const duplicateCheck = useMemo(() => {
    if (!batch.trim() || !knittingPo.trim() || !receiveDate || !Number.isFinite(kgNum) || kgNum <= 0) {
      return { isBlocked: false, isWarning: false };
    }
    return checkReceiveDuplicate(
      {
        batch,
        knittingPo,
        yarnLot,
        receiveDate,
        kgQty: kgNum,
      },
      existingReceives,
      editRecord?.id
    );
  }, [batch, knittingPo, yarnLot, receiveDate, kgNum, existingReceives, editRecord?.id]);

  const avgKgPerRoll =
    Number.isFinite(rollNum) && rollNum > 0 && Number.isFinite(kgNum) && kgNum > 0
      ? kgNum / rollNum
      : 0;
  const highAvgWeightWarning = avgKgPerRoll > 30;

  const validateBeforeSubmit = (): string | null => {
    if (!development.trim()) return 'Development code is required.';
    if (!isPurchasedStock && !batch.trim()) return 'Batch code ("Used Batch") is required.';
    if (!isPurchasedStock && !batchDeliveryDate) return 'Batch Delivery Date is required.';
    if (!poCheck.valid) return poCheck.error || 'Invalid Knitting PO prefix.';
    if (!Number.isFinite(rollNum) || rollNum < 1) return 'Roll Qty must be a whole number >= 1.';
    if (!Number.isFinite(kgNum) || kgNum <= 0) return 'KG Qty must be greater than 0.';
    if (!receiveDate) return 'Receive Date is required.';
    if (duplicateCheck.isBlocked) {
      return duplicateCheck.message || 'Exact duplicate receive entry is blocked.';
    }
    return null;
  };

  const submitForm = async (addAnother: boolean) => {
    setSubmitError(null);
    setSuccessBanner(null);

    const err = validateBeforeSubmit();
    if (err) {
      setSubmitError(err);
      return;
    }

    const payload: ReceiveFormPayload = {
      grade,
      development: normalizeUpper(development),
      customerName:
        grade === 'Sample' && !customerName.trim() ? 'R&D Sample' : customerName.trim(),
      batch: normalizeUpper(batch),
      batchDeliveryDate: batchDeliveryDate || '',
      knittingPo: normalizeUpper(knittingPo),
      yarnLot: isPurchasedStock ? '' : normalizeUpper(yarnLot),
      rollQty: rollNum,
      kgQty: kgNum,
      receiveDate,
      receivedBy: currentUser || 'Admin',
      isOpeningStock,
      isPurchasedStock,
      remarks: remarks.trim() || undefined,
    };

    setIsSubmitting(true);
    const res = await onSave(payload, editRecord);
    setIsSubmitting(false);

    if (!res.success) {
      setSubmitError(res.error || 'Failed to save receive record.');
      return;
    }

    if (addAnother && !editRecord) {
      // Retain grade, customerName, development, receiveDate, batchDeliveryDate, isOpeningStock
      setBatch('');
      setKnittingPo(grade === 'Sample' ? 'SK' : 'K');
      setYarnLot('');
      setRollQty('');
      setKgQty('');
      setRemarks('');
      setSuccessBanner(
        res.warning
          ? `Saved ${payload.batch} (${payload.kgQty} KG). Notice: ${res.warning}`
          : `Saved ${payload.batch} (${payload.rollQty} rolls, ${payload.kgQty} KG). Ready for next batch.`
      );
      setTimeout(() => {
        batchInputRef.current?.focus();
      }, 40);
    } else {
      onClose();
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitForm(false);
  };

  if (!isOpen) return null;

  const filteredDevs = distinctDevs.filter(d =>
    !development.trim() ? true : d.includes(development.trim().toUpperCase())
  );
  const filteredCustomers = distinctCustomers.filter(c =>
    !customerName.trim() ? true : c.toLowerCase().includes(customerName.trim().toLowerCase())
  );
  const filteredBatches = batchSuggestions
    .filter(b =>
      !batch.trim()
        ? true
        : b.batch.includes(batch.trim().toUpperCase()) ||
          b.development.includes(batch.trim().toUpperCase())
    )
    .slice(0, 12);
  const filteredPos = distinctKnittingPos.filter(po =>
    !knittingPo.trim() ? true : po.includes(knittingPo.trim().toUpperCase())
  );
  const filteredYarnLots = distinctYarnLots.filter(y =>
    !yarnLot.trim() ? true : y.includes(yarnLot.trim().toUpperCase())
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden my-4 animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="bg-[#04342c] text-white px-5 py-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-300">
              <PackagePlus className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-black uppercase tracking-wide">
                {editRecord
                  ? `Edit Receive — SL #${editRecord.sl}`
                  : duplicateFrom
                  ? 'Duplicate Receive Entry'
                  : 'New Greige Receive Entry'}
              </h2>
              <p className="text-[11px] text-emerald-200">
                Record arriving fabric into stock ledger · Linked via Batch code
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="text-white/75 hover:text-white p-1.5 rounded-md hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Close receive entry modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="p-4 sm:p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {submitError && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{submitError}</span>
            </div>
          )}

          {successBanner && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{successBanner}</span>
            </div>
          )}

          {duplicateCheck.isBlocked && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-300 text-rose-900 text-xs font-semibold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{duplicateCheck.message}</span>
            </div>
          )}

          {!duplicateCheck.isBlocked && duplicateCheck.isWarning && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs font-medium flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{duplicateCheck.message}</span>
            </div>
          )}

          {/* 1. Grade */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
              1. Grade <span className="text-rose-500">*</span>
            </label>
            <div className="grid grid-cols-5 gap-2">
              {RECEIVE_GRADES.map(g => {
                const isSelected = grade === g;
                return (
                  <button
                    key={g}
                    type="button"
                    onClick={() => handleGradeChange(g)}
                    className={`py-2.5 sm:py-2 px-2 rounded-lg border text-xs font-black tracking-wide transition-all cursor-pointer ${
                      isSelected ? GRADE_STYLE[g].active : GRADE_STYLE[g].idle
                    }`}
                  >
                    {g === 'Sample' ? 'Sample' : `Grade ${g}`}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Development & 3. Customer */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div ref={devContainerRef} className="relative">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                2. Development <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={development}
                onChange={e => {
                  setDevelopment(e.target.value.toUpperCase());
                  setShowDevSuggestions(true);
                }}
                onFocus={() => setShowDevSuggestions(true)}
                placeholder="e.g. PVPEEL002D"
                className="w-full px-3 py-2.5 sm:py-2 text-xs font-mono font-bold uppercase rounded-lg border border-slate-300 focus:outline-hidden focus:ring-2 focus:ring-[#04342c] bg-white text-slate-900"
              />
              {showDevSuggestions && filteredDevs.length > 0 && (
                <div className="absolute left-0 right-0 mt-1 max-h-40 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg z-30 divide-y divide-slate-100">
                  {filteredDevs.slice(0, 12).map(d => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => {
                        setDevelopment(d);
                        setShowDevSuggestions(false);
                      }}
                      className="w-full text-left px-3 py-1.5 text-xs font-mono font-semibold text-slate-700 hover:bg-emerald-50 hover:text-[#04342c] cursor-pointer"
                    >
                      {d}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div ref={custContainerRef} className="relative">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                3. Customer {grade === 'Sample' && <span className="text-slate-400 font-normal">(blank → R&D Sample)</span>}
              </label>
              <input
                type="text"
                value={customerName}
                onChange={e => {
                  setCustomerName(e.target.value);
                  setShowCustSuggestions(true);
                }}
                onFocus={() => setShowCustSuggestions(true)}
                placeholder={grade === 'Sample' ? 'R&D Sample' : 'Buyer / Customer Name'}
                className="w-full px-3 py-2.5 sm:py-2 text-xs font-medium rounded-lg border border-slate-300 focus:outline-hidden focus:ring-2 focus:ring-[#04342c] bg-white text-slate-900"
              />
              {showCustSuggestions && filteredCustomers.length > 0 && (
                <div className="absolute left-0 right-0 mt-1 max-h-40 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg z-30 divide-y divide-slate-100">
                  {filteredCustomers.slice(0, 12).map(c => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        setCustomerName(c);
                        setShowCustSuggestions(false);
                      }}
                      className="w-full text-left px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-emerald-50 hover:text-[#04342c] cursor-pointer"
                    >
                      {c}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 4. Batch & 5. Batch Delivery Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div ref={batchContainerRef} className="relative">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                4. Used Batch {!isPurchasedStock && <span className="text-rose-500">*</span>}
              </label>
              <input
                ref={batchInputRef}
                type="text"
                required={!isPurchasedStock}
                value={batch}
                onChange={e => {
                  setBatch(e.target.value.toUpperCase());
                  setShowBatchSuggestions(true);
                }}
                onFocus={() => setShowBatchSuggestions(true)}
                onBlur={handleBatchBlur}
                placeholder="e.g. F261042 or SF260015"
                className="w-full px-3 py-2.5 sm:py-2 text-xs font-mono font-bold uppercase rounded-lg border border-slate-300 focus:outline-hidden focus:ring-2 focus:ring-[#04342c] bg-white text-slate-900"
              />
              {showBatchSuggestions && filteredBatches.length > 0 && (
                <div className="absolute left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg z-30 divide-y divide-slate-100">
                  {filteredBatches.map(item => (
                    <button
                      key={item.batch}
                      type="button"
                      onClick={() => handleSelectBatchSuggestion(item)}
                      className="w-full text-left px-3 py-1.5 text-xs hover:bg-emerald-50 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div>
                        <span className="font-mono font-bold text-[#04342c]">{item.batch}</span>
                        <span className="text-[10px] text-slate-500 ml-2">{item.development}</span>
                      </div>
                      <span
                        className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${
                          item.source === 'Delivery'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {item.source === 'Delivery' ? `Delivery (${item.status})` : 'Receive'}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {matchedDelivery && (
                <div className="mt-1.5 px-2.5 py-1 rounded bg-emerald-50 border border-emerald-200 text-[10.5px] text-emerald-800 flex items-center gap-1.5 font-semibold">
                  <Link2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="truncate">
                    Linked Delivery: {matchedDelivery.status} · {matchedDelivery.rollQty} rolls /{' '}
                    {matchedDelivery.kgQty} KG
                    {matchedDelivery.salesOrder ? ` · SO: ${matchedDelivery.salesOrder}` : ''}
                  </span>
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                5. Batch Delivery Date (Plan) {!isPurchasedStock && <span className="text-rose-500">*</span>}
              </label>
              <input
                type="date"
                required={!isPurchasedStock}
                value={batchDeliveryDate}
                onChange={e => setBatchDeliveryDate(e.target.value)}
                className="w-full px-3 py-2.5 sm:py-2 text-xs font-mono rounded-lg border border-slate-300 focus:outline-hidden focus:ring-2 focus:ring-[#04342c] bg-white text-slate-900"
              />
            </div>
          </div>

          {/* 6. Knitting PO & 7. Yarn Lot */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div ref={poContainerRef} className="relative">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                6. {isPurchasedStock ? 'Supplier Lot / Knitting PO' : 'Knitting PO'} <span className="text-rose-500">*</span>{' '}
                <span className="text-[10px] font-normal text-slate-400">
                  ({isPurchasedStock ? 'Purchased stock Lot allowed' : grade === 'Sample' ? 'must start with SK' : 'must start with K'})
                </span>
              </label>
              <input
                type="text"
                required
                value={knittingPo}
                onChange={e => {
                  setKnittingPo(e.target.value.toUpperCase());
                  setShowPoSuggestions(true);
                }}
                onFocus={() => setShowPoSuggestions(true)}
                placeholder={grade === 'Sample' ? 'SK260001' : 'K260001'}
                className={`w-full px-3 py-2.5 sm:py-2 text-xs font-mono font-bold uppercase rounded-lg border focus:outline-hidden focus:ring-2 bg-white text-slate-900 ${
                  knittingPo && !poCheck.valid
                    ? 'border-rose-400 focus:ring-rose-500'
                    : 'border-slate-300 focus:ring-[#04342c]'
                }`}
              />
              {knittingPo && !poCheck.valid && (
                <p className="mt-1 text-[10.5px] font-semibold text-rose-600">{poCheck.error}</p>
              )}
              {showPoSuggestions && filteredPos.length > 0 && (
                <div className="absolute left-0 right-0 mt-1 max-h-36 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg z-30 divide-y divide-slate-100">
                  {filteredPos.slice(0, 10).map(po => (
                    <button
                      key={po}
                      type="button"
                      onClick={() => {
                        setKnittingPo(po);
                        setShowPoSuggestions(false);
                      }}
                      className="w-full text-left px-3 py-1.5 text-xs font-mono font-semibold text-slate-700 hover:bg-emerald-50 cursor-pointer"
                    >
                      {po}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div ref={yarnContainerRef} className="relative">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                7. Yarn Lot
              </label>
              <input
                type="text"
                value={yarnLot}
                onChange={e => {
                  setYarnLot(e.target.value.toUpperCase());
                  setShowYarnSuggestions(true);
                }}
                onFocus={() => setShowYarnSuggestions(true)}
                placeholder="e.g. YL-4021"
                className="w-full px-3 py-2.5 sm:py-2 text-xs font-mono uppercase rounded-lg border border-slate-300 focus:outline-hidden focus:ring-2 focus:ring-[#04342c] bg-white text-slate-900"
              />
              {showYarnSuggestions && filteredYarnLots.length > 0 && (
                <div className="absolute left-0 right-0 mt-1 max-h-36 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg z-30 divide-y divide-slate-100">
                  {filteredYarnLots.slice(0, 10).map(y => (
                    <button
                      key={y}
                      type="button"
                      onClick={() => {
                        setYarnLot(y);
                        setShowYarnSuggestions(false);
                      }}
                      className="w-full text-left px-3 py-1.5 text-xs font-mono text-slate-700 hover:bg-emerald-50 cursor-pointer"
                    >
                      {y}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 8. Roll Qty & 9. KG Qty */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                8. Roll Qty <span className="text-rose-500">*</span>
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                required
                value={rollQty}
                onChange={e => setRollQty(e.target.value)}
                placeholder="0"
                className="w-full px-3 py-2.5 sm:py-2 text-xs font-mono font-bold rounded-lg border border-slate-300 focus:outline-hidden focus:ring-2 focus:ring-[#04342c] bg-white text-slate-900"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                9. KG Qty <span className="text-rose-500">*</span>
              </label>
              <input
                type="number"
                inputMode="decimal"
                min={0.01}
                step="0.01"
                required
                value={kgQty}
                onChange={e => setKgQty(e.target.value)}
                placeholder="0.00"
                className="w-full px-3 py-2.5 sm:py-2 text-xs font-mono font-bold rounded-lg border border-slate-300 focus:outline-hidden focus:ring-2 focus:ring-[#04342c] bg-white text-slate-900"
              />
            </div>

            {/* 10. Receive Date */}
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                10. Receive Date <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                required
                value={receiveDate}
                onChange={e => setReceiveDate(e.target.value)}
                className="w-full px-3 py-2.5 sm:py-2 text-xs font-mono rounded-lg border border-slate-300 focus:outline-hidden focus:ring-2 focus:ring-[#04342c] bg-white text-slate-900"
              />
            </div>
          </div>

          {highAvgWeightWarning && (
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Average roll weight is <strong>{avgKgPerRoll.toFixed(1)} KG/roll</strong> (&gt; 30 KG). Please verify Roll Qty and KG Qty.
              </span>
            </div>
          )}

          {/* 11. Opening / Purchased Stock & 12. Remarks */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <label className="flex items-center gap-2.5 p-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={isOpeningStock}
                onChange={e => setIsOpeningStock(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-[#04342c] focus:ring-[#04342c] cursor-pointer"
              />
              <div>
                <div className="text-xs font-bold text-slate-800">11. Opening Stock</div>
                <div className="text-[10px] text-slate-500">Carry-forward previous stock</div>
              </div>
            </label>

            <label className="flex items-center gap-2.5 p-2.5 rounded-lg border border-amber-200 bg-amber-50/50 hover:bg-amber-100/60 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={isPurchasedStock}
                onChange={e => {
                  const checked = e.target.checked;
                  setIsPurchasedStock(checked);
                  if (checked) {
                    setYarnLot('');
                    if (knittingPo === 'K' || knittingPo === 'SK') setKnittingPo('');
                  } else if (!knittingPo.trim()) {
                    setKnittingPo(grade === 'Sample' ? 'SK' : 'K');
                  }
                }}
                className="w-4 h-4 rounded border-amber-300 text-[#04342c] focus:ring-[#04342c] cursor-pointer"
              />
              <div>
                <div className="text-xs font-bold text-amber-900">Purchased Stock (Supplier Lot)</div>
                <div className="text-[10px] text-amber-700">Uses Lot as Knitting PO &amp; clears Yarn Lot</div>
              </div>
            </label>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
              12. Remarks <span className="text-[10px] font-normal text-slate-400">(Press Enter to save)</span>
            </label>
            <input
              type="text"
              value={remarks}
              onChange={e => setRemarks(e.target.value)}
              placeholder="Optional note, shade info, or machine ref..."
              className="w-full px-3 py-2.5 sm:py-2 text-xs rounded-lg border border-slate-300 focus:outline-hidden focus:ring-2 focus:ring-[#04342c] bg-white text-slate-900"
            />
          </div>

          {/* Footer Buttons */}
          <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>

            {!editRecord && (
              <button
                type="button"
                disabled={isSubmitting || duplicateCheck.isBlocked}
                onClick={() => submitForm(true)}
                className="px-4 py-2 rounded-lg border border-[#04342c] text-[#04342c] bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                <span>Save &amp; Add Another</span>
              </button>
            )}

            <button
              type="submit"
              disabled={isSubmitting || duplicateCheck.isBlocked}
              className="px-5 py-2 rounded-lg bg-[#04342c] hover:bg-[#032620] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              <span>{editRecord ? 'Update Receive' : 'Save Receive'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
