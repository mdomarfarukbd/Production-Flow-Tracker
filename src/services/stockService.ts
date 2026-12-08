import {
  AgingBucketKey,
  AgingBucketSummary,
  AgingGroupSummary,
  AgingRow,
  AllocatedReceiveRecord,
  DeliveryRecord,
  GradeMixItem,
  GradeMixSummary,
  OverduePlanRow,
  OverdueVsPlanSummary,
  PlanStatus,
  ReceiveAgingSummary,
  ReceiveGrade,
  ReceiveRecord,
  ReceiveStatus,
  StockBucketMetrics,
  StockMovementPoint,
  StockPositionSummary,
} from '../types';
import {
  calendarDayDiff,
  enumerateCalendarDays,
  enumerateCalendarMonths,
  extractLiteralDate,
  formatMonthShort,
  formatSharePct,
  round2,
} from './formatters';
import { normalizeReceiveCustomer, normalizeReceiveDevelopment, normalizeUpper, RECEIVE_GRADES } from './receiveValidation';

interface DeliveryAggregate {
  totalDeliveredKg: number;
  latestDeliveredAt: string | null;
  latestDeliveryId: string | null;
}

/**
 * Pure allocation of DeliveryRecords onto ReceiveRecords:
 * 1. Explicit `linkedReceives` on any active (non-cancelled, Pending or Delivered) DeliveryRecord deducts
 *    directly from the chosen ReceiveRecord lot(s) up to their remaining balance.
 * 2. Remaining Delivered DeliveryRecords without explicit `linkedReceives` allocate FIFO by batch code
 *    against remaining unallocated ReceiveRecord balance (oldest receive first).
 * - Ignores cancelled deliveries & cancelled receives.
 * - If asOfDate is provided, only receives with receiveDate <= asOfDate and delivery/link events <= asOfDate apply.
 */
export function allocateDeliveriesToReceives(
  receives: ReceiveRecord[],
  deliveries: DeliveryRecord[],
  asOfDate?: string
): AllocatedReceiveRecord[] {
  const cleanAsOf = asOfDate ? extractLiteralDate(asOfDate) : '';

  const eligibleReceiveIds = new Set<string>();
  const remainingById = new Map<string, number>();

  for (const r of receives) {
    if (!r || r.isCancelled) continue;
    const recDate = extractLiteralDate(r.receiveDate);
    if (cleanAsOf && recDate && recDate > cleanAsOf) continue;
    eligibleReceiveIds.add(r.id);
    remainingById.set(r.id, round2(Math.max(0, Number(r.kgQty) || 0)));
  }

  const accMap = new Map<
    string,
    {
      deliveredKg: number;
      latestTimestamp: string | null;
      linkedDelivery: { id: string; status: 'Pending' | 'Delivered'; batch: string } | null;
    }
  >();

  const explicitDeliveryIds = new Set<string>();
  const explicitDeliveries = deliveries
    .filter(d => !d || !d.isCancelled ? Boolean(d && Array.isArray(d.linkedReceives) && d.linkedReceives.length > 0) : false)
    .sort((a, b) => {
      const ta = a.deliveredAt || a.receivedAt || a.createdAt || '';
      const tb = b.deliveredAt || b.receivedAt || b.createdAt || '';
      if (ta !== tb) return ta.localeCompare(tb);
      return (a.sl || 0) - (b.sl || 0);
    });

  // Pass 1: Explicit lot links selected by Admin on DeliveryRecord.linkedReceives
  for (const d of explicitDeliveries) {
    explicitDeliveryIds.add(d.id);
    const links = d.linkedReceives || [];
    for (const link of links) {
      if (!link || !link.receiveId) continue;
      const avail = remainingById.get(link.receiveId);
      if (avail === undefined || avail <= 0.0001) continue;

      const ts =
        d.status === 'Delivered'
          ? d.deliveredAt || link.linkedAt || d.receivedAt || d.createdAt || null
          : link.linkedAt || d.receivedAt || d.createdAt || null;
      const linkDate = extractLiteralDate(ts || '');
      if (cleanAsOf && (!linkDate || linkDate > cleanAsOf)) continue;

      const requestedKg = Math.max(0, Number(link.usedKg) || 0);
      const takeKg = round2(Math.min(avail, requestedKg));
      if (takeKg <= 0.0001) continue;

      remainingById.set(link.receiveId, round2(Math.max(0, avail - takeKg)));

      const prev = accMap.get(link.receiveId);
      if (!prev) {
        accMap.set(link.receiveId, {
          deliveredKg: takeKg,
          latestTimestamp: ts,
          linkedDelivery: { id: d.id, status: d.status, batch: d.batch },
        });
      } else {
        prev.deliveredKg = round2(prev.deliveredKg + takeKg);
        if (ts && (!prev.latestTimestamp || ts > prev.latestTimestamp)) {
          prev.latestTimestamp = ts;
        }
        if (!prev.linkedDelivery || (d.status === 'Delivered' && prev.linkedDelivery.status !== 'Delivered')) {
          prev.linkedDelivery = { id: d.id, status: d.status, batch: d.batch };
        }
      }
    }
  }

  // Pass 2: Auto FIFO allocation by batch code for active Delivered deliveries without explicit links
  const deliveryMap = new Map<string, DeliveryAggregate>();
  for (const d of deliveries) {
    if (!d || d.isCancelled) continue;
    if (explicitDeliveryIds.has(d.id)) continue;
    if (d.status !== 'Delivered') continue;
    const batchKey = normalizeUpper(d.batch);
    if (!batchKey) continue;

    const delDate = extractLiteralDate(d.deliveredAt || '');
    if (cleanAsOf) {
      if (!delDate || delDate > cleanAsOf) continue;
    }

    const existing = deliveryMap.get(batchKey);
    const kg = Math.max(0, Number(d.kgQty) || 0);
    const delTimestamp = d.deliveredAt || null;

    if (!existing) {
      deliveryMap.set(batchKey, {
        totalDeliveredKg: round2(kg),
        latestDeliveredAt: delTimestamp,
        latestDeliveryId: d.id,
      });
    } else {
      existing.totalDeliveredKg = round2(existing.totalDeliveredKg + kg);
      if (delTimestamp && (!existing.latestDeliveredAt || delTimestamp > existing.latestDeliveredAt)) {
        existing.latestDeliveredAt = delTimestamp;
        existing.latestDeliveryId = d.id;
      }
    }
  }

  // Track active delivery status (even if Pending) by batch for UI drilldown linking
  const anyDeliveryByBatch = new Map<string, DeliveryRecord>();
  for (const d of deliveries) {
    if (!d || d.isCancelled) continue;
    const key = normalizeUpper(d.batch);
    if (!key) continue;
    const prev = anyDeliveryByBatch.get(key);
    if (!prev || (d.status === 'Delivered' && prev.status !== 'Delivered')) {
      anyDeliveryByBatch.set(key, d);
    }
  }

  // Group eligible receives by batch for FIFO pass
  const byBatch = new Map<string, ReceiveRecord[]>();
  for (const r of receives) {
    if (!r || !eligibleReceiveIds.has(r.id)) continue;
    const key = normalizeUpper(r.batch);
    if (!key) continue;
    const list = byBatch.get(key);
    if (list) list.push(r);
    else byBatch.set(key, [r]);
  }

  for (const [batchKey, batchReceives] of byBatch.entries()) {
    const delAgg = deliveryMap.get(batchKey);
    if (!delAgg || delAgg.totalDeliveredKg <= 0.0001) continue;

    const sortedFifo = [...batchReceives].sort((a, b) => {
      const da = extractLiteralDate(a.receiveDate);
      const db = extractLiteralDate(b.receiveDate);
      if (da !== db) return da.localeCompare(db);
      const oa = a.isOpeningStock ? 0 : 1;
      const ob = b.isOpeningStock ? 0 : 1;
      if (oa !== ob) return oa - ob;
      const ca = a.createdAt || '';
      const cb = b.createdAt || '';
      if (ca !== cb) return ca.localeCompare(cb);
      return (a.sl || 0) - (b.sl || 0);
    });

    const linkedDel = anyDeliveryByBatch.get(batchKey);
    let remainingToAllocate = delAgg.totalDeliveredKg;

    for (const r of sortedFifo) {
      const avail = remainingById.get(r.id) ?? 0;
      if (avail <= 0.0001 || remainingToAllocate <= 0.0001) continue;

      const allocKg = round2(Math.min(avail, remainingToAllocate));
      remainingToAllocate = round2(Math.max(0, remainingToAllocate - allocKg));
      remainingById.set(r.id, round2(Math.max(0, avail - allocKg)));

      const prev = accMap.get(r.id);
      if (!prev) {
        accMap.set(r.id, {
          deliveredKg: allocKg,
          latestTimestamp: delAgg.latestDeliveredAt || null,
          linkedDelivery: linkedDel ? { id: linkedDel.id, status: linkedDel.status, batch: linkedDel.batch } : null,
        });
      } else {
        prev.deliveredKg = round2(prev.deliveredKg + allocKg);
        if (delAgg.latestDeliveredAt && (!prev.latestTimestamp || delAgg.latestDeliveredAt > prev.latestTimestamp)) {
          prev.latestTimestamp = delAgg.latestDeliveredAt;
        }
        if (!prev.linkedDelivery && linkedDel) {
          prev.linkedDelivery = { id: linkedDel.id, status: linkedDel.status, batch: linkedDel.batch };
        }
      }
    }
  }

  // Preserve original order for all receives
  return receives.map(r => {
    const rcvKg = round2(Math.max(0, Number(r.kgQty) || 0));
    const batchKey = normalizeUpper(r.batch);
    const batchFallbackDel = anyDeliveryByBatch.get(batchKey);

    if (!eligibleReceiveIds.has(r.id)) {
      return {
        ...r,
        deliveredKg: 0,
        balanceKg: r.isCancelled ? 0 : rcvKg,
        status: 'In Stock',
        deliveredAt: null,
        linkedDeliveryId: batchFallbackDel?.id || null,
        linkedDeliveryStatus: batchFallbackDel?.status || null,
        linkedDeliveryBatch: batchFallbackDel?.batch || null,
      };
    }

    const acc = accMap.get(r.id);
    const deliveredKg = acc ? acc.deliveredKg : 0;
    const balanceKg = remainingById.get(r.id) ?? round2(Math.max(0, rcvKg - deliveredKg));

    let status: ReceiveStatus = 'In Stock';
    if (deliveredKg > 0.005) {
      status = balanceKg > 0.005 ? 'Partial' : 'Delivered';
    }

    const linkedInfo = acc?.linkedDelivery || (batchFallbackDel ? { id: batchFallbackDel.id, status: batchFallbackDel.status, batch: batchFallbackDel.batch } : null);

    return {
      ...r,
      deliveredKg,
      balanceKg,
      status,
      deliveredAt: status === 'In Stock' ? null : (acc?.latestTimestamp || null),
      linkedDeliveryId: linkedInfo?.id || null,
      linkedDeliveryStatus: linkedInfo?.status || null,
      linkedDeliveryBatch: linkedInfo?.batch || null,
    };
  });
}

function estimateRemainingRolls(row: AllocatedReceiveRecord): number {
  if (row.balanceKg <= 0.005) return 0;
  if (row.status === 'In Stock' || row.kgQty <= 0) return Math.max(0, Math.round(row.rollQty || 0));
  const ratio = row.balanceKg / row.kgQty;
  return Math.max(1, Math.round((row.rollQty || 0) * ratio));
}

function accumulateBucket(
  map: Map<string, StockBucketMetrics & { _batchSet: Set<string> }>,
  key: string,
  row: AllocatedReceiveRecord
) {
  let entry = map.get(key);
  if (!entry) {
    entry = {
      key,
      openingKg: 0,
      receivedKg: 0,
      deliveredKg: 0,
      closingKg: 0,
      rolls: 0,
      batches: 0,
      _batchSet: new Set<string>(),
    };
    map.set(key, entry);
  }

  const rcvKg = round2(Number(row.kgQty) || 0);
  if (row.isOpeningStock) {
    entry.openingKg = round2(entry.openingKg + rcvKg);
  } else {
    entry.receivedKg = round2(entry.receivedKg + rcvKg);
  }
  entry.deliveredKg = round2(entry.deliveredKg + row.deliveredKg);
  entry.closingKg = round2(entry.openingKg + entry.receivedKg - entry.deliveredKg);

  if (row.balanceKg > 0.005) {
    entry.rolls += estimateRemainingRolls(row);
    const batchKey = normalizeUpper(row.batch);
    if (batchKey) entry._batchSet.add(batchKey);
  }
}

function finalizeBuckets(
  map: Map<string, StockBucketMetrics & { _batchSet: Set<string> }>
): StockBucketMetrics[] {
  return Array.from(map.values())
    .map(({ _batchSet, ...rest }) => ({
      ...rest,
      batches: _batchSet.size,
    }))
    .sort((a, b) => b.closingKg - a.closingKg || b.receivedKg - a.receivedKg);
}

/**
 * Computes full stock position as of a given calendar date (asOfDate, YYYY-MM-DD).
 * - Opening stock rows (isOpeningStock = true) on or before asOfDate count in openingKg.
 * - Non-opening receive rows on or before asOfDate count in receivedKg.
 * - Delivered rows up to asOfDate are FIFO-allocated against those receives.
 */
export function computeStockPosition(
  receives: ReceiveRecord[],
  deliveries: DeliveryRecord[],
  asOfDate: string
): StockPositionSummary {
  const cleanAsOf = extractLiteralDate(asOfDate);
  const eligible = receives.filter(r => {
    if (!r || r.isCancelled) return false;
    const recDate = extractLiteralDate(r.receiveDate);
    return Boolean(recDate && (!cleanAsOf || recDate <= cleanAsOf));
  });

  const allocated = allocateDeliveriesToReceives(eligible, deliveries, cleanAsOf);

  let openingKg = 0;
  let receivedKg = 0;
  let deliveredKg = 0;
  let rolls = 0;
  let inStockCount = 0;
  let partialCount = 0;
  let deliveredCount = 0;
  const activeBatches = new Set<string>();

  const gradeMap = new Map<string, StockBucketMetrics & { _batchSet: Set<string> }>();
  const devMap = new Map<string, StockBucketMetrics & { _batchSet: Set<string> }>();
  const custMap = new Map<string, StockBucketMetrics & { _batchSet: Set<string> }>();
  const batchMap = new Map<string, StockBucketMetrics & { _batchSet: Set<string> }>();

  for (const row of allocated) {
    const rcvKg = round2(Number(row.kgQty) || 0);
    if (row.isOpeningStock) {
      openingKg = round2(openingKg + rcvKg);
    } else {
      receivedKg = round2(receivedKg + rcvKg);
    }
    deliveredKg = round2(deliveredKg + row.deliveredKg);

    if (row.status === 'In Stock') inStockCount++;
    else if (row.status === 'Partial') partialCount++;
    else deliveredCount++;

    if (row.balanceKg > 0.005) {
      rolls += estimateRemainingRolls(row);
      const bk = normalizeUpper(row.batch);
      if (bk) activeBatches.add(bk);
    }

    accumulateBucket(gradeMap, row.grade, row);
    accumulateBucket(devMap, normalizeReceiveDevelopment(row.development, row.grade), row);
    accumulateBucket(custMap, normalizeReceiveCustomer(row.customerName, row.grade) || 'Unspecified', row);
    accumulateBucket(batchMap, normalizeUpper(row.batch) || row.id, row);
  }

  const closingKg = round2(openingKg + receivedKg - deliveredKg);

  return {
    asOfDate: cleanAsOf,
    openingKg,
    receivedKg,
    deliveredKg,
    closingKg,
    rolls,
    batches: activeBatches.size,
    inStockCount,
    partialCount,
    deliveredCount,
    byGrade: finalizeBuckets(gradeMap),
    byDevelopment: finalizeBuckets(devMap),
    byCustomer: finalizeBuckets(custMap),
    byBatch: finalizeBuckets(batchMap),
  };
}

function getPreviousCalendarDay(dateStr: string): string {
  const clean = extractLiteralDate(dateStr);
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) - 86400000);
  const py = dt.getUTCFullYear();
  const pm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const pd = String(dt.getUTCDate()).padStart(2, '0');
  return `${py}-${pm}-${pd}`;
}

/**
 * Computes daily and monthly Opening | Received | Delivered | Closing series across [startDate, endDate].
 * Guarantees: Opening + Received - Delivered === Closing for every day and every month,
 * matching computeStockPosition(receives, deliveries, periodEnd).closingKg.
 */
export function computeStockMovement(
  receives: ReceiveRecord[],
  deliveries: DeliveryRecord[],
  startDate: string,
  endDate: string
): {
  daily: StockMovementPoint[];
  monthly: StockMovementPoint[];
} {
  const cleanStart = extractLiteralDate(startDate);
  const cleanEnd = extractLiteralDate(endDate);
  const days = enumerateCalendarDays(cleanStart, cleanEnd);
  if (days.length === 0) {
    return { daily: [], monthly: [] };
  }

  const activeReceives = receives.filter(r => !r.isCancelled);
  const activeDeliveries = deliveries.filter(
    d =>
      !d.isCancelled &&
      (d.status === 'Delivered' || (Array.isArray(d.linkedReceives) && d.linkedReceives.length > 0))
  );

  // Group receives by date for fast lookup
  const openingByDay = new Map<string, number>();
  const receivedByDay = new Map<string, { kg: number; batches: number }>();

  for (const r of activeReceives) {
    const rd = extractLiteralDate(r.receiveDate);
    if (!rd) continue;
    const kg = round2(Number(r.kgQty) || 0);
    if (r.isOpeningStock) {
      openingByDay.set(rd, round2((openingByDay.get(rd) || 0) + kg));
    } else {
      const prev = receivedByDay.get(rd) || { kg: 0, batches: 0 };
      receivedByDay.set(rd, { kg: round2(prev.kg + kg), batches: prev.batches + 1 });
    }
  }

  const deliveredBatchesByDay = new Map<string, number>();
  for (const d of activeDeliveries) {
    const dd =
      d.status === 'Delivered'
        ? extractLiteralDate(d.deliveredAt || '')
        : extractLiteralDate(d.linkedReceives?.[0]?.linkedAt || d.receivedAt || d.createdAt || '');
    if (dd) {
      deliveredBatchesByDay.set(dd, (deliveredBatchesByDay.get(dd) || 0) + 1);
    }
  }

  const dayBeforeStart = getPreviousCalendarDay(cleanStart);
  let prevPos = computeStockPosition(activeReceives, activeDeliveries, dayBeforeStart);
  let runningClosing = prevPos.closingKg;
  let prevTotalDelivered = prevPos.deliveredKg;

  const daily: StockMovementPoint[] = [];

  for (const day of days) {
    const openingAddedToday = openingByDay.get(day) || 0;
    const openingKg = round2(runningClosing + openingAddedToday);
    const rcv = receivedByDay.get(day) || { kg: 0, batches: 0 };

    const posToday = computeStockPosition(activeReceives, activeDeliveries, day);
    const deliveredKg = round2(Math.max(0, posToday.deliveredKg - prevTotalDelivered));
    const closingKg = round2(openingKg + rcv.kg - deliveredKg);

    const [, m, dd] = day.split('-');
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const label = `${Number(dd)} ${monthNames[Number(m) - 1] || m}`;

    daily.push({
      period: day,
      label,
      openingKg,
      receivedKg: rcv.kg,
      deliveredKg,
      closingKg,
      receivedBatches: rcv.batches,
      deliveredBatches: deliveredBatchesByDay.get(day) || 0,
    });

    runningClosing = closingKg;
    prevTotalDelivered = posToday.deliveredKg;
  }

  // Monthly aggregation across all months touched by [startDate, endDate]
  const months = enumerateCalendarMonths(cleanStart, cleanEnd);
  const monthly: StockMovementPoint[] = [];

  for (const ym of months) {
    const [yearStr, monthStr] = ym.split('-');
    const daysInMonth = new Date(Date.UTC(Number(yearStr), Number(monthStr), 0)).getUTCDate();
    const monthStart = `${ym}-01`;
    const monthEnd = `${ym}-${String(daysInMonth).padStart(2, '0')}`;
    const dayBeforeMonth = getPreviousCalendarDay(monthStart);

    const posBefore = computeStockPosition(activeReceives, activeDeliveries, dayBeforeMonth);
    const posEnd = computeStockPosition(activeReceives, activeDeliveries, monthEnd);

    let monthOpeningAdded = 0;
    let monthReceivedKg = 0;
    let monthReceivedBatches = 0;
    for (const r of activeReceives) {
      const rd = extractLiteralDate(r.receiveDate);
      if (rd >= monthStart && rd <= monthEnd) {
        if (r.isOpeningStock) {
          monthOpeningAdded = round2(monthOpeningAdded + (Number(r.kgQty) || 0));
        } else {
          monthReceivedKg = round2(monthReceivedKg + (Number(r.kgQty) || 0));
          monthReceivedBatches++;
        }
      }
    }

    let monthDeliveredBatches = 0;
    for (const d of activeDeliveries) {
      const dd =
        d.status === 'Delivered'
          ? extractLiteralDate(d.deliveredAt || '')
          : extractLiteralDate(d.linkedReceives?.[0]?.linkedAt || d.receivedAt || d.createdAt || '');
      if (dd >= monthStart && dd <= monthEnd) monthDeliveredBatches++;
    }

    const openingKg = round2(posBefore.closingKg + monthOpeningAdded);
    const deliveredKg = round2(Math.max(0, posEnd.deliveredKg - posBefore.deliveredKg));
    const closingKg = round2(openingKg + monthReceivedKg - deliveredKg);

    monthly.push({
      period: ym,
      label: formatMonthShort(ym),
      openingKg,
      receivedKg: monthReceivedKg,
      deliveredKg,
      closingKg,
      receivedBatches: monthReceivedBatches,
      deliveredBatches: monthDeliveredBatches,
    });
  }

  return { daily, monthly };
}

const AGING_BUCKETS: { key: AgingBucketKey; min: number; max: number | null }[] = [
  { key: '0-3d', min: 0, max: 3 },
  { key: '4-7d', min: 4, max: 7 },
  { key: '8-15d', min: 8, max: 15 },
  { key: '16-30d', min: 16, max: 30 },
  { key: '31-60d', min: 31, max: 60 },
  { key: '60+d', min: 61, max: null },
];

export function getAgingBucketKey(ageDays: number): AgingBucketKey {
  if (ageDays <= 3) return '0-3d';
  if (ageDays <= 7) return '4-7d';
  if (ageDays <= 15) return '8-15d';
  if (ageDays <= 30) return '16-30d';
  if (ageDays <= 60) return '31-60d';
  return '60+d';
}

function groupAgingRows(
  rows: AgingRow[],
  keyFn: (row: AgingRow) => string
): AgingGroupSummary[] {
  const map = new Map<
    string,
    { kg: number; weightedSum: number; maxAge: number; rolls: number; batches: Set<string> }
  >();

  for (const r of rows) {
    const key = keyFn(r);
    let entry = map.get(key);
    if (!entry) {
      entry = { kg: 0, weightedSum: 0, maxAge: 0, rolls: 0, batches: new Set<string>() };
      map.set(key, entry);
    }
    entry.kg = round2(entry.kg + r.balanceKg);
    entry.weightedSum += r.ageDays * r.balanceKg;
    if (r.ageDays > entry.maxAge) entry.maxAge = r.ageDays;
    entry.rolls += estimateRemainingRolls(r);
    entry.batches.add(normalizeUpper(r.batch) || r.id);
  }

  return Array.from(map.entries())
    .map(([key, v]) => ({
      key,
      kg: v.kg,
      batches: v.batches.size,
      rolls: v.rolls,
      weightedAvgAgeDays: v.kg > 0 ? Number((v.weightedSum / v.kg).toFixed(1)) : 0,
      maxAgeDays: v.maxAge,
    }))
    .sort((a, b) => b.kg - a.kg || b.weightedAvgAgeDays - a.weightedAvgAgeDays);
}

/**
 * Computes receive aging for every receive row with remaining balanceKg > 0 as of asOfDate.
 */
export function computeReceiveAging(
  receives: ReceiveRecord[],
  deliveries: DeliveryRecord[],
  asOfDate: string
): ReceiveAgingSummary {
  const cleanAsOf = extractLiteralDate(asOfDate);
  const eligible = receives.filter(r => {
    if (!r || r.isCancelled) return false;
    const rd = extractLiteralDate(r.receiveDate);
    return Boolean(rd && (!cleanAsOf || rd <= cleanAsOf));
  });

  const allocated = allocateDeliveriesToReceives(eligible, deliveries, cleanAsOf);

  const rows: AgingRow[] = [];
  for (const r of allocated) {
    if (r.balanceKg <= 0.005) continue;
    const diff = calendarDayDiff(cleanAsOf, r.receiveDate);
    const ageDays = Math.max(0, diff ?? 0);
    rows.push({
      ...r,
      ageDays,
      bucket: getAgingBucketKey(ageDays),
    });
  }

  rows.sort((a, b) => b.ageDays - a.ageDays || b.balanceKg - a.balanceKg);

  const bucketSummaries: AgingBucketSummary[] = AGING_BUCKETS.map(def => {
    const matching = rows.filter(r => r.bucket === def.key);
    const byGrade: Record<ReceiveGrade, number> = {
      A: 0,
      B: 0,
      C: 0,
      D: 0,
      Sample: 0,
    };
    const batchSet = new Set<string>();
    let kg = 0;
    let rolls = 0;
    for (const m of matching) {
      kg = round2(kg + m.balanceKg);
      rolls += estimateRemainingRolls(m);
      byGrade[m.grade] = round2(byGrade[m.grade] + m.balanceKg);
      batchSet.add(normalizeUpper(m.batch) || m.id);
    }
    return {
      bucket: def.key,
      minDays: def.min,
      maxDays: def.max,
      kg,
      batches: batchSet.size,
      rolls,
      byGrade,
    };
  });

  let totalBalanceKg = 0;
  let totalRolls = 0;
  let weightedSum = 0;
  let oldestAgeDays = 0;
  let oldestBatch: string | null = null;
  let olderThan30Kg = 0;
  const allBatches = new Set<string>();
  const oldBatches = new Set<string>();

  for (const r of rows) {
    totalBalanceKg = round2(totalBalanceKg + r.balanceKg);
    totalRolls += estimateRemainingRolls(r);
    weightedSum += r.ageDays * r.balanceKg;
    const bk = normalizeUpper(r.batch) || r.id;
    allBatches.add(bk);
    if (r.ageDays > oldestAgeDays || (oldestBatch === null && r.ageDays === 0)) {
      oldestAgeDays = r.ageDays;
      oldestBatch = r.batch;
    }
    if (r.ageDays > 30) {
      olderThan30Kg = round2(olderThan30Kg + r.balanceKg);
      oldBatches.add(bk);
    }
  }

  return {
    asOfDate: cleanAsOf,
    totalBalanceKg,
    totalBatches: allBatches.size,
    totalRolls,
    weightedAvgAgeDays: totalBalanceKg > 0 ? Number((weightedSum / totalBalanceKg).toFixed(1)) : 0,
    oldestAgeDays,
    oldestBatch,
    olderThan30Kg,
    olderThan30Batches: oldBatches.size,
    buckets: bucketSummaries,
    rows,
    byGrade: groupAgingRows(rows, r => r.grade),
    byDevelopment: groupAgingRows(rows, r => normalizeReceiveDevelopment(r.development, r.grade)),
    byCustomer: groupAgingRows(rows, r => normalizeReceiveCustomer(r.customerName, r.grade) || 'Unspecified'),
    byKnittingPo: groupAgingRows(rows, r => normalizeUpper(r.knittingPo) || 'Unspecified'),
    byYarnLot: groupAgingRows(rows, r => normalizeUpper(r.yarnLot) || 'Unspecified'),
  };
}

/**
 * Classifies active stock rows against planned batchDeliveryDate as of asOfDate.
 * Optional deliveries parameter allocates partial/full deliveries first; if omitted,
 * evaluates non-cancelled rows directly using existing balanceKg/kgQty.
 */
export function computeOverdueVsPlan(
  receives: ReceiveRecord[],
  asOfDate: string,
  deliveries?: DeliveryRecord[]
): OverdueVsPlanSummary {
  const cleanAsOf = extractLiteralDate(asOfDate);
  const eligible = receives.filter(r => {
    if (!r || r.isCancelled) return false;
    const rd = extractLiteralDate(r.receiveDate);
    return Boolean(rd && (!cleanAsOf || rd <= cleanAsOf));
  });

  const rowsToEvaluate: AllocatedReceiveRecord[] = deliveries
    ? allocateDeliveriesToReceives(eligible, deliveries, cleanAsOf)
    : eligible.map(r => {
        const maybeAlloc = r as Partial<AllocatedReceiveRecord>;
        const balanceKg =
          typeof maybeAlloc.balanceKg === 'number'
            ? maybeAlloc.balanceKg
            : r.status === 'Delivered'
              ? 0
              : round2(Number(r.kgQty) || 0);
        const deliveredKg =
          typeof maybeAlloc.deliveredKg === 'number'
            ? maybeAlloc.deliveredKg
            : round2(Math.max(0, (Number(r.kgQty) || 0) - balanceKg));
        return {
          ...r,
          deliveredKg,
          balanceKg,
          status: r.status || (balanceKg <= 0.005 ? 'Delivered' : 'In Stock'),
          deliveredAt: r.deliveredAt || null,
        };
      });

  const overdueRows: OverduePlanRow[] = [];
  const dueTodayRows: OverduePlanRow[] = [];
  const dueSoonRows: OverduePlanRow[] = [];

  for (const row of rowsToEvaluate) {
    if (row.balanceKg <= 0.005) continue;
    const planDate = extractLiteralDate(row.batchDeliveryDate);
    if (!planDate) continue;

    const diff = calendarDayDiff(cleanAsOf, planDate); // positive if asOf > planDate (overdue)
    if (diff === null) continue;

    let planStatus: PlanStatus = 'On Track';
    if (diff > 0) {
      planStatus = 'Overdue';
      overdueRows.push({ ...row, planStatus, daysOverdue: diff });
    } else if (diff === 0) {
      planStatus = 'Due Today';
      dueTodayRows.push({ ...row, planStatus, daysOverdue: 0 });
    } else if (diff >= -3) {
      planStatus = 'Due Soon';
      dueSoonRows.push({ ...row, planStatus, daysOverdue: diff });
    }
  }

  overdueRows.sort((a, b) => b.daysOverdue - a.daysOverdue || b.balanceKg - a.balanceKg);
  dueTodayRows.sort((a, b) => b.balanceKg - a.balanceKg);
  dueSoonRows.sort((a, b) => b.daysOverdue - a.daysOverdue || b.balanceKg - a.balanceKg);

  const overdueKg = round2(overdueRows.reduce((s, r) => s + r.balanceKg, 0));
  const dueTodayKg = round2(dueTodayRows.reduce((s, r) => s + r.balanceKg, 0));
  const dueSoonKg = round2(dueSoonRows.reduce((s, r) => s + r.balanceKg, 0));

  const overdueBatchSet = new Set(overdueRows.map(r => normalizeUpper(r.batch) || r.id));
  const dueTodayBatchSet = new Set(dueTodayRows.map(r => normalizeUpper(r.batch) || r.id));
  const dueSoonBatchSet = new Set(dueSoonRows.map(r => normalizeUpper(r.batch) || r.id));

  // Customer risk aggregation
  const custMap = new Map<
    string,
    {
      customer: string;
      overdueKg: number;
      overdueBatches: Set<string>;
      dueTodayKg: number;
      dueSoonKg: number;
      maxDaysOverdue: number;
    }
  >();

  for (const r of [...overdueRows, ...dueTodayRows, ...dueSoonRows]) {
    const cust = normalizeReceiveCustomer(r.customerName, r.grade) || 'Unspecified';
    let c = custMap.get(cust);
    if (!c) {
      c = {
        customer: cust,
        overdueKg: 0,
        overdueBatches: new Set<string>(),
        dueTodayKg: 0,
        dueSoonKg: 0,
        maxDaysOverdue: 0,
      };
      custMap.set(cust, c);
    }
    if (r.planStatus === 'Overdue') {
      c.overdueKg = round2(c.overdueKg + r.balanceKg);
      c.overdueBatches.add(normalizeUpper(r.batch) || r.id);
      if (r.daysOverdue > c.maxDaysOverdue) c.maxDaysOverdue = r.daysOverdue;
    } else if (r.planStatus === 'Due Today') {
      c.dueTodayKg = round2(c.dueTodayKg + r.balanceKg);
    } else if (r.planStatus === 'Due Soon') {
      c.dueSoonKg = round2(c.dueSoonKg + r.balanceKg);
    }
  }

  const byCustomer = Array.from(custMap.values())
    .map(c => ({
      customer: c.customer,
      overdueKg: c.overdueKg,
      overdueBatches: c.overdueBatches.size,
      dueTodayKg: c.dueTodayKg,
      dueSoonKg: c.dueSoonKg,
      maxDaysOverdue: c.maxDaysOverdue,
    }))
    .sort((a, b) => b.overdueKg - a.overdueKg || b.dueTodayKg - a.dueTodayKg);

  return {
    asOfDate: cleanAsOf,
    overdueKg,
    overdueBatches: overdueBatchSet.size,
    dueTodayKg,
    dueTodayBatches: dueTodayBatchSet.size,
    dueSoonKg,
    dueSoonBatches: dueSoonBatchSet.size,
    overdueRows,
    dueTodayRows,
    dueSoonRows,
    byCustomer,
  };
}

/**
 * Computes grade distribution of received KG (excluding opening stock and cancelled rows) over [startDate, endDate],
 * plus A-grade yield % = (A / total) * 100 and monthly A-grade yield trend.
 */
export function computeGradeMix(
  receives: ReceiveRecord[],
  startDate: string,
  endDate: string
): GradeMixSummary {
  const cleanStart = extractLiteralDate(startDate);
  const cleanEnd = extractLiteralDate(endDate);

  const eligible = receives.filter(r => {
    if (!r || r.isCancelled || r.isOpeningStock) return false;
    const rd = extractLiteralDate(r.receiveDate);
    if (!rd) return false;
    if (cleanStart && rd < cleanStart) return false;
    if (cleanEnd && rd > cleanEnd) return false;
    return true;
  });

  const byGradeMap = new Map<ReceiveGrade, { kg: number; rolls: number; batches: Set<string> }>();
  for (const g of RECEIVE_GRADES) {
    byGradeMap.set(g, { kg: 0, rolls: 0, batches: new Set<string>() });
  }

  const monthlyMap = new Map<string, { totalKg: number; aGradeKg: number }>();

  let totalKg = 0;
  let totalRolls = 0;
  const allBatches = new Set<string>();
  let aGradeKg = 0;

  for (const r of eligible) {
    const kg = round2(Number(r.kgQty) || 0);
    const rolls = Math.max(0, Math.round(r.rollQty || 0));
    const bk = normalizeUpper(r.batch) || r.id;

    totalKg = round2(totalKg + kg);
    totalRolls += rolls;
    allBatches.add(bk);
    if (r.grade === 'A') aGradeKg = round2(aGradeKg + kg);

    const gEntry = byGradeMap.get(r.grade)!;
    gEntry.kg = round2(gEntry.kg + kg);
    gEntry.rolls += rolls;
    gEntry.batches.add(bk);

    const ym = extractLiteralDate(r.receiveDate).slice(0, 7);
    if (ym) {
      const mEntry = monthlyMap.get(ym) || { totalKg: 0, aGradeKg: 0 };
      mEntry.totalKg = round2(mEntry.totalKg + kg);
      if (r.grade === 'A') mEntry.aGradeKg = round2(mEntry.aGradeKg + kg);
      monthlyMap.set(ym, mEntry);
    }
  }

  const byGrade: GradeMixItem[] = RECEIVE_GRADES.map(grade => {
    const gEntry = byGradeMap.get(grade)!;
    return {
      grade,
      kg: gEntry.kg,
      rolls: gEntry.rolls,
      batches: gEntry.batches.size,
      sharePct: formatSharePct(gEntry.kg, totalKg),
    };
  });

  const aGradeYieldPct = totalKg > 0 ? Number(((aGradeKg / totalKg) * 100).toFixed(1)) : 0;

  const monthlyYieldTrend = Array.from(monthlyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({
      month,
      totalKg: v.totalKg,
      aGradeKg: v.aGradeKg,
      aGradeYieldPct: v.totalKg > 0 ? Number(((v.aGradeKg / v.totalKg) * 100).toFixed(1)) : 0,
    }));

  return {
    startDate: cleanStart,
    endDate: cleanEnd,
    totalKg,
    totalRolls,
    totalBatches: allBatches.size,
    aGradeKg,
    aGradeYieldPct,
    byGrade,
    monthlyYieldTrend,
  };
}
