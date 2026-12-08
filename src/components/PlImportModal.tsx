import React, { useMemo, useState } from 'react';
import { DeliveryRecord, UserRole } from '../types';
import { IncomingPlImportItem, parsePastedPlTransferInput } from '../services/plIntegration';
import { checkDuplicateBatch, formatDateToLocalISO, normalizeBatch, normalizeDevelopment } from '../services/storage';
import { formatWeightDisplay } from '../services/formatters';
import {
  X,
  ClipboardPaste,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Plus,
} from 'lucide-react';

interface PlImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingRecords: DeliveryRecord[];
  currentUser: string;
  currentRole: UserRole;
  onOpenPrefilledEntry: (item: IncomingPlImportItem) => void;
  onImportBatches: (records: DeliveryRecord[]) => Promise<{ addedCount: number; skippedDuplicates: number }>;
}

export const PlImportModal: React.FC<PlImportModalProps> = ({
  isOpen,
  onClose,
  existingRecords,
  currentUser,
  currentRole,
  onOpenPrefilledEntry,
  onImportBatches,
}) => {
  const [rawInput, setRawInput] = useState('');
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [isImporting, setIsImporting] = useState(false);
  const [resultBanner, setResultBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const parsedItems = useMemo(() => {
    const items = parsePastedPlTransferInput(rawInput);
    return items.map((item, idx) => {
      const cleanBatch = normalizeBatch(item.batch || '');
      const cleanDev = normalizeDevelopment(item.development || '');
      const isDuplicate = cleanBatch ? checkDuplicateBatch(cleanBatch, existingRecords) : false;
      const isValid = Boolean(cleanBatch && cleanDev && (item.rollQty || 0) > 0 && (item.kgQty || 0) > 0);
      return {
        idx,
        item: { ...item, batch: cleanBatch, development: cleanDev },
        isDuplicate,
        isValid,
      };
    });
  }, [rawInput, existingRecords]);

  // Automatically pre-select all non-duplicate items whenever input changes
  React.useEffect(() => {
    const next = new Set<number>();
    parsedItems.forEach(p => {
      if (!p.isDuplicate) next.add(p.idx);
    });
    setSelectedIndices(next);
    setResultBanner(null);
  }, [rawInput]);

  if (!isOpen) return null;

  const toggleIndex = (idx: number) => {
    setSelectedIndices(prev => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleImportSelected = async () => {
    const readyRows = parsedItems.filter(p => selectedIndices.has(p.idx) && !p.isDuplicate && p.isValid);
    if (readyRows.length === 0) {
      setResultBanner({
        type: 'error',
        text: 'Select at least one valid non-duplicate batch with Batch, Development, Roll Qty, and KG Qty. You can also open any single row in the Entry Form to complete missing fields.',
      });
      return;
    }

    setIsImporting(true);
    setResultBanner(null);
    try {
      const nowIso = formatDateToLocalISO(new Date());
      const maxSl = existingRecords.length > 0 ? Math.max(...existingRecords.map(r => r.sl || 0)) : 1533;
      const recordsToCreate: DeliveryRecord[] = readyRows.map((entry, offset) => {
        const it = entry.item;
        const grade = it.grade || (it.batch.startsWith('SF') ? 'Sample' : 'A');
        const receivedAt =
          currentRole === 'admin' && it.receivedAt
            ? it.receivedAt.length === 10
              ? `${it.receivedAt} 09:00:00`
              : it.receivedAt
            : nowIso;
        const deliveredAt =
          currentRole === 'admin' && it.deliveredAt
            ? it.deliveredAt.length === 10
              ? `${it.deliveredAt} 12:00:00`
              : it.deliveredAt
            : undefined;

        return {
          id: `tpl-rec-${Date.now()}-${offset}-${Math.random().toString(36).slice(2, 6)}`,
          sl: maxSl + offset + 1,
          orderType: grade === 'Sample' ? 'Sample' : 'Bulk',
          grade,
          development: it.development,
          batch: it.batch,
          customerName: it.customerName,
          salesOrder: it.salesOrder,
          color: it.color,
          rollQty: it.rollQty || 1,
          kgQty: it.kgQty || 0,
          priority: it.priority || 'Regular',
          remarks: it.remarks || '-',
          receivedAt,
          receivedBy: currentUser,
          status: deliveredAt ? 'Delivered' : 'Pending',
          deliveredAt,
          deliveredBy: deliveredAt ? currentUser : undefined,
          createdAt: nowIso,
        };
      });

      const res = await onImportBatches(recordsToCreate);
      setResultBanner({
        type: 'success',
        text: `Imported ${res.addedCount} batch(es) from PL Tracker${res.skippedDuplicates > 0 ? ` (${res.skippedDuplicates} duplicates skipped)` : ''}.`,
      });
      if (res.addedCount > 0) {
        setTimeout(() => {
          setRawInput('');
          onClose();
        }, 900);
      }
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white w-full max-w-4xl rounded-xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        <div className="bg-[#04342c] text-white px-5 py-3.5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <ClipboardPaste className="w-5 h-5 text-emerald-300" />
            <div>
              <h2 className="text-sm sm:text-base font-bold tracking-wide">
                Import Batch Data from PL Tracker
              </h2>
              <p className="text-[11px] text-emerald-200">
                Paste a PL handoff URL, JSON payload, or copied rows from your PL Creation app
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-white/75 hover:text-white p-1 rounded cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {resultBanner && (
            <div
              className={`p-3 rounded-md border text-xs font-semibold flex items-center gap-2 ${
                resultBanner.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {resultBanner.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span>{resultBanner.text}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
              Paste PL Tracker Link, JSON, or Table Data
            </label>
            <textarea
              value={rawInput}
              onChange={e => setRawInput(e.target.value)}
              placeholder={`Examples:\n• https://app.example.com/?batch=F2604112&development=DPOSV0601A&customerName=Apex&rollQty=12&kgQty=310\n• {"batch":"F2604112","development":"DPOSV0601A","customerName":"Apex","rollQty":12,"kgQty":310}\n• Batch\\tDevelopment\\tCustomer\\tRolls\\tKG`}
              className="w-full h-28 p-3 text-xs font-mono rounded-lg border border-slate-300 bg-slate-50/50 focus:bg-white focus:outline-hidden focus:ring-1 focus:ring-[#04342c]"
            />
          </div>

          {parsedItems.length > 0 && (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                <span className="font-bold text-[#04342c] uppercase tracking-wider">
                  Detected Batches ({parsedItems.length})
                </span>
                <span className="text-slate-500 font-mono tabular-nums">
                  Selected: {selectedIndices.size}
                </span>
              </div>
              <div className="overflow-x-auto max-h-64 overflow-y-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-100 text-[10.5px] font-bold uppercase text-slate-600 sticky top-0">
                    <tr>
                      <th className="py-2 px-3 w-8 text-center">Use</th>
                      <th className="py-2 px-3">Batch</th>
                      <th className="py-2 px-3">Development</th>
                      <th className="py-2 px-3">Customer / SO</th>
                      <th className="py-2 px-3 text-right">Rolls / KG</th>
                      <th className="py-2 px-3">State</th>
                      <th className="py-2 px-3 text-right">Form</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedItems.map(row => (
                      <tr key={row.idx} className="hover:bg-slate-50">
                        <td className="py-2 px-3 text-center">
                          <input
                            type="checkbox"
                            disabled={row.isDuplicate}
                            checked={selectedIndices.has(row.idx)}
                            onChange={() => toggleIndex(row.idx)}
                            className="rounded border-slate-300 text-emerald-700 cursor-pointer"
                          />
                        </td>
                        <td className="py-2 px-3 font-mono font-bold text-slate-900">
                          {row.item.batch || <span className="text-rose-600 italic">Missing</span>}
                        </td>
                        <td className="py-2 px-3 font-mono font-semibold text-[#04342c]">
                          {row.item.development || <span className="text-rose-600 italic">Missing</span>}
                        </td>
                        <td className="py-2 px-3 text-slate-700">
                          <div>{row.item.customerName || '-'}</div>
                          {row.item.salesOrder && (
                            <div className="text-[10.5px] font-mono text-slate-500">{row.item.salesOrder}</div>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          <div>{row.item.rollQty || 0} R</div>
                          <div className="font-bold text-slate-900">
                            {formatWeightDisplay(row.item.kgQty || 0, true)}
                          </div>
                        </td>
                        <td className="py-2 px-3">
                          {row.isDuplicate ? (
                            <span className="text-[10.5px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded">
                              Exists
                            </span>
                          ) : row.isValid ? (
                            <span className="text-[10.5px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded">
                              Ready
                            </span>
                          ) : (
                            <span className="text-[10.5px] font-bold text-rose-800 bg-rose-100 px-2 py-0.5 rounded">
                              Incomplete
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              onOpenPrefilledEntry(row.item);
                              onClose();
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <span>Edit Form</span>
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-md border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-white cursor-pointer"
          >
            Cancel
          </button>
          <div className="flex items-center gap-2">
            {parsedItems.length === 1 && (
              <button
                type="button"
                onClick={() => {
                  onOpenPrefilledEntry(parsedItems[0].item);
                  onClose();
                }}
                className="px-4 py-1.5 rounded-md border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
              >
                Open in Entry Form
              </button>
            )}
            <button
              type="button"
              disabled={isImporting || parsedItems.length === 0 || selectedIndices.size === 0}
              onClick={handleImportSelected}
              className="px-4 py-1.5 rounded-md bg-[#04342c] hover:bg-[#032620] disabled:opacity-40 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 text-emerald-300" />
              <span>{isImporting ? 'Importing...' : `Import Selected (${selectedIndices.size})`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
