import { DeliveryRecord } from '../types';
import { computeDeliverySummary, extractRecordDate, PublicStockSummary } from './storage';

export type SummaryShineKey = 'delivered' | 'pending' | 'hold' | 'average' | 'stock';

export interface LiveChangeDiff {
  hasAnyChange: boolean;
  changedRecordIds: Set<string>;
  changedDates: Set<string>;
  changedMonths: Set<string>;
  changedSummaryKeys: Set<SummaryShineKey>;
  chartsUpdated: boolean;
  changeCount: number;
}

export function getRecordChangeSignature(r: DeliveryRecord): string {
  return [
    r.status,
    r.priority || 'Regular',
    Number(r.kgQty || 0).toFixed(2),
    Number(r.rollQty || 0),
    r.batch || '',
    r.development || '',
    r.customerName || '',
    r.receivedAt || '',
    r.deliveredAt || '',
    r.isCancelled ? '1' : '0',
    r.version ?? '',
    r.updatedAt || '',
  ].join('|');
}

/**
 * Compares previous vs next DeliveryRecord arrays (and optional PublicStockSummary)
 * to identify exactly which KPI tiles, charts, dates, and table rows changed during a live refresh.
 */
export function detectLiveRecordChanges(
  prevRecords: DeliveryRecord[],
  nextRecords: DeliveryRecord[],
  prevStock?: PublicStockSummary | null,
  nextStock?: PublicStockSummary | null
): LiveChangeDiff {
  const changedRecordIds = new Set<string>();
  const changedDates = new Set<string>();
  const changedMonths = new Set<string>();
  const changedSummaryKeys = new Set<SummaryShineKey>();

  const prevMap = new Map<string, DeliveryRecord>();
  prevRecords.forEach(r => prevMap.set(r.id, r));
  const nextMap = new Map<string, DeliveryRecord>();
  nextRecords.forEach(r => nextMap.set(r.id, r));

  const markDates = (r: DeliveryRecord) => {
    const recDate = extractRecordDate(r.receivedAt || r.createdAt);
    const delDate = extractRecordDate(r.deliveredAt || '');
    if (recDate) {
      changedDates.add(recDate);
      changedMonths.add(recDate.slice(0, 7));
    }
    if (delDate) {
      changedDates.add(delDate);
      changedMonths.add(delDate.slice(0, 7));
    }
  };

  let changeCount = 0;

  for (const nextRec of nextRecords) {
    const prevRec = prevMap.get(nextRec.id);
    if (!prevRec || getRecordChangeSignature(prevRec) !== getRecordChangeSignature(nextRec)) {
      changedRecordIds.add(nextRec.id);
      markDates(nextRec);
      if (prevRec) markDates(prevRec);
      changeCount++;
    }
  }

  for (const prevRec of prevRecords) {
    if (!nextMap.has(prevRec.id)) {
      markDates(prevRec);
      changeCount++;
    }
  }

  const prevSummary = computeDeliverySummary(prevRecords);
  const nextSummary = computeDeliverySummary(nextRecords);

  if (
    Math.round(prevSummary.deliveredKg) !== Math.round(nextSummary.deliveredKg) ||
    prevSummary.deliveredBatches !== nextSummary.deliveredBatches
  ) {
    changedSummaryKeys.add('delivered');
    changedSummaryKeys.add('average');
  }
  if (
    Math.round(prevSummary.pendingKg) !== Math.round(nextSummary.pendingKg) ||
    prevSummary.pendingBatches !== nextSummary.pendingBatches
  ) {
    changedSummaryKeys.add('pending');
  }

  const prevHoldKg = Math.round(
    prevRecords
      .filter(r => r.priority === 'Hold')
      .reduce((s, r) => s + (r.kgQty || 0), 0)
  );
  const nextHoldKg = Math.round(
    nextRecords
      .filter(r => r.priority === 'Hold')
      .reduce((s, r) => s + (r.kgQty || 0), 0)
  );
  if (prevHoldKg !== nextHoldKg) {
    changedSummaryKeys.add('hold');
  }

  const prevStockKg = Math.round(prevStock?.closingKg ?? -1);
  const nextStockKg = Math.round(nextStock?.closingKg ?? -1);
  if (prevStockKg !== nextStockKg || Boolean(prevStock?.enabled) !== Boolean(nextStock?.enabled)) {
    changedSummaryKeys.add('stock');
    changeCount = Math.max(changeCount, 1);
  }

  const hasAnyChange = changeCount > 0 || changedSummaryKeys.size > 0;

  return {
    hasAnyChange,
    changedRecordIds,
    changedDates,
    changedMonths,
    changedSummaryKeys,
    chartsUpdated: hasAnyChange,
    changeCount,
  };
}
