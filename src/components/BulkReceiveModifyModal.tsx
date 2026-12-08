import React, { useState, useMemo, useEffect } from 'react';
import { ReceiveGrade, ReceiveRecord } from '../types';
import {
  normalizeUpper,
  RECEIVE_GRADES,
  validateKnittingPoPrefix,
} from '../services/receiveValidation';
import { formatWeightDisplay } from '../services/formatters';
import { X, Layers, AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';

interface BulkReceiveModifyModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedReceives: ReceiveRecord[];
  allReceives: ReceiveRecord[];
  onApplyBulkUpdate: (
    patches: { ids: string[]; updates: Partial<ReceiveRecord> }[]
  ) => Promise<{ success: boolean; updatedCount?: number; error?: string }>;
}

export const BulkReceiveModifyModal: React.FC<BulkReceiveModifyModalProps> = ({
  isOpen,
  onClose,
  selectedReceives,
  allReceives,
  onApplyBulkUpdate,
}) => {
  const [applyMode, setApplyMode] = useState<'overwrite' | 'fill_empty'>('overwrite');
  const [grade, setGrade] = useState<ReceiveGrade | ''>('');
  const [development, setDevelopment] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [batchDeliveryDate, setBatchDeliveryDate] = useState('');
  const [yarnLot, setYarnLot] = useState('');
  const [remarks, setRemarks] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setApplyMode('overwrite');
      setGrade('');
      setDevelopment('');
      setCustomerName('');
      setBatchDeliveryDate('');
      setYarnLot('');
      setRemarks('');
      setError(null);
      setIsSaving(false);
    }
  }, [isOpen]);

  const distinctDevs = useMemo(() => {
    const s = new Set<string>();
    allReceives.forEach(r => {
      const d = normalizeUpper(r.development);
      if (d) s.add(d);
    });
    return Array.from(s).sort();
  }, [allReceives]);

  const distinctCustomers = useMemo(() => {
    const s = new Set<string>(['R&D Sample']);
    allReceives.forEach(r => {
      const c = (r.customerName || '').trim();
      if (c) s.add(c);
    });
    return Array.from(s).sort();
  }, [allReceives]);

  const summary = useMemo(() => {
    const rolls = selectedReceives.reduce((s, r) => s + (r.rollQty || 0), 0);
    const kg = selectedReceives.reduce((s, r) => s + (r.kgQty || 0), 0);
    return { count: selectedReceives.length, rolls, kg };
  }, [selectedReceives]);

  if (!isOpen) return null;

  const hasAnyField = Boolean(
    grade ||
      development.trim() ||
      customerName.trim() ||
      batchDeliveryDate ||
      yarnLot.trim() ||
      remarks.trim()
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (selectedReceives.length === 0) {
      setError('No receive rows selected.');
      return;
    }
    if (!hasAnyField) {
      setError('Enter at least one field to update.');
      return;
    }

    // Validate Grade vs existing Knitting PO prefixes when grade is changed
    if (grade) {
      const incompatible = selectedReceives.filter(
        r => !validateKnittingPoPrefix(r.knittingPo, grade).valid
      );
      if (incompatible.length > 0) {
        const sample = incompatible
          .slice(0, 3)
          .map(r => `${r.batch} (${r.knittingPo})`)
          .join(', ');
        setError(
          `Cannot set Grade ${grade}: ${incompatible.length} selected row(s) have incompatible Knitting PO prefix (${sample}). Grade Sample requires SK*; Grades A–D require K*.`
        );
        return;
      }
    }

    const allIds = selectedReceives.map(r => r.id);
    const patches: { ids: string[]; updates: Partial<ReceiveRecord> }[] = [];

    if (applyMode === 'overwrite') {
      const updates: Partial<ReceiveRecord> = {};
      if (grade) updates.grade = grade;
      if (development.trim()) updates.development = normalizeUpper(development);
      if (customerName.trim()) updates.customerName = customerName.trim();
      if (batchDeliveryDate) updates.batchDeliveryDate = batchDeliveryDate;
      if (yarnLot.trim()) updates.yarnLot = normalizeUpper(yarnLot);
      if (remarks.trim()) updates.remarks = remarks.trim();
      patches.push({ ids: allIds, updates });
    } else {
      // Fill empty fields only (never overwrite existing non-empty values)
      if (grade) {
        patches.push({ ids: allIds, updates: { grade } });
      }
      if (development.trim()) {
        const ids = selectedReceives
          .filter(r => !r.development || !r.development.trim())
          .map(r => r.id);
        if (ids.length > 0) patches.push({ ids, updates: { development: normalizeUpper(development) } });
      }
      if (customerName.trim()) {
        const ids = selectedReceives
          .filter(r => !r.customerName || !r.customerName.trim())
          .map(r => r.id);
        if (ids.length > 0) patches.push({ ids, updates: { customerName: customerName.trim() } });
      }
      if (batchDeliveryDate) {
        const ids = selectedReceives
          .filter(r => !r.batchDeliveryDate || !r.batchDeliveryDate.trim())
          .map(r => r.id);
        if (ids.length > 0) patches.push({ ids, updates: { batchDeliveryDate } });
      }
      if (yarnLot.trim()) {
        const ids = selectedReceives
          .filter(r => !r.yarnLot || !r.yarnLot.trim())
          .map(r => r.id);
        if (ids.length > 0) patches.push({ ids, updates: { yarnLot: normalizeUpper(yarnLot) } });
      }
      if (remarks.trim()) {
        const ids = selectedReceives
          .filter(r => !r.remarks || !r.remarks.trim())
          .map(r => r.id);
        if (ids.length > 0) patches.push({ ids, updates: { remarks: remarks.trim() } });
      }
      if (patches.length === 0) {
        setError('All selected rows already have values in the specified fields.');
        return;
      }
    }

    setIsSaving(true);
    const res = await onApplyBulkUpdate(patches);
    setIsSaving(false);

    if (!res.success) {
      setError(res.error || 'Failed to apply bulk updates.');
      return;
    }

    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-xl overflow-hidden my-4 animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="bg-[#04342c] text-white px-5 py-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-300">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-black uppercase tracking-wide">
                Bulk Edit Receive Rows
              </h2>
              <p className="text-[11px] text-emerald-200">
                {summary.count} row(s) selected · {summary.rolls} Rolls ·{' '}
                {formatWeightDisplay(summary.kg)}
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

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Mode Toggle */}
          <div className="p-2 bg-slate-100 rounded-lg grid grid-cols-2 gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setApplyMode('overwrite')}
              className={`py-2 px-3 rounded-md font-bold transition-all cursor-pointer ${
                applyMode === 'overwrite'
                  ? 'bg-[#04342c] text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-white/60'
              }`}
            >
              Apply to ALL Selected
            </button>
            <button
              type="button"
              onClick={() => setApplyMode('fill_empty')}
              className={`py-2 px-3 rounded-md font-bold transition-all cursor-pointer ${
                applyMode === 'fill_empty'
                  ? 'bg-[#04342c] text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-white/60'
              }`}
            >
              Fill Empty Fields Only
            </button>
          </div>

          <p className="text-[11px] text-slate-500">
            {applyMode === 'overwrite'
              ? 'Non-blank fields below will overwrite all selected receive entries.'
              : 'Non-blank fields below will only fill rows where that field is currently blank (Grade always applies if chosen).'}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Grade (Optional)
              </label>
              <select
                value={grade}
                onChange={e => setGrade(e.target.value as ReceiveGrade | '')}
                className="w-full px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white focus:outline-hidden focus:ring-2 focus:ring-[#04342c]"
              >
                <option value="">-- Keep Existing --</option>
                {RECEIVE_GRADES.map(g => (
                  <option key={g} value={g}>
                    {g === 'Sample' ? 'Sample' : `Grade ${g}`}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Batch Delivery Date (Optional)
              </label>
              <input
                type="date"
                value={batchDeliveryDate}
                onChange={e => setBatchDeliveryDate(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 bg-white focus:outline-hidden focus:ring-2 focus:ring-[#04342c]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Development (Optional)
              </label>
              <input
                type="text"
                list="bulk-rcv-dev-list"
                value={development}
                onChange={e => setDevelopment(e.target.value.toUpperCase())}
                placeholder="Keep existing..."
                className="w-full px-3 py-2 text-xs font-mono font-bold uppercase rounded-lg border border-slate-300 bg-white focus:outline-hidden focus:ring-2 focus:ring-[#04342c]"
              />
              <datalist id="bulk-rcv-dev-list">
                {distinctDevs.map(d => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Customer Name (Optional)
              </label>
              <input
                type="text"
                list="bulk-rcv-cust-list"
                value={customerName}
                onChange={e => setCustomerName(e.target.value)}
                placeholder="Keep existing..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white focus:outline-hidden focus:ring-2 focus:ring-[#04342c]"
              />
              <datalist id="bulk-rcv-cust-list">
                {distinctCustomers.map(c => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Yarn Lot (Optional)
              </label>
              <input
                type="text"
                value={yarnLot}
                onChange={e => setYarnLot(e.target.value.toUpperCase())}
                placeholder="Keep existing..."
                className="w-full px-3 py-2 text-xs font-mono uppercase rounded-lg border border-slate-300 bg-white focus:outline-hidden focus:ring-2 focus:ring-[#04342c]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Remarks (Optional)
              </label>
              <input
                type="text"
                value={remarks}
                onChange={e => setRemarks(e.target.value)}
                placeholder="Keep existing..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white focus:outline-hidden focus:ring-2 focus:ring-[#04342c]"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!hasAnyField || isSaving}
              className="px-5 py-2 rounded-lg bg-[#04342c] hover:bg-[#032620] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              <span>Apply to {selectedReceives.length} Selected</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
